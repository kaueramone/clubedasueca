// Opt-in only. Run node tests/local-browser.cjs after the load test against
// the same disposable CLI stack, with no other open tables. Spends 50 test
// credits per synthetic player through the UI and normally completes the game.
// SUECA_LOCAL_DIR, SUECA_PLAYWRIGHT (path to playwright-core) and optionally
// SUECA_CHROMIUM (executable) are local paths. Never source project .env files.
// SUECA_BROWSER_MOBILE=1 opts into touch, CDP network shaping and table chat
// using four seekers from the load test, on a separate 50-credit table.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const net = require('node:net')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { createHash } = require('node:crypto')
const { setTimeout: sleep } = require('node:timers/promises')
const { connect, localRead } = require('./local-supabase.cjs')

const root = path.resolve(__dirname, '..')
const loopback = '127.0.0.1'
const api = 'http://127.0.0.1:56741'
const mobile = process.env.SUECA_BROWSER_MOBILE==='1'
const phases = mobile && process.env.SUECA_BROWSER_PHASES==='1'
const mobileProfile = {latency:140,downloadThroughput:375000,uploadThroughput:100000,connectionType:'cellular3g'}
const mobileScreens = [{width:360,height:800},{width:390,height:844},{width:430,height:932},{width:844,height:390}]
const messages = ['Teste antes da pausa','Teste durante a pausa','Teste após o regresso']
let phase = 'setup'
function check(ok) { if (!ok) throw Error('Local browser check failed') }

// Capture only the digest of the disposable build actually exercised. Never
// export runtime caches, logs, SSR cookies, or any of the generated bundles.
function inventory(dir) {
  const root = path.join(dir,'.next')
  const paths = ['BUILD_ID']
  for (const folder of ['server','static']) {
    for (const entry of fs.readdirSync(path.join(root,folder),{recursive:true,withFileTypes:true})) {
      if (entry.isFile()) paths.push(path.relative(root,path.join(entry.parentPath,entry.name)).split(path.sep).join('/'))
    }
  }
  const digest = createHash('sha256')
  let bytes = 0
  for (const relative of paths.sort()) {
    const data = fs.readFileSync(path.join(root,relative))
    bytes += data.length
    digest.update(JSON.stringify([relative,data.length,createHash('sha256').update(data).digest('hex')])+'\n')
  }
  return {files:paths.length,bytes,sha256:digest.digest('hex'),scope:'temporary Next BUILD_ID, server, static'}
}

function next(dir, args, extra = {}, quiet = false) {
  const env = {
    NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', PLATFORM_MODE: 'DEMO',
    NEXT_PUBLIC_SUPABASE_URL: api, VERCEL_URL: loopback,
    NODE_OPTIONS: '--require="' + path.join(dir,'loopback.cjs').replaceAll('\\','/') + '"', ...extra,
  }
  for (const key of ['PATH','SystemRoot','TEMP','TMP','HOME','USERPROFILE','LOCALAPPDATA','APPDATA','ComSpec','PATHEXT']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return spawn(process.execPath, [require.resolve('next/dist/bin/next'), ...args], {
    cwd: dir, env, windowsHide: true, stdio: !quiet && args[0] === 'build' ? ['ignore',2,2] : 'ignore',
  })
}

function clean(dir) {
  check(path.dirname(dir) === path.resolve(os.tmpdir()) && /^sueca-browser-[a-zA-Z0-9]{6}$/.test(path.basename(dir)))
  check(!fs.lstatSync(dir).isSymbolicLink() && path.dirname(fs.realpathSync(dir))===fs.realpathSync(os.tmpdir()))
  const modules = path.join(dir, 'node_modules')
  if (fs.existsSync(modules)) {
    check(fs.lstatSync(modules).isSymbolicLink() && fs.realpathSync(modules)===fs.realpathSync(path.join(root,'node_modules')))
    fs.unlinkSync(modules)
  }
  fs.rmSync(dir, {recursive:true, maxRetries:4})
}

async function prepare({quiet=false}={}) {
  phase = 'temporary Next build'
  const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()),'sueca-browser-'))
  try {
    for (const file of ['src','public','package.json','next.config.mjs','postcss.config.js','tailwind.config.ts','tsconfig.json']) {
      fs.cpSync(path.join(root,file),path.join(dir,file),{recursive:true})
    }
    fs.symlinkSync(path.join(root,'node_modules'),path.join(dir,'node_modules'),'junction')
    const layout = path.join(dir,'src/app/layout.tsx')
    const source = fs.readFileSync(layout,'utf8')
      .replace(/^import .* from "next\/font\/google";/m, '')
      .replace(/^const (inter|playfair) = .*$/gm, "const $1 = {variable: ''}")
    check(!source.includes('next/font/google'))
    fs.writeFileSync(layout,source)
    // Keep even the local anonymous key out of static Next bundles and caches.
    for (const name of ['client','middleware','server','service']) {
      const file = path.join(dir,'src/lib/supabase',name + '.ts')
      const content = fs.readFileSync(file,'utf8').replaceAll(
        'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!',
        "(typeof window === 'undefined' ? process.env.SUECA_LOCAL_ANON! : (window as any).__localAnon)"
      )
      fs.writeFileSync(file,content)
    }
    fs.writeFileSync(path.join(dir,'loopback.cjs'), `
      const net = require('node:net')
      const original = net.Socket.prototype.connect
      net.Socket.prototype.connect = function(...args) {
        const [endpoint,host] = Array.isArray(args[0]) ? args[0] : args
        const target = typeof endpoint === 'object' ? endpoint.host : typeof host === 'string' ? host : null
        if (target && !['127.0.0.1','localhost','::1'].includes(target)) throw Error('Loopback only')
        return original.apply(this,args)
      }
    `)
    const build = next(dir,['build','--webpack'],{},quiet)
    check((await once(build,'exit'))[0] === 0)
    return dir
  } catch (e) {
    clean(dir)
    throw e
  }
}

