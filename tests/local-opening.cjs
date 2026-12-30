// Real loopback experiment. The host watches the fourth admission, unlike
// the load generator which normally opens its channels after that response.
const { createClient } = require('@supabase/supabase-js')
const assert = require('node:assert/strict')
const { setTimeout: sleep } = require('node:timers/promises')
const { connect, localRead, options } = require('./local-supabase.cjs')
const { trackTable } = require('./mobile-delivery.cjs')
function clientModule() {
  const ts=require('typescript')
  const {readFileSync}=require('node:fs')
  const file=require('node:path').join(__dirname,'../src/features/game/table-refresh.ts')
  const source=readFileSync(file,'utf8')
  const box={exports:{},AbortController,document:{hidden:false},window:{setTimeout},clearTimeout}
  require('node:vm').runInNewContext(ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }}).outputText,box)
  return box.exports
}
let phase = 'setup'
async function main(mode) {
  assert(['before','after','cold'].includes(mode))
  const {sql,url,anonKey}=connect()
  const start=mode==='cold'?104:100
  const members=JSON.parse(localRead('sessions.json')).accounts.slice(start,start+4)
  const clients=members.map(a=>createClient(url,anonKey,{...options,accessToken:async()=>a.access_token}))
  const host=clients[0]
  const records=[], tracker=trackTable()
  let lost=false,invalid=false
  const ready=new Set()
  let resource
  async function rpc(i,name,args) {
    const {data,error}=await clients[i].rpc(name,args)
    assert(!error && data && !data.error,'RPC failed')
    return data
  }
  try {
    assert.equal(url,'http://127.0.0.1:56741')
    const [{n}]=await sql`select count(*)::int n from games where status in ('waiting','playing')`
    assert.equal(n,0)
    const game=(await rpc(0,'process_create_game',{p_user_id:members[0].id,p_stake:10})).game_id
    const {gameChanges,openingPoll,tableRefresh}=clientModule()
    const filter=gameChanges(game)
    const replay={actualRefreshes:0,syntheticRepeatsSuppressed:0,terminalRechecks:0}
    const join=i=>rpc(i,'process_join_game',{p_user_id:members[i].id,p_game_id:game,p_preferred_team:null})
    const view=i=>rpc(i,'get_table_state',{p_game_id:game})
    await join(1)
    await join(2)
    let restoredAt, fourthAt, openingByRead, reads=0, readFailures=0
    // Exercise the same refresh queue and timer used by the browser. No
    // marker or subscription warmup is allowed in the cold scenario.
    if(mode==='cold') {
      const poll=openingPoll()
      resource=tableRefresh(async (_,current)=>{
        const snapshot=await view(0)
        if(!current())return
        reads++
        poll.observe(snapshot.game.status,snapshot.players.length)
        if(snapshot.game.status==='playing' && !restoredAt) {
          assert(snapshot.game.trump_card && snapshot.players.length===4)
          assert(snapshot.players.every(p=>p.hand.length===(p.user_id===members[0].id?10:0)))
          restoredAt=performance.now()
          openingByRead=records.length===0
        }
      },poll.delay,()=>{readFailures++})
    }
    phase='subscribe host'
    await host.realtime.setAuth(members[0].access_token)
    const ch=host.channel('local-admission')
    ch.on('postgres_changes',{event:'INSERT',schema:'public',table:'game_messages',filter:'game_id=eq.'+game},
      e=>{if(e.new?.game_id===game)ready.add(e.new.id)})
    ch.on('postgres_changes',{event:'UPDATE',schema:'public',table:'games',filter:'id=eq.'+game},event=>{
      const row=event.new
      if(row?.id!==game || event.errors?.length || !event.commit_timestamp){invalid=true;return}
      records.push({commit:event.commit_timestamp,turn:row.current_turn,status:row.status,
        trumpPresent:!!row.trump_card && !!row.trump_suit})
      tracker.notify(row)
      // Re-inject one copy only into the app's local classifier. Never replay
      // a request, edit a row or add an event to the network counters.
      if(filter.classify(event)==='refresh'){replay.actualRefreshes++;resource?.notify()}
      const copy=filter.classify(structuredClone(event))
      if(row.status==='playing' && copy==='repeat')replay.syntheticRepeatsSuppressed++
      if(row.status==='finished' && copy==='refresh')replay.terminalRechecks++
    })
    await new Promise((resolve,reject)=>ch.subscribe(status=>{
      if(status==='SUBSCRIBED') resolve()
      if(['CLOSED','CHANNEL_ERROR','TIMED_OUT'].includes(status)){lost=true;reject(Error('Subscription failed'))}
    },12000))
    // SUBSCRIBED alone did not establish delivery on the first cold start.
    // Confirm actual publication with a waiting-room message before dealing.
    phase='publication marker'
    let attempts=0
    for(;mode!=='cold' && attempts<4;) {
      attempts++
      const marker=await rpc(0,'send_game_message',{p_game_id:game,p_request_id:crypto.randomUUID(),
        p_text:'Teste local da abertura '+attempts})
      for(let i=0;i<48 && !ready.has(marker);i++) await sleep(50)
      if(ready.has(marker))break
    }
    if(resource) {
      await resource.refresh()
      assert(reads===1 && !restoredAt)
    } else assert(ready.size>0,'No confirmed publication')
    phase='last admission'
    fourthAt=performance.now()
    const result=await join(3)
    assert(result.success && result.dealt)
    if(resource){
      for(let i=0;i<120 && !restoredAt;i++)await sleep(50)
      resource.close()
      assert(restoredAt && !readFailures && reads>=2,'Opening unavailable on fallback')
    }
    let state=await view(0)
    tracker.snapshot(state.game,'opening')
    const initial=await Promise.all(members.map((_,i)=>view(i)))
    const cards=new Set()
    for(const [i,s] of initial.entries()) {
      assert(s.game.status==='playing' && s.game.trump_card && s.game.current_turn===1)
      for(const p of s.players) {
        assert.equal(p.hand.length,p.user_id===members[i].id?10:0)
        p.hand.forEach(c=>cards.add(c))
      }
    }
    assert.equal(cards.size,40)
    await sleep(mode==='cold'?4000:1800)
    const opening=records.slice()
    phase='play'
    for(let i=0;i<40;i++) {
      const current=state.game.current_turn
      const own=await view(current)
      const hand=own.players.find(p=>p.user_id===members[current].id).hand
      const lead=own.game.current_trick_cards[0]?.card.split('-')[0]
      const card=hand.find(c=>c.split('-')[0]===lead)??hand[0]
      const played=await rpc(current,'process_play_card',{p_game_id:game,p_card:card,
        p_acting_user_id:members[current].id,p_expected_turn:own.game.turn_started_at})
      assert(played.success)
      state=await view(0)
      tracker.snapshot(state.game,'live')
      await sleep(140)
    }
    await sleep(1500)
    phase='reconcile'
    const [{receipts,debits,settlements,moves}]=await sql`select
      (select count(*)::int from game_receipts where game_id=${game}) receipts,
      (select count(*)::int from transactions where type='bet' and reference_id=${game}) debits,
      (select count(*)::int from private.game_effects where game_id=${game}) settlements,
      (select count(distinct card)::int from game_moves where game_id=${game}) moves`
    const delivery=tracker.report()
    assert(!lost && !invalid && state.game.status==='finished' && state.game.score_a+state.game.score_b===120)
    assert.deepEqual([debits,receipts,settlements,moves],[4,4,1,40])
    const report={measuredAt:new Date().toISOString(),target:'local-supabase',mode,
      observers:1,markerAttempts:attempts,openingEvents:opening.map(({commit,...rest})=>rest),
      distinctOpeningCommits:new Set(opening.map(r=>r.commit)).size,gameEvents:records.length,
      delivery,debits,receipts,settlements,moves,privateHandsChecked:4,replay,
      ...(resource?{withoutMarker:true,openingByRead,reads,readFailures,fromJoinToReadyMs:Math.round(restoredAt-fourthAt)}:{})}
    console.log(JSON.stringify(report,null,2))
    if(mode==='cold'){
      assert(opening.length<=1 && records.length===40+opening.length)
      assert.equal(delivery.matched,40)
      assert.equal(delivery.unknown+delivery.missing+delivery.duplicate,0)
      assert.equal(delivery.opening,opening.length)
      assert.equal(replay.actualRefreshes,records.length)
      assert(restoredAt-fourthAt<5000)
      return
    }
    assert.equal(opening.length,mode==='before'?2:1)
    assert.equal(report.distinctOpeningCommits,1)
    assert.equal(opening.at(-1).trumpPresent,true)
    assert.equal(records.length,40+opening.length)
    assert.equal(delivery.matched,40)
    if(mode==='after') {
      assert.equal(delivery.unknown+delivery.missing+delivery.duplicate,0)
      assert.deepEqual(replay,{actualRefreshes:41,syntheticRepeatsSuppressed:40,terminalRechecks:1})
    }
  } finally {resource?.close();host.realtime.disconnect();await sql.end({timeout:5})}
}
main(process.argv[2]??'after').catch(e=>{console.error('FAIL',phase,e.code??e.name);process.exitCode=1})
