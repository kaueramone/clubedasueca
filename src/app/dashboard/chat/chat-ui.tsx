'use client'

import { useState, useEffect, useRef } from 'react'
import { Search, Send, UserPlus, Check, X, Menu, ArrowLeft, Loader2, MessageCircle } from 'lucide-react'
import { searchUsers, sendFriendRequest, acceptFriendRequest, rejectFriendRequest, getDirectMessages, sendDirectMessage } from './actions'
import Image from 'next/image'
import { createClient } from '@/lib/supabase/client'

import { dashboardRecovery } from '@/components/dashboard/dashboard-recovery'
import { compareMessages } from '@/components/dashboard/community-feed'

type PublicContact = { id: string; username: string; avatar_url: string | null; isSupport?: boolean }
type Invitation = PublicContact & { friendship_id: string }
type DirectMessage = { id: string; sender_id: string; receiver_id: string; content: string | null; created_at: string }

type ChatProps = {
    currentUser: { id: string; email?: string }
    contacts: PublicContact[]
    pendingRequests: Invitation[]
}

export default function ChatUI({ currentUser, contacts, pendingRequests: initialRequests }: ChatProps) {
    const [pendingRequests, setPendingRequests] = useState(initialRequests)
    const [activeContact, setActiveContact] = useState<PublicContact | null>(null)
    const [searchQuery, setSearchQuery] = useState('')
    const [searchResults, setSearchResults] = useState<PublicContact[]>([])
    const [isSearching, setIsSearching] = useState(false)
    const [isSidebarOpen, setIsSidebarOpen] = useState(true)

    // Search effect
    useEffect(() => {
        const timeout = setTimeout(async () => {
            if (searchQuery.length >= 3) {
                setIsSearching(true)
                const res = await searchUsers(searchQuery)
                setSearchResults(res || [])
                setIsSearching(false)
            } else {
                setSearchResults([])
            }
        }, 500)
        return () => clearTimeout(timeout)
    }, [searchQuery])

    const onAccept = async (reqId: string) => {
        const res = await acceptFriendRequest(reqId)
        if (res?.success) {
            window.location.reload() // Or update local state
        }
    }

    const onReject = async (reqId: string) => {
        const res = await rejectFriendRequest(reqId)
        if (res?.success) {
            setPendingRequests(prev => prev.filter(p => p.friendship_id !== reqId))
        }
    }

    const onAddFriend = async (userId: string) => {
        const res = await sendFriendRequest(userId)
        if (res?.error) {
            alert(res.error)
        } else {
            alert("Pedido de amizade enviado!")
            setQueryAndClose('')
        }
    }

    const setQueryAndClose = (val: string) => {
        setSearchQuery(val)
    }

    const selectContact = (c: PublicContact) => {
        setActiveContact(c)
        if (window.innerWidth < 1024) {
            setIsSidebarOpen(false)
        }
    }

    return (
        <div className="flex h-full w-full bg-[#f8fafc] dark:bg-[#0f172a] relative">

            {/* Sidebar (Contacts & Search) */}
            <div className={`absolute lg:relative z-20 w-full lg:w-80 h-full bg-white dark:bg-card border-r border-border transition-transform duration-300 flex flex-col ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}>

                {/* Search Bar */}
                <div className="p-4 border-b border-border space-y-4 shrink-0 bg-primary/5">
                    <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                        <MessageCircle className="w-5 h-5 text-accent" />
                        Mensagens
                    </h2>
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <input
                            type="text"
                            placeholder="Procurar amigos (mín. 3 letras)"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full pl-9 pr-4 py-2 bg-background border border-border focus:border-accent rounded-full text-base font-medium text-foreground placeholder:text-muted-foreground outline-none transition-colors"
                        />
                    </div>
                </div>

                {/* Sidebar Body */}
                <div className="flex-1 overflow-y-auto">

                    {/* Search Results */}
                    {searchQuery.length > 0 && (
                        <div className="p-2 border-b border-border bg-yellow-50 dark:bg-yellow-900/10">
                            <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 px-2">Resultados da Procura</h3>
                            {isSearching ? (
                                <div className="p-4 text-center text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin mx-auto" /></div>
                            ) : searchResults.length > 0 ? (
                                <ul className="space-y-1">
                                    {searchResults.map(u => (
                                        <li key={u.id} className="flex items-center justify-between p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-lg">
                                            <div className="flex items-center gap-3 overflow-hidden">
                                                <div className="w-8 h-8 rounded-full bg-gray-200 overflow-hidden shrink-0">
                                                    {u.avatar_url && <Image src={u.avatar_url} alt="A" width={32} height={32} className="object-cover w-full h-full" />}
                                                </div>
                                                <div className="flex flex-col min-w-0">
                                                    <span className="text-sm font-medium truncate text-foreground">{u.username}</span>
                                                    <span className="text-[10px] text-muted-foreground truncate">Alcunha pública</span>
                                                </div>
                                            </div>
                                            <button onClick={() => onAddFriend(u.id)} className="p-1.5 bg-accent/10 hover:bg-accent text-accent hover:text-white rounded-full transition-colors" title="Adicionar">
                                                <UserPlus className="w-4 h-4" />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="p-4 text-sm text-center text-muted-foreground">Nenhum utilizador encontrado.</p>
                            )}
                        </div>
                    )}

                    {/* Pending Requests */}
                    {!searchQuery && pendingRequests.length > 0 && (
                        <div className="p-2 border-b border-border bg-accent/5">
                            <h3 className="text-xs font-semibold text-accent uppercase tracking-wider mb-2 px-2">Pedidos Pendentes</h3>
                            <ul className="space-y-1">
                                {pendingRequests.map(p => (
                                    <li key={p.friendship_id} className="flex flex-col gap-2 p-3 bg-white dark:bg-secondary rounded-xl shadow-sm border border-border">
                                        <div className="flex items-center gap-3">
                                            <div className="w-10 h-10 rounded-full bg-muted overflow-hidden shrink-0">
                                                {p.avatar_url && <Image width={40} height={40} src={p.avatar_url} alt="" className="object-cover w-full h-full" />}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <p className="text-sm font-bold truncate text-primary">{p.username}</p>
                                                <p className="text-xs text-muted-foreground truncate">Quer ser teu amigo</p>
                                            </div>
                                        </div>
                                        <div className="flex gap-2">
                                            <button onClick={() => onAccept(p.friendship_id)} className="flex-1 flex items-center justify-center py-1.5 bg-green-500 hover:bg-green-600 text-white rounded-lg text-xs font-bold transition-colors"><Check className="w-3 h-3 mr-1" /> Aceitar</button>
                                            <button onClick={() => onReject(p.friendship_id)} className="flex-1 flex items-center justify-center py-1.5 bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 rounded-lg text-xs font-bold transition-colors"><X className="w-3 h-3 mr-1" /> Recusar</button>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {/* Contact List */}
                    {!searchQuery && (
                        <div className="p-2">
                            <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 px-2 mt-2">Mensagens Diretas</h3>
                            <ul className="space-y-1">
                                {contacts.map(c => (
                                    <li
                                        key={c.id}
                                        onClick={() => selectContact(c)}
                                        className={`flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-all ${activeContact?.id === c.id ? 'bg-primary/10 text-primary dark:text-white ring-1 ring-primary/20' : 'hover:bg-gray-100 dark:hover:bg-secondary'}`}
                                    >
                                        <div className="relative">
                                            <div className={`w-12 h-12 rounded-full overflow-hidden shrink-0 ${c.isSupport ? 'bg-accent p-1' : 'bg-gray-200'}`}>
                                                {c.avatar_url && <Image src={c.avatar_url} alt="A" width={48} height={48} className="object-contain w-full h-full rounded-full" />}
                                            </div>
                                            {c.isSupport && (
                                                <div className="absolute -bottom-1 -right-1 bg-white dark:bg-card rounded-full p-0.5 shadow-sm">
                                                    <div className="bg-green-500 w-3 h-3 rounded-full border-2 border-white dark:border-card"></div>
                                                </div>
                                            )}
                                        </div>

                                        <div className="flex-1 min-w-0">
                                            <h4 className={`text-sm font-bold truncate ${c.isSupport ? 'text-accent' : ''}`}>{c.username}</h4>
                                            <p className="text-xs text-muted-foreground truncate">{c.isSupport ? 'Apoio ao Cliente Oficial' : 'Tocar para conversar'}</p>
                                        </div>
                                    </li>
                                ))}
                                {contacts.length === 1 && (
                                    <p className="px-4 mt-6 text-sm text-muted-foreground text-center">Nenhum amigo adicionado.<br />Tente pesquisar!</p>
                                )}
                            </ul>
                        </div>
                    )}
                </div>
            </div>

            {/* Chat Area */}
            <div className="flex-1 flex flex-col w-full h-full bg-[#f8fafc] dark:bg-[#0f172a] relative z-10">

                {/* Mobile Header trigger */}
                <div className="lg:hidden p-4 bg-white dark:bg-card border-b border-border flex items-center gap-4 shrink-0 shadow-sm">
                    <button onClick={() => setIsSidebarOpen(!isSidebarOpen)} className="p-2 hover:bg-gray-100 dark:hover:bg-secondary rounded-full transition-colors">
                        {isSidebarOpen ? <ArrowLeft className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
                    </button>
                    {activeContact ? (
                        <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-full bg-gray-200 overflow-hidden shrink-0">
                                {activeContact.avatar_url && <Image src={activeContact.avatar_url} alt="A" width={40} height={40} className="object-cover w-full h-full" />}
                            </div>
                            <span className="font-bold">{activeContact.username}</span>
                        </div>
                    ) : (
                        <span className="font-bold text-gray-900 dark:text-white">Selecione um chat</span>
                    )}
                </div>

                {activeContact ? (
                    <>
                        {/* Chat Desktop Header */}
                        <div className="hidden lg:flex p-4 bg-white dark:bg-card border-b border-border items-center gap-4 shrink-0 shadow-sm">
                            <div className={`w-12 h-12 rounded-full overflow-hidden shrink-0 ${activeContact.isSupport ? 'bg-accent/20 p-1' : 'bg-gray-200'}`}>
                                {activeContact.avatar_url && <Image src={activeContact.avatar_url} alt="A" width={48} height={48} className="object-contain w-full h-full rounded-full" />}
                            </div>
                            <div>
                                <h3 className={`font-bold text-lg ${activeContact.isSupport ? 'text-accent' : ''}`}>{activeContact.username}</h3>
                                {activeContact.isSupport && <span className="text-xs font-semibold text-green-500 bg-green-50 dark:bg-green-900/20 px-2 py-0.5 rounded-sm">Oficial</span>}
                            </div>
                        </div>

                        <DirectConversation key={`${currentUser.id}:${activeContact.id}`} currentUserId={currentUser.id} contact={activeContact} />
                    </>
                ) : (
                    <div className="hidden lg:flex flex-col items-center justify-center h-full text-center p-8">
                        <div className="w-24 h-24 bg-accent/10 rounded-full flex items-center justify-center mb-6">
                            <MessageCircle className="w-12 h-12 text-accent opacity-50" />
                        </div>
                        <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">As suas conversas</h2>
                        <p className="text-muted-foreground max-w-sm">Partilhe risos, convide amigos para mesas e tire dúvidas diretamente com o nosso Suporte nativo.</p>
                    </div>
                )}

            </div>

        </div>
    )
}

function mergeMessages(history: DirectMessage[], received: DirectMessage[]) {
    const rows = new Map(history.map(message => [message.id, message]))
    for (const message of received) rows.set(message.id, message)
    return [...rows.values()].sort(compareMessages)
}

// A remount on each account/contact pair isolates drafts, replies and pending sends.
function DirectConversation({ currentUserId, contact }: { currentUserId: string; contact: PublicContact }) {
    const [messages, setMessages] = useState<DirectMessage[]>([])
    const [newMessage, setNewMessage] = useState('')
    const [isSending, setIsSending] = useState(false)
    const [loading, setLoading] = useState(true)
    const [readError, setReadError] = useState(false)
    const [sendError, setSendError] = useState(false)
    const refreshAfterSend = useRef<(() => void) | null>(null)
    const messagesEndRef = useRef<HTMLDivElement>(null)
    const contactId = contact.id
    const support = !!contact.isSupport

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ block: 'nearest' })
    }, [messages])

    useEffect(() => {
        let disposed = false
        let arrivals: DirectMessage[] | null = null
        const recovery = dashboardRecovery(async current => {
            arrivals = []
            try {
                const history: DirectMessage[] = await getDirectMessages(contactId)
                if (!current()) return
                const ownConversation = history.filter(message => support ||
                    (message.sender_id === contactId && message.receiver_id === currentUserId) ||
                    (message.sender_id === currentUserId && message.receiver_id === contactId))
                setMessages(mergeMessages(ownConversation, arrivals))
                setReadError(false)
            } finally {
                arrivals = null
                if (current()) setLoading(false)
            }
        }, () => setReadError(true))

        const supabase = createClient()
        const channel = support ? null : supabase.channel(`chat-${currentUserId}-${contactId}`)
            .on('postgres_changes', {
                event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `receiver_id=eq.${currentUserId}`,
            }, ({ new: row }) => {
                if (disposed || row.sender_id !== contactId || row.receiver_id !== currentUserId ||
                    typeof row.id !== 'string' || !row.id || !Number.isFinite(Date.parse(row.created_at))) return
                const message = row as DirectMessage
                arrivals?.push(message)
                setMessages(previous => mergeMessages(previous, [message]))
            }).subscribe(recovery.status)

        refreshAfterSend.current = () => { void recovery.refresh() }
        if (channel) recovery.waitForJoin()
        else void recovery.refresh()
        return () => {
            disposed = true
            refreshAfterSend.current = null
            recovery.close()
            if (channel) void supabase.removeChannel(channel)
        }
    }, [contactId, currentUserId, support])

    async function handleSendMessage(event: React.FormEvent) {
        event.preventDefault()
        const text = newMessage.trim()
        if (!text || isSending) return
        setIsSending(true)
        setSendError(false)
        try {
            const result = await sendDirectMessage(contactId, text)
            if (!result?.success) {
                setSendError(true)
                return
            }
            // The action returns no message ID. Use the canonical row, never a duplicate temporary one.
            setNewMessage('')
            refreshAfterSend.current?.()
        } catch {
            setSendError(true)
        } finally {
            setIsSending(false)
        }
    }

    return <>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            {loading && messages.length === 0 && (
                <div role="status" className="flex justify-center p-8">
                    <Loader2 className="size-6 motion-safe:animate-spin text-muted-foreground" />
                    <span className="sr-only">A carregar mensagens…</span>
                </div>
            )}
            {messages.map(message => {
                const mine = message.sender_id === currentUserId
                return (
                    <div key={message.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                        <div className={`max-w-[75%] rounded-2xl px-4 py-3 text-sm shadow-sm [overflow-wrap:anywhere] ${mine
                            ? 'rounded-br-none bg-primary text-primary-foreground'
                            : support
                                ? 'rounded-bl-none border border-accent/20 bg-accent/10 text-foreground'
                                : 'rounded-bl-none border border-border bg-muted text-foreground'}`}>
                            {message.content}
                        </div>
                    </div>
                )
            })}
            <div ref={messagesEndRef} />
        </div>
        <div className="shrink-0 border-t border-border bg-card p-4">
            {readError && <p role="alert" className="mb-2 text-sm">Não foi possível actualizar a conversa. Volte a abrir este contacto.</p>}
            {sendError && <p role="alert" className="mb-2 text-sm">Não foi possível confirmar o envio. Verifique a conversa antes de tentar novamente.</p>}
            <form onSubmit={handleSendMessage} className="mx-auto flex max-w-4xl items-center gap-2">
                <input type="text" readOnly={isSending} aria-label={`Mensagem para ${contact.username}`}
                    placeholder={support ? 'Escreva a sua dúvida para o suporte…' : 'Escreva a sua mensagem…'}
                    value={newMessage} onChange={event => setNewMessage(event.target.value)}
                    className="min-w-0 flex-1 rounded-xl border border-transparent bg-muted px-4 py-3 text-base font-semibold text-foreground outline-none placeholder:text-muted-foreground focus:border-accent" />
                <button type="submit" disabled={isSending || !newMessage.trim()} aria-label="Enviar mensagem"
                    className="shrink-0 rounded-xl bg-accent p-3 text-accent-foreground shadow-sm hover:bg-accent/90 disabled:opacity-50">
                    <Send className="size-5" />
                </button>
            </form>
        </div>
    </>
}
