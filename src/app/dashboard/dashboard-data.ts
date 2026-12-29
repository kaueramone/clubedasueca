import 'server-only'
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { operationalPolicy } from '@/lib/operational-policy'
import { REGISTRATION_TERMS_VERSION } from '@/lib/registration-consent'

// React shares these reads only within the current server render.
export const dashboardSession = cache(async () => {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) redirect('/login')
    return { supabase, user }
})

export const dashboardAccount = cache(async () => {
    const { supabase, user } = await dashboardSession()
    const [profile, wallet] = await Promise.all([
        supabase.from('profiles').select('username, avatar_url, session_id, role, is_banned, birth_date').eq('id', user.id).single(),
        supabase.from('wallets').select('balance').eq('user_id', user.id).single(),
    ])
    const balance = wallet.data?.balance
    return {
        profile: profile.data,
        isAdmin: profile.data?.role === 'admin' && !profile.data?.is_banned,
        balance: typeof balance === 'number' && Number.isFinite(balance) ? balance : null,
    }
})

type Controls = {
    declared_country: string | null
    terms_version: string | null
    excluded_until: string | null
    server_now: string
}

// Presentation only. The participation RPCs remain authoritative for every action.
export function participationStatus(controls: Controls | null, enabled: boolean) {
    if (!controls || !Number.isFinite(Date.parse(controls.server_now))) return 'unavailable'
    if (controls.excluded_until !== null) {
        const until = Date.parse(controls.excluded_until)
        if (!Number.isFinite(until)) return 'unavailable'
        if (until > Date.parse(controls.server_now)) return 'paused'
    }
    if (!enabled) return 'suspended'
    if (controls.declared_country !== 'MZ' || controls.terms_version !== REGISTRATION_TERMS_VERSION) return 'confirm'
    return 'ready'
}

export async function dashboardParticipation() {
    const { supabase } = await dashboardSession()
    const { data, error } = await supabase.rpc('get_participation_controls')
    const { demoCreditsEnabled } = operationalPolicy(process.env.PLATFORM_MODE)
    const status = participationStatus(error ? null : data, demoCreditsEnabled)
    const pauseEnd = status === 'paused'
        ? new Intl.DateTimeFormat('pt-MZ', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Maputo' }).format(new Date(data.excluded_until))
        : null
    return { status, pauseEnd }
}
