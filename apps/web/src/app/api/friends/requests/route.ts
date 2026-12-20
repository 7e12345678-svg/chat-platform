import { NextResponse } from "next/server";
import { schedulePush, sendPushToUsers } from "@/lib/push";
import { rateLimitResponse } from "@/lib/rate-limit";

import { requireUser } from "@/lib/auth/requireUser";
import { blockMessage, getBlockState } from "@/lib/chat/blocks";
import { isCompanion } from "@/lib/companion/shared";
import { findFriendRequest } from "@/lib/friends/friends";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/friends/requests
 * ============================================================
 *
 * Body { userId }
 *
 * Send a friend request. If that person already sent me one,
 * this accepts it instead.
 * data.status: "pending" | "accepted"
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("friendRequest", user.id);

  if (limited) {
    return limited;
  }

  const body = await request.json().catch(() => null);
  const otherUserId = body?.userId;

  if (!isUuid(otherUserId)) {
    return jsonError("A valid userId is required", 400);
  }

  if (otherUserId === user.id) {
    return jsonError("You cannot add yourself", 400);
  }

  if (isCompanion(otherUserId)) {
    return jsonError("This is an AI, not a person.", 400);
  }

  const supabase = createSupabaseAdminClient();

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id")
    .eq("id", otherUserId)
    .maybeSingle();

  if (profileError) {
    console.error("Failed to load profile:", profileError);
    return jsonError("Failed to send friend request", 500);
  }

  if (!profile) {
    return jsonError("User not found", 404);
  }

  const blocked = blockMessage(await getBlockState(supabase, user.id, otherUserId));

  if (blocked) {
    return jsonError(blocked.replace("send messages", "add them"), 403);
  }

  const existing = await findFriendRequest(supabase, user.id, otherUserId);

  if (!existing.ok) {
    return jsonError("Failed to send friend request", 500);
  }

  const row = existing.row;

  if (row?.status === "accepted") {
    return jsonError("You are already friends", 409);
  }

  if (row && row.requester_id === user.id) {
    return NextResponse.json({
      success: true,
      data: { id: row.id, status: "pending" },
    });
  }

  if (row) {
    // They already asked me: accept.
    const { error } = await supabase
      .from("friend_requests")
      .update({ status: "accepted", responded_at: new Date().toISOString() })
      .eq("id", row.id);

    if (error) {
      console.error("Failed to accept friend request:", error);
      return jsonError("Failed to send friend request", 500);
    }

    return NextResponse.json({
      success: true,
      data: { id: row.id, status: "accepted" },
    });
  }

  const { data, error } = await supabase
    .from("friend_requests")
    .insert({ requester_id: user.id, addressee_id: otherUserId })
    .select("id")
    .single();

  if (error?.code === "23505") {
    return jsonError("A friend request already exists", 409);
  }

  if (error) {
    console.error("Failed to create friend request:", error);
    return jsonError("Failed to send friend request", 500);
  }

  schedulePush(async () => {
    const { data: me } = await supabase
      .from("profiles")
      .select("display_name, username")
      .eq("id", user.id)
      .maybeSingle();

    await sendPushToUsers(supabase, [otherUserId], {
      title: "New friend request",
      body: `${me?.display_name || me?.username || "Someone"} wants to be your friend`,
      tag: "friend-requests",
      url: "/",
      kind: "friend",
    });
  });

  return NextResponse.json(
    { success: true, data: { id: data.id, status: "pending" } },
    { status: 201 },
  );
}
