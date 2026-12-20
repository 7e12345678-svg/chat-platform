import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { loadVisiblePost } from "@/lib/posts";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ postId: string; commentId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * DELETE /api/posts/[postId]/comments/[commentId]
 * The comment's author or the post's author.
 */
export async function DELETE(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { postId, commentId } = await params;

  if (!isUuid(commentId)) {
    return jsonError("Comment not found", 404);
  }

  const supabase = createSupabaseAdminClient();
  const result = await loadVisiblePost(supabase, user.id, postId);

  if (!result.ok) {
    return jsonError(result.message, result.status);
  }

  const { data: comment, error } = await supabase
    .from("post_comments")
    .select("id, user_id")
    .eq("id", commentId)
    .eq("post_id", postId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load comment:", error);
    return jsonError("Failed to delete the comment", 500);
  }

  if (!comment) {
    return jsonError("Comment not found", 404);
  }

  if ((comment as { user_id: string }).user_id !== user.id && result.post.user_id !== user.id) {
    return jsonError("You can't delete this comment", 403);
  }

  const { error: deleteError } = await supabase.from("post_comments").delete().eq("id", commentId);

  if (deleteError) {
    console.error("Failed to delete comment:", deleteError);
    return jsonError("Failed to delete the comment", 500);
  }

  return NextResponse.json({ success: true, data: { deleted: true } });
}
