// One reader per mounted account or conversation. Register the channel before
// starting the fallback. A late join or resume supersedes an older snapshot.
export function dashboardRecovery(
    read: (current: () => boolean) => Promise<void>,
    onError: () => void,
) {
    let closed = false
    let running = false
    let queued = false
    let joined = false
    let fallback: number | undefined
    let confirm: number | undefined
    let burst: number | undefined
    const active = () => !closed && !document.hidden && navigator.onLine

    async function refresh() {
        window.clearTimeout(burst)
        if (!active()) return
        window.clearTimeout(fallback)
        if (running) {
            queued = true
            return
        }
        running = true
        const current = () => !closed && !queued
        do {
            queued = false
            try {
                await read(current)
            } catch {
                if (current()) onError()
            }
        } while (queued && active())
        running = false
    }

    function resume() {
        window.clearTimeout(burst)
        if (active()) burst = window.setTimeout(refresh, 150)
    }

    function status(state: string) {
        if (closed) return
        const wasJoined = joined
        joined = state === 'SUBSCRIBED'
        window.clearTimeout(confirm)
        if (!joined) {
            if (wasJoined) waitForJoin()
            return
        }
        window.clearTimeout(fallback)
        void refresh()
        // A successful join may precede the first database notifications.
        // Spread one follow-up per join, with no recurring background poll.
        if (active()) confirm = window.setTimeout(refresh, 1800 + Math.floor(Math.random() * 600))
    }

    function waitForJoin() {
        if (closed || joined) return
        window.clearTimeout(fallback)
        fallback = window.setTimeout(refresh, 900)
    }

    function restored(event: PageTransitionEvent) {
        if (event.persisted) resume()
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('focus', resume)
    window.addEventListener('online', resume)
    window.addEventListener('pageshow', restored)
    function close() {
        closed = true
        window.clearTimeout(fallback)
        window.clearTimeout(confirm)
        window.clearTimeout(burst)
        document.removeEventListener('visibilitychange', resume)
        window.removeEventListener('focus', resume)
        window.removeEventListener('online', resume)
        window.removeEventListener('pageshow', restored)
    }
    return { refresh, status, waitForJoin, close }
}
