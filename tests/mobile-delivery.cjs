// Compare Realtime notifications with authoritative post-move snapshots.
// Retain only public turn markers within a single table. Never log identities.
const assert = require('node:assert/strict')
function key(game) {
  const t = game.turn_started_at
  const stamp = t ? [Date.parse(t), ((t.match(/\.(\d+)/)?.[1]??'')+'000000').slice(0,6)] : null
  assert(!stamp || Number.isFinite(stamp[0]),'Invalid timestamp')
  return JSON.stringify([game.status,game.current_trick,game.current_turn,stamp])
}
function trackTable() {
  const turns = new Map(), events = new Map()
  const samples = []
  return {
    snapshot(game,source) {
      const k=key(game)
      assert(!turns.has(k),'Same public turn after a new move')
      turns.set(k,{source,move:turns.size})
    },
    received(game) { return events.has(key(game)) },
    notify(game,commit) {
      const k=key(game)
      const event=events.get(k)??{count:0,commit}
      event.count++
      if(event.count>1 && samples.length<8) samples.push({
        kind:'duplicate',sameCommit:!!commit && commit===event.commit,move:turns.get(k)?.move??null})
      events.set(k,event)
    },
    diagnostics() {
      const items=samples.slice()
      for (const [k,{source,move}] of turns) {
        const n=events.get(k)?.count??0
        if(source==='live' && !n) items.push({kind:'missing',move})
        if(source!=='live' && n) items.push({kind:source,move})
      }
      for(const [k,e] of events) if(!turns.has(k)) items.push({kind:'unknown',count:e.count})
      return items.slice(0,12)
    },
    report() {
      const result={matched:0,missing:0,duplicate:0,opening:0,returning:0,unknown:0}
      for(const [k,{source}] of turns) {
        const n=events.get(k)?.count??0
        result.duplicate+=Math.max(0,n-1)
        if(source==='live') {
          if(n) result.matched++
          else result.missing++
        } else if(n) result[source]++
      }
      for(const [k,e] of events) if(!turns.has(k))result.unknown+=e.count
      return result
    },
  }
}
module.exports={trackTable}
if(require.main===module) {
  const state=(step)=>({status:'playing',current_trick:2,current_turn:3,
    turn_started_at:'2026-12-29T20:00:00.12345'+step+'+00:00'})
  const t=trackTable()
  t.snapshot(state(0),'opening')
  t.notify(state(0))
  t.notify(state(1));t.notify({...state(1),turn_started_at:'2026-12-29T20:00:00.123451Z'})
  t.snapshot(state(1),'live')
  t.snapshot(state(2),'live')
  t.snapshot(state(3),'returning')
  t.notify(state(3));t.notify(state(4))
  assert.deepEqual(t.report(),{matched:1,missing:1,duplicate:1,opening:1,returning:1,unknown:1})
  assert(t.received(state(1)) && !t.received(state(2)))
  t.notify(state(0));t.notify(state(3))
  assert.deepEqual(t.report(),{matched:1,missing:1,duplicate:3,opening:1,returning:1,unknown:1})
  assert.equal(t.diagnostics().filter(d=>d.kind==='duplicate').length,3)
  console.log('PASS delivery: one duplicate cannot mask a missing turn, late opening, returning or unknown notification')
}
