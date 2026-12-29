import type { Suit } from './types'
import { generateDeck, getCardSuit, getCardValue, getTrickWinner, isValidMove } from './utils'

type Seat = { position: number; team: 'A' | 'B'; user_id: string }
type Move = { player_id: string; card: string; trick_number: number; automatic: boolean | null; played_at: string }
type CompleteGame = { status: string; trump_suit: Suit; score_a: number; score_b: number; winner_team: string }
const deck = new Set(generateDeck())

/** Refuse incomplete or contradictory history instead of guessing the missing play. */
export function recallGame(game: CompleteGame, players: Seat[], moves: Move[]) {
    if (game.status !== 'finished' || !['hearts', 'spades', 'diamonds', 'clubs'].includes(game.trump_suit)
        || players.length !== 4 || moves.length !== 40 || new Set(moves.map(m => m.card)).size !== 40) return null
    const seats = new Map(players.map(p => [p.user_id, p]))
    if (seats.size !== 4 || new Set(players.map(p => p.position)).size !== 4 ||
        players.some(p => ![0, 1, 2, 3].includes(p.position) || p.team !== (p.position % 2 ? 'B' : 'A'))) return null

    const tricks = []
    const score = { A: 0, B: 0 }
    let leader = 1
    for (let i = 0; i < 40; i += 4) {
        const cards = moves.slice(i, i + 4)
        const lead = getCardSuit(cards[0].card)
        for (const [j, move] of cards.entries()) {
            const remaining = moves.slice(i + j).filter(m => m.player_id === move.player_id).map(m => m.card)
            if (move.trick_number !== i / 4 + 1 || !deck.has(move.card)
                || seats.get(move.player_id)?.position !== (leader + j) % 4
                || !isValidMove(move.card, remaining, lead)) return null
        }
        const winner = seats.get(getTrickWinner(cards, game.trump_suit))!
        const points = cards.reduce((sum, move) => sum + getCardValue(move.card), 0)
        score[winner.team] += points
        tricks.push({ number: i / 4 + 1, cards, winner, points, score: { ...score } })
        leader = winner.position
    }
    const result = score.A === score.B ? 'Draw' : score.A > score.B ? 'A' : 'B'
    return score.A === game.score_a && score.B === game.score_b && result === game.winner_team ? tricks : null
}
