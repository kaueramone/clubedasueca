// Validate the local technical dossier. No network or access to environment secrets.
'use strict'
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const {candidateNames}=require('../tests/database-schema.cjs')
const {databaseHour}=require('../tests/clock-monitor.cjs')
const folder=path.resolve(__dirname,'../docs/gli/evidencias/identidade')
const load=name=>JSON.parse(fs.readFileSync(path.join(folder,name+'.json'),'utf8'))
const hour=load('hora'), verification=load('validacao'), state=load('reconciliacao')
const evalRun=load('avaliacao'), point=load('recuperacao'), app=load('aplicacao')
const upgrade=load('atualizacao'), pages=load('publico')
const sha=createHash('sha256')
for (const name of candidateNames)
  sha.update(fs.readFileSync(path.join(__dirname,'../supabase/migrations',name+'.sql'),'utf8').replaceAll('\r\n','\n'))
assert.equal(sha.digest('hex'),state.sqlSha256)
assert.deepEqual(state.migrationFiles,candidateNames)
assert.equal(verification.revision,app.revision)
assert(/^[a-f0-9]{40}$/.test(app.revision))
assert.deepEqual(verification.checks.map(c=>c.suite),[
  'lint','typecheck','test','test:candidate','test:db','test:upgrade','test:continuity','test:public','test:candidate-recovery'])
assert(verification.checks.every(c=>c.exit===0 && Date.parse(c.endedAt)>Date.parse(c.startedAt)))
assert.equal(app.status,'PASS')
assert.equal(app.externalAttempts,0)
assert(pages.checked===12 && pages.errors===0 && pages.blockedOutsideOrigin===0)
assert(upgrade.identity && upgrade.finalParity.cleanMatch && upgrade.finalParity.admissionDenied &&
  upgrade.finalParity.preservedTables>=49 && upgrade.ledger.mismatches===0)
assert.equal(point.status,'PASS')
assert(point.lastMigration===candidateNames.at(-1) && point.restoredTables>=53 &&
  point.candidateChecks.limitsEnforced && point.afterNewCredit.mismatches===0)
assert(evalRun.target==='loopback' && evalRun.mode==='check' && evalRun.revoked===6 && evalRun.reviewers===2 &&
  evalRun.players===4 && evalRun.automaticTotp)
const doc=evalRun.document
assert(doc.aal1Denied && doc.syntheticDocument && doc.peerDenied && doc.creditDenials===2 &&
  doc.independentApproval && doc.authenticityVerified===false && doc.demoCreditsAdded===50 && doc.depositCount===1)
function verifyRun(hour,state,initial) {
  assert.deepEqual(state.migrationFiles,candidateNames)
  assert.equal(state.sqlSha256,upgradeFingerprint)
  assert.deepEqual(hour.monitor.postgres,databaseHour(hour))
  assert.equal(hour.monitor.ptp.incidents,0)
  assert(hour.target==='local-supabase' && hour.requestedMinutes===60 && hour.actualLiveMs>=3600000 &&
    Date.parse(hour.endedAt)-Date.parse(hour.startedAt)>=3600000 && hour.boards===25 && hour.cycles===6 &&
    hour.accounts===140 && hour.peakSockets===140 && hour.waiting===20 && hour.seekers===20)
  if(initial) {
    // Preserve the original alarm, check all 241 readings and independently check
    // the strict 240 scheduled readings in [0,3600). Do not rewrite the run.
    assert.equal(hour.monitor.status,'ALARM')
    assert.deepEqual(hour.monitor.postgres.alarms,['SAMPLE_COUNT'])
    assert.equal(hour.monitor.postgres.valid,241)
    assert.equal(hour.observations.length,241)
    assert(hour.observations.at(-1).s>=3600 && hour.observations.at(-1).s<=3601)
    assert.deepEqual(databaseHour({...hour,observations:hour.observations.slice(0,240)}).alarms,[])
  } else {
    assert.equal(hour.monitor.status,'OK_LOCAL')
    assert.deepEqual(hour.monitor.postgres.alarms,[])
    assert.equal(hour.monitor.postgres.valid,240)
    assert.equal(hour.observations.length,240)
    assert(hour.observations.every(p=>p.waiting>=20))
  }
  assert.equal(state.ledger.cancelled,hour.waiting)
  assert(hour.observations.some(p=>p.playing===25) &&
    hour.observations.every(p=>p.sockets<=140 && p.playing<=25 && p.peakMessages<=100))
  const {counter:c,delivery:d,counts:k}=hour
  assert.equal(c.gameEvents,d.matched+d.opening+d.returning)
  assert.equal(hour.trace.gameFrames,c.gameEvents+hour.trace.staleGameCallbacks)
  if(!initial) {
    assert.equal(d.opening,1)
    assert.equal(d.returning,0)
    assert.deepEqual(hour.trace.exceptions,[{series:2,table:18,seat:3,kind:'opening',move:0}])
  }
  assert(c.finished===150 && c.manual===6000 && c.offlineSeats===150 && c.handRecovery===150 &&
    c.missedChatRecovered===150 && c.refreshed===140 && !c.unexpectedDisconnects && c.search>0 && c.lobby>0)
  assert(d.matched===4*c.manual-c.offlineSeats && d.missing===0 && d.unknown===0 && d.duplicate===0 &&
    c.duplicateEvents===0 && !hour.trace.unparsedFrames && hour.trace.byTable.length===600)
  assert(c.tableSent>0 && c.tableReceived===4*c.tableSent-c.offlineSeats &&
    c.privateSent>0 && c.privateSent===c.privateReceived && c.communitySent>0 && c.communityReceived===10*c.communitySent)
  assert(hour.combined.peakPerSecond<=100 && hour.outgoingJoins.peakPerSecond<=100)
  const {ledger,controls}=state
  assert(controls.administrators===0 && controls.approvals===140 && controls.factors===140 &&
    controls.admissions===620 && controls.inconsistent===0 && controls.decisions===140)
  assert(k.finished===150 && k.receipts===600 && k.debits===600 && k.cards===6000 && !k.unfinished &&
    ledger.finished===k.finished && ledger.receipts===k.receipts && ledger.moves===k.cards && ledger.open===0 &&
    ledger.totals.issued===14000 && ledger.totals.difference===0 && ledger.waitingRefunds===20)
}
const upgradeFingerprint=state.sqlSha256
const first=load('hora-inicial')
verifyRun(first,load('reconciliacao-inicial'),true)
assert(Date.parse(hour.startedAt)>Date.parse(first.endedAt))
verifyRun(hour,state,false)
for (const file of fs.readdirSync(folder)) {
  assert(/^[a-z-]+\.json$/.test(file))
  const source=fs.readFileSync(path.join(folder,file),'utf8')
  assert(!/access_token|refresh_token|service_role_key|signedUrl|Bearer\s|@example\.invalid|eyJ[a-zA-Z0-9_-]{20,}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i.test(source),file)
}
console.log('Verified two runs including initial SAMPLE_COUNT alarm and final 240 readings.',
  app.revision,hour.counter.finished,'matches',hour.delivery.matched,'deliveries',state.ledger.totals.difference,'credit difference')
