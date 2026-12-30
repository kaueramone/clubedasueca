import { settleTrainingTrick, trainingDeadline, trainingMove, type TableState } from './table-state'
import { generateDeck, getCardSuit, shuffleDeck } from './utils'

export const TRAINING_KEY = 'sueca_training_v2'

export function dealTrainingGame(deck = shuffleDeck(generateDeck()), now = Date.now()): TableState {
    return {
        id: 'training', status: 'playing', stake: 0,
        game_players: [
            { user_id: 'human', position: 0, team: 'A', hand: deck.slice(0, 10), profiles: { username: 'Você' } },
            { user_id: 'bot1', position: 1, team: 'B', hand: deck.slice(10, 20), profiles: { username: 'Manel (Bot)', avatar_url: '/bots/manel.jpg' } },
            { user_id: 'bot2', position: 2, team: 'A', hand: deck.slice(20, 30), profiles: { username: 'Zé (Bot)', avatar_url: '/bots/ze.jpg' } },
            { user_id: 'bot3', position: 3, team: 'B', hand: deck.slice(30, 40), profiles: { username: 'Quim (Bot)', avatar_url: '/bots/quim.jpg' } },
        ],
        current_trick_cards: [], current_turn: 1, turn_deadline: trainingDeadline(now),
        trump_card: deck[9], trump_suit: getCardSuit(deck[9]),
        score_a: 0, score_b: 0, winner_team: null, rounds: [],
    }
}

// Settle with the fourth play, exactly once. The recap never owns the next turn's clock.
export function playTrainingCard(state: TableState, playerId: string, card: string, now: number): TableState {
    const next = trainingMove(state, playerId, card, now)
    return next === state ? state : settleTrainingTrick(next, now)
}

// Rebuild the hands and replay the recorded moves instead of trusting scores, turns
// or profiles from storage. Incompatible, pre-deadline practice games start afresh.
export function readTrainingSave(raw: string | null): TableState | null {
    if (!raw) return null
    try {
        const saved: TableState = JSON.parse(raw)
        if (saved.id !== 'training' || saved.game_players.length !== 4 || !saved.trump_card
            || saved.rounds.length > 10 || saved.current_trick_cards.length > 3
            || saved.rounds.some(r => r.cards.length !== 4)) return null
        const plays = [...saved.rounds.flatMap(r => r.cards), ...saved.current_trick_cards]
        const hands = saved.game_players.map(p => [...p.hand, ...plays.filter(c => c.player_id === p.user_id).map(c => c.card)])
        if (hands.some(hand => hand.length !== 10) || !hands[0].includes(saved.trump_card)) return null
        const cards = new Set(hands.flat())
        if (!generateDeck().every(c => cards.has(c))) return null

        hands[0].splice(hands[0].indexOf(saved.trump_card), 1)
        hands[0].push(saved.trump_card)
        let state = dealTrainingGame(hands.flat(), 0)
        for (const { player_id, card } of plays) {
            const next = playTrainingCard(state, player_id, card, 0)
            if (next === state) return null
            state = next
        }
        if (state.status === 'finished') return state
        if (!saved.turn_deadline || !Number.isFinite(Date.parse(saved.turn_deadline))) return null
        return { ...state, turn_deadline: saved.turn_deadline }
    } catch { return null }
}
