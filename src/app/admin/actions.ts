"use server";

import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { revalidatePath } from "next/cache";
import { requireAdminMfa } from '@/lib/admin-mfa';

async function requireAdmin() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) throw new Error("Não autenticado");
  const { data: profile } = await client
    .from("profiles")
    .select("role, is_banned")
    .eq("id", user.id)
    .single();
  if (!profile || profile.role !== "admin" || profile.is_banned)
    throw new Error("Sem permissão");
  await requireAdminMfa(client);
  return client;
}

export async function getAdminStats() {
  await requireAdmin();
  const { data, error } = await createServiceClient().rpc("admin_demo_stats");
  const metric = (key: string): number | null =>
    !error && Number.isFinite(data?.[key]) ? data[key] : null;
  return {
    users: metric("users"),
    active: metric("active"),
    balance: metric("balance"),
    games: metric("games"),
    revenue: metric("revenue"),
    playing: metric("playing"),
    waiting: metric("waiting"),
  };
}

type SignalKind = "partners" | "opponents" | "rematch";
type GameReference = { game_id: string; opened_at: string; seats: number[] };
type FairPlaySignal = { kind: SignalKind; games: number; samples: GameReference[] };
type FairPlayReport = Record<SignalKind, number> & {
  from_at: string;
  as_of: string;
  reviewed: number;
  excluded: number;
  signals: FairPlaySignal[];
};

export async function getFairPlaySignals(): Promise<FairPlayReport | null> {
  await requireAdmin();
  const { data, error } = await createServiceClient().rpc("admin_fair_play_signals");
  if (error || !data || !Array.isArray(data.signals)) return null;

  // Allow-list the aggregate at this boundary too. Never pass through player data.
  const { from_at, as_of, reviewed, excluded, partners, opponents, rematch } = data;
  if (![from_at, as_of].every(date => Number.isFinite(Date.parse(date))) ||
      ![reviewed, excluded, partners, opponents, rematch].every(n => Number.isSafeInteger(n) && n >= 0)) return null;

  const signals: FairPlaySignal[] = [];
  for (const { kind, games, samples } of data.signals) {
    if (!["partners", "opponents", "rematch"].includes(kind) || !Number.isSafeInteger(games) || games < 5 ||
        !Array.isArray(samples) || !samples.length || samples.length > 5 || signals.length >= 60) return null;
    const references: GameReference[] = [];
    for (const { game_id, opened_at, seats } of samples) {
      if (typeof game_id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(game_id) ||
          !Number.isFinite(Date.parse(opened_at)) || !Array.isArray(seats) ||
          seats.length !== (kind === "rematch" ? 4 : 2) ||
          !seats.every(s => Number.isInteger(s) && s >= 1 && s <= 4)) return null;
      references.push({ game_id, opened_at, seats });
    }
    signals.push({ kind, games, samples: references });
  }
  return { from_at, as_of, reviewed, excluded, partners, opponents, rematch, signals };
}

export async function getUsers(page = 1, search = "") {
  const supabase = await requireAdmin();
  page = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const from = (page - 1) * 20;
  const to = from + 19;

  let query = supabase
    .from("profiles")
    .select("id, username, avatar_url, is_banned, role, wallets(balance)", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (search) {
    query = query.ilike("username", `%${search}%`);
  }

  const { data, count, error } = await query;

  if (error) throw error;
  return { users: data, total: count };
}

// Use the authenticated client so RLS and the atomic audit trigger see the
// initiating administrator. A stale UI must never reverse a concurrent change.
async function updateAccess(userId: string, operation: "promote" | "ban" | "unban") {
  const client = await requireAdmin();
  const patch = operation === "promote" ? { role: "admin" } : { is_banned: operation === "ban" };
  const query = client.from("profiles").update(patch).eq("id", userId);
  const guarded = operation === "promote"
    ? query.eq("role", "user").eq("is_banned", false)
    : query.eq("is_banned", operation === "unban");
  const { data, error } = await guarded.select("id").maybeSingle();
  if (error || !data) return { error: "Alteração recusada ou estado desatualizado. Verifique a conta." };
  revalidatePath("/admin/users");
  return { success: true };
}

export async function toggleBanUser(userId: string, currentStatus: boolean) {
  if (typeof currentStatus !== "boolean") return { error: "Estado inválido." };
  return updateAccess(userId, currentStatus ? "unban" : "ban");
}

export async function promoteToAdmin(userId: string) {
  return updateAccess(userId, "promote");
}

export async function getTransactions(page = 1) {
  const supabase = await requireAdmin();
  const { data, error } = await supabase
    .from("transactions")
    .select(
      `
            *,
            wallet:wallets(
                user:profiles(username)
            )
        `,
    )
    .order("created_at", { ascending: false })
    .range(
      (Math.max(1, Math.floor(page) || 1) - 1) * 50,
      Math.max(1, Math.floor(page) || 1) * 50 - 1,
    );

  if (error) throw error;
  return data;
}

export async function getAuditLogs(page = 1) {
  const supabase = await requireAdmin();
  page = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const from = (page - 1) * 50;
  const to = from + 49;

  const { data, error, count } = await supabase
    .from("audit_logs")
    .select(
      `
            *,
            profile:profiles(username)
        `,
      { count: "exact" },
    )
    .order("created_at", { ascending: false })
    .range(from, to);

  if (error) throw error;
  return { logs: data, total: count };
}
