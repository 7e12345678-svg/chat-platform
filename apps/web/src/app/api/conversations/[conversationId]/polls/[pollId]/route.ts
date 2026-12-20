import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  checkConversationMembership,
  membershipErrorResponse,
} from "@/lib/chat/membership";
import { MESSAGE_SELECT, toApiMessages, type MessageRow } from "@/lib/chat/message-api";
import type { PollOption } from "@/lib/chat/rich";
import { isUuid } from "@/lib/profiles/profile";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string; pollId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/conversations/[conversationId]/polls/[pollId]
 * ============================================================
 *
 * Body { optionIds: string[] }  replace my votes ([] = remove)
 * Body { close: true }          close the poll (its creator or
 *                               the group owner)
 *
 * The poll's message gets a new updated_at, so other members
 * receive a realtime UPDATE and reload it. data is that message.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("vote", user.id);

  if (limited) {
    return limited;
  }

  const { conversationId, pollId } = await params;

  if (!isUuid(pollId)) {
    return jsonError("Poll not found", 404);
  }

  const body = await request.json().catch(() => null);
  const close = body?.close === true;
  const optionIds: unknown = body?.optionIds;

  if (
    !close &&
    !(
      Array.isArray(optionIds) &&
      optionIds.length <= 10 &&
      optionIds.every((id) => typeof id === "string")
    )
  ) {
    return jsonError("optionIds are required", 400);
  }

  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { data: poll, error: pollError } = await supabase
    .from("polls")
    .select("id, message_id, options, allow_multiple, closed_at, created_by")
    .eq("id", pollId)
    .eq("conversation_id", conversationId)
    .maybeSingle();

  if (pollError) {
    console.error("Failed to load poll:", pollError);
    return jsonError("Failed to update poll", 500);
  }

  if (!poll) {
    return jsonError("Poll not found", 404);
  }

  if (poll.closed_at) {
    return jsonError("This poll is closed", 409);
  }

  if (close) {
    if (poll.created_by !== user.id && membership.role !== "owner") {
      return jsonError("Only the poll's creator can close it", 403);
    }

    const { error } = await supabase
      .from("polls")
      .update({ closed_at: new Date().toISOString() })
      .eq("id", pollId);

    if (error) {
      console.error("Failed to close poll:", error);
      return jsonError("Failed to close poll", 500);
    }
  } else {
    const chosen = [...new Set(optionIds as string[])];
    const validIds = new Set(((poll.options ?? []) as PollOption[]).map((option) => option.id));

    if (!chosen.every((id) => validIds.has(id))) {
      return jsonError("Invalid option", 400);
    }

    if (!poll.allow_multiple && chosen.length > 1) {
      return jsonError("Choose only one option", 400);
    }

    const { error: clearError } = await supabase
      .from("poll_votes")
      .delete()
      .eq("poll_id", pollId)
      .eq("user_id", user.id);

    if (clearError) {
      console.error("Failed to clear votes:", clearError);
      return jsonError("Failed to save vote", 500);
    }

    if (chosen.length > 0) {
      const { error: voteError } = await supabase
        .from("poll_votes")
        .insert(chosen.map((optionId) => ({ poll_id: pollId, user_id: user.id, option_id: optionId })));

      if (voteError) {
        console.error("Failed to save vote:", voteError);
        return jsonError("Failed to save vote", 500);
      }
    }
  }

  // Touch the message so members get a realtime UPDATE.
  const { data: messageRow, error: touchError } = await supabase
    .from("messages")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", poll.message_id)
    .select(MESSAGE_SELECT)
    .single();

  if (touchError || !messageRow) {
    console.error("Failed to refresh poll message:", touchError);
    return NextResponse.json({ success: true, data: null });
  }

  const [message] = await toApiMessages(supabase, [messageRow as MessageRow], user.id);

  return NextResponse.json({ success: true, data: message });
}
