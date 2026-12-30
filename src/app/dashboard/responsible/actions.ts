'use server'

import { createClient } from '@/lib/supabase/server'
import { registrationReferralCode } from '@/lib/registration-consent'
import { revalidatePath } from 'next/cache'

async function firstDeclaration(supabase: Awaited<ReturnType<typeof createClient>>) {
    try {
        const { data, error } = await supabase.rpc('get_participation_controls')
        return !error && data?.declared_country === null && data.terms_version === null
            && (data.excluded_until === null || Date.parse(data.excluded_until) <= Date.parse(data.server_now))
    } catch {
        // A failed referral precheck must never prevent the declaration.
        return false
    }
}

export async function updateParticipation(_previous: { error?: string; success?: string }, formData: FormData): Promise<{ error?: string; success?: string }> {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'Inicie sessão para gerir a participação.' }
    const action = formData.get('action')
    if (action !== 'confirm' && action !== 'pause') return { error: 'Pedido inválido.' }
    const days = Number(formData.get('days'))
    if (action === 'pause' && ![1, 7, 30, 90, 365].includes(days)) return { error: 'Escolha um prazo de pausa válido.' }
    if (action === 'confirm' && (formData.get('territory') !== 'on' || formData.get('terms') !== 'on')) return { error: 'Confirme a elegibilidade territorial e as condições.' }
    const refCode = action === 'confirm' && registrationReferralCode(user.user_metadata?.registration_ref_code)
    const attribute = refCode && await firstDeclaration(supabase)
    const { error } = action === 'confirm'
        ? await supabase.rpc('confirm_demo_eligibility', { p_country: 'MZ', p_accept_terms: true })
        : await supabase.rpc('self_exclude_demo', { p_days: days })
    if (error) return { error: 'Não foi possível guardar. Contacte o apoio; a participação pode estar indisponível.' }
    if (refCode && attribute) {
        // The authenticated RPC rechecks participation, the affiliate and uniqueness under the player lock.
        try {
            const result = await supabase.rpc('register_affiliate_referral', {
                p_referred_user_id: user.id,
                p_ref_code: refCode,
            })
            if (result.error) console.warn('[AFFILIATE_REFERRAL]', 'unavailable')
        } catch {
            console.warn('[AFFILIATE_REFERRAL]', 'unavailable')
        }
    }
    revalidatePath('/dashboard/responsible')
    return { success: action === 'confirm' ? 'Declaração registada. Uma pausa activa continua em vigor.' : 'Pausa registada. Não pode ser encurtada durante o prazo escolhido.' }
}
