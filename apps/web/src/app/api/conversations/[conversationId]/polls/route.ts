import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  checkConversationMembership,
  membershipErrorResponse,
} from "@/lib/chat/membership";
import { MESSAGE_SELECT, toApiMessages, type MessageRow } from "@/lib/chat/message-api";
import { pollPreview } from "@/lib/chat/rich";
import { PollInputSchema } from "@/lib/chat/rich-schemas";
import { notifyNewMessage, schedulePush } from "@/lib/push";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/conversations/[conversationId]/polls
 * ============================================================
 *
 * Body { question, options: string[], allowMultiple? }
 *
 * Group chats only. Creates a message (has_poll) and its poll;
 * data is the new message, like POST .../messages.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("sendMessage", user.id);

  if (limited) {
    return limited;
  }

  const { conversationId } = await params;
  const parsed = PollInputSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid poll", 400);
  }

  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("kind")
    .eq("id", conversationId)
    .maybeSingle();

  if (conversationError) {
    console.error("Failed to load conversation:", conversationError);
    return jsonError("Failed to create poll", 500);
  }

  if (conversation?.kind !== "group") {
    return jsonError("Polls are only available in group chats", 400);
  }

  const { question, options, allowMultiple } = parsed.data;

  const { data: messageRow, error: messageError } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      sender_id: user.id,
      content: pollPreview(question),
      has_poll: true,
      status: "sent",
    })
    .select(MESSAGE_SELECT)
    .single();

  if (messageError || !messageRow) {
    console.error("Failed to save poll message:", messageError);
    return jsonError("Failed to create poll", 500);
  }

  const { error: pollError } = await supabase.from("polls").insert({
    message_id: (messageRow as MessageRow).id,
    conversation_id: conversationId,
    question,
    options: options.map((text, index) => ({ id: `o${index + 1}`, text })),
    allow_multiple: allowMultiple,
    created_by: user.id,
  });

  if (pollError) {
    console.error("Failed to save poll:", pollError);
    await supabase.from("messages").delete().eq("id", (messageRow as MessageRow).id);
    return jsonError("Failed to create poll", 500);
  }

  schedulePush(() =>
    notifyNewMessage(supabase, {
      conversationId,
      senderId: user.id,
      preview: pollPreview(question),
    }),
  );

  const [message] = await toApiMessages(supabase, [messageRow as MessageRow], user.id);

  return NextResponse.json({ success: true, data: message }, { status: 201 });
}
