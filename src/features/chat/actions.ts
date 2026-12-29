"use server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { revalidatePath } from "next/cache";
import { getBotResponse } from "./bot-responses";
import { supportStatuses, type SupportStatus } from "./status";
import { hasAdminMfa, requireAdminMfa } from '@/lib/admin-mfa';

async function context(admin = false) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Não autenticado");
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_banned")
    .eq("id", user.id)
    .single();
  if (!profile || profile.is_banned || (admin && profile.role !== "admin"))
    throw new Error("Sem permissão");
  if (admin) await requireAdminMfa(supabase);
  const isAdmin = profile.role === "admin" && await hasAdminMfa(supabase);
  return { supabase, user, isAdmin };
}

export async function getUserConversations() {
  const { supabase, user } = await context();
  const { data, error } = await supabase
    .from("live_conversations")
    .select("*")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(100);
  if (error) return { error: "Não foi possível carregar os pedidos." };
  const ids = (data || []).map((c) => c.agent_id).filter(Boolean);
  const { data: agents } = ids.length
    ? await supabase
        .from("public_profiles")
        .select("id, username, avatar_url")
        .in("id", ids)
    : { data: [] };
  return {
    conversations: (data || []).map((c) => ({
      ...c,
      agent: agents?.find((a) => a.id === c.agent_id) || null,
    })),
  };
}

export async function startConversation(
  subject: string,
  initialMessage: string,
  gameId?: string | null,
) {
  const { supabase } = await context();
  if (
    !subject.trim() ||
    subject.length > 150 ||
    !initialMessage.trim() ||
    initialMessage.length > 4000
  )
    return {
      error:
        "Indique um assunto (até 150 caracteres) e uma mensagem (até 4000).",
    };
  const fields = { p_subject: subject.trim(), p_message: initialMessage.trim() };
  const { data: conversationId, error } = gameId == null
    ? await supabase.rpc("create_support_ticket", fields)
    : await supabase.rpc("create_game_support_ticket", { ...fields, p_game_id: gameId });
  if (gameId != null && error?.code === "42501")
    return { error: "Não foi possível confirmar a sua participação nessa mesa. Confirme a referência ou abra um pedido geral." };
  if (error || !conversationId)
    return { error: "Não foi possível registar o pedido. Tente novamente." };
  // The ticket is already durably queued. FAQ completion is awaited, never fire-and-forget.
  const reply = gameId == null ? getBotResponse(initialMessage) : null;
  if (reply) {
    try {
      const { error: botError } = await createServiceClient()
        .from("live_messages")
        .insert({
          conversation_id: conversationId,
          is_bot: true,
          message: reply,
        });
      if (botError)
        console.error("[SUPPORT_FAQ] Reply unavailable; ticket remains queued");
    } catch {
      console.error("[SUPPORT_FAQ] Reply unavailable; ticket remains queued");
    }
  }
  revalidatePath("/dashboard/support");
  revalidatePath("/admin/chat");
  return { success: true, conversationId: String(conversationId) };
}

export async function sendChatMessage(conversationId: string, message: string): Promise<{ error?: string; success?: boolean; status?: string }> {
  const { supabase, user, isAdmin } = await context();
  if (!message.trim() || message.length > 4000)
    return { error: "A mensagem deve ter entre 1 e 4000 caracteres." };
  const { data: conv } = await supabase
    .from("live_conversations")
    .select("user_id, status")
    .eq("id", conversationId)
    .single();
  if (!conv || (!isAdmin && conv.user_id !== user.id))
    return { error: "Conversa indisponível." };
  const { error } = await supabase.rpc("append_support_message", {
    p_conversation_id: conversationId,
    p_message: message.trim(),
  });
  if (error) return { error: "Não foi possível enviar a mensagem." };
  revalidatePath("/dashboard/support");
  revalidatePath("/admin/chat");
  return { success: true, status: isAdmin && conv.user_id !== user.id ? "active" : "waiting_agent" };
}

export async function getChatMessages(conversationId: string) {
  const { supabase } = await context();
  const { data, error } = await supabase
    .from("live_messages")
    .select("*")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })
    .limit(1000);
  if (error) return { error: "Não foi possível carregar as mensagens." };
  const ids = (data || []).map((m) => m.sender_id).filter(Boolean);
  const { data: profiles } = ids.length
    ? await supabase
        .from("public_profiles")
        .select("id, username, avatar_url")
        .in("id", ids)
    : { data: [] };
  return {
    messages: (data || []).map((m) => ({
      ...m,
      sender: profiles?.find((p) => p.id === m.sender_id) || null,
    })),
  };
}

export async function adminGetConversations(statusFilter?: string) {
  const { supabase } = await context(true);
  // Keep the live queue subject to the same RLS and session checks as its messages.
  let query = supabase
    .from("live_conversations")
    .select(
      "*, user:profiles!user_id(username, email), agent:profiles!agent_id(username, role, is_banned)",
    )
    .order("updated_at", { ascending: false })
    .limit(200);
  if (statusFilter && statusFilter !== "all")
    query = statusFilter === "waiting_agent"
      ? query.in("status", ["open", "waiting_agent"])
      : statusFilter === "resolved"
        ? query.in("status", ["resolved", "closed"])
        : query.eq("status", statusFilter);
  const { data, error } = await query;
  return error
    ? { error: "Não foi possível carregar os pedidos." }
    : { conversations: data };
}

export async function adminUpdateConversationStatus(conversationId: string, status: SupportStatus) {
  const { supabase } = await context(true);
  if (!Object.hasOwn(supportStatuses, status)) return { error: "Estado inválido." };
  const { data, error } = await supabase.rpc("set_support_ticket_status", {
    p_conversation_id: conversationId,
    p_status: status,
  });
  if (error?.code === "P7102") return { error: "Responda à última mensagem do jogador antes de encerrar a denúncia." };
  if (error || !data) return { error: "Não foi possível alterar o estado. Verifique se o pedido está atribuído a outro agente." };
  revalidatePath("/admin/chat");
  revalidatePath("/dashboard/support");
  return { success: true, conversation: data };
}

export async function adminAssignConversation(conversationId: string) {
  return adminUpdateConversationStatus(conversationId, "active");
}

export async function adminResolveConversation(conversationId: string) {
  return adminUpdateConversationStatus(conversationId, "resolved");
}
