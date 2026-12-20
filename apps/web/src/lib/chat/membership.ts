import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

/* ============================================================
 * CONVERSATION MEMBERSHIP
 *
 * The API routes use the service-role client, which bypasses
 * Row Level Security. Every route that reads or writes a
 * conversation must therefore call this check itself.
 * ============================================================ */

export type MemberRole = "owner" | "member";

export type MembershipResult =
  | { ok: true; role: MemberRole }
  | { ok: false; status: 403 | 500; message: string };

export async function checkConversationMembership(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
): Promise<MembershipResult> {
  const { data, error } = await supabase
    .from("conversation_members")
    .select("conversation_id, role")
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    console.error("Failed to verify conversation membership:", error);

    return {
      ok: false,
      status: 500,
      message: "Failed to verify conversation membership",
    };
  }

  if (!data) {
    return {
      ok: false,
      status: 403,
      message: "You are not a member of this conversation",
    };
  }

  return { ok: true, role: data.role === "owner" ? "owner" : "member" };
}

/**
 * "I have seen everything in this conversation up to now": drives
 * my unread count. Only changes my own membership row; `data` is
 * empty for someone who isn't a member.
 */
export function updateLastRead(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
  lastReadAt = new Date().toISOString(),
) {
  return supabase
    .from("conversation_members")
    .update({ last_read_at: lastReadAt })
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .select("conversation_id");
}

/** JSON error response for a failed membership check. */
export function membershipErrorResponse(
  result: Extract<MembershipResult, { ok: false }>,
) {
  return NextResponse.json(
    {
      success: false,
      message: result.message,
    },
    { status: result.status },
  );
}
