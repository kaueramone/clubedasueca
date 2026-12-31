// Offline recovery rehearsal. Only source inputs from the selected Git object
// may be used. No existing build, dependency directory or .env file is copied.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawn, execFileSync } = require('node:child_process')
const { createHash, randomBytes } = require('node:crypto')
const { once } = require('node:events')
const { setTimeout: sleep } = require('node:timers/promises')
const http = require('node:http')
const net = require('node:net')

const root = path.resolve(__dirname, '..')
const host = '127.0.0.1'
const temp = fs.realpathSync(os.tmpdir())
const start = Date.now()
const timings = {}
let stage = 'Git'
const hash = data => createHash('sha256').update(data).digest('hex')
const git = (...args) => execFileSync('git', args, {
  cwd:root, encoding:'utf8', windowsHide:true, env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'},
})
const canary = 'synthetic-' + randomBytes(24).toString('hex')
const inputs = ['src','public','package.json','package-lock.json','next.config.mjs','tsconfig.json',
  'postcss.config.js','tailwind.config.ts']
// Keep in step with the named references in docs/gli/recuperacao-aplicacao.md.
const configuredNames = [
  'NEXT_PUBLIC_BASE_URL','NEXT_PUBLIC_BOT_USER_ID','NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'NODE_ENV','PLATFORM_MODE','VERCEL_URL','VERCEL_PROJECT_PRODUCTION_URL',
  'SUPABASE_SERVICE_ROLE_KEY','CRON_SECRET','COMMUNITY_WEBHOOK_SECRET','TURNSTILE_SECRET_KEY',
  'GROQ_API_KEY','ANTHROPIC_API_KEY','COMMUNITY_CLAUDE_MODEL','IDENTITY_READER_MODE','GEMINI_API_KEY',
  'AUTH_EMAIL_HOOK_ENABLED','AUTH_EMAIL_VERIFIED_DOMAINS','RESEND_API_KEY_PT','RESEND_API_KEY_MZ','SEND_EMAIL_HOOK_SECRET',
]

function extract(dir, app, revision) {
  const entries = git('ls-tree', '-rz', revision, '--', ...inputs).split('\0').filter(Boolean).map(row => {
    const match = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\\]+)$/.exec(row)
    assert.ok(match, 'unexpected Git object')
    const [, oid, name] = match
    assert.ok(!path.isAbsolute(name) && !name.split('/').some(part => part === '..' || part.startsWith('.env')))
    return { name, oid }
  })
  for (const input of inputs) assert.ok(entries.some(({name}) => name === input || name.startsWith(input + '/')))
  const archive = path.join(dir,'source.tar')
  git('-c', 'core.autocrlf=false', 'archive', '--format=tar', '--output=' + archive, revision, '--', ...inputs)
  execFileSync('tar', ['-xf', archive, '-C', app], { windowsHide: true })
  const verify = () => {
    const digest = createHash('sha256')
    const referenced = new Set()
    for (const { name, oid } of entries) {
      const file = path.join(app,name)
      assert.ok(fs.lstatSync(file).isFile())
      const bytes = fs.readFileSync(file)
      const blob = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
      assert.equal(blob, oid, 'Git blob mismatch')
      digest.update(JSON.stringify([name, hash(bytes)]) + '\n')
      if (name.startsWith('src/') && /\.[cm]?[jt]sx?$/.test(name)) {
        for(const [,key] of bytes.toString('utf8').matchAll(/\bprocess\.env\.([A-Z][A-Z_0-9]*)/g)) referenced.add(key)
      }
    }
    assert.deepEqual([...referenced].sort(), [...configuredNames].sort(), 'review configuration inventory')
    return { files: entries.length, configurationNames:referenced.size, sha256: digest.digest('hex') }
  }
  return { verify, source: verify() }
}

