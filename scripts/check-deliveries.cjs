// Offline consistency check of the dedicated post-fix run. This does not
// change the outcome of the older aggregate-only run or certify a release.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {checkRun,catalogue}=require('./check-local-mobile.cjs')
const {checkHistory}=require('./check-game-record.cjs')
const {instant,databaseHour,limits}=require('../tests/clock-monitor.cjs')
const read=name=>JSON.parse(fs.readFileSync(path.join(__dirname,'../docs/gli/evidencias',name+'.json'),'utf8'))
const proof=name=>read('entregas/'+name)

function seats(run,cycles,boards) {
  const {byTable,gameFrames,unparsedFrames,staleGameCallbacks,exceptions}=run.trace
  assert.equal(unparsedFrames,0)
  assert.equal(staleGameCallbacks,0)
  assert.equal(gameFrames,run.counter.gameEvents)
  assert.equal(byTable.length,4*cycles*boards)
  const totals={matched:0,missing:0,duplicate:0,opening:0,returning:0,unknown:0}
  const index=new Map(), transitions=[]
  for(const row of byTable) {
    const {series,table,seat}=row
    assert(row.complete===true && [series,table,seat].every(Number.isInteger))
    assert(series>=1 && series<=cycles && table>=1 && table<=boards && seat>=0 && seat<4)
    const key=series+'/'+table
    if(!index.has(key))index.set(key,new Map())
    const game=index.get(key)
    assert(!game.has(seat))
    game.set(seat,row.matched)
    assert([39,40].includes(row.matched))
    assert([0,1].includes(row.opening) && [0,1].includes(row.returning))
    assert(!row.returning || row.matched===39)
    for(const field of Object.keys(totals)) {
      assert(Number.isInteger(row[field]) && row[field]>=0)
      totals[field]+=row[field]
    }
    if(row.opening)transitions.push({series,table,seat,kind:'opening',move:0})
    if(row.returning)transitions.push({series,table,seat,kind:'returning'})
  }
  assert.equal(index.size,cycles*boards)
  for(const table of index.values())assert.deepEqual([...table.values()].sort(),[39,40,40,40])
  assert.deepEqual(totals,run.delivery)
  assert.equal(totals.missing+totals.duplicate+totals.unknown,0)
  assert.equal(totals.matched,cycles*boards*159)
  // Diagnostics are capped by the load generator. Fail on incomplete evidence.
  assert.equal(exceptions.length,transitions.length)
  for(const entry of exceptions) {
    const {series,table,seat,kind,move}=entry
    const i=transitions.findIndex(t=>t.series===series && t.table===table && t.seat===seat && t.kind===kind)
    assert(i>=0)
    assert(kind==='opening' ? move===0 : Number.isInteger(move) && move>0 && move<=40)
    transitions.splice(i,1)
  }
}

