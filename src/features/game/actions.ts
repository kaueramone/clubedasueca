'use server'

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { assertBetaMode } from '@/lib/platform-mode'

export async function cancelGame(gameId: string) {
    if (!gameId || gameId === 'undefined') {
        return { error: 'ID da mesa inválido.' }
    }
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: "Não autenticado" }

    const { error } = await supabase.rpc('process_cancel_game', {
        p_game_id: gameId,
        p_user_id: user.id
    })

    if (error) {
        console.error('[CANCEL_GAME]', error)
        return { error: error.message || 'Erro ao cancelar mesa.' }
    }

    revalidatePath('/dashboard/play')
    redirect('/dashboard/play')
}

export async function leaveGame(gameId: string) {
    if (!gameId || gameId === 'undefined') {
        return { error: 'ID da mesa inválido.' }
    }
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: "Não autenticado" }

    const { error } = await supabase.rpc('process_leave_game', {
        p_game_id: gameId,
        p_user_id: user.id
    })

    if (error) {
        console.error('[LEAVE_GAME]', error)
        return { error: error.message || 'Erro ao abandonar mesa.' }
    }

    revalidatePath('/dashboard/play')
    redirect('/dashboard/play')
}

export async function playCard(gameId: string, card: string, expectedTurn: string) {
    // Supabase supplies UTC or offset ISO timestamps with up to six fractional
    // digits. Converting to JS Date would silently drop PostgreSQL microseconds.
    if (typeof expectedTurn !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(expectedTurn)) {
        return { error: 'Actualiza a mesa antes de confirmar a jogada.' }
    }
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'Não autenticado' }
    const { data, error } = await supabase.rpc('process_play_card', {
        p_game_id: gameId, p_card: card, p_acting_user_id: user.id, p_expected_turn: expectedTurn,
    })
    if (error || data?.error) return { error: error?.message || data.error }
    // The dynamic table already refreshes its authorized snapshot after each
    // play. Invalidating the path also rerendered the full dashboard per card.
    return { success: true }
}

export async function playTimeoutCard(gameId: string) {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'Não autenticado' }
    const { data, error } = await supabase.rpc('process_turn_timeout', { p_game_id: gameId })
    if (error || data?.error) return { error: error?.message || data.error }
    return { success: true }
}

// TABLE INVITES
// ============================================

export async function getFriendsForInvite() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return []

    const { data: friendships } = await supabase
        .from('friendships')
        .select('user1_id, user2_id')
        .or(`user1_id.eq.${user.id},user2_id.eq.${user.id}`)
        .eq('status', 'accepted')
        .overrideTypes<{ user1_id: string; user2_id: string }[], { merge: false }>()

    if (!friendships || friendships.length === 0) return []

    const friendIds = friendships.map(f =>
        f.user1_id === user.id ? f.user2_id : f.user1_id
    )

    const { data: profiles } = await supabase
        .from('public_profiles')
        .select('id, username, avatar_url')
        .in('id', friendIds)
        .overrideTypes<{ id: string; username: string | null; avatar_url: string | null }[], { merge: false }>()

    if (!profiles) return []

    return profiles.map(p => ({
        id: p.id,
        username: p.username || 'Jogador',
        avatar_url: p.avatar_url || null,
    }))
}

export async function sendTableInvite(gameId: string, toUserId: string, team?: 'A' | 'B') {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'Não autenticado' }
    try { assertBetaMode() } catch { return { error: 'Novas participações temporariamente indisponíveis.' } }

    const { data, error } = await supabase.rpc('send_table_invite', {
        p_game_id: gameId, p_to_user_id: toUserId, p_team: team ?? null,
    })
    if (error || !data?.id) return { error: 'Não foi possível convidar. Confirma a amizade e a disponibilidade da mesa.' }
    return { success: true }
}

export async function respondTableInvite(inviteId: string, accept: boolean) {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'Não autenticado' }
    if (typeof accept !== 'boolean') return { error: 'Resposta inválida.' }
    if (accept) {
        try { assertBetaMode() } catch { return { error: 'Novas participações temporariamente indisponíveis.' } }
    }

    // Only the database decides the deadline, eligibility, team and entry.
    // The existing join transaction also deals the cards for the fourth seat.
    const { data, error } = await supabase.rpc('respond_table_invite', {
        p_invite_id: inviteId, p_accept: accept,
    })
    if (error?.code === '42501') return { error: 'Confirma o convite e a tua elegibilidade para participar.' }
    if (error) return { error: 'Resposta não confirmada. Verifica a ligação e a disponibilidade da mesa.' }
    if (data?.state === 'insufficient') {
        return { error: 'Saldo insuficiente', required: Number(data.required), balance: Number(data.balance) }
    }
    if (data?.state === 'expired') return { error: 'O prazo terminou ou a mesa fechou.' }
    if (accept && data?.state === 'accepted' && data.game_id) return { success: true, gameId: String(data.game_id) }
    if (!accept && data?.state === 'declined') return { success: true }
    return { error: 'Este convite já não está disponível.' }
}
