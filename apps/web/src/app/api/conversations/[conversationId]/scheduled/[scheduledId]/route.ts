import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { toApiMessages } from "@/lib/chat/message-api";
import { claimAndDeliver, isMissingScheduledTable, SCHEDULED_SELECT } from "@/lib/chat/scheduled";
import { isUuid } from "@/lib/profiles/profile";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string; scheduledId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

const GONE = "This message was already sent or cancelled";

/**
 * ============================================================
 * /api/conversations/[conversationId]/scheduled/[scheduledId]
 * ============================================================
 *
 * One of my scheduled messages.
 *
 * POST   → send it now: 201 data: ApiMessage
 * DELETE → cancel it
 *
 * Either answers 404 when it was already sent or cancelled
 * (or isn't mine).
 */

async function openMine(conversationId: string, scheduledId: string) {
  const user = await requireUser();

  if (!user) {
    return { ok: false as const, response: jsonError("Authentication required", 401) };
  }

  if (!isUuid(scheduledId)) {
    return { ok: false as const, response: jsonError(GONE, 404) };
  }

  const supabase = createSupabaseAdminClient();
  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return { ok: false as const, response: membershipErrorResponse(membership) };
  }

  return { ok: true as const, supabase, userId: user.id };
}

export async function POST(_request: Request, { params }: RouteContext) {
  const { conversationId, scheduledId } = await params;
  const opened = await openMine(conversationId, scheduledId);

  if (!opened.ok) return opened.response;

  const limited = rateLimitResponse("scheduleMessage", opened.userId);

  if (limited) {
    return limited;
  }

  const { supabase, userId } = opened;
  const [done] = await claimAndDeliver(supabase, () =>
    supabase
      .from("scheduled_messages")
      .delete()
      .eq("id", scheduledId)
      .eq("conversation_id", conversationId)
      .eq("sender_id", userId)
      .select(SCHEDULED_SELECT),
  );

  if (!done) {
    return jsonError(GONE, 404);
  }

  if (!done.result.ok) {
    return jsonError(done.result.message, done.result.status);
  }

  const [message] = await toApiMessages(supabase, [done.result.message], userId);

  return NextResponse.json({ success: true, data: message }, { status: 201 });
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const { conversationId, scheduledId } = await params;
  const opened = await openMine(conversationId, scheduledId);

  if (!opened.ok) return opened.response;

  const { data, error } = await opened.supabase
    .from("scheduled_messages")
    .delete()
    .eq("id", scheduledId)
    .eq("conversation_id", conversationId)
    .eq("sender_id", opened.userId)
    .select("id");

  if (error) {
    if (isMissingScheduledTable(error)) {
      return jsonError(GONE, 404);
    }

    console.error("Failed to cancel scheduled message:", error);
    return jsonError("Failed to cancel the message", 500);
  }

  if (!data || data.length === 0) {
    return jsonError(GONE, 404);
  }

  return NextResponse.json({ success: true });
}
