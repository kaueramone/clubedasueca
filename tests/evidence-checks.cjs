// Negative controls run solely against public, sanitised, synthetic fixtures.
'use strict'
const assert = require('node:assert/strict')
const {checkHistory} = require('../scripts/check-game-record.cjs')
const {seats} = require('../scripts/check-deliveries.cjs')
const pilot = require('../docs/gli/evidencias/entregas/piloto.json')
const past = require('../docs/gli/evidencias/partidas-moveis.json')

function rejectMutations(original, verify, mutate) {
  verify(original)
  for (const change of mutate) {
    const copy = structuredClone(original)
    change(copy)
    assert.throws(() => verify(copy), assert.AssertionError)
  }
  return mutate.length
}
const seatCases = rejectMutations(pilot, r => seats(r,1,5), [
  r => { r.trace.byTable[0].duplicate++; r.trace.byTable[1].duplicate-- },
  r => { r.trace.byTable[0].complete = false },
  r => { r.trace.byTable[1].seat = r.trace.byTable[0].seat },
  r => { r.trace.byTable[0].matched++ },
  r => { r.trace.byTable[0].opening++ },
  r => { r.trace.gameFrames++ },
])
const historyCases = rejectMutations(past, checkHistory, [
  r => { r.results[0].tricks[0].plays[0].automatic = false },
  r => { r.results[0].tricks[0].plays[0].at = r.results[0].game.created_at },
  r => { r.results[1].tricks[0].plays.reverse() },
  r => { r.results[1].tricks[0].plays[1].card = r.results[1].tricks[0].plays[0].card },
  r => { r.results[0].tricks[9].score.A++ },
  r => { r.results[1].game.winner_team = 'unknown' },
  r => { r.results[1].fee++ },
  r => { r.results[0].receipts[0].closingCredits++ },
  r => {
    const [a,b] = r.results[1].receipts
    a.received++
    a.closingCredits++
    b.received--
    b.closingCredits--
  },
])
console.log('PASS offline evidence checks and '+(seatCases + historyCases)+' negative controls')
