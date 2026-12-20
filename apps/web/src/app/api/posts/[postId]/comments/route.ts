import { NextResponse } from "next/server";

import { createActivity, resolveMentionedUserIds } from "@/lib/activity";
import { requireUser } from "@/lib/auth/requireUser";
import {
  canViewPost,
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
 * POST /api/posts/[postId]/comments   { content, parentId? }
 * data: ApiComment  (201)
 *
 * parentId answers a comment (replies are one level deep: an
 * answer to a reply goes under the same top comment). Told:
 * the post's author, the comment I answer, and people I
 * @mention who can see the post.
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

  const { content } = parsed.data;
  let parent: { id: string; user_id: string } | null = null;

  if (parsed.data.parentId) {
    const { data: parentRow, error: parentError } = await supabase
      .from("post_comments")
      .select("id, user_id, parent_id")
      .eq("id", parsed.data.parentId)
      .eq("post_id", postId)
      .maybeSingle();

    if (parentError) {
      console.error("Failed to load comment:", parentError);
      return jsonError("Failed to post the comment", 500);
    }

    if (!parentRow) {
      return jsonError("Comment not found", 404);
    }

    const row = parentRow as { id: string; user_id: string; parent_id: string | null };
    parent = { id: row.parent_id ?? row.id, user_id: row.user_id };
  }

  const { data, error } = await supabase
    .from("post_comments")
    .insert({ post_id: postId, user_id: user.id, content, parent_id: parent?.id ?? null })
    .select(COMMENT_SELECT)
    .single();

  if (error || !data) {
    console.error("Failed to save comment:", error);
    return jsonError("Failed to post the comment", 500);
  }

  const saved = data as CommentRow;
  const [comment] = await toApiComments(supabase, user.id, result.post.user_id, [saved]);

  // Notifications: reply > comment on my post > mention (one each).
  const told = new Set<string>([user.id]);
  const notify = async (recipient: string | undefined, kind: "comment_reply" | "post_comment" | "mention") => {
    if (!recipient || told.has(recipient)) return;
    told.add(recipient);
    await createActivity(supabase, { recipientIds: [recipient], actorId: user.id, kind, postId, commentId: saved.id, text: content });
  };

  await notify(parent?.user_id, "comment_reply");
  await notify(result.post.user_id, "post_comment");

  for (const id of await resolveMentionedUserIds(supabase, content, user.id)) {
    if (!told.has(id) && (await canViewPost(supabase, id, result.post))) {
      await notify(id, "mention");
    }
  }

  return NextResponse.json({ success: true, data: comment }, { status: 201 });
}
