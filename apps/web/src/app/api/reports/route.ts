import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { hitText, HIT_SELECT, type HitRow } from "@/lib/chat/organize";
import { ReportInputSchema } from "@/lib/moderation";
import { loadVisiblePost } from "@/lib/posts";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

const UNIQUE_VIOLATION = "23505";

/**
 * ============================================================
 * POST /api/reports
 * ============================================================
 *
 * Body { reason, details?, messageId? | postId?, userId? }
 *
 * Report a message (of a chat I'm in), a post I can see or a user. A copy of the
 * message text is kept for the admins. Reporting the same thing
 * again while it is open is a no-op. 201
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("report", user.id);

  if (limited) {
    return limited;
  }

  const parsed = ReportInputSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid report", 400);
  }

  const input = parsed.data;
  const supabase = createSupabaseAdminClient();

  let targetUserId = input.userId ?? null;
  let conversationId: string | null = null;
  let snapshot: string | null = null;

  if (input.messageId) {
    const { data: message, error } = await supabase
      .from("messages")
      .select(HIT_SELECT)
      .eq("id", input.messageId)
      .maybeSingle();

    if (error) {
      console.error("Failed to load reported message:", error);
      return jsonError("Could not send the report", 500);
    }

    if (!message) {
      return jsonError("Message not found", 404);
    }

    const row = message as HitRow;
    const membership = await checkConversationMembership(supabase, row.conversation_id, user.id);

    if (!membership.ok) {
      return membershipErrorResponse(membership);
    }

    targetUserId = row.sender_id;
    conversationId = row.conversation_id;
    snapshot = (hitText(row) || null)?.slice(0, 4000) ?? null;
  }

  if (input.postId) {
    const result = await loadVisiblePost(supabase, user.id, input.postId);

    if (!result.ok) {
      return jsonError(result.message, result.status);
    }

    targetUserId = result.post.user_id;
    snapshot = result.post.caption?.slice(0, 4000) || null;
  }

  if (targetUserId === user.id) {
    return jsonError("You can't report yourself", 400);
  }

  if (targetUserId && !input.messageId && !input.postId) {
    const { data: target, error } = await supabase
      .from("profiles")
      .select("id")
      .eq("id", targetUserId)
      .maybeSingle();

    if (error) {
      console.error("Failed to load reported user:", error);
      return jsonError("Could not send the report", 500);
    }

    if (!target) {
      return jsonError("User not found", 404);
    }
  }

  const { error: insertError } = await supabase.from("reports").insert({
    reporter_id: user.id,
    target_user_id: targetUserId,
    message_id: input.messageId ?? null,
    post_id: input.postId ?? null,
    conversation_id: conversationId,
    reason: input.reason,
    details: input.details || null,
    message_snapshot: snapshot,
  });

  if (insertError && insertError.code !== UNIQUE_VIOLATION) {
    console.error("Failed to save report:", insertError);
    return jsonError("Could not send the report", 500);
  }

  return NextResponse.json({ success: true, data: { reported: true } }, { status: 201 });
}
