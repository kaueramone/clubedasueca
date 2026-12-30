import { getCardSuit, getCardValue, getTrickWinner, isValidMove, generateDeck } from './utils'
import type { Suit } from './types'

export type TablePlayer = { user_id: string; position: number; team: 'A' | 'B'; hand: string[]; hand_count?: number; card_count?: number; profiles: { username: string; avatar_url?: string | null } }
export type TablePlay = { player_id: string; card: string }
export type TableState = {
    id: string; status: string; stake: number; host_id?: string; game_players: TablePlayer[]
    current_turn: number; current_trick?: number; current_trick_cards: TablePlay[]; previous_trick_cards?: TablePlay[]
    trump_card: string | null; trump_suit?: string
    rounds: { winner: string; points: number; cards: TablePlay[] }[]
    score_a?: number; score_b?: number; winner_team?: string | null; turn_deadline?: string | null
    server_now?: string; turn_started_at?: string | null
    suspension_revision?: number; suspended_at?: string | null
}

const deck = new Set(generateDeck())

// Use only complete, already-played cards. This display does not award points or select the next leader.
export function lastTrick(state: TableState) {
    const finished = state.status === 'finished'
    const localRound = state.rounds.at(-1)
    const number = finished ? 10 : state.current_trick ? state.current_trick - 1 : state.rounds.length
    const cards = finished && state.current_trick_cards.length === 4
        ? state.current_trick_cards : state.previous_trick_cards ?? localRound?.cards
    const trump = state.trump_suit ?? (state.trump_card && getCardSuit(state.trump_card))
    if (!Number.isInteger(number) || number < 1 || number > 10 || !trump || !deck.has(`${trump}-2`)
        || !Array.isArray(cards) || cards.length !== 4 || cards.some(c => !deck.has(c?.card))
        || new Set(cards.map(c => c.card)).size !== 4 || new Set(cards.map(c => c.player_id)).size !== 4) return null
    const plays = cards.map(c => ({ ...c, player: state.game_players.find(p => p.user_id === c.player_id) }))
    const first = plays[0].player?.position
    if (first === undefined || plays.some((p, index) => p.player?.position !== (first + index) % 4)) return null
    const winner = getTrickWinner(cards, trump as Suit)
    const winningPlay = plays.find(p => p.player_id === winner)
    if (!winningPlay?.player) return null
    return {
        number, plays, winner: winningPlay.player, winningCard: winningPlay.card,
        points: cards.reduce((sum, play) => sum + getCardValue(play.card), 0),
    }
}

/** Apply one authoritative response; never combine hands from one revision with another turn. */
export function tableFromSnapshot(snapshot: { game: Omit<TableState, 'game_players'>; players: TablePlayer[] }): TableState {
    if (!snapshot?.game || !Array.isArray(snapshot.players)) throw new Error('Estado da mesa indisponível')
    // Older games can disclose just the suit. Never invent a rank for a missing face.
    return { ...snapshot.game, rounds: snapshot.game.rounds ?? [], current_trick_cards: snapshot.game.current_trick_cards ?? [], trump_card: snapshot.game.trump_card ?? null, game_players: snapshot.players.map(p => ({ ...p, hand: p.hand ?? [], hand_count: p.card_count ?? p.hand_count ?? p.hand?.length ?? 0 })) }
}

export const TURN_SECONDS = 30

export function trainingDeadline(now: number) {
    return new Date(now + TURN_SECONDS * 1000).toISOString()
}

// Mirror process_turn_timeout: follow if possible, then fewest points, then card ID.
export function timeoutCard(hand: string[], lead: string | undefined) {
    const suit = lead ? getCardSuit(lead) : null
    return hand.filter(card => isValidMove(card, hand, suit))
        .sort((a, b) => getCardValue(a) - getCardValue(b) || (a < b ? -1 : a > b ? 1 : 0))[0]
}

export function trainingMove(state: TableState, playerId: string, card: string, now = Date.now()): TableState {
    const player = state.game_players.find(p => p.user_id === playerId)
    const lead = state.current_trick_cards[0]?.card
    if (state.status !== 'playing' || !player || player.position !== state.current_turn || state.current_trick_cards.length >= 4 || !player.hand.includes(card) || !isValidMove(card, player.hand, lead ? getCardSuit(lead) : null)) return state
    if (state.turn_deadline && now >= Date.parse(state.turn_deadline) && card !== timeoutCard(player.hand, lead)) return state
    return { ...state, game_players: state.game_players.map(p => p === player ? { ...p, hand: p.hand.filter(c => c !== card) } : p), current_trick_cards: [...state.current_trick_cards, { player_id: playerId, card }], current_turn: (state.current_turn + 1) % 4, turn_deadline: trainingDeadline(now) }
}

export function settleTrainingTrick(state: TableState, now = Date.now()): TableState {
    if (state.current_trick_cards.length !== 4) return state
    const winner = getTrickWinner(state.current_trick_cards, getCardSuit(state.trump_card!))
    const player = state.game_players.find(p => p.user_id === winner)!
    const points = state.current_trick_cards.reduce((sum, c) => sum + getCardValue(c.card), 0)
    const rounds = [...state.rounds, { winner, points, cards: state.current_trick_cards }]
    const score_a = (state.score_a ?? 0) + (player.team === 'A' ? points : 0)
    const score_b = (state.score_b ?? 0) + (player.team === 'B' ? points : 0)
    return { ...state, rounds, score_a, score_b, current_trick_cards: [], current_turn: player.position, turn_deadline: rounds.length === 10 ? null : trainingDeadline(now), status: rounds.length === 10 ? 'finished' : 'playing', winner_team: rounds.length === 10 ? (score_a === score_b ? 'Draw' : score_a > score_b ? 'A' : 'B') : null }
}

export function secondsToDeadline(deadline: string, now = Date.now()): number {
    return Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000))
}

export function cardLabel(card: string): string {
    const [suit, rank] = card.split('-')
    return `${({ A: 'Ás', K: 'Rei', J: 'Valete', Q: 'Dama' } as Record<string, string>)[rank] ?? rank} de ${({ hearts: 'copas', diamonds: 'ouros', clubs: 'paus', spades: 'espadas' } as Record<string, string>)[suit] ?? suit}`
}
