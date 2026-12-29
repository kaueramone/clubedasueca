const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const ctx = { exports: {}, Date };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/features/game/server-clock.ts','utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,ctx);
const { anchorServerClock, serverSecondsLeft, tableTimeline } = ctx.exports;
const start='2026-10-10T12:00:00Z', end='2026-10-10T12:00:30Z';
const clock=anchorServerClock(end,start,1000,200);
assert.equal(serverSecondsLeft(clock,1000),30);
assert.equal(serverSecondsLeft(clock,6000),25);
assert.equal(serverSecondsLeft(clock,31000),0);
// A device hours behind/ahead, or a mid-turn wall-clock edit, has no influence.
const saved=Date.now;
try { for (const skew of [-86400000,86400000,0]) {
 Date.now=()=>Date.parse(start)+skew;
 assert.equal(serverSecondsLeft(clock,16000),15);
}} finally { Date.now=saved; }
assert.equal(serverSecondsLeft(clock,1000+600000),0,'background pause expires');
assert.equal(serverSecondsLeft(anchorServerClock(end,'2026-10-10T12:00:20Z',9000),9000),10,'reconnect recalibrates');
assert.equal(serverSecondsLeft(anchorServerClock(end,start,1000,31000),1000),0,'slow response grants no extra time');
assert.equal(anchorServerClock('invalid',start,1000),null);
assert.equal(anchorServerClock(end,'invalid',1000),null);
assert.equal(serverSecondsLeft(anchorServerClock('2026-10-10T12:05:00Z',start,0),0),30,'never shows more than turn limit');
assert.equal(serverSecondsLeft(anchorServerClock(start,end,0),0),0,'expired server deadline');
console.log('PASS server clock: skew, clock edits, reconnect, background, latency and invalid samples');
assert.equal(anchorServerClock(end,start,0,Infinity),null);
assert.equal(anchorServerClock(end,start,0,-1),null);
assert.equal(anchorServerClock(end,start,0,0,NaN),null);
assert.equal(anchorServerClock(end,start,1000,5000).timeoutAt,31000,'an early display zero cannot trigger premature timeout');

const waiting = {id:'t',status:'waiting',current_turn:1,current_trick_cards:[]};
const turn = { ...waiting,status:'playing',current_trick:1,server_now:start,turn_started_at:start,turn_deadline:end };
// A hold is explicit and versioned. A missing deadline alone is never a pause.
{
  const live=tableTimeline(turn)
  const held={...turn,suspension_revision:1,suspended_at:start,turn_started_at:null,turn_deadline:null}
  assert.throws(()=>live({...held,suspension_revision:0},0,10))
  assert.throws(()=>live({...held,suspended_at:end},0,10))
  assert.throws(()=>live({...held,turn_deadline:end},0,10))
  assert.equal(live(held,0,10),null)
  assert.throws(()=>live({...held,current_trick_cards:[{}]},10,20))
  assert.throws(()=>live(turn,10,20))
  const resumed={...turn,suspension_revision:2,suspended_at:null,server_now:end,
    turn_started_at:'2026-10-10T12:00:25Z',turn_deadline:'2026-10-10T12:00:55Z'}
  assert.equal(serverSecondsLeft(live(resumed,30000,30005),30005),25)
  assert.throws(()=>live({...resumed,turn_deadline:'2026-10-10T12:01:00Z'},31000,31005))
  assert.throws(()=>live({...held,server_now:end},32000,32005))
  assert.equal(serverSecondsLeft(tableTimeline(turn)(resumed,30000,30005),30005),25)
}
const sync = tableTimeline(waiting);
assert.equal(sync({...waiting,server_now:start},0,40),null);
assert.throws(()=>sync({...turn,id:'other'},40,80));
assert.throws(()=>sync({...turn,turn_deadline:undefined},40,80));
assert.throws(()=>sync({...turn,turn_started_at:null},40,80));
const initial=sync(turn,40,80);
const delayed=sync({...turn,server_now:'2026-10-10T12:00:10Z'},4500,11200);
assert.equal(delayed.remainingMs+delayed.receivedAt,initial.remainingMs+initial.receivedAt,
  'slow polls do not subtract a second RTT from a calibrated turn');
assert.throws(()=>sync(turn,11200,11400),'late sample cannot reopen time');
assert.throws(()=>sync({...turn,server_now:end,current_turn:3},11200,11400));
assert.throws(()=>sync({...turn,server_now:end,turn_started_at:'2026-10-10T12:00:00.000001Z'},11200,11400));
assert.throws(()=>sync({...turn,server_now:end,turn_deadline:'2026-10-10T12:01:00Z'},11200,11400));
const complete={...turn,status:'finished',server_now:end};
assert.equal(sync(complete,30001,30010),null);
assert.throws(()=>sync({...turn,server_now:end},30040,30080),'a terminal table cannot resume');

// 24 hours of virtual play. Four independent phones and 72 tables, with
// asymmetric links, dropped reads, reconnects and deliberate time changes.
let seed=42, samples=0, lost=0, reconnects=0, maxError=0, maxTimeoutLag=0;
const random=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n);
const stamp=ms=>new Date(Date.parse(start)+ms).toISOString();
try {
  for(let game=0;game<72;game++) {
    const id=String(game);
    for(let phone=0;phone<4;phone++) {
      const receive=tableTimeline({...waiting,id});
      let prior;
      for(let move=0;move<40;move++) {
        const base=(game*40+move)*30000;
        const deadline=base+30000;
        let last,previousSeconds=30,offline=false;
        for(let tick=0;tick<6;tick++) {
          const sent=base+5000*tick;
          // The device clock may be days wrong, or move backwards mid-hand.
          Date.now=()=>Date.parse(start)+sent+(tick%2?-1:1)*(phone+1)*86400000;
          if (tick>0 && tick<5 && random(10)<2) { lost++; offline=true; continue; }
          if (offline) { reconnects++; offline=false; }
          const sampled=sent+20+random(phone<3?240:950);
          const received=sampled+20+random(phone<3?300:1150);
          const snapshot={ ...turn,id,current_trick:1+Math.floor(move/4),current_turn:(move+1)%4,
            current_trick_cards:Array(move%4).fill({}),server_now:stamp(sampled),turn_started_at:stamp(base),turn_deadline:stamp(deadline) };
          last=receive(snapshot,sent,received);
          samples++;
          const shown=serverSecondsLeft(last,received);
          const actual=Math.ceil((deadline-received)/1000);
          assert(shown<=actual && shown<=previousSeconds,'time must not restart on a reconnect');
          assert(last.timeoutAt>=deadline,'no automatic play before the DB permits it');
          maxError=Math.max(maxError,actual-shown);
          maxTimeoutLag=Math.max(maxTimeoutLag,last.timeoutAt-deadline);
          previousSeconds=shown;
          if(prior && !tick) {
            assert.throws(()=>receive({...prior,server_now:stamp(received)},sent,received),
              'older move must be rejected even with a newer wall clock');
          }
          prior=snapshot;
        }
        assert.equal(serverSecondsLeft(last,deadline),0);
      }
    }
  }
} finally { Date.now=saved; }
assert(maxError<=1 && maxTimeoutLag<=1170 && samples+lost===72*4*40*6 && reconnects>0);
console.log('PASS virtual mobile clocks, 24h, 72 games, 4 players', {samples,lost,reconnects,maxError,maxTimeoutLag});
