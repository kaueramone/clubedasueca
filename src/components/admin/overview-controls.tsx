'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { RefreshCw } from 'lucide-react'

export function RefreshOverview() {
    const router = useRouter()
    const [pending, startTransition] = useTransition()
    return (
        <button type="button" disabled={pending} aria-busy={pending}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold hover:border-accent disabled:opacity-70"
            onClick={() => startTransition(() => router.refresh())}>
            <RefreshCw size={16} aria-hidden className={pending ? 'motion-safe:animate-spin' : ''} />
            {pending ? 'A actualizar…' : 'Actualizar dados'}
        </button>
    )
}
