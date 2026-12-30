// Deterministic fake clock, no browser/Realtime credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const timers = new Map();
let next = 0;
const events = new Map();
const target = {
  addEventListener(name, callback) { events.set(name, callback); },
  removeEventListener(name, callback) { if (events.get(name) === callback) events.delete(name); },
};
const window = { ...target, setTimeout(fn, ms) { timers.set(++next, { fn, ms }); return next; } };
const document = { ...target, hidden: false };
const navigator = { onLine: true };
function fire(ms) {
  const match = [...timers.entries()].find(([, timer]) => timer.ms === ms);
  assert(match, `missing timer ${ms}`);
  timers.delete(match[0]);
  return match[1].fn();
}

function load(name) {
  const source = fs.readFileSync(path.join(__dirname, '../src/features/game', name + '.ts'), 'utf8');
  const sandbox = { exports: {}, AbortController, window, document, navigator, clearTimeout: id => timers.delete(id) };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, sandbox);
  return sandbox.exports;
}

async function checkGameChanges() {
  const { openingPoll } = load('table-refresh');
  const probe = openingPoll();
  probe.observe('waiting', 2);
  assert.equal(probe.delay(),5000);
  for (const delay of [1000,2000,5000,5000]) {
    probe.observe('waiting',3);
    assert.equal(probe.delay(),delay);
  }
  probe.reset();
  probe.observe('waiting',3);
  assert.equal(probe.delay(),1000);
  probe.observe('playing',4);
  assert.equal(probe.delay(),5000);
  const { gameChanges, tableRefresh, watchConnection } = load('table-refresh');
  const { tableTimeline, serverSecondsLeft } = load('server-clock');
  const gameId = 'table-1';
  const stamp = '2026-12-29T11:00:00.123456+00:00';
  const row = {
    id:gameId, status:'playing', host_id:'host', stake:10, winner_team:null,
    created_at:stamp, updated_at:stamp, ledger_mode:'beta', current_round:1,
    current_turn:1, current_trick:1, turn_started_at:stamp, score_a:0, score_b:0,
    trump_suit:'hearts', trump_card:'hearts-2',
  };
  const event = {
    eventType:'UPDATE', schema:'public', table:'games', commit_timestamp:stamp,
    errors:[], new:row, old:{id:gameId},
  };
  const update = fields => ({...event,new:{...row,...fields}});
  const gate = gameChanges(gameId);
  const copy = item => JSON.parse(JSON.stringify(item));
  assert.equal(gate.classify(event),'refresh');
  assert.equal(gate.classify(copy(event)),'repeat','independent objects with identical content');
  for (const changed of [
    { ...event, commit_timestamp:stamp.replace('456','457') },
    update({turn_started_at:stamp.replace('456','457')}),
    update({current_trick:2}), update({current_turn:2}), update({score_a:4}),
    update({trump_card:'hearts-7'}),update({stake:20}),
    {...event,old:{id:gameId,current_turn:3}},
  ]) {
    assert.equal(gate.classify(changed),'refresh','a different field or microsecond is not a replay');
    assert.equal(gate.classify(event),'refresh','non-adjacent updates are independently verified');
  }
  for (const unverified of [
    update({status:'waiting'}), update({status:'finished'}), update({status:'cancelled'}),
    update({id:undefined}), update({turn_started_at:null}), update({current_turn:undefined}),
    update({current_trick:undefined}), update({current_round:null}), update({score_b:undefined}),
    update({winner_team:'A'}), update({host_id:undefined}), update({stake:undefined}),
    update({ledger_mode:undefined}),update({created_at:undefined}),update({updated_at:undefined}),
    update({trump_card:null}), {...event,commit_timestamp:''}, {...event,errors:['partial']},
    {...event,eventType:'INSERT'}, {...event,new:{}}, {...event,new:undefined},
    {...event,eventType:'DELETE',new:{},old:{}},
  ]) {
    assert.equal(gate.classify(unverified),'refresh');
    assert.equal(gate.classify(copy(unverified)),'refresh','never suppress partial or terminal notifications');
  }
  assert.equal(gate.classify({...event,eventType:'DELETE',old:{id:'another'}}),'unrelated');
  assert.equal(gate.classify({...event,eventType:'DELETE',new:{}}),'cancel');
  assert.equal(gate.classify(event),'refresh');
  assert.equal(gameChanges(gameId).classify(event),'refresh','no marker shared across subscriptions');
  gate.reset();

  // Replay during a pending RPC must not invalidate its result. A new hint
  // still reads the authorised snapshot, even when its payload is different.
  const readClock = tableTimeline({id:gameId,status:'waiting',current_trick_cards:[]});
  const snapshot = {
    ...row, server_now:stamp, turn_deadline:stamp.replace('00.123456','30.123456'),
    current_trick_cards:[],
  };
  let now=0, failures=0;
  const reads=[], applied=[];
  const resource = tableRefresh(async (_,current) => {
    const sent=now, request=Promise.withResolvers();
    reads.push(request);
    const reply=await request.promise;
    if(current()) applied.push(readClock(reply,sent,now));
  },5000,()=>{ failures++; gate.reset(); });
  const notify = change => {
    if(gate.classify(change)==='refresh') resource.notify();
  };
  const burstCount = () => [...timers.values()].filter(timer=>timer.ms===60).length;
  const flush = () => new Promise(setImmediate);
  notify(event);
  const first=fire(60);
  for(let n=0;n<100;n++) notify(copy(event));
  assert.equal(burstCount(),0,'no queued read while a matching request is pending');
  now=100;
  reads[0].resolve(snapshot);
  await first;
  assert.equal(applied.length,1);
  assert.equal(serverSecondsLeft(applied[0],now),30);
  now=3000;
  notify(copy(event));
  assert.equal(burstCount(),0,'a late exact replay does not refresh the clock');
  assert.equal(serverSecondsLeft(applied[0],now),27);
  notify(update({score_a:110})); // a hint never updates the visible score or turn
  const second=fire(60);
  now=5000;
  reads.at(-1).resolve({...snapshot,server_now:stamp.replace('00.123456','04.123456')});
  await second;
  assert.equal(serverSecondsLeft(applied.at(-1),now),25,'same-turn slow read never restarts the clock');
  assert.equal(applied[0].timeoutAt,applied[1].timeoutAt);
  const poll=fire(5000);
  now=10000;
  reads.at(-1).resolve({...snapshot,server_now:stamp.replace('00.123456','09.123456')});
  await poll;
  assert.equal(serverSecondsLeft(applied.at(-1),now),20,'periodic recovery stays active');

  const stop=watchConnection([resource],gate.reset);
  const prior=reads.at(-1);
  navigator.onLine=false;
  events.get('offline')();
  navigator.onLine=true;
  events.get('online')();
  await flush();
  assert(prior!==reads.at(-1),'resume unconditionally requests an authoritative state');
  prior.resolve(snapshot);
  now=16000;
  reads.at(-1).resolve({...snapshot,server_now:stamp.replace('00.123456','15.123456')});
  await flush();
  assert.equal(applied.length,4);
  assert.equal(serverSecondsLeft(applied.at(-1),now),14);
  notify(update({score_a:110}));
  assert.equal(burstCount(),1,'a repeated hint is verified after resume');
  const failed=fire(60);
  reads.at(-1).reject(new Error('lost request'));
  await failed;
  assert.equal(failures,1);
  notify(update({score_a:110}));
  assert.equal(burstCount(),1,'a failed read cannot suppress another hint');
  const recovered=fire(60);
  now=22000;
  reads.at(-1).resolve({...snapshot,server_now:stamp.replace('00.123456','21.123456')});
  await recovered;
  assert.equal(serverSecondsLeft(applied.at(-1),now),8);
  now=27000;
  const atDeadline=fire(5000);
  now=31000;
  reads.at(-1).resolve({...snapshot,server_now:snapshot.turn_deadline});
  await atDeadline;
  assert.equal(serverSecondsLeft(applied.at(-1),now),0);
  stop();
  assert.equal(timers.size,0);
  assert.equal(events.size,0);
  console.log('PASS table events: exact replays, commit collisions, partial and terminal updates, recovery and monotonic deadline');
}

