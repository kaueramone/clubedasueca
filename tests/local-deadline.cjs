// Physical 30-second interruption. No backdating, scheduler, external service or browser required.
const {createClient} = require('@supabase/supabase-js')
const assert = require('node:assert/strict')
const {setTimeout:wait} = require('node:timers/promises')
module.exports = async function run({sql,url,accounts,anonKey,serviceKey},hooks={}) {
  assert(url==='http://127.0.0.1:56741' && [].concat(sql.options.host).every(host=>host==='127.0.0.1'))
  const [{n}]=await sql`select count(*)::int as n from games where status in ('waiting','playing')`
  assert.equal(n,0,'A clean local lobby is required')
  const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}
  const index=hooks.seatIndex??92
  const seats=accounts.slice(index,index+4)
  assert(seats.length===4 && new Set(seats.map(s=>s.id)).size===4)
  const connect=({access_token})=>createClient(url,anonKey,{...options,accessToken:async()=>access_token})
  const service=hooks.tick ? null : createClient(url,serviceKey,options)
  const value=result=>{if(result.error) throw result.error;return result.data}
  const tick=hooks.tick ?? (async()=>value(await service.rpc('process_expired_turns',{})))
  const host=connect(seats[0])
  const game=value(await host.rpc('process_create_game',{p_user_id:seats[0].id,p_stake:10})).game_id
  assert(game,'Creation failed')
  const args={p_game_id:game}
  try {
    for (const seat of seats.slice(1)) assert(value(await connect(seat).rpc('process_join_game',{
      ...args,p_user_id:seat.id,p_preferred_team:null})).success)
  } catch (error) {
    // The host can cancel only a still-waiting game. Never alter live play on failure.
    if (hooks.tick) await host.rpc('process_cancel_game',{...args,p_user_id:seats[0].id})
    throw error
  }
  const clock=[]
  async function snapshot(){
    const t0=Date.now()
    const result=value(await host.rpc('get_table_state',args))
    const t1=Date.now()
    clock.push({roundTripMs:t1-t0,serverMinusClientMs:Math.round(Date.parse(result.game.server_now)-(t0+t1)/2)})
    return result
  }
  const initial=await snapshot()
  const actor=initial.players.find(p=>p.position===initial.game.current_turn)
  const turn=seats.find(s=>s.id===actor.user_id)
  const current=value(await connect(turn).rpc('get_table_state',args))
  const originalHand=current.players.find(p=>p.user_id===turn.id).hand
  const oldCard=originalHand[0]
  assert.equal((await tick()).processed,0,'Early timeout was accepted')
  const deadline=Date.parse(initial.game.turn_deadline)
  const remaining=deadline-Date.parse(initial.game.server_now)
  assert(remaining>27000 && remaining<=30000)
  const start=performance.now()
  await hooks.interrupt?.({game,turnStartedAt:current.game.turn_started_at})
  await wait(Math.max(remaining+150,hooks.outageMs??0))
  await hooks.restart?.({game,turnStartedAt:current.game.turn_started_at})
  const scheduled=await hooks.awaitScheduled?.()
  const elapsed=performance.now()-start
  const late=value(await connect(turn).rpc('process_play_card',{...args,p_acting_user_id:turn.id,p_card:oldCard,p_expected_turn:current.game.turn_started_at}))
  assert.match(late.error,hooks.awaitScheduled ? /turno mudou/ : /Tempo esgotado/)
  const results=await Promise.all([tick(),tick()])
  if(hooks.awaitScheduled)assert.equal(scheduled,1)
  assert.equal(results.reduce((n,r)=>n+r.processed,0),hooks.awaitScheduled ? 0 : 1)
  assert.equal(results.reduce((n,r)=>n+r.failed,0),0)
  const resumed=await snapshot()
  const first=resumed.game.current_trick_cards
  assert.equal(first.length,1)
  assert.equal(first[0].player_id,turn.id)
  assert(originalHand.length===10 && originalHand.includes(first[0].card))
  const [stamp]=await sql`select played_at,automatic from game_moves where game_id=${game}`
  assert(stamp.automatic && stamp.played_at.getTime()>=deadline)
  await hooks.afterTimeout?.({game,originalHand,played:first[0].card,results})
  // Rejoin with a new HTTP client for each continuation.
  let state=resumed
  for(let i=1;i<40;i++) {
    const seat=seats.find(s=>s.id===state.players.find(p=>p.position===state.game.current_turn).user_id)
    const client=connect(seat)
    const own=value(await client.rpc('get_table_state',args))
    const hand=own.players.find(p=>p.user_id===seat.id).hand
    const lead=own.game.current_trick_cards[0]?.card.split('-')[0]
    const card=hand.find(c=>c.split('-')[0]===lead)??hand[0]
    assert(value(await client.rpc('process_play_card',{...args,p_acting_user_id:seat.id,p_card:card,p_expected_turn:own.game.turn_started_at})).success)
    state=await snapshot()
  }
  const [{receipts,manual,automatic}]=await sql`select (select count(*)::int from game_receipts where game_id=${game}) receipts,
    count(*) filter(where automatic=false)::int manual, count(*) filter(where automatic)::int automatic
    from game_moves where game_id=${game}`
  assert.equal(state.game.status,'finished')
  assert.equal(state.game.score_a+state.game.score_b,120)
  assert(automatic===1 && manual===39 && receipts===4)
  const offsets=clock.map(s=>s.serverMinusClientMs)
  return {measuredAt:new Date().toISOString(),target:'local-supabase',
    noPlayerRequestsMs:Math.round(elapsed),lateMoveRefused:true,simultaneousWorkers:2,expiredTurnsProcessed:1,
    processingLagMs:stamp.played_at.getTime()-deadline,automatic,manual,receipts,points:120,
    clock:{samples:offsets.length,minServerMinusClientMs:Math.min(...offsets),maxServerMinusClientMs:Math.max(...offsets),
      maxRoundTripMs:Math.max(...clock.map(s=>s.roundTripMs)),overOneSecond:offsets.some(n=>Math.abs(n)>1000)}}
}
