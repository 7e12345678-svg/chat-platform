import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { getBlockedUserIds } from "@/lib/chat/blocks";
import {
  countExistingProfiles,
  loadGroupMembers,
  MAX_GROUP_MEMBERS,
  parseUserIds,
} from "@/lib/chat/groups";
import {
  checkConversationMembership,
  membershipErrorResponse,
} from "@/lib/chat/membership";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/conversations/[conversationId]/members
 * ============================================================
 *
 * Members of a conversation with their profiles. Members only.
 */
export async function GET(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { conversationId } = await params;
  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(
    supabase,
    conversationId,
    user.id,
  );

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const result = await loadGroupMembers(supabase, conversationId);

  if (!result.ok) {
    return jsonError(result.message, 500);
  }

  return NextResponse.json({ success: true, data: result.data });
}

/**
 * ============================================================
 * POST /api/conversations/[conversationId]/members
 * ============================================================
 *
 * Body: { userIds: string[] }
 *
 * Add people to a group. Any member can add people.
 * Returns the updated member list.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { conversationId } = await params;
  const body = await request.json().catch(() => null);
  const userIds = parseUserIds(body?.userIds);

  if (!userIds || userIds.length === 0) {
    return jsonError("Choose at least one person to add", 400);
  }

  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(
    supabase,
    conversationId,
    user.id,
  );

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("kind")
    .eq("id", conversationId)
    .maybeSingle();

  if (conversationError) {
    console.error("Failed to load conversation:", conversationError);
    return jsonError("Failed to add members", 500);
  }

  if (!conversation) {
    return jsonError("Conversation not found", 404);
  }

  if (conversation.kind !== "group") {
    return jsonError("People can only be added to groups", 400);
  }

  const current = await loadGroupMembers(supabase, conversationId);

  if (!current.ok) {
    return jsonError("Failed to add members", 500);
  }

  const currentIds = new Set(current.data.map((member) => member.user.id));
  const newIds = userIds.filter((id) => !currentIds.has(id));

  if (newIds.length === 0) {
    return NextResponse.json({ success: true, data: current.data });
  }

  if (currentIds.size + newIds.length > MAX_GROUP_MEMBERS) {
    return jsonError(
      `A group can have at most ${MAX_GROUP_MEMBERS} members`,
      400,
    );
  }

  const existing = await countExistingProfiles(supabase, newIds);

  if (!existing.ok) {
    return jsonError("Failed to add members", 500);
  }

  if (existing.count !== newIds.length) {
    return jsonError("User not found", 404);
  }

  const blockedIds = await getBlockedUserIds(supabase, user.id);

  if (newIds.some((id) => blockedIds.has(id))) {
    return jsonError("You can't add some of these people", 403);
  }

  const { error: insertError } = await supabase
    .from("conversation_members")
    .upsert(
      newIds.map((id) => ({
        conversation_id: conversationId,
        user_id: id,
        role: "member",
      })),
      { onConflict: "conversation_id,user_id", ignoreDuplicates: true },
    );

  if (insertError) {
    console.error("Failed to add members:", insertError);
    return jsonError("Failed to add members", 500);
  }

  const updated = await loadGroupMembers(supabase, conversationId);

  if (!updated.ok) {
    return jsonError("Failed to add members", 500);
  }

  return NextResponse.json({ success: true, data: updated.data });
}
