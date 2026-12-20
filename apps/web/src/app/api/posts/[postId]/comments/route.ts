import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  COMMENT_SELECT,
  CommentInputSchema,
  COMMENTS_PAGE_SIZE,
  loadVisiblePost,
  toApiComments,
  type CommentRow,
} from "@/lib/posts";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ postId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * GET /api/posts/[postId]/comments
 * data: ApiComment[]  (oldest first, the latest 50)
 */
export async function GET(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { postId } = await params;
  const supabase = createSupabaseAdminClient();
  const result = await loadVisiblePost(supabase, user.id, postId);

  if (!result.ok) {
    return jsonError(result.message, result.status);
  }

  const { data, error } = await supabase
    .from("post_comments")
    .select(COMMENT_SELECT)
    .eq("post_id", postId)
    .order("created_at", { ascending: false })
    .limit(COMMENTS_PAGE_SIZE);

  if (error) {
    console.error("Failed to load comments:", error);
    return jsonError("Failed to load comments", 500);
  }

  const rows = [...((data ?? []) as CommentRow[])].reverse();
  const comments = await toApiComments(supabase, user.id, result.post.user_id, rows);

  return NextResponse.json({ success: true, data: comments });
}

/**
 * POST /api/posts/[postId]/comments   { content }
 * data: ApiComment  (201)
 */
export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("postInteract", user.id);

  if (limited) {
    return limited;
  }

  const parsed = CommentInputSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid comment", 400);
  }

  const { postId } = await params;
  const supabase = createSupabaseAdminClient();
  const result = await loadVisiblePost(supabase, user.id, postId);

  if (!result.ok) {
    return jsonError(result.message, result.status);
  }

  const { data, error } = await supabase
    .from("post_comments")
    .insert({ post_id: postId, user_id: user.id, content: parsed.data.content })
    .select(COMMENT_SELECT)
    .single();

  if (error || !data) {
    console.error("Failed to save comment:", error);
    return jsonError("Failed to post the comment", 500);
  }

  const [comment] = await toApiComments(supabase, user.id, result.post.user_id, [
    data as CommentRow,
  ]);

  return NextResponse.json({ success: true, data: comment }, { status: 201 });
}
