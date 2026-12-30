// Isolated native Postgres only. Auth claims and attachments are synthetic fixtures.
'use strict'
const {withIsolatedPostgres}=require('./isolated-postgres.cjs')
const {installCandidateMigrations}=require('./database-schema.cjs')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
let stage='install'
async function main(sql) {
  await sql.begin(tx=>installCandidateMigrations(source=>
    tx.unsafe(source.replace(/^(?:BEGIN|COMMIT);[ \t]*\r?$/gmi,'')).simple()))
  const ids=Array.from({length:8},()=>randomUUID())
  const reviewer=7
  const actor=(i,work,aal='aal2')=>sql.begin(async tx=>{
    await tx`set local role authenticated`
    await tx`select set_config('request.jwt.claim.sub',${ids[i]},true),
      set_config('request.jwt.claims',${JSON.stringify({aal})},true),
      set_config('request.jwt.claim.role','authenticated',true)`
    return work(tx)
  })
  const status=async (i=0)=>(await actor(i,tx=>tx`select public.get_player_limits() s`,'aal1'))[0].s.limits
  const set=async (i,kind,amount,revision,aal='aal1')=>(await actor(i,
    tx=>tx`select public.set_player_limit(${kind},${amount},${revision}) s`,aal))[0].s
  const open=async (i,price=10,aal='aal2')=>(await actor(i,
    tx=>tx`select public.process_create_game(${ids[i]},${price}) s`,aal))[0].s.game_id
  const join=async (i,id)=>(await actor(i,tx=>tx`select public.process_join_game(${ids[i]},${id},null) s`))[0].s
  const leave=(i,id)=>actor(i,tx=>tx`select public.process_leave_game(${ids[i]},${id})`,'aal1')
  const cancel=(i,id)=>actor(i,tx=>tx`select public.process_cancel_game(${ids[i]},${id})`,'aal1')
  const balance=async i=>(await sql`select balance::float from wallets where user_id=${ids[i]}`)[0].balance
  stage='profiles and permissions'
  for(const [i,id] of ids.entries()) {
    await sql`insert into auth.users values(${id},${'seat'+i+'@example.invalid'},
      jsonb_build_object('birth_date','1990-01-01','full_name',${'Jogador Teste'+String.fromCharCode(65+i)}::text),now())`
    await actor(i,tx=>tx`select public.confirm_demo_eligibility('MZ',true)`,'aal1')
  }
  await sql`update public.profiles set role='admin' where id=${ids[reviewer]}`
  for(const role of ['anon','service_role']) {
    await assert.rejects(sql.begin(async tx=>{
      await tx.unsafe('set local role '+role)
      await tx`select public.get_player_limits()`
    }),{code:'42501'})
  }
  await assert.rejects(actor(0,tx=>tx`select * from private.player_limits`),{code:'42501'})
  await assert.rejects(actor(0,tx=>tx`select private.assert_player_limits(${ids[0]},10)`),{code:'42501'})
  assert.deepEqual(Object.keys(await status()).sort(),['loss','minutes','stake'])
  await assert.rejects(open(0),{code:'P7120'})
  stage='independent approvals'
  for(const [i,id] of ids.slice(0,reviewer).entries()) {
    const revision=randomUUID(), front=id+'/'+revision+'/front.jpg'
    await sql`insert into storage.objects(bucket_id,name) values('identity-documents',${front})`
    await sql`insert into public.profile_identity_documents(user_id,revision,full_name,document_number,
        birth_date,expiry_date,country,document_type,source,front_path,consent_version)
      select id,${revision},full_name,${'LOCAL00'+i},birth_date,'2099-12-31','MOZ','passport','manual_submission',
        ${front},'manual-review-v1' from profiles where id=${id}`
    await actor(reviewer,tx=>tx`select public.review_identity_document(${id},${revision},'confirmed')`)
  }
  await assert.rejects(open(0,10,'aal1'),{code:'P7120'})
  assert.equal(await balance(0),100)
  stage='validation and competing revisions'
  for(const [kind,value] of [['stake',-1],['stake',10.001],['stake',100001],['stake','NaN'],['loss','Infinity'],
    ['minutes',-1],['minutes',0.1],['minutes',1441],['monthly',1],[null,1],['loss',null]]) {
    await assert.rejects(set(0,kind,value,0),{code:'22023'})
  }
  assert.equal((await status()).stake.revision,0)
  const edits=await Promise.allSettled([set(0,'stake',30,0),set(0,'stake',35,0)])
  assert.equal(edits.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(edits.find(r=>r.status==='rejected').reason.code,'P7114')
  assert.equal((await status()).stake.revision,1)
  assert.equal((await status(1)).stake.revision,0)
  stage='cooling-off and MFA'
  await set(0,'stake',10.01,1)
  await assert.rejects(set(0,'stake',11,2),{code:'P7113'})
  const first=await set(0,'stake',11,2,'aal2')
  assert.equal(first.active,10.01)
  assert.equal(first.requested,11)
  const [wait]=await sql`select extract(epoch from (effective_at-clock_timestamp()))::float seconds
      from private.player_limits where user_id=${ids[0]} and kind='stake'`
  assert(wait.seconds>86390 && wait.seconds<=86400)
  const same=await set(0,'stake',11,3,'aal2')
  assert.equal(same.effective_at,first.effective_at)
  const clear=await set(0,'stake',10.01,4)
  assert.equal(clear.effective_at,null)
  await assert.rejects(open(0,11),{code:'P7110'})
  assert.equal(await balance(0),100)
  stage='concurrent reservations and cancellation'
  const attempts=await Promise.allSettled([open(0,10.01),open(0,10.01)])
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1)
  const game=attempts.find(r=>r.status==='fulfilled').value
  assert.equal(attempts.find(r=>r.status==='rejected').reason.code,'P7110')
  assert.equal(await balance(0),89.99)
  await set(1,'loss',10.01,0)
  await join(1,game)
  assert((await join(1,game)).already_joined)
  assert.equal((await status(1)).loss.used,10.01)
  await assert.rejects(open(1,10),{code:'P7111'})
  await leave(1,game)
  assert.equal(await balance(1),100)
  assert.equal((await status(1)).loss.used,0)
  assert.equal((await status(1)).stake.used,10.01)
  await cancel(0,game)
  assert.equal(await balance(0),100)
  assert.equal((await status()).loss.used,0)
  assert.equal((await status()).stake.used,10.01)
  await assert.rejects(open(0,10),{code:'P7110'})
  stage='server deadlines and elapsed waiting time'
  await set(0,'stake',40,5,'aal2')
  // Shift only the simulated deadlines and seat times, never the machine clock.
  await sql`update private.player_limits set effective_at=now()-interval '1 second' where user_id=${ids[0]}`
  const activated=(await status()).stake
  assert.equal(activated.active,40)
  assert.equal(activated.requested,null)
  await set(0,'minutes',1,0)
  const test=await open(0)
  await sql`update private.player_limit_seats set entered_at=now()-interval '2 minutes' where game_id=${test}`
  assert((await status()).minutes.used>=2)
  await cancel(0,test)
  assert((await status()).minutes.used>=2)
  await assert.rejects(open(0),{code:'P7112'})
  await sql`update private.player_limit_seats set entered_at=now()-interval '2 days',ended_at=now()-interval '1 day'
    where game_id=${test}`
  assert((await status()).minutes.used<1)
  const reopened=await open(0)
  await cancel(0,reopened)
  stage='settlement, draws and losses'
  const round=async (a,b)=>{
    const table=await open(2)
    for(const i of [3,4,5]) await join(i,table)
    await sql`select private.process_game_end(${table},${a},${b})`
  }
  await round(60,60)
  for(const i of [2,3,4,5]) assert.equal((await status(i)).loss.used,0)
  await round(65,55)
  assert.equal((await status(2)).loss.used,0)
  assert.equal((await status(3)).loss.used,10)
  await round(40,80)
  for(const i of [2,3,4,5]) assert.equal((await status(i)).loss.used,10)
  await set(2,'loss',19.99,0)
  await assert.rejects(open(2),{code:'P7111'})
  await sql`update private.player_limit_seats set entered_at=now()-interval '26 hours',ended_at=now()-interval '25 hours'
    where user_id=${ids[2]}`
  assert.equal((await status(2)).loss.used,0)
  stage='pause, zero and audit'
  await set(6,'minutes',0,0)
  await assert.rejects(open(6),{code:'P7112'})
  await sql`update private.participation_controls set excluded_until=now()+interval '1 day' where user_id=${ids[6]}`
  await assert.rejects(set(6,'minutes',5,1,'aal2'),{code:'42501'})
  await set(6,'loss',0,0)
  const [{n}]=await sql`select count(*)::int n from audit_logs where action='player_limit_changed'`
  const [{total}]=await sql`select sum(revision)::int total from private.player_limits`
  assert.equal(n,total)
  return {target:'isolated-postgres',synthetic:true,admissionTrigger:true,concurrentReservations:2,
    successfulReservations:1,successfulRevisions:n,settledGames:3,coolingOffHours:24}
}
withIsolatedPostgres(main,{identity:true}).then(report=>console.log(JSON.stringify(report)))
  .catch(error=>{console.error('FAIL',stage,error.code,error.message?.slice(0,160));process.exitCode=1})