function environment(dir) {
  const guard = path.join(dir, 'guard.cjs')
  fs.copyFileSync(path.join(__dirname,'gli-app-restore-guard.cjs'),guard)
  const fonts = path.join(dir,'fonts.cjs')
  // Use Next's mock CSS hook instead of editing the application's layout.
  fs.writeFileSync(fonts, `module.exports = new Proxy({}, {get(_, key) {
    if(typeof key !== 'string' || !key.startsWith('https://fonts.googleapis.com/')) return
    const family = new URL(key).searchParams.get('family').split(':')[0]
    if (!/^[a-zA-Z ]+$/.test(family)) throw Error('unexpected family')
    return "@font-face { font-family: '" + family + "'; src: local('Arial'); }"
  }})`)
  const env = {
    HOME:dir, USERPROFILE:dir, TEMP:dir, TMP:dir, TMPDIR:dir,
    NEXT_TELEMETRY_DISABLED:'1', NEXT_FONT_GOOGLE_MOCKED_RESPONSES:fonts,
    NODE_OPTIONS:'--require="' + guard.replaceAll('\\','/') + '"',
    npm_config_offline:'true', npm_config_update_notifier:'false', npm_config_logs_max:'0',
    npm_config_cache:process.env.npm_config_cache || (process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA,'npm-cache') : path.join(os.homedir(),'.npm')),
  }
  for(const key of ['PATH','SystemRoot','ComSpec','PATHEXT']) if(process.env[key]) env[key]=process.env[key]
  return env
}

function run(app, env, args) {
  const child = spawn(process.execPath,args,{cwd:app, env, windowsHide:true, stdio:['ignore','pipe','pipe']})
  let log = ''
  const capture = data => { log = (log + data.toString()).slice(-1800) }
  child.stdout.on('data',capture)
  child.stderr.on('data',capture)
  const done = once(child,'exit').then(([code]) => {
    if (process.env.SUECA_RESTORE_DIAGNOSTICS === '1') console.error(log.replaceAll(canary,'[test]'))
    return code
  })
  return { child, done }
}

async function unusedPort() {
  const server = net.createServer()
  server.listen(0,host)
  await once(server,'listening')
  const port = server.address().port
  server.close()
  await once(server,'close')
  return port
}

function request(port, route, { method='GET', domain=host+':'+port, age='adult-v1', origin, protocol }={}) {
  return new Promise((resolve,reject) => {
    const headers = { host:domain, 'user-agent':'offline-recovery' }
    if (origin) headers.origin = origin
    if (protocol) headers['x-forwarded-proto'] = protocol
    if (age) headers.cookie = 'sueca_age_v1=' + age
    const req = http.request({host,port,path:route,method,headers,agent:false,signal:AbortSignal.timeout(10000)},res=>{
      let html = ''
      res.setEncoding('utf8')
      res.on('data',s=>{html+=s})
      res.on('error',reject)
      res.on('end',()=>resolve({code:res.statusCode,headers:res.headers,html}))
    })
    req.on('error',reject)
    req.end()
  })
}

