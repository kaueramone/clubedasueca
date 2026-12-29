'use client'

import { useEffect, useState, useRef, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { respondTableInvite } from '@/features/game/actions'
import { settlementAmounts } from '@/features/game/settlement'
import { anchorServerClock, serverSecondsLeft, type ServerClock } from '@/features/game/server-clock'
import { tableRefresh, watchConnection } from '@/features/game/table-refresh'
import { useRouter } from 'next/navigation'
import Image from 'next/image'
import { Users, X, Check, AlertCircle } from 'lucide-react'

const INVITE_MS = 5 * 60 * 1000

interface InboxRow {
    id: string
    from_username: string | null
    from_avatar: string | null
    expires_at: string
    team: 'A' | 'B' | null
    stake: number
}

type Invite = InboxRow & { clock: ServerClock; seconds: number }

export function InviteNotification({ userId }: { userId: string }) {
    return <InviteInbox key={userId} userId={userId} />
}

function InviteInbox({ userId }: { userId: string }) {
    const [invites, setInvites] = useState<Invite[]>([])
    const [failure, setFailure] = useState<{ id: string; message: string } | null>(null)
    const [busy, setBusy] = useState(false)
    const pending = useRef(false)
    const inbox = useRef<ReturnType<typeof tableRefresh> | null>(null)
    const router = useRouter()
    const supabase = useMemo(() => createClient(), [])

    useEffect(() => {
        let latest = -Infinity
        let seen = new Set<string>()
        let audio: HTMLAudioElement | undefined
        const resource = tableRefresh(async (signal, current) => {
            const startedAt = performance.now()
            const { data, error } = await supabase.rpc('pending_table_invites').abortSignal(signal)
            if (!current()) return
            const receivedAt = performance.now()
            const serverTime = Date.parse(data?.server_now)
            if (error || !Array.isArray(data?.invites) || !Number.isFinite(serverTime) ||
                serverTime < latest) throw new Error('Convites indisponíveis')
            const fresh: Invite[] = []
            for (const row of data.invites as InboxRow[]) {
                const clock = anchorServerClock(row.expires_at, data.server_now, receivedAt, receivedAt - startedAt, INVITE_MS)
                if (!clock || !clock.remainingMs || !Number.isFinite(row.stake) || row.stake < 0) continue
                fresh.push({ ...row, clock, seconds: serverSecondsLeft(clock, receivedAt) })
            }
            latest = serverTime
            const arrived = fresh.some(invite => !seen.has(invite.id))
            seen = new Set(fresh.map(invite => invite.id))
            setInvites(fresh)
            if (arrived) {
                try {
                    audio ??= new Audio('/audio/chips-collide-1.ogg')
                    audio.currentTime = 0
                    audio.volume = 0.7
                    void audio.play().catch(() => {})
                } catch { /* Audio is optional. */ }
            }
        }, 0, () => setInvites([]))
        inbox.current = resource
        const channel = supabase.channel(`invite-notify-${userId}`)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'table_invites',
                filter: `to_user_id=eq.${userId}` }, resource.notify)
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'table_invites',
                filter: `to_user_id=eq.${userId}` }, resource.notify)
            .subscribe(status => { if (status === 'SUBSCRIBED') resource.notify() })
        const stopWatching = watchConnection([resource], () => setInvites([]))
        return () => {
            inbox.current = null
            stopWatching()
            audio?.pause()
            void supabase.removeChannel(channel)
        }
    }, [userId, supabase])

    useEffect(() => {
        if (!invites.length) return
        const interval = window.setInterval(() => {
            const now = performance.now()
            setInvites(previous => previous.map(invite => ({
                ...invite, seconds: serverSecondsLeft(invite.clock, now),
            })).filter(invite => invite.seconds > 0))
        }, 500)
        return () => window.clearInterval(interval)
    }, [invites.length])

    const respond = async (invite: Invite, accept: boolean) => {
        const session = inbox.current
        if (!session || pending.current || document.hidden || !navigator.onLine || !serverSecondsLeft(invite.clock)) return
        pending.current = true
        setBusy(true)
        setFailure(null)
        try {
            const result = await respondTableInvite(invite.id, accept)
            if (session !== inbox.current) return
            if (result.error) {
                const message = result.balance != null && result.required != null
                    ? `Tens ${result.balance.toFixed(2)} créditos de teste e precisas de ${result.required.toFixed(2)}.`
                    : result.error
                setFailure({ id: invite.id, message })
                void session.refresh()
                return
            }
            setInvites(previous => previous.filter(i => i.id !== invite.id))
            void session.refresh()
            if (result.gameId) router.push(`/dashboard/play/${result.gameId}`)
        } catch {
            if (session === inbox.current) setFailure({ id: invite.id, message: 'Resposta não confirmada. Podes repetir a mesma decisão.' })
        } finally {
            pending.current = false
            if (session === inbox.current) setBusy(false)
        }
    }

    if (!invites.length) return null
    return (
        <div className="fixed bottom-24 md:bottom-6 right-4 z-[200] flex max-h-[70dvh] flex-col gap-3 items-end overflow-y-auto">
            {invites.map(invite => {
                const name = invite.from_username || 'Jogador'
                return (
                    <div key={invite.id} className="bg-card border border-accent/40 rounded-2xl shadow-2xl p-4 w-72 motion-safe:animate-in motion-safe:slide-in-from-right-4 motion-safe:fade-in duration-300">
                        <div className="flex items-start gap-2 mb-3">
                            <div className="w-8 h-8 rounded-full overflow-hidden bg-muted border border-border shrink-0">
                                {invite.from_avatar ? (
                                    <Image src={invite.from_avatar} alt="" width={32} height={32} className="object-cover w-full h-full" />
                                ) : (
                                    <div className="w-full h-full flex items-center justify-center bg-primary/10 text-primary text-xs font-bold">
                                        {name.charAt(0).toUpperCase()}
                                    </div>
                                )}
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="text-xs text-muted-foreground font-medium">Convite de mesa</p>
                                <p className="text-sm font-bold text-foreground leading-tight break-words">{name}</p>
                            </div>
                            <span role="timer" className="text-xs font-bold tabular-nums">≈ {invite.seconds} s</span>
                        </div>
                        <div className="space-y-1.5 mb-3 text-xs">
                            <p className="text-muted-foreground flex items-center gap-1.5">
                                <Users className="w-3.5 h-3.5 text-accent shrink-0" />
                                {invite.team ? `Equipa ${invite.team}` : 'Qualquer equipa'} · Sem reserva de lugar
                            </p>
                            <p className="font-semibold">Entrada de {invite.stake.toFixed(2)} créditos de teste</p>
                            <p>Em caso de vitória, cada vencedor recebe {settlementAmounts(invite.stake).perWinner.toFixed(2)} créditos, já com a taxa simulada de 20% do pote descontada. No empate, a entrada é devolvida por inteiro.</p>
                        </div>
                        {failure?.id === invite.id && (
                            <p role="alert" className="mb-3 flex gap-2 text-xs bg-danger/10 border border-danger/20 rounded-xl p-2.5">
                                <AlertCircle className="w-4 h-4 text-danger shrink-0" />{failure.message}
                            </p>
                        )}
                        <div className="flex gap-2">
                            <button disabled={busy} onClick={() => respond(invite, false)}
                                className="flex-1 flex items-center justify-center gap-1.5 min-h-11 rounded-xl text-xs font-bold border border-border text-muted-foreground hover:bg-muted disabled:opacity-60">
                                <X className="w-3.5 h-3.5" /> Recusar
                            </button>
                            <button disabled={busy} onClick={() => respond(invite, true)}
                                className="flex-1 flex items-center justify-center gap-1.5 min-h-11 rounded-xl text-xs font-bold bg-accent text-accent-foreground hover:bg-accent/90 disabled:opacity-60">
                                <Check className="w-3.5 h-3.5" /> Aceitar
                            </button>
                        </div>
                        <div className="mt-3 h-1 rounded-full bg-muted overflow-hidden">
                            <div className="h-full rounded-full bg-accent motion-safe:transition-all duration-500"
                                style={{ width: `${100 * invite.seconds / (INVITE_MS / 1000)}%` }} />
                        </div>
                    </div>
                )
            })}
        </div>
    )
}
