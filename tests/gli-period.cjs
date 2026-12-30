// Standalone synthetic demonstration. Never accepts a connection string or an
// existing database. Time boundaries come from real ledger timestamps.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { withIsolatedPostgres } = require('./isolated-postgres.cjs')
const { report, validate } = require('./gli-period-report.cjs')

let phase = 'arguments'
const cents = text => BigInt(text.replace('.',''))
const windowOf = (from,to)=>({from,to})

async function seed(sql) {
  const ids = Array.from({length:4},()=>randomUUID())
  const actor = (user,run) => sql.begin(async tx=>{
    await tx`set local role authenticated`
    await tx`select set_config('request.jwt.claim.sub',${user},true),
      set_config('request.jwt.claim.role','authenticated',true)`
    const [{r}] = await run(tx)
    if (r?.error || r?.success===false) throw Error('test action failed')
    return r
  })
  for (const [i,id] of ids.entries()) {
    await sql`insert into auth.users values(${id},${'period-'+i+'@example.invalid'},
      jsonb_build_object('birth_date','1990-01-01','full_name',${'Period '+i}::text),now())`
    await actor(id,tx=>tx`select public.confirm_demo_eligibility('MZ',true) as r`)
  }
  const [host,guest] = ids
  const deposit = (id,amount)=>actor(id,tx=>tx`select public.process_deposit(${id},${amount}) as r`)
  const create = stake=>actor(host,tx=>tx`select public.process_create_game(${host},${stake}) as r`)
  const join = (id,game)=>actor(id,tx=>tx`select public.process_join_game(${id},${game},null) as r`)
  phase = 'test credits and cancellation'
  await deposit(host,'50.23')
  const waiting = (await create('7.13')).game_id
  await join(guest,waiting)
  await actor(host,tx=>tx`select public.process_cancel_game(${host},${waiting}) as r`)
  phase = 'play and settle'
  const game = (await create('10.01')).game_id
  for (const seat of ids.slice(1)) await join(seat,game)
  for (let i=0;i<40;i++) {
    const [{id}] = await sql`select p.user_id as id from public.game_players p join public.games g
      on p.game_id=g.id and p.position=g.current_turn where g.id=${game} and g.status='playing'`
    const state = await actor(id,tx=>tx`select public.get_table_state(${game}) as r`)
    const hand = state.players.find(p=>p.user_id===id).hand
    const suit = state.game.current_trick_cards[0]?.card.split('-')[0]
    const card = hand.find(c=>c.split('-')[0]===suit) ?? hand[0]
    const played = await actor(id,tx=>tx`select public.process_play_card(
      ${game},${card},${id},${state.game.turn_started_at}::text::timestamptz) as r`)
    assert(played.success)
  }
  // A later posting is excluded from the closed period but included in the
  // live wallet. This is what makes reverse reconstruction meaningful.
  await deposit(guest,'80.09')
  const [bounds] = await sql`with stamps as (
    select min(created_at) as birth,min(created_at) filter(where type='deposit') as a,
      (select min(processed_at) from private.game_effects) as b,max(created_at) as c
    from public.transactions
  ) select
    to_char(birth at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as birth,
    to_char(a at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as a,
    to_char(b at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as b,
    to_char((b+interval '1 microsecond') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as after_b,
    to_char(c at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as c,
    to_char((c+interval '1 microsecond') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as after_c,
    to_char((a-interval '1 microsecond') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as before_a,
    (select winner_team='Draw' from public.games where id=${game} and status='finished' and score_a+score_b=120) as draw
    from stamps`
  assert.equal(typeof bounds.draw,'boolean')
  return {ids,game,bounds,commit:()=>deposit(host,'50.07')}
}

function assertAdjacent(full,left,right) {
  assert.equal(left.toExclusive,right.fromInclusive)
  assert.equal(full.opening,left.opening)
  assert.equal(left.closing,right.opening)
  assert.equal(right.closing,full.closing)
  assert.equal(left.pendingAtEnd,right.pendingAtStart)
  for (const field of ['entries','settlements','receipts','receiptIssuances']) assert.equal(full[field],left[field]+right[field])
  for (const field of ['net','tableFees']) assert.equal(cents(full[field]),cents(left[field])+cents(right[field]))
  for (const kind of Object.keys(full.totals)) {
    const a=left.totals[kind], b=right.totals[kind], total=full.totals[kind]
    assert.equal(a.count+b.count,total.count)
    assert.equal(cents(a.amount)+cents(b.amount),cents(total.amount))
  }
}

