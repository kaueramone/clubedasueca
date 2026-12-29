// Opt-in only. Run after the load test with SUECA_LOCAL_DIR set to its
// disposable stack. Restart only the Next process created by this invocation.
'use strict'
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const http = require('node:http')
const { createClient } = require('@supabase/supabase-js')
const { connect, localRead, options } = require('./local-supabase.cjs')
const { prepare, serve, stop, clean } = require('./local-browser.cjs')
const deadline = require('./local-deadline.cjs')

let phase = 'preflight'
const seatIndex = 124

// A new TCP connection for every probe, no redirects, proxy or connection pool.
// In particular, a stale keepalive socket must not count as outage evidence.
function post(origin,secret) {
  const url = new URL(origin)
  assert(url.origin===origin && url.protocol==='http:' && url.hostname==='127.0.0.1' && Number(url.port)>1023)
  return new Promise((resolve,reject)=>{
    const req = http.request({
      hostname:'127.0.0.1',port:Number(url.port),path:'/api/games/tick',method:'POST',
      agent:false,headers:secret ? {authorization:'Bearer '+secret} : {},
    },res=>{
      let text = ''
      res.setEncoding('utf8')
      res.on('data',part=>{
        text += part
        if (text.length>2048) res.destroy(Error('Oversize response'))
      })
      res.on('error',reject)
      res.on('end',()=>{
        try { resolve({status:res.statusCode,body:JSON.parse(text)}) }
        catch { reject(Error('Unexpected response')) }
      })
    })
    req.on('error',reject)
    req.setTimeout(10000,()=>req.destroy(Error('Tick timeout')))
    req.end()
  })
}

async function unauthorized(origin) {
  const result = await post(origin)
  assert(result.status===401 && result.body?.error==='Unauthorized')
}

async function run(dir,{sql,url,anonKey,serviceKey},accounts) {
  assert(url==='http://127.0.0.1:56741' && accounts.length===140)
  const seats = accounts.slice(seatIndex,seatIndex+4)
  const ids = seats.map(s=>s.id)
  const [available] = await sql`select
    (select count(*)::int from public.games where status in ('waiting','playing')) as active,
    count(*)::int as eligible from public.wallets where user_id=any(${ids}::uuid[]) and balance>=10`
  assert(available.active===0 && available.eligible===4)
  phase = 'four local sessions'
  const auth = createClient(url,anonKey,options).auth
  for (const seat of seats) {
    assert(seat.access_token)
    const result = await auth.getUser(seat.access_token)
    assert(!result.error && result.data.user?.id===seat.id)
  }

  const cronSecret = randomBytes(32).toString('hex')
  let app,origin,initialProcess,stoppedAt
  const evidence = {endpoint:'POST /api/games/tick',forcedProcessStop:true}

  async function checkUnchanged({game,turnStartedAt},expired) {
    const [state] = await sql`select
      g.turn_started_at=${turnStartedAt}::text::timestamptz as same_turn,
      clock_timestamp()>=g.turn_started_at+interval '30 seconds' as expired,
      (select count(*)::int from public.game_moves where game_id=g.id) as moves,
      (select count(*)::int from public.game_players where game_id=g.id and jsonb_array_length(hand)=10) as intact,
      (select count(*)::int from public.games where id<>g.id and status in ('playing','waiting')) as others
      from public.games g where g.id=${game} and g.status='playing'`
    assert(state?.same_turn && state.expired===expired && state.moves===0 && state.intact===4 && !state.others)
  }
  async function tick() {
    const {status,body} = await post(origin,cronSecret)
    assert(status===200 && body?.success===true && body.failed===0 && body.capped===false)
    assert(body.processed===0 || body.processed===1)
    return {processed:body.processed,failed:body.failed}
  }
  async function refuse() {
    // Never send the bearer token while no test server owns this endpoint.
    await assert.rejects(post(origin),error=>error.code==='ECONNREFUSED')
  }

  try {
    phase = 'temporary Next start'
    app = await serve(dir,anonKey,{cronSecret,serviceKey})
    origin = app.origin
    initialProcess = app.server
    phase = 'missing authorization'
    await unauthorized(origin)
    phase = 'deal and early tick'
    const result = await deadline({sql,url,accounts,anonKey,serviceKey},{
      seatIndex,tick,outageMs:31000,
      async interrupt(turn) {
        phase = 'early tick and forced stop'
        await checkUnchanged(turn,false)
        assert(initialProcess.exitCode===null && initialProcess.signalCode===null)
        await stop(initialProcess,'SIGKILL')
        assert(initialProcess.killed)
        stoppedAt = performance.now()
        await refuse()
        phase = 'physical outage'
      },
      async restart(turn) {
        phase = 'expired while unavailable'
        await refuse()
        await checkUnchanged(turn,true)
        evidence.offlineMs = Math.round(performance.now()-stoppedAt)
        assert(evidence.offlineMs>=30000)
        evidence.connectionRefusals = 2
        phase = 'restart on same address'
        const start = performance.now()
        app = await serve(dir,anonKey,{cronSecret,serviceKey,port:Number(new URL(origin).port)})
        assert(app.server!==initialProcess && app.origin===origin)
        evidence.restartToReadyMs = Math.round(performance.now()-start)
        phase = 'authorization after deadline'
        await unauthorized(origin)
        await checkUnchanged(turn,true)
        evidence.unauthorizedHttp = [401,401]
        evidence.earlyProcessed = 0
        evidence.sameTurnAndFourFullHands = true
        phase = 'late manual request and concurrent authenticated posts'
      },
      async afterTimeout({game,originalHand,played,results}) {
        phase = 'idempotent repeat'
        const counts = results.map(r=>r.processed).sort()
        assert.deepEqual(counts,[0,1])
        const retry = await tick()
        assert.equal(retry.processed,0)
        // There is no lead suit on the first move. Verify the lowest-value
        // legal card and the same tie-break order used by the database.
        const [move] = await sql`select
          (select c from unnest(${originalHand}::text[]) as hand(c)
            order by public.card_value(c),c limit 1) as expected,
          (select count(*)::int from public.game_moves where game_id=${game}) as n`
        assert(move.n===1 && move.expected===played)
        evidence.concurrentProcessed = counts
        evidence.retryProcessed = retry.processed
        evidence.validAutomaticCard = true
        phase = 'finish and reconcile game'
      },
    })
    assert(result.automatic===1 && result.manual===39 && result.receipts===4 && result.points===120)
    return {status:'PASS',...result,next:require('next/package.json').version,restart:evidence}
  } finally {
    await stop(app?.server)
  }
}

async function main() {
  assert(process.argv.length===2 && /^\/tmp\/sueca-gli\.[A-Za-z0-9]{8}$/.test(process.env.SUECA_LOCAL_DIR))
  phase = 'isolated Next build'
  const dir = await prepare({quiet:true})
  try {
    phase = 'dedicated loopback stack'
    const ctx = connect()
    try {
      return await run(dir,ctx,JSON.parse(localRead('sessions.json')).accounts)
    } finally { await ctx.sql.end({timeout:5}) }
  } finally { clean(dir) }
}

if (require.main===module) main().then(result=>console.log(JSON.stringify(result,null,2))).catch(()=>{
  // Provider errors, environment, session values and child logs stay private.
  console.log(JSON.stringify({status:'FAIL',phase}))
  process.exitCode = 1
})
module.exports = {post,unauthorized}
