import { NextResponse } from "next/server";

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

const DUPLICATE = "23505";

/**
 * POST /api/posts/[postId]/view
 * Count a video / reel view: once per person, never my own.
 */
export async function POST(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("postInteract", user.id);

  if (limited) {
    return limited;
  }

  const { postId } = await params;
  const supabase = createSupabaseAdminClient();
  const result = await loadVisiblePost(supabase, user.id, postId);

  if (!result.ok) {
    return jsonError(result.message, result.status);
  }

  if (result.post.user_id !== user.id) {
    const { error } = await supabase.from("post_views").insert({ post_id: postId, user_id: user.id });

    if (error && error.code !== DUPLICATE) {
      console.error("Failed to save view:", error);
      return jsonError("Failed to save the view", 500);
    }
  }

  return NextResponse.json({ success: true, data: { viewed: true } });
}
