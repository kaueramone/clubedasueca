'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { OnlineCounter } from './online-counter'

export function UserPresence({ userId }: { userId: string }) {
    const [count, setCount] = useState<number | null>(null)
    const [supabase] = useState(createClient)

    // The host heartbeat also prevents a waiting table expiring as abandoned.
    // Keep it independent of visibility, but never start overlapping requests.
    useEffect(() => {
        if (!userId) return
        let disposed = false
        let timer: number
        const update = async () => {
            try {
                const { data, error } = await supabase.rpc('dashboard_heartbeat')
                    .abortSignal(AbortSignal.timeout(10000))
                if (!disposed) setCount(!error && Number.isSafeInteger(data) ? data : null)
            } catch {
                if (!disposed) setCount(null)
            } finally {
                if (!disposed) timer = window.setTimeout(update, 55000 + Math.random() * 5000)
            }
        }
        void update()
        return () => {
            disposed = true
            clearTimeout(timer)
        }
    }, [userId, supabase])

    return <OnlineCounter count={count} />
}
