// Cross-check the archived GLI mobile run without a database or network.
// This validates completeness and consistency. Authenticate the manifest separately.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const read = file => JSON.parse(readFileSync(join(__dirname,'../docs/gli/evidencias',file+'.json'),'utf8'))
function checkRun(r, boards, cycles, minutes) {
  const {counter:c,counts:g,timings:t,observations:points} = r
  const games = boards*cycles, cards = 40*games
  assert.equal(r.target,'local-supabase')
  assert.equal(r.boards,boards)
  assert.equal(r.cycles,cycles)
  assert.equal(r.requestedMinutes,minutes)
  assert(r.actualLiveMs>=minutes*60000 && r.totalMs>=r.actualLiveMs)
  assert(Math.abs(Date.parse(r.endedAt)-Date.parse(r.startedAt)-r.totalMs)<1000)
  assert.deepEqual([r.accounts,r.waiting,r.seekers,r.peakSockets,r.openedSockets],[140,20,20,140,140+games])
  assert.deepEqual([r.network.profiles['4G'].players,r.network.profiles['3G'].players],[112,28])
  for (const stream of [r.combined,r.outgoingJoins]) {
    assert(stream.peakPerSecond>0 && stream.peakPerSecond<=100 && stream.total>=stream.peakPerSecond)
  }
  assert(points.length>=Math.floor(minutes*4) && points.some(p=>p.playing===boards))
  for (const [i,p] of points.entries()) {
    assert(p.sockets<=140 && p.playing<=boards && Math.abs(p.offsetMs)<=1000)
    if(i>0) {
      assert(p.s>points[i-1].s && p.s-points[i-1].s<30)
      for (const key of ['moves','chat','recoveries','renewed','finished']) assert(p[key]>=points[i-1][key])
    }
  }
  assert(t.clockAbsoluteOffset.max<=1000 && t.clockAbsoluteOffset.n===points.length+2)
  assert.deepEqual([c.finished,g.finished,g.decks,g.unfinished,g.auto,g.receipts,g.debits,Number(g.total)],
    [games,games,games,0,0,games*4,games*4,14000])
  assert.deepEqual([c.manual,g.cards,c.views],[cards,cards,(cards+games)*4])
  if(r.delivery) {
    const d=r.delivery
    assert.deepEqual([d.matched,d.missing,d.duplicate,d.unknown],[cards*4-games,0,0,0])
    assert.equal(c.gameEvents,d.matched+d.opening+d.returning)
  } else assert.equal(c.gameEvents,cards*4-games)
  assert.deepEqual([c.unexpectedDisconnects,c.duplicateEvents,c.offlineSeats,c.handRecovery,
    c.missedChatRecovered,c.repeatedMessageIds,t.reconnectToRestoredView.n,t.ackToAllViews.n],
    [0,0,games,games,games,games,games,cards-games])
  assert.equal(c.refreshed,boards===5?2:140)
  assert.equal(r.refreshCalls.total,c.refreshed)
  assert(c.privateSent>0 && c.communitySent>0 && c.tableSent>=games*10 && c.lobby>0 && c.search>0)
  assert.equal(c.privateSent,c.privateReceived)
  assert.equal(c.communitySent*10,c.communityReceived)
  assert.equal(c.tableSent,g.chats)
  assert.equal(c.tableSent*4-games,c.tableReceived)
}
function catalogue(report) {
  const {measuredAt,target,catalogueSha256,...data}=report
  assert.equal(target,'isolated-local-supabase')
  assert.equal(createHash('sha256').update(JSON.stringify(data)).digest('hex'),catalogueSha256)
  assert(Date.parse(measuredAt)>0)
  return data
}
function main() {
  checkRun(read('movel-pilot'),5,1,170/60)
  const hour=read('movel-hour'), recheck=read('movel-recheck')
  checkRun(hour,25,6,60)
  checkRun(recheck,25,1,7)
  assert(recheck.peakRecovering>=2)
  // This is an archive consistency check. A known failed assertion remains a
  // failed assertion, even if all movements reconcile in the database.
  const failed=read('movel-final-falha'), c=failed.counter, audit=read('movel-conferencia')
  assert(failed.status==='FAIL' && failed.lastProgress.s>=3600)
  assert.deepEqual([c.manual,c.finished,c.handRecovery,c.missedChatRecovered,c.refreshed],[6000,150,150,150,140])
  assert.equal(failed.expectedGameEvents,4*c.manual-c.offlineSeats)
  assert.equal(c.gameEvents-failed.expectedGameEvents,1)
  assert(audit.recalled===332 && audit.receipts===1328 && audit.totals.difference===0)
  console.warn('HISTÓRICO · A segunda hora falhou a contagem de notificações de mesa (23 851/23 850).')
  const final=read('movel-entregas')
  checkRun(final,25,1,7)
  assert(final.delivery && Date.parse(final.startedAt)>Date.parse(audit.measuredAt))
  const before=catalogue(read('catalogo-hora')), after=catalogue(read('catalogo-final'))
  const newTurn=f=>f.signature==='private.start_next_sueca_turn()'
  assert(after.functions.some(newTurn))
  assert.deepEqual(before.functions,after.functions.filter(f=>!newTurn(f)))
  for(const key of Object.keys(before.groups)) {
    if(['column','trigger'].includes(key)) assert.notEqual(before.groups[key].sha256,after.groups[key].sha256)
    else assert.deepEqual(before.groups[key],after.groups[key])
  }
  const lock=read('movel-bloqueios'), deadline=read('movel-prazo'), privacy=read('movel-privacidade')
  assert(lock.acceptedTurn.nextTurnRemainingMs>=29500 && lock.lateTurn.refused && lock.invitation.debits===0)
  assert.equal(lock.invitation.state,'expired')
  assert(deadline.lateMoveRefused && deadline.expiredTurnsProcessed===1 && !deadline.clock.overOneSecond)
  assert(privacy.balanceRecovered && privacy.privateMessageDeliveries.unrelated===0 && privacy.walletEvents.other===0)
  const browser=read('navegacao-movel'), all=read('movel-reconciliacao')
  assert(browser.tableChat.orderedWithoutDuplicates && browser.offlineRecovery.unchangedHand)
  assert(browser.contexts===4 && browser.manualMoves===40 && browser.timer.maxAbsoluteErrorSeconds<=2)
  assert.equal(all.finished,5+150+25+1+1+150+25)
  assert.deepEqual([all.recalled,all.tricks,all.moves,all.receipts,all.automatic,all.open],
    [all.finished,all.finished*10,all.finished*40,all.finished*4,1,0])
  assert(all.totals.issued===14000 && all.totals.difference===0 && all.waitingRefunds===101)
  assert(Math.abs(read('relogio-final').after.guestMinusHostMs)<=1000)
  const clock=read('relogio-fecho')
  assert(Date.parse(clock.observedAt)>=Date.parse(final.endedAt) && Math.abs(clock.after.guestMinusHostMs)<=1000)
  console.log('Arquivo conferido · '+all.recalled+' partidas e '+all.receipts+' recibos conciliados. A verificação do arquivo não certifica o sistema.')
}
if(require.main===module) main()
module.exports={checkRun,catalogue}
