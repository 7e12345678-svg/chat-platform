import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { IMAGE_BUCKET } from "@/lib/chat/message-api";
import { isMyGifId, myGifPath } from "@/lib/chat/my-gifs";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * DELETE /api/gifs/mine/[gifId]
 * ============================================================
 *
 * Takes a GIF out of my collection. Messages that sent it keep
 * their own copy.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ gifId: string }> }) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { gifId } = await params;

  if (!isMyGifId(gifId)) {
    return jsonError("Invalid GIF", 400);
  }

  const { error } = await createSupabaseAdminClient()
    .storage.from(IMAGE_BUCKET)
    .remove([myGifPath(user.id, gifId)]);

  if (error) {
    console.error("Failed to delete GIF:", error);
    return jsonError("Could not delete the GIF", 500);
  }

  return NextResponse.json({ success: true, data: { id: gifId } });
}