async function stop(server, signal='SIGTERM') {
  if (!server || server.exitCode!==null || server.signalCode!==null) return
  const done = once(server,'exit')
  server.kill(signal)
  await done
}

async function serve(dir, anonKey, {cronSecret,serviceKey,port:requested=0}={}) {
  check(requested===0 || (Number.isInteger(requested) && requested>1023 && requested<=65535))
  const env = {SUECA_LOCAL_ANON:anonKey}
  // Only the opt-in server-only restart test supplies these runtime secrets.
  // Never expose arbitrary environment overrides or pass them to the build.
  if (cronSecret!==undefined || serviceKey!==undefined) {
    check(typeof cronSecret==='string' && cronSecret.length>=32 && typeof serviceKey==='string' && serviceKey.length>0)
    env.CRON_SECRET = cronSecret
    env.SUPABASE_SERVICE_ROLE_KEY = serviceKey
  }
  const listener = net.createServer()
  listener.listen(requested,loopback)
  await once(listener,'listening')
  const port = String(listener.address().port)
  listener.close()
  await once(listener,'close')
  const origin = 'http://' + loopback + ':' + port
  const server = next(dir,['start','--hostname',loopback,'--port',port],env)
  for (let i=0; i<70 && server.exitCode===null; i++) {
    try {
      const request = await fetch(origin+'/icon.png',{redirect:'error',signal:AbortSignal.timeout(1000)})
      if (request.ok) return {origin,server}
    } catch {}
    await sleep(175)
  }
  await stop(server)
  throw Error('Temporary server unavailable')
}

async function mobileNetwork(context,page) {
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  const setOffline = async offline => {
    // Reapply the same network profile on return. Playwright's context toggle
    // alone may clear the CDP throughput and latency limits.
    await cdp.send('Network.emulateNetworkConditions',{offline,...mobileProfile})
    await page.waitForFunction(expected=>navigator.onLine===expected,!offline)
  }
  await setOffline(false)
  check(await page.evaluate(()=>navigator.maxTouchPoints>0))
  return setOffline
}

