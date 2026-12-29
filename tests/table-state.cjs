// Deterministic local integration checks; no network or player data.
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const assert = require('node:assert/strict');
function load(name) {
  const code = ts.transpileModule(fs.readFileSync(`src/features/game/${name}.ts`, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const sandbox = { exports: {}, crypto: require('node:crypto').webcrypto, require: name => load(name.replace('./', '')) };
  vm.runInNewContext(code, sandbox);
  return sandbox.exports;
}
const u = load('utils');
const t = load('table-state');
const practice = load('training');
const deck = u.generateDeck();
let state = { id:'training', status:'playing', stake:0, current_turn:0, current_trick_cards:[], rounds:[], trump_card:deck[39], score_a:0, score_b:0, game_players:[0,1,2,3].map(position => ({user_id:String(position),position,team:position%2?'B':'A',hand:deck.slice(position*10,position*10+10),profiles:{username:String(position)}})) };
assert.equal(t.trainingMove(state,'1',deck[10]),state,'reject wrong turn');
assert.equal(t.trainingMove(state,'0','clubs-A'),state,'reject absent card');
for (let trick=0; trick<10; trick++) {
  for (let move=0; move<4; move++) {
    const player=state.game_players.find(p=>p.position===state.current_turn);
    const lead=state.current_trick_cards[0]?.card;
    const card=player.hand.find(c=>u.isValidMove(c,player.hand,lead?u.getCardSuit(lead):null));
    state=t.trainingMove(state,player.user_id,card);
    assert.equal(t.trainingMove(state,player.user_id,card),state,'late duplicate does nothing');
    state=JSON.parse(JSON.stringify(state)); // reload at every move, including full trick
  }
  state=t.settleTrainingTrick(state);
  assert.equal(t.settleTrainingTrick(state),state,'settlement is idempotent');
}
assert.equal(state.status,'finished');
assert.equal(state.rounds.length,10);
assert.equal(state.score_a+state.score_b,120);
assert.ok(state.game_players.every(p=>p.hand.length===0));
const snapshot=t.tableFromSnapshot({game:{...state,status:'finished',score_a:40,score_b:80,winner_team:'B',turn_deadline:'2026-09-24T10:00:30Z'},players:state.game_players.map((p,i)=>({...p,hand:i===1?['hearts-A']:[],card_count:1}))});
assert.equal(snapshot.winner_team,'B');
assert.equal(snapshot.score_b,80);
assert.equal(snapshot.game_players[0].hand.length,0);
assert.equal(snapshot.game_players[0].hand_count,1);
const suitOnly = t.tableFromSnapshot({ game: { ...snapshot, trump_card: null, trump_suit: 'diamonds' }, players: snapshot.game_players });
assert.equal(suitOnly.trump_suit, 'diamonds');
assert.equal(suitOnly.trump_card, null, 'a suit alone must not be presented as an ace');
assert.equal(t.secondsToDeadline(snapshot.turn_deadline,Date.parse('2026-09-24T10:00:25Z')),5);
assert.equal(t.secondsToDeadline(snapshot.turn_deadline,Date.parse('2026-09-24T10:00:40Z')),0);
console.log('PASS: 40 moves, reload recovery, turn/ownership guards, duplicate settlement, score conservation, snapshot projection and absolute deadline.');

// Each column is one player's hand in play order. Split four 9-point tricks
// and the two final 42-point tricks equally between the two teams.
const rows = [];
for (const [i, suit] of ['hearts', 'diamonds', 'clubs', 'spades'].entries()) {
  rows.push(['2', '3', '4', '5'].map(rank => suit + '-' + rank));
  rows.push((i % 2 ? ['6', 'K', 'J', 'Q'] : ['K', '6', 'J', 'Q']).map(rank => suit + '-' + rank));
}
rows.push(['diamonds-A', 'hearts-7', 'hearts-A', 'diamonds-7']);
rows.push(['spades-7', 'spades-A', 'clubs-7', 'clubs-A']);
assert.equal(new Set(rows.flat()).size, 40);
let draw = { ...state, status: 'playing', current_turn: 0, rounds: [], score_a: 0, score_b: 0, winner_team: null,
  trump_card: 'hearts-7', game_players: state.game_players.map(p => ({ ...p, hand: rows.map(row => row[p.position]) })) };
for (const [index, row] of rows.entries()) {
  for (let turn = 0; turn < 4; turn++) {
    const position = draw.current_turn;
    if (index === 0 && turn === 1) {
      assert.equal(t.trainingMove(draw, String(position), 'clubs-3'), draw, 'cannot discard when holding the led suit');
    }
    const next = t.trainingMove(draw, String(position), row[position]);
    assert.notEqual(next, draw, 'legal move accepted');
    draw = next;
  }
  draw = t.settleTrainingTrick(draw);
  assert.equal(draw.current_turn, [3,0,3,1,3,0,3,1,2,3][index], 'winner opens next trick');
}
assert.equal(draw.status, 'finished');
assert.equal(draw.score_a, 60);
assert.equal(draw.score_b, 60);
assert.equal(draw.winner_team, 'Draw');
console.log('PASS draw: 40 unique cards, following suit, zero-value tricks, leader rotation, 60-60.');

const start = Date.parse('2026-09-24T11:00:00Z');
const dealt = practice.dealTrainingGame(deck, start);
assert.equal(dealt.current_turn, 1);
assert.equal(dealt.trump_card, deck[9], 'tenth dealt card');
assert.equal(dealt.trump_suit, 'hearts');
assert.equal(dealt.game_players[0].hand[9], dealt.trump_card);
assert.equal(t.secondsToDeadline(dealt.turn_deadline, start), 30);
assert.equal(t.lastTrick(dealt), null);
assert.equal(t.timeoutCard(['diamonds-2','hearts-A','hearts-K'], 'hearts-Q'), 'hearts-K', 'follow before points');
assert.equal(t.timeoutCard(['clubs-6','spades-2','diamonds-4','clubs-3'], 'hearts-Q'), 'clubs-3', 'tie by ID');
assert.equal(t.timeoutCard(['clubs-6','clubs-3','clubs-A'], undefined), 'clubs-3', 'leader timeout');
assert.equal(practice.playTrainingCard(dealt, 'bot1', 'diamonds-A', start + 30000), dealt, 'reject late manual selection');
const afterExpiry = practice.playTrainingCard(dealt, 'bot1', 'diamonds-2', start + 30000);
assert.equal(afterExpiry.current_turn, 2);
assert.equal(t.secondsToDeadline(afterExpiry.turn_deadline, start + 30000), 30);
assert.equal(practice.readTrainingSave(JSON.stringify({ ...dealt, turn_deadline: undefined })), null, 'legacy practice cannot silently reset the clock');
assert.equal(practice.readTrainingSave(JSON.stringify({ ...dealt, trump_card: deck[39] })), null, 'invalid trump location');
assert.equal(practice.readTrainingSave('bad JSON'), null);
const sanitized = practice.readTrainingSave(JSON.stringify({ ...afterExpiry, current_turn: 1, score_b: 120 }));
assert.equal(sanitized.current_turn, 2);
assert.equal(sanitized.score_b, 0);
assert.equal(sanitized.turn_deadline, afterExpiry.turn_deadline);

for (let run = 0; run < 10; run++) {
  let local = practice.dealTrainingGame(u.shuffleDeck(deck), start);
  const history = [];
  for (let i=0; i<40; i++) {
    const now = start + 1000 * (i + 1);
    const p = local.game_players[local.current_turn];
    const card = t.timeoutCard(p.hand, local.current_trick_cards[0]?.card);
    history.push({ player_id: p.user_id, card, trick_number: Math.floor(i/4) + 1 });
    const moved = practice.playTrainingCard(local, p.user_id, card, now);
    assert.notEqual(moved, local);
    local = practice.readTrainingSave(JSON.stringify(moved));
    assert.ok(local, 'every valid practice position can be restored');
    assert.equal(local.turn_deadline, moved.turn_deadline);
    if (i%4 === 3) {
      const recap = t.lastTrick(local);
      assert.equal(recap.plays[3].card, card, 'fourth card visible even after settlement');
      assert.equal(recap.number, local.rounds.length);
      assert.equal(recap.points, local.rounds.at(-1).points);
      assert.equal(recap.winner.position, local.current_turn);
    }
  }
  assert.equal(local.status,'finished');
  assert.equal(local.turn_deadline,null);
  const replay = load('recall').recallGame(local, local.game_players, history);
  assert.equal(replay?.length, 10, 'online replay accepts the same complete practice game');
}
console.log('PASS practice/demo: 10 full deals, 400 restores, position 1, tenth card, 30s deadline, timeout choice and online replay parity.');

const completed = [
  { player_id:'bot1', card:'hearts-A' }, { player_id:'bot2', card:'hearts-2' },
  { player_id:'bot3', card:'hearts-5' }, { player_id:'human', card:'clubs-2' }
];
const online = t.tableFromSnapshot({
  game:{ id:'online', status:'playing', current_turn:1, current_trick:2,
    previous_trick_cards:completed, current_trick_cards:[{player_id:'human',card:'diamonds-A'}],
    trump_suit:'clubs', turn_deadline:'2026-09-24T11:00:45Z', turn_started_at:'2026-09-24T11:00:15.123456+00:00' },
  players:dealt.game_players.map(p=>({...p,hand:[],card_count:9}))
});
const recap = t.lastTrick(online);
assert.equal(recap.number,1);
assert.equal(recap.plays.length,4);
assert.equal(recap.winner.user_id,'human');
assert.equal(recap.winningCard,'clubs-2');
assert.equal(online.current_trick_cards.length,1, 'active trick never mixed with previous plays');
assert.equal(online.current_turn,1);
assert.equal(online.turn_deadline,'2026-09-24T11:00:45Z');
assert.equal(online.turn_started_at,'2026-09-24T11:00:15.123456+00:00','manual play must preserve PostgreSQL microseconds');
assert.equal(t.lastTrick({...online,previous_trick_cards:completed.slice(1)}),null);
assert.equal(t.lastTrick({...online,previous_trick_cards:[...completed.slice(0,3),completed[0]]}),null);
assert.equal(t.lastTrick({...online,previous_trick_cards:undefined}),null);
assert.equal(t.lastTrick({...online,status:'finished',current_trick:10,current_trick_cards:completed,previous_trick_cards:[]}).number,10);
console.log('PASS snapshot: complete previous trick survives the next play and terminal tenth trick, incomplete or duplicate data hidden.');

const amounts = load('settlement').settlementAmounts;
for (const stake of [0.01, 0.02, 50.01, 50.02, 50.03, 50.04, 50.05, 10000]) {
  const a = amounts(stake);
  assert.equal(Math.round((a.teamPrize + a.fee) * 100), Math.round(stake * 400), 'display conserves pot');
  assert.equal(Math.round(a.perWinner * 200), Math.round(a.teamPrize * 100), 'team display equals two payouts');
}
assert.equal(amounts(50.01).teamPrize, 160.04);
assert.equal(amounts(50.01).fee, 40);
console.log('PASS settlement display cents cases');
