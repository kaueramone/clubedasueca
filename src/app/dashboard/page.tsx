import Link from 'next/link'
import { ArrowRight, BookOpen, Bot, CircleHelp, History, ShieldCheck, Users, Wallet } from 'lucide-react'
import { BannerDisplay } from '@/components/dashboard/banner-display'
import { GlobalChat } from '@/components/dashboard/global-chat'
import { SuecaHand } from '@/components/sueca-hand'
import { dashboardAccount, dashboardParticipation, dashboardSession } from './dashboard-data'

export const dynamic = 'force-dynamic'

const shortcuts = [
    { href: '/dashboard/tutorial', icon: BookOpen, label: 'Como jogar' },
    { href: '/dashboard/chat', icon: Users, label: 'Amigos e chat' },
    { href: '/dashboard/history', icon: History, label: 'Histórico' },
    { href: '/dashboard/wallet', icon: Wallet, label: 'Créditos de teste' },
    { href: '/dashboard/responsible', icon: ShieldCheck, label: 'Gerir uma pausa' },
    { href: '/dashboard/support', icon: CircleHelp, label: 'Pedir apoio' },
]

type Table = { id: string; status: string }
type Participation = Awaited<ReturnType<typeof dashboardParticipation>>

function nextStep({ status, pauseEnd }: Participation, hasProfile: boolean, active: Table | null) {
    if (status === 'paused') return {
        title: 'Participação em pausa',
        detail: `Até ${pauseEnd} (hora de Moçambique), não pode participar online nem adicionar créditos. Pode consultar a conta e pedir apoio.`,
        href: '/dashboard/responsible', label: 'Consultar pausa',
    }
    if (status === 'suspended') return {
        title: 'Operações suspensas',
        detail: 'Novas mesas e operações com créditos de teste estão temporariamente indisponíveis.',
        href: '/dashboard/support', label: 'Contactar o apoio',
    }
    if (!hasProfile || status === 'unavailable') return {
        title: 'Participação por verificar',
        detail: 'Não foi possível confirmar os dados da conta ou o estado da participação online. Se o problema persistir, contacte o apoio.',
        href: '/dashboard/support', label: 'Contactar o apoio',
    }
    if (status === 'confirm') return {
        title: 'Antes da primeira mesa',
        detail: 'Confirme que reside e participa em Moçambique e aceite os termos da demonstração. O treino com bots dispensa esta declaração.',
        href: '/dashboard/responsible', label: 'Confirmar elegibilidade',
    }
    if (active) return {
        title: active.status === 'playing' ? 'Partida em curso' : 'Mesa em espera',
        detail: active.status === 'playing' ? 'Pode voltar à sua mesa. O tempo de jogada continua a contar.' : 'Já tem lugar numa mesa. A partida começa quando os quatro lugares estiverem ocupados.',
        href: `/dashboard/play/${active.id}`, label: 'Voltar à mesa',
    }
    return {
        title: 'Sueca em dupla',
        detail: 'Escolha uma mesa ou crie a sua. As entradas usam apenas créditos de teste, sem valor monetário.',
        href: '/dashboard/play', label: 'Ver mesas online',
    }
}

export default async function DashboardPage() {
    const { user, supabase } = await dashboardSession()
    const [{ profile, isAdmin, balance }, participation, active] = await Promise.all([
        dashboardAccount(),
        dashboardParticipation(),
        supabase.from('games')
            .select('id, status, game_players!inner(user_id)')
            .eq('game_players.user_id', user.id)
            .in('status', ['playing', 'waiting'])
            .order('status')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
    ])
    const username = profile?.username?.trim() || 'Jogador'
    const hasProfile = !!profile?.birth_date && !profile.is_banned
    const action = nextStep(participation, hasProfile, active.data)
    const ready = participation.status === 'ready' && hasProfile

    return (
        <div className="mx-auto max-w-7xl space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="min-w-0 text-xl font-bold [overflow-wrap:anywhere]">Olá, {username.split(/\s+/)[0]}!</h1>
                {isAdmin && <Link className="text-sm font-semibold text-primary underline md:hidden" href="/admin">Administração</Link>}
            </div>
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
                <div className="min-w-0 space-y-5">
                    <section className={`relative isolate overflow-hidden rounded-2xl border border-[#316450] bg-linear-to-br from-[#144939] to-[#0c2d24] p-5 text-[#fff9e9] sm:p-7 ${ready ? 'lg:pr-[31%]' : ''}`} aria-labelledby="next-step">
                        {ready && <SuecaHand className="absolute -right-5 -bottom-3 -z-10 hidden w-[32%] lg:block" />}
                        <div className="max-w-xl">
                            <h2 id="next-step" className="font-serif text-3xl font-bold">{action.title}</h2>
                            <p className="mt-3 text-sm leading-6 text-[#d3e2dc]">{action.detail}</p>
                            {ready && active.error && <p role="alert" className="mt-2 text-sm">Não foi possível verificar se já tem uma mesa.</p>}
                            {ready && !active.data && balance === 0 && (
                                <Link href="/dashboard/wallet" className="mt-2 inline-block text-sm font-semibold text-[#eaca73] underline underline-offset-4">Consultar disponibilidade de créditos</Link>
                            )}
                        </div>
                        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                            <Link href={action.href} prefetch={false} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-bold text-accent-foreground hover:bg-[#eaca73]">
                                {action.label} <ArrowRight aria-hidden size={18} />
                            </Link>
                            {participation.status !== 'paused' && (
                                <Link href="/dashboard/training" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white/40 px-4 py-2 text-sm font-semibold hover:bg-white/10">
                                    <Bot aria-hidden size={19} /> Treinar com bots
                                </Link>
                            )}
                        </div>
                    </section>
                    <nav aria-label="Acesso rápido" className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-3">
                        {shortcuts.map(({ href, label, icon: Icon }) => (
                            <Link key={href} href={href} className="flex min-h-18 items-center gap-3 rounded-xl border border-border bg-card px-3 py-3 text-sm font-semibold hover:border-accent focus-visible:outline-2 sm:px-4">
                                <Icon size={20} aria-hidden className="shrink-0 text-primary" /> {label}
                            </Link>
                        ))}
                    </nav>
                    {ready && <BannerDisplay position="dashboard_top" />}
                </div>
                <div className="h-[420px] min-w-0 xl:sticky xl:top-4 xl:h-[500px]">
                    <GlobalChat currentUserId={user.id} currentUsername={username} currentAvatarUrl={profile?.avatar_url || null} />
                </div>
            </div>
        </div>
    )
}
