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

const SaveSchema = z.object({ saved: z.boolean() });

/**
 * POST /api/posts/[postId]/save   { saved: boolean }
 * Keep a post in my private "Saved" list (or take it out).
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

  const parsed = SaveSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError("Invalid request", 400);
  }

  const { postId } = await params;
  const supabase = createSupabaseAdminClient();

  if (parsed.data.saved) {
    const result = await loadVisiblePost(supabase, user.id, postId);

    if (!result.ok) {
      return jsonError(result.message, result.status);
    }
  }

  const { error } = parsed.data.saved
    ? await supabase
        .from("saved_posts")
        .upsert({ user_id: user.id, post_id: postId }, { onConflict: "user_id,post_id", ignoreDuplicates: true })
    : await supabase.from("saved_posts").delete().eq("user_id", user.id).eq("post_id", postId);

  if (error) {
    console.error("Failed to save post:", error);
    return jsonError("Could not save the post", 500);
  }

  return NextResponse.json({ success: true, data: { saved: parsed.data.saved } });
}
