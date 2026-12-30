// Public availability sample only. No target arguments, credential sources,
// cookie jar, browser scripts, automatic redirects or write operations.
const assert = require('node:assert/strict')
const { lookup } = require('node:dns')
const { get } = require('node:https')
const { performance } = require('node:perf_hooks')
const { readFileSync } = require('node:fs')
const path = require('node:path')

const primary = 'clubedasueca.co.mz'
const domains = [primary, 'clubedasueca.pt', 'clubedasueca.com.br', 'clubedasueca.com']
  .flatMap(domain => [domain, 'www.' + domain])
  .concat('clubedasueca.vercel.app')
const targets = domains.map(domain => [domain, '/']).concat([[primary, '/p/termos'], [primary, '/p/privacidade']])
const expected = {
  '/': ['id="welcome-title"', 'id="age-title"', 'href="/demo"', 'Jogar sem conta'],
  '/p/termos': ['Termos e Condições', 'mesa em espera é cancelada'],
  '/p/privacidade': ['Política de Privacidade', 'Pwned Passwords'],
}

function inspect(domain, route, code, headers, body) {
  const noCookie = !headers['set-cookie']
  if ([301,302,307,308].includes(code)) {
    // Validate the target against a probed domain, without requesting it again.
    const to = domains.find(host => headers.location === 'https://' + host + '/' || headers.location === 'https://' + host)
    if (route === '/' && domain !== primary && to && to !== domain && noCookie) return {redirect:to}
    return {error:'unexpected-redirect'}
  }
  if (code !== 200) return {error:'http-status'}
  const checks = {
    html: /^text\/html(?:;|$)/i.test(headers['content-type'] || ''),
    page: expected[route].every(marker => body.includes(marker)),
    frame: headers['x-frame-options'] === 'DENY',
    contentType: headers['x-content-type-options'] === 'nosniff',
    referrer: headers['referrer-policy'] === 'strict-origin-when-cross-origin',
    noCookie,
  }
  return checks
}

async function observe(domain, route) {
  assert.ok(targets.some(([d,r]) => d === domain && r === route))
  const began = performance.now()
  const row = {domain, route, dns:false, tls:false}
  await new Promise(resolve => {
    const req = get({
      hostname:domain, path:route, port:443, servername:domain, agent:false,
      minVersion:'TLSv1.2', rejectUnauthorized:true,
      signal:AbortSignal.timeout(12000),
      headers:{Accept:'text/html','Accept-Encoding':'identity','User-Agent':'ClubeDaSueca-Availability/1.0'},
      lookup(name, options, done) {
        lookup(name, options, (err, address, family) => {
          row.dns = !err && Boolean(Array.isArray(address) ? address.length : address)
          done(err,address,family)
        })
      },
    }, res => {
      const peer = res.socket.getPeerCertificate()
      const expires = Date.parse(peer.valid_to)
      const valid = Date.parse(peer.valid_from)
      const now = Date.now()
      row.tls = res.socket.authorized && valid <= now && now < expires
      row.version = res.socket.getProtocol()
      if (Number.isFinite(expires)) row.expiryUtc = new Date(expires).toISOString()
      row.status = res.statusCode
      const chunks = []
      let bytes = 0
      res.on('data', chunk => {
        bytes += chunk.length
        if (bytes > 768 * 1024) {
          row.error = 'size-limit'
          res.destroy()
        } else chunks.push(chunk)
      })
      res.on('end', () => {
        if (!res.complete) row.error = 'incomplete'
        if (!row.error) {
          const html = Buffer.concat(chunks).toString('utf8')
          Object.assign(row,inspect(domain,route,res.statusCode,res.headers,html))
          row.bytes = bytes
        }
        resolve()
      })
      res.on('error', () => { row.error ??= 'response'; resolve() })
      res.on('close', () => { if (!res.complete) row.error ??= 'incomplete'; resolve() })
    })
    req.on('error', error => {
      row.error ??= error.code === 'ABORT_ERR' ? 'timeout' : !row.dns ? 'resolution' : 'connection'
      resolve()
    })
  })
  row.elapsedMs = Math.round(performance.now()-began)
  return row
}

function valid(rows) {
  if (rows.length !== targets.length) return false
  for (const [domain,route] of targets) {
    const row = rows.find(item=>item.domain===domain && item.route===route)
    if (!row || row.error || !row.dns || !row.tls || !['TLSv1.2','TLSv1.3'].includes(row.version)) return false
    if (row.redirect) {
      if (route!=='/' || domain===primary || ![301,302,307,308].includes(row.status)) return false
      const seen = new Set([domain])
      let current = row
      while (current.redirect) {
        if (seen.has(current.redirect)) return false
        seen.add(current.redirect)
        current = rows.find(item=>item.domain===current.redirect && item.route==='/')
        if (!current) return false
      }
    } else if (row.status !== 200 ||
      !['html','page','frame','contentType','referrer','noCookie'].every(key=>row[key]===true)) return false
  }
  return true
}

