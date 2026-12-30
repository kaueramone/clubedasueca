import { BetaNotice } from '@/components/beta-notice'
import { DashboardNavigation } from '@/components/dashboard/sidebar'
import { signout } from '../auth/actions'
import { LogOut, ShieldCheck } from 'lucide-react'
import Link from 'next/link'
import Image from 'next/image'
import { UserPresence } from '@/components/dashboard/user-presence'
import { BalanceProvider, HeaderBalance } from '@/components/dashboard/header-balance'
import { InviteNotification } from '@/components/dashboard/invite-notification'
import { SessionGuard } from '@/components/dashboard/session-guard'
import { SessionReminder } from '@/components/dashboard/session-reminder'
import { dashboardAccount, dashboardSession } from './dashboard-data'

export const dynamic = 'force-dynamic'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
    const { user, supabase } = await dashboardSession()
    const [{ profile, isAdmin, balance }, friends, messages] = await Promise.all([
        dashboardAccount(),
        supabase.from('friendships')
            .select('id', { count: 'exact', head: true })
            .neq('sender_id', user.id)
            .or(`user1_id.eq.${user.id},user2_id.eq.${user.id}`)
            .eq('status', 'pending'),
        supabase.from('chat_messages')
            .select('id', { count: 'exact', head: true })
            .eq('receiver_id', user.id)
            .eq('is_read', false),
    ])
    const avatarUrl = profile?.avatar_url || user.user_metadata?.avatar_url
    const initial = profile?.username?.charAt(0)?.toUpperCase() || 'J'
    return (
        <div className="flex h-[100dvh] bg-background [--font-serif:var(--font-playfair)]">
            <DashboardNavigation key={user.id} userId={user.id} isAdmin={isAdmin} friendPending={friends.count ?? 0} initialChatUnread={messages.count ?? 0} />
            <BalanceProvider key={user.id} initialBalance={balance} userId={user.id}>
                <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                    <header className="relative z-20 flex h-16 shrink-0 items-center justify-between gap-2 border-b border-[#123F33] bg-[#0B1F1A] px-3 sm:px-6">
                        <Link href="/dashboard" className="relative h-8 w-32 min-w-0 md:hidden">
                            <Image src="/images/clubedasueca-fundoescuro-ext.png" alt="Clube da Sueca" fill sizes="128px" className="object-contain" />
                        </Link>
                        <div className="hidden min-[490px]:block">
                            <UserPresence key={user.id} userId={user.id} />
                        </div>
                        <div className="flex shrink-0 items-center gap-2 sm:gap-4">
                            <HeaderBalance />
                            <Link href="/dashboard/limits" aria-label="Segurança e limites" title="Segurança e limites" className="flex min-h-9 min-w-8 items-center justify-center gap-1 text-sm text-white hover:underline">
                                <ShieldCheck className="size-5" aria-hidden="true" />
                                <span className="hidden xl:inline">Segurança e limites</span>
                            </Link>
                            <div className="hidden h-6 w-px bg-border sm:block" />
                            <Link href="/dashboard/profile" aria-label="Minha conta" className="flex items-center gap-2 hover:underline">
                                <span className="hidden text-sm font-medium text-white/90 lg:block">Minha conta</span>
                                <span className="flex size-9 items-center justify-center overflow-hidden rounded-full border border-white/20 bg-white/10 text-xs font-bold text-white">
                                    {avatarUrl ? <Image unoptimized src={avatarUrl} alt="" width={36} height={36} className="size-full object-cover" /> : initial}
                                </span>
                            </Link>
                            <form action={signout}>
                                <button className="flex size-10 items-center justify-center rounded-full text-white/80 hover:bg-white/10" aria-label="Terminar sessão" title="Terminar sessão">
                                    <LogOut aria-hidden className="size-5" />
                                </button>
                            </form>
                        </div>
                    </header>
                    <BetaNotice />
                    <div className="shrink-0 bg-card px-4 py-2 text-center text-sm">
                        <Link href="/dashboard/responsible" className="underline underline-offset-2">Confirmar elegibilidade ou activar uma pausa</Link>
                    </div>
                    <main className="flex-1 overflow-y-auto p-4 pb-24 md:p-6 lg:p-8">
                        {children}
                    </main>
                </div>
            </BalanceProvider>
            <InviteNotification userId={user.id} />
            <SessionGuard userId={user.id} sessionId={profile?.session_id || ''} />
            <SessionReminder userId={user.id} />
        </div>
    )
}
