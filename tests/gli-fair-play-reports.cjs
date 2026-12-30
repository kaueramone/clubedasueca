'use strict'
// Two disposable native clusters. The only identities are synthetic fixtures.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {withIsolatedPostgres}=require('./isolated-postgres.cjs')
const migration=fs.readFileSync(path.join(__dirname,
  '../supabase/migrations/20261230113700_fair_play_reports.sql'),'utf8')
let stage='install'
async function exercise(sql) {
  const [{installed}]=await sql`SELECT to_regprocedure('public.fair_play_report(date,integer,text,jsonb)') IS NOT NULL AS installed`
  if (!installed) await sql.begin(tx=>tx.unsafe(migration).simple())
  const [{day,start}]=await sql`SELECT ((now() AT TIME ZONE 'Africa/Maputo')::date-1)::text AS day,
    ((((now() AT TIME ZONE 'Africa/Maputo')::date-1)::timestamp) AT TIME ZONE 'Africa/Maputo')::text AS start`
  const ids=Array.from({length:10},()=>randomUUID())
  const admin=ids[8],banned=ids[9]
  for(const [i,id] of ids.entries()) await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at)
    VALUES(${id},${'review'+i+'@example.invalid'},jsonb_build_object('birth_date','1990-01-01',
    'full_name',${'Fixture Holder '+i}::text),now())`
  await sql`UPDATE profiles SET role='admin',is_banned=(id=${banned}) WHERE id IN (${admin},${banned})`
  const call=({actor=admin,aal='aal2',role='authenticated',op='preview',days=1,end=day,internal=false,prior=null}={})=>
    sql.begin(async tx=>{
      assert(['authenticated','anon','service_role'].includes(role))
      await tx.unsafe('SET LOCAL ROLE '+role)
      await tx`SELECT set_config('request.jwt.claim.sub',${actor},true),
        set_config('request.jwt.claim.role',${role},true),
        set_config('request.jwt.claims',${JSON.stringify({aal})},true)`
      const [{r}]=internal
        ? await tx`SELECT dashboard_internal.fair_play_report(${end}::text::date,${days},${op},${prior?tx.json(prior):null}) r`
        : await tx`SELECT public.fair_play_report(${end}::text::date,${days},${op},${prior?tx.json(prior):null}) r`
      return r
    })
  const log=()=>sql`SELECT user_id,action,details FROM audit_logs WHERE entity_type='integrity_report' ORDER BY created_at`
  stage='database permissions'
  const denials=[{role:'anon',actor:''},{role:'service_role'},{actor:ids[1]},
    {actor:banned},{actor:''},{aal:'aal1'},{actor:ids[2],internal:true},{internal:true,aal:'aal1'}]
  for (const request of denials) await assert.rejects(call(request),{code:'42501'})
  for (const request of [{op:'fixture@example.invalid'},{op:null},{days:null},{days:4},{days:0},
    {end:null},{end:'2000-01-01'},{end:'infinity'},{end:'-infinity'}])
    await assert.rejects(call(request),{code:'22023'})
  assert.equal((await log()).length,0)
  assert.equal((await call()).finished,0)
  stage='synthetic tables and civil day boundaries'
  const table=async (minutes,seats,points=60,status='finished')=>{
    const game=randomUUID()
    await sql`INSERT INTO games(id,status,host_id,stake,created_at,score_a,score_b) VALUES
      (${game},${status},${ids[seats[0]]},50,${start}::timestamptz+${minutes}::int*interval '1 minute',${points},${120-points})`
    for(const [pos,n] of seats.entries()) await sql`INSERT INTO game_players(game_id,user_id,position,team)
      VALUES(${game},${ids[n]},${pos},${pos%2?'B':'A'})`
    return game
  }
  const both=[0,1,2,3], second=[4,5,6,7]
  const first=await table(0,both,80)
  await table(10,[1,0,3,2],40)
  await table(20,[2,3,0,1],90)
  await table(30,[3,2,1,0],30)
  assert.equal((await call()).rematches,0)
  await table(60,both,60)
  await table(80,[0,2,1,3],75)
  for(const min of [100,120,140,160,161]) await table(min,second)
  await table(200,[0,1,2])
  await table(210,second,121)
  await table(220,second,60,'playing')
  await table(-1,second)
  await table(1440,both)
  await sql`INSERT INTO game_moves(game_id,player_id,card,round_number,trick_number,automatic)
    SELECT ${first},${ids[0]},'clubs-A',1,(i-1)/4+1,i=1 FROM generate_series(1,40) i`
  for(const i of both) await sql`INSERT INTO game_receipts(user_id,game_id,balance_after,received,table_fee)
    VALUES(${ids[i]},${first},100,0,0)`
  const unchanged=()=>sql`SELECT (SELECT sum(balance) FROM wallets) credits,
    (SELECT count(*) FROM transactions) movements,
    (SELECT count(*) FROM profiles WHERE is_banned) banned,
    (SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM games g) games`
  const before=await unchanged()
  stage='grouping team sides, outcomes, cutoff and human review'
  const expected={schema:'sueca-integrity-1',zone:'Africa/Maputo',start:day,end:day,days:1,
    finished:13,included:11,excluded:2,ties:6,pairs:4,rematches:2,rapid:1,
    dominant:1,combined:1,switches:1,automatic:1,incompleteMoves:10,incompleteReceipts:10}
  await assert.rejects(call({op:'review',prior:expected}),{code:'P7105'})
  assert.deepEqual(await call(),expected)
  await assert.rejects(call({op:'export',prior:expected}),{code:'P7105'})
  await assert.rejects(call({op:'review',prior:{...expected,finished:14}}),{code:'P7104'})
  for(const op of ['review','escalate','export']) assert.deepEqual(await call({op,prior:expected}),expected)
  const audit=await log()
  assert.deepEqual(audit.slice(-4).map(row=>row.action),['fair_play_preview','fair_play_review',
    'fair_play_escalate','fair_play_export'])
  for(const row of audit.slice(-4)) {
    assert.equal(row.user_id,admin)
    assert.deepEqual(row.details,expected)
  }
  for(const days of [7,30]) assert.equal((await call({days})).finished,14)
  assert.deepEqual([...await unchanged()],[...before])
  stage='failed audit is fatal'
  await sql`ALTER TABLE audit_logs ADD CONSTRAINT fixture_no_export CHECK(action<>'fair_play_export') NOT VALID`
  await assert.rejects(call({op:'export',prior:expected}),{code:'23514'})
  assert.equal((await log()).length,audit.length+2)
  await sql`ALTER TABLE audit_logs DROP CONSTRAINT fixture_no_export`
  await sql`UPDATE audit_logs SET created_at=now()-interval '16 minutes' WHERE entity_type='integrity_report'`
  await assert.rejects(call({op:'export',prior:expected}),{code:'P7105'})
  await sql`UPDATE profiles SET role='user' WHERE id=${admin}`
  await assert.rejects(call({op:'export'}),{code:'42501'})
  return expected
}
async function main(){
  for(const identity of [false,true]) {
    stage='installation'
    const result=await withIsolatedPostgres(exercise,{identity,max:2})
    console.log('PASS native PostgreSQL, optional identity='+identity+', '+result.finished+
      ' tables, both boundaries, 9 access denials, MFA, aggregate audit and rollback')
  }
}
main().catch(e=>{console.error('FAIL',stage,e.code,e.message?.slice(0,200));process.exitCode=1})

