// Local human-speed Sueca load. One hour, 25 simultaneous tables, 20 waiting hosts and 20 searchers.
// No project URL or credentials are taken from the application environment.
const {performance} = require('node:perf_hooks')
const {setTimeout:pause} = require('node:timers/promises')
const {randomUUID} = require('node:crypto')
const {createClient} = require('@supabase/supabase-js')
const {createMobileNetwork} = require('./mobile-network.cjs')
const {trackTable} = require('./mobile-delivery.cjs')
const {scheduled}=require('./soak-schedule.cjs')
const {connect,localRead,persist}=require('./local-supabase.cjs')
const now=()=>performance.now()
const round=n=>+n.toFixed(2)
class Check extends Error {}
function check(ok,reason) { if(!ok) throw new Check(reason) }
function distribution(times) {
  if(!times.length) return {n:0}
  const a=times.toSorted((x,y)=>x-y)
  const p=q=>round(a[Math.ceil(q*a.length)-1])
  return {n:a.length,min:p(1/a.length),p50:p(.5),p95:p(.95),p99:p(.99),max:p(1)}
}
function rolling() {
  let total=0,peak=0
  const queue=[]
  function live() { const n=now();while(queue.length && queue[0]<=n-1000) queue.shift();return queue.length }
  return { live, add(){live();queue.push(now());total++;peak=Math.max(peak,queue.length)},
    report:()=>({total,peakPerSecond:peak}) }
}
async function run({sql,url,anonKey},session,mode) {
  const brief=mode==='pilot', recheck=mode==='recheck'
  check(url==='http://127.0.0.1:56741' && [].concat(sql.options.host).every(h=>h==='127.0.0.1') && !sql.options.path,'Local stack required')
  const {accounts}=session
  check(accounts.length===140 && new Set(accounts.map(a=>a.id)).size===140,'140 different fixtures required')
  const origin=new URL(url).origin, seed='sueca-free-25-v1'
  const network=createMobileNetwork(seed)
  const combined=rolling(), joins=rolling(), incoming=rolling(), changes=rolling(), auth=rolling()
  const stopper=new AbortController(), signal=stopper.signal
  // One cancellable schedule per account and seat, plus in-flight fetches.
  require('node:events').setMaxListeners(512,signal)
  const counter={manual:0,finished:0,views:0,heartbeat:0,lobby:0,search:0,tableSent:0,tableReceived:0,missedChatRecovered:0,
    privateSent:0,privateReceived:0,communitySent:0,communityReceived:0,refreshed:0,gameEvents:0,walletEvents:0,
    repeatedMessageIds:0,offlineSeats:0,handRecovery:0,unexpectedDisconnects:0,duplicateEvents:0}
  const players=accounts.map((a,i)=>({i,id:a.id,token:a.access_token,client:null,events:0,chat:new Set(),private:new Set(),community:new Set()}))
  // Keep the original account index for its network profile and token rotation.
  // On a repeat, exchange underfunded seats for waiting hosts, without topping
  // up, creating accounts, editing balances or discarding earlier settlements.
  const roster=players.slice()
  let seatChanges=0
  if(mode==='final') {
    const funded=new Set((await sql`select user_id from wallets where balance>=60`).map(r=>r.user_id))
    for(let i=0;i<100;i++) {
      if(funded.has(roster[i].id))continue
      const donor=roster.findIndex((p,j)=>j>=100 && j<120 && funded.has(p.id))
      check(donor>=100,'Insufficient funded test hosts to repeat the hour')
      const former=roster[i]
      roster[i]=roster[donor]
      roster[donor]=former
      seatChanges++
    }
  }
  const boards=Array.from({length:brief?5:25},(_,i)=>({i,seats:roster.slice(i*4,i*4+4)}))
  const waiting=roster.slice(100,120), seekers=roster.slice(120)
  const games=[],metrics={},observations=[]
  const delivery={matched:0,missing:0,duplicate:0,opening:0,returning:0,unknown:0}
  const trace={gameFrames:0,unparsedFrames:0,staleGameCallbacks:0,byTable:[],exceptions:[]}
  function recordSeat(b,p,complete) {
    const row=p.tracker.report()
    const data={series:b.series,table:b.i+1,seat:p.position,complete,...row}
    trace.byTable.push(data)
    if(trace.exceptions.length<48) for(const diagnostic of p.tracker.diagnostics()) {
      trace.exceptions.push({series:b.series,table:b.i+1,seat:p.position,...diagnostic})
    }
    if(complete) for(const k of Object.keys(row))delivery[k]+=row[k]
  }
  const cycles=brief||recheck?1:6, duration=brief?170000:recheck?420000:600000, plays=40
  const setup=now(), startedAt=new Date().toISOString()
  let phase='preflight',fault,active=0,peak=0,opened=0,liveStart=0,liveEnd=0,stopping=false,peakRecovering=0
  const measure=(key,value)=>{(metrics[key]??=[]).push(value)}
  const fail=reason=>{if(!fault && !stopping) fault=new Check(reason)}
  const health=()=>{if(fault)throw fault}
  const sleep=async ms=>{health();if(ms>0)await pause(ms,null,{signal});health()}
  const at=t=>sleep(t-now())
  async function until(fn,ms=6500) {
    const end=now()+ms
    while(!fn()) { if(now()>end) return false;await sleep(20) }
    return true
  }
  async function budget(limit=53) {
    while(combined.live()>limit || joins.live()>36) await sleep(65)
  }
  function track(action) {
    combined.add()
    if(action==='phx_join') joins.add()
    if(combined.live()>100 || joins.live()>100) fail('WebSocket rolling budget exceeded')
  }
  class LocalSocket extends WebSocket {
    constructor(address) {
      check(new URL(address).origin==='ws://127.0.0.1:56741','Unexpected WebSocket origin')
      super(address)
      let open=false
      this.addEventListener('open',()=>{open=true;opened++;peak=Math.max(++active,peak);if(active>140)fail('Too many local sockets')})
      this.addEventListener('close',()=>{if(open)active--;open=false})
      this.addEventListener('message',e=>{
        track();incoming.add()
        // Count Phoenix frames before jitter and SDK dispatch. Never persist rows.
        if(typeof e.data!=='string'){trace.unparsedFrames++;return}
        try {
          const wire=JSON.parse(e.data)
          const [event,payload]=Array.isArray(wire)?wire.slice(3):[wire.event,wire.payload]
          if(event==='postgres_changes' && payload?.data?.table==='games' &&
            payload.data.type==='UPDATE')trace.gameFrames++
        } catch {trace.unparsedFrames++}
      })
    }
    send(frame) {
      track(typeof frame==='string' && frame.includes('"phx_join"')?'phx_join':'send')
      return super.send(frame)
    }
  }
  function safeFetch(input,init) {
    const target=new URL(input)
    check(target.origin===origin && (target.pathname.startsWith('/rest/v1/') || target.pathname==='/auth/v1/token'),'Unexpected HTTP destination')
    return fetch(target,{...init,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(14000)])})
  }
  const receive=(box,id)=>{ if(box.has(id))counter.duplicateEvents++; box.add(id) }
  async function channel(p,label,filters) {
    const client=p.client
    const ch=client.channel(label)
    for(const [table,event,key,id,callback] of filters) {
      ch.on('postgres_changes',{schema:'public',table,event,...(key?{filter:key+'=eq.'+id}:{})},event=>{
        if(client!==p.client || stopping || ch.intentionalClose) {
          if(table==='games' && !stopping)trace.staleGameCallbacks++
          return
        }
        changes.add()
        if(event.errors?.length || !event.new?.id || (key && event.new[key]!==id)) { fail('Unexpected row or recipient in '+table);return }
        callback(event.new,event.commit_timestamp)
      })
    }
    await new Promise((resolve,reject)=>ch.subscribe((status)=>{
      if(status==='SUBSCRIBED') return resolve()
      if(stopping || p.client!==client || ch.intentionalClose)return
      if(['TIMED_OUT','CLOSED','CHANNEL_ERROR'].includes(status)){
        counter.unexpectedDisconnects++
        const reason='Subscription '+label+' '+status
        fail(reason);reject(new Check(reason))
      }
    },15000))
    return ch
  }
  async function login(p) {
    await budget()
    p.client=createClient(url,anonKey,{accessToken:async()=>p.token,
      auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false},
      realtime:{transport:network.wrapSocket(p.i,LocalSocket)},
      global:{fetch:network.wrapFetch(p.i,safeFetch)}})
    await p.client.realtime.setAuth(p.token)
    await Promise.all([
      channel(p,'profile',[['profiles','UPDATE','id',p.id,()=>{}]]),
      channel(p,'balance',[['wallets','UPDATE','user_id',p.id,()=>counter.walletEvents++]]),
      channel(p,'private',[['chat_messages','INSERT','receiver_id',p.id,row=>{counter.privateReceived++;receive(p.private,row.id)}]]),
      channel(p,'invites',[['table_invites','INSERT','to_user_id',p.id,()=>fail('Unexpected invite')]]),
    ])
    if(p.i>=130) await channel(p,'community',[['global_messages','INSERT',null,null,row=>{counter.communityReceived++;receive(p.community,row.id)}]])
  }
  function disconnect(p) {const c=p.client;p.client=null;c?.realtime.disconnect()}
  async function joinBoard(p,b) {
    const tracker=p.tracker
    p.gameChannel=await channel(p,'table-'+b.id,[
      ['games','UPDATE','id',b.id,(row,commit)=>{
        if(p.tracker!==tracker){trace.staleGameCallbacks++;return}
        p.events++;counter.gameEvents++;tracker.notify(row,commit)
      }],
      ['game_messages','INSERT','game_id',b.id,row=>{counter.tableReceived++;receive(p.chat,row.id)}]
    ])
  }
  async function read(key,request) {
    health()
    const begin=now()
    const result=await request
    measure(key,now()-begin)
    check(!result.error && result.data!=null && !result.data.error, key+' failed ('+(result.status||0)+' '+(result.error?.code||'business rule')+')')
    return result.data
  }
  const rpc=(p,name,args={})=>read(name,p.client.rpc(name,args))
  const create=async p=>{
    const result=await rpc(p,'process_create_game',{p_user_id:p.id,p_stake:10})
    check(result.success && result.game_id,'Create failed')
    return result.game_id
  }
  async function views(b,returning) {
    const results=await Promise.all(b.seats.map(p=>rpc(p,'get_table_state',{p_game_id:b.id})))
    let common
    for(const [i,{game,players:seats}] of results.entries()) {
      const p=b.seats[i],own=seats.find(s=>s.user_id===p.id)
      check(game.id===b.id && seats.length===4 && own && seats.every(s=>s.hand.length===(s===own?s.card_count:0)),'Private hand isolation')
      check(seats.reduce((n,s)=>n+s.card_count,0)===40-b.moves,'Incorrect number of cards')
      const {server_now,...rest}=game
      const shared=JSON.stringify([rest,seats.map(s=>[s.position,s.user_id,s.card_count,s.team])])
      check(!common || common===shared,'Four clients disagree')
      common=shared
      p.position=own.position;p.hand=own.hand
      p.tracker.snapshot(game,!b.moves?'opening':p===returning?'returning':'live')
      counter.views++
    }
    b.game=results[0].game
    check(b.game.status===(b.moves===40?'finished':'playing'),'Unexpected game status')
    if(b.moves) check(await until(()=>b.seats.every(p=>p===returning||p.tracker.received(b.game))),
      'Snapshot has no matching event at one or more connected seats')
  }
  async function sendTable(b,p,offline,retry) {
    await budget()
    const request={p_game_id:b.id,p_request_id:randomUUID(),p_text:'Boa partida! '+(b.moves+1)}
    const start=now(),id=await rpc(p,'send_game_message',request)
    counter.tableSent++
    if(retry) {
      check(await rpc(p,'send_game_message',request)===id,'Idempotent message mismatch')
      counter.repeatedMessageIds++
    }
    check(await until(()=>b.seats.every(s=>s===offline||s.chat.has(id))),'Missing table chat')
    measure('tableChat',now()-start)
    return id
  }
  async function play(b,drop) {
    await budget()
    const actor=b.seats.find(s=>s.position===b.game.current_turn)
    const lead=b.game.current_trick_cards[0]?.card.split('-')[0]
    const card=actor.hand.find(c=>c.split('-')[0]===lead)??actor.hand[0]
    const offline=drop ? b.seats.find(s=>s!==actor && s.position===(actor.position+1+b.index%3)%4) : null
    const old=b.seats.map(p=>p.events)
    let outageStart,previousHand,chatId
    if(offline) {
      previousHand=JSON.stringify(offline.hand)
      outageStart=now();disconnect(offline);counter.offlineSeats++
      peakRecovering=Math.max(peakRecovering,counter.offlineSeats-counter.handRecovery)
      chatId=await sendTable(b,actor,offline,true)
    }
    const start=now()
    const result=await rpc(actor,'process_play_card',{p_game_id:b.id,p_card:card,p_acting_user_id:actor.id,p_expected_turn:b.game.turn_started_at})
    check(result.success,'Play refused')
    const ack=now()
    counter.manual++;b.moves++
    check(await until(()=>b.seats.every((p,i)=>p===offline || p.events>old[i])),'Missing table event')
    if(offline) {
      await at(outageStart+3000+500*(b.i%4))
      const recovery=now()
      await login(offline)
      await joinBoard(offline,b)
      const rows=await read('recoverTableChat',offline.client.from('game_messages').select('id').eq('game_id',b.id).eq('id',chatId))
      check(rows.length===1 && !offline.chat.has(chatId),'Message recovery or offline isolation failed')
      counter.missedChatRecovered++
      await views(b,offline)
      check(previousHand===JSON.stringify(offline.hand),'Reconnect altered private hand')
      counter.handRecovery++
      measure('reconnectToRestoredView',now()-recovery)
      measure('offlineAndRecovery',now()-outageStart)
    } else {
      await views(b)
      measure('playToAllViews',now()-start)
      measure('ackToAllViews',now()-ack)
    }
  }

  async function boardLoop(b) {
    for(let n=0;n<cycles;n++) {
      const start=liveStart+b.i*1750+n*duration
      await at(start)
      await budget(44)
      b.index=n+b.i;b.moves=0;b.series=n+1
      b.id=await create(b.seats[0])
      games.push(b.id)
      for (const p of b.seats.slice(1)) {
        const joined=await rpc(p,'process_join_game',{p_user_id:p.id,p_game_id:b.id,p_preferred_team:null})
        check(joined.success,'Seat unavailable')
      }
      await budget(48)
      for(const p of b.seats) p.tracker=trackTable()
      await Promise.all(b.seats.map(p=>joinBoard(p,b)))
      await views(b)
      // Recheck takes one client offline every 1.75 s across all tables.
      // Staggering the dials keeps joins bounded while recoveries overlap.
      const dropMove=brief ? 12 : recheck ? 13 : 7+(b.i*7+n*3)%23
      for(let j=0;j<plays;j++) {
        const tick=start+(brief?6500+j*3850:recheck?8000+j*9400:11000+j*14800)
        await at(tick)
        const loss=j===dropMove
        if(!loss && j%4===2) await sendTable(b,b.seats[(Math.floor(j/4)+n)%4],null,false)
        await play(b,loss)
      }
      check(b.game.score_a+b.game.score_b===120,'Total score mismatch')
      await budget()
      await Promise.all(b.seats.map(async p=>{
        p.gameChannel.intentionalClose=true
        check(await p.client.removeChannel(p.gameChannel)==='ok','Room unsubscribe failed')
        recordSeat(b,p,true)
        p.tracker=null
        p.gameChannel=null
      }))
      counter.finished++
    }
  }
  async function direct(seq) {
    const from=seekers[seq%10],to=seekers[(seq+1)%10]
    await budget()
    const begin=now()
    const message=await read('sendPrivate',from.client.from('chat_messages').insert({
      sender_id:from.id,receiver_id:to.id,content:'Teste privado local '+seq}).select('id').single())
    check(await until(()=>to.private.has(message.id)),'Missing direct message')
    check(players.every(p=>p===to || !p.private.has(message.id)),'Misdelivered private message')
    counter.privateSent++;measure('privateChat',now()-begin)
  }
  async function community(seq) {
    const from=seekers[10+seq%10]
    await budget(42)
    const begin=now()
    const message=await read('sendCommunity',from.client.from('global_messages').insert({
      user_id:from.id,content:'Teste de comunidade local '+seq}).select('id').single())
    check(await until(()=>seekers.slice(10).every(p=>p.community.has(message.id))),'Missing community message')
    counter.communitySent++;measure('communityChat',now()-begin)
  }
  async function periodic(interval,startOffset,task) {
    return scheduled({start:liveStart,duration:cycles*duration,interval,offset:startOffset,now,at,task})
  }
  async function refresh(p) {
    await budget(44)
    const begin=now()
    const account=accounts[p.i]
    auth.add()
    const response=await network.wrapFetch(p.i,safeFetch)(url+'/auth/v1/token?grant_type=refresh_token',{
      method:'POST',headers:{apikey:anonKey,'Content-Type':'application/json'},
      body:JSON.stringify({refresh_token:account.refresh_token})})
    check(response.ok,'Could not renew local session '+response.status)
    const result=await response.json()
    check(result.user.id===p.id && result.access_token && result.refresh_token,'Auth rotation mismatch')
    p.token=account.access_token=result.access_token
    account.refresh_token=result.refresh_token
    if(p.client)await p.client.realtime.setAuth(p.token)
    counter.refreshed++
    measure('refreshSession',now()-begin)
  }
  async function renewals() {
    // All sessions use genuine password grants and one refresh each, never a custom JWT.
    const start=liveStart+(brief?55000:recheck?15000:720000)
    const total=brief?2:players.length
    try {
      for(let i=0;i<total;i++) {
        await at(start+i*2550)
        await refresh(players[i])
        if((i+1)%20===0)persist('sessions.json',session)
      }
    } finally { if(counter.refreshed)persist('sessions.json',session) }
  }
  async function checkClock() {
    // A group of probes uses the shortest round-trip to bound the timestamp error.
    const samples=[]
    for(let i=0;i<5;i++){
      const before=Date.now()
      const [{epoch}]=await sql`select (extract(epoch from clock_timestamp())*1000)::bigint as epoch`
      const after=Date.now()
      samples.push({rttMs:after-before,offsetMs:Number(epoch)-(before+after)/2})
    }
    const best=samples.sort((a,b)=>a.rttMs-b.rttMs)[0]
    measure('clockRtt',best.rttMs)
    measure('clockAbsoluteOffset',Math.abs(best.offsetMs))
    check(Math.abs(best.offsetMs)<=1000,'WSL database time offset greater than one second')
    return best
  }
  async function progress() {
    const sample=await checkClock()
    const [state]=await sql`select count(*) filter(where status='playing')::integer as playing,
      count(*) filter(where status='waiting')::integer as waiting from games`
    const point={s:round((now()-liveStart)/1000),...sample,sockets:active,playing:state.playing,waiting:state.waiting,
      finished:counter.finished,moves:counter.manual,chat:counter.tableSent+counter.privateSent+counter.communitySent,
      recoveries:counter.handRecovery,renewed:counter.refreshed,peakMessages:combined.report().peakPerSecond}
    observations.push(point)
    if(observations.length%4===1) console.error(JSON.stringify(point))
    check(state.playing<=25 && state.waiting>=20 && peak<=140,'Unexpected concurrency')
  }
  async function scenario() {
    const [pre]=await sql`select count(*) filter(where status in ('waiting','playing'))::int as active,
      (select min(balance) from wallets where user_id=any(${boards.flatMap(b=>b.seats.map(p=>p.id))}::uuid[])) lowest,
      (select min(balance) from wallets where user_id=any(${waiting.map(p=>p.id)}::uuid[])) host,
      (select count(*) from wallets)::int wallets from games`
    check(!pre.active && pre.wallets===140 && Number(pre.lowest)>=cycles*10 && Number(pre.host)>=10,
      'Fresh lobby or sufficient test credits required')
    await checkClock()
    phase='ramp'
    console.error('Starting loopback '+mode)
    for(let i=0;i<players.length;i+=2) {
      const t=now()
      await Promise.all(players.slice(i,i+2).map(login))
      await at(t+650)
    }
    check(peak===140 && active===140,'Not all sockets opened')
    await sleep(1200)
    for(const host of waiting) {
      host.waiting=await create(host)
      await sleep(55)
    }
    const list=await rpc(seekers[0],'list_waiting_games',{p_search:'',p_offset:0})
    check(list.length===20,'Missing waiting hosts')
    const name=list[0].profiles.username
    check(name,'Search requires a host')
    phase='online'
    liveStart=now();liveEnd=liveStart+cycles*duration
    const background=[
      periodic(15000,0,progress),
      periodic(9700,4450,direct),periodic(22700,8500,community),renewals(),
      ...players.map((p,i)=>periodic(57000,i*401,async()=>{
        if(!p.client || !p.client.realtime.isConnected()) return
        await budget()
        if(!p.client)return
        await rpc(p,'dashboard_heartbeat')
        counter.heartbeat++
      })),
      ...seekers.map((p,i)=>periodic(5300,i*254,async seq=>{
        const search=(seq+i)%3===0
        const rows=await rpc(p,'list_waiting_games',{p_search:search?name:'',p_offset:0})
        if(search){
          check(rows.some(r=>r.profiles.username===name),'Missing search target');counter.search++
        } else {
          check(rows.length>=20 && rows.length<=37 && rows.every(r=>r.game_players.every(g=>!g.hand)),'Lobby privacy or pagination')
          counter.lobby++
        }
      })),
    ]
    await Promise.all([at(liveEnd),...background,...boards.map(boardLoop)])
    await sleep(1300)
    check(counter.finished===boards.length*cycles && counter.manual===counter.finished*40,'Not all games completed')
    check(trace.byTable.length===counter.finished*4,'Incomplete seat audit')
    check(trace.unparsedFrames===0 && trace.gameFrames===counter.gameEvents+trace.staleGameCallbacks,
      'WebSocket frames and callback counts disagree')
    check(delivery.matched===4*counter.manual-counter.offlineSeats && delivery.missing===0 &&
      delivery.duplicate===0 && delivery.unknown===0,'Realtime turn mismatch')
    check(counter.gameEvents===delivery.matched+delivery.opening+delivery.returning,'Unexplained game delivery count')
    check(counter.tableReceived===4*counter.tableSent-counter.offlineSeats,'Unexpected table chat count')
    check(counter.communityReceived===10*counter.communitySent && counter.privateReceived===counter.privateSent,'Invalid chat counts')
    check(counter.handRecovery===counter.offlineSeats && counter.handRecovery===counter.finished,'Missing offline recovery')
    check(counter.refreshed===(brief?2:players.length),'Incomplete session renewal')
    if(recheck)check(peakRecovering>=2,'No overlapping reconnects observed')
    check(counter.duplicateEvents===0 && active===140 && counter.unexpectedDisconnects===0,'Unexpected subscriber state')
    await checkClock()
    phase='cleanup'
    for(const p of waiting) {
      const r=await rpc(p,'process_cancel_game',{p_user_id:p.id,p_game_id:p.waiting})
      check(r.success,'Waiting room refund failed')
      await sleep(100)
    }
    await sleep(900)
    const [counts]=await sql`select
      (select count(*)::int from games where status='finished' and id=any(${games}::uuid[]) and score_a+score_b=120) finished,
      (select count(*)::int from game_receipts where game_id=any(${games}::uuid[])) receipts,
      (select count(*)::int from game_moves where game_id=any(${games}::uuid[]) and automatic) auto,
      (select count(*)::int from game_messages where game_id=any(${games}::uuid[])) chats,
      (select count(*)::int from game_moves where game_id=any(${games}::uuid[])) cards,
      (select count(*)::int from (select game_id from game_moves where game_id=any(${games}::uuid[])
        group by game_id having count(distinct card)=40) complete) decks,
      (select count(*)::int from games where status in ('playing','waiting')) unfinished,
      (select sum(balance) from wallets)+(select coalesce(sum(amount),0) from house_revenue) total,
      (select count(*)::int from transactions where type='bet' and reference_id=any(${games}::uuid[])) debits`
    check(counts.finished===counter.finished && counts.receipts===4*counter.finished && counts.debits===counts.receipts &&
      counts.auto===0 && counts.unfinished===0 && counts.cards===counter.manual && counts.decks===counts.finished &&
      counts.chats===counter.tableSent && Number(counts.total)===14000,'Settlement or ledger mismatch')
    const [review]=await sql`select public.admin_fair_play_signals() as summary`
    const {partners,opponents,rematch,reviewed,excluded}=review.summary
    return {counts,triage:{partners,opponents,rematch,reviewed,excluded}}
  }
  try {
    const summary=await scenario()
    health()
    return {startedAt,endedAt:new Date().toISOString(),target:'local-supabase',seed,cycles,requestedMinutes:cycles*duration/60000,
      actualLiveMs:round(now()-liveStart),totalMs:round(now()-setup),peakSockets:peak,openedSockets:opened,boards:boards.length,
      accounts:140,waiting:20,seekers:20,communitySubscribers:10,seatChanges,peakRecovering,combined:combined.report(),outgoingJoins:joins.report(),
      incoming:incoming.report(),postgresChanges:changes.report(),refreshCalls:auth.report(),...summary,counter,delivery,trace,
      network:network.stats(),timings:Object.fromEntries(Object.entries(metrics).map(([k,v])=>[k,distribution(v)])),observations}
  } catch(e) {
    stopping=true;stopper.abort()
    for(const b of boards) for(const p of b.seats)if(p.tracker) recordSeat(b,p,false)
    console.log(JSON.stringify({status:'FAIL',phase,counter,delivery,trace,peak,combined:combined.report(),joins:joins.report(),
      startedAt,failedAt:new Date().toISOString(),observations,
      timings:Object.fromEntries(Object.entries(metrics).map(([k,v])=>[k,distribution(v)]))}))
    throw new Check(phase+' / '+(e instanceof Check ? e.message : e.name+' line '+(e.stack?.match(/mobile-soak.cjs:(\d+)/)?.[1]??'n/a')))
  } finally {stopping=true;stopper.abort();for(const p of players)disconnect(p)}
}
async function main(){
  check(['pilot','hour','recheck','final'].includes(process.argv[2]),'Select pilot, hour, recheck or final')
  const ctx=connect()
  try {
    const report=await run(ctx,JSON.parse(localRead('sessions.json')),process.argv[2])
    console.log(JSON.stringify(report,null,2))
  } finally {await ctx.sql.end({timeout:5})}
}
if(require.main===module) main().catch(e=>{console.error('FAIL',e instanceof Check?e.message:e.name);process.exitCode=1})
