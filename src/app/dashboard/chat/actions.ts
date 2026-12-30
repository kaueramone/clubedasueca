"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { startConversation, sendChatMessage } from "@/features/chat/actions";

// Define the Support "User" ID as a constant string mapping to recognize it in UI
const SUPPORT_CONTACT_ID = "support-official-contact";

type PublicProfile = { id: string; username: string | null; avatar_url: string | null };
type Friendship = {
  id: string;
  status: "accepted" | "pending" | "blocked" | null;
  user1_id: string;
  user2_id: string;
  sender_id: string;
  created_at: string | null;
};
type Contact = {
  friendship_id: string;
  id: string;
  username: string;
  avatar_url: string | null;
};
type SupportMessage = {
  id: string;
  sender_id: string | null;
  message: string;
  created_at: string | null;
  is_bot: boolean | null;
};

export async function searchUsers(query: string) {
  if (!query || query.length < 3) return [];

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  // Search by username, full_name, or email
  const { data, error } = await supabase
    .from("public_profiles")
    .select("id, username, avatar_url")
    .neq("id", user.id)
    .ilike("username", `%${query.replace(/[%_]/g, "").slice(0, 50)}%`)
    .limit(10);

  if (error) {
    console.error("Error searching users:", error);
    return [];
  }

  return data || [];
}

export async function sendFriendRequest(targetUserId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  // user1_id must be the smaller UUID
  const user1_id = user.id < targetUserId ? user.id : targetUserId;
  const user2_id = user.id < targetUserId ? targetUserId : user.id;

  const { error } = await supabase.from("friendships").insert({
    user1_id,
    user2_id,
    status: "pending",
    sender_id: user.id,
  });

  if (error) {
    if (error.code === "23505") {
      return { error: "Já existe um pedido pendente ou já são amigos." };
    }
    console.error("Error sending friend request:", error);
    return { error: "Failed to send request" };
  }

  revalidatePath("/dashboard/chat");
  return { success: true };
}

export async function acceptFriendRequest(friendshipId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const { error } = await supabase
    .from("friendships")
    .update({ status: "accepted", updated_at: new Date().toISOString() })
    .eq("id", friendshipId)
    // Ensure only the receiver can accept
    .neq("sender_id", user.id)
    .or(`user1_id.eq.${user.id},user2_id.eq.${user.id}`);

  if (error) {
    console.error("Error accepting friend request:", error);
    return { error: "Failed to accept request" };
  }

  revalidatePath("/dashboard/chat");
  return { success: true };
}

export async function rejectFriendRequest(friendshipId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const { error } = await supabase
    .from("friendships")
    .delete()
    .eq("id", friendshipId)
    .or(`user1_id.eq.${user.id},user2_id.eq.${user.id}`);

  if (error) return { error: "Failed to reject request" };

  revalidatePath("/dashboard/chat");
  return { success: true };
}

export async function getContacts() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { friends: [], pendingRequests: [] };

  const { data: friendships, error } = await supabase
    .from("friendships")
    .select("id, status, sender_id, created_at, user1_id, user2_id")
    .or(`user1_id.eq.${user.id},user2_id.eq.${user.id}`)
    .overrideTypes<Friendship[], { merge: false }>();

  if (error) {
    console.error("Error fetching contacts:", error);
    return { friends: [], pendingRequests: [] };
  }

  const peerId = (f: Friendship) => f.user1_id === user.id ? f.user2_id : f.user1_id;
  const ids = [...new Set(friendships.map(peerId))];
  const { data: profiles } = ids.length
    ? await supabase
        .from("public_profiles")
        .select("id, username, avatar_url")
        .in("id", ids)
        .overrideTypes<PublicProfile[], { merge: false }>()
    : { data: [] };
  const byId = new Map(profiles?.map((profile) => [profile.id, profile]));
  const friends: Contact[] = [];
  const pendingRequests: (Contact & { created_at: string | null })[] = [];

  for (const f of friendships) {
    const id = peerId(f);
    const profile = byId.get(id);
    const contact = {
      friendship_id: f.id,
      id,
      username: profile?.username ?? "",
      avatar_url: profile?.avatar_url ?? null,
    };
    if (f.status === "accepted") {
      friends.push(contact);
    } else if (f.status === "pending" && f.sender_id !== user.id) {
      pendingRequests.push({ ...contact, created_at: f.created_at });
    }
  }

  return { friends, pendingRequests };
}

export async function sendDirectMessage(
  receiverId: string,
  content: string,
  imageUrl?: string,
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  if (!content && !imageUrl) return { error: "Message cannot be empty" };

  if (receiverId === SUPPORT_CONTACT_ID) {
    // Continue the latest support conversation, including resolved tickets.
    const { data: conv } = await supabase
      .from("live_conversations")
      .select("id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .single();

    const message = content + (imageUrl ? ` [Imagem: ${imageUrl}]` : "");
    if (!conv) return startConversation("Nova conversa", message);
    return sendChatMessage(conv.id, message);
  }

  const { error } = await supabase.from("chat_messages").insert({
    sender_id: user.id,
    receiver_id: receiverId,
    content: content || null,
    image_url: imageUrl || null,
  });

  if (error) {
    console.error("Error sending message:", error);
    return { error: "Failed to send message" };
  }

  return { success: true };
}

export async function getDirectMessages(contactId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  if (contactId === SUPPORT_CONTACT_ID) {
    // Get user's open conversations
    const { data: conv } = await supabase
      .from("live_conversations")
      .select("id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .single();

    if (!conv) return [];

    const { data, error } = await supabase
      .from("live_messages")
      .select("id, sender_id, message, created_at, is_bot")
      .eq("conversation_id", conv.id)
      .order("created_at", { ascending: true })
      .overrideTypes<SupportMessage[], { merge: false }>();

    if (error) return [];
    return data.map((m) => ({
      id: m.id,
      sender_id: m.is_bot
        ? SUPPORT_CONTACT_ID
        : m.sender_id || SUPPORT_CONTACT_ID,
      receiver_id: m.sender_id === user.id ? SUPPORT_CONTACT_ID : user.id,
      content: m.message,
      created_at: m.created_at ?? "",
    }));
  }

  const { data, error } = await supabase
    .from("chat_messages")
    .select("*")
    .or(
      `and(sender_id.eq.${user.id},receiver_id.eq.${contactId}),and(sender_id.eq.${contactId},receiver_id.eq.${user.id})`,
    )
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Error fetching messages:", error);
    return [];
  }

  // Mark as read
  const unreadMessages = data.filter(
    (m) => m.receiver_id === user.id && !m.is_read,
  );
  if (unreadMessages.length > 0) {
    const unreadIds = unreadMessages.map((m) => m.id);
    await supabase
      .from("chat_messages")
      .update({ is_read: true })
      .in("id", unreadIds);
  }

  return data;
}
