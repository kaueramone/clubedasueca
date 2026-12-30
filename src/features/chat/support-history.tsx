"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { supportHistory, type MessageCursor, type SupportScope } from "./support-pages";

const button = "min-h-11 px-2 underline disabled:opacity-40";

export function TicketPages({ page, more, disabled, change }: {
  page: number; more: boolean; disabled: boolean; change: (page: number) => void;
}) {
  if (!page && !more) return null;
  return <nav aria-label="Páginas de pedidos" className="flex items-center justify-between gap-1 px-2 text-sm">
    <button className={button} disabled={disabled || !page} onClick={() => change(page - 1)}>Anterior</button>
    <span>Página {page + 1}</span>
    <button className={button} disabled={disabled || !more} onClick={() => change(page + 1)}>Seguinte</button>
  </nav>;
}

type History = Awaited<ReturnType<typeof supportHistory>>;

// Each ticket mounts its own thread. A response for the last ticket cannot
// populate the next one, even when the previous request finishes late.
export function SupportHistory({ id, scope, ownerId, revision, children }: {
  id: string; scope: SupportScope; ownerId?: string; revision: number; children: ReactNode;
}) {
  const [history, setHistory] = useState<History | null>(null);
  const [failed, setFailed] = useState(false);
  const [pages, setPages] = useState<MessageCursor[]>([]);
  const [refresh, setRefresh] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const before = pages.at(-1) ?? null;
  const desk = scope === "desk";

  useEffect(() => {
    let active = true;
    let busy = false;
    async function read() {
      if (busy) return;
      busy = true;
      try {
        const page = await supportHistory(scope, id, before);
        if (active) { setFailed(false); setHistory(page); }
      } catch {
        if (active) { setFailed(true); setHistory(null); }
      } finally { busy = false; }
    }
    void read();
    const timer = window.setInterval(() => { if (!document.hidden) void read(); }, 10_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [scope, id, before, revision, refresh]);

  useEffect(() => {
    if (!desk || before) return;
    const client = createClient();
    const channel = client.channel(`admin_chat_${id}`).on("postgres_changes", {
      event: "INSERT", schema: "public", table: "live_messages", filter: `conversation_id=eq.${id}`,
    }, () => setRefresh(n => n + 1)).subscribe();
    return () => { void client.removeChannel(channel); };
  }, [desk, id, before]);

  const last = history?.rows.at(-1)?.id;
  useEffect(() => {
    if (desk && scroll.current) scroll.current.scrollTop = before ? 0 : scroll.current.scrollHeight;
  }, [desk, before, last]);

  function change(cursors: MessageCursor[]) {
    setHistory(null);
    setFailed(false);
    setPages(cursors);
  }

  return <>
    <div ref={scroll} className={desk ? "flex-1 overflow-y-auto p-4 space-y-4" : "space-y-3"}>
      {(before || history?.older) && (
        <nav className="flex flex-wrap items-center justify-between gap-1 text-sm" aria-label="Histórico do pedido">
          {history?.older && <button className={button} onClick={() => change([...pages, history.older!])}>Mensagens anteriores</button>}
          {before && <button className={button} onClick={() => change(pages.slice(0, -1))}>Mais recentes</button>}
        </nav>
      )}
      {failed ? <p role="alert">Não foi possível consultar estas mensagens. <button className={button} onClick={() => setRefresh(n => n + 1)}>Tentar novamente</button></p>
        : !history && <p role="status">A carregar mensagens…</p>}
      {history?.rows.map(m => {
        const agent = desk && !m.is_bot && m.sender_id !== ownerId;
        const author = m.is_bot ? "Resposta automática" : desk ? (agent ? "Apoio" : "Jogador") : m.sender || "Participante";
        return <div key={m.id} className={`rounded-xl border border-border p-3 break-words ${agent ? "ml-auto max-w-[85%] bg-primary text-primary-foreground" : desk ? "max-w-[85%] bg-muted" : "bg-card"}`}>
          <p className="text-xs font-medium mb-1">
            {author}
            {m.created_at && <time dateTime={m.created_at}> · {new Date(m.created_at).toLocaleString("pt-MZ", {
              dateStyle: "short", timeStyle: "medium", timeZone: "Africa/Maputo",
            })} · Maputo</time>}
          </p>
          <p className="whitespace-pre-wrap">{m.message}</p>
        </div>;
      })}
    </div>
    {before && <button className={button} onClick={() => change([])}>Voltar às últimas mensagens para responder</button>}
    <fieldset className="min-w-0" disabled={!history || !!before} hidden={!!before}>{children}</fieldset>
  </>;
}
