export type ServerClock = { remainingMs: number; receivedAt: number }
export type OnlineClock = ServerClock & { timeoutAt: number }

/** No wall-clock reads: device time zones, skew and clock edits cannot extend a turn. */
export function anchorServerClock(deadline: string, serverNow: string, receivedAt: number, roundTripMs = 0, limitMs = 30000): OnlineClock | null {
    if (!Number.isFinite(receivedAt) || !Number.isFinite(roundTripMs) || roundTripMs < 0 ||
        !Number.isFinite(limitMs) || limitMs <= 0) return null
    const remaining = Date.parse(deadline) - Date.parse(serverNow)
    if (!Number.isFinite(remaining)) return null
    const duration = Math.max(0, Math.min(limitMs, remaining))
    // Display the conservative bound. A response could have spent the entire
    // RTT travelling to the client, or almost none. The earlier display bound
    // must not itself trigger an automatic play before the database deadline.
    return { remainingMs: Math.max(0, duration - roundTripMs), receivedAt, timeoutAt: receivedAt + duration }
}

export function serverSecondsLeft(clock: ServerClock, monotonicNow = performance.now()): number {
    return Math.max(0, Math.ceil((clock.remainingMs - Math.max(0, monotonicNow - clock.receivedAt)) / 1000))
}

type Snapshot = {
    id: string; status: string; current_turn: number; current_trick?: number
    current_trick_cards: unknown[]; server_now?: string; turn_deadline?: string | null; turn_started_at?: string | null
    suspension_revision?: number; suspended_at?: string | null
}

// The room can lose seats while waiting. Once play starts, every snapshot
// must preserve the order of the four moves per trick, including after resume.
export function tableTimeline(initial: Snapshot) {
    let previous = initial
    let clock: OnlineClock | null = null
    const moves = (game: Snapshot) => ((game.current_trick ?? 1) - 1) * 4 + game.current_trick_cards.length
    return (next: Snapshot, startedAt: number, receivedAt: number) => {
        if (next.id !== initial.id || !next.server_now || !Number.isFinite(Date.parse(next.server_now)) ||
            (previous.server_now && Date.parse(next.server_now) < Date.parse(previous.server_now)) ||
            (previous.status === 'playing' && next.status === 'waiting') ||
            (['finished', 'cancelled'].includes(previous.status) && next.status !== previous.status)) {
            throw new Error('Estado da mesa desatualizado')
        }
        let sample: OnlineClock | null = null
        if (next.status === 'playing') {
            const revision = next.suspension_revision ?? 0
            const prior = previous.suspension_revision ?? 0
            const held = revision % 2 === 1
            if (!Number.isSafeInteger(revision) || revision < 0 || revision < prior ||
                held !== (next.suspended_at != null)) throw new Error('Suspensão inválida')
            if (held) {
                if (!Number.isFinite(Date.parse(next.suspended_at!)) ||
                    Date.parse(next.suspended_at!) > Date.parse(next.server_now) ||
                    next.turn_started_at !== null || next.turn_deadline !== null) throw new Error('Suspensão inválida')
            } else {
                sample = anchorServerClock(next.turn_deadline ?? '', next.server_now, receivedAt, receivedAt - startedAt)
                if (!sample || !next.turn_started_at) throw new Error('Prazo da mesa indisponível')
            }
            if (previous.status === 'playing') {
                const advance = moves(next) - moves(previous)
                const sameRevision = revision === prior
                if (advance < 0 || (held && sameRevision && advance !== 0) ||
                    (advance === 0 && (next.current_turn !== previous.current_turn ||
                    (sameRevision && (next.turn_started_at !== previous.turn_started_at ||
                    next.turn_deadline !== previous.turn_deadline || next.suspended_at !== previous.suspended_at))))) {
                    throw new Error('Turno desatualizado')
                }
                if (advance === 0 && sameRevision && clock && sample) {
                    // A slow poll should neither shorten a well-synchronised turn by
                    // another full RTT nor restart the timer after a reconnection.
                    sample.timeoutAt = Math.min(clock.timeoutAt, sample.timeoutAt)
                    sample.remainingMs = Math.max(0, Math.min(clock.receivedAt + clock.remainingMs, sample.timeoutAt) - receivedAt)
                }
            }
        }
        previous = next
        clock = sample
        return sample
    }
}
