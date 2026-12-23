import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { checkBlockedInDirect } from "@/lib/chat/blocks";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import {
  isMissingScheduledTable,
  SCHEDULED_SELECT,
  sendDueMessages,
  toApiScheduled,
  type ScheduledRow,
} from "@/lib/chat/scheduled";
import { MAX_SCHEDULED_PER_CHAT, MAX_SCHEDULED_TEXT, scheduleTimeProblem } from "@/lib/chat/scheduled-shared";
import { isCompanionChat } from "@/lib/companion/shared";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

const NOT_READY = "Scheduled messages aren't available yet.";

/**
 * ============================================================
 * /api/conversations/[conversationId]/scheduled
 * ============================================================
 *
 * My messages waiting to be sent in this chat (only I see them).
 *
 * GET  → data: ApiScheduledMessage[], next first. Sends any
 *        whose time has come first (the app asks when one is due).
 * POST { text, sendAt } → 201 data: ApiScheduledMessage
 */

export async function GET(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { conversationId } = await params;
  const supabase = createSupabaseAdminClient();
  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  await sendDueMessages(supabase, { only: { conversationId, senderId: user.id } });

  const { data, error } = await supabase
    .from("scheduled_messages")
    .select(SCHEDULED_SELECT)
    .eq("conversation_id", conversationId)
    .eq("sender_id", user.id)
    .order("send_at", { ascending: true })
    .limit(MAX_SCHEDULED_PER_CHAT);

  if (error) {
    if (isMissingScheduledTable(error)) {
      return NextResponse.json({ success: true, data: [] });
    }

    console.error("Failed to load scheduled messages:", error);
    return jsonError("Failed to load scheduled messages", 500);
  }

  return NextResponse.json({ success: true, data: ((data ?? []) as ScheduledRow[]).map(toApiScheduled) });
}

export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("scheduleMessage", user.id);

  if (limited) {
    return limited;
  }

  const { conversationId } = await params;
  const supabase = createSupabaseAdminClient();

  const [membership, conversation] = await Promise.all([
    checkConversationMembership(supabase, conversationId, user.id),
    supabase.from("conversations").select("direct_key").eq("id", conversationId).maybeSingle(),
  ]);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  if (conversation.error) {
    console.error("Failed to load conversation:", conversation.error);
    return jsonError("Failed to schedule the message", 500);
  }

  // The AI answers right away: nothing to wait for.
  if (isCompanionChat((conversation.data?.direct_key as string | null | undefined) ?? null)) {
    return jsonError("Messages to the AI can't be scheduled", 400);
  }

  const body = await request.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text.trim() : "";

  if (!text) {
    return jsonError("Write a message to schedule", 400);
  }

  if (text.length > MAX_SCHEDULED_TEXT) {
    return jsonError("Messages can be at most 4000 characters", 400);
  }

  const timeProblem = scheduleTimeProblem(body?.sendAt, Date.now(), true);

  if (timeProblem) {
    return jsonError(timeProblem, 400);
  }

  const blocked = await checkBlockedInDirect(supabase, conversationId, user.id);

  if (blocked) {
    return jsonError(blocked, 403);
  }

  const { count, error: countError } = await supabase
    .from("scheduled_messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId)
    .eq("sender_id", user.id);

  if (countError) {
    if (isMissingScheduledTable(countError)) {
      return jsonError(NOT_READY, 503);
    }

    console.error("Failed to count scheduled messages:", countError);
    return jsonError("Failed to schedule the message", 500);
  }

  if ((count ?? 0) >= MAX_SCHEDULED_PER_CHAT) {
    return jsonError("You have too many scheduled messages in this chat", 409);
  }

  const { data, error } = await supabase
    .from("scheduled_messages")
    .insert({
      conversation_id: conversationId,
      sender_id: user.id,
      content: text,
      send_at: new Date(body.sendAt as string).toISOString(),
    })
    .select(SCHEDULED_SELECT)
    .single();

  if (error || !data) {
    if (isMissingScheduledTable(error)) {
      return jsonError(NOT_READY, 503);
    }

    console.error("Failed to schedule message:", error);
    return jsonError("Failed to schedule the message", 500);
  }

  return NextResponse.json({ success: true, data: toApiScheduled(data as ScheduledRow) }, { status: 201 });
}
