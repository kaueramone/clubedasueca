'use server'

import { createClient } from '@/lib/supabase/server'
import { hasAdminMfa } from '@/lib/admin-mfa'
import { canSubmit, type Decision } from './contract'

export async function reviewGame(input: Decision) {
    if (!canSubmit(input)) return 'invalid'
    const client = await createClient()
    const { data: { user }, error } = await client.auth.getUser()
    if (error || !user || !(await hasAdminMfa(client))) return 'denied'
    const { data: profile, error: roleError } = await client.from('profiles')
        .select('role, is_banned').eq('id', user.id).single()
    if (roleError || profile?.role !== 'admin' || profile.is_banned) return 'denied'

    // The RPC rechecks the reviewer, the complete table state and the ledger
    // under locks. No account IDs, table amounts or deadlines come from this form.
    const result = await client.rpc('review_game_interruption', {
        p_game: input.game,
        p_operation: input.operation,
        p_expected: input.expected,
        p_expected_turn: input.turn,
        p_reason: input.reason,
        p_request: input.request,
    })
    if (result.error?.code === '42501') return 'denied'
    if (result.error?.code === 'P0001') return 'changed'
    if (result.error || result.data !== input.expected + (input.operation === 'propose_void' ? 2 : 1)) return 'unknown'
    return 'accepted'
}
