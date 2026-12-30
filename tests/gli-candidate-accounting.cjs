// Run after one observed hour in a fresh local project, before local:stop.
// Reads aggregate facts only. No account IDs, attachments, factor secrets or tokens in the output.
const assert=require('node:assert/strict')
const {connect,localRead}=require('./local-supabase.cjs')
const {candidateNames}=require('./database-schema.cjs')
const {createHash}=require('node:crypto')
const {readFileSync}=require('node:fs')
const path=require('node:path')
const reconcile=require('./local-reconciliation.cjs')
async function run(){
  const ctx=connect()
  try {
    const {accounts}=JSON.parse(localRead('sessions.json'))
    assert.equal(accounts.length,140)
    const ledger=await reconcile({...ctx,accounts})
    assert(ledger.totals.difference===0 && ledger.finished===150 && ledger.manual===6000 &&
      ledger.receipts===600 && ledger.waitingRefunds===20 && ledger.open===0)
    const [controls]=await ctx.sql.begin('isolation level repeatable read read only',tx=>tx`
      select
        (select count(*)::int from public.profiles where role='admin') as administrators,
        (select count(*)::int from public.profile_identity_documents d where d.review_status='approved'
          and d.reviewed_by<>d.user_id and not d.authenticity_verified and d.source='manual_submission'
          and exists(select from storage.objects where bucket_id='identity-documents' and name=d.front_path)
          and exists(select from public.audit_logs a where a.entity_id=d.revision and a.action='identity_review'
            and a.user_id=d.reviewed_by and a.details->>'decision'='confirmed')) as approvals,
        (select count(distinct user_id)::int from auth.mfa_factors where status='verified' and factor_type='totp') as factors,
        (select count(*)::int from private.player_limit_seats) as admissions,
        (select count(*)::int from private.player_limit_seats s left join public.games g on s.game_id=g.id
          left join public.game_players p on p.id=s.seat_id
          where s.ended_at is null or s.ended_at<s.entered_at or s.stake<>10 or
            s.loss is distinct from case when g.id is null or g.winner_team in ('Draw',p.team) then 0 else s.stake end
        ) as inconsistent,
        (select count(*)::int from public.games where suspension_revision<>0 or suspended_at is not null) as interventions,
        (select count(*)::int from public.audit_logs where action='identity_review') as decisions`)
    assert.deepEqual({...controls},{administrators:0,approvals:140,factors:140,admissions:620,
      inconsistent:0,interventions:0,decisions:140})
    const hash=createHash('sha256')
    for(const name of candidateNames)
      hash.update(readFileSync(path.join(__dirname,'../supabase/migrations',name+'.sql'),'utf8').replaceAll('\r\n','\n'))
    return {migrationFiles:candidateNames,sqlSha256:hash.digest('hex'),controls,ledger}
  }finally{await ctx.sql.end({timeout:5})}
}
run().then(result=>console.log(JSON.stringify(result,null,2))).catch(e=>{
  console.error('FAIL local candidate accounting',e.code??e.name,e.message?.slice(0,250))
  process.exitCode=1
})
