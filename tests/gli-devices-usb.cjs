'use strict'
// Simulation only. No adb commands, device discovery, processes, sockets or
// network probes. The local browser harness runs with in-memory substitutes.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')
const {EventEmitter,once}=require('node:events')
const ts=require('typescript')
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8')
const host='127.0.0.1'
const port=3379
const origin='http://'+host+':'+port
const placeholder='local-public-test'

function plan(settings) {
  const expected={platform:'Android Chrome',transport:'Chrome DevTools USB',devices:1,
    localDebugging:true,wirelessDebugging:false,radiosOff:true,privateProfile:true,
    trustedComputer:true,portAvailable:true,devicePort:port,destination:host+':'+port,
    address:origin+'/',scope:'anonymous-home',additionalPorts:0}
  if (!settings || Object.keys(settings).length!==Object.keys(expected).length ||
      !Object.entries(expected).every(([key,v])=>Object.hasOwn(settings,key) && settings[key]===v))
    throw new Error('Unsupported setup')
  return {devicePort:port,destination:expected.destination,address:expected.address}
}

function verifySource() {
  const {outputText}=ts.transpileModule(read('src/lib/allowed-host.ts'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
  const exports={}
  vm.runInNewContext(outputText,{exports},{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}})
  assert(exports.isAllowedHost(host+':'+port,[host]))
  assert(!exports.isAllowedHost(host+'.example.invalid:'+port,[host]))
  const browser=read('tests/local-browser.cjs')
  assert(browser.includes('context.addCookies(') && browser.includes('window.__localAnon = key'))
  const home=read('src/app/page.tsx')
  assert(home.includes('<TrickLesson') && home.includes('lib/supabase/server'))
  assert(!read('src/components/club/trick-lesson.tsx').includes('supabase'))
  assert(read('src/features/game/game-table.tsx').includes('useMemo(() => createClient(), [])'))
  return browser
}

async function simulate(browser) {
  const events=[]
  const listener=new EventEmitter()
  listener.listen=(number,ip)=>{
    assert.equal(number,port)
    assert.equal(ip,host)
    events.push('reserve')
    queueMicrotask(()=>listener.emit('listening'))
  }
  listener.address=()=>({port})
  listener.close=()=>queueMicrotask(()=>listener.emit('close'))
  const server=new EventEmitter()
  server.exitCode=null
  server.signalCode=null
  server.kill=signal=>{
    assert.equal(signal,'SIGTERM')
    events.push('stop')
    queueMicrotask(()=>server.emit('exit'))
  }
  const modules={
    'node:fs':{},'node:path':path,'node:os':{},'node:events':{once},
    'node:crypto':{},'node:timers/promises':{},'./local-supabase.cjs':{},
    'node:net':{createServer:()=>listener},
    'node:child_process':{spawn:(bin,args,options)=>{
      assert.equal(bin,'mock-node')
      assert.deepEqual([...args],['mock-next','start','--hostname',host,'--port',String(port)])
      assert.equal(options.env.SUECA_LOCAL_ANON,placeholder)
      assert.equal(options.env.VERCEL_URL,host)
      assert.equal(options.env.NEXT_PUBLIC_SUPABASE_URL,'http://127.0.0.1:56741')
      assert.equal(options.env.PLATFORM_MODE,'DEMO')
      assert.equal(options.env.SUPABASE_SERVICE_ROLE_KEY,undefined)
      assert.equal(options.env.CRON_SECRET,undefined)
      assert.match(options.env.NODE_OPTIONS,/loopback\.cjs/)
      events.push('start')
      return server
    }}
  }
  function mockRequire(name) {
    assert(Object.hasOwn(modules,name))
    return modules[name]
  }
  mockRequire.resolve=name=>{
    assert.equal(name,'next/dist/bin/next')
    return 'mock-next'
  }
  const module={exports:{}}
  const scope={__dirname,require:mockRequire,module,process:{execPath:'mock-node',env:{}},
    AbortSignal:{timeout:()=>undefined},fetch:async(url,options)=>{
      assert.equal(url,origin+'/icon.png')
      assert.equal(options.redirect,'error')
      events.push('probe')
      return {ok:true}
    }}
  vm.runInNewContext(browser,scope,{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}})
  const {serve,stop}=module.exports
  const app=await serve('mock-dir',placeholder,{port})
  try {
    assert.equal(app.origin,origin)
    assert.equal(app.server,server)
  } finally {await stop(app.server)}
  assert.deepEqual(events,['reserve','start','probe','stop'])
}

async function main() {
  const args=process.argv.slice(2)
  if (args.length>1 || args.length===1 && args[0]!=='--simular') {
    console.error('Apenas simulação offline. Use node tests/gli-devices-usb.cjs --simular')
    process.exitCode=1
    return
  }
  const browser=verifySource()
  const demo={platform:'Android Chrome',transport:'Chrome DevTools USB',devices:1,
    localDebugging:true,wirelessDebugging:false,radiosOff:true,privateProfile:true,
    trustedComputer:true,portAvailable:true,devicePort:3379,destination:'127.0.0.1:3379',
    address:'http://127.0.0.1:3379/',scope:'anonymous-home',additionalPorts:0}
  const mapping=plan(demo)
  const rejected=[
    {platform:'iPhone Safari'},{devices:0},{devices:2},{transport:'adb reverse'},
    {localDebugging:false},{wirelessDebugging:true},{radiosOff:false},{privateProfile:false},
    {trustedComputer:false},{portAvailable:false},{devicePort:56741},
    {destination:'127.0.0.1:56741'},{destination:'127.0.0.1:56742'},
    {destination:'0.0.0.0:3379'},{destination:'192.0.2.1:3379'},
    {address:origin+'/demo'},{address:origin+'/dashboard'},{address:'https://example.invalid/'},
    {scope:'multiplayer'},{additionalPorts:1},{deviceIdentifier:'not-accepted'}
  ]
  for (const change of rejected) assert.throws(()=>plan({...demo,...change}),/Unsupported setup/)
  await simulate(browser)
  console.log(JSON.stringify({mode:'offline-simulation',simulatedChecks:'PASS',
    plan:mapping,rejectedConfigurations:rejected.length,
    physicalDeviceTested:false,adbInvoked:false,networkConnections:0,
    intendedUse:'anonymous landing page only',fieldObservations:0},null,2))
}

main().catch(()=>{
  console.error('Falha no ensaio simulado. Rever o contrato do servidor temporário e o âmbito da página pública.')
  process.exitCode=1
})