// Check the evidence as of the sampling time, even after certificate renewal.
// Only summary fields may appear here. No live request is needed.
function verifyArchive(report) {
  const keys = (value,names) => assert.deepEqual(Object.keys(value).sort(),names.split(' ').sort())
  keys(report,'status started finished node method domains requests bodyBytes rows')
  assert.equal(report.status,'PASS')
  assert.equal(report.method,'anonymous public GET')
  assert.match(report.node,/^v\d+\.\d+\.\d+$/)
  assert.equal(report.domains,domains.length)
  assert.equal(report.requests,targets.length)
  assert.ok(valid(report.rows))
  assert.ok(Date.parse(report.started)<=Date.parse(report.finished))
  let bytes = 0
  for(const row of report.rows) {
    const shared = 'domain route dns tls version expiryUtc status bytes elapsedMs '
    keys(row, shared + (row.redirect?'redirect':'html page frame contentType referrer noCookie'))
    assert.ok(row.dns===true && row.tls===true)
    assert.ok(Date.parse(row.expiryUtc) > Date.parse(report.finished))
    assert.ok(Number.isSafeInteger(row.elapsedMs) && row.elapsedMs >= 0)
    assert.ok(Number.isSafeInteger(row.bytes) && row.bytes >= (row.redirect?0:1) && row.bytes <= 768*1024)
    bytes += row.bytes
  }
  assert.equal(bytes,report.bodyBytes)
}

function selfTest() {
  const headers = {
    'content-type':'text/html; charset=utf-8','x-frame-options':'DENY',
    'x-content-type-options':'nosniff','referrer-policy':'strict-origin-when-cross-origin',
  }
  const rows = targets.map(([domain,route])=>({
    domain,route,dns:true,tls:true,version:'TLSv1.3',status:200,
    ...inspect(domain,route,200,headers,expected[route].join(' ')),
  }))
  assert.ok(valid(rows))
  for (const change of [{tls:false},{dns:false},{version:'TLSv1'},{status:503},{noCookie:false},{page:false},{frame:false}])
    assert.ok(!valid([{...rows[0],...change},...rows.slice(1)]))
  assert.ok(!valid(rows.slice(1)))
  const secret = 'never-output'
  const response = inspect(primary,'/',200,{...headers,'set-cookie':[secret]},secret)
  assert.ok(!response.page && !response.noCookie && !JSON.stringify(response).includes(secret))
  const move = destination => inspect(domains[1],'/',308,{location:destination},'')
  assert.ok(move('https://outside.invalid/').error && move('http://'+primary+'/').error)
  assert.ok(move('https://'+primary+'/?token='+secret).error)
  rows[1] = {...rows[1],status:308,...move('https://'+primary+'/')}
  assert.ok(valid(rows))
  rows[1].redirect = domains[2]
  rows[2] = {...rows[2],status:308,redirect:domains[1]}
  assert.ok(!valid(rows))
}

async function main() {
  selfTest()
  if (process.argv.length===2) return console.log('PASS offline availability checks')
  if (process.argv.length===3 && process.argv[2]==='--verify') {
    const archive = path.join(__dirname,'../docs/gli/evidencias/servico-publico.json')
    const report = JSON.parse(readFileSync(archive,'utf8'))
    verifyArchive(report)
    assert.throws(()=>verifyArchive({...report,bodyBytes:0}))
    assert.throws(()=>verifyArchive({...report,rows:report.rows.map(r=>({...r,headers:{}}))}))
    assert.throws(()=>verifyArchive({...report,rows:report.rows.map(r=>({...r,expiryUtc:report.started}))}))
    return console.log('PASS recorded public service sample')
  }
  assert.ok(process.argv.length===3 && process.argv[2]==='--live')
  const started = new Date().toISOString()
  const rows = []
  for(const [domain,route] of targets) rows.push(await observe(domain,route))
  const pass = valid(rows)
  console.log(JSON.stringify({
    status:pass?'PASS':'REVIEW',started,finished:new Date().toISOString(),node:process.version,
    method:'anonymous public GET',domains:domains.length,requests:rows.length,
    bodyBytes:rows.reduce((sum,row)=>sum+(row.bytes || 0),0),rows,
  },null,2))
  if (!pass) process.exitCode = 1
}
main().catch(()=>{console.error('FAIL gli-hosted-edge');process.exitCode=1})
