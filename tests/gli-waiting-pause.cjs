// Real row locks in a brand new native PostgreSQL cluster. No external URL.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')
const { withIsolatedPostgres } = require('./isolated-postgres.cjs')
const { installCurrentMigrations } = require('./database-schema.cjs')
const baseline = '20261229204000_single_game_start'
const preflight = fs.readFileSync(path.join(__dirname,'../docs/gli/preflight.sql'),'utf8')

async function test(sql) {
  const [{version}] = await sql`SELECT version()`
  const inspect = async () => {
    const rows = await sql.unsafe(preflight)
    assert.equal(rows.length,27)
    return rows.filter(r=>/ausente|rever permissões|verificar tabela/i.test(r.state)).map(r=>r.control)
  }
  const missing = await inspect()
  assert.equal(missing.length,7)
  const users = await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at)
    SELECT gen_random_uuid(),'waiting'||i||'@example.invalid',
      jsonb_build_object('birth_date','1990-01-01','full_name','Waiting'||i),now()
    FROM generate_series(1,14) i RETURNING id`
  const ids = users.map(u=>u.id)
  const actor = (i, request, pids) => sql.begin(async tx => {
    await tx`SET LOCAL ROLE authenticated`
    const [{pid}] = await tx`SELECT pg_backend_pid() AS pid,
      set_config('request.jwt.claim.sub',${ids[i]},true),set_config('request.jwt.claim.role','authenticated',true)`
    pids?.push(pid)
    const [row] = await request(tx)
    return row?.r
  })
  const create = async i => (await actor(i,tx=>tx`SELECT public.process_create_game(${ids[i]},10) r`)).game_id
  const enter = (tx,i,g) => tx`SELECT public.process_join_game(${ids[i]},${g},NULL) r`
  const join = (i,g,pids) => actor(i,tx=>enter(tx,i,g),pids)
  const pause = (i,pids) => actor(i,tx=>tx`SELECT public.self_exclude_demo(7) r`,pids)
  const account = async i => Number((await sql`SELECT balance FROM wallets WHERE user_id=${ids[i]}`)[0].balance)
  const state = async g => (await sql`SELECT
    (SELECT status FROM games WHERE id=${g}) AS status,
    (SELECT count(*)::int FROM game_players WHERE game_id=${g}) AS seats,
    (SELECT coalesce(sum(jsonb_array_length(hand)),0)::int FROM game_players WHERE game_id=${g}) AS cards,
    count(*) FILTER(WHERE type='bet')::int AS bets, count(*) FILTER(WHERE type='refund')::int AS refunds,
    sum(amount)::int AS net FROM transactions WHERE reference_id=${g}`)[0]
  const waiting = {status:'waiting',seats:3,cards:0,bets:3,refunds:0,net:-30}
  const playing = {status:'playing',seats:4,cards:40,bets:4,refunds:0,net:-40}
  const three = async i => {
    const game = await create(i)
    await join(i+1,game)
    await join(i+2,game)
    assert.deepEqual(await state(game),waiting)
    return game
  }
  for(const i of ids.keys()) await actor(i,tx=>tx`SELECT public.confirm_demo_eligibility('MZ',true) r`)
  const old = await three(0)
  const end = await pause(1)
  assert.deepEqual(await state(old),waiting)
  const connection = await sql.reserve()
  try {
    await installCurrentMigrations(source=>connection.unsafe(source).simple(),{after:baseline})
  } finally { connection.release() }
  assert.deepEqual(await inspect(),[])
  await assert.rejects(join(3,old),{code:'P7103'})
  assert.equal(await account(3),100)
  assert.deepEqual(await state(old),waiting)
  assert.equal(+await actor(1,tx=>tx`SELECT public.self_exclude_demo(1) r`),+end)
  assert.equal(await account(1),100)
  assert.deepEqual(await state(old),{...waiting,seats:2,refunds:1,net:-20})
  await assert.rejects(join(1,old),{code:'42501'})
  await pause(0)
  assert.deepEqual(await state(old),{status:null,seats:0,cards:0,bets:3,refunds:3,net:0})

  // Hold a transaction open while the competing action blocks. Check actual
  // backend PIDs to prove the interleaving instead of relying on a delay.
  async function waitForLock(gate,pids) {
    const deadline = performance.now()+5000
    while(performance.now()<deadline) {
      if(pids.length && (await gate`SELECT pg_backend_pid()=ANY(pg_blocking_pids(${pids[0]})) AS blocked`)[0].blocked) return
      await sleep(10)
    }
    throw Error('Expected game lock not observed')
  }
  let race
  const first = await three(4)
  const other = await create(5)
  await join(12,other)
  await actor(5,async gate=>{
    const result = await gate`SELECT public.self_exclude_demo(7) r`
    const pids=[]
    race=Promise.allSettled([join(7,first,pids)])
    await waitForLock(gate,pids)
    return result
  })
  assert((await race)[0].value?.success)
  await pause(5)
  const pauseFirst=await state(first)
  assert.deepEqual(pauseFirst,{...waiting,bets:4,refunds:1})
  assert.deepEqual(await state(other),{status:null,seats:0,cards:0,bets:2,refunds:2,net:0})
  assert.equal(await account(5),100)
  assert.equal(await account(12),100)
  assert.equal((await sql`SELECT count(*)::int n FROM game_players WHERE user_id=${ids[5]}`)[0].n,0)
  const audit=await sql`SELECT details FROM audit_logs WHERE action='demo_self_exclusion' AND user_id=${ids[5]}`
  assert.equal(audit.length,2)
  assert(audit.some(r=>r.details.waiting_seats_released===1 && r.details.waiting_tables_cancelled===1))
  assert(audit.some(r=>r.details.waiting_seats_released===0 && r.details.waiting_tables_cancelled===0))
  await join(13,first)
  assert.deepEqual(await state(first),{...playing,bets:5,refunds:1})

  const last = await three(8)
  await actor(11,async gate=>{
    const result = await enter(gate,11,last)
    const pids=[]
    race=Promise.allSettled([pause(8,pids)])
    await waitForLock(gate,pids)
    return result
  })
  assert.equal((await race)[0].status,'fulfilled')
  const dealFirst=await state(last)
  assert.deepEqual(dealFirst,playing)
  await assert.rejects(create(8),{code:'42501'})
  await assert.rejects(actor(8,tx=>tx`SELECT public.process_play_card(${last},'hearts-A',${ids[8]},now()) r`),{code:'42501'})
  for(const i of ids.keys()) assert.equal(await account(i),[4,6,7,8,9,10,11,13].includes(i)?90:100)
  assert.deepEqual(await state(last),playing)
  return {measuredAt:new Date().toISOString(),version,baseline,detectedBefore:missing,controlsAfter:27,
    legacySeatBlocked:true,legacySeatRecovered:true,pauseFirst,dealFirst,
    simultaneousTables:2,duplicateRefunds:0,balancesChecked:ids.length,manualPlayDenied:true}
}
withIsolatedPostgres(test,{through:baseline}).then(r=>console.log(JSON.stringify(r,null,2)))
  .catch(e=>{ console.error(e);process.exitCode=1 })
