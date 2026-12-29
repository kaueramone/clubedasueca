import Link from 'next/link'
import { ArrowRight, Clock3, Layers, MessageSquare, Radio, ReceiptText, ScanSearch, ShieldCheck, Users } from 'lucide-react'
import { getAdminStats } from './actions'
import { RefreshOverview } from '@/components/admin/overview-controls'
import { operationalPolicy } from '@/lib/operational-policy'

const actions = [
    { href: '/admin/responsible', title: 'Participação responsável', text: 'Consultar declarações e prazos de pausa.', icon: ShieldCheck },
    { href: '/admin/integrity', title: 'Integridade das mesas', text: 'Rever duplas e confrontos repetidos.', icon: ScanSearch },
    { href: '/admin/users', title: 'Utilizadores', text: 'Localizar uma conta e rever o acesso.', icon: Users },
    { href: '/admin/transactions', title: 'Movimentos de teste', text: 'Rever os movimentos de créditos fictícios.', icon: ReceiptText },
    { href: '/admin/chat', title: 'Chat de apoio', text: 'Consultar conversas e responder aos jogadores.', icon: MessageSquare },
]

function metric(value: number | null | undefined, credits = false) {
    if (value == null || !Number.isFinite(value)) return <span className="text-base">Indisponível</span>
    return value.toLocaleString('pt-MZ', credits ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {})
}

export default async function AdminDashboard() {
    const stats = await getAdminStats().catch(() => null)
    const retrieved = new Date()
    const { demoCreditsEnabled } = operationalPolicy(process.env.PLATFORM_MODE)
    const totals = [
        ['Contas registadas', metric(stats?.users)],
        ['Mesas registadas (todos os estados)', metric(stats?.games)],
        ['Créditos nas carteiras', metric(stats?.balance, true)],
        ['Taxas simuladas acumuladas', metric(stats?.revenue, true)],
    ] as const

    return (
        <div className="mx-auto max-w-6xl space-y-6 [--font-serif:var(--font-playfair)]">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <p className="text-xs font-semibold tracking-widest text-primary uppercase">Administração · Demonstração</p>
                    <h1 className="mt-2 font-serif text-3xl font-bold sm:text-4xl">Visão geral</h1>
                </div>
                <RefreshOverview />
            </div>

            <div className="rounded-xl border-l-4 border-accent bg-card px-4 py-3 text-sm leading-6">
                {demoCreditsEnabled ? 'Todos os valores representam créditos de teste, sem valor monetário.' : 'Novas mesas e operações com créditos de teste suspensas.'} Não há pagamentos reais.
            </div>

            <section aria-labelledby="activity" className="space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 id="activity" className="text-lg font-bold">Actividade das mesas</h2>
                    <p className="text-xs text-muted-foreground">
                        Consulta em <time dateTime={retrieved.toISOString()}>{retrieved.toLocaleString('pt-MZ', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Africa/Maputo' })}</time> · Maputo
                    </p>
                </div>
                {(!stats || Object.values(stats).some(value => value === null)) && (
                    <p role="alert" className="rounded-xl border border-amber-400/40 p-4 text-sm">
                        Não foi possível consultar todos os indicadores. Actualize os dados ou verifique o acesso administrativo.
                    </p>
                )}
                <dl className="grid gap-3 sm:grid-cols-3">
                    {[
                        { title: 'Em jogo', icon: Layers, value: metric(stats?.playing) },
                        { title: 'Em espera', icon: Clock3, value: metric(stats?.waiting) },
                        { title: 'Contas activas · 2 min', icon: Radio, value: metric(stats?.active) },
                    ].map(({ title, value, icon: Icon }) => (
                        <div key={title} className="min-w-0 rounded-2xl border border-border bg-card p-5">
                            <dt className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                                {title} <Icon aria-hidden size={19} className="shrink-0 text-primary" />
                            </dt>
                            <dd className="mt-2 text-3xl font-bold tabular-nums [overflow-wrap:anywhere]">{value}</dd>
                        </div>
                    ))}
                </dl>
                <p className="text-sm text-muted-foreground">A actividade conta uma vez cada conta que deu sinal no painel nos últimos dois minutos, incluindo quem está fora das mesas. Todos os indicadores reflectem a última consulta.</p>
            </section>

            <div className="grid items-start gap-6 xl:grid-cols-2">
                <section aria-labelledby="summary">
                    <h2 id="summary" className="mb-4 text-lg font-bold">Totais da demonstração</h2>
                    <dl className="divide-y divide-border rounded-2xl border border-border bg-card px-5">
                        {totals.map(([title, value]) => (
                            <div key={title} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-5">
                                <dt className="text-sm text-muted-foreground">{title}</dt>
                                <dd className="font-bold tabular-nums [overflow-wrap:anywhere]">{value}</dd>
                            </div>
                        ))}
                    </dl>
                </section>
                <section aria-labelledby="actions">
                    <h2 id="actions" className="mb-4 text-lg font-bold">Gestão e apoio</h2>
                    <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                        {actions.map(({ title, href, text, icon: Icon }) => (
                            <Link key={href} href={href} prefetch={href === '/admin/integrity' ? false : null} className="flex items-center gap-3 px-5 py-4 hover:bg-primary/5 focus-visible:outline-2 focus-visible:-outline-offset-2">
                                <Icon size={20} aria-hidden className="shrink-0 text-primary" />
                                <div>
                                    <span className="block font-semibold">{title}</span>
                                    <span className="text-sm text-muted-foreground">{text}</span>
                                </div>
                                <ArrowRight size={17} aria-hidden className="ml-auto shrink-0" />
                            </Link>
                        ))}
                    </div>
                </section>
            </div>
        </div>
    )
}