async function login(browser, origin, anonKey, account, screen) {
  const cookies = new Map()
  const { createServerClient } = require('@supabase/ssr')
  const supabase = createServerClient(api,anonKey,{ cookies:{
    getAll:() => [...cookies].map(([name,value]) => ({name,value})),
    setAll:items => items.forEach(item => cookies.set(item.name,item.value)),
  }})
  const {data,error} = await supabase.auth.setSession({
    access_token:account.access_token,refresh_token:account.refresh_token,
  })
  check(!error && data.user.id === account.id && cookies.size)
  const context = await browser.newContext({ viewport:screen, serviceWorkers:'block',
    ...(mobile ? {screen,isMobile:true,hasTouch:true} : {}) })
  context.setDefaultTimeout(mobile ? 21000 : 11000)
  await context.addCookies([...cookies].map(([name,value])=>({name,value,url:origin})))
  await context.addInitScript(({target,key}) => {
    if (location.origin === target) window.__localAnon = key
  },{target:origin,key:anonKey})
  const page = await context.newPage()
  const setOffline = mobile ? await mobileNetwork(context,page) : offline=>context.setOffline(offline)
  const stats = {blocked:0,errors:0,alerts:0,snapshots:0,privateViolations:0,sockets:0}
  await context.route('**/*',route=>{
    const url = new URL(route.request().url())
    if (url.origin===origin || url.origin===api) return route.continue()
    stats.blocked++
    return route.abort()
  })
  page.on('pageerror',()=>stats.errors++)
  page.on('dialog',async dialog=>{stats.alerts++; await dialog.dismiss().catch(()=>{})})
  page.on('websocket',socket=>{
    if (new URL(socket.url()).origin === api.replace('http:','ws:')) stats.sockets++
  })
  page.on('response',async response=>{
    if (response.url() !== api+'/rest/v1/rpc/get_table_state' || !response.ok() || response.request().method()!=='POST') return
    let view
    try { view = await response.json() } catch { return }
    if (view?.game?.status !== 'playing') return
    stats.snapshots++
    if (view.players.length!==4 || !view.players.some(p=>p.user_id===account.id) ||
      view.players.some(p=>p.hand.length!==(p.user_id===account.id ? p.card_count : 0))) stats.privateViolations++
  })
  return {page,context,stats,setOffline}
}

const hand = '[aria-label="As tuas cartas"] button'
const centre = '[aria-label="Vaza atual"] [data-seat]'
const previous = '[aria-label="Última vaza"]'
const cards = page => page.locator(hand).evaluateAll(list=>list.map(b=>b.ariaLabel.split(',')[0]))
const each = (users,run) => Promise.all(users.map(({page},index)=>run(page,index)))

async function startTable(users, origin, interruptions) {
  const lobby = origin + '/dashboard/play'
  phase = 'lobby and age declaration'
  const [host] = users
  await each(users,async page=>{
    const response = await page.goto(lobby)
    check(response.ok() && page.url()===lobby)
    const adult = page.getByRole('button',{name:'Tenho 18 anos ou mais'})
    await adult.click()
    await adult.waitFor({state:'hidden'})
    await page.getByRole('heading',{name:'Mesas de jogo',exact:true}).waitFor()
  })
  phase = 'create local table'
  await host.page.locator('select[name="stake"]').selectOption('50')
  await host.page.getByRole('button',{name:'Criar Mesa',exact:true}).click()
  await host.page.waitForURL(/\/dashboard\/play\/[a-f0-9-]{36}$/)
  const url = host.page.url()
  const game = url.split('/').pop()
  await host.page.getByText('1/4 na mesa',{exact:true}).waitFor()
  for (const [i,{page}] of users.slice(1).entries()) {
    phase = 'join ' + (i+2)
    // Load the list from the server to avoid depending on a particular polling interval.
    await page.reload()
    const seat = page.locator('form').filter({has:page.locator('input[name="gameId"][value="'+game+'"]')})
    if (phases && i===2) {
      phase = 'host offline when last player joins'
      await host.setOffline(true)
      await host.page.getByRole('button',{name:'Cancelar mesa',disabled:true}).waitFor()
      await host.page.getByRole('button',{name:'Abandonar mesa',disabled:true}).waitFor()
    }
    await seat.getByRole('button',{name:'Sentar na Mesa'}).click()
    await page.waitForURL(url)
    if (phases && i===2) {
      await page.locator(hand).nth(9).waitFor()
      check(await host.page.locator(hand).count()===0)
      const start = performance.now()
      await host.setOffline(false)
      await host.page.locator(hand).nth(9).waitFor()
      interruptions.deal={recoveryMs:Math.round(performance.now()-start),waitingActionsBlocked:true}
    }
    if (i<2) await host.page.getByText((i+2)+'/4 na mesa',{exact:true}).waitFor()
  }
  phase = 'initial deal'
  await each(users,page=>page.locator(hand).nth(9).waitFor())
  const hands = await each(users,cards)
  check(hands.every(h=>h.length===10) && new Set(hands.flat()).size===40)
  return game
}

