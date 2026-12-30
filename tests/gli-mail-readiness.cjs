// Compare only the ten public mail records listed in the two tracked zone
// fragments. No recipient, API token, mail connection or DNS write.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { Resolver } = require('node:dns/promises')
const { createHash } = require('node:crypto')

const domains = ['clubedasueca.co.mz','clubedasueca.pt']
const records = [
  ['resend._domainkey','TXT','DKIM'],
  ['send','MX','MX'],
  ['send','TXT','SPF'],
  ['rsend','CNAME','CNAME'],
  ['_dmarc','TXT','DMARC'],
]

function configuration() {
  const checks = []
  const source = createHash('sha256')
  for (const domain of domains) {
    const file = path.join(__dirname,'../supabase/email-dns',domain+'.zone')
    const zone = fs.readFileSync(file,'utf8').replaceAll('\r\n','\n').trim()
    source.update(zone+'\n')
    const lines = zone.split('\n')
    assert.ok(lines.shift()==='$ORIGIN '+domain+'.')
    assert.ok(/^\$TTL \d+$/.test(lines.shift()))
    assert.equal(lines.length,records.length)
    for (const [label,type,kind] of records) {
      const start = label+' IN '+type+' '
      const matching = lines.filter(line=>line.startsWith(start))
      assert.equal(matching.length,1)
      const value = matching[0].slice(start.length)
      const expected = type==='TXT' ? JSON.parse(value) : value
      assert.ok(typeof expected==='string' && expected.length>0)
      checks.push({domain,label,type,kind,expected})
    }
  }
  return {checks,source:source.digest('hex')}
}

function normalize(kind,text) {
  const value = text.trim()
  if(kind==='CNAME'||kind==='MX') return value.toLowerCase().replace(/\.$/,'')
  if(kind==='SPF') return value.toLowerCase().replace(/[ \t]+/g,' ')
  if(kind==='DKIM') return value.replace(/[ \t]/g,'') // key material is case-sensitive
  const tags = value.split(';').map(x=>x.trim().replace(/\s*=\s*/,'=')).filter(Boolean)
  return [tags[0],...tags.slice(1).sort()].join(';')
}

function matches(check,answers) {
  const {kind,expected} = check
  const values = answers.map(answer=>{
    if(kind==='CNAME') return answer
    if(kind==='MX') return answer.priority+' '+answer.exchange
    return answer.join('') // DNS TXT strings form a single record
  })
  return values.length===1 && normalize(kind,values[0])===normalize(kind,expected)
}

function selfTest(checks) {
  for(const item of checks) {
    const {kind,expected} = item
    const [priority,exchange] = expected.split(' ')
    const answer = kind==='MX' ? {priority:Number(priority),exchange:exchange.slice(0,-1).toUpperCase()}
      : kind==='CNAME' ? expected.slice(0,-1).toUpperCase() : [expected.slice(0,4),expected.slice(4)]
    assert.ok(matches(item,[answer]))
    assert.ok(!matches(item,[]) && !matches(item,[answer,answer]))
    assert.ok(!matches({...item,expected:expected+'-invalid'},[answer]))
  }
  assert.ok(!matches({kind:'DKIM',expected:'p=Ab'},[['p=aB']]))
  assert.ok(!matches({kind:'MX',expected:'10 mail.invalid.'},[{priority:20,exchange:'mail.invalid'}]))
}

async function observe(check) {
  const {domain,label,type,kind} = check
  const row = {domain,label,type,kind}
  try {
    const resolver = new Resolver({timeout:5000,tries:1})
    const answers = await resolver.resolve(label+'.'+domain+'.',type)
    return {...row,result:matches(check,answers)?'match':'different'}
  } catch(error) {
    return {...row,result:['ENODATA','ENOTFOUND'].includes(error.code)?'absent':'unavailable'}
  }
}

async function main() {
  const {checks,source} = configuration()
  selfTest(checks)
  if (process.argv.length===2) return console.log('PASS offline mail DNS fixtures')
  assert.equal(process.argv.length,3)
  if (process.argv[2]==='--verify') {
    const report = JSON.parse(fs.readFileSync(path.join(__dirname,'../docs/gli/evidencias/correio-dns.json'),'utf8'))
    assert.ok(Date.parse(report.started)<=Date.parse(report.finished))
    assert.deepEqual(report,{
      status:'PASS',started:report.started,finished:report.finished,source,queries:checks.length,
      rows:checks.map(({domain,label,type,kind})=>({domain,label,type,kind,result:'match'})),
    })
    return console.log('PASS recorded mail DNS configuration')
  }
  assert.equal(process.argv[2],'--live')
  const started = new Date().toISOString()
  const rows = []
  for(const check of checks) rows.push(await observe(check))
  const pass = rows.every(row=>row.result==='match')
  console.log(JSON.stringify({status:pass?'PASS':'REVIEW',started,finished:new Date().toISOString(),
    source,queries:rows.length,rows},null,2))
  if (!pass) process.exitCode = 1
}
main().catch(()=>{console.error('FAIL gli-mail-readiness');process.exitCode=1})
