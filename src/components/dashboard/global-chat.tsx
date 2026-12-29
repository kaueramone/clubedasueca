'use client'

import { useState, useEffect, useRef, useEffectEvent } from 'react'
import { createClient } from '@/lib/supabase/client'
import { getGlobalMessages, sendGlobalMessage } from '@/features/global-chat/actions'
import { Send, Gamepad2, MessageSquare } from 'lucide-react'
import Image from 'next/image'
import { cn } from '@/lib/utils'
import { mergeFeed, publicAuthorLookup, type CommunityMessage } from './community-feed'
import { dashboardRecovery } from './dashboard-recovery'

const BOT_USER_ID = process.env.NEXT_PUBLIC_BOT_USER_ID ?? '00000000-0000-0000-0000-000000000001'

export function GlobalChat({
    currentUserId,
    currentUsername,
    currentAvatarUrl,
}: {
    currentUserId: string
    currentUsername: string
    currentAvatarUrl: string | null
}) {
    const [messages, setMessages] = useState<CommunityMessage[]>([])
    const [newMessage, setNewMessage] = useState('')
    const [sending, setSending] = useState(false)
    const messagesContainerRef = useRef<HTMLDivElement>(null)
    const [supabase] = useState(createClient)
    const [status, setStatus] = useState<'loading' | 'connected' | 'offline'>('loading')
    const [sendError, setSendError] = useState(false)

    const knownAuthor = useEffectEvent((id: string) => {
        if (id === currentUserId) return { username: currentUsername, avatar_url: currentAvatarUrl }
        return messages.find(message => message.user_id === id)
    })
    const displayedIds = useEffectEvent(() => new Set(messages.map(message => message.id)))

    useEffect(() => {
        const el = messagesContainerRef.current
        if (el) el.scrollTop = el.scrollHeight
    }, [messages])

    useEffect(() => {
        let disposed = false
        let generation = 0
        let authenticated = false
        let connected = false
        const recovery = dashboardRecovery(async current => {
            if (!authenticated) return
            const start = generation
            const displayed = displayedIds()
            const recent = await getGlobalMessages()
            if (!current() || start !== generation) return
            // Replace old rows with the authorised history, retaining only
            // inserts or send acknowledgements received during this read.
            setMessages(prev => mergeFeed(recent, prev.filter(row => !displayed.has(row.id))))
            setStatus(connected ? 'connected' : 'offline')
        }, () => setStatus('offline'))
        const lookup = publicAuthorLookup(async id => {
            const { data } = await supabase.from('public_profiles').select('username, avatar_url').eq('id', id).maybeSingle()
            return { username: data?.username || 'Jogador', avatar_url: data?.avatar_url || null }
        })
        const channel = supabase.channel('global-chat')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'global_messages' }, async ({ new: row }) => {
                if (disposed) return
                const current = generation
                const { id, user_id, content, created_at } = row
                if (typeof id !== 'string' || typeof user_id !== 'string' || typeof content !== 'string' ||
                    typeof created_at !== 'string' || !Number.isFinite(Date.parse(created_at))) return
                const author = knownAuthor(user_id) ?? await lookup(user_id).catch(() => null)
                if (disposed || generation !== current) return
                setMessages(prev => mergeFeed(prev, [{
                    id, user_id, content, created_at, game_count: 0,
                    username: author?.username || 'Jogador', avatar_url: author?.avatar_url || null,
                }]))
            })
        void supabase.auth.getSession().then(({ data }) => {
            if (disposed) return
            if (!data.session) {
                setStatus('offline')
                return
            }
            authenticated = true
            channel.subscribe(state => {
                if (disposed) return
                generation++
                connected = state === 'SUBSCRIBED'
                if (!connected) setStatus('offline')
                recovery.status(state)
            })
            recovery.waitForJoin()
        }).catch(() => {
            if (!disposed) setStatus('offline')
        })
        return () => {
            disposed = true
            recovery.close()
            void supabase.removeChannel(channel)
        }
    }, [supabase, currentUserId])

    async function handleSend(e: React.FormEvent) {
        e.preventDefault()
        const text = newMessage.trim()
        if (!text || sending || status !== 'connected') return

        setSending(true)
        setSendError(false)
        try {
            const result = await sendGlobalMessage(text)
            if (!result.success) {
                setSendError(true)
                return
            }
            setMessages(prev => mergeFeed(prev, [{
                id: result.id, content: text, created_at: result.created_at, user_id: currentUserId,
                username: currentUsername, avatar_url: currentAvatarUrl, game_count: 0,
            }]))
            setNewMessage('')
        } catch {
            setSendError(true)
        } finally {
            setSending(false)
        }
    }

    const formatTime = (ts: string) =>
        new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

    const isBot = (userId: string) => userId === BOT_USER_ID

    return (
        <div className="flex flex-col h-full bg-card rounded-2xl border border-border overflow-hidden shadow-sm">
            {/* Header */}
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-border bg-primary/5">
                <div className={cn('size-2 shrink-0 rounded-full', status === 'connected' ? 'bg-green-500' : 'bg-amber-400')} />
                <MessageSquare className="w-4 h-4 text-accent" />
                <h2 className="font-bold text-foreground text-sm">Chat da comunidade</h2>
                <span role="status" className="ml-auto text-xs text-muted-foreground font-medium">{status === 'connected' ? 'Últimas 10' : status === 'loading' ? 'A ligar…' : 'Indisponível'}</span>
            </div>

            {/* Messages */}
            <div ref={messagesContainerRef} className="flex-1 overflow-y-auto p-3 space-y-2.5 min-h-0">
                {messages.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full text-center py-6">
                        <MessageSquare className="w-8 h-8 text-muted-foreground/30 mb-2" />
                        <p className="text-sm text-muted-foreground">{status === 'loading' ? 'A carregar mensagens…' : status === 'offline' ? 'Actualize a página para voltar a tentar.' : 'Ainda não há mensagens.'}</p>
                    </div>
                ) : (
                    messages.map((msg) => {
                        const isMe = msg.user_id === currentUserId
                        const bot = isBot(msg.user_id)
                        return (
                            <div key={msg.id} className={cn("flex items-start gap-2", isMe && "flex-row-reverse")}>
                                {/* Avatar */}
                                <div className={cn(
                                    "shrink-0 w-8 h-8 rounded-full overflow-hidden border",
                                    bot ? "bg-[#0B1F1A] border-accent/40" : "bg-muted border-border"
                                )}>
                                    {bot ? (
                                        <Image src="/images/clubedasueca-fundoescuro-perfil.png" alt="Sueca Bot" width={32} height={32} className="object-cover w-full h-full p-0.5" />
                                    ) : msg.avatar_url ? (
                                        <Image src={msg.avatar_url} alt={msg.username} width={32} height={32} className="object-cover w-full h-full" />
                                    ) : (
                                        <div className="w-full h-full flex items-center justify-center text-xs font-bold bg-primary/10 text-primary">
                                            {msg.username.charAt(0).toUpperCase()}
                                        </div>
                                    )}
                                </div>

                                <div className={cn("flex flex-col gap-0.5 max-w-[75%] [overflow-wrap:anywhere]", isMe && "items-end")}>
                                    {/* Name + badges */}
                                    <div className={cn("flex items-center gap-1.5", isMe && "flex-row-reverse")}>
                                        <span className="text-[11px] font-bold text-foreground">
                                            {isMe ? 'Você' : msg.username}
                                        </span>
                                        {bot && (
                                            <span className="text-[9px] bg-accent/15 text-accent px-1.5 py-0.5 rounded-full font-semibold">IA</span>
                                        )}
                                        {msg.game_count > 0 && !bot && (
                                            <span className="flex items-center gap-0.5 text-[9px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full">
                                                <Gamepad2 className="w-2.5 h-2.5" />
                                                {msg.game_count}
                                            </span>
                                        )}
                                        <span className="text-[9px] text-muted-foreground">
                                            {formatTime(msg.created_at)}
                                        </span>
                                    </div>

                                    {/* Bubble */}
                                    <div className={cn(
                                        "px-3 py-1.5 rounded-2xl text-sm leading-snug shadow-sm",
                                        isMe
                                            ? "bg-primary text-primary-foreground rounded-tr-sm"
                                            : bot
                                                ? "bg-accent/10 text-foreground border border-accent/20 rounded-tl-sm"
                                                : "bg-muted text-foreground rounded-tl-sm"
                                    )}>
                                        {msg.content}
                                    </div>
                                </div>
                            </div>
                        )
                    })
                )}
            </div>

            {/* Input */}
            <form onSubmit={handleSend} className="p-3 pr-4 border-t border-border bg-background">
                <p className="mb-2 text-xs text-muted-foreground">Chat público com bot de IA. Evite dados pessoais.</p>
                {sendError && <p role="alert" className="mb-2 text-xs">Não foi possível confirmar o envio. Verifique o chat antes de tentar novamente.</p>}
                <div className="flex items-center gap-2">
                    <input
                        type="text"
                        aria-label="Mensagem para a comunidade"
                        readOnly={sending}
                        value={newMessage}
                        onChange={e => setNewMessage(e.target.value)}
                        placeholder="Escreva uma mensagem…"
                        maxLength={200}
                        className="flex-1 min-w-0 bg-muted border border-border text-foreground text-[16px] leading-tight rounded-full px-4 py-2 outline-none focus:ring-1 focus:ring-accent focus:border-accent transition-all placeholder:text-muted-foreground"
                    />
                    <button
                        type="submit"
                        aria-label={sending ? 'A enviar mensagem' : 'Enviar mensagem'}
                        aria-busy={sending}
                        disabled={!newMessage.trim() || sending || status !== 'connected'}
                        className="w-9 h-9 flex-none flex items-center justify-center bg-accent text-accent-foreground rounded-full hover:bg-accent/90 disabled:opacity-40 transition-colors shadow-sm"
                    >
                        <Send className="w-3.5 h-3.5" />
                    </button>
                </div>
            </form>
        </div>
    )
}
