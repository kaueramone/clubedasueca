// Separate opt-in check after gli-infra.cjs, before clean. The source must still be offline.
const net = require('node:net')
const { once } = require('node:events')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createClient } = require('@supabase/supabase-js')
const { createServerClient } = require('@supabase/ssr')
const { localRead, options } = require('./local-supabase.cjs')
const { prepare, serve, stop, clean, inventory } = require('./local-browser.cjs')
const target = 'http://127.0.0.1:56841'
let step = 'verify-restored-project'
function check(ok) { if (!ok) throw Error('local dashboard') }
async function data(request) {
  const { data,error } = await request
  check(!error)
  return data
}
function verifyTarget() {
  const args=['bash','-s','--','verify',process.env.SUECA_LOCAL_DIR]
  if (process.platform==='win32') args.unshift('wsl.exe','-d','Ubuntu-24.04','--exec')
  const r=spawnSync(args[0],args.slice(1),{encoding:'utf8', windowsHide:true,timeout:60000,
    input:readFileSync(path.join(__dirname,'gli-infra.sh'),'utf8').replaceAll('\r\n','\n')})
  check(r.status===0)
}
async function run() {
  check(process.argv.length===2 && /^\/tmp\/sueca-gli\.[A-Za-z0-9]{8}$/.test(process.env.SUECA_LOCAL_DIR))
  verifyTarget()
  const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = JSON.parse(localRead('restored/status.json'))
  check(API_URL===target && ANON_KEY && SERVICE_ROLE_KEY)
  const global = {fetch:(input,init)=>{
    check(new URL(input.url??input).origin===target)
    return fetch(input,{...init,redirect:'error',signal:AbortSignal.timeout(15000)})
  }}
  // The shared browser builder uses 56741. Bind only the free local port, and
  // forward all streams exclusively to the recovered gateway on 56841.
  const sockets = new Set()
  let connections=0
  const bridge = net.createServer(local=>{
    connections++
    const remote=net.connect({host:'127.0.0.1',port:56841})
    for (const stream of [local,remote]) {
      sockets.add(stream)
      stream.on('error',()=>{local.destroy();remote.destroy()})
      stream.on('close',()=>sockets.delete(stream))
    }
    local.pipe(remote).pipe(local)
  })
  let browser,server,dir,session
  try {
    step='exclusive-loopback'
    bridge.listen(56741,'127.0.0.1')
    await once(bridge,'listening')
    step='temporary-next-build'
    dir=await prepare({quiet:true})
    const build=inventory(dir)
    const instance=await serve(dir,ANON_KEY)
    server=instance.server
    const origin=instance.origin
    check(new URL(origin).hostname==='127.0.0.1')
    step='local-session'
    const auth=createClient(target,SERVICE_ROLE_KEY,{...options,global}).auth.admin
    const {users}=await data(auth.listUsers({page:1,perPage:10}))
    const email='gli-restore-0@example.invalid'
    const user=users.find(u=>u.email===email)
    check(users.length===3 && user && users.every(u=>/^gli-restore-[0-2]@example\.invalid$/.test(u.email)))
    // Generate locally without sending email. Keep the one-use token and cookies in memory.
    const challenge=await data(auth.generateLink({type:'magiclink',email}))
    const cookies = new Map()
    session=createServerClient(target,ANON_KEY,{global,cookies:{
      getAll:()=>[...cookies].map(([name,value])=>({name,value})),
      setAll:items=>items.forEach(item=>cookies.set(item.name,item.value)),
    }})
    const login=await data(session.auth.verifyOtp({type:'email',token_hash:challenge.properties.hashed_token}))
    check(login.user.id===user.id && cookies.size)
    const profile=await data(session.from('profiles').select('username').eq('id',user.id).single())
    const wallet=await data(session.from('wallets').select('balance').eq('user_id',user.id).single())
    check(profile.username && wallet.balance===100)
    step='chromium'
    browser=await require(process.env.SUECA_PLAYWRIGHT||'playwright-core').chromium.launch({
      executablePath:process.env.SUECA_CHROMIUM,
      args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'})
    context.setDefaultTimeout(16000)
    await context.addCookies([...cookies].map(([name,value])=>({name,value,url:origin})))
    await context.addInitScript(({origin,key})=>{if(location.origin===origin) window.__localAnon=key},{origin,key:ANON_KEY})
    let external=0,errors=0
    await context.route('**/*',route=>{
      if ([origin,'http://127.0.0.1:56741'].includes(new URL(route.request().url()).origin)) return route.continue()
      external++
      return route.abort()
    })
    await context.routeWebSocket('**/*',ws=>{
      if (new URL(ws.url()).origin==='ws://127.0.0.1:56741') return ws.connectToServer()
      external++
      return ws.close()
    })
    const page=await context.newPage()
    page.on('pageerror',()=>errors++)
    for (const load of ['dashboard','reload']) {
      step=load
      const response=load==='dashboard'?await page.goto(origin+'/dashboard'):await page.reload()
      step=load+'-http-'+response.status()
      check(response.status()===200 && page.url()===origin+'/dashboard')
      step=load+'-age'
      if(load==='dashboard')await page.getByRole('button',{name:'Tenho 18 anos ou mais'}).click()
      step=load+'-eligible'
      await page.locator('a[href="/dashboard/play"]').filter({hasText:'Ver mesas online'}).first().waitFor()
      step=load+'-greeting'
      check((await page.locator('h1').first().innerText())==='Olá, '+profile.username.trim().split(/\s+/)[0]+'!')
      step=load+'-balance'
      const amount=await page.locator('header a[href="/dashboard/wallet"] span').last().innerText()
      check(/^100[,.]00$/.test(amount))
    }
    step='transport-'+external+'-'+errors
    check(!external && !errors && connections>0)
    return {passed:true,target:'local-restored-supabase',measuredAt:new Date().toISOString(),
      browser:'Chromium '+browser.version(),viewport:[390,844],next:require('next/package.json').version,build,
      login:'local generated link, one-use token consumed in memory',emailSent:false,
      sourceDockerOffline:true,loopbackForward:[56741,56841],path:'/dashboard',responses:[200,200],
      greetingMatched:true,testCredits:100,eligible:true,external,errors}
  } finally {
    await browser?.close().catch(()=>{})
    await stop(server)
    for (const socket of sockets) socket.destroy()
    if (bridge.listening) bridge.close()
    if (dir) clean(dir)
    if (session) check(!(await session.auth.signOut()).error)
  }
}
run().then(result=>console.log(JSON.stringify(result,null,2))).catch(()=>{
  console.error(JSON.stringify({passed:false,step}))
  process.exitCode=1
})
