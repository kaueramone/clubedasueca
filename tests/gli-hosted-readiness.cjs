// Frozen observations. This command verifies consistency only and never authorizes cutover.
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const path=require('node:path')
const read=name=>require('../docs/gli/evidencias/'+name+'.json')
const record={
  operations:read('operacao-alojada'),recovery:read('origem-alojada'),ledger:read('reconciliacao-alojada'),
  storage:read('ficheiros-publicos'),edge:read('servico-publico'),dns:read('correio-dns'),
  expiry:read('auditoria-expiracao'),session:read('sessao-expirada'),
  schema:require('../docs/gli/esquema-local.json'),
}
const parse=value=>Date.parse(value.replace(' ','T').replace(/\+00$/,'Z'))
function verify({operations:op,recovery,ledger,storage,edge,dns,expiry,session,schema}) {
  const {supabase:db,vercel:web,mail}=op
  assert.ok(web.ready && web.previousReady && web.aliasMatches)
  assert.equal(web.commit,recovery.productionCommit)
  assert.equal(schema.revision,web.commit)
  assert.ok(schema.individualAndGroupedEqual && schema.rollbackVerified && schema.negativeMigrationOrderDetected)
  assert.equal(new Set(schema.comparison.map(c=>c.section)).size,16)
  assert.equal(schema.comparison.length,16)
  for(const entry of schema.comparison){
    const ref=schema.report.find(r=>r.section===entry.section)
    assert.equal(entry.local,ref.objects)
    assert.equal(entry.equal,entry.local===entry.observed && entry.observedSha256===ref.sha256)
  }
  assert.deepEqual(schema.comparison.filter(c=>!c.equal).map(c=>c.section).sort(),
    ['routine_bodies','routine_grants','triggers'])
  assert.equal(schema.parity,false)
  assert.notEqual(web.commit,web.previousCommit)
  assert.equal(web.namesVerified,edge.domains)
  assert.equal(web.requiredConfigNamesChecked,16)
  assert.deepEqual(web.missingCheckedNames,[])
  assert.equal(web.valuesTested,false)
  assert.equal(web.rollbacksPerformed,0)
  assert.equal(web.plan,'hobby')
  assert.equal(db.plan,'free')
  assert.equal(db.status,'ACTIVE_HEALTHY')
  assert.deepEqual([...mail.verifiedDomains].sort(),[...new Set(dns.rows.map(r=>r.domain))].sort())
  assert.equal(mail.messagesSent,0)
  assert.equal(db.vault_references,3)
  assert.equal(db.latest_migration,'20261230102254')
  assert.equal(db.migration_count,22)
  assert.equal(db.objects,storage.objects+db.private_objects)
  assert.equal(db.missing_metadata,0)
  const span=parse(db.until_ts)-parse(db.since_ts)
  assert.equal(span,600000)
  assert.deepEqual(db.tasks.map(r=>r.task).sort(),['expiry','owner','watchdog'])
  for(const t of db.tasks)assert.ok(t.every_minute && t.runs===10 && t.minutes===10 && t.succeeded===10)
  assert.deepEqual(db.http_aggregate,{ok:10,total:10,minutes:10})
  assert.equal(new Set(db.preflight.map(r=>r.control)).size,27)
  assert.equal(db.preflight.length,27)
  assert.equal(db.preflight.filter(r=>r.state==='presente e permissões básicas verificadas').length,18)
  assert.ok(db.preflight.every(r=>!/(ausente|verificar |rever |sem publicação|sem RPC|inactivo)/i.test(r.state)))
  assert.ok(ledger.wallets_checked>0)
  for(const name of ['mismatches','invalid_balances','missing_wallets','points_to_review','other_wallet_modes','unmatched_receipts'])assert.equal(ledger[name],0)
  assert.ok(expiry.rollbackVerified && expiry.idempotent && !expiry.productionChanged)
  assert.equal(expiry.before.stakeRecorded,false)
  assert.deepEqual(expiry.after,{refunds:2,restored:2,unaffected:1,expiryEvents:1,stakeRecorded:true})
  assert.equal(session.cases.length,6)
  assert.ok(session.external===0 && session.exchanges===6 && session.cases.every(c=>
    c.status===(c.route==='/'?200:307) && c.cleared===(c.split?2:1) && c.noRetry))
}
verify(record)
execFileSync(process.execPath,[path.join(__dirname,'gli-infra-mfa-verify.cjs')],{windowsHide:true})
for(const name of ['origin-restore','hosted-edge','mail-readiness','storage-public']){
  execFileSync(process.execPath,[path.join(__dirname,'gli-'+name+'.cjs'),'--verify'],{windowsHide:true})
}
const defects=[
  r=>{r.operations.vercel.commit='changed'},
  r=>{r.operations.supabase.tasks[2].minutes=9},
  r=>{r.operations.supabase.http_aggregate.ok=9},
  r=>{r.operations.supabase.preflight.pop()},
  r=>{r.operations.supabase.private_objects=0},
  r=>{r.operations.mail.verifiedDomains.pop()},
  r=>{r.ledger.mismatches++},
  r=>{r.expiry.after.refunds++},
  r=>{r.session.cases[0].noRetry=false},
  r=>{r.schema.parity=true},
  r=>{r.schema.comparison[0].observed++},
]
for(const defect of defects){
  const copy=structuredClone(record)
  defect(copy)
  assert.throws(()=>verify(copy),{code:'ERR_ASSERTION'})
}
console.log('PASS recorded evidence and '+defects.length+' negative checks. Hosted disaster recovery remains unverified.')