async function checkRoutes(port) {
  const checked = []
  async function check(route, expected, options={}, text) {
    stage = (options.method || 'GET') + ' ' + route.split('?')[0]
    const {code,headers,html} = await request(port,route,options)
    assert.ok(!html.includes(canary) && !JSON.stringify(headers).includes(canary))
    if (code !== 404) {
      assert.equal(headers['x-frame-options'],'DENY')
      assert.equal(headers['x-content-type-options'],'nosniff')
    }
    if (expected === 'login') {
      // Next can flush the anonymous shell before the layout redirects.
      if ([303,307,308].includes(code)) {
        assert.ok(['/login','http://'+ host + ':' + port + '/login'].includes(headers.location), 'unexpected login destination')
      }
      else {
        assert.equal(code,200)
        assert.match(html,/<meta id="__next-page-redirect" http-equiv="refresh" content="1;url=\/login"\s*\/?>/i)
      }
      assert.match(headers['cache-control'],/no-store/)
      assert.doesNotMatch(html,/Confirmar elegibilidade/)
      if (/Rever duplas e confrontos repetidos|Consultar declarações e prazos de pausa/.test(html)) {
        // The dashboard page can contribute its static unavailable-state labels
        // before the parent layout redirects. Keep this observable in the report.
        assert.equal(route,'/admin')
        assert.match(html,/Não foi possível consultar todos os indicadores/)
        checked.push([stage,code,'login redirect, static admin fallback in stream'])
        return
      }
    } else assert.equal(code,expected)
    if (text) assert.match(html,text)
    checked.push([stage,code])
    return {headers,html}
  }
  await check('/',200,{age:null},/id="age-title"/)
  await check('/',200,{age:'minor-v1'},/Acesso reservado a maiores de 18 anos/)
  const home = await check('/',200,{},/Clube da Sueca/)
  assert.ok(!home.html.includes('id="age-title"'))
  await check('/login',200,{},/type="password"/)
  await check('/register',200,{},/Criar Conta/i)
  await check('/p/privacidade',200,{},/Pwned Passwords/)
  await check('/p/regulamento',200,{},/60–60/)
  const confirm = await check('/auth/confirm?type=recovery&token_hash='+'a'.repeat(48),200,{},/Recuperar acesso/)
  assert.equal(confirm.headers['referrer-policy'],'no-referrer')
  assert.match(confirm.headers['cache-control'],/no-store/)
  for(const name of ['/dashboard','/dashboard/wallet','/dashboard/security','/dashboard/support','/admin'])
    await check(name,'login')
  await check('/',404,{domain:'untrusted.invalid'})
  await check('/api/games/tick',401,{method:'POST'})
  await check('/api/community/respond',401,{method:'POST'})
  await check('/api/auth/send-email',503,{method:'POST'})
  if (process.env.SUECA_RESTORE_IDENTITY === '1') {
    await check('/p/kyc',200,{},/revisão manual/i)
    await check('/demo',200)
    for (const route of ['/dashboard/limits','/admin/identity','/admin/reports','/dashboard/profile'])
      await check(route,'login')
    const api = '/api/profile/identity'
    assert.match((await check(api,401)).headers['cache-control'],/no-store/)
    // The TCP destination stays on loopback, including the simulated HTTPS proxy.
    for (const method of ['POST','PATCH']) {
      for (const [domain,protocol,origin,expected] of [
        [host+':'+port,'http','http://'+host+':'+port,401],
        ['localhost:'+port,'http','http://localhost:'+port,401],
        ['clubedasueca.co.mz','https','https://clubedasueca.co.mz',401],
        ['clubedasueca.co.mz','https','https://clubedasueca.pt',403],
        ['clubedasueca.co.mz','https',undefined,403],
      ]) {
        const result = await check(api,expected,{method,domain,protocol,origin})
        assert.match(result.headers['cache-control'],/no-store/)
      }
    }
  }
  return checked
}

