// Standalone integrity check for an extracted, internal review kit. Node built-ins only.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const digest = data => createHash('sha256').update(data).digest('hex')

function inventory(dir) {
  const files = {}
  function scan(base) {
    for (const name of fs.readdirSync(base).sort()) {
      const file = path.join(base,name)
      const relative = path.relative(dir,file).split(path.sep).join('/')
      const stat = fs.lstatSync(file)
      assert(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name) && !stat.isSymbolicLink(),'Entrada inesperada')
      if (stat.isDirectory()) {
        assert.equal(relative,'dados','Directório inesperado')
        scan(file)
      } else {
        assert(stat.isFile(),'Ficheiro irregular')
        if (relative !== 'inventario.json') files[relative] = digest(fs.readFileSync(file))
      }
    }
  }
  scan(dir)
  return files
}
function verify(dir,reference) {
  const files = inventory(dir)
  const raw = fs.readFileSync(path.join(dir,'inventario.json'))
  if(reference) assert.equal(digest(raw),reference.toLowerCase(),'Referência externa divergente')
  assert.deepEqual(files,JSON.parse(raw),'Ficheiro extra, ausente ou alterado')
  const read = name=>JSON.parse(fs.readFileSync(path.join(dir,'dados',name+'.json'),'utf8'))
  const m = read('manifesto')
  assert.equal(m.target,'local-websocket-hour')
  assert.equal(m.sample,'baralhos.jsonl')
  assert.equal(Object.keys(m.evidence).length,17)
  for(const [name,sha] of Object.entries(m.evidence)) {
    assert(/^docs\/gli\/evidencias\/candidata\/[a-z]+\.json$/.test(name))
    assert.equal(files['dados/'+path.basename(name)],sha)
  }
  assert.equal(Object.keys(m.hour).length,11)
  for(const [name,sha] of Object.entries(m.hour)) {
    assert(/^docs\/gli\/evidencias\/websockets\/[a-z]+\.json$/.test(name))
    assert.equal(files['dados/ws-'+path.basename(name)],sha)
  }
  const ws = read('ws-hora'), v = read('ws-versao'), totals = read('ws-reconciliacao')
  assert.deepEqual(v.files,Object.fromEntries(Object.entries(m.files).filter(([f])=>!f.startsWith('scripts/'))))
  assert.equal(digest(JSON.stringify(v.files)),v.hash)
  assert(ws.actualLiveMs>=3600000 && ws.boards===25 && ws.cycles===6 && ws.accounts===140 && ws.peakSockets===140)
  assert(ws.counts.cards===6000 && ws.counts.finished===150 && ws.counts.receipts===600)
  assert(ws.counter.handRecovery===150 && ws.counter.missedChatRecovered===150 && ws.counter.unexpectedDisconnects===0)
  assert(ws.counter.tableSent>=1500 && ws.counter.tableReceived===4*ws.counter.tableSent-150)
  assert(ws.delivery.matched===23850 && ws.delivery.duplicate===0 && ws.delivery.missing===0 && ws.delivery.unknown===0)
  assert(ws.monitor.status==='OK_LOCAL' && ws.monitor.ptp.incidents===0 && ws.combined.peakPerSecond<=100)
  assert(totals.finished===152 && totals.receipts===608 && totals.totals.difference===0 && totals.open===0)
  const checks=read('ws-validacao')
  assert(checks.lint.warnings===0 && checks.lint.errors===0 && checks.lint.files>0)
  assert(['lint','typecheck','test','test:db'].every(key=>checks.exitCodes[key]===0))
  assert(read('ws-navegador').tableChat.orderedWithoutDuplicates && read('ws-privacidade').preflight.length===27)
  assert.equal(files['dados/baralhos.jsonl'],m.sha256)
  const lines=fs.readFileSync(path.join(dir,'dados/baralhos.jsonl'),'utf8').split('\n')
  assert.equal(lines.pop(),'')
  assert(lines.length===m.count && m.count>0 && m.count<=100000)
  for(const line of lines) {
    const deck = JSON.parse(line)
    assert(Array.isArray(deck) && deck.length===40 && new Set(deck).size===40 &&
      deck.every(c=>typeof c==='string' && /^(hearts|diamonds|clubs|spades)-(2|3|4|5|6|7|Q|J|K|A)$/.test(c)))
  }
  const u = read('atualizacao'), p = read('pausa'), t = read('mesas'), a = read('propostas')
  assert(u.applied.length===6 && u.parity.cleanMatch && u.ledger.mismatches===0 && u.ledger.receipts===12)
  for(const {name,sha256} of u.applied) assert.equal(m.files['supabase/migrations/'+name+'.sql'],sha256)
  assert(p.controlsAfter===27 && p.detectedBefore.length===7 && p.duplicateRefunds===0 && p.manualPlayDenied)
  assert(p.pauseFirst.refunds===1 && p.pauseFirst.cards===0 && p.dealFirst.cards===40 && p.dealFirst.refunds===0)
  assert(t.tables===25 && t.totals.finished===25 && t.totals.receipts===100 && t.unexpectedErrors===0)
  assert(a.audit.decisions===a.candidates && a.audit.inconsistent_offers===0 && a.audit.inconsistent_seats===0)
  const b = read('publico'), d = read('prazos'), h = read('apoio'), q = read('validacao')
  assert(b.checked===12 && b.errors===0 && d.invitation.state==='expired' && d.invitation.debits===0)
  assert(h.resolutionsWithoutReplyRefused===2 && h.otherPlayerHidden && h.permissions.revokedSessionDenied)
  assert(read('periodo').status==='RECONCILED' && read('recuperacao').physical.damagedDestinationRejected)
  assert(read('movel').chat.sameKeyRows===1 && read('lugares').deadlines.pending===0)
  assert(read('baralho').functionSha256===m.functionSha256 && read('baralho').cases.length===12)
  assert(Math.abs(read('relogio').after.guestMinusHostMs)<=1000)
  assert(q.tasks.length===8 && q.tasks.every(x=>x.code===0))
  return {files:Object.keys(files).length,decks:lines.length,sha256:digest(raw)}
}
module.exports={inventory,verify}
if(require.main===module) {
  try {
    assert(process.argv.length<=3 && (!process.argv[2] || /^[a-f0-9]{64}$/i.test(process.argv[2])))
    const r=verify(__dirname,process.argv[2])
    console.log(`OK · ${r.files} ficheiros · ${r.decks} baralhos · inventário SHA-256 ${r.sha256}`)
    if(!process.argv[2]) console.log('Conferência interna. Falta comparar a referência independente.')
  } catch {
    console.error('FALHOU · verificar a extracção, a referência e a integridade dos resultados.')
    process.exitCode=1
  }
}
