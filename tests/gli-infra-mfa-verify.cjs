// Offline check of recorded facts. No Auth client, Docker or credentials.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

function validate(report) {
  assert.equal(report.passed,true)
  assert.equal(report.target,'local-supabase')
  assert.equal(report.method,'cold physical volumes')
  assert.equal(report.sourceStopped,true)
  assert.equal(report.distinctVolumes,true)
  assert.equal(report.archive.comparedBeforeBoot,true)
  assert.equal(report.archive.truncatedStreamRejected,true)
  assert.equal(report.previousSessionsSignedOut,true)
  assert.equal(report.syntheticAccounts,3)
  assert.equal(report.freshLogins,3)
  assert.equal(report.preflight,27)
  assert.deepEqual(report.mfa,{
    type:'totp',sourceEnrolled:1,destinationEnrolled:0,sameVerifiedFactor:true,
    source:{passwordOnlyDenied:true,secondFactorAuthorized:true},
    restored:{passwordOnlyDenied:true,secondFactorRequired:true,freshTimeStep:true,secondFactorAuthorized:true},
    sessionsBeforeCopy:0,sessionsBeforeLogin:0,sessionsAfterLogout:0,
  })
  assert.equal(report.object.identical,true)
  assert.equal(report.object.deniedReaders,2)
  assert.equal(report.object.bytes,65536)
  assert.deepEqual(report.chatDeliveries,[1,1,0])
  assert.deepEqual(report.walletDeliveries,[1,0,0])
  assert.deepEqual(report.ledger,{mismatches:0,balance:300,open:0,transactions:5})
  const {copyAndRestoreMs,bootedMs,loginMs,storageMs,verifiedMs}=report.elapsedMs
  assert.ok(copyAndRestoreMs>0 && copyAndRestoreMs<=bootedMs && bootedMs<=loginMs &&
    loginMs<=storageMs && storageMs<=verifiedMs)
  assert.ok(Date.parse(report.measuredAt)-Date.parse(report.startedAt)>=verifiedMs-1)
}

try {
  assert.equal(process.argv.length,2)
  const report=JSON.parse(fs.readFileSync(path.join(__dirname,'../docs/gli/evidencias/restauro-mfa.json'),'utf8'))
  validate(report)
  for (const change of [{sameVerifiedFactor:false},{destinationEnrolled:1},{sessionsBeforeLogin:1},
    {restored:{...report.mfa.restored,passwordOnlyDenied:false}},
    {restored:{...report.mfa.restored,secondFactorAuthorized:false}}]) {
    assert.throws(()=>validate({...report,mfa:{...report.mfa,...change}}))
  }
  console.log('PASS offline cold recovery evidence and five negative MFA controls')
} catch { console.error('FAIL recorded MFA recovery'); process.exitCode=1 }