async function rehearse(dir,revision,gitType) {
  const app = path.join(dir,'app')
  fs.mkdirSync(app)
  const { verify, source } = extract(dir,app,revision)
  timings.exportMs = Date.now()-start
  const env = environment(dir)
  stage = 'offline npm ci'
  const npm = process.env.npm_execpath || path.resolve(path.dirname(process.execPath),
    process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js')
  assert.ok(path.basename(npm)==='npm-cli.js' && fs.existsSync(npm))
  assert.equal(await run(app,env,[npm,'ci','--offline','--ignore-scripts','--no-audit','--no-fund']).done,0)
  timings.installMs = Date.now()-start-timings.exportMs
  const next = path.join(app,'node_modules/next/dist/bin/next')
  const config = {
    ...env,NODE_ENV:'production',PLATFORM_MODE:'DEMO',VERCEL_URL:host,
    NEXT_PUBLIC_BASE_URL:'http://127.0.0.1',NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:1',
    NEXT_PUBLIC_SUPABASE_ANON_KEY:'synthetic-anon',SUPABASE_SERVICE_ROLE_KEY:canary,
    CRON_SECRET:canary,COMMUNITY_WEBHOOK_SECRET:canary,TURNSTILE_SECRET_KEY:canary,
    AUTH_EMAIL_HOOK_ENABLED:'false',
  }
  stage = 'Next build'
  const buildStart = Date.now()
  assert.equal(await run(app,config,[next,'build','--webpack']).done,0)
  timings.buildMs = Date.now()-buildStart
  assert.deepEqual(verify(),source)
  const inventory = createHash('sha256')
  let files = 0, staticFiles = 0
  const nextRoot = path.join(app,'.next')
  for(const area of ['static','server']) {
    const folder = path.join(nextRoot,area)
    for(const name of fs.readdirSync(folder,{recursive:true}).sort()) {
      const file = path.join(folder,name)
      if (!fs.statSync(file).isFile()) continue
      const data = fs.readFileSync(file)
      if(area==='static') { assert.ok(!data.includes(canary)); staticFiles++ }
      inventory.update(JSON.stringify([area,name.replaceAll('\\','/'),hash(data)])+'\n')
      files++
    }
  }
  assert.ok(files > staticFiles && staticFiles > 0)
  const build = { files, staticFiles, sha256: inventory.digest('hex') }
  stage = 'Next start'
  const port = await unusedPort()
  const server = run(app,{...config,RESTORE_PORT:String(port)},[next,'start','--hostname',host,'--port',String(port)])
  try {
    let up = false
    for(let i=0;i<60 && server.child.exitCode===null;i++) {
      try { if((await request(port,'/icon.png')).code===200) { up=true; break } } catch {}
      await sleep(200)
    }
    assert.ok(up)
    timings.readyMs = Date.now()-start
    const checked = await checkRoutes(port)
    timings.checkedMs = Date.now()-start
    assert.ok(!fs.existsSync(path.join(dir,'blocked')), 'unexpected network attempt')
    return {status:'PASS',at:new Date().toISOString(),target:'local Next production build, synthetic settings',
      gitType,revision,node:process.version,next:require(path.join(app,'node_modules/next/package.json')).version,
      source,build,timings,checked,externalAttempts:0}
  } finally {
    if(server.child.exitCode===null) server.child.kill()
    await server.done
  }
}

async function main() {
  assert.ok(process.argv.length===2 || (process.argv.length===3 && /^[0-9a-f]{40}$/.test(process.argv[2])))
  const revision = git('rev-parse','--verify',process.argv[2]||'HEAD').trim()
  const gitType = git('cat-file','-t',revision).trim()
  assert.ok(['tree','commit'].includes(gitType))
  const dir = fs.mkdtempSync(path.join(temp,'sueca-app-restore-'))
  try {
    return await rehearse(dir,revision,gitType)
  } finally {
    if(process.env.SUECA_RESTORE_DIAGNOSTICS === '1' && fs.existsSync(path.join(dir,'blocked')))
      console.error(fs.readFileSync(path.join(dir,'blocked'),'utf8').slice(0,200))
    assert.equal(path.dirname(fs.realpathSync(dir)),temp)
    assert.match(path.basename(dir),/^sueca-app-restore-[a-zA-Z0-9]{6}$/)
    assert.ok(!fs.lstatSync(dir).isSymbolicLink())
    fs.rmSync(dir,{recursive:true,maxRetries:5})
  }
}
main().then(result=>console.log(JSON.stringify(result,null,2))).catch(e=>{
  console.error('FAIL gli-app-restore',stage,e.code || e.name)
  if (process.env.SUECA_RESTORE_DIAGNOSTICS === '1') console.error(String(e.message).replaceAll(canary,'[test]').slice(0,220))
  process.exitCode = 1
})
