// Offline second calculation for the two anonymised demo examples. Keep it
// independent of the product's winner, timer and settlement implementations.
'use strict'
const assert = require('node:assert/strict')
const ranks = ['2','3','4','5','6','Q','J','K','7','A']
const deck = new Map()
for (const suit of ['hearts','spades','clubs','diamonds']) {
  ranks.forEach((rank, strength) => deck.set(suit+'-'+rank, {
    suit, strength, points: [0,0,0,0,0,2,3,4,10,11][strength],
  }))
}
const team = position => position%2 === 0 ? 'A' : 'B'
function epoch(value) {
  const ms = Date.parse(value)
  assert(Number.isFinite(ms) && new Date(ms).toISOString() === value)
  return ms
}

function checkRecord({scenario, game, receipts, tricks, fee}) {
  assert(['timeout','four-browser-contexts'].includes(scenario))
  const timeout = scenario === 'timeout'
  assert(game.status === 'finished' && game.stake === (timeout ? 10 : 50))
  assert.equal(game.automatic, Number(timeout))
  assert.equal(tricks.length, 10)
  const moves = tricks.flatMap(t => t.plays)
  assert.equal(moves.length, 40)
  const hands = Array.from({length:4}, (_, p) => moves.filter(m => m.position === p).map(m => m.card))
  assert(hands.every(h => h.length === 10))
  assert.deepEqual(new Set(hands.flat()), new Set(deck.keys()))
  assert(hands[0].includes(game.trump_card) && deck.get(game.trump_card).suit === game.trump_suit)
  const score = {A:0, B:0}
  let first = 1, previous = epoch(game.created_at)
  for (const [index, t] of tricks.entries()) {
    assert(t.trick === index+1 && t.plays.length === 4)
    const lead = deck.get(t.plays[0].card).suit
    let best = -1, winner, points = 0
    for (const [offset, move] of t.plays.entries()) {
      const p = (first+offset)%4
      assert.equal(move.position, p)
      const now = epoch(move.at)
      // Timestamps in the exported JSON have millisecond resolution.
      assert(now >= previous)
      previous = now
      const {suit,strength,points:value} = deck.get(move.card)
      assert(suit === lead || !hands[p].some(card => deck.get(card).suit === lead))
      assert.equal(move.automatic, timeout && index === 0 && offset === 0)
      if (move.automatic) {
        assert(now-epoch(game.created_at) >= 30000)
        const sorted = hands[p].slice().sort().sort((a,b) => deck.get(a).points-deck.get(b).points)
        assert.equal(move.card, sorted[0])
      }
      assert.equal(hands[p].shift(), move.card)
      points += value
      const weight = strength + (suit === game.trump_suit ? 20 : suit === lead ? 10 : 0)
      if (weight > best) { best = weight; winner = p }
    }
    score[team(winner)] += points
    assert.deepEqual([t.winner,t.points,t.score], [winner,points,score])
    first = winner
  }
  assert.equal(score.A + score.B, 120)
  const result = score.A === score.B ? 'Draw' : score.A > score.B ? 'A' : 'B'
  assert.deepEqual([game.score_a,game.score_b,game.winner_team], [score.A,score.B,result])
  const prize = game.stake * 8 / 5
  assert.equal(fee, result === 'Draw' ? 0 : game.stake*4-prize*2)
  assert.deepEqual(receipts.map(r => r.position), [0,1,2,3])
  for (const r of receipts) {
    assert(epoch(r.settledAt) >= previous)
    assert(r.team === team(r.position) && r.stake === game.stake && r.openingCredits >= r.stake)
    assert.equal(r.received, result === 'Draw' ? r.stake : r.team === result ? prize : 0)
    assert.equal(r.closingCredits, r.openingCredits - r.stake + r.received)
  }
  assert.equal(receipts.reduce((n,r) => n+r.received, fee), game.stake*4)
}

function checkHistory(history) {
  assert(history.target === 'local-supabase' && history.synthetic && history.currency === 'demo credits')
  assert.deepEqual(history.results.map(g => g.scenario), ['timeout','four-browser-contexts'])
  history.results.forEach(checkRecord)
}

module.exports = {checkHistory}
