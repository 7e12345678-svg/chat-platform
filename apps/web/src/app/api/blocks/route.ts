import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/blocks   { userId }
 * ============================================================
 *
 * Block someone: they can no longer message me in 1:1, start a
 * chat with me, send friend requests or add me to groups.
 * Any friendship / pending request between us is removed.
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const body = await request.json().catch(() => null);
  const blockedId = body?.userId;

  if (!isUuid(blockedId)) {
    return jsonError("A valid userId is required", 400);
  }

  if (blockedId === user.id) {
    return jsonError("You cannot block yourself", 400);
  }

  const supabase = createSupabaseAdminClient();

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id")
    .eq("id", blockedId)
    .maybeSingle();

  if (profileError) {
    console.error("Failed to load profile:", profileError);
    return jsonError("Failed to block user", 500);
  }

  if (!profile) {
    return jsonError("User not found", 404);
  }

  const { error } = await supabase
    .from("blocks")
    .upsert(
      { blocker_id: user.id, blocked_id: blockedId },
      { onConflict: "blocker_id,blocked_id", ignoreDuplicates: true },
    );

  if (error) {
    console.error("Failed to block user:", error);
    return jsonError("Failed to block user", 500);
  }

  const { error: friendError } = await supabase
    .from("friend_requests")
    .delete()
    .in("requester_id", [user.id, blockedId])
    .in("addressee_id", [user.id, blockedId]);

  if (friendError) {
    console.error("Failed to remove friendship after block:", friendError);
  }

  return NextResponse.json({ success: true, data: { blocked: true } });
}
