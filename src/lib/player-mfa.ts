import type { SupabaseClient } from '@supabase/supabase-js'

type Auth = SupabaseClient['auth']
const factorName = 'Clube da Sueca'

async function player(auth: Auth, userId: string) {
    const { data, error } = await auth.getUser()
    if (error || !data.user || data.user.id !== userId || data.user.is_anonymous) throw Error('Invalid player session')
    return data.user
}

// This determines what to display. The database and document API check the signed session separately.
export async function playerAssurance(auth: Auth, userId: string) {
    const user = await player(auth, userId)
    const assurance = await auth.mfa.getAuthenticatorAssuranceLevel()
    if (assurance.error) throw Error('MFA unavailable')
    const factors = user.factors?.filter(f => f.factor_type === 'totp' && f.status === 'verified') ?? []
    return { factors, verified: factors.length > 0 && assurance.data.currentLevel === 'aal2' }
}

export async function enrolPlayer(auth: Auth, userId: string) {
    const factors = (await player(auth, userId)).factors ?? []
    if (factors.some(f => f.status === 'verified')) throw Error('Factor already enrolled')
    // Discard only an unfinished setup from this screen. Never replace a verified factor.
    for (const factor of factors) {
        if (factor.factor_type === 'totp' && factor.status === 'unverified' && factor.friendly_name === factorName) {
            const removed = await auth.mfa.unenroll({ factorId: factor.id })
            if (removed.error) throw Error('MFA unavailable')
        }
    }
    const result = await auth.mfa.enroll({ factorType: 'totp', friendlyName: factorName, issuer: factorName })
    if (result.error) throw Error('MFA unavailable')
    const { qr_code: svg, secret } = result.data.totp
    if (!svg || !secret || !result.data.id) throw Error('Incomplete setup')
    const qr = svg.startsWith('data:image/svg+xml') ? svg : 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    return { factorId: result.data.id, qr, secret }
}

export async function confirmPlayer(auth: Auth, userId: string, factorId: string, code: string) {
    if (!factorId || !/^\d{6}$/.test(code)) return false
    const account = await player(auth, userId)
    if (!account.factors?.some(f => f.id === factorId && f.factor_type === 'totp')) throw Error('Unknown factor')
    const result = await auth.mfa.challengeAndVerify({ factorId, code })
    if (result.error) return false
    const { verified, factors } = await playerAssurance(auth, userId)
    if (!verified || !factors.some(f => f.id === factorId)) throw Error('Unconfirmed session')
    return true
}
