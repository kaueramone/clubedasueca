'use server'

import { createClient } from '@/lib/supabase/server'
import { hasAdminMfa } from '@/lib/admin-mfa'
import { type Operation, type Report, parseReport, validDay } from './contract'

export async function inspectPeriod(end: string, days: number, operation: Operation, previous: Report | null) {
    if (!validDay(end) || ![1, 7, 30].includes(days) ||
        !['preview', 'review', 'escalate', 'export'].includes(operation)) return null
    const prior = operation === 'preview' ? null : parseReport(previous, end, days)
    if (operation !== 'preview' && !prior) return null
    try {
        const client = await createClient()
        const { data: { user }, error } = await client.auth.getUser()
        if (error || !user || !(await hasAdminMfa(client))) return null
        const profile = await client.from('profiles').select('role, is_banned').eq('id', user.id).single()
        if (profile.error || profile.data?.role !== 'admin' || profile.data.is_banned) return null

        const result = await client.rpc('fair_play_report', {
            p_end: end, p_days: days, p_operation: operation, p_expected: prior,
        })
        return result.error ? null : parseReport(result.data, end, days)
    } catch {
        return null
    }
}

