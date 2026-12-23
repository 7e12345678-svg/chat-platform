import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { findGroupInvite, newInviteCode } from "@/lib/chat/invites";
import { checkConversationMembership, membershipErrorResponse, type MembershipResult } from "@/lib/chat/membership";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

type Supabase = ReturnType<typeof createSupabaseAdminClient>;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * /api/conversations/[conversationId]/invite
 * ============================================================
 *
 * The group's invite link. data { code: string | null,
 * canManage: boolean }.
 *
 * GET    → any member: see (and share) the link
 * POST   → the owner: make a new link (the old one stops working)
 * DELETE → the owner: turn the link off
 */

/** Signed in, a member, and the chat is a group. */
async function openGroup(
  conversationId: string,
): Promise<{ ok: true; supabase: Supabase; userId: string; role: Extract<MembershipResult, { ok: true }>["role"] } | { ok: false; response: NextResponse }> {
  const user = await requireUser();

  if (!user) {
    return { ok: false, response: jsonError("Authentication required", 401) };
  }

  const supabase = createSupabaseAdminClient();
  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return { ok: false, response: membershipErrorResponse(membership) };
  }

  const { data: conversation, error } = await supabase.from("conversations").select("kind").eq("id", conversationId).maybeSingle();

  if (error) {
    console.error("Failed to load conversation:", error.message);
    return { ok: false, response: jsonError("Failed to load the invite link", 500) };
  }

  if (conversation?.kind !== "group") {
    return { ok: false, response: jsonError("Only groups have invite links", 400) };
  }

  return { ok: true, supabase, userId: user.id, role: membership.role };
}

const ownerOnly = () => jsonError("Only the group owner can change the invite link", 403);

export async function GET(_request: Request, { params }: RouteContext) {
  const { conversationId } = await params;
  const group = await openGroup(conversationId);

  if (!group.ok) return group.response;

  const found = await findGroupInvite(group.supabase, conversationId);

  if (!found.ok) {
    return jsonError("Failed to load the invite link", 500);
  }

  return NextResponse.json({ success: true, data: { code: found.invite?.code ?? null, canManage: group.role === "owner" } });
}

export async function POST(_request: Request, { params }: RouteContext) {
  const { conversationId } = await params;
  const group = await openGroup(conversationId);

  if (!group.ok) return group.response;
  if (group.role !== "owner") return ownerOnly();

  const limited = rateLimitResponse("inviteLink", group.userId);
  if (limited) return limited;

  const code = newInviteCode();
  const { error } = await group.supabase
    .from("group_invites")
    .upsert(
      { conversation_id: conversationId, code, created_by: group.userId, created_at: new Date().toISOString() },
      { onConflict: "conversation_id" },
    );

  if (error) {
    console.error("Failed to save the invite link:", error.message);
    return jsonError("Could not make the invite link", 500);
  }

  return NextResponse.json({ success: true, data: { code, canManage: true } }, { status: 201 });
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const { conversationId } = await params;
  const group = await openGroup(conversationId);

  if (!group.ok) return group.response;
  if (group.role !== "owner") return ownerOnly();

  const { error } = await group.supabase.from("group_invites").delete().eq("conversation_id", conversationId);

  if (error) {
    console.error("Failed to turn off the invite link:", error.message);
    return jsonError("Could not turn off the invite link", 500);
  }

  return NextResponse.json({ success: true, data: { code: null, canManage: true } });
}