const log = page => page.getByRole('log',{name:'Chat da mesa'})

async function inspectChat(users,length) {
  const expected = messages.slice(0,length)
  await each(users,async page=>{
    const panel = log(page)
    await panel.getByText(expected.at(-1),{exact:true}).waitFor()
    const seen = await panel.locator('div').evaluateAll((nodes,texts)=>nodes
      .filter(node=>!node.children.length && texts.includes(node.textContent))
      .map(node=>node.textContent),messages)
    check(JSON.stringify(seen)===JSON.stringify(expected))
  })
}

async function chatStep(users,returning,step) {
  phase = 'open table chat ' + (step+1)
  const peers = users.filter(u=>u!==returning)
  const sender = step===2 ? returning : peers[step]
  await each(users,async page=>{
    await page.getByRole('button',{name:/^Abrir chat/}).tap()
    await log(page).waitFor()
  })
  // Require independent history recovery before sending anything from the
  // returning device. A sender's refresh cannot satisfy this check.
  if (step===2) {
    phase = 'four chat histories after reconnect'
    await inspectChat(users,2)
  }
  phase = 'send table chat ' + (step+1)
  const panel = log(sender.page)
  await panel.getByRole('textbox',{name:'Mensagem de chat'}).fill(messages[step])
  await panel.getByRole('button',{name:'Enviar mensagem'}).tap()
  phase = 'verify table chat ' + (step+1)
  if (step===1) {
    await inspectChat(peers,2)
    await inspectChat([returning],1)
  } else await inspectChat(users,step+1)
  await each(users,async page=>{
    await log(page).getByRole('button',{name:'Fechar chat'}).tap()
    await log(page).waitFor({state:'hidden'})
  })
}

