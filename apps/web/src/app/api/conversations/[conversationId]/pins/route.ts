import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  checkConversationMembership,
  membershipErrorResponse,
} from "@/lib/chat/membership";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

const MAX_PINNED_MESSAGES = 20;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/conversations/[conversationId]/pins
 * ============================================================
 *
 * Body { messageId, pinned: boolean }
 *
 * Any member can pin or unpin a message of the conversation.
 * Other members see the change through Realtime (messages
 * UPDATE). data: { messageId, pinnedAt }
 */
export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { conversationId } = await params;
  const body = await request.json().catch(() => null);
  const messageId = body?.messageId;
  const pinned = body?.pinned;

  if (!isUuid(messageId) || typeof pinned !== "boolean") {
    return jsonError("messageId and pinned are required", 400);
  }

  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(
    supabase,
    conversationId,
    user.id,
  );

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { data: message, error: messageError } = await supabase
    .from("messages")
    .select("id, deleted_at, pinned_at")
    .eq("id", messageId)
    .eq("conversation_id", conversationId)
    .maybeSingle();

  if (messageError) {
    console.error("Failed to load message to pin:", messageError);
    return jsonError("Failed to update pin", 500);
  }

  if (!message || message.deleted_at) {
    return jsonError("Message not found", 404);
  }

  // Already in the requested state: nothing to do.
  if (Boolean(message.pinned_at) === pinned) {
    return NextResponse.json({
      success: true,
      data: { messageId, pinnedAt: message.pinned_at ?? null },
    });
  }

  if (pinned) {
    const { data: pins, error: countError } = await supabase
      .from("messages")
      .select("id")
      .eq("conversation_id", conversationId)
      .not("pinned_at", "is", null)
      .is("deleted_at", null);

    if (countError) {
      console.error("Failed to count pins:", countError);
      return jsonError("Failed to update pin", 500);
    }

    if ((pins?.length ?? 0) >= MAX_PINNED_MESSAGES) {
      return jsonError(
        `You can pin up to ${MAX_PINNED_MESSAGES} messages. Unpin one first.`,
        409,
      );
    }
  }

  const pinnedAt = pinned ? new Date().toISOString() : null;

  const { error } = await supabase
    .from("messages")
    .update({ pinned_at: pinnedAt, pinned_by: pinned ? user.id : null })
    .eq("id", messageId)
    .eq("conversation_id", conversationId);

  if (error) {
    console.error("Failed to update pin:", error);
    return jsonError("Failed to update pin", 500);
  }

  return NextResponse.json({ success: true, data: { messageId, pinnedAt } });
}
