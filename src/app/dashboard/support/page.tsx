"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  startConversation,
  sendChatMessage,
} from "@/features/chat/actions";

import { supportStatuses, supportStatus } from "@/features/chat/status";

import { mySupportPage } from "@/features/chat/support-pages";
import { SupportHistory, TicketPages } from "@/features/chat/support-history";

type Page = Awaited<ReturnType<typeof mySupportPage>>;

export default function SupportPage() {
  const ref = useSearchParams().get("mesa") ?? "";
  const table = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(ref) ? ref : null;
  const [tickets, setTickets] = useState<Page | null>(null);
  const [active, setActive] = useState("");
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [listError, setListError] = useState(false);

  useEffect(() => {
    let activeRead = true;
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const result = await mySupportPage(page);
        if (!activeRead) return;
        setListError(false);
        setTickets(result);
      } catch {
        if (!activeRead) return;
        setListError(true);
        setTickets(null);
      } finally { loading = false; }
    };
    void load();
    const timer = active ? window.setInterval(() => { if (!document.hidden) void load(); }, 10000) : undefined;
    return () => { activeRead = false; window.clearInterval(timer); };
  }, [page, active, revision]);

  useEffect(() => {
    if (active) document.getElementById("open-ticket")?.focus();
  }, [active]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setNotice("");
    try {
      const result = await startConversation(
        String(data.get("subject")),
        String(data.get("message")),
        table,
      );
      if (result.error) setNotice(result.error);
      else {
        setNotice(
          "Pedido registado: " +
            result.conversationId +
            ". Acompanhe a resposta abaixo.",
        );
        setActive(result.conversationId || "");
        setPage(0);
        setRevision(n => n + 1);
        form.reset();
      }
    } catch {
      setNotice(
        "Não foi possível confirmar o pedido. Atualize a lista antes de tentar novamente.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function reply(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    try {
      const r = await sendChatMessage(active, String(data.get("reply")));
      if (r.error) setNotice(r.error);
      else {
        form.reset();
        setPage(0);
        setRevision(n => n + 1);
        setNotice("Mensagem registada.");
      }
    } catch {
      setNotice(
        "Não foi possível confirmar o envio. Consulte as mensagens antes de repetir.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <h1 className="text-3xl font-bold">Suporte</h1>
      <p>
        Abra um pedido e acompanhe a resposta aqui. Durante o beta, o
        atendimento não tem horário ou prazo garantido. Não envie o BI, fotografias
        de documentos, códigos do autenticador, PIN ou dados financeiros.
      </p>
      <p className="text-sm text-muted-foreground">
        A <Link href="/p/kyc" className="underline" prefetch={false}>verificação de identidade</Link> é
        feita no Perfil com o segundo factor confirmado. Na avaliação, use apenas dados e imagens fictícios.
      </p>
      {notice && (
        <p role="status" className="rounded border border-accent p-3">
          {notice}
        </p>
      )}
      <form
        key={table}
        onSubmit={submit}
        className="space-y-3 rounded-xl bg-card border border-border p-5"
      >
        {table && <p className="mb-3 text-sm text-muted-foreground">
          Descreva o que aconteceu, a vaza e a posição do jogador. Pode comunicar conluio, uso de assistência externa ou um erro no resultado. Só a equipa de apoio recebe o pedido.
          <span className="mt-1 block break-all">Mesa a confirmar · {table}</span>
          <Link className="block mt-2 underline" href="/dashboard/support">Abrir pedido geral sem associar uma mesa</Link>
        </p>}
        <label htmlFor="subject">Assunto</label>
        <input
          id="subject"
          name="subject"
          defaultValue={table ? `Integridade do jogo · Mesa ${table}` : ""}
          required
          maxLength={150}
          className="block w-full bg-background border border-border rounded p-3"
        />
        <label htmlFor="message">Mensagem</label>
        <textarea
          id="message"
          name="message"
          required
          maxLength={4000}
          className="block w-full bg-background border border-border rounded p-3"
        />
        <button
          disabled={busy}
          className="bg-accent text-accent-foreground font-bold rounded p-3 disabled:opacity-50"
        >
          {busy ? "A enviar…" : "Abrir pedido"}
        </button>
      </form>
      <h2 className="text-xl font-bold">Os meus pedidos</h2>
      <button
        onClick={() => setRevision(n => n + 1)}
        className="underline"
      >
        Atualizar lista
      </button>
      {listError ? <p role="alert">Não foi possível carregar os pedidos.</p>
        : !tickets ? <p role="status">A carregar pedidos…</p>
        : !tickets.rows.length && <p>Sem pedidos nesta página.</p>}
      <TicketPages page={page} more={!!tickets?.more} disabled={busy || (!tickets && !listError)}
        change={next => { setActive(""); setTickets(null); setPage(next); }} />
      {tickets?.rows.map((t) => (
        <button
          key={t.id}
          disabled={busy}
          onClick={() => {
            if (t.id === active) return;
            setNotice("");
            setActive(t.id);
          }}
          aria-pressed={t.id === active}
          className="block text-left w-full break-words border border-border aria-pressed:border-accent rounded p-3"
        >
          <strong>{t.subject}</strong>
          {t.game_id && <span className="block text-xs break-all">Participação confirmada · Mesa {t.game_id}</span>}
          <br />
          <span className="text-sm break-all">
            {t.id} · {supportStatuses[supportStatus(t.status)]} · Responsável:{" "}
            {t.agent || "A atribuir"}
          </span>
        </button>
      ))}
      {active && (
        <section className="space-y-3">
          <h2 id="open-ticket" tabIndex={-1} className="font-bold break-all">Pedido {active}</h2>
          <SupportHistory key={active} id={active} scope="mine" revision={revision}>
          <form key={active} onSubmit={reply} className="space-y-3">
            <label htmlFor="reply">
              Nova mensagem (também pode responder a pedidos resolvidos)
            </label>
            <textarea
              id="reply"
              name="reply"
              required
              maxLength={4000}
              className="w-full rounded bg-card border border-border p-3"
            />
            <button
              disabled={busy}
              className="bg-accent text-accent-foreground font-bold rounded p-3 disabled:opacity-50"
            >
              Enviar à equipa
            </button>
          </form>
          </SupportHistory>
        </section>
      )}
    </div>
  );
}
