// Only the loopback cluster created for this invocation. No URL or real users.
'use strict'
const { withIsolatedPostgres } = require('./isolated-postgres.cjs')
const { installCandidateMigrations } = require('./database-schema.cjs')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { setTimeout:sleep } = require('node:timers/promises')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const migration = readFileSync(join(__dirname, '../supabase/migrations/20261230113600_game_interruptions.sql'),'utf8')
const liveUpgrade = process.argv.includes('--upgrade')
let stage='accounts'

async function main(sql) {
  if(!liveUpgrade) await sql.begin(tx=>installCandidateMigrations(source=>
    tx.unsafe(source.replace(/^(?:BEGIN|COMMIT);[ \t]*\r?$/gmi,'')).simple()))
  const ids = Array.from({length:7},()=>randomUUID())
  const actor=(i,work,aal='aal2')=>sql.begin(async tx=>{
    await tx`set local role authenticated`
    await tx`select set_config('request.jwt.claim.sub',${ids[i]},true),
      set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claims',${JSON.stringify({aal})},true)`
    return work(tx)
  })
  for(const [i,id] of ids.entries()) {
    await sql`insert into auth.users values(${id},${'review'+i+'@example.invalid'},
      jsonb_build_object('birth_date','1990-01-01','full_name',${'Ensaio Teste'+String.fromCharCode(65+i)}::text),now())`
    await actor(i,tx=>tx`select public.confirm_demo_eligibility('MZ',true)`,'aal1')
  }
  await sql`update public.profiles set role='admin' where id=any(${ids.slice(4,6)}::uuid[])`
  if(!liveUpgrade) {
    stage='synthetic admission'
    for (const i of [0,1,2,3,6]) {
      const id=ids[i],revision=randomUUID(),front=id+'/'+revision+'/front.jpg'
      await sql`insert into storage.objects(bucket_id,name) values('identity-documents',${front})`
      await sql`insert into public.profile_identity_documents(user_id,revision,full_name,document_number,
          birth_date,expiry_date,country,document_type,source,front_path,consent_version)
        select id,${revision},full_name,${'LOCAL00'+i},birth_date,'2099-12-31','MOZ','passport','manual_submission',
          ${front},'manual-review-v1' from profiles where id=${id}`
      await actor(4,tx=>tx`select public.review_identity_document(${id},${revision},'confirmed')`)
    }
  }
  const [{r}]=await actor(0,tx=>tx`select public.process_create_game(${ids[0]},10.01) r`)
  const game=r.game_id
  for(const i of [6,1,2,3]) {
    assert((await actor(i,tx=>tx`select public.process_join_game(${ids[i]},${game},NULL) r`))[0].r.success)
    if(i===6) await actor(i,tx=>tx`select public.process_leave_game(${ids[i]},${game})`)
  }
  const snapshot=async i=>(await actor(i,tx=>tx`select public.get_table_state(${game}) s`,'aal1'))[0].s
  const views=()=>Promise.all([0,1,2,3].map(snapshot))
  const play=async (i,card,turn)=>(await actor(i,tx=>tx`select public.process_play_card(
    ${game},${card},${ids[i]},${turn}::text::timestamptz) r`,'aal1'))[0].r
  const own=s=>s.players.find(p=>p.hand.length).hand
  const first=await snapshot(1)
  const card=own(first)[0]
  assert((await play(1,card,first.game.turn_started_at)).success)
  const before=await views()
  stage='live turn'
  if(liveUpgrade) await sql.begin(tx=>tx.unsafe(migration).simple())
  const live=await snapshot(2)
  assert.deepEqual(live.players,before[2].players)
  const start=live.game.turn_started_at
  assert.equal(start,before[2].game.turn_started_at)
  assert.equal(live.game.suspension_revision,0)
  const list=async (i,aal)=>(await actor(i,tx=>tx`select public.admin_game_interruptions(null,0) r`,aal))[0].r
  const notices=async i=>(await actor(i,tx=>tx`select public.my_game_interruptions(0) r`))[0].r
  const decide=async (i,op,rev,{key=randomUUID(),turn=null,aal='aal2',
    reason=op==='pause'?'outage':op==='resume'?'recovered':'irrecoverable'}={})=>
    (await actor(i,tx=>tx`select public.review_game_interruption(${game},${op},${rev},
      ${turn}::text::timestamptz,${reason},${key}) r`,aal))[0].r
  const denied={code:'42501'},invalid={code:'22023'},stale={code:'P0001'}
  stage='privileges'
  for(const role of ['anon','service_role']) {
    const [acl]=await sql`select count(*)::int n from pg_proc where pronamespace in
      ('public'::regnamespace,'dashboard_internal'::regnamespace) and proname in
      ('admin_game_interruptions','review_game_interruption','my_game_interruptions')
      and has_function_privilege(${role}::name,oid,'execute')`
    assert.equal(acl.n,0)
  }
  await assert.rejects(actor(4,tx=>tx`select * from private.game_interruption_actions`),denied)
  await assert.rejects(list(4,'aal1'),denied)
  await assert.rejects(list(6),denied)
  await assert.rejects(decide(4,'pause',0,{turn:start,aal:'aal1'}),denied)
  await assert.rejects(decide(6,'pause',0,{turn:start}),denied)
  await sql`update public.profiles set role='admin' where id=${ids[1]}`
  await assert.rejects(decide(1,'pause',0,{turn:start}),denied)
  assert.deepEqual(await list(1),[])
  await assert.rejects(decide(4,'pause',0,{turn:start,reason:'x'}),invalid)
  await assert.rejects(decide(4,'pause',0,{turn:first.game.turn_started_at}),stale)
  const [row]=await list(4)
  assert.equal(row.turn_started_at,start)
  assert.deepEqual(Object.keys(row).sort(),
    ['game_id','operation','own_review','reason','revision','seconds_left','stake','suspended_at','turn_started_at'])
  stage='hold and real deadline'
  await sleep(1000)
  const races=await Promise.allSettled([4,5].map(i=>decide(i,'pause',0,{turn:start})))
  assert.equal(races.filter(v=>v.value===1).length,1)
  assert.equal(races.filter(v=>v.reason?.code==='P0001').length,1)
  const held=await snapshot(2)
  assert(held.game.suspended_at && held.game.turn_started_at===null && held.game.turn_deadline===null)
  assert((await play(2,own(live)[0],start)).error)
  const [time]=await sql`select (extract(epoch from remaining)*1000)::float8 ms from private.game_interruption_actions`
  assert(time.ms>0 && time.ms<29000)
  await sleep(Math.ceil(time.ms)+250)
  const [worker]=await sql.begin(async tx=>{
    await tx`set local role service_role`
    await tx`select set_config('request.jwt.claim.role','service_role',true)`
    return tx`select public.process_expired_turns() r, public.process_turn_timeout(${game}) direct`
  })
  assert(worker.r.processed===0 && worker.r.failed===0 && worker.direct.error)
  for(const [i,v] of (await views()).entries()) {
    assert.deepEqual(v.players,before[i].players)
    assert.deepEqual(v.game.current_trick_cards,before[i].game.current_trick_cards)
  }
  stage='resume'
  assert.equal(await decide(5,'resume',1),2)
  const resumed=await snapshot(2)
  const [clock]=await sql`select
    (extract(epoch from turn_started_at+interval '30 seconds'-updated_at)*1000)::float8 remaining,
    (extract(epoch from updated_at-${live.game.turn_deadline}::text::timestamptz)*1000)::float8 past
    from public.games where id=${game}`
  assert(clock.past>0 && clock.remaining===time.ms)
  const hand=own(resumed)
  const legal=hand.find(c=>c.startsWith(card.split('-')[0]+'-'))??hand[0]
  assert((await play(2,legal,start)).error)
  assert((await play(2,legal,resumed.game.turn_started_at)).success)
  const next=await snapshot(3)
  assert.equal(await decide(4,'pause',2,{turn:next.game.turn_started_at}),3)
  stage='separate proposal, independent reviewer and reconciliation'
  await assert.rejects(decide(5,'void',3),denied)
  await assert.rejects(decide(5,'propose_void',3),denied)
  assert.equal(await decide(4,'propose_void',3),5)
  assert.equal((await list(4))[0].own_review,true)
  assert.equal((await list(5))[0].own_review,false)
  assert.equal((await list(5))[0].operation,'propose_void')
  await assert.rejects(decide(4,'void',5),denied)
  await assert.rejects(decide(5,'void',5,{reason:'invalid_state'}),denied)
  await assert.rejects(decide(5,'resume',3),stale)
  await sql`update public.profiles set is_banned=true where id=${ids[4]}`
  await assert.rejects(decide(5,'void',5),denied)
  await sql`update public.profiles set is_banned=false where id=${ids[4]}`
  await sql`update public.transactions set amount=-10 where reference_id=${game} and type='bet'`
  await assert.rejects(decide(5,'void',5),stale)
  await sql`update public.transactions set amount=-10.01 where reference_id=${game} and type='bet'`
  stage='atomic rollback'
  await sql.unsafe(`create function private.fail_second_refund() returns trigger language plpgsql as $$
    begin if new.type='refund' and exists(select from public.transactions where reference_id=new.reference_id
      and type='refund' and description like 'Partida anulada%')
      then raise exception 'Synthetic interruption' using errcode='P9901'; end if; return new; end $$;
    create trigger rollback_second before insert on public.transactions for each row execute function private.fail_second_refund();`).simple()
  const key=randomUUID()
  await assert.rejects(decide(5,'void',5,{key}),{code:'P9901'})
  const [rollback]=await sql`select (select count(*)::int from public.transactions where type='refund' and description like 'Partida anulada%') refunded,
    (select count(*)::int from public.wallets where balance=89.99) charged,
    (select count(*)::int from public.games where suspended_at is not null) held,
    (select count(*)::int from public.audit_logs where action='game_interruption_void') audited,
    (select count(*)::int from private.game_interruption_notices where operation='void') notices`
  assert.deepEqual({...rollback},{refunded:0,charged:4,held:1,audited:0,notices:0})
  await sql`drop trigger rollback_second on public.transactions`
  stage='concurrent retries'
  assert.deepEqual(await Promise.all([decide(5,'void',5,{key}),decide(5,'void',5,{key})]),[6,6])
  await assert.rejects(decide(5,'resume',5,{key}),invalid)
  await assert.rejects(decide(5,'void',5),stale)
  assert.deepEqual(await list(5),[])
  const [final]=await sql`select
    (select count(*)::int from public.transactions where type='refund' and amount=10.01 and reference_id=${game} and description like 'Partida anulada%') refunds,
    (select count(*)::int from public.wallets where balance=100) balanced,
    (select count(*)::int from public.game_moves where game_id=${game}) moves,
    (select count(*)::int from public.game_receipts where game_id=${game}) settlement_receipts,
    (select count(*)::int from public.house_revenue where game_id=${game}) fees,
    (select count(*)::int from public.audit_logs where action like 'game_interruption_%' and entity_id=${game}
      and details->>'reason' is not null and user_id=any(${ids.slice(4,6)}::uuid[])) actions`
  assert.deepEqual({...final},{refunds:4,balanced:7,moves:2,settlement_receipts:0,fees:0,actions:5})
  if(!liveUpgrade) {
    const [seats]=await sql`select count(*)::int closed from private.player_limit_seats
      where game_id=${game} and ended_at is not null and loss=0`
    assert.equal(seats.closed,5,'four refunded seats and the initial waiting seat must release the loss reserve')
  }
  for(const i of ids.keys()) {
    const notes=await notices(i)
    assert.deepEqual(notes.map(n=>n.operation),i<4?['void','pause','resume','pause']:[])
    if(i<4) {
      assert.deepEqual(Object.keys(notes[0]).sort(),['game_id','operation','recorded_at','returned','revision'])
      assert.equal(notes[0].returned,10.01)
      assert.equal((await snapshot(i)).game.status,'cancelled')
    }
  }
  return {measuredAt:new Date().toISOString(),target:'isolated-local-postgresql',synthetic:true,simulatedAdminClaims:true,
    liveUpgrade,fullCandidate:!liveUpgrade,remainingMs:time.ms,resumedMs:clock.remaining,originalDeadlineExceededMs:clock.past,
    unchangedPrivateHands:4,workerMovesDuringHold:0,rollback:{...rollback},concurrentRequests:2,
    decisions:1,noticeReaders:4,otherReaders:0,final:{...final}}
}
withIsolatedPostgres(main,{max:4,identity:!liveUpgrade,through:'20261230102254_isolate_authenticated_routines'})
  .then(result=>console.log(JSON.stringify(result,null,2)))
  .catch(error=>{console.error('FAIL',stage,error.code,error.message?.slice(0,100));process.exitCode=1})
