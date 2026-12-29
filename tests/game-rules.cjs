// Auditoria local: não liga ao Supabase nem altera contas ou partidas.
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync('src/features/game/utils.ts', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const sandbox = { exports: {}, crypto: require('node:crypto').webcrypto };
vm.runInNewContext(compiled.outputText, sandbox);
const u = sandbox.exports;
const deck = u.generateDeck();
assert.equal(deck.length, 40);
assert.equal(new Set(deck).size, 40);
assert.equal(deck.reduce((s, c) => s + u.getCardValue(c), 0), 120);
// The first 64 bytes all fall outside the uniform range for a 40-card deck.
// The next 39 bytes choose i itself. No biased fallback is permitted.
let randomBatches = 0;
const scripted = { exports: {}, crypto: {getRandomValues(bytes) {
  randomBatches++;
  assert.ok(randomBatches <= 2);
  if (randomBatches === 1) bytes.fill(255);
  else for (let i=0; i<39; i++) bytes[i] = 39-i;
  return bytes;
}} };
vm.runInNewContext(compiled.outputText, scripted);
assert.deepEqual([...scripted.exports.shuffleDeck(deck)], [...deck]);
assert.equal(randomBatches, 2, 'reject biased bytes and request a fresh buffer');
scripted.crypto.getRandomValues = () => { throw Error('unavailable'); };
assert.throws(() => scripted.exports.shuffleDeck(deck), /unavailable/, 'fail closed if random bytes unavailable');
for (const card of deck) assert.ok(fs.existsSync('public' + u.getCardAssetPath(card)), card);
const winner = cards => u.getTrickWinner(cards.map((card, i) => ({card, player_id: String(i)})), 'hearts');
assert.equal(winner(['clubs-2','clubs-6','clubs-4','clubs-3']), '1');
assert.equal(winner(['clubs-A','hearts-2','spades-A','diamonds-A']), '1');
assert.equal(winner(['hearts-K','hearts-7','hearts-A','hearts-J']), '2');
assert.equal(u.isValidMove('hearts-A', ['clubs-2','hearts-A'], 'clubs'), false);
assert.equal(u.isValidMove('hearts-A', ['hearts-A'], 'clubs'), true);

// Independent reference for every ordered two-card comparison, including zero-point ranks.
const suits = ['hearts', 'spades', 'diamonds', 'clubs'];
const strength = ['2', '3', '4', '5', '6', 'Q', 'J', 'K', '7', 'A'];
const values = { A: 11, 7: 10, K: 4, J: 3, Q: 2 };
let comparisons = 0;
for (const lead of deck) {
  const [leadSuit, leadRank] = lead.split('-');
  assert.ok(suits.includes(leadSuit) && strength.includes(leadRank));
  assert.equal(u.getCardValue(lead), values[leadRank] ?? 0);
  for (const card of deck) {
    if (card === lead) continue;
    const [suit, rank] = card.split('-');
    for (const trump of suits) {
      const higher = suit === leadSuit ? strength.indexOf(rank) > strength.indexOf(leadRank) : suit === trump;
      const plays = [{ player_id: 'lead', card: lead }, { player_id: 'other', card }];
      assert.equal(u.getTrickWinner(plays, trump), higher ? 'other' : 'lead', `${lead} vs ${card}, trump ${trump}`);
      comparisons++;
    }
  }
}
assert.equal(comparisons, 6240);

// Render the deck actually displayed at the table, with no browser or network.
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const art = ts.transpileModule(fs.readFileSync('src/features/game/components/card-art.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 }
});
const view = { exports: {}, require(name) {
  if (name.endsWith('.module.css')) return { default: { cardArt: 'cardArt' } };
  if (name === 'react' || name === 'react/jsx-runtime') return require(name);
  throw Error('Unexpected deck dependency ' + name);
} };
vm.runInNewContext(art.outputText, view);
const renderCard = props => renderToStaticMarkup(createElement(view.exports.CardArt, props));
const faces = deck.map(card => {
  const face = renderCard({ card });
  assert.match(face, /<svg/);
  assert.ok(face.includes('>' + card.split('-')[1] + '</text>'), card);
  return face;
});
assert.equal(new Set(faces).size, 40, 'all visible faces differ');
assert.equal(renderCard({ back: true, card: 'clubs-A' }), renderCard({ back: true }), 'back reveals no rank or suit');
assert.match(renderCard({ card: 'hearts-A', label: 'Ás de copas' }), /aria-label="Ás de copas"/);
for (let simulation = 0; simulation < 1000; simulation++) {
  const shuffled = u.shuffleDeck(deck);
  assert.equal(new Set(shuffled).size, 40);
  const hands = [0,1,2,3].map(i => shuffled.slice(i*10,i*10+10));
  let first = 0, total = 0;
  const played = new Set();
  for (let trick = 0; trick < 10; trick++) {
    const cards = [];
    for (let turn = 0; turn < 4; turn++) {
      const player = (first + turn) % 4;
      const lead = cards.length ? u.getCardSuit(cards[0].card) : null;
      const valid = hands[player].filter(c => u.isValidMove(c,hands[player],lead));
      const card = valid[Math.floor(Math.random()*valid.length)];
      assert.ok(card);
      assert.ok(!played.has(card));
      played.add(card);
      hands[player].splice(hands[player].indexOf(card),1);
      cards.push({card,player_id:String(player)});
      total += u.getCardValue(card);
    }
    first = Number(u.getTrickWinner(cards,'hearts'));
    assert.ok(first >= 0 && first <= 3);
  }
  assert.equal(total,120);
  assert.equal(played.size,40);
  assert.ok(hands.every(h=>h.length===0));
}
console.log(JSON.stringify({result:'PASS', scope:'Regras TypeScript e SVG isolados. Não valida SQL, multiplayer, concorrência ou navegador.', comparisons, simulations:1000, cardsPerGame:40, pointsPerGame:120, cardAssets:40, vectorFaces:faces.length},null,2));
