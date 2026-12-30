// Exercise a proposed policy in an empty native test cluster only.
'use strict'
const {withIsolatedPostgres}=require('./isolated-postgres.cjs')
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {setTimeout:sleep}=require('node:timers/promises')
const fs=require('node:fs')
const path=require('node:path')
const ts=require('typescript')
const vm=require('node:vm')
const box={exports:{}}
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/features/game/server-clock.ts'),'utf8'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,box)
let stage='install'
async function main(sql){
  await sql.begin(async tx=>{
    await tx`set local sueca.continuity_lab='fixture'`
    await tx.unsafe(fs.readFileSync(path.join(__dirname,'fixtures/gli-continuity.sql'),'utf8')).simple()
  })
  const ids=Array.from({length:7},()=>randomUUID())
  const actor=(i,work,aal='aal1')=>sql.begin(async tx=>{
    await tx`set local role authenticated`
    await tx`select set_config('request.jwt.claim.sub',${ids[i]},true),
      set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claims',${JSON.stringify({aal})},true)`
    return work(tx)
  })
  stage='accounts'
  for(const [i,id] of ids.entries()){
    await sql`insert into auth.users values(${id},${'review'+i+'@example.invalid'},
      jsonb_build_object('birth_date','1990-01-01','full_name',${'User'+i}::text),now())`
    await actor(i,tx=>tx`select public.confirm_demo_eligibility('MZ',true)`)
  }
  await sql`update public.profiles set role='admin' where id=any(${ids.slice(4,6)}::uuid[])`
  const [{r}]=await actor(0,tx=>tx`select public.process_create_game(${ids[0]},10) r`)
  const game=r.game_id
  for(let i=1;i<4;i++)assert((await actor(i,tx=>tx`select public.process_join_game(${ids[i]},${game},NULL) r`))[0].r.success)
  const view=async i=>(await actor(i,tx=>tx`select public.get_table_state(${game}) s`))[0].s
  const decision=async (i,action,revision,key=randomUUID(),aal='aal2',reason='Ocorrência sintética para homologação')=>
    (await actor(i,tx=>tx`select continuity_lab.resolve(${game},${action},${revision},${reason},${key}) as revision`,aal))[0].revision
  const play=async (i,hand,turn)=>(await actor(i,tx=>tx`select public.process_play_card(
    ${game},${hand[0]},${ids[i]},${turn}::text::timestamptz) r`))[0].r
  const own=s=>s.players.find(p=>p.hand.length).hand
  const timeline=box.exports.tableTimeline((await view(1)).game)
  stage='first card'
  const first=await view(1)
  assert((await play(1,own(first),first.game.turn_started_at)).success)
  const live=await view(2)
  assert.equal(live.game.current_turn,2)
  const clients=[0,1,2,3]
  const before=await Promise.all(clients.map(view))
  assert(timeline(live.game,0,10))
  const offline=box.exports.tableTimeline(live.game)
  stage='authorization'
  await assert.rejects(decision(4,'pause',0,randomUUID(),'aal1'),{code:'42501'})
  await assert.rejects(decision(2,'pause',0),{code:'42501'})
  await assert.rejects(decision(6,'pause',0),{code:'42501'})
  await assert.rejects(decision(4,'pause',0,randomUUID(),'aal2',''),{code:'22023'})
  await assert.rejects(decision(4,'void',0),{code:'P0001'})
  stage='hold'
  await sleep(1100)
  assert.equal(await decision(4,'pause',0),1)
  const held=await view(2)
  assert(held.game.suspended_at && held.game.turn_started_at===null && held.game.turn_deadline===null)
  assert.equal(timeline(held.game,1200,1210),null)
  assert((await play(2,own(live),live.game.turn_started_at)).error)
  const [time]=await sql`select extract(epoch from remaining)*1000 as ms from continuity_lab.holds`
  assert(time.ms>0 && time.ms<29000)
  // Let the real original deadline pass. No backdating or synthetic timers.
  await sleep(Math.ceil(Number(time.ms))+250)
  const [worker]=await sql.begin(async tx=>{
    await tx`set local role service_role`
    return tx`select public.process_expired_turns() as r`
  })
  assert(worker.r.processed===0 && worker.r.failed===0)
  const [timed]=await actor(2,tx=>tx`select public.process_turn_timeout(${game}) r`)
  assert(timed.r.error && !timed.r.success)
  const during=await Promise.all(clients.map(view))
  for(const [i,s] of during.entries()) {
    assert.deepEqual(s.players,before[i].players)
    assert.deepEqual(s.game.current_trick_cards,before[i].game.current_trick_cards)
  }
  stage='resume'
  assert.equal(await decision(4,'resume',1),2)
  const resumed=await view(2)
  const check=await sql`select
    (extract(epoch from g.turn_started_at+interval '30 seconds'-g.updated_at)*1000)::float8 as remaining,
    (extract(epoch from g.updated_at-${live.game.turn_deadline}::text::timestamptz)*1000)::float8 as past
    from public.games g where id=${game}`
  assert(check[0].past>0 && Math.abs(check[0].remaining-Number(time.ms))<0.001)
  assert(timeline(resumed.game,32000,32010) && offline(resumed.game,32000,32010))
  assert.throws(()=>timeline({...held.game,server_now:resumed.game.server_now},32011,32012))
  assert((await play(2,own(live),live.game.turn_started_at)).error)
  const hand=own(resumed)
  const suit=first.players.find(p=>p.hand.length).hand[0].split('-')[0]
  const legal=hand.find(c=>c.startsWith(suit+'-'))??hand[0]
  assert((await play(2,[legal],resumed.game.turn_started_at)).success)
  stage='decision and forced rollback'
  assert.equal(await decision(4,'pause',2),3)
  await assert.rejects(decision(4,'void',3),{code:'42501'})
  await assert.rejects(decision(5,'void',1),{code:'P0001'})
  // Fail on refund two after refund one has been written.
  await sql.unsafe(`create function continuity_lab.fail_second() returns trigger language plpgsql as $$
    begin if new.type='refund' and exists(select from public.transactions where reference_id=new.reference_id and type='refund')
      then raise exception 'Synthetic refund interruption' using errcode='P9901'; end if; return new; end $$;
    create trigger rollback_second before insert on public.transactions for each row execute function continuity_lab.fail_second();`).simple()
  const key=randomUUID()
  await assert.rejects(decision(5,'void',3,key),{code:'P9901'})
  const [rollback]=await sql`select (select count(*)::int from public.transactions where type='refund') refunded,
    (select count(*)::int from public.wallets where balance=90) charged,
    (select count(*)::int from continuity_lab.holds) held,
    (select count(*)::int from public.audit_logs where action='lab_void') audited,
    (select count(*)::int from continuity_lab.notifications where operation='void') notices`
  assert.deepEqual({...rollback},{refunded:0,charged:4,held:1,audited:0,notices:0})
  await sql`drop trigger rollback_second on public.transactions`
  stage='retries'
  assert.deepEqual(await Promise.all([decision(5,'void',3,key),decision(5,'void',3,key)]),[4,4])
  await assert.rejects(decision(5,'resume',3,key),{code:'22023'})
  await assert.rejects(decision(5,'void',3),{code:'P0001'})
  stage='audit'
  const [final]=await sql`select
    (select count(*)::int from public.transactions where type='refund' and amount=10 and reference_id=${game}) refunds,
    (select count(*)::int from public.wallets where balance=100) balanced,
    (select count(*)::int from public.game_moves where game_id=${game}) moves,
    (select count(*)::int from public.game_receipts where game_id=${game}) settlement_receipts,
    (select count(*)::int from public.house_revenue where game_id=${game}) fees,
    (select count(*)::int from public.audit_logs where action like 'lab_%' and entity_id=${game}
      and details->>'reason' is not null and user_id=any(${ids.slice(4,6)}::uuid[])) actions`
  assert.deepEqual({...final},{refunds:4,balanced:7,moves:2,settlement_receipts:0,fees:0,actions:4})
  for(const i of [0,1,2,3,4,5,6]) {
    const notes=await actor(i,tx=>tx`select operation,returned from continuity_lab.notifications order by revision`)
    assert.deepEqual(notes.map(n=>n.operation),i<4?['pause','resume','pause','void']:[])
    if(i<4) {
      assert.equal(Number(notes[3].returned),10)
      assert.equal((await view(i)).game.status,'cancelled')
    }
  }
  return {measuredAt:new Date().toISOString(),target:'isolated-local-postgresql',policy:'exercise-only',
    synthetic:true,installedOnPlatform:false,simulatedAdminClaims:true,authorizationChecks:7,
    remainingMs:Number(time.ms),resumedMs:check[0].remaining,originalDeadlineExceededMs:check[0].past,
    unchangedPrivateHands:4,workerMovesDuringHold:0,staleRequestsRejected:2,
    rollback:{...rollback},concurrentRequests:2,decisions:1,noticeReaders:4,otherReaders:0,final:{...final}}
}
withIsolatedPostgres(main,{max:4}).then(r=>console.log(JSON.stringify(r,null,2)))
 .catch(e=>{console.error('FAIL',stage,e.code,e.message?.slice(0,150));process.exitCode=1})
