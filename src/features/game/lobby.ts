import type { SupabaseClient } from '@supabase/supabase-js'

export const LOBBY_PAGE_SIZE = 36

type PublicProfile = { username: string | null, avatar_url: string | null }
export type LobbyGame = {
    id: string
    host_id: string
    stake: number
    profiles: PublicProfile
    game_players: { position: number, profiles: PublicProfile }[]
}

// The server and subsequent browser refreshes use the exact same projection.
// The extra row indicates whether a next page exists without counting all games.
export async function fetchLobby(client: SupabaseClient, search = '', page = 0, signal?: AbortSignal) {
    const query = client.rpc('list_waiting_games', {
        p_search: search, p_offset: page * LOBBY_PAGE_SIZE,
    })
    if (signal) query.abortSignal(signal)
    const { data, error } = await query.overrideTypes<LobbyGame[], { merge: false }>()
    if (error || !Array.isArray(data)) return null
    return { games: data.slice(0, LOBBY_PAGE_SIZE), more: data.length > LOBBY_PAGE_SIZE }
}
