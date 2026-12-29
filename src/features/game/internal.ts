import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'

type Cursor = { p_before: string; p_after_time: string; p_after_id: string }

// Each RPC commits at most 20 turns. The fixed database cutoff excludes
// subsequent turns from this run even if a large backlog takes over 30 s.
export async function processExpiredTurns() {
    const client = createServiceClient()
    let processed = 0
    let failed = 0
    let cursor: Cursor | undefined
    for (let batch = 0; batch < 50; batch++) {
        const { data, error } = await client.rpc('process_expired_turns', cursor ?? {})
        if (error || !Number.isInteger(data?.processed) || !Number.isInteger(data?.failed)) {
            throw new Error('Falha ao processar turnos expirados')
        }
        processed += data.processed
        failed += data.failed
        if (!data.more) return { processed, failed, capped: false }
        cursor = { p_before: data.before, p_after_time: data.after_time, p_after_id: data.after_id }
    }
    return { processed, failed, capped: true }
}
