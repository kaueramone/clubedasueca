'use client'

import { useEffect, useEffectEvent, useState, useRef, useCallback, useMemo, useSyncExternalStore, type CSSProperties } from 'react'
import { createClient } from '@/lib/supabase/client'
import { playCard, cancelGame, leaveGame, playTimeoutCard, getFriendsForInvite, sendTableInvite } from './actions'
import { tableFromSnapshot, cardLabel, timeoutCard, TURN_SECONDS, type TableState, type TablePlayer } from './table-state'
import { dealTrainingGame, readTrainingSave, playTrainingCard, TRAINING_KEY } from './training'
import { cn } from '@/lib/utils'
import { isValidMove, getCardSuit, sortHand } from './utils'
import { LastTrick } from './components/last-trick'
import { TableRules } from './components/table-rules'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Clock, User, ArrowLeft, LogOut, RotateCcw, UserPlus, X, Check, Volume2, VolumeX } from 'lucide-react'

import { PlayerAvatar } from './components/player-avatar'
import { ScoreBoard } from './components/score-board'
import { GameChat, GameChatToggle } from './components/game-chat'
import { GameResultOverlay } from './components/game-result-overlay'
import { TrumpAnimation } from './components/trump-animation'
import { CardArt } from './components/card-art'
import styles from './game-table.module.css'
import { tableTimeline, serverSecondsLeft, type OnlineClock } from './server-clock'
import { gameChanges, openingPoll, tableRefresh, watchConnection } from './table-refresh'
import { pendingChat } from './pending-chat'

type GameTableProps = {
    game?: TableState
    currentUser?: { id: string; profiles?: TablePlayer['profiles']; user_metadata?: { avatar_url?: string | null } }
    isTraining?: boolean
    isDemoGuest?: boolean
}

function restoreTrainingGame(): TableState {
    try {
        const saved = readTrainingSave(localStorage.getItem(TRAINING_KEY))
        if (saved) return saved
    } catch { /* Browser storage is optional. */ }
    return dealTrainingGame()
}

function readMuted() {
    try { return localStorage.getItem('sueca_muted') === '1' } catch { return false }
}
function subscribeToStorage(notify: () => void) {
    window.addEventListener('storage', notify)
    return () => window.removeEventListener('storage', notify)
}

function turnId(game: TableState) {
    const trick = game.current_trick ?? (game.rounds?.length ?? 0) + 1
    return `${game.id}:${trick}:${game.current_turn}:${game.current_trick_cards.length}:${game.turn_started_at ?? ''}`
}

export function GameTable(props: GameTableProps) {
    // The local deck is restored only in the browser. Online tables can render on the server.
    const storedMute = useSyncExternalStore(subscribeToStorage, readMuted, () => null)
    if (props.isTraining && storedMute === null) return <div className={styles.table} role="status">A preparar a mesa…</div>
    const session = props.isTraining ? 'training' : `${props.game?.id}:${props.currentUser?.id}`
    return <TableSession key={session} {...props} defaultMuted={storedMute === true} />
}

