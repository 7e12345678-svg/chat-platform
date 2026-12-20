import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { loadGroupMembers } from "@/lib/chat/groups";
import {
  checkConversationMembership,
  membershipErrorResponse,
} from "@/lib/chat/membership";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string; userId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * DELETE /api/conversations/[conversationId]/members/[userId]
 * ============================================================
 *
 * - userId is me  → leave the group. If the owner leaves, the
 *   longest-standing member becomes owner. When the last
 *   member leaves, the group is deleted.
 * - someone else  → remove them. Owner only.
 *
 * Response data: { left: boolean, deleted: boolean,
 *                  members: GroupMember[] }
 */
export async function DELETE(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { conversationId, userId: targetUserId } = await params;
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
    return jsonError("Failed to update members", 500);
  }

  if (!conversation) {
    return jsonError("Conversation not found", 404);
  }

  if (conversation.kind !== "group") {
    return jsonError("Only groups have members to remove", 400);
  }

  const isLeaving = targetUserId === user.id;

  if (!isLeaving && membership.role !== "owner") {
    return jsonError("Only the group owner can remove people", 403);
  }

  /* ----------------------------------------------------------
   * Remove the membership.
   * ---------------------------------------------------------- */

  const { data: removed, error: deleteError } = await supabase
    .from("conversation_members")
    .delete()
    .eq("conversation_id", conversationId)
    .eq("user_id", targetUserId)
    .select("user_id");

  if (deleteError) {
    console.error("Failed to remove member:", deleteError);
    return jsonError("Failed to update members", 500);
  }

  if (!isLeaving && (removed as unknown[] | null)?.length === 0) {
    return jsonError("This person is not in the group", 404);
  }

  const remaining = await loadGroupMembers(supabase, conversationId);

  if (!remaining.ok) {
    return jsonError("Failed to update members", 500);
  }

  /* ----------------------------------------------------------
   * Last member left: delete the group.
   * ---------------------------------------------------------- */

  if (remaining.data.length === 0) {
    const { error } = await supabase
      .from("conversations")
      .delete()
      .eq("id", conversationId);

    if (error) {
      console.error("Failed to delete empty group:", error);
    }

    return NextResponse.json({
      success: true,
      data: { left: isLeaving, deleted: true, members: [] },
    });
  }

  /* ----------------------------------------------------------
   * The owner left: hand ownership to the oldest member.
   * ---------------------------------------------------------- */

  let members = remaining.data;

  if (isLeaving && membership.role === "owner") {
    const hasOwner = members.some((member) => member.role === "owner");

    if (!hasOwner) {
      const nextOwner = members[0];

      const { error } = await supabase
        .from("conversation_members")
        .update({ role: "owner" })
        .eq("conversation_id", conversationId)
        .eq("user_id", nextOwner.user.id);

      if (error) {
        console.error("Failed to transfer ownership:", error);
      } else {
        members = members.map((member) =>
          member.user.id === nextOwner.user.id
            ? { ...member, role: "owner" }
            : member,
        );
      }
    }
  }

  return NextResponse.json({
    success: true,
    data: { left: isLeaving, deleted: false, members },
  });
}