function time(run) {
  const {monitor:m}=run
  assert.equal(m.status,'OK_LOCAL')
  assert.deepEqual(m.limits,limits)
  assert.deepEqual(m.postgres,databaseHour(run))
  assert.equal(m.postgres.alarms.length,0)
  assert(m.independentUtcVerified===false && m.restartPersistenceVerified===false)
  assert.equal(m.ptp.incidents,0)
  assert.equal(m.ptp.lastState,'OK')
  assert(m.ptp.readings.length>=240)
  let previous
  for(const point of m.ptp.readings) {
    assert.equal(point.alarms.length,0)
    assert.deepEqual(point.observed,instant(point.observed.utc))
    const t=Date.parse(point.observed.utc)
    if(previous)assert(t>previous && t-previous<=limits.freshnessMs)
    else assert(t<=Date.parse(run.startedAt))
    assert(point.reference==='Hyper-V PTP' && point.activeClocksource==='hyperv_clocksource_tsc_page')
    assert(point.timesyncdActive===false && point.maxAbsOffsetMs>=0 && point.maxAbsOffsetMs<=limits.offsetMs &&
      point.maxSpreadMs>=0 && point.maxSpreadMs<=limits.spreadMs)
    previous=t
  }
  assert(Math.abs(previous-Date.parse(run.endedAt))<=limits.freshnessMs)
}
function main() {
  const historical=read('movel-final-falha')
  assert(historical.status==='FAIL' && historical.counter.gameEvents===historical.expectedGameEvents+1)
  const old=proof('catalogo-anterior'), next=proof('catalogo-instalado')
  assert.equal(old.catalogueSha256,read('catalogo-final').catalogueSha256)
  const a=catalogue(old),b=catalogue(next)
  assert.deepEqual(a.groups,b.groups)
  assert.equal(a.functions.length,b.functions.length)
  const changed=[]
  a.functions.forEach(({sha256,...meta},i)=>{
    const {sha256:updated,...other}=b.functions[i]
    assert.deepEqual(meta,other)
    if(sha256!==updated)changed.push(meta.signature)
  })
  assert.deepEqual(changed,['private.process_join_game(uuid,uuid,text)','public.deal_cards_for_game(uuid)'])
  const cold=proof('abertura-frio')
  assert(cold.status==='FAIL' && cold.gameEvents===40 && cold.openingEvents.length===0)
  for(const name of ['abertura-antes','abertura-marcador','abertura-depois','filtro']) {
    const r=proof(name), before=['abertura-antes','abertura-marcador'].includes(name)
    assert.equal(r.mode,before?'before':'after')
    assert.equal(r.privateHandsChecked,4)
    assert.equal(r.distinctOpeningCommits,1)
    assert.equal(r.openingEvents.length,before?2:1)
    if(before)assert.deepEqual(r.openingEvents[0],{turn:0,status:'playing',trumpPresent:false})
    assert.deepEqual(r.delivery,{matched:40,missing:0,duplicate:0,opening:1,returning:0,unknown:before?1:0})
    assert.deepEqual(r.openingEvents.at(-1),{turn:1,status:'playing',trumpPresent:true})
    assert.equal(r.gameEvents,before?42:41)
    assert.deepEqual([r.moves,r.debits,r.receipts,r.settlements,r.delivery.matched],[40,4,4,1,40])
    if(name!=='abertura-antes')assert(r.markerAttempts>=1)
  }
  assert.deepEqual(proof('filtro').replay,{actualRefreshes:41,syntheticRepeatsSuppressed:40,terminalRechecks:1})
  const pilot=proof('piloto'),hour=proof('hora')
  checkRun(pilot,5,1,170/60)
  seats(pilot,1,5)
  checkRun(hour,25,6,60)
  seats(hour,6,25)
  time(hour)
  const boot=proof('reinicio'), web=proof('navegador'), privacy=proof('privacidade')
  assert(boot.status==='PASS' && boot.restart.offlineMs>=30000 && boot.restart.connectionRefusals===2)
  assert.deepEqual(boot.restart.unauthorizedHttp,[401,401])
  assert.deepEqual(boot.restart.concurrentProcessed,[0,1])
  assert(boot.restart.forcedProcessStop && boot.restart.sameTurnAndFourFullHands && boot.expiredTurnsProcessed===1)
  assert(boot.points===120 && boot.processingLagMs>=0 && !boot.clock.overOneSecond)
  assert(boot.restart.earlyProcessed===0 && boot.restart.retryProcessed===0 && boot.restart.validAutomaticCard)
  assert(boot.lateMoveRefused && boot.automatic===1 && boot.manual===39 && boot.receipts===4)
  assert(web.contexts===4 && web.manualMoves===40 && web.tableChat.orderedWithoutDuplicates && web.offlineRecovery.unchangedHand)
  assert(web.completedTricksCheckedPerScreen===10 && web.identicalOrderedReplayCardsPerScreen===40)
  assert(web.privateSnapshotsChecked>0 && web.initialDistinctCards===40 && web.scoreTotal===120)
  assert(web.networkEmulation.touch && !web.networkEmulation.physicalDevice && web.timer.samples===40)
  assert(web.tableChat.messages===3 && web.tableChat.recoveredViewsBeforeReply===4)
  assert(web.uncaughtPageErrors===0 && web.receipts===4 && web.timer.maxAbsoluteErrorSeconds<=2)
  assert(privacy.preflight.length===20 && privacy.serverFunctionsDenied===3 && privacy.missingDocumentCreditRefused)
  assert(privacy.balanceRecovered && privacy.recipientReadOnly)
  assert.deepEqual(privacy.privateMessageDeliveries,{sender:1,recipient:1,unrelated:0})
  assert.deepEqual(privacy.walletEvents,{owner:2,other:0})
  const ledger=proof('reconciliacao')
  assert.equal(ledger.finished,4+5+150+1+1+1)
  assert.deepEqual([ledger.recalled,ledger.moves,ledger.tricks,ledger.receipts,ledger.automatic,ledger.open],
    [ledger.finished,40*ledger.finished,10*ledger.finished,4*ledger.finished,1,0])
  assert(ledger.cancelled===41 && ledger.waitingRefunds===41 && ledger.debits===ledger.receipts+41)
  assert(ledger.accounts===140 && ledger.manual+ledger.automatic===ledger.moves && ledger.automaticGames===1)
  assert(ledger.totals.issued===14000 && ledger.totals.difference===0)
  const {issued,debited,waitingRefunds,settlementsPaid,wallets,house}=ledger.totals
  assert(issued===wallets+house && debited===waitingRefunds+settlementsPaid+house)
  assert.equal(debited,40*(ledger.finished-1)+200+waitingRefunds)
  checkHistory(proof('historico'))
  const last=proof('relogio')
  assert(Date.parse(last.observedAt)>=Date.parse(hour.endedAt) && Math.abs(last.after.guestMinusHostMs)<=limits.offsetMs)
  console.log('Arquivo conferido · '+hour.delivery.matched+' entregas por turno e destinatário, '
    +ledger.finished+' partidas e '+ledger.receipts+' recibos. A causa histórica permanece indeterminada.')
}
if(require.main===module)main()
module.exports={seats,time}
