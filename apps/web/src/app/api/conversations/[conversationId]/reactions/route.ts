import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  checkConversationMembership,
  membershipErrorResponse,
} from "@/lib/chat/membership";
import { summarizeReactions } from "@/lib/chat/reactions-shared";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

/** The newest ones, for very long chats. */
const MAX_REACTIONS = 1000;

/**
 * ============================================================
 * GET /api/conversations/:conversationId/reactions
 * ============================================================
 *
 * The reactions to all messages of a chat, per message.
 *
 * The database finds them through the conversation. (Sending it
 * the id of every message failed in chats with hundreds of them:
 * the address got too long.)
 */
export async function GET(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return NextResponse.json(
      { success: false, message: "Authentication required" },
      { status: 401 },
    );
  }

  const { conversationId } = await params;
  const supabase = createSupabaseAdminClient();

  const [membership, { data, error }] = await Promise.all([
    checkConversationMembership(supabase, conversationId, user.id),
    supabase
      .from("message_reactions")
      .select("message_id, emoji, user_id, messages!inner(conversation_id)")
      .eq("messages.conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(MAX_REACTIONS),
  ]);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  if (error) {
    console.error("Failed to load conversation reactions:", error);
    return NextResponse.json(
      { success: false, message: "Failed to load conversation reactions" },
      { status: 500 },
    );
  }

  return NextResponse.json({
    success: true,
    data: summarizeReactions((data ?? []).reverse(), user.id),
  });
}
