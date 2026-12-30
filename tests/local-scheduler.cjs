// An opt-in local clock, not a configured hosted cron. Run with no open games.
'use strict'
const assert = require('node:assert/strict')
const {randomBytes} = require('node:crypto')
const {setTimeout:sleep} = require('node:timers/promises')
const {createClient} = require('@supabase/supabase-js')
const {prepare,serve,stop,clean} = require('./local-browser.cjs')
const {connect,localRead,options} = require('./local-supabase.cjs')
const {post,unauthorized} = require('./local-restart.cjs')
const deadline = require('./local-deadline.cjs')

let phase='setup'
async function run(dir,ctx) {
  const {url,anonKey,serviceKey,sql}=ctx
  assert(url==='http://127.0.0.1:56741')
  const accounts=JSON.parse(localRead('sessions.json')).accounts
  assert(accounts.length===140)
  const [owner,seeker]=accounts.slice(128,130)
  async function rpc(person,name,args){
    const client=createClient(url,anonKey,{...options,accessToken:async()=>person.access_token})
    const {data,error}=await client.rpc(name,args)
    assert(!error && data && !data.error)
    return data
  }
  const cronSecret=randomBytes(32).toString('hex')
  const app=await serve(dir,anonKey,{serviceKey,cronSecret})
  const samples=[]
  let stopped=false, worker, workerError, waiting, offer
  const periodMs=2000
  async function tick(){
    const {status,body}=await post(app.origin,cronSecret)
    assert(status===200 && body?.success && !body.capped && !body.failed && [0,1].includes(body.processed))
    return body
  }
  async function schedule(){
    const start=performance.now()
    for(let i=0;!stopped && i<40;i++){
      await sleep(Math.max(0,start+i*periodMs-performance.now()))
      if(stopped)break
      const sent=performance.now()
      const {processed}=await tick()
      samples.push({elapsedMs:Math.round(sent-start),responseMs:Math.round(performance.now()-sent),processed})
    }
  }
  async function until(fn,ms) {
    const start=performance.now()
    do {
      if(workerError)throw workerError
      if(await fn())return
      await sleep(100)
    }while(performance.now()-start<ms)
    throw Error('Local scheduler deadline')
  }
  try{
    phase='authorization'
    await unauthorized(app.origin)
    const result=await deadline({...ctx,accounts},{
      seatIndex:124,tick,
      async interrupt(){
        phase='ignored offer'
        waiting=(await rpc(owner,'process_create_game',{p_user_id:owner.id,p_stake:10})).game_id
        const suggestion=await rpc(seeker,'random_table',{})
        assert(suggestion.state==='offered' && suggestion.id)
        offer=suggestion.id
        phase='periodic worker'
        worker=schedule().catch(e=>{workerError=e})
      },
      async awaitScheduled(){
        phase='automatic first move before reconnect'
        await until(()=>samples.some(s=>s.processed===1),6000)
        return samples.reduce((n,s)=>n+s.processed,0)
      },
    })
    phase='unanswered offer expiry'
    let offerLagMs
    await until(async()=>{
      const [r]=await sql`select decision,round(1000*extract(epoch from decided_at-offered_at-interval '60 seconds'))::int as lag
        from private.table_offers where id=${offer} and user_id=${seeker.id} and game_id=${waiting}`
      if(!r.decision)return false
      assert.equal(r.decision,'expired')
      offerLagMs=r.lag
      return true
    },36500)
    stopped=true
    await worker
    if(workerError)throw workerError
    const [audit]=await sql`select
      (select count(*)::int from public.audit_logs where action='demo_random_table_decision'
        and user_id=${seeker.id} and entity_id=${waiting} and details->>'source'='watchdog'
        and details->>'offer'=${offer} and details->>'decision'='expired') as decisions,
      (select count(*)::int from public.transactions t join public.wallets w on w.id=t.wallet_id
        where w.user_id=${seeker.id} and t.reference_id=${waiting}) as charges`
    assert(audit.decisions===1 && audit.charges===0)
    assert((await rpc(owner,'process_cancel_game',{p_game_id:waiting,p_user_id:owner.id})).success)
    waiting=null
    assert(samples.length>=30 && samples.reduce((n,s)=>n+s.processed,0)===1)
    assert(samples.every((s,i)=>Math.abs(s.elapsedMs-i*periodMs)<1000))
    assert(result.processingLagMs>=0 && result.processingLagMs<periodMs+1000)
    assert(offerLagMs>=0 && offerLagMs<periodMs+1000)
    return {...result,measuredAt:new Date().toISOString(),periodMs,samples,offerLagMs,
      unauthorizedHttp:401,offerAudit:audit,concurrentRetryEffects:0,hostedSchedulerTested:false}
  }finally{
    stopped=true
    await worker
    await stop(app.server)
    if(waiting)await rpc(owner,'process_cancel_game',{p_game_id:waiting,p_user_id:owner.id})
  }
}
async function main(){
  assert(/^\/tmp\/sueca-gli\.[A-Za-z0-9]{8}$/.test(process.env.SUECA_LOCAL_DIR))
  const dir=await prepare({quiet:true})
  try{
    const ctx=connect()
    try{return await run(dir,ctx)}finally{await ctx.sql.end({timeout:5})}
  }finally{clean(dir)}
}
if(require.main===module)main().then(r=>console.log(JSON.stringify(r,null,2))).catch(()=>{
  console.error('FAIL',phase)
  process.exitCode=1
})
