'use client'

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { dashboardRecovery } from './dashboard-recovery'

const BalanceContext = createContext<number | null>(null)

export function BalanceProvider({ initialBalance, userId, children }: {
    initialBalance: number | null
    userId: string
    children: ReactNode
}) {
    const [balance, setBalance] = useState(initialBalance)
    const refresh = useRef<(() => Promise<void>) | null>(null)

    // A server render may have started before a more recent wallet change.
    // Reconcile it without tearing down the live subscription.
    useEffect(() => { void refresh.current?.() }, [initialBalance])

    useEffect(() => {
        const supabase = createClient()
        let pending: AbortController | null = null
        const recovery = dashboardRecovery(async current => {
            const request = new AbortController()
            pending = request
            const timeout = window.setTimeout(() => request.abort(), 10_000)
            try {
                const { data, error } = await supabase.from('wallets').select('balance')
                    .eq('user_id', userId).abortSignal(request.signal).maybeSingle()
                if (current()) setBalance(!error && Number.isFinite(data?.balance) ? data?.balance : null)
            } finally {
                window.clearTimeout(timeout)
                pending = null
            }
        }, () => setBalance(null))
        const channel = supabase.channel(`header-wallet-${userId}`)
            .on('postgres_changes', {
                event: 'UPDATE', schema: 'public', table: 'wallets', filter: `user_id=eq.${userId}`,
            }, ({ new: wallet }) => {
                // Delayed or repeated WebSocket events may carry an older balance.
                // Read the authorised row, without ever applying the payload directly.
                if (wallet.user_id === userId) void recovery.refresh()
            }).subscribe(recovery.status)
        refresh.current = recovery.refresh
        recovery.waitForJoin()
        return () => {
            refresh.current = null
            recovery.close()
            pending?.abort()
            void supabase.removeChannel(channel)
        }
    }, [userId])

    return <BalanceContext.Provider value={balance}>{children}</BalanceContext.Provider>
}

export function useBalance() {
    return useContext(BalanceContext)
}

export function formatCredits(balance: number) {
    return balance.toLocaleString('pt-MZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function HeaderBalance() {
    const balance = useBalance()
    return (
        <Link href="/dashboard/wallet" className="shrink-0 text-right hover:underline">
            <span className="block text-xs text-[#b8cec5]">Créditos de teste</span>
            <span className="block text-sm font-bold text-[#eaca73] tabular-nums">{balance === null ? 'Indisponível' : formatCredits(balance)}</span>
        </Link>
    )
}
