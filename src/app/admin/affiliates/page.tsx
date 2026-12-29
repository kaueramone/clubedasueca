'use client'

import { useEffect, useState } from 'react'
import { getAllAffiliates, updateAffiliateStatus, payAffiliate } from '@/features/affiliates/actions'
import type { Affiliate, AffiliateStatus } from '@/features/affiliates/types'
import { Users, Check, X, DollarSign, Ban } from 'lucide-react'
import Link from 'next/link'

export default function AdminAffiliatesPage() {
    const [affiliates, setAffiliates] = useState<Affiliate[]>([])
    const [revision, setRevision] = useState(0)
    const [loading, setLoading] = useState(true)
    const [message, setMessage] = useState('')
    const [payingId, setPayingId] = useState<string | null>(null)
    const [payAmount, setPayAmount] = useState('')


    useEffect(() => {
        let current = true
        getAllAffiliates().then(result => {
            if (!current) return
            if (result.affiliates) setAffiliates(result.affiliates)
            setLoading(false)
        })
        return () => { current = false }
    }, [revision])

    async function handleStatusChange(id: string, status: AffiliateStatus) {
        const result = await updateAffiliateStatus(id, status)
        if (result.error) setMessage(`❌ ${result.error}`)
        else { setMessage(`✅ Estado atualizado para ${status}`); setRevision(value => value + 1) }
    }

    async function handlePay(affiliateId: string) {
        const amount = parseFloat(payAmount)
        if (isNaN(amount) || amount <= 0) { setMessage('❌ Valor inválido'); return }
        const result = await payAffiliate(affiliateId, amount)
        if (result.error) setMessage(`❌ ${result.error}`)
        else { setMessage('✅ Pagamento processado!'); setPayingId(null); setPayAmount(''); setRevision(value => value + 1) }
    }

    if (loading) return <div className="flex items-center justify-center py-20 text-muted-foreground">A carregar...</div>

    const statusColors: Record<AffiliateStatus, string> = {
        pending: 'bg-yellow-500/10 text-yellow-500',
        approved: 'bg-success/10 text-success',
        rejected: 'bg-red-500/10 text-red-400',
        suspended: 'bg-muted text-muted-foreground',
    }

    return (
        <div className="min-h-screen bg-background p-4 md:p-8">
            <div className="mx-auto max-w-6xl space-y-6">
                <div>
                    <Link href="/admin" className="text-sm text-accent hover:underline">← Admin</Link>
                    <h1 className="text-2xl font-bold text-foreground mt-1">🤝 Gestão de Afiliados</h1>
                </div>

                {message && (
                    <div className="rounded-xl bg-accent/10 border border-accent/30 p-3 text-sm text-accent">
                        {message} <button onClick={() => setMessage('')} className="ml-2 font-bold">×</button>
                    </div>
                )}

                <div className="rounded-2xl bg-card shadow-sm border border-border overflow-hidden">
                    <div className="border-b bg-background px-6 py-4">
                        <h2 className="font-semibold text-foreground/80 flex items-center gap-2">
                            <Users className="h-5 w-5" /> Afiliados ({affiliates.length})
                        </h2>
                    </div>
                    <div className="divide-y">
                        {affiliates.length === 0 ? (
                            <div className="py-12 text-center text-muted-foreground">Nenhum afiliado registado.</div>
                        ) : (
                            affiliates.map(aff => (
                                <div key={aff.id} className="p-4 hover:bg-muted/30 transition-colors">
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-3">
                                            <div>
                                                <span className="font-semibold text-foreground">
                                                    {aff.profile?.username || 'Utilizador'}
                                                </span>
                                                <span className={`ml-2 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${statusColors[aff.status] || 'bg-muted'}`}>
                                                    {aff.status}
                                                </span>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {aff.status === 'pending' && (
                                                <>
                                                    <button onClick={() => handleStatusChange(aff.id, 'approved')}
                                                        className="p-2 rounded-lg text-green-600 hover:bg-success/10" title="Aprovar">
                                                        <Check className="h-4 w-4" />
                                                    </button>
                                                    <button onClick={() => handleStatusChange(aff.id, 'rejected')}
                                                        className="p-2 rounded-lg text-red-600 hover:bg-destructive/10" title="Rejeitar">
                                                        <X className="h-4 w-4" />
                                                    </button>
                                                </>
                                            )}
                                            {aff.status === 'approved' && (
                                                <>
                                                    <button onClick={() => setPayingId(payingId === aff.id ? null : aff.id)}
                                                        className="p-2 rounded-lg text-green-600 hover:bg-success/10" title="Pagar">
                                                        <DollarSign className="h-4 w-4" />
                                                    </button>
                                                    <button onClick={() => handleStatusChange(aff.id, 'suspended')}
                                                        className="p-2 rounded-lg text-muted-foreground hover:bg-muted" title="Suspender">
                                                        <Ban className="h-4 w-4" />
                                                    </button>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                    <div className="mt-2 text-xs text-muted-foreground flex gap-4">
                                        <span>Modelo: {aff.commission_model === 'revenue_share' ? `Rev Share ${aff.revenue_share_pct}%` : `CPA MT${aff.cpa_amount}`}</span>
                                        <span>Ganhos: MT{aff.total_earned?.toFixed(2)}</span>
                                        <span>Pago: MT{aff.total_paid?.toFixed(2)}</span>
                                        <span>Pendente: MT{((aff.total_earned || 0) - (aff.total_paid || 0)).toFixed(2)}</span>
                                    </div>

                                    {payingId === aff.id && (
                                        <div className="mt-3 flex gap-2">
                                            <input
                                                type="number"
                                                step="0.01"
                                                min="0"
                                                value={payAmount}
                                                onChange={(e) => setPayAmount(e.target.value)}
                                                placeholder="Montante a pagar..."
                                                className="flex-1 rounded-lg border border-border bg-background text-foreground px-3 py-2 text-sm"
                                            />
                                            <button onClick={() => handlePay(aff.id)}
                                                className="rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700">
                                                Confirmar Pagamento
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ))
                        )}
                    </div>
                </div>
            </div>
        </div>
    )
}
