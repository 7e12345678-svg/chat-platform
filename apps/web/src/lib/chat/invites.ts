import { randomBytes } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

/* ============================================================
 * GROUP INVITE LINKS (server only)
 *
 * Table public.group_invites (migration 20270106000000): one
 * link per group, read and written only with the service role.
 * ============================================================ */

export interface GroupInvite {
  conversationId: string;
  code: string;
  createdBy: string;
}

/** 12 random bytes → 16 base64url characters. */
export function newInviteCode(): string {
  return randomBytes(12).toString("base64url");
}

export type InviteLookup = { ok: true; invite: GroupInvite | null } | { ok: false };

async function findInvite(supabase: SupabaseClient, column: "code" | "conversation_id", value: string): Promise<InviteLookup> {
  const { data, error } = await supabase
    .from("group_invites")
    .select("conversation_id, code, created_by")
    .eq(column, value)
    .maybeSingle();

  if (error) {
    console.error("Failed to load the invite link:", error.message);
    return { ok: false };
  }

  return {
    ok: true,
    invite: data
      ? { conversationId: data.conversation_id as string, code: data.code as string, createdBy: data.created_by as string }
      : null,
  };
}

export function findInviteByCode(supabase: SupabaseClient, code: string): Promise<InviteLookup> {
  return findInvite(supabase, "code", code);
}

export function findGroupInvite(supabase: SupabaseClient, conversationId: string): Promise<InviteLookup> {
  return findInvite(supabase, "conversation_id", conversationId);
}

/** How many people are in a conversation, or null when it can't be counted. */
export async function countMembers(supabase: SupabaseClient, conversationId: string): Promise<number | null> {
  const { count, error } = await supabase
    .from("conversation_members")
    .select("user_id", { count: "exact", head: true })
    .eq("conversation_id", conversationId);

  if (error) {
    console.error("Failed to count members:", error.message);
    return null;
  }

  return count ?? 0;
}