async function main() {
  await checkGameChanges();
  const { tableRefresh, watchConnection } = load('table-refresh');
  const { fetchLobby, LOBBY_PAGE_SIZE } = load('lobby');
  const held = Promise.withResolvers();
  let reads = 0, chats = 0, failures = 0;
  let active;
  const table = tableRefresh(async signal => {
    reads++;
    active = signal;
    if (reads === 1) await held.promise;
    if (reads === 3) throw new Error('test outage');
  }, 5000, () => { failures++; });
  const chat = tableRefresh(async () => { chats++; }, 15000, assert.fail);

  for (let i = 0; i < 50; i++) table.notify();
  assert.equal(timers.size, 1, 'one burst, one delayed read');
  const request = fire(60);
  for (let i = 0; i < 50; i++) assert.equal(table.refresh(), request);
  assert.equal(reads, 1);
  assert.equal(chats, 0, 'moves do not reload chat');
  await chat.refresh();
  assert.equal(chats, 1, 'independent chat');
  held.resolve();
  await request;
  assert.equal(reads, 2, 'one trailing read after a burst in flight');
  await fire(5000);
  assert.equal(failures, 1);
  await fire(5000);
  assert.equal(reads, 4, 'automatic recovery');
  document.hidden = true;
  await fire(5000);
  await fire(15000);
  assert.equal(timers.size, 0, 'no hidden-tab polling');
  document.hidden = false;
  await table.refresh();
  assert.equal(reads, 5);
  table.notify();
  table.close();
  chat.close();
  assert.equal(timers.size, 0);
  await table.refresh();
  assert.equal(reads, 5, 'no updates after disposal');

  const pending = Promise.withResolvers();
  const slow = tableRefresh(async signal => { active = signal; await pending.promise; }, 5000, assert.fail);
  const started = slow.refresh();
  slow.close();
  assert(active.aborted, 'close aborts outstanding request');
  pending.resolve();
  await started;
  assert.equal(timers.size, 0);

  const requests = [], published = [];
  let errors=0;
  const flush = () => new Promise(setImmediate);
  const phone = tableRefresh(async (signal,current) => {
    const request = { ...Promise.withResolvers(), signal };
    requests.push(request);
    // Simulate a transport that completes despite being asked to abort.
    const snapshot = await request.promise;
    if (current()) published.push(snapshot);
  }, 5000, () => { errors++; });
  let suspended=0;
  const stop = watchConnection([phone], () => { suspended++; });
  assert.equal(requests.length,1);
  for(let i=0;i<100;i++) {
    const old = requests.at(-1);
    navigator.onLine=false;
    events.get('offline')();
    assert(old.signal.aborted);
    for(let n=0;n<50;n++) phone.notify();
    navigator.onLine=true;
    events.get('online')();
    await flush();
    assert.equal(requests.length,i+2,'reconnect does not wait for stale transport');
    old.resolve('stale');
    await flush();
  }
  assert.equal(suspended,100);
  assert.equal(errors,0);
  assert.equal(published.length,0);
  const late = requests.at(-1);
  fire(10000);
  await flush();
  assert.equal(errors,1,'hard timeout frees the queue with a failed read');
  const retry=fire(5000);
  requests.at(-1).resolve('current');
  await retry;
  late.resolve('expired');
  await flush();
  assert.deepEqual(published,['current']);
  const oldSnapshot=fire(5000);
  phone.notify();
  requests.at(-1).resolve('superseded by newer event');
  await oldSnapshot;
  const updated=fire(60);
  requests.at(-1).resolve('newer');
  await updated;
  document.hidden=true;
  events.get('visibilitychange')();
  assert.equal(timers.size,0);
  document.hidden=false;
  events.get('visibilitychange')();
  const previousPage=requests.at(-1);
  events.get('pagehide')();
  events.get('pageshow')({persisted:true});
  await flush();
  assert(previousPage.signal.aborted);
  previousPage.resolve('cached');
  requests.at(-1).resolve('restored');
  await flush();
  assert.deepEqual(published,['current','newer','restored']);
  stop();
  assert.equal(events.size,0);
  assert.equal(timers.size,0);

  const fake = { rpc(name, args) {
    assert.equal(name, 'list_waiting_games');
    assert.equal(args.p_search, 'Maria');
    assert.equal(args.p_offset, 36);
    return { async overrideTypes() { return { data: Array(37).fill({}) }; } };
  } };
  const page = await fetchLobby(fake, 'Maria', 1);
  assert.equal(page.games.length, LOBBY_PAGE_SIZE);
  assert(page.more);
  console.log('PASS multiplayer refresh, bursts, recovery, visibility, cleanup, lobby pagination');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
