import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  checkConversationMembership,
  membershipErrorResponse,
} from "@/lib/chat/membership";
import { getInitial } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/* ============================================================
 * TYPES
 * ============================================================ */

interface RouteContext {
  params: Promise<{
    conversationId: string;
  }>;
}

const CONVERSATION_SELECT =
  "id, name, fallback, online, kind, created_at, updated_at";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * PATCH /api/conversations/[conversationId]
 * ============================================================
 *
 * Rename a group conversation. Members only.
 * Direct conversations are named after the other person and
 * cannot be renamed.
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { conversationId } = await params;

  const body = await request.json().catch(() => null);

  const name = typeof body?.name === "string" ? body.name.trim() : "";

  if (!name) {
    return jsonError("Conversation name is required", 400);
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

  const { data: existing, error: existingError } = await supabase
    .from("conversations")
    .select("kind")
    .eq("id", conversationId)
    .maybeSingle();

  if (existingError) {
    console.error("Failed to load conversation:", existingError);
    return jsonError("Failed to update conversation", 500);
  }

  if (!existing) {
    return jsonError("Conversation not found", 404);
  }

  if (existing.kind === "direct") {
    return jsonError("Direct conversations cannot be renamed", 400);
  }

  const { data, error } = await supabase
    .from("conversations")
    .update({
      name,
      fallback: getInitial(name),
    })
    .eq("id", conversationId)
    .select(CONVERSATION_SELECT)
    .single();

  if (error) {
    console.error("Failed to update conversation:", error);
    return jsonError("Failed to update conversation", 500);
  }

  return NextResponse.json({
    success: true,
    data,
  });
}

/**
 * ============================================================
 * DELETE /api/conversations/[conversationId]
 * ============================================================
 *
 * Delete a conversation. Members only; a group can only be
 * deleted by its owner (other members can leave it instead).
 * Messages and members are removed by ON DELETE CASCADE.
 */
export async function DELETE(_request: Request, { params }: RouteContext) {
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

  const { data: existing, error: existingError } = await supabase
    .from("conversations")
    .select("kind")
    .eq("id", conversationId)
    .maybeSingle();

  if (existingError) {
    console.error("Failed to load conversation:", existingError);
    return jsonError("Failed to delete conversation", 500);
  }

  if (!existing) {
    return jsonError("Conversation not found", 404);
  }

  if (existing.kind === "group" && membership.role !== "owner") {
    return jsonError("Only the group owner can delete the group", 403);
  }

  const { data, error } = await supabase
    .from("conversations")
    .delete()
    .eq("id", conversationId)
    .select(CONVERSATION_SELECT)
    .single();

  if (error) {
    console.error("Failed to delete conversation:", error);
    return jsonError("Failed to delete conversation", 500);
  }

  return NextResponse.json({
    success: true,
    data,
  });
}
