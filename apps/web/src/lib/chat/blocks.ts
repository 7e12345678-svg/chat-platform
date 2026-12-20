import type { SupabaseClient } from "@supabase/supabase-js";

import { isUuid } from "@/lib/profiles/profile";

/* ============================================================
 * BLOCKS + FRIENDSHIP CHECKS (server side)
 * ============================================================ */

export interface BlockState {
  /** I blocked them. */
  blockedByMe: boolean;
  /** They blocked me. */
  blockedMe: boolean;
}

export async function getBlockState(
  supabase: SupabaseClient,
  userId: string,
  otherUserId: string,
): Promise<BlockState> {
  if (!isUuid(userId) || !isUuid(otherUserId)) {
    return { blockedByMe: false, blockedMe: false };
  }

  const { data, error } = await supabase
    .from("blocks")
    .select("blocker_id, blocked_id")
    .in("blocker_id", [userId, otherUserId])
    .in("blocked_id", [userId, otherUserId]);

  if (error) {
    // Fail closed would lock everyone out if the table is
    // missing; log and treat as not blocked.
    console.error("Failed to check blocks:", error);
    return { blockedByMe: false, blockedMe: false };
  }

  const rows = (data ?? []) as { blocker_id: string; blocked_id: string }[];

  return {
    blockedByMe: rows.some(
      (row) => row.blocker_id === userId && row.blocked_id === otherUserId,
    ),
    blockedMe: rows.some(
      (row) => row.blocker_id === otherUserId && row.blocked_id === userId,
    ),
  };
}

/** Message explaining why two users cannot talk, or null. */
export function blockMessage(state: BlockState): string | null {
  if (state.blockedByMe) {
    return "You blocked this person. Unblock them to send messages.";
  }

  if (state.blockedMe) {
    return "You can't message this person.";
  }

  return null;
}

/**
 * In a direct conversation, returns why `userId` may not send
 * a message (blocked either way), or null. Groups are not
 * affected.
 */
export async function checkBlockedInDirect(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
): Promise<string | null> {
  const { data: conversation, error } = await supabase
    .from("conversations")
    .select("kind")
    .eq("id", conversationId)
    .maybeSingle();

  if (error || conversation?.kind !== "direct") {
    return null;
  }

  const { data: members } = await supabase
    .from("conversation_members")
    .select("user_id")
    .eq("conversation_id", conversationId)
    .neq("user_id", userId);

  const otherUserId = (members as { user_id: string }[] | null)?.[0]?.user_id;

  if (!otherUserId) {
    return null;
  }

  return blockMessage(await getBlockState(supabase, userId, otherUserId));
}

/** Ids of users who blocked `userId` or whom `userId` blocked. */
export async function getBlockedUserIds(
  supabase: SupabaseClient,
  userId: string,
): Promise<Set<string>> {
  const ids = new Set<string>();

  if (!isUuid(userId)) {
    return ids;
  }

  const [mine, theirs] = await Promise.all([
    supabase.from("blocks").select("blocked_id").eq("blocker_id", userId),
    supabase.from("blocks").select("blocker_id").eq("blocked_id", userId),
  ]);

  for (const row of (mine.data ?? []) as { blocked_id: string }[]) {
    ids.add(row.blocked_id);
  }

  for (const row of (theirs.data ?? []) as { blocker_id: string }[]) {
    ids.add(row.blocker_id);
  }

  return ids;
}

export async function areFriends(
  supabase: SupabaseClient,
  userId: string,
  otherUserId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("friend_requests")
    .select("id")
    .eq("status", "accepted")
    .in("requester_id", [userId, otherUserId])
    .in("addressee_id", [userId, otherUserId])
    .maybeSingle();

  if (error) {
    console.error("Failed to check friendship:", error);
    return false;
  }

  return Boolean(data);
}
