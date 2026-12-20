import { NextResponse } from "next/server";

import { createActivity, removeActivity } from "@/lib/activity";
import { requireUser } from "@/lib/auth/requireUser";
import { getBlockedUserIds } from "@/lib/chat/blocks";
import { isUuid } from "@/lib/profiles/profile";
import { rateLimitResponse } from "@/lib/rate-limit";
import { FollowInputSchema } from "@/lib/social";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ userId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * POST /api/users/[userId]/follow   { following: boolean }
 * data: { following, followerCount }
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

  const parsed = FollowInputSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError("Invalid request", 400);
  }

  const { userId } = await params;

  if (!isUuid(userId)) {
    return jsonError("User not found", 404);
  }

  if (userId === user.id) {
    return jsonError("You can't follow yourself", 400);
  }

  const supabase = createSupabaseAdminClient();
  const { following } = parsed.data;

  if (following) {
    const [{ data: target, error }, blocked] = await Promise.all([
      supabase.from("profiles").select("id").eq("id", userId).maybeSingle(),
      getBlockedUserIds(supabase, user.id),
    ]);

    if (error) {
      console.error("Failed to load user:", error);
      return jsonError("Could not follow", 500);
    }

    // Blocked people look missing.
    if (!target || blocked.has(userId)) {
      return jsonError("User not found", 404);
    }
  }

  const { error } = following
    ? await supabase
        .from("follows")
        .upsert({ follower_id: user.id, followee_id: userId }, { onConflict: "follower_id,followee_id", ignoreDuplicates: true })
    : await supabase.from("follows").delete().eq("follower_id", user.id).eq("followee_id", userId);

  if (error) {
    console.error("Failed to update follow:", error);
    return jsonError("Could not follow", 500);
  }

  if (following) {
    await createActivity(supabase, { recipientIds: [userId], actorId: user.id, kind: "follow" });
  } else {
    await removeActivity(supabase, { recipientId: userId, actorId: user.id, kind: "follow" });
  }

  const { count } = await supabase
    .from("follows")
    .select("follower_id", { count: "exact", head: true })
    .eq("followee_id", userId);

  return NextResponse.json({ success: true, data: { following, followerCount: count ?? 0 } });
}
