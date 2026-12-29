"use server";

import { createClient } from "@/lib/supabase/server";
import { requireAdminMfa } from "@/lib/admin-mfa";
import { supportStatuses } from "./status";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const queueSize = 25;
const historySize = 50;

export type Ticket = {
  id: string;
  subject: string | null;
  status: string;
  game_id: string | null;
  agent_id: string | null;
};
export type DeskTicket = Ticket & {
  user_id: string;
  updated_at: string;
  user: { username: string | null } | null;
  agent: { username: string | null; role: string; is_banned: boolean | null } | null;
};
export type MessageCursor = { id: string; created_at: string | null };
export type SupportScope = "mine" | "desk";

async function reader(scope: SupportScope) {
  if (scope !== "mine" && scope !== "desk") throw new Error("Acesso inválido.");
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) throw new Error("Inicie sessão.");
  const account = await client.from("profiles").select("role,is_banned").eq("id", user.id).single();
  if (account.error || !account.data || account.data.is_banned ||
      (scope === "desk" && account.data.role !== "admin")) throw new Error("Sem permissão.");
  if (scope === "desk") await requireAdminMfa(client);
  return { client, id: user.id };
}

function offset(page: number) {
  if (!Number.isSafeInteger(page) || page < 0 || page > 100_000) throw new Error("Página inválida.");
  return page * queueSize;
}

async function names(client: Awaited<ReturnType<typeof createClient>>, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  if (!unique.length) return new Map<string, string>();
  const { data, error } = await client.from("public_profiles").select("id,username").in("id", unique);
  if (error) throw new Error("Não foi possível consultar os nomes.");
  return new Map<string, string>((data || []).map(p => [p.id, p.username]));
}

export async function mySupportPage(page: number) {
  const start = offset(page);
  const { client, id } = await reader("mine");
  const { data, error } = await client.from("live_conversations")
    .select("id,subject,status,game_id,agent_id").eq("user_id", id)
    .order("updated_at", { ascending: false }).order("id").range(start, start + queueSize);
  if (error || !data) throw new Error("Pedidos indisponíveis.");
  const rows: Ticket[] = data.slice(0, queueSize);
  const agents = await names(client, rows.map(row => row.agent_id));
  return {
    more: data.length > queueSize,
    rows: rows.map(({ agent_id, ...ticket }) => ({
      ...ticket, agent: agent_id ? agents.get(agent_id) : null,
    })),
  };
}

export async function deskPage(page: number, status: string, reference: string) {
  const start = offset(page);
  if (typeof status !== "string" || (status !== "all" && !Object.hasOwn(supportStatuses, status)) ||
      typeof reference !== "string" || (reference !== "" && !uuid.test(reference))) {
    throw new Error("Filtro inválido.");
  }
  const { client } = await reader("desk");
  let query = client.from("live_conversations").select(
    "id,user_id,status,subject,agent_id,game_id,updated_at,user:profiles!user_id(username),agent:profiles!agent_id(username,role,is_banned)",
  );
  if (status === "resolved") query = query.in("status", ["resolved", "closed"]);
  if (status === "waiting_agent") query = query.in("status", ["waiting_agent", "open"]);
  if (status === "active") query = query.eq("status", "active");
  if (reference) query = query.or(`id.eq.${reference},game_id.eq.${reference}`);
  const { data, error } = await query.order("updated_at", { ascending: false }).order("id")
    .range(start, start + queueSize).overrideTypes<DeskTicket[], { merge: false }>();
  if (error || !data) throw new Error("Fila indisponível.");
  return { rows: data.slice(0, queueSize), more: data.length > queueSize };
}

// Anchor older pages to the oldest row actually shown. New replies must not
// shift older messages to a different page. Preserve PostgreSQL microseconds.
export async function supportHistory(scope: SupportScope, id: string, before: MessageCursor | null) {
  if (typeof id !== "string" || !uuid.test(id) || (before !== null &&
      (!before || typeof before.id !== "string" || !uuid.test(before.id) ||
       (before.created_at !== null && (typeof before.created_at !== "string" || !timestamp.test(before.created_at)))))) {
    throw new Error("Referência inválida.");
  }
  const actor = await reader(scope);
  let ticket = actor.client.from("live_conversations").select("id").eq("id", id);
  if (scope === "mine") ticket = ticket.eq("user_id", actor.id);
  const access = await ticket.maybeSingle();
  if (access.error || !access.data) throw new Error("Pedido indisponível.");

  let query = actor.client.from("live_messages").select("id,message,is_bot,sender_id,created_at")
    .eq("conversation_id", id);
  if (before) {
    const time = before.created_at;
    query = time === null
      ? query.is("created_at", null).lt("id", before.id)
      : query.or(`created_at.lt.${time},and(created_at.eq.${time},id.lt.${before.id}),created_at.is.null`);
  }
  const { data, error } = await query.order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false }).limit(historySize + 1);
  if (error || !data) throw new Error("Mensagens indisponíveis.");
  const rows = data.slice(0, historySize).reverse();
  const senders = scope === "mine" ? await names(actor.client, rows.map(m => m.sender_id)) : null;
  const older: MessageCursor | null = data.length > historySize
    ? { id: rows[0].id, created_at: rows[0].created_at } : null;
  return {
    older,
    rows: rows.map(m => ({
      id: m.id as string, created_at: m.created_at as string | null,
      is_bot: !!m.is_bot, message: m.message as string,
      sender_id: scope === "desk" ? m.sender_id as string | null : null,
      sender: senders?.get(m.sender_id),
    })),
  };
}