async function play(users,sql,game,interruptions) {
  const chosen = []
  const timerErrors = []
  const outage = mobile ? 2 : 0
  let recoveryMs,returning
  for (let i=0; i<40; i++) {
    if (mobile && i===1) await chatStep(users,returning,0)
    if (mobile && i===outage+1) await chatStep(users,returning,2)
    phase = 'turn ' + (i+1)
    let active
    for (let retry=0;retry<(mobile?200:60);retry++) {
      active = await each(users,page=>page.locator(hand+':enabled').count())
      if (active.filter(Boolean).length===1) break
      await sleep(60)
    }
    check(active.filter(Boolean).length===1)
    const {page} = users[active.findIndex(Boolean)]
    const timer = page.getByRole('timer')
    await timer.waitFor()
    // Allow one refresh tick on a newly active player's clock.
    await sleep(260)
    const shown = parseInt(await timer.innerText(),10)
    const [clock] = await sql`select ceil(extract(epoch from turn_started_at + interval '30 seconds' - clock_timestamp()))::int seconds
      from public.games where id=${game} and status='playing'`
    check(shown>0 && shown<=30 && clock.seconds>0)
    timerErrors.push(Math.abs(clock.seconds-shown))
    if (!i) returning = mobile ? users[active.findIndex(Boolean)] : users.find(u=>u.page!==page)
    const first = page.locator(hand+':enabled').first()
    const label = await first.getAttribute('aria-label')
    const lostFinal = phases && i===39 ? users.find(u=>u.page!==page) : undefined
    if (lostFinal) {
      phase = 'offline spectator at final play'
      await lostFinal.setOffline(true)
      await lostFinal.page.getByRole('alert').filter({hasText:'sincronização'}).waitFor()
    }
    if (i===outage) {
      check(returning.page!==page)
      returning.before = await cards(returning.page)
      await returning.setOffline(true)
      await returning.page.waitForFunction(()=>!navigator.onLine)
      if (mobile) await chatStep(users,returning,1)
    }
    if (mobile) await first.tap()
    else await first.press('Enter')
    const selected = page.locator(hand+'[aria-pressed="true"]')
    await selected.waitFor()
    check(await selected.getAttribute('aria-label')===label)
    if (mobile) await selected.tap()
    else await selected.press('Enter')
    chosen.push(label)
    if (lostFinal) {
      phase = 'recover settled game and receipt'
      await page.getByRole('dialog',{name:'Resultado do jogo'}).waitFor()
      check(await lostFinal.page.getByRole('dialog',{name:'Resultado do jogo'}).count()===0)
      const start = performance.now()
      await lostFinal.setOffline(false)
      await lostFinal.page.getByRole('dialog',{name:'Resultado do jogo'}).waitFor()
      interruptions.settlement={recoveryMs:Math.round(performance.now()-start),fromMissingResult:true}
    }
    phase = 'sync ' + (i+1)
    if (i%4!==3) {
      const onTable = p=>mobile ? p.waitForFunction(({centre,expected})=>{
        const shown = [...document.querySelectorAll(centre+' [role="img"]')]
        return shown.length===expected.length && shown.every((card,k)=>card.ariaLabel?.endsWith(': '+expected[k]))
      },{centre,expected:chosen.slice(i-i%4)}) : p.locator(centre).nth(i%4).waitFor()
      if (i===outage) {
        await onTable(page)
        check(await returning.page.locator(centre).count()===i%4)
        phase = 'offline recovery'
        const start = performance.now()
        await returning.setOffline(false)
        await onTable(returning.page)
        recoveryMs = Math.round(performance.now()-start)
        check(JSON.stringify(returning.before)===JSON.stringify(await cards(returning.page)))
      }
      await each(users,onTable)
    } else {
      const n = (i+1)/4
      phase = 'fourth card of trick ' + n
      const views = await each(users,async p=>{
        const recap = p.locator(previous)
        await recap.getByText('Vaza '+n,{exact:true}).waitFor()
        const plays = await recap.locator('li').evaluateAll(rows=>rows.map(r=>r.title))
        check(plays.length===4 && plays.every((title,k)=>title.includes('jogou '+chosen[i-3+k])))
        check(await recap.locator('[data-winner="true"]').count()===1)
        return plays.join('|')
      })
      check(new Set(views).size===1)
      console.error('Verified trick ' + n + '/10')
    }
  }
  check(new Set(chosen).size===40)
  return {chosen,recoveryMs,timerErrors,afterMove:outage+1}
}

async function review(users,origin,sql,game,chosen) {
  phase = 'final result'
  await each(users,p=>p.getByRole('dialog',{name:'Resultado do jogo'}).waitFor())
  const [summary] = await sql`select score_a,score_b,
    (select count(*)::int from public.game_moves where game_id=g.id and automatic=false) as manual,
    (select count(*)::int from public.game_receipts where game_id=g.id) as receipts
    from public.games g where id=${game} and status='finished'`
  check(summary.manual===40 && summary.receipts===4 && summary.score_a+summary.score_b===120)
  phase = 'review 10 tricks and receipt'
  await each(users,async p=>{
    const response = await p.goto(origin+'/dashboard/history/'+game)
    check(response.ok())
    const article = p.locator('article').filter({hasText:'Repetição da partida'})
    await article.getByRole('heading',{name:'Vazas por ordem de jogo'}).waitFor()
    check((await article.locator('h1').innerText()).includes('A '+summary.score_a+' — '+summary.score_b+' B'))
    check(await article.locator('details').count()===10)
    check((await article.getByText('Recibo indisponível',{exact:false}).count())===0)
    const replay = await article.locator('details li strong').allTextContents()
    check(JSON.stringify(replay)===JSON.stringify(chosen))
  })
  const result = {scoreTotal:summary.score_a+summary.score_b,manualMoves:summary.manual,receipts:summary.receipts}
  if (mobile) {
    phase = 'persisted table chat'
    const [chat] = await sql`select count(*)::int as total,count(distinct author_id)::int as authors,
      count(distinct request_id)::int as requests,count(distinct text)::int as texts
      from public.game_messages where game_id=${game}`
    check(chat.total===3 && chat.authors===3 && chat.requests===3 && chat.texts===3)
    result.tableChat = {messages:chat.total,authors:chat.authors,viewsBeforeOffline:4,viewsDuringOffline:3,
      recoveredViewsBeforeReply:4,viewsAfterReply:4,orderedWithoutDuplicates:true}
  }
  return result
}