async function run(sql,custom) {
  phase = 'synthetic accounts'
  const {ids,game,bounds:{birth,a,b,c,after_b,after_c,before_a,draw},commit} = await seed(sql)
  const full = windowOf(a,c)
  phase = 'reject ambiguous or incomplete periods'
  const invalid = [[a,a],[c,b],[a.slice(0,-1),b],['2026-02-29T00:00:00Z',b],
    [a,'2026-12-31T23:59:59.0000001Z'],['not a timestamp',b]]
  for (const pair of invalid) assert.throws(()=>validate(windowOf(...pair)),/INVALID_/)
  await assert.rejects(report(sql,[windowOf(a,'2999-01-01T00:00:00Z')]),/OPEN_INTERVAL/)

  phase = 'concurrent commit'
  const baseline = await report(sql,[full])
  const concurrent = await report(sql,[full],commit)
  assert.deepEqual(concurrent.periods,baseline.periods)
  assert.equal(concurrent.snapshot.ledgerEntries,baseline.snapshot.ledgerEntries)
  phase = 'adjacent periods and exact boundaries'
  const result = await report(sql,[full,windowOf(a,b),windowOf(b,c)])
  assert.equal(result.status,'RECONCILED')
  assert.equal(result.snapshot.ledgerEntries,baseline.snapshot.ledgerEntries+1)
  const [all,left,right] = result.periods
  assert.deepEqual(all,baseline.periods[0])
  assertAdjacent(all,left,right)
  assert.equal(all.opening,'400.00')
  assert.deepEqual(left.totals.deposit,{count:1,amount:'50.23'})
  assert.deepEqual(left.totals.bet,{count:6,amount:'-54.30'})
  assert.deepEqual(left.totals.refund,{count:2,amount:'14.26'})
  assert.equal(left.closing,'410.19')
  assert.equal(left.pendingAtEnd,'40.04')
  assert.equal(left.settlements,0)
  assert.equal(right.settlements,1)
  assert.equal(right.receipts,4)
  assert.equal(right.pendingAtEnd,'0.00')
  assert.equal(right.tableFees,draw?'0.00':'8.00')
  assert.equal(right.totals[draw?'refund':'win'].amount,draw?'40.04':'32.04')
  assert.equal(all.closing,draw?'450.23':'442.23')
  assert.equal(cents(all.closing)+cents(all.tableFees),45023n)
  const edges = await report(sql,[windowOf(birth,a),windowOf(before_a,a),windowOf(c,after_c),windowOf(b,after_b)])
  assert.equal(edges.status,'RECONCILED')
  const [welcome,empty,micro,booking] = edges.periods
  assert.equal(booking.receipts,4)
  assert.equal(booking.settlements,1)
  assert.deepEqual(welcome.totals.bonus,{count:4,amount:'400.00'})
  assert.equal(empty.entries,0)
  assert.equal(empty.opening,empty.closing)
  assert.equal(micro.entries,1)
  assert.equal(micro.opening,all.closing)
  assert.equal(micro.totals.deposit.amount,'80.09')

  // Negative controls only in this throwaway instance. Opposite one-cent
  // errors are invisible to a mere comparison of aggregate balances.
  phase = 'compensating discrepancies'
  const shift = sign=>sql`update public.wallets set balance=balance+
    case when user_id=${ids[0]} then 0.01 else -0.01 end * ${sign}::int
    where user_id in (${ids[0]},${ids[1]})`
  await shift(1)
  const broken = await report(sql,[full])
  const negative = broken.periods[0]
  assert.equal(broken.status,'DIVERGENT')
  assert.equal(negative.signedDifference,'0.00')
  assert.equal(negative.absoluteDifference,'0.02')
  assert.equal(negative.walletsWithDifferences,2)
  await shift(-1)
  phase = 'unattributed extra fee'
  const [extra] = await sql`insert into public.house_revenue(game_id,amount) values(${game},0.01) returning id`
  const wrongFee = await report(sql,[full])
  assert.equal(wrongFee.status,'DIVERGENT')
  assert.equal(wrongFee.snapshot.unbalancedTables,1)
  assert.equal(wrongFee.snapshot.receiptDiscrepancies,4)
  await sql`delete from public.house_revenue where id=${extra.id}`
  phase = 'final verification'
  const restored = await report(sql,[full])
  assert.equal(restored.status,'RECONCILED')
  assert.deepEqual(restored.periods[0],all)
  if (custom) return report(sql,[custom])
  return {
    ...result,
    periodOrder:['combined','beforeSettlement','fromSettlement'],
    checks:{
      invalidPeriodsRejected:invalid.length+1,adjacentTotalsMatch:true,
      bonusOpening:welcome.totals.bonus,emptyWindowEntries:empty.entries,
      nextMicrosecond:micro.totals.deposit,
      firstSettlementMicrosecond:{linkedReceipts:booking.receipts,issued:booking.receiptIssuances},
      concurrentCommit:{entriesInSnapshot:concurrent.snapshot.ledgerEntries,
        entriesOnNextRead:result.snapshot.ledgerEntries,closedPeriodUnchanged:true},
      compensatedWalletError:{status:broken.status,affected:negative.walletsWithDifferences,
        signed:negative.signedDifference,absolute:negative.absoluteDifference},
      extraTableFee:{status:wrongFee.status,unbalancedTables:wrongFee.snapshot.unbalancedTables,
        receiptDiscrepancies:wrongFee.snapshot.receiptDiscrepancies},
      restored:restored.status,
    },
  }
}

async function main() {
  const args=process.argv.slice(2)
  const save=args.length===1 && args[0]==='--evidence'
  const custom=args.length===2 ? windowOf(...args) : null
  assert(save || custom || args.length===0)
  if (custom) validate(custom)
  phase = 'temporary native PostgreSQL'
  const result = await withIsolatedPostgres(sql=>run(sql,custom),{max:4})
  const json=JSON.stringify(result,null,2)+'\n'
  assert(!/@|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}|eyJ|"(?:id|user_id|wallet_id|description|password|token|key)"/i.test(json))
  if (save) {
    const dir=path.join(__dirname,'../docs/gli/evidencias/continuidade')
    fs.mkdirSync(dir,{recursive:true})
    fs.writeFileSync(path.join(dir,'periodo.json'),json,{flag:'wx'})
  }
  process.stdout.write(json)
  if (result.status!=='RECONCILED') process.exitCode=2
}
if (require.main===module) main().catch(()=>{
  // Do not export PostgreSQL diagnostics, local paths, private row data or SQL.
  console.error(JSON.stringify({status:'FAIL',phase}))
  process.exitCode=1
})
module.exports = {seed}
