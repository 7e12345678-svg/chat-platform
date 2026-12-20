import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { notifyPostMentions } from "@/lib/post-publishing";
import {
  extractHashtags,
  isLivePost,
  loadVisiblePost,
  mediaPaths,
  POST_SELECT,
  removePostFiles,
  scheduleProblem,
  toApiPosts,
  UpdatePostSchema,
  type PostRow,
} from "@/lib/posts";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ postId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/** GET /api/posts/[postId] → ApiPost (if I may see it). */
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

  const [post] = await toApiPosts(supabase, user.id, [result.post]);

  return post ? NextResponse.json({ success: true, data: post }) : jsonError("Post not found", 404);
}

/** PATCH /api/posts/[postId]  { caption?, visibility? }  (author only) */
export async function PATCH(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const parsed = UpdatePostSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid change", 400);
  }

  const { postId } = await params;
  const supabase = createSupabaseAdminClient();
  const result = await loadVisiblePost(supabase, user.id, postId);

  if (!result.ok) {
    return jsonError(result.message, result.status);
  }

  if (result.post.user_id !== user.id) {
    return jsonError("You can only edit your own posts", 403);
  }

  const { caption, visibility, publish, scheduledAt } = parsed.data;

  if (caption !== undefined && !caption && mediaPaths(result.post).length === 0) {
    return jsonError("Write something or add a photo or video", 400);
  }

  // Publishing changes are for drafts and scheduled posts only.
  if (publish && isLivePost(result.post)) {
    return jsonError("This post is already shared", 400);
  }

  if (publish === "schedule") {
    const problem = scheduleProblem(scheduledAt ?? "");
    if (problem) return jsonError(problem, 400);
  }

  const publishing =
    publish === "now"
      ? { is_draft: false, notify_pending: false, created_at: new Date().toISOString() }
      : publish === "schedule"
        ? { is_draft: false, notify_pending: true, created_at: new Date(scheduledAt!).toISOString() }
        : publish === "draft"
          ? { is_draft: true, notify_pending: false }
          : {};

  const { data, error } = await supabase
    .from("posts")
    .update({
      ...(caption !== undefined
        ? { caption: caption || null, hashtags: extractHashtags(caption), edited_at: new Date().toISOString() }
        : {}),
      ...(visibility ? { visibility } : {}),
      ...publishing,
    })
    .eq("id", postId)
    .eq("user_id", user.id)
    .select(POST_SELECT)
    .single();

  if (error || !data) {
    console.error("Failed to update post:", error);
    return jsonError("Failed to save the post", 500);
  }

  if (publish === "now") {
    await notifyPostMentions(supabase, data as PostRow);
  }

  const [post] = await toApiPosts(supabase, user.id, [data as PostRow]);

  return NextResponse.json({ success: true, data: post });
}

/** DELETE /api/posts/[postId]  (author only; files are removed too) */
export async function DELETE(_request: Request, { params }: RouteContext) {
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

  if (result.post.user_id !== user.id) {
    return jsonError("You can only delete your own posts", 403);
  }

  const { error } = await supabase.from("posts").delete().eq("id", postId).eq("user_id", user.id);

  if (error) {
    console.error("Failed to delete post:", error);
    return jsonError("Failed to delete the post", 500);
  }

  await removePostFiles(supabase, mediaPaths(result.post));

  return NextResponse.json({ success: true, data: { deleted: true } });
}
