'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { assertBetaMode } from '@/lib/platform-mode'
import { createClient } from '@/lib/supabase/server'

type Decision = { id: string; choice: 'accept' | 'decline' }
export type RandomTableState =
    | { state: 'idle' | 'empty' | 'limited' | 'expired' | 'declined' | 'unavailable' }
    | { state: 'offered'; id: string; host: string; occupied: number; stake: number; expiresAt: string; remainingMs: number }
    | { state: 'alreadyAccepted'; gameId: string }
    | { state: 'error'; message: string; retry?: Decision }

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function failure(retry?: Decision): RandomTableState {
    return {
        state: 'error', retry,
        message: retry
            ? 'Não foi possível confirmar a decisão. Pode repetir a mesma decisão sem duplicar a entrada.'
            : 'Não foi possível obter uma proposta. Tente novamente ou contacte o apoio.',
    }
}

export async function randomTableAction(_previous: RandomTableState, form: FormData): Promise<RandomTableState> {
    const invalid: RandomTableState = { state: 'error', message: 'Pedido inválido. Peça uma nova proposta.' }
    if (!(form instanceof FormData) || form.getAll('choice').length !== 1) return invalid
    const choice = form.get('choice')
    let decision: Decision | undefined
    if (choice === 'accept' || choice === 'decline') {
        const id = form.get('offer')
        if (form.getAll('offer').length !== 1 || typeof id !== 'string' || !uuid.test(id)) return invalid
        decision = { id, choice }
    } else if (choice !== 'request' || form.has('offer')) {
        return invalid
    }

    try { assertBetaMode() } catch {
        return { state: 'error', message: 'As propostas de mesa estão temporariamente suspensas.' }
    }

    let acceptedGameId: string
    try {
        const supabase = await createClient()
        const { data: { user }, error: authError } = await supabase.auth.getUser()
        if (authError || !user) return { state: 'error', message: 'Inicie sessão para utilizar as mesas.' }

        // The RPC owns the proposal, deadline and idempotent debit. Never accept a game ID or stake from the form.
        const { data, error } = decision
            ? await supabase.rpc('random_table', { p_offer: decision.id, p_accept: decision.choice === 'accept' })
            : await supabase.rpc('random_table')
        if (error?.code === '42501') return {
            state: 'error', message: 'Pedido recusado. Verifique a sua elegibilidade e eventuais pausas em Participação responsável.',
        }
        if (error || !data) return failure(decision)

        switch (data.state) {
            case 'offered': {
                if (decision || typeof data.id !== 'string' || !uuid.test(data.id) ||
                    !Number.isFinite(data.stake) || data.stake <= 0 ||
                    !Number.isInteger(data.occupied) || data.occupied < 0 || data.occupied > 4 ||
                    typeof data.expires_at !== 'string' || typeof data.server_now !== 'string') return failure(decision)
                const remainingMs = Date.parse(data.expires_at) - Date.parse(data.server_now)
                if (!Number.isFinite(remainingMs)) return failure()
                if (remainingMs <= 0) return { state: 'expired' }
                return {
                    state: 'offered', id: data.id, stake: data.stake, occupied: data.occupied,
                    host: typeof data.host === 'string' && data.host.trim() ? data.host.trim() : 'Anfitrião sem nome',
                    expiresAt: data.expires_at, remainingMs: Math.min(60_000, remainingMs),
                }
            }
            case 'limited': case 'empty': case 'declined': case 'expired': case 'unavailable':
                return { state: data.state }
            case 'accepted':
                if (!decision || typeof data.game_id !== 'string' || !uuid.test(data.game_id)) return failure(decision)
                if (decision.choice === 'decline') return { state: 'alreadyAccepted', gameId: data.game_id }
                acceptedGameId = data.game_id
                break
            default:
                return failure(decision)
        }
    } catch {
        return failure(decision)
    }
    // redirect throws a Next.js navigation signal and must be outside the catch.
    revalidatePath('/dashboard/play')
    redirect(`/dashboard/play/${acceptedGameId}`)
}
