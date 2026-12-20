import { NextResponse } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/auth/requireUser";
import { callPreview, type CallInfo } from "@/lib/calls/call-info";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { MESSAGE_SELECT, toApiMessages, type MessageRow } from "@/lib/chat/message-api";
import { isUuid } from "@/lib/profiles/profile";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const LogSchema = z.object({
  conversationId: z.string().min(1).max(200),
  callId: z.string().refine(isUuid, "Invalid callId"),
  video: z.boolean(),
  status: z.enum(["ended", "missed", "declined", "cancelled"]),
  durationMs: z.number().int().min(0).max(24 * 60 * 60 * 1000).optional(),
});

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/calls/log
 * ============================================================
 *
 * Body { conversationId, callId, video, status, durationMs? }
 *
 * The caller of a 1:1 call writes it into the chat history
 * once it is over. One message per call id.
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("sendMessage", user.id);

  if (limited) {
    return limited;
  }

  const parsed = LogSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid call log", 400);
  }

  const { conversationId, callId, video, status, durationMs } = parsed.data;
  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { data: conversation } = await supabase
    .from("conversations")
    .select("kind")
    .eq("id", conversationId)
    .maybeSingle();

  if (conversation?.kind !== "direct") {
    return jsonError("Only 1:1 calls are logged here", 400);
  }

  const { data: existing } = await supabase
    .from("messages")
    .select("id")
    .eq("conversation_id", conversationId)
    .eq("call_info->>callId", callId)
    .maybeSingle();

  if (existing) {
    return NextResponse.json({ success: true, data: null });
  }

  const info: CallInfo = {
    callId,
    video,
    group: false,
    status,
    ...(status === "ended" && durationMs ? { durationMs } : {}),
  };

  const { data, error } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      sender_id: user.id,
      content: callPreview(info),
      call_info: info,
      status: "sent",
    })
    .select(MESSAGE_SELECT)
    .single();

  if (error) {
    console.error("Failed to log call:", error);
    return jsonError("Failed to log call", 500);
  }

  const [message] = await toApiMessages(supabase, [data as MessageRow], user.id);

  return NextResponse.json({ success: true, data: message }, { status: 201 });
}
