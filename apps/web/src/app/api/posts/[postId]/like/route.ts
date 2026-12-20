import { NextResponse } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/auth/requireUser";
import { loadVisiblePost } from "@/lib/posts";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ postId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

const LikeSchema = z.object({ liked: z.boolean() });

/**
 * POST /api/posts/[postId]/like   { liked: boolean }
 * data: { liked, likeCount }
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

  const parsed = LikeSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError("Invalid like", 400);
  }

  const { postId } = await params;
  const supabase = createSupabaseAdminClient();
  const result = await loadVisiblePost(supabase, user.id, postId);

  if (!result.ok) {
    return jsonError(result.message, result.status);
  }

  const { error } = parsed.data.liked
    ? await supabase
        .from("post_likes")
        .upsert({ post_id: postId, user_id: user.id }, { onConflict: "post_id,user_id", ignoreDuplicates: true })
    : await supabase.from("post_likes").delete().eq("post_id", postId).eq("user_id", user.id);

  if (error) {
    console.error("Failed to save like:", error);
    return jsonError("Failed to save the like", 500);
  }

  // The counter is kept by a trigger: read it back.
  const { data } = await supabase.from("posts").select("like_count").eq("id", postId).maybeSingle();

  return NextResponse.json({
    success: true,
    data: { liked: parsed.data.liked, likeCount: (data as { like_count: number } | null)?.like_count ?? 0 },
  });
}
