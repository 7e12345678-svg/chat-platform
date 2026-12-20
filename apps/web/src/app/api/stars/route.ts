import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import {
  getMyConversationIds,
  HIT_SELECT,
  toMessageHits,
  type HitRow,
} from "@/lib/chat/organize";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const MAX_STARRED = 200;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/stars
 * ============================================================
 *
 * My saved messages, newest star first. Messages that were
 * deleted, or are in chats I left, are skipped.
 * data: MessageHit[]
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const supabase = createSupabaseAdminClient();

  const { data: stars, error } = await supabase
    .from("starred_messages")
    .select("message_id, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(MAX_STARRED);

  if (error) {
    console.error("Failed to load starred messages:", error);
    return jsonError("Failed to load starred messages", 500);
  }

  const starRows = (stars ?? []) as { message_id: string; created_at: string }[];

  if (starRows.length === 0) {
    return NextResponse.json({ success: true, data: [] });
  }

  const [messagesResult, myConversationIds] = await Promise.all([
    supabase
      .from("messages")
      .select(HIT_SELECT)
      .in(
        "id",
        starRows.map((row) => row.message_id),
      ),
    getMyConversationIds(supabase, user.id),
  ]);

  if (messagesResult.error || !myConversationIds) {
    console.error("Failed to load starred messages:", messagesResult.error);
    return jsonError("Failed to load starred messages", 500);
  }

  const mine = new Set(myConversationIds);
  const byId = new Map(
    ((messagesResult.data ?? []) as HitRow[])
      .filter((row) => !row.deleted_at && mine.has(row.conversation_id))
      .map((row) => [row.id, row]),
  );

  const ordered = starRows
    .map((star) => byId.get(star.message_id))
    .filter((row): row is HitRow => Boolean(row));
  const starredAt = new Map(starRows.map((row) => [row.message_id, row.created_at]));

  const hits = await toMessageHits(supabase, ordered, user.id);

  return NextResponse.json({
    success: true,
    data: hits.map((hit) => ({ ...hit, starredAt: starredAt.get(hit.messageId) })),
  });
}

/**
 * ============================================================
 * POST /api/stars
 * ============================================================
 *
 * Body { messageId, starred: boolean }. Only messages of chats
 * I'm in. data: { messageId, starred }
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const body = await request.json().catch(() => null);
  const messageId = body?.messageId;
  const starred = body?.starred;

  if (!isUuid(messageId) || typeof starred !== "boolean") {
    return jsonError("messageId and starred are required", 400);
  }

  const supabase = createSupabaseAdminClient();

  if (!starred) {
    const { error } = await supabase
      .from("starred_messages")
      .delete()
      .eq("user_id", user.id)
      .eq("message_id", messageId);

    if (error) {
      console.error("Failed to unstar message:", error);
      return jsonError("Failed to update star", 500);
    }

    return NextResponse.json({ success: true, data: { messageId, starred: false } });
  }

  const { data: message, error: messageError } = await supabase
    .from("messages")
    .select("id, conversation_id, deleted_at")
    .eq("id", messageId)
    .maybeSingle();

  if (messageError) {
    console.error("Failed to load message to star:", messageError);
    return jsonError("Failed to update star", 500);
  }

  if (!message || message.deleted_at) {
    return jsonError("Message not found", 404);
  }

  const membership = await checkConversationMembership(supabase, message.conversation_id, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { error } = await supabase
    .from("starred_messages")
    .upsert(
      { user_id: user.id, message_id: messageId },
      { onConflict: "user_id,message_id", ignoreDuplicates: true },
    );

  if (error) {
    console.error("Failed to star message:", error);
    return jsonError("Failed to update star", 500);
  }

  return NextResponse.json({ success: true, data: { messageId, starred: true } });
}
