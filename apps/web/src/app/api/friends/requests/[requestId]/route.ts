import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { FRIEND_REQUEST_SELECT, type FriendRequestRow } from "@/lib/friends/friends";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ requestId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

type AdminClient = ReturnType<typeof createSupabaseAdminClient>;

async function loadRequest(supabase: AdminClient, requestId: string) {
  if (!isUuid(requestId)) {
    return { ok: false as const, response: jsonError("Friend request not found", 404) };
  }

  const { data, error } = await supabase
    .from("friend_requests")
    .select(FRIEND_REQUEST_SELECT)
    .eq("id", requestId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load friend request:", error);
    return { ok: false as const, response: jsonError("Failed to update friend request", 500) };
  }

  if (!data) {
    return { ok: false as const, response: jsonError("Friend request not found", 404) };
  }

  return { ok: true as const, row: data as FriendRequestRow };
}

/**
 * ============================================================
 * PATCH /api/friends/requests/[requestId]   { action: "accept" }
 * ============================================================
 *
 * Only the person who received the request can accept it.
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { requestId } = await params;
  const body = await request.json().catch(() => null);

  if (body?.action !== "accept") {
    return jsonError('action must be "accept"', 400);
  }

  const supabase = createSupabaseAdminClient();
  const loaded = await loadRequest(supabase, requestId);

  if (!loaded.ok) {
    return loaded.response;
  }

  if (loaded.row.addressee_id !== user.id) {
    return jsonError("Friend request not found", 404);
  }

  if (loaded.row.status === "accepted") {
    return NextResponse.json({ success: true, data: { status: "accepted" } });
  }

  const { error } = await supabase
    .from("friend_requests")
    .update({ status: "accepted", responded_at: new Date().toISOString() })
    .eq("id", requestId);

  if (error) {
    console.error("Failed to accept friend request:", error);
    return jsonError("Failed to update friend request", 500);
  }

  return NextResponse.json({ success: true, data: { status: "accepted" } });
}

/**
 * ============================================================
 * DELETE /api/friends/requests/[requestId]
 * ============================================================
 *
 * Decline (receiver), cancel (sender) or unfriend (either).
 */
export async function DELETE(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { requestId } = await params;
  const supabase = createSupabaseAdminClient();
  const loaded = await loadRequest(supabase, requestId);

  if (!loaded.ok) {
    return loaded.response;
  }

  if (![loaded.row.requester_id, loaded.row.addressee_id].includes(user.id)) {
    return jsonError("Friend request not found", 404);
  }

  const { error } = await supabase
    .from("friend_requests")
    .delete()
    .eq("id", requestId);

  if (error) {
    console.error("Failed to delete friend request:", error);
    return jsonError("Failed to update friend request", 500);
  }

  return NextResponse.json({ success: true, data: { deleted: true } });
}
