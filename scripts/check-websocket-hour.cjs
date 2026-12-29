// Offline checks for the post-lint WebSocket run. No database or credentials.
'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { checkRun, catalogue } = require('./check-local-mobile.cjs')
const { seats, time } = require('./check-deliveries.cjs')
const { checkHistory } = require('./check-game-record.cjs')
const { probe } = require('../tests/clock-monitor.cjs')
const base = path.join(__dirname,'../docs/gli/evidencias/websockets')
const names = ['catalogo','hora','navegador','privacidade','prazo','relogio','reconciliacao',
  'historico','versao','publico','validacao']
const hash = data => createHash('sha256').update(data).digest('hex')
const read = name => JSON.parse(readFileSync(path.join(base,name+'.json'),'utf8'))

function verifyHour(files) {
  const hour=read('hora')
  checkRun(hour,25,6,60)
  seats(hour,6,25)
  time(hour)
  const before=read('versao')
  assert(Date.parse(before.measuredAt)<=Date.parse(hour.startedAt))
  assert.equal(hash(JSON.stringify(before.files)),before.hash)
  if(files) {
    // Match the exact client, SQL and test files taken before the hour.
    const expected=Object.fromEntries(Object.entries(files).filter(([f])=>!f.startsWith('scripts/')))
    assert.deepEqual(before.files,expected,'Os ficheiros da aplicação ou dos testes mudaram durante o ensaio')
  }
  const clock=read('relogio')
  assert.deepEqual(probe(clock).alarms,[])
  assert(Date.parse(clock.observedAt)>=Date.parse(hour.endedAt))
  const catalog=read('catalogo')
  catalogue(catalog)
  assert(Date.parse(catalog.measuredAt)<=Date.parse(hour.startedAt))
  const d=read('prazo'), b=read('navegador'), p=read('privacidade')
  for(const test of [d,b,p]) assert(Date.parse(test.measuredAt)>Date.parse(hour.endedAt))
  assert(d.lateMoveRefused && d.automatic===1 && d.manual===39 && d.expiredTurnsProcessed===1 && !d.clock.overOneSecond)
  assert(b.contexts===4 && b.manualMoves===40 && b.receipts===4 && b.scoreTotal===120 && b.uncaughtPageErrors===0)
  assert(b.interruptions.deal.waitingActionsBlocked && b.interruptions.settlement.fromMissingResult)
  assert(b.offlineRecovery.unchangedHand && b.tableChat.orderedWithoutDuplicates && b.tableChat.messages===3)
  assert(b.identicalOrderedReplayCardsPerScreen===40 && b.completedTricksCheckedPerScreen===10)
  assert(p.preflight.length===27 && p.missingDocumentCreditRefused && p.serverFunctionsDenied===3)
  assert.deepEqual(p.privateMessageDeliveries,{sender:1,recipient:1,unrelated:0})
  assert.deepEqual(p.walletEvents,{owner:2,other:0})
  checkHistory(read('historico'))
  const ledger=read('reconciliacao'), t=ledger.totals
  // The hour, one timeout fixture and one separate browser match. One more
  // cancelled waiting room is deliberately opened by the privacy test.
  assert(ledger.synthetic && ledger.accounts===140 && ledger.finished===hour.counts.finished+2 && !ledger.open)
  assert(ledger.recalled===ledger.finished && ledger.moves===ledger.finished*40 && ledger.tricks===ledger.finished*10)
  assert(ledger.automatic===1 && ledger.manual===ledger.moves-1 && ledger.receipts===ledger.finished*4)
  assert(ledger.waitingRefunds===hour.waiting+1 && ledger.cancelled===ledger.waitingRefunds)
  assert(ledger.debits===ledger.receipts+ledger.waitingRefunds && t.issued===14000 && t.difference===0)
  assert(Math.round((t.issued-t.wallets-t.house)*100)===0)
  assert(Math.round((t.debited-t.waitingRefunds-t.house-t.settlementsPaid)*100)===0)
  const page=read('publico'), result=read('validacao')
  assert(page.checked===12 && page.errors===0)
  assert.equal(result.lint.errors,0)
  assert.equal(result.lint.warnings,0)
  assert(result.lint.files>0)
  for(const key of ['lint','typecheck','test','test:db']) assert.equal(result.exitCodes[key],0)
  return hour
}
module.exports={names, verifyHour}
if(require.main===module) {
  const h=verifyHour()
  console.log(`PASS · ${h.boards} mesas · ${h.counts.finished} partidas · ${h.delivery.matched} entregas · ${h.counter.handRecovery} reconexões`)
}
