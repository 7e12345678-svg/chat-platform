import { NextResponse } from "next/server";

import { createActivity, removeActivity } from "@/lib/activity";
import { requireUser } from "@/lib/auth/requireUser";
import { loadVisiblePost, ReactionInputSchema } from "@/lib/posts";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ postId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * POST /api/posts/[postId]/like   { reaction: "❤️" | "😂" | … | null }
 * data: { reaction, likeCount, reactions }
 *
 * React to a post (or change / take back my reaction). The
 * author is told once per person.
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

  const parsed = ReactionInputSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError("Invalid reaction", 400);
  }

  const { reaction } = parsed.data;
  const { postId } = await params;
  const supabase = createSupabaseAdminClient();
  const result = await loadVisiblePost(supabase, user.id, postId);

  if (!result.ok) {
    return jsonError(result.message, result.status);
  }

  const { error } = reaction
    ? await supabase
        .from("post_likes")
        .upsert({ post_id: postId, user_id: user.id, reaction }, { onConflict: "post_id,user_id" })
    : await supabase.from("post_likes").delete().eq("post_id", postId).eq("user_id", user.id);

  if (error) {
    console.error("Failed to save reaction:", error);
    return jsonError("Failed to save the like", 500);
  }

  const authorId = result.post.user_id;

  if (reaction) {
    await createActivity(supabase, { recipientIds: [authorId], actorId: user.id, kind: "post_reaction", postId, reaction });
  } else if (authorId !== user.id) {
    await removeActivity(supabase, { recipientId: authorId, actorId: user.id, kind: "post_reaction", postId });
  }

  // Counters are kept by a trigger: read them back.
  const { data } = await supabase.from("posts").select("like_count, reaction_counts").eq("id", postId).maybeSingle();
  const counts = (data as { like_count: number; reaction_counts: Record<string, number> | null } | null) ?? null;

  return NextResponse.json({
    success: true,
    data: {
      reaction,
      likeCount: counts?.like_count ?? 0,
      reactions: Object.entries(counts?.reaction_counts ?? {})
        .filter(([, count]) => count > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([emoji, count]) => ({ emoji, count })),
    },
  });
}
