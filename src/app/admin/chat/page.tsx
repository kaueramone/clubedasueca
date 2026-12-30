"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import {
  sendChatMessage,
  adminUpdateConversationStatus,
} from "@/features/chat/actions";
import { MessageSquare, Send } from "lucide-react";
import Link from "next/link";
import { supportStatuses, supportStatus, type SupportStatus } from "@/features/chat/status";
import { createClient } from "@/lib/supabase/client";

import { deskPage, type DeskTicket as Conversation } from "@/features/chat/support-pages";
import { SupportHistory, TicketPages } from "@/features/chat/support-history";

export default function AdminChatPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");

  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [revision, setRevision] = useState(0);
  const [reference, setReference] = useState("");
  const [draftReference, setDraftReference] = useState("");
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [newMessage, setNewMessage] = useState("");

  const selectedIdRef = useRef<string | undefined>(undefined);
  const queueVersion = useRef(0);
  const [supabase] = useState(createClient);
  const needsReassignment = Boolean(activeConv?.agent_id && activeConv.agent &&
    (activeConv.agent.is_banned || activeConv.agent.role !== "admin"));


  function changeView(nextPage: number, status: string, search: string) {
    const value = search.trim();
    if (value && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) {
      setError("Indique a referência completa do pedido ou da mesa.");
      return;
    }
    setError("");
    if (nextPage === page && status === filter && value === reference) return;
    setLoading(true);
    selectedIdRef.current = undefined;
    setActiveConv(null);
    setNewMessage("");
    setPage(nextPage);
    setFilter(status);
    setReference(value);
  }

  const loadConversations = useCallback((signal?: AbortSignal) => {
    const version = ++queueVersion.current;
    const stale = () => signal?.aborted || version !== queueVersion.current;
    return deskPage(page, filter, reference).then(res => {
      if (stale()) return;
      setConversations(res.rows);
      setMore(res.more);
      setActiveConv(current => res.rows.find(conv => conv.id === current?.id) || current);
    }).catch(() => {
      if (stale()) return;
      selectedIdRef.current = undefined;
      setActiveConv(null);
      setConversations([]);
      setMore(false);
      setNewMessage("");
      setError("Não foi possível confirmar o acesso ao apoio.");
    }).finally(() => {
      if (!stale()) setLoading(false);
    });
  }, [filter, page, reference]);

  useEffect(() => {
    const request = new AbortController();
    void loadConversations(request.signal);
    const channel = supabase.channel("support_desk_status")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "live_conversations" }, (payload) => {
        if (request.signal.aborted) return;
        setActiveConv((current) => current && current.id === payload.new.id ? {
          ...current, ...payload.new,
          agent: current.agent_id === payload.new.agent_id ? current.agent : null,
        } : current);
        void loadConversations(request.signal);
      }).subscribe();
    const timer = setInterval(() => { if (!document.hidden) void loadConversations(request.signal); }, 10000);
    return () => { request.abort(); clearInterval(timer); void supabase.removeChannel(channel); };
  }, [loadConversations, supabase]);

  function openConversation(conv: Conversation) {
    if (selectedIdRef.current === conv.id) return;
    selectedIdRef.current = conv.id;
    setError("");
    setNewMessage("");
    setActiveConv(conv);
  }

  async function handleStatusChange(status: SupportStatus) {
    if (!activeConv || updatingStatus || sending) return;
    const id = activeConv.id;
    setUpdatingStatus(true);
    setError("");
    try {
      const result = await adminUpdateConversationStatus(id, status);
      if (result.error) { setError(result.error); return; }
      setActiveConv((current) => current?.id === id ? {
        ...current, ...result.conversation,
        agent: current.agent_id === result.conversation.agent_id ? current.agent : null,
      } : current);
      await loadConversations();
      setRevision(n => n + 1);
    } catch {
      setError("Não foi possível alterar o estado do pedido.");
    } finally { setUpdatingStatus(false); }
  }

  async function handleSendMessage(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!newMessage.trim() || !activeConv || sending || updatingStatus || needsReassignment) return;
    setSending(true);
    setError("");
    try {
      const result = await sendChatMessage(activeConv.id, newMessage);
      if (result.error) {
        setError(result.error);
        return;
      }
      if (selectedIdRef.current === activeConv.id) setNewMessage("");
      setActiveConv((current) => current?.id === activeConv.id ? { ...current, status: result.status || current.status } : current);
      setRevision(n => n + 1);
      await loadConversations();
    } catch {
      setError("Envio não confirmado. Consulte o histórico antes de repetir.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="min-h-[32rem] bg-background flex flex-col md:flex-row h-[100dvh]">
      {error && (
        <p
          role="alert"
          className="fixed top-4 left-4 right-4 z-50 bg-red-950 text-white rounded p-3"
        >
          {error}
          <button type="button" className="ml-3 underline" onClick={() => setError("")}>Fechar aviso</button>
        </p>
      )}
      {/* Sidebar (Conversations List) */}
      <div className={`w-full md:w-72 xl:w-96 bg-card border-r border-border ${activeConv ? "hidden md:flex" : "flex"} flex-col h-full shrink-0`}>
        <div className="p-4 border-b border-border">
          <Link
            href="/admin"
            className="text-sm text-accent hover:underline mb-2 inline-block"
          >
            ← Visão geral
          </Link>
          <h1 className="text-xl font-bold flex items-center gap-2 text-primary">
            <MessageSquare className="w-5 h-5 text-primary" /> Chat de apoio
          </h1>

          <select
            aria-label="Filtrar por estado"
            disabled={sending || updatingStatus}
            value={filter}
            onChange={(e) => changeView(0, e.target.value, reference)}
            className="mt-4 w-full rounded-xl border border-border bg-background text-foreground p-2 text-sm font-medium"
          >
            <option value="all">Todas as conversas</option>
            {Object.entries(supportStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <form onSubmit={event => {
            event.preventDefault();
            changeView(0, filter, draftReference);
          }} className="mt-3 space-y-2">
            <label htmlFor="support-reference" className="text-sm">Referência completa do pedido ou da mesa</label>
            <input id="support-reference" value={draftReference} type="search" autoComplete="off"
              onChange={event => setDraftReference(event.target.value)} disabled={sending || updatingStatus}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" />
            <div className="flex flex-wrap gap-3 text-sm">
              <button type="submit" className="min-h-11 rounded-lg bg-primary px-4 font-bold text-primary-foreground" disabled={sending || updatingStatus}>Procurar</button>
              {(draftReference || reference) && <button type="button" className="min-h-11 underline" disabled={sending || updatingStatus}
                onClick={() => { setDraftReference(""); changeView(0, filter, ""); }}>Limpar pesquisa</button>}
            </div>
            {reference && <p className="text-xs break-all">Filtro activo · {reference}</p>}
          </form>
        </div>
        <TicketPages page={page} more={more} disabled={loading || sending || updatingStatus}
          change={next => changeView(next, filter, reference)} />

        <div className="flex-1 overflow-y-auto w-full">
          {loading ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              A carregar...
            </div>
          ) : conversations.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              Nenhuma conversa encontrada.
            </div>
          ) : (
            <div className="divide-y">
              {conversations.map((conv) => (
                <button
                  key={conv.id}
                  disabled={sending || updatingStatus}
                  onClick={() => openConversation(conv)}
                  className={`w-full text-left p-4 hover:bg-muted/30 transition-colors flex flex-col select-none ${activeConv?.id === conv.id ? "bg-muted border-l-4 border-primary" : "border-l-4 border-transparent"}`}
                >
                  <div className="flex justify-between items-start w-full mb-1">
                    <span className="font-bold text-sm text-foreground truncate">
                      {conv.user?.username || "Jogador"}
                    </span>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {new Date(conv.updated_at).toLocaleTimeString("pt-MZ", {
                        timeZone: "Africa/Maputo",
                        hour: "2-digit",
                        minute: "2-digit",
                      })} · Maputo
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate">{conv.subject}</p>
                  <p className="text-xs break-all my-2">Pedido {conv.id}</p>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                        conv.status === "waiting_agent"
                          ? "bg-red-500/10 text-red-400"
                          : conv.status === "active"
                            ? "bg-success/10 text-success"
                            : conv.status === "resolved"
                              ? "bg-muted text-muted-foreground"
                              : "bg-yellow-500/10 text-yellow-500"
                      }`}
                    >
                      {supportStatuses[supportStatus(conv.status)]}
                    </span>
                    {conv.agent && (
                      <span className="text-[10px] text-muted-foreground font-medium bg-muted px-2 py-0.5 rounded-full">
                        {conv.agent.username}
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main Chat Area */}
      <div className={`min-w-0 flex-1 ${activeConv ? "flex" : "hidden md:flex"} flex-col h-full bg-card relative`}>
        {activeConv ? (
          <>
            {/* Chat Header */}
            <button type="button" className="px-4 min-h-11 text-left underline md:hidden" disabled={sending || updatingStatus}
              onClick={() => { selectedIdRef.current = undefined; setActiveConv(null); setNewMessage(""); }}>
              ← Voltar aos pedidos
            </button>
            <div className="p-3 border-b border-border bg-card flex flex-wrap gap-2 justify-between items-center shrink-0">
              <div className="min-w-0 flex-1 basis-44">
                <h2 className="font-bold text-lg text-foreground">
                  {activeConv.user?.username || "Jogador"}
                </h2>
                <p className="text-sm break-words">{activeConv.subject}</p>
                <p className="text-xs break-all">Pedido {activeConv.id}</p>
              </div>

              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Estado do chamado
                <select
                  aria-label="Estado do chamado"
                  value={supportStatus(activeConv.status)}
                  disabled={updatingStatus || sending || needsReassignment}
                  onChange={(e) => void handleStatusChange(e.target.value as SupportStatus)}
                  className="rounded-lg border border-border bg-background text-foreground px-3 py-2 text-sm disabled:opacity-50"
                >
                  {Object.entries(supportStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            </div>

            {activeConv.game_id && (
              <p className="px-4 py-2 text-xs bg-muted break-all">
                Participação confirmada · Mesa {activeConv.game_id}
              </p>
            )}
            {needsReassignment && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-muted text-sm">
                <p>O responsável anterior já não tem acesso ao apoio.</p>
                <button type="button" disabled={updatingStatus || sending}
                  onClick={() => void handleStatusChange("active")}
                  className="min-h-11 rounded-lg bg-primary px-4 font-bold text-primary-foreground disabled:opacity-60">
                  Assumir pedido
                </button>
              </div>
            )}

            <SupportHistory key={activeConv.id} id={activeConv.id} ownerId={activeConv.user_id} scope="desk" revision={revision}>
            {/* Input Area */}
            <div className="p-4 bg-card border-t border-border shrink-0">
              {supportStatus(activeConv.status) === "resolved" && <p className="text-xs text-muted-foreground mb-2">Pode continuar a responder. Uma nova mensagem reabre o chamado.</p>}
              <form onSubmit={handleSendMessage} className="flex gap-3">
                <input
                  aria-label="Resposta ao utilizador"
                  type="text" maxLength={4000} value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  placeholder="Escreva a resposta para o utilizador..."
                  className="min-w-0 flex-1 rounded-xl border border-border bg-background text-foreground px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <button type="submit" disabled={sending || updatingStatus || !newMessage.trim() || needsReassignment}
                  className="px-4 rounded-xl bg-primary text-white font-bold flex items-center gap-2 hover:bg-primary/90 disabled:opacity-50 transition-colors">
                  {sending ? "A enviar…" : "Enviar"} <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
            </SupportHistory>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground/70">
            <MessageSquare className="w-16 h-16 mb-4 text-muted-foreground/30" />
            <p className="text-lg font-medium">
              Selecione uma conversa para iniciar o atendimento
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
