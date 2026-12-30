// Real elapsed time and two native PostgreSQL sessions. No editing timestamps.
// One 30 s turn and one 5 min invitation expire while a legitimate request waits.
const assert = require('node:assert/strict')
const { setTimeout: sleep } = require('node:timers/promises')
const { withIsolatedPostgres } = require('./isolated-postgres.cjs')
const users = Array.from({length:6}, (_, i) => '10000000-0000-4000-8000-00000000000'+(i+1))

async function run(sql) {
  const started = performance.now()
  const actor = (user, fn) => sql.begin(async tx => {
    await tx`set local role authenticated`
    await tx`select set_config('request.jwt.claim.sub',${user},true),
      set_config('request.jwt.claim.role','authenticated',true)`
    return fn(tx)
  })
  for (const [i,id] of users.entries()) {
    await sql`insert into auth.users values (${id},${'synthetic-'+i+'@example.invalid'},
      jsonb_build_object('birth_date','1990-01-01','full_name',${'Synthetic '+i}::text),now())`
    await actor(id, tx => tx`select public.confirm_demo_eligibility('MZ',true)`)
  }
  async function create(host) {
    const [{r}] = await actor(host, tx => tx`select public.process_create_game(${host},10) r`)
    assert(r.success)
    return r.game_id
  }

  // Verify a real lock wait was observed by PostgreSQL before the deadline.
  // Never rely on a guessed scheduling delay to establish the race.
  async function hold(game, deadline, attempt, expire) {
    const remaining = async tx => {
      const [{ms}] = await tx`select floor(extract(epoch from
        (${deadline}::text::timestamptz-clock_timestamp()))*1000)::int ms`
      return ms
    }
    if (expire) await sleep(Math.max(0,await remaining(sql)-2200))
    let pending, before, after
    await sql.begin(async tx => {
      const [{pid}] = await tx`select pg_backend_pid() pid from public.games where id=${game} for update`
      pending = attempt().then(rows=>({rows}),error=>({error}))
      const stop = performance.now()+1600
      while (true) {
        const [{blocked}] = await tx`select exists(select 1 from pg_locks
          where not granted and ${pid}::int=any(pg_blocking_pids(pid))) blocked`
        if (blocked) break
        assert(performance.now()<stop,'No confirmed waiting request')
        await sleep(20)
      }
      before = await remaining(tx)
      assert(before>0,'Request was not waiting before the deadline')
      await sleep(expire ? before+180 : 1300)
      after = await remaining(tx)
      assert.equal(after<0,expire)
    })
    const {rows,error} = await pending
    if (error) throw error
    return {result:rows[0].r,waitConfirmedBeforeExpiryMs:before,releaseBeforeExpiryMs:after}
  }

  const [host,,,,sender,guest] = users
  const room = await create(sender)
  await sql`insert into friendships(user1_id,user2_id,sender_id,status)
    values(${sender},${guest},${sender},'accepted')`
  const [{inv}] = await actor(sender,tx=>tx`select send_table_invite(${room},${guest},'B') inv`)
  const [{inbox}] = await actor(guest,tx=>tx`select pending_table_invites() inbox`)
  assert.equal(inbox.invites[0].id,inv.id)
  const game = await create(host)
  for(const id of users.slice(1,4)) {
    const [{r}] = await actor(id,tx=>tx`select process_join_game(${id},${game},null) r`)
    assert(r.success)
  }
  const play = async expire => {
    const [{id}] = await sql`select p.user_id id from game_players p join games g on p.game_id=g.id
      where g.id=${game} and g.current_turn=p.position`
    const [{state}] = await actor(id,tx=>tx`select get_table_state(${game}) state`)
    const hand = state.players.find(p=>p.user_id===id).hand
    const lead = state.game.current_trick_cards[0]?.card.split('-')[0]
    const card = hand.find(c=>c.split('-')[0]===lead) ?? hand[0]
    return hold(game,state.game.turn_deadline,()=>actor(id,tx=>tx`select process_play_card(
      ${game},${card},${id},${state.game.turn_started_at}::text::timestamptz) r`),expire)
  }
  const first = await play(false)
  assert(first.result.success)
  const [{left_ms,ordered}] = await sql`select
    floor(extract(epoch from (g.turn_started_at+interval '30 seconds'-clock_timestamp()))*1000)::int left_ms,
    m.played_at<=g.turn_started_at and m.played_at>g.turn_started_at-interval '250 milliseconds' ordered
    from games g join game_moves m on m.game_id=g.id where g.id=${game}`
  assert(left_ms>=29500 && left_ms<=30000 && ordered,'Next player received '+left_ms+' ms after the lock')
  const late = await play(true)
  assert.match(late.result.error,/Tempo esgotado/)
  const [{n}] = await sql`select count(*)::int n from game_moves where game_id=${game}`
  assert.equal(n,1)
  const tick = () => sql.begin(async tx=>{
    await tx`set local role service_role`
    await tx`select set_config('request.jwt.claim.role','service_role',true)`
    const [{r}]=await tx`select process_expired_turns() r`
    assert.equal(r.failed,0)
    return r.processed
  })
  const auto = (await Promise.all([tick(),tick()])).reduce((a,b)=>a+b)
  assert.equal(auto,1)
  console.error('Verified timed move and two timeout workers. Waiting for the 5-minute invitation.')
  const respond = ()=>actor(guest,tx=>tx`select respond_table_invite(${inv.id},true) r`)
  const decision = await hold(room,inv.expires_at,respond,true)
  assert.equal(decision.result.state,'expired')
  assert.equal((await respond())[0].r.state,'expired')
  const [{balance,debits,seats,decisions}] = await sql`select balance::int,
    (select count(*)::int from transactions where wallet_id=w.id and type='bet') debits,
    (select count(*)::int from game_players where user_id=${guest}) seats,
    (select count(*)::int from audit_logs where action='demo_invite_decision'
      and details->>'decision'='expired' and details->>'invite'=${inv.id}) decisions
    from wallets w where user_id=${guest}`
  assert.deepEqual([balance,debits,seats,decisions],[100,0,0,1])
  const times = ({waitConfirmedBeforeExpiryMs,releaseBeforeExpiryMs}) => ({waitConfirmedBeforeExpiryMs,releaseBeforeExpiryMs})
  return {measuredAt:new Date().toISOString(),target:'isolated-local-postgresql',elapsedMs:Math.round(performance.now()-started),
    acceptedTurn:{...times(first),nextTurnRemainingMs:left_ms,ordered},
    lateTurn:{...times(late),refused:true,automaticMoves:auto,workers:2},
    invitation:{...times(decision),state:'expired',retry:'expired',balance,debits,seats,decisions}}
}
withIsolatedPostgres(run,{max:4}).then(report=>console.log(JSON.stringify(report,null,2)))
  .catch(e=>{console.error('FAIL',e.code,e.message);process.exitCode=1})
