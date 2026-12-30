export type CommunityAuthor = {
    username: string
    avatar_url: string | null
}

export type CommunityMessage = CommunityAuthor & {
    id: string
    content: string
    created_at: string
    user_id: string
    game_count: number
}

// PostgreSQL retains microseconds. Date.parse drops them, so use the remaining
// digits before breaking a genuine timestamp tie by immutable message ID.
type MessageOrder = Pick<CommunityMessage, 'created_at' | 'id'>
const micros = (value: string) => (value.match(/\.(\d{4,6})/)?.[1] ?? '').padEnd(6, '0').slice(3)

export function compareMessages(a: MessageOrder, b: MessageOrder) {
    return Date.parse(a.created_at) - Date.parse(b.created_at)
        || micros(a.created_at).localeCompare(micros(b.created_at))
        || a.id.localeCompare(b.id)
}

// History, the server acknowledgement and the realtime event may arrive out of order.
export function mergeFeed(current: CommunityMessage[], received: CommunityMessage[]) {
    const byId = new Map(current.map(message => [message.id, message]))
    for (const message of received) byId.set(message.id, message)
    return [...byId.values()].sort(compareMessages).slice(-10)
}

// Only coalesce concurrent reads. Once rendered, the ten visible messages are the cache.
export function publicAuthorLookup(fetchAuthor: (id: string) => Promise<CommunityAuthor>) {
    const pending = new Map<string, Promise<CommunityAuthor>>()
    return (id: string) => {
        const existing = pending.get(id)
        if (existing) return existing
        const request = fetchAuthor(id).finally(() => pending.delete(id))
        pending.set(id, request)
        return request
    }
}
