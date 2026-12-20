import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  escapeLike,
  getMyConversationIds,
  HIT_SELECT,
  SearchQuerySchema,
  toMessageHits,
  type HitRow,
} from "@/lib/chat/organize";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const MAX_RESULTS = 40;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/search?q=text[&conversationId=id]
 * ============================================================
 *
 * Text messages containing `q` (case-insensitive) in all my
 * chats, or one chat. Newest first, at most 40.
 * data: MessageHit[]
 */
export async function GET(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("search", user.id);

  if (limited) {
    return limited;
  }

  const url = new URL(request.url);
  const parsed = SearchQuerySchema.safeParse(url.searchParams.get("q") ?? "");

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid search", 400);
  }

  const supabase = createSupabaseAdminClient();
  const conversationIds = await getMyConversationIds(supabase, user.id);

  if (!conversationIds) {
    return jsonError("Search failed", 500);
  }

  const only = url.searchParams.get("conversationId");
  const scope = only ? conversationIds.filter((id) => id === only) : conversationIds;

  if (scope.length === 0) {
    return NextResponse.json({ success: true, data: [] });
  }

  const { data, error } = await supabase
    .from("messages")
    .select(HIT_SELECT)
    .in("conversation_id", scope)
    .is("deleted_at", null)
    .is("call_info", null)
    .eq("has_poll", false)
    .ilike("content", `%${escapeLike(parsed.data)}%`)
    .order("created_at", { ascending: false })
    .limit(MAX_RESULTS);

  if (error) {
    console.error("Message search failed:", error);
    return jsonError("Search failed", 500);
  }

  const hits = await toMessageHits(supabase, (data ?? []) as HitRow[], user.id);

  return NextResponse.json({ success: true, data: hits });
}
