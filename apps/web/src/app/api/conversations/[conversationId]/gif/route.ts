import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { IMAGE_BUCKET } from "@/lib/chat/message-api";
import { isMyGifId, myGifPath } from "@/lib/chat/my-gifs";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/conversations/[conversationId]/gif
 * ============================================================
 *
 * JSON { gifId }: copies one of my GIFs into this chat's folder,
 * where only its members can see it. The client then sends an
 * ordinary image message with the returned path.
 * data: { path }
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ conversationId: string }> },
) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("upload", user.id);

  if (limited) {
    return limited;
  }

  const { conversationId } = await params;
  const body = (await request.json().catch(() => null)) as { gifId?: unknown } | null;
  const gifId = body?.gifId;

  if (!isMyGifId(gifId)) {
    return jsonError("Invalid GIF", 400);
  }

  const supabase = createSupabaseAdminClient();
  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const path = `${user.id}/${conversationId}/${crypto.randomUUID()}-gif.gif`;
  const { error } = await supabase.storage.from(IMAGE_BUCKET).copy(myGifPath(user.id, gifId), path);

  if (error) {
    const missing = /not.?found/i.test(error.message ?? "");

    if (!missing) {
      console.error("Failed to copy GIF:", error);
    }

    return jsonError(missing ? "GIF not found" : "Could not send the GIF", missing ? 404 : 500);
  }

  return NextResponse.json({ success: true, data: { path } }, { status: 201 });
}
