'use client'

import Link from 'next/link'
import { History, Plus } from 'lucide-react'
import { formatCredits, useBalance } from './header-balance'

export function WalletOverview({ allowCredits }: { allowCredits: boolean }) {
    const balance = useBalance()
    return (
        <div className="rounded-2xl border border-border bg-card p-5 sm:p-7">
            <p className="font-medium text-muted-foreground">Créditos de teste</p>
            <p className="mt-2 text-4xl font-bold tracking-tight text-primary tabular-nums">
                {balance === null ? 'Indisponível' : formatCredits(balance)}
            </p>
            <p className="mt-3 text-sm text-muted-foreground">Os créditos são gratuitos, sem valor monetário e sem possibilidade de levantamento.</p>
            <div className="mt-6 flex flex-wrap gap-3">
                {allowCredits && balance !== null && (
                    <Link href="/dashboard/wallet/deposit" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-bold text-accent-foreground hover:bg-[#eaca73]">
                        <Plus size={18} aria-hidden /> Adicionar créditos
                    </Link>
                )}
                <Link href="/dashboard/history" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-semibold hover:border-accent">
                    <History size={18} aria-hidden /> Ver movimentos
                </Link>
            </div>
            {balance === null && <p role="alert" className="mt-5 text-sm">Não foi possível consultar a carteira. <Link className="underline" href="/dashboard/support">Contactar o apoio</Link></p>}
            <Link href="/dashboard/wallet/withdraw" className="mt-5 inline-block text-sm text-muted-foreground underline">Sobre levantamentos</Link>
        </div>
    )
}
