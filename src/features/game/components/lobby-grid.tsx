'use client'
import { settlementAmounts } from '../settlement'

import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { fetchLobby, type LobbyGame } from '../lobby'
import { createClient } from '@/lib/supabase/client'
import Image from 'next/image'
import Link from 'next/link'
import { unstable_rethrow } from 'next/navigation'
import { Search, User, Trash2, X, UserPlus, Loader2, Check } from 'lucide-react'
import { SubmitButton } from '@/components/submit-button'
import { getFriendsForInvite, sendTableInvite } from '@/features/game/actions'

interface Friend {
    id: string
    username: string
    avatar_url: string | null
}

interface InviteModalState {
    gameId: string
    team: 'A' | 'B'
}

export function LobbyGrid({ initialLobby, currentUserId, onJoinGame, onCancelGame, canJoin }: {
    initialLobby: Awaited<ReturnType<typeof fetchLobby>>
    currentUserId?: string
    canJoin: boolean
    onJoinGame: (formData: FormData) => Promise<string | void>
    onCancelGame: (formData: FormData) => Promise<string | void>
}) {
    const [search, setSearch] = useState('')
    const [page, setPage] = useState(0)
    const [result, setResult] = useState({ search: '', page: 0, lobby: initialLobby })
    const firstLoad = useRef(true)
    const supabase = useMemo(() => createClient(), [])
    const [notice, setNotice] = useState('')

    // Keep refusals visible even if a refresh removes the table or switches pages.
    const submit = (action: typeof onJoinGame) => async (form: FormData) => {
        setNotice('')
        try {
            const problem = await action(form)
            if (problem) setNotice(problem)
        } catch (error) {
            unstable_rethrow(error) // Success redirects to the table or the lobby.
            setNotice('Operação por confirmar. Consulte a mesa e o histórico antes de repetir.')
        }
    }

    // Invite modal state
    const [inviteModal, setInviteModal] = useState<InviteModalState | null>(null)
    const [friends, setFriends] = useState<Friend[]>([])
    const [loadingFriends, setLoadingFriends] = useState(false)
    const [inviteSent, setInviteSent] = useState<Record<string, boolean>>({})
    const [sendingInvite, setSendingInvite] = useState<string | null>(null)
    const [inviteError, setInviteError] = useState('')
    const latestInvite = useRef<InviteModalState | null>(null)

    // Do not subscribe every browser to game_players: a single busy table can
    // otherwise trigger a snapshot request per lobby visitor. A bounded page
    // also reconciles seats that become invisible to RLS after the fourth join.
    useEffect(() => {
        let disposed = false
        let timer: number
        let inFlight: AbortController | null = null
        const delay = () => 4000 + Math.random() * 2000

        const refresh = async () => {
            if (disposed || inFlight || document.hidden) return
            clearTimeout(timer)
            inFlight = new AbortController()
            const timeout = window.setTimeout(() => inFlight?.abort(), 10000)
            try {
                const lobby = await fetchLobby(supabase, search, page, inFlight.signal)
                if (disposed) return
                if (lobby && !lobby.games.length && page > 0) setPage(page - 1)
                else setResult({ search, page, lobby })
            } catch {
                if (!disposed) setResult({ search, page, lobby: null })
            } finally {
                clearTimeout(timeout)
                inFlight = null
                if (!disposed && !document.hidden) timer = window.setTimeout(refresh, delay())
            }
        }
        timer = window.setTimeout(refresh, firstLoad.current && initialLobby ? delay() : 250)
        firstLoad.current = false
        document.addEventListener('visibilitychange', refresh)
        window.addEventListener('online', refresh)
        return () => {
            disposed = true
            inFlight?.abort()
            clearTimeout(timer)
            document.removeEventListener('visibilitychange', refresh)
            window.removeEventListener('online', refresh)
        }
    }, [supabase, page, search, initialLobby])

    const openInviteModal = useCallback(async (gameId: string, seatPosition: number) => {
        const modal: InviteModalState = { gameId, team: seatPosition % 2 === 0 ? 'A' : 'B' }
        latestInvite.current = modal
        setInviteModal(modal)
        setInviteError('')
        setSendingInvite(null)
        setInviteSent({})
        setFriends([])
        setLoadingFriends(true)
        try {
            const data = await getFriendsForInvite()
            if (latestInvite.current === modal) setFriends(data)
        } catch (error) {
            unstable_rethrow(error)
            if (latestInvite.current === modal) setInviteError('Não foi possível consultar os amigos. Volte a abrir o convite.')
        } finally {
            if (latestInvite.current === modal) setLoadingFriends(false)
        }
    }, [])

    const handleSendInvite = async (friendId: string) => {
        if (!inviteModal || sendingInvite) return
        setSendingInvite(friendId)
        setInviteError('')
        try {
            const res = await sendTableInvite(inviteModal.gameId, friendId, inviteModal.team)
            if (latestInvite.current !== inviteModal) return
            if (res.success) setInviteSent(prev => ({ ...prev, [friendId]: true }))
            else setInviteError(res.error || 'Não foi possível enviar o convite.')
        } catch (error) {
            unstable_rethrow(error)
            if (latestInvite.current === inviteModal) setInviteError('Envio por confirmar. Consulte a mesa antes de repetir.')
        } finally {
            if (latestInvite.current === inviteModal) setSendingInvite(null)
        }
    }

    const pending = result.search !== search || result.page !== page
    const renderSeat = (game: LobbyGame, playersList: LobbyGame['game_players'], position: number) => {
        const p = playersList.find(pl => pl.position === position)
        const isMyGame = game.host_id === currentUserId

        if (p) {
            return (
                <div className="h-10 w-10 text-xs rounded-full flex items-center justify-center overflow-hidden border border-primary/50 shadow-sm bg-primary text-white">
                    {p.profiles?.avatar_url
                        ? <Image unoptimized width={40} height={40} src={p.profiles.avatar_url} className="h-full w-full object-cover" alt="" />
                        : <span className="font-bold">{p.profiles?.username?.charAt(0) || 'P'}</span>
                    }
                </div>
            )
        }

        if (isMyGame) {
            return (
                <button
                    onClick={() => openInviteModal(game.id, position)}
                    aria-label={position % 2 === 0 ? 'Convidar para a equipa A' : 'Convidar para a equipa B'}
                    className="h-10 w-10 rounded-full flex items-center justify-center border border-dashed border-accent/50 bg-accent/5 hover:bg-accent/20 hover:border-accent text-accent transition-all group"
                    title="Convidar amigo"
                >
                    <UserPlus className="w-4 h-4 group-hover:scale-110 transition-transform" />
                </button>
            )
        }

        return (
            <div className="h-10 w-10 text-xs rounded-full flex items-center justify-center overflow-hidden border border-border/50 shadow-sm bg-muted">
                <span className="text-muted-foreground/30 text-lg">+</span>
            </div>
        )
    }

    return (
        <>
            {notice && (
                <div role="alert" className="fixed inset-x-3 bottom-24 z-[120] mx-auto flex max-w-lg items-start gap-3 rounded-xl border border-accent bg-card p-4 text-sm text-foreground shadow-xl md:bottom-6">
                    <div className="flex-1 space-y-2">
                        <p>{notice}</p>
                        <div className="flex flex-wrap gap-4 underline">
                            <Link href="/dashboard/history">Ver histórico</Link>
                            <Link href="/dashboard/responsible">Participação responsável</Link>
                        </div>
                    </div>
                    <button type="button" className="grid size-11 place-items-center" aria-label="Fechar aviso" onClick={() => setNotice('')}><X aria-hidden size={18} /></button>
                </div>
            )}
            <div className="rounded-2xl bg-white shadow-sm border border-gray-100 overflow-hidden">
                <div className="border-b bg-gray-50 px-6 py-4 flex flex-wrap gap-2 items-center justify-between">
                    <h2 className="font-semibold text-gray-700">Mesas Disponíveis</h2>
                    <div className="relative w-full sm:w-64">
                        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                        <input
                            type="text"
                            placeholder="Procurar anfitrião..."
                            aria-label="Procurar pelo nome do anfitrião"
                            maxLength={64}
                            value={search}
                            onChange={(e) => { setSearch(e.target.value); setPage(0) }}
                            className="h-9 w-full rounded-full border border-gray-300 pl-9 pr-4 text-sm focus:border-accent focus:outline-none"
                        />
                    </div>
                </div>

                <div className="p-6">
                    {pending ? (
                        <p role="status">A procurar mesas…</p>
                    ) : !result.lobby ? (
                        <p role="status">Não foi possível consultar as mesas. A tentar novamente…</p>
                    ) : result.lobby.games.length === 0 ? (
                        <div className="py-12 flex flex-col items-center justify-center text-center text-muted-foreground bg-muted/10 rounded-2xl border border-dashed border-border">
                            <span className="text-4xl mb-4">🪑</span>
                            <p>{search ? 'Não há mesas para esta pesquisa.' : 'Não há mesas disponíveis no momento. Crie a primeira!'}</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {result.lobby.games.map(game => {
                                const playersList = game.game_players
                                const playerCount = playersList.length

                                return (
                                    <div key={game.id} className="relative flex flex-col overflow-hidden rounded-xl border transition-all bg-card border-border shadow-sm hover:shadow-md hover:border-accent/30">
                                        <div className="absolute inset-0 z-0">
                                            <Image src="/images/hero-banner.png" alt="" fill sizes="(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 33vw" className="object-cover opacity-10 mix-blend-luminosity" />
                                            <div className="absolute inset-0 bg-gradient-to-br from-primary/10 to-transparent" />
                                        </div>

                                        <div className="relative z-10 p-4 flex-1 space-y-3">
                                            <div className="flex items-start justify-between">
                                                <div>
                                                    <h3 className="font-bold text-lg line-clamp-1 text-foreground">
                                                        Mesa de {game.profiles?.username || "Anónimo"}
                                                    </h3>
                                                    <p className="text-sm font-medium text-muted-foreground mt-1">Entrada: <span className="font-bold text-success">{game.stake.toFixed(2)} créditos de teste</span></p>
                                                    <p className="text-xs text-muted-foreground">Taxa simulada: 20% do pote. Vitória: {settlementAmounts(game.stake).perWinner.toFixed(2)} créditos por jogador. Empate: devolução integral.</p>
                                                </div>
                                                <span className="text-xs font-bold text-accent bg-accent/10 px-2.5 py-1 rounded-full border border-accent/20">
                                                    {playerCount}/4 lugares ocupados
                                                </span>
                                            </div>

                                            {/* Seats */}
                                            <div className="flex items-center justify-between gap-1 bg-primary/5 rounded-lg p-2 border border-primary/10 relative">
                                                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-primary flex items-center justify-center shadow-inner z-0">
                                                    <span className="text-primary-foreground/50 font-serif font-bold text-xs">VS</span>
                                                </div>

                                                <div className="z-10 space-y-1">
                                                    <p className="text-center text-xs font-semibold">Equipa A</p>
                                                    <div className="flex gap-1">
                                                        {renderSeat(game, playersList, 0)}
                                                        {renderSeat(game, playersList, 2)}
                                                    </div>
                                                </div>
                                                <div className="z-10 space-y-1">
                                                    <p className="text-center text-xs font-semibold">Equipa B</p>
                                                    <div className="flex gap-1">
                                                        {renderSeat(game, playersList, 1)}
                                                        {renderSeat(game, playersList, 3)}
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Invite hint for host */}
                                            {game.host_id === currentUserId && playerCount < 4 && (
                                                <p className="text-[10px] text-accent/70 flex items-center gap-1">
                                                    <UserPlus className="w-3 h-3" />
                                                    Clica nas cadeiras vazias para convidar amigos
                                                </p>
                                            )}
                                        </div>

                                        <div className="relative z-10 p-3 bg-card/80 backdrop-blur-sm border-t border-border mt-auto flex flex-col gap-2">
                                            {game.host_id === currentUserId ? (
                                                <div className="flex flex-col gap-2">
                                                    <form action={submit(onJoinGame)}>
                                                        <input type="hidden" name="gameId" value={game.id} />
                                                        <SubmitButton className="w-full rounded-lg bg-accent py-2 text-sm font-semibold text-accent-foreground hover:bg-accent/90 shadow-sm transition-all">
                                                            Entrar na Mesa
                                                        </SubmitButton>
                                                    </form>
                                                    <form action={submit(onCancelGame)}>
                                                        <input type="hidden" name="gameId" value={game.id} />
                                                        <SubmitButton className="w-full flex items-center justify-center gap-2 rounded-lg bg-red-500/10 border border-red-500/20 py-2 text-sm font-semibold text-red-600 hover:bg-red-500/20 shadow-sm transition-all">
                                                            <Trash2 className="w-4 h-4" />
                                                            Cancelar Mesa
                                                        </SubmitButton>
                                                    </form>
                                                </div>
                                            ) : !canJoin ? (
                                                <a href="#acesso" className="py-2 text-center text-sm underline">Ver requisitos de entrada</a>
                                            ) : (
                                                <form action={submit(onJoinGame)} className="flex flex-col gap-2">
                                                    <input type="hidden" name="gameId" value={game.id} />
                                                    <select name="team" className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent" defaultValue="">
                                                        <option value="" disabled>Escolha a Equipa (Opcional)</option>
                                                        <option value="A">Equipa A</option>
                                                        <option value="B">Equipa B</option>
                                                        <option value="">Qualquer Lugar</option>
                                                    </select>
                                                    <SubmitButton className="w-full rounded-lg bg-accent py-2 text-sm font-semibold text-accent-foreground hover:bg-accent/90 shadow-sm transition-all">
                                                        Sentar na Mesa
                                                    </SubmitButton>
                                                </form>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    {!pending && (page > 0 || result.lobby?.more) && (
                        <nav aria-label="Páginas de mesas" className="flex items-center justify-center gap-4 pt-5 text-sm">
                            <button type="button" className="disabled:opacity-40" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button>
                            <span>Página {page + 1}</span>
                            <button type="button" className="disabled:opacity-40" disabled={!result.lobby?.more} onClick={() => setPage(page + 1)}>Seguinte</button>
                        </nav>
                    )}
                </div>
            </div>

            {/* Invite Friend Modal */}
            {inviteModal && (
                <div className="fixed inset-0 z-[150] flex items-center justify-center p-4" onClick={() => setInviteModal(null)}>
                    <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
                    <div
                        className="relative bg-card rounded-2xl shadow-2xl border border-border w-full max-w-sm overflow-hidden animate-in zoom-in-95 fade-in duration-200"
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between p-4 border-b border-border bg-accent/5">
                            <div className="flex items-center gap-2">
                                <UserPlus className="w-5 h-5 text-accent" />
                                <h3 className="font-bold text-foreground">Convidar para a equipa {inviteModal.team}</h3>
                            </div>
                            <button onClick={() => setInviteModal(null)} className="text-muted-foreground hover:text-foreground p-1.5 rounded-full hover:bg-muted transition-colors">
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        <div className="p-4 max-h-80 overflow-y-auto">
                            <p className="mb-3 text-xs text-muted-foreground">O convite indica a equipa e não reserva um lugar.</p>
                            {inviteError && <p role="alert" className="mb-3 text-sm text-danger">{inviteError}</p>}
                            {loadingFriends ? (
                                <div className="flex justify-center py-8">
                                    <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
                                </div>
                            ) : friends.length === 0 ? (
                                <div className="text-center py-8 text-muted-foreground">
                                    <User className="w-8 h-8 mx-auto mb-2 opacity-30" />
                                    <p className="text-sm">Ainda não tens amigos adicionados.</p>
                                    <p className="text-xs mt-1">Vai ao Chat para adicionar amigos!</p>
                                </div>
                            ) : (
                                <ul className="space-y-2">
                                    {friends.map(friend => {
                                        const sent = inviteSent[friend.id]
                                        const sending = sendingInvite === friend.id
                                        return (
                                            <li key={friend.id} className="flex items-center gap-3 p-2.5 rounded-xl hover:bg-muted/50 transition-colors">
                                                <div className="w-9 h-9 rounded-full overflow-hidden bg-muted border border-border shrink-0">
                                                    {friend.avatar_url
                                                        ? <Image src={friend.avatar_url} alt={friend.username} width={36} height={36} className="object-cover w-full h-full" />
                                                        : <div className="w-full h-full flex items-center justify-center text-xs font-bold text-primary bg-primary/10">{friend.username.charAt(0).toUpperCase()}</div>
                                                    }
                                                </div>
                                                <span className="flex-1 font-medium text-sm text-foreground">{friend.username}</span>
                                                <button
                                                    onClick={() => handleSendInvite(friend.id)}
                                                    disabled={sent || sending}
                                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                                                        sent
                                                            ? 'bg-green-500/10 text-green-600 border border-green-500/20 cursor-default'
                                                            : 'bg-accent text-accent-foreground hover:bg-accent/90 shadow-sm'
                                                    }`}
                                                >
                                                    {sending ? (
                                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                    ) : sent ? (
                                                        <><Check className="w-3.5 h-3.5" /> Enviado</>
                                                    ) : (
                                                        <><UserPlus className="w-3.5 h-3.5" /> Convidar</>
                                                    )}
                                                </button>
                                            </li>
                                        )
                                    })}
                                </ul>
                            )}
                        </div>

                        <div className="px-4 pb-4">
                            <p className="text-[10px] text-muted-foreground text-center">
                                O amigo receberá uma notificação em tempo real se estiver online.
                            </p>
                        </div>
                    </div>
                </div>
            )}
        </>
    )
}
