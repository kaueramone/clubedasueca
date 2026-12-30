import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'

type GameChange = RealtimePostgresChangesPayload<Record<string, unknown>>

// Opening the game and dealing the hands can share a commit timestamp.
// The last play and settlement can share the previous turn's start time.
// Compare the entire notification, and only for a complete live turn.
function liveUpdate(change: GameChange) {
    if (change.eventType !== 'UPDATE' || change.schema !== 'public' || change.table !== 'games' ||
        change.errors?.length || !change.old || !change.new) return false
    const row = change.new
    const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value))
    const integer = (value: unknown, min: number, max: number) =>
        typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    return row.status === 'playing' && row.winner_team === null &&
        typeof row.host_id === 'string' && !!row.host_id && Number.isFinite(row.stake) &&
        typeof row.ledger_mode === 'string' && timestamp(row.created_at) && timestamp(row.updated_at) &&
        timestamp(change.commit_timestamp) && timestamp(row.turn_started_at) &&
        integer(row.current_turn, 0, 3) && integer(row.current_trick, 1, 10) && row.current_round === 1 &&
        integer(row.score_a, 0, 120) && integer(row.score_b, 0, 120) &&
        typeof row.trump_suit === 'string' && !!row.trump_suit && typeof row.trump_card === 'string' && !!row.trump_card
}

/** One marker per mounted table and subscription. Never apply the row as game state. */
export function gameChanges(gameId: string) {
    let last: string | undefined
    function reset() { last = undefined }
    function classify(change: GameChange) {
        const id = change.eventType === 'DELETE' ? change.old?.id : change.new?.id
        if (typeof id === 'string' && id && id !== gameId) return 'unrelated'
        if (change.eventType === 'DELETE' && id === gameId && !change.errors?.length &&
            change.schema === 'public' && change.table === 'games') {
            reset()
            return 'cancel'
        }
        // Keep microseconds and all fields, including other updates in the same commit.
        // If any marker is absent, re-read and invalidate the preceding comparison.
        const key = id === gameId && liveUpdate(change) ? JSON.stringify(change) : undefined
        if (key !== undefined && key === last) return 'repeat'
        last = key
        return 'refresh'
    }
    return { classify, reset }
}

// A joined channel can precede the first replicated update. Verify twice
// while the last seat is being filled, then return to the normal cadence.
export function openingPoll() {
    let remaining = 0
    let lastSeatOpen = false
    function observe(status: string, seats: number) {
        const ready = status === 'waiting' && seats === 3
        if (ready !== lastSeatOpen) remaining = ready ? 2 : 0
        lastSeatOpen = ready
    }
    return {
        observe,
        reset: () => { remaining = 0; lastSeatOpen = false },
        delay: () => {
            if (!remaining) return 5000
            remaining--
            return remaining ? 1000 : 2000
        },
    }
}

// A subscription is a hint, never a partial state update. Group a burst of
// notifications and keep at most one read in flight per resource per client.
export function tableRefresh(
    read: (signal: AbortSignal, current: () => boolean) => Promise<void>,
    retryMs: number | (() => number),
    onFailure: () => void,
) {
    let closed = false
    let paused = false
    let queued = false
    let running: Promise<void> | undefined
    let controller: AbortController | undefined
    let poll: number | undefined
    let burst: number | undefined
    const active = () => !closed && !paused && !document.hidden

    async function drain() {
        let failed = false
        do {
            queued = false
            failed = false
            const request = new AbortController()
            controller = request
            const timeout = window.setTimeout(() => request.abort(), 10000)
            const current = () => active() && !request.signal.aborted && !queued && burst === undefined
            // Some transports complete long after abort. Release the queue
            // immediately and require current() before publishing any result.
            const aborted = new Promise<never>((_, reject) => {
                request.signal.onabort = () => reject(new Error('Leitura interrompida'))
            })
            try {
                await Promise.race([read(request.signal, current), aborted])
            } catch {
                if (active() && !queued && burst === undefined) {
                    failed = true
                    onFailure()
                }
            } finally {
                clearTimeout(timeout)
                request.signal.onabort = null
                controller = undefined
            }
        } while (queued && active())
        running = undefined
        if (active() && (retryMs || failed)) {
            const delay = typeof retryMs === 'function' ? retryMs() : retryMs
            poll = window.setTimeout(refresh, delay || 5000)
        }
    }

    function refresh(): Promise<void> {
        if (!active()) return Promise.resolve()
        clearTimeout(poll)
        clearTimeout(burst)
        burst = undefined
        if (running) queued = true
        else running = drain()
        return running
    }

    function notify() {
        if (!active() || burst !== undefined) return
        burst = window.setTimeout(refresh, 60)
    }

    function pause() {
        paused = true
        queued = false
        clearTimeout(poll)
        clearTimeout(burst)
        burst = undefined
        controller?.abort()
    }

    function resume() {
        paused = false
        return refresh()
    }

    function close() {
        closed = true
        pause()
    }

    return { refresh, notify, pause, resume, close }
}

// An offline/hidden page cannot act on the old hand when it wakes. This also
// covers mobile navigation restored from the browser's back-forward cache.
export function watchConnection(resources: ReturnType<typeof tableRefresh>[], invalidate: () => void) {
    const suspend = () => {
        for (const resource of resources) resource.pause()
        invalidate()
    }
    const resume = () => {
        if (document.hidden || !navigator.onLine) return suspend()
        for (const resource of resources) void resource.resume()
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) resume() }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    window.addEventListener('offline', suspend)
    window.addEventListener('pagehide', suspend)
    window.addEventListener('pageshow', restore)
    resume()
    return () => {
        document.removeEventListener('visibilitychange', resume)
        window.removeEventListener('online', resume)
        window.removeEventListener('offline', suspend)
        window.removeEventListener('pagehide', suspend)
        window.removeEventListener('pageshow', restore)
        for (const resource of resources) resource.close()
    }
}