function TableSession({ game, currentUser, isTraining = false, isDemoGuest = false, defaultMuted }: GameTableProps & { defaultMuted: boolean }) {
    const router = useRouter()
    const [state, setGameState] = useState(() => {
        if (isTraining) return restoreTrainingGame()
        if (!game) throw new Error('Estado da mesa indisponível')
        return game
    })
    const username = currentUser?.profiles?.username || 'Você'
    const avatar = currentUser?.profiles?.avatar_url || currentUser?.user_metadata?.avatar_url || null
    const gameState = useMemo(() => {
        if (!isTraining) return state
        const [human, ...others] = state.game_players
        return { ...state, game_players: [{ ...human, profiles: { username, avatar_url: avatar } }, ...others] }
    }, [isTraining, state, username, avatar])
    const [pendingTurn, setPendingTurn] = useState<string | null>(null)
    const [playError, setPlayError] = useState<{ turn: string; message: string } | null>(null)
    const [cancelling, setCancelling] = useState(false)
    const scores = { A: gameState.score_a ?? 0, B: gameState.score_b ?? 0 }
    const trickNumber = gameState.current_trick ?? (gameState.rounds?.length ?? 0) + 1
    // A selection must not confirm on a subsequent turn after an automatic play.
    const turnKey = turnId(gameState)
    const loading = pendingTurn === turnKey
    const [selection, setSelection] = useState<{ card: string, turn: string } | null>(null)


    const gameResult = gameState.status === 'finished' ? { winnerTeam: gameState.winner_team || 'Draw', scoreA: scores.A, scoreB: scores.B } : null
    const isTrickProcessing = gameState.current_trick_cards.length === 4
    const [turnTimeLeft, setTurnTimeLeft] = useState(isTraining ? TURN_SECONDS : 0)
    const [serverClock, setServerClock] = useState<OnlineClock | null>(null)
    const [readClock] = useState(() => tableTimeline(state))
    const syncedTurn = useRef<string | null>(null)
    const verifiedTurn = useRef<string | null>(null)
    const timedOutTurn = useRef<string | null>(null)
    const [sendingChat, setSendingChat] = useState(false)
    const [chatError, setChatError] = useState<string | null>(null)
    const sendingChatRef = useRef(false)
    const [chatRequests] = useState(() => pendingChat(currentUser?.id, game?.id))
    const seenMessagesRef = useRef<Set<string> | null>(null)

    // Chat State
    const [messages, setMessages] = useState<{ sender: string, text: string, time: string, isBot?: boolean, authorId?: string }[]>([])
    const [showChat, setShowChat] = useState(false)
    const [newMessage, setNewMessage] = useState('')
    const [unreadCount, setUnreadCount] = useState(0)

    // Invite Modal State
    const [showInviteModal, setShowInviteModal] = useState(false)
    const [inviteFriends, setInviteFriends] = useState<{ id: string, username: string, avatar_url: string | null }[]>([])
    const [inviteSent, setInviteSent] = useState<Record<string, boolean>>({})
    const [inviteTeam, setInviteTeam] = useState<'A' | 'B' | null>(null)
    const [shareCopied, setShareCopied] = useState(false)

    const [tableRemoved, setGameCancelled] = useState(false)
    const gameCancelled = tableRemoved || gameState.status === 'cancelled'
    const annulled = gameState.status === 'cancelled' && (gameState.suspension_revision ?? 0) > 0

    const [showTrumpExpanded, setShowTrumpExpanded] = useState(false)

    // Audio refs
    const audioPlaceRef = useRef<HTMLAudioElement | null>(null)
    const audioShuffleRef = useRef<HTMLAudioElement | null>(null)
    const audioCollectRef = useRef<HTMLAudioElement | null>(null)
    const [muteOverride, setMuted] = useState<boolean>()
    const muted = muteOverride ?? defaultMuted

    const supabase = useMemo(() => createClient(), [])
    const [connectionError, setConnectionError] = useState<string | null>(null)
    const refreshSnapshotRef = useRef<() => Promise<void>>(async () => {})
    const refreshChatRef = useRef<() => Promise<void>>(async () => {})
    const chatOpenRef = useRef(showChat)
    useEffect(() => { chatOpenRef.current = showChat }, [showChat])

    const openSeatInvite = async (seatAbsPos: number) => {
        const team: 'A' | 'B' = seatAbsPos % 2 === 0 ? 'A' : 'B'
        setInviteTeam(team)
        setInviteSent({})
        const friends = await getFriendsForInvite()
        setInviteFriends(friends)
        setShowInviteModal(true)
    }

    const handleSendInvite = async (friendId: string) => {
        const gameId = gameState?.id
        if (!gameId) return
        const result = await sendTableInvite(gameId, friendId, inviteTeam || undefined)
        if (result?.error) { alert(result.error); return }
        setInviteSent(prev => ({ ...prev, [friendId]: true }))
    }

    const handleShareLink = () => {
        const url = `${window.location.origin}/dashboard/play/${game?.id}`
        const text = `Vem jogar Sueca comigo no Clube da Sueca! 🃏 Entra na minha mesa: ${url}`
        navigator.clipboard.writeText(text).then(() => {
            setShareCopied(true)
            setTimeout(() => setShareCopied(false), 2500)
        })
    }

    // Persist one complete training state. Keep profile details out of shared browser storage.
    useEffect(() => {
        if (!isTraining) return
        try { localStorage.setItem(TRAINING_KEY, JSON.stringify(state)) } catch { /* Optional local storage */ }
    }, [state, isTraining])

    useEffect(() => {
        audioPlaceRef.current = new Audio('/audio/card-place-1.ogg')
        audioShuffleRef.current = new Audio('/audio/card-shuffle.ogg')
        audioCollectRef.current = new Audio('/audio/card-slide-1.ogg')
        return () => {
            audioPlaceRef.current?.pause()
            audioShuffleRef.current?.pause()
            audioCollectRef.current?.pause()
        }
    }, [])

    useEffect(() => {
        for (const audio of [audioPlaceRef.current, audioShuffleRef.current, audioCollectRef.current]) {
            if (audio) audio.muted = muted
        }
    }, [muted])

    const toggleSound = () => {
        setMuted(!muted)
        try { localStorage.setItem('sueca_muted', muted ? '0' : '1') } catch { /* Session only */ }
    }

    const playSound = useCallback((type: 'place' | 'shuffle' | 'collect') => {
        try {
            const ref = type === 'place' ? audioPlaceRef : type === 'shuffle' ? audioShuffleRef : audioCollectRef
            if (ref.current && !ref.current.muted) {
                ref.current.currentTime = 0
                ref.current.play().catch(() => { })
            }
        } catch (e) {
            console.error(e)
        }
    }, [])

    const startTrainingGame = () => {
        playSound('shuffle')
        setGameState(dealTrainingGame())
        setTurnTimeLeft(TURN_SECONDS)
        setSelection(null)
        setShowTrumpExpanded(false)
    }

    const handleTrainingMove = useCallback((playerId: string, card: string) => {
        if (isTrickProcessing) return
        const now = Date.now()
        playSound(gameState.current_trick_cards.length === 3 ? 'collect' : 'place')
        setGameState(prev => playTrainingCard(prev, playerId, card, now))
    }, [isTrickProcessing, gameState.current_trick_cards.length, playSound])

    const autoPlayOnline = useCallback(async () => {
        if (!game || isTraining) return
        setPendingTurn(turnKey)
        try {
            const res = await playTimeoutCard(game.id)
            if (res?.error) console.error('[AUTO_PLAY_ERROR]', res.error)
        } catch {
            if (syncedTurn.current === turnKey) setConnectionError('Jogada automática não confirmada. A recuperar o estado da mesa…')
        } finally {
            setPendingTurn(pending => pending === turnKey ? null : pending)
            await refreshSnapshotRef.current()
        }
    }, [game, isTraining, turnKey])

    const onTurnExpired = useEffectEvent((expectedTurn: string) => {
        if (expectedTurn !== turnKey) return
        if (!isTraining) {
            if (syncedTurn.current !== expectedTurn || !serverClock || connectionError || document.hidden ||
                !navigator.onLine || timedOutTurn.current === expectedTurn) return
            // A conservative countdown may reach zero while a delayed reply
            // still leaves time on the server. Recheck once, never auto-play early.
            if (performance.now() < serverClock.timeoutAt) {
                if (verifiedTurn.current !== expectedTurn) {
                    verifiedTurn.current = expectedTurn
                    void refreshSnapshotRef.current()
                }
                return
            }
            timedOutTurn.current = expectedTurn
            return void autoPlayOnline()
        }
        const human = gameState.game_players[0]
        const card = timeoutCard(human.hand, gameState.current_trick_cards[0]?.card)
        setSelection(null)
        if (card) handleTrainingMove(human.user_id, card)
    })

    // A deadline survives renders; the effect event invokes the latest hand, never a stale closure.
    useEffect(() => {
        if (isTrickProcessing || gameState.status !== 'playing') return
        if (isTraining && gameState.current_turn !== 0) return
        const localDeadline = isTraining ? Date.parse(gameState.turn_deadline!) : null
        const clock = localDeadline !== null ? {
            remainingMs: Math.max(0, Math.min(TURN_SECONDS * 1000, localDeadline - Date.now())),
            receivedAt: performance.now(),
        } : serverClock
        if (!clock) return
        let attempted = false
        const tick = () => {
            const seconds = serverSecondsLeft(clock, performance.now())
            const remaining = localDeadline === null ? seconds : Math.min(seconds, Math.ceil(Math.max(0, localDeadline - Date.now()) / 1000))
            setTurnTimeLeft(remaining)
            if (remaining === 0 && !attempted) {
                attempted = isTraining
                onTurnExpired(turnKey)
            }
        }
        tick()
        const interval = setInterval(tick, 250)
        return () => clearInterval(interval)
    }, [serverClock, gameState.current_turn, gameState.turn_deadline, turnKey, isTrickProcessing, gameState.status, isTraining])

    const makeBotMove = useCallback((bot: TablePlayer) => {
        const hand = bot.hand
        const leadCard = gameState.current_trick_cards[0]?.card
        const leadSuit = leadCard ? getCardSuit(leadCard) : null

        const validCards = hand.filter((c: string) => isValidMove(c, hand, leadSuit))
        const expired = gameState.turn_deadline && Date.now() >= Date.parse(gameState.turn_deadline)
        const cardToPlay = expired ? timeoutCard(hand, leadCard) : validCards[Math.floor(Math.random() * validCards.length)]

        handleTrainingMove(bot.user_id, cardToPlay)
    }, [gameState, handleTrainingMove])

    // Bot Logic Effect
    useEffect(() => {
        if (!isTraining || gameState.status !== 'playing' || isTrickProcessing) return

        const currentPlayer = gameState.game_players.find((p: TablePlayer) => p.position === gameState.current_turn)
        if (currentPlayer && currentPlayer.user_id.startsWith('bot')) {
            const timer = setTimeout(() => {
                makeBotMove(currentPlayer)
            }, 1000 + Math.random() * 1000)
            return () => clearTimeout(timer)
        }
    }, [gameState, isTraining, isTrickProcessing, makeBotMove])

    // --- Bot Chat Simulator Logic ---
    useEffect(() => {
        if (!isTraining || gameState.status !== 'playing') return

        const botPhrases = [
            "Bota trunfo nisso!", "Assiste parceiro!", "Quem não tem, chora!",
            "Essa vaza já é nossa.", "Estás a dormir?", "Bem jogado!",
            "Toma lá disto!", "Não cortas essa...", "É para a mesa ou para a gaveta?"
        ]

        const botNames = ["Manel (Bot)", "Zé (Bot)", "Quim (Bot)"]

        const interval = setInterval(() => {
            if (Math.random() > 0.7) {
                const randomBot = botNames[Math.floor(Math.random() * botNames.length)]
                const randomPhrase = botPhrases[Math.floor(Math.random() * botPhrases.length)]

                const newMsg = {
                    sender: randomBot,
                    text: randomPhrase,
                    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                    isBot: true
                }

                setMessages(prev => [...prev, newMsg])
                if (!showChat) setUnreadCount(prev => prev + 1)
            }
        }, 12000 + Math.random() * 8000)

        return () => clearInterval(interval)
    }, [isTraining, gameState.status, showChat])


    // TableSession is keyed by game and account, so clock and chat never cross tables.
    useEffect(() => {
        if (isTraining || !game?.id) return
        seenMessagesRef.current = null
        let disposed = false
        const changes = gameChanges(game.id)
        const opening = openingPoll()

        function suspendPlay(message: string) {
            changes.reset()
            opening.reset()
            syncedTurn.current = null
            setSelection(null)
            setServerClock(null)
            setConnectionError(message)
        }

        const table = tableRefresh(async (signal, current) => {
            const startedAt = performance.now()
            const { data, error } = await supabase.rpc('get_table_state', { p_game_id: game.id }).abortSignal(signal)
            if (disposed || !current()) return
            if (error?.code === 'P0002') return cancelTable()
            if (error?.code === '42501') {
                suspendPlay('Acesso à mesa indisponível. Confirma a tua sessão ou regressa às mesas.')
                return
            }
            if (error) throw error
            const receivedAt = performance.now()
            const snapshot = tableFromSnapshot(data)
            opening.observe(snapshot.status, snapshot.game_players.length)
            const clock = readClock(snapshot, startedAt, receivedAt)
            syncedTurn.current = clock ? turnId(snapshot) : null
            setServerClock(clock)
            setTurnTimeLeft(clock ? serverSecondsLeft(clock, receivedAt) : 0)
            setGameState(snapshot)
            setConnectionError(null)
        }, opening.delay, () => suspendPlay('A recuperar a ligação à mesa. As jogadas estão temporariamente suspensas.'))

        // A card play never needs the last hundred messages, and a chat message
        // never needs a fresh hand. Each resource has its own recovery timer.
        const chatFailure = 'Não foi possível atualizar o chat. A tentar novamente…'
        const chat = tableRefresh(async (signal, current) => {
            const history = await supabase.from('game_messages').select('id,author_id,request_id,sender,text,created_at')
                .eq('game_id', game.id).order('created_at', { ascending: false }).order('id', { ascending: false })
                .limit(100).abortSignal(signal)
            if (disposed || !current()) return
            if (history.error) throw history.error
            setChatError(previous => previous === chatFailure ? null : previous)
            const rows = (history.data ?? []).reverse()
            const delivered = await chatRequests.history(rows, current)
            if (disposed || !current()) return
            if (delivered.size) {
                setNewMessage(draft => delivered.has(draft.trim()) ? '' : draft)
                setChatError(null)
            }
            const seen = seenMessagesRef.current
            const newCount = seen ? rows.filter(m => !seen.has(m.id) && m.author_id !== currentUser?.id).length : 0
            seenMessagesRef.current = new Set(rows.map(m => m.id))
            if (!seen || seen.size !== rows.length || rows.some(m => !seen.has(m.id))) {
                setMessages(rows.map(m => ({ sender: m.sender, text: m.text, authorId: m.author_id,
                    time: new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })))
            }
            if (!chatOpenRef.current && newCount) setUnreadCount(prev => prev + newCount)
        }, 15000, () => setChatError(chatFailure))

        function cancelTable() {
            if (disposed) return
            disposed = true
            table.close()
            chat.close()
            syncedTurn.current = null
            setServerClock(null)
            setPendingTurn(null)
            setConnectionError(null)
            setGameCancelled(true)
        }
        const recover = () => {
            void table.refresh()
            void chat.refresh()
        }
        refreshSnapshotRef.current = table.refresh
        refreshChatRef.current = chat.refresh
        const channel = supabase.channel(`game-${game.id}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${game.id}` }, payload => {
                if (disposed) return
                const action = changes.classify(payload)
                if (action === 'cancel') cancelTable()
                else if (action === 'refresh') table.notify()
            })
            // Hand changes are committed with a games update. Only seat changes
            // need separate hints. A delete with only a primary key is covered by polling.
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_players', filter: `game_id=eq.${game.id}` }, table.notify)
            .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'game_players', filter: `game_id=eq.${game.id}` }, payload => {
                if (payload.old.game_id === game.id) table.notify()
            })
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_messages', filter: `game_id=eq.${game.id}` }, chat.notify)
            .subscribe(status => {
                if (disposed) return
                if (status === 'SUBSCRIBED') {
                    changes.reset()
                    opening.reset()
                    recover()
                }
                else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                    suspendPlay('Ligação interrompida. A recuperar o estado da mesa…')
                    table.notify()
                }
            })
        const stopWatching = watchConnection([table, chat], () => {
            if (disposed) return
            suspendPlay('Aguarda a sincronização da mesa. O prazo continua a contar no servidor.')
        })
        return () => {
            disposed = true
            syncedTurn.current = null
            stopWatching()
            void supabase.removeChannel(channel)
        }
    }, [game?.id, supabase, isTraining, currentUser?.id, readClock, chatRequests])

    const handleSendMessage = useCallback(async (e: React.FormEvent) => {
        e.preventDefault()
        const text = newMessage.trim()
        if (!text || sendingChatRef.current) return
        setChatError(null)
        if (isTraining) {
            setMessages(prev => [...prev, { sender: username, text,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }])
            setNewMessage('')
            return
        }
        if (!game) return
        sendingChatRef.current = true
        setSendingChat(true)
        let request
        try {
            request = await chatRequests.prepare(text)
            if (request.confirmed) return
            const { error } = await supabase.rpc('send_game_message', {
                p_game_id: game.id, p_text: text, p_request_id: request.id
            })
            if (error) throw error
            chatRequests.confirm(request.id)
            setNewMessage('')
            await refreshChatRef.current()
        } catch {
            if (request?.confirmed) return
            setChatError(request
                ? 'Envio por confirmar. Consulta o histórico antes de repetir. Mantém este separador aberto para evitar duplicados.'
                : 'Não foi possível preparar a mensagem. Confirma a tua sessão e tenta novamente.')
            void refreshChatRef.current()
        } finally {
            sendingChatRef.current = false
            setSendingChat(false)
        }
    }, [newMessage, isTraining, username, game, supabase, chatRequests])

    // --- Relative Player Positions ---
    const players = gameState.game_players
    const myPlayer = isTraining ? players[0] : players.find(p => p.user_id === currentUser?.id)
    const myPos = myPlayer?.position ?? 0;
    const isHost = !isTraining && game?.host_id === currentUser?.id && gameState.status === 'waiting'

    const { pLeft, pTop, pRight } = useMemo(() => {
        const getRelativePlayer = (offset: number) => {
            const targetPos = (myPos + offset) % 4;
            return players.find(p => p.position === targetPos);
        }
        return {
            pLeft: getRelativePlayer(1),
            pTop: getRelativePlayer(2),
            pRight: getRelativePlayer(3),
        }
    }, [players, myPos])

    if (!myPlayer && gameState.status === 'playing') return <div>Acesso Negado ou não é Jogador desta mesa</div>

    const playing = gameState.status === 'playing' && !gameResult && !gameCancelled
    const suspended = playing && !isTraining && !!gameState.suspended_at
    const isMyTurn = playing && !suspended && !isTrickProcessing && gameState.current_turn === myPos
    const canPlay = isMyTurn && !connectionError && !loading && turnTimeLeft > 0 && (isTraining || !!serverClock)
    const leadCard = gameState.current_trick_cards[0]?.card
    const leadSuit = leadCard ? getCardSuit(leadCard) : null
    const selectedCard = canPlay && selection?.turn === turnKey ? selection.card : null

    const handlePlayCard = async (card: string) => {
        if (!canPlay || !myPlayer?.hand.includes(card) || !isValidMove(card, myPlayer.hand, leadSuit)) return
        if (!isTraining && (syncedTurn.current !== turnKey || !serverClock || document.hidden ||
            !navigator.onLine || !serverSecondsLeft(serverClock))) return
        setPlayError(null)

        if (selectedCard !== card) {
            setSelection({ card, turn: turnKey })
            return
        }

        setSelection(null)

        if (isTraining) {
            handleTrainingMove('human', card)
            return
        }

        if (!gameState.turn_started_at) return
        setPendingTurn(turnKey)
        try {
            const res = await playCard(gameState.id, card, gameState.turn_started_at)
            if (syncedTurn.current === turnKey) {
                if (res?.error) setPlayError({ turn: turnKey, message: res.error })
                else if (res?.success) playSound('place')
            }
            await refreshSnapshotRef.current()
        } catch {
            if (syncedTurn.current === turnKey) setConnectionError('Jogada não confirmada. A recuperar o estado da mesa…')
            await refreshSnapshotRef.current()
        } finally { setPendingTurn(pending => pending === turnKey ? null : pending) }
    }

    const handleCancelGame = async () => {
        if (!confirm('Tem a certeza que deseja cancelar esta mesa? O valor será reembolsado para a sua carteira.')) return
        setCancelling(true)
        const res = await cancelGame(gameState.id)
        if (res?.error) {
            alert(res.error)
            setCancelling(false)
        }
    }

    const getAvatarBorderColor = (p?: TablePlayer) => {
        if (!p) return 'border-transparent'
        return p.team === myPlayer?.team ? 'border-[#86efac]' : 'border-[#fda4af]'
    }

    const renderSeat = (player: TablePlayer | undefined, side: 'Top' | 'Left' | 'Right', offset: number) => {
        // Multiplayer exposes only the count; never request opponents' card faces.
        const count = player?.hand_count ?? player?.hand?.length ?? 0
        const active = playing && !suspended && !isTrickProcessing && player?.position === gameState.current_turn
        const name = player?.profiles?.username?.split(' ')[0] || 'Aguardar'
        return (
            <div className={cn(styles.seat, styles[`seat${side}`])} data-active={active}>
                <div className={styles.player}>
                    <PlayerAvatar player={player} gameStatus={gameState.status} borderColorClass={getAvatarBorderColor(player)} onInvite={isHost && !player ? () => openSeatInvite((myPos + offset) % 4) : undefined} />
                    <span className={styles.playerName} title={player?.profiles?.username}>{name}</span>
                    {active && <span className={styles.turnLabel}>A jogar</span>}
                </div>
                {count > 0 && <div className={styles.opponentHand} aria-label={`${name}: ${count} cartas`}>
                    <div className={styles.opponentStack} aria-hidden="true">
                        {Array.from({ length: Math.min(count, 3) }, (_, i) => <div key={i} className={styles.opponentCard} style={{ '--stack-index': i } as CSSProperties}><CardArt back /></div>)}
                    </div>
                    <span className={styles.cardCount} aria-hidden="true">{count}</span>
                </div>}
            </div>
        )
    }
    const suitNames: Record<string, string> = { hearts: 'Copas', diamonds: 'Ouros', clubs: 'Paus', spades: 'Espadas' }
    const trumpName = suitNames[gameState.trump_card ? getCardSuit(gameState.trump_card) : gameState.trump_suit ?? '']
    const mustFollow = leadSuit && myPlayer?.hand.some((c: string) => getCardSuit(c) === leadSuit)
    const activePlayer = players.find((p: { position: number }) => p.position === gameState.current_turn)
    const activeName = activePlayer?.profiles?.username?.split(' ')[0]
    const turnTitle = connectionError ? 'A recuperar ligação…'
        : suspended ? 'Partida suspensa'
        : !playing ? (gameState.status === 'waiting' ? 'À espera de jogadores' : 'Partida terminada')
        : isTrickProcessing ? 'Vaza concluída'
        : !isTraining && !serverClock ? 'A sincronizar a mesa…'
        : loading ? 'A confirmar jogada…'
        : !isTraining && !turnTimeLeft ? 'A confirmar o prazo…'
        : isMyTurn ? 'A tua vez' : activeName ? `${activeName} a jogar` : 'Aguarda a tua vez'
    const handHint = suspended ? 'Relógio parado. As tuas cartas estão guardadas.'
        : selectedCard ? `${cardLabel(selectedCard)} · Repete para jogar`
        : canPlay && leadSuit ? (mustFollow ? `Segue ${suitNames[leadSuit]} · Escolhe uma carta` : `Sem ${suitNames[leadSuit]} · Joga qualquer carta`)
        : canPlay ? 'Escolhe uma carta e repete para jogar'
        : playing && !isTrickProcessing && leadSuit ? `Naipe de saída · ${suitNames[leadSuit]}`
        : playing && trickNumber === 1 ? 'A posição 1 abre · A 10.ª carta dá o trunfo' : ''

    return (
        <div className={styles.table} data-testid="game-table">
            <div className={styles.background} aria-hidden="true" />

            <header className={styles.toolbar} aria-label="Controlos e placar">
            <div className={styles.controls}>
                {/* Exit/Back Button (Training or Demo) */}
                {(isTraining || isDemoGuest) && (
                    <button
                        onClick={() => {
                            if (confirm('Deseja cancelar esta partida de treino? O progresso será perdido.')) {
                                localStorage.removeItem(TRAINING_KEY);
                                localStorage.removeItem('sueca_training_scores');
                                router.push(isDemoGuest ? '/' : '/dashboard');
                            }
                        }}
                        className="bg-black/40 hover:bg-black/60 text-white p-2 sm:px-4 sm:py-2 flex items-center gap-2 rounded-full sm:rounded-xl backdrop-blur-md border border-white/10 shadow-xl transition-colors"
                        aria-label="Sair da partida"
                    >
                        <ArrowLeft className="w-5 h-5" />
                        <span className="hidden sm:inline font-bold text-sm">Sair</span>
                    </button>
                )}

                {/* Exit/Back Button (Real Game waiting) */}
                {!isTraining && !isDemoGuest && gameState.status === 'waiting' && myPlayer && (
                    <button
                        disabled={!!connectionError || cancelling}
                        onClick={async () => {
                            if (!confirm('Deseja sair da mesa? O seu saldo será reembolsado.')) return;
                            const res = await leaveGame(gameState.id);
                            if (res?.error) {
                                alert(res.error);
                            } else {
                                router.push('/dashboard/play');
                            }
                        }}
                        className="bg-black/40 hover:bg-black/60 text-white p-2 sm:px-4 sm:py-2 flex items-center gap-2 rounded-full sm:rounded-xl backdrop-blur-md border border-white/10 shadow-xl transition-colors"
                        aria-label="Abandonar mesa"
                    >
                        <LogOut className="w-5 h-5 text-red-400" />
                        <span className="hidden sm:inline font-bold text-sm text-red-400">Abandonar Mesa</span>
                    </button>
                )}

                {/* Owner Cancel Controls */}
                {gameState.status === 'waiting' && currentUser?.id === game?.host_id && !isTraining && (
                    <button
                        onClick={handleCancelGame}
                        disabled={cancelling || !!connectionError}
                        className="bg-red-500/80 hover:bg-red-600 text-white p-2 sm:px-4 sm:py-2 rounded-full sm:rounded-xl text-sm font-bold flex items-center gap-2 backdrop-blur-md shadow-lg transition-colors border border-red-400"
                        aria-label="Cancelar mesa"
                    >
                        {cancelling ? <Clock className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4 sm:w-5 sm:h-5" />}
                        <span className="hidden sm:inline">Cancelar Mesa</span>
                    </button>
                )}

                {/* Chat Toggle Button */}
                <GameChatToggle
                    onClick={() => { setShowChat(true); setUnreadCount(0) }}
                    unreadCount={unreadCount}
                />
                {playing && <button type="button" className={styles.sound} onClick={toggleSound}
                    aria-label="Som da mesa" aria-pressed={!muted} title={muted ? 'Ativar som' : 'Silenciar'}>
                    {muted ? <VolumeX size={20} aria-hidden="true" /> : <Volume2 size={20} aria-hidden="true" />}
                </button>}
            </div>

            {playing && trickNumber > 1 && <LastTrick state={gameState} />}
            <ScoreBoard scoreA={scores.A} scoreB={scores.B} myTeam={myPlayer?.team || 'A'} />
            </header>

            {/* Chat Panels */}
            <GameChat
                showChat={showChat}
                setShowChat={setShowChat}
                messages={messages}
                newMessage={newMessage}
                setNewMessage={setNewMessage}
                onSendMessage={handleSendMessage}
                currentUsername={username}
                currentUserId={isTraining ? undefined : currentUser?.id}
                sending={sendingChat}
                error={chatError}
            />

            {connectionError && <p role="alert" className={styles.connection}>{connectionError}</p>}
            {!connectionError && playError?.turn === turnKey && <p role="alert" className={styles.connection}>{playError.message}</p>}

            <section className={styles.arena} aria-label="Mesa e jogadores">
                {renderSeat(pTop, 'Top', 2)}
                {renderSeat(pLeft, 'Left', 1)}
                {renderSeat(pRight, 'Right', 3)}
                <div className={styles.trick} role="group" aria-label="Vaza atual">
                    <div className={styles.tableMark}>
                        <Image src="/images/favicon.png" alt="" fill sizes="256px" loading="eager" className="object-contain" aria-hidden="true" />
                    </div>
                    {playing && trickNumber === 1 && !leadCard && gameState.trump_card && (
                        <TrumpAnimation trumpCard={gameState.trump_card} />
                    )}

                {/* Waiting State Overlay */}
                {gameState.status === 'waiting' && !isTraining && (
                    <div className={styles.tableOverlay}>
                        <User className="w-8 h-8 text-white/50 mb-2" />
                        <h3 className="text-white font-bold text-sm sm:text-base">Aguardando Jogadores</h3>
                        <p className="text-white/70 text-xs mt-1 mb-3">
                            {gameState.game_players?.length || 1}/4 na mesa
                        </p>
                        <button
                            onClick={handleShareLink}
                            className="bg-white/20 hover:bg-white/30 text-white px-3 py-1.5 rounded-full text-[11px] font-bold transition-colors shadow flex items-center gap-1.5 border border-white/20"
                        >
                            {shareCopied ? <><Check className="w-3.5 h-3.5 text-green-300" /> Link copiado!</> : <>🔗 Partilhar Mesa</>}
                        </button>
                        {!shareCopied && <p className="text-white/40 text-[10px] mt-1.5">Partilha com amigos externos</p>}
                    </div>
                )}

                {gameState.current_trick_cards.map(c => {
                    const player = gameState.game_players.find(p => p.user_id === c.player_id)
                    const relativePos = ((player?.position ?? 0) - myPos + 4) % 4
                    return <div key={c.card} className={styles.playedCard} data-seat={relativePos}>
                        <CardArt card={c.card} label={`${player?.profiles?.username || 'Jogador'}: ${cardLabel(c.card)}`} />
                    </div>
                })}
                </div>
            </section>

            <section className={styles.handDock} aria-label="A tua mão">
                <div className={styles.handHint} data-active={canPlay}>
                    {playing && <span className={styles.progress}>Vaza {trickNumber}/10</span>}
                    <div id="hand-instructions" role="status" aria-atomic="true">
                        <strong>{turnTitle}</strong>
                        <span>{handHint}</span>
                    </div>
                    {isMyTurn && !connectionError && !loading && (isTraining || serverClock) && (
                        <span className={styles.timer} data-urgent={turnTimeLeft <= 5} role="timer"
                            aria-label={`Tempo restante: ${turnTimeLeft} segundos`}>
                            <Clock size={14} aria-hidden="true" />{turnTimeLeft}s
                        </span>
                    )}
                </div>
                <div className={styles.handCards} role="group" aria-label="As tuas cartas" aria-describedby="hand-instructions">
                    {sortHand(myPlayer?.hand || []).map((card: string) => {
                        const legal = isValidMove(card, myPlayer?.hand ?? [], leadSuit)
                        return <button key={card} type="button" aria-label={`${cardLabel(card)}${legal ? '' : ', deves seguir o naipe'}`}
                            aria-pressed={selectedCard === card} disabled={!canPlay || !legal} onClick={() => handlePlayCard(card)}
                            onKeyDown={event => {
                                if (event.key === 'Escape') setSelection(null)
                                if (event.repeat && event.key === 'Enter') event.preventDefault()
                            }}
                            className={styles.handCard} data-legal={legal || !canPlay}>
                            <CardArt card={card} />
                        </button>
                    })}
                </div>
                <div className={styles.playerFooter}>
                    <div className={styles.self}>
                        <div className={styles.selfAvatar}>
                            {myPlayer?.profiles?.avatar_url ? <Image src={myPlayer.profiles.avatar_url} alt="" fill sizes="32px" className="object-cover" /> : <User className="w-5 h-5" aria-hidden="true" />}
                        </div>
                        <span className={styles.selfName}>{myPlayer?.profiles?.username || 'Você'}</span>
                    </div>
                    <TableRules training={isTraining} />
                    {trumpName && <div className={styles.trump}>
                        {gameState.trump_card ? <>
                            <button type="button" className={styles.trumpButton} aria-label={`Trunfo: ${cardLabel(gameState.trump_card)}`} aria-expanded={showTrumpExpanded}
                                onClick={() => setShowTrumpExpanded(prev => !prev)} onBlur={() => setShowTrumpExpanded(false)}
                                onKeyDown={event => { if (event.key === 'Escape') setShowTrumpExpanded(false) }}>
                                <span>Trunfo · {trumpName}</span><span className={styles.trumpMini}><CardArt card={gameState.trump_card} /></span>
                            </button>
                            {showTrumpExpanded && <div className={styles.trumpPopover}><CardArt card={gameState.trump_card} label={`Trunfo: ${cardLabel(gameState.trump_card)}`} /></div>}
                        </> : <span className={styles.trumpSuit}>Trunfo · {trumpName}</span>}
                    </div>}
                </div>
            </section>
            <p className={styles.beta}>{isTraining
                ? `Treino com bots · ${TURN_SECONDS} s por turno · Sem dinheiro real`
                : 'Teste gratuito · Sem dinheiro real · Saldos repostos a zero no lançamento'}</p>

            {/* Game Result Overlay */}
            {gameResult && (
                <GameResultOverlay
                    gameResult={gameResult}
                    myTeam={myPlayer?.team || 'A'}
                    stake={gameState.stake || 0}
                    isTraining={isTraining}
                    isDemoGuest={isDemoGuest}
                    gameId={gameState.id}
                    lastTrick={<LastTrick state={gameState} />}
                    onExit={() => {
                        localStorage.removeItem(TRAINING_KEY);
                        localStorage.removeItem('sueca_training_scores');
                        router.push(isDemoGuest ? '/' : '/dashboard');
                    }}
                    onNewGame={() => {
                        localStorage.removeItem(TRAINING_KEY);
                        localStorage.removeItem('sueca_training_scores');
                        if (isTraining) startTrainingGame()
                        else router.push('/dashboard/play')
                    }}
                    onRegister={() => router.push('/register')}
                />
            )}

            {/* Invite Friend Modal */}
            {showInviteModal && (
                <div className="fixed inset-0 z-[300] flex items-start sm:items-center justify-center p-4 overflow-y-auto">
                    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowInviteModal(false)} />
                    <div className="relative bg-card border border-border rounded-2xl shadow-2xl w-full max-w-sm p-5 my-auto max-h-[90dvh] overflow-y-auto">
                        <div className="flex items-center justify-between mb-1">
                            <h3 className="font-bold text-foreground text-base">Convidar Amigo</h3>
                            <button onClick={() => setShowInviteModal(false)} className="text-muted-foreground hover:text-foreground p-1 rounded-full hover:bg-muted transition-colors">
                                <X className="w-4 h-4" />
                            </button>
                        </div>
                        {inviteTeam && (
                            <p className="text-xs text-muted-foreground mb-4">
                                {inviteTeam === myPlayer?.team ? 'Vai jogar na tua equipa' : 'Vai jogar na equipa adversária'}
                            </p>
                        )}

                        {inviteFriends.length === 0 ? (
                            <p className="text-sm text-muted-foreground text-center py-6">Não tens amigos online para convidar.</p>
                        ) : (
                            <ul className="space-y-2 max-h-64 overflow-y-auto">
                                {inviteFriends.map(friend => (
                                    <li key={friend.id} className="flex items-center gap-3 p-2 rounded-xl hover:bg-muted transition-colors">
                                        <div className="w-9 h-9 rounded-full overflow-hidden bg-muted border border-border shrink-0">
                                            {friend.avatar_url ? (
                                                <Image src={friend.avatar_url} alt="" width={36} height={36} unoptimized className="w-full h-full object-cover" />
                                            ) : (
                                                <div className="w-full h-full flex items-center justify-center bg-primary/10 text-primary text-xs font-bold">
                                                    {friend.username.charAt(0).toUpperCase()}
                                                </div>
                                            )}
                                        </div>
                                        <span className="flex-1 text-sm font-medium text-foreground truncate">{friend.username}</span>
                                        <button
                                            onClick={() => handleSendInvite(friend.id)}
                                            disabled={!!inviteSent[friend.id]}
                                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${inviteSent[friend.id] ? 'bg-success/20 text-success cursor-default' : 'bg-accent text-accent-foreground hover:bg-accent/90'}`}
                                        >
                                            {inviteSent[friend.id] ? <><Check className="w-3.5 h-3.5" /> Enviado</> : <><UserPlus className="w-3.5 h-3.5" /> Convidar</>}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>
            )}

            {/* Game Cancelled Overlay */}
            {gameCancelled && (
                <div className="fixed inset-0 z-[500] flex items-start sm:items-center justify-center bg-black/80 backdrop-blur-md p-4 overflow-y-auto">
                    <div className="bg-card rounded-2xl p-8 text-center max-w-sm w-full my-auto max-h-[90dvh] overflow-y-auto shadow-2xl border border-border animate-in zoom-in-95 fade-in duration-300">
                        <div className="text-5xl mb-4">🚫</div>
                        <h2 className="text-xl font-bold text-foreground mb-2" role="status">
                            {annulled ? 'Partida anulada' : 'Mesa cancelada'}
                        </h2>
                        <p className="text-muted-foreground text-sm mb-3">
                            {annulled
                                ? 'A partida terminou sem vencedor. A entrada foi devolvida aos quatro jogadores.'
                                : 'A mesa foi cancelada ou expirou. Consulta a carteira para confirmar a devolução dos créditos de teste.'}
                        </p>
                        {!isTraining && !isDemoGuest && <Link href={annulled ? '/dashboard/history#interrupcoes' : '/dashboard/history'}
                            className="mb-3 inline-flex min-h-11 items-center text-sm font-bold underline underline-offset-4" prefetch={false}>
                            Ver histórico e créditos de teste
                        </Link>}
                        <button
                            onClick={() => router.push('/dashboard/play')}
                            className="w-full bg-accent text-accent-foreground py-3 rounded-xl font-bold hover:bg-accent/90 transition-colors"
                        >
                            Voltar ao Lobby
                        </button>
                    </div>
                </div>
            )}
        </div>
    )
}