async function scenario(dir) {
  phase = 'loopback checks'
  const build = inventory(dir)
  const {sql,url,anonKey} = connect()
  let browser,server
  try {
    check(url===api)
    const sessions = JSON.parse(localRead('sessions.json')).accounts
    check(sessions.length===140)
    const accounts = mobile ? sessions.slice(120,124) : sessions.slice(0,4)
    const ids = accounts.map(a=>a.id)
    phase = 'synthetic accounts available'
    const [state] = await sql`select count(*)::int eligible,
      (select count(*)::int from public.games where status in ('waiting','playing')) as active,
      round(extract(epoch from clock_timestamp())*1000)::bigint server_ms
      from public.wallets where user_id=any(${ids}::uuid[]) and balance>=50`
    const skew = Number(state.server_ms)-Date.now()
    check(state.eligible===4 && !state.active)
    phase = 'temporary Next server'
    const app = await serve(dir,anonKey)
    server = app.server
    phase = 'launch Chromium'
    const {chromium} = require(process.env.SUECA_PLAYWRIGHT || 'playwright-core')
    browser = await chromium.launch({
      executablePath:process.env.SUECA_CHROMIUM || undefined,
      args:['--disable-background-networking','--disable-sync','--disable-component-update',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1'],
    })
    phase = 'four independent sessions'
    const screens = mobile ? mobileScreens : [{width:1366,height:768},{width:390,height:844},{width:1024,height:768},{width:844,height:390}]
    const users = await Promise.all(accounts.map((account,i)=>login(browser,app.origin,anonKey,account,screens[i])))
    const interruptions={}
    const game = await startTable(users,app.origin,interruptions)
    const {chosen,recoveryMs,timerErrors,afterMove} = await play(users,sql,game,interruptions)
    const summary = await review(users,app.origin,sql,game,chosen)
    phase = 'session consistency'
    const stats = users.map(u=>u.stats)
    check(stats.every(s=>s.snapshots>0 && s.sockets>0 && !s.alerts && !s.errors && !s.blocked && !s.privateViolations))
    check(Math.max(...timerErrors)<=2)
    return {
      measuredAt:new Date().toISOString(),target:'isolated-local-supabase',
      browser:'Chromium '+browser.version(),next:require('next/package.json').version,
      setup:'Temporary Next production build. System fonts and in-memory local anonymous key. Synthetic sessions via SSR cookies.',
      contexts:4,screens,stakeTestCredits:50,tableCount:1,
      build,
      initialDistinctCards:40,privateSnapshotsChecked:stats.reduce((n,s)=>n+s.snapshots,0),
      ...(mobile ? {networkEmulation:{method:'Chromium CDP',latencyMs:mobileProfile.latency,
        downloadBytesPerSecond:mobileProfile.downloadThroughput,uploadBytesPerSecond:mobileProfile.uploadThroughput,
        touch:true,physicalDevice:false}} : {}),
      offlineRecovery:{afterMove,elapsedMs:recoveryMs,unchangedHand:true},
      ...(phases ? {interruptions} : {}),
      timer:{samples:timerErrors.length,initialServerMinusRunnerMs:skew,maxAbsoluteErrorSeconds:Math.max(...timerErrors)},
      completedTricksCheckedPerScreen:10,identicalOrderedReplayCardsPerScreen:chosen.length,
      ...summary,uncaughtPageErrors:0,
    }
  } finally {
    await browser?.close().catch(()=>{})
    await stop(server)
    await sql.end({timeout:5})
  }
}

async function main() {
  check(/^\/tmp\/sueca-gli\.[A-Za-z0-9]{8}$/.test(process.env.SUECA_LOCAL_DIR))
  require.resolve(process.env.SUECA_PLAYWRIGHT || 'playwright-core')
  const dir = await prepare()
  try {
    const result = await scenario(dir)
    console.log(JSON.stringify(result,null,2))
  } finally {clean(dir)}
}
if (require.main===module) main().catch(error=>{
  // Never print Playwright call logs, URLs, session fields, responses or provider errors.
  console.error('FAIL',phase,error.name==='TimeoutError'?'timeout':'check failed')
  process.exitCode=1
})
module.exports = {prepare,serve,stop,clean,inventory}
