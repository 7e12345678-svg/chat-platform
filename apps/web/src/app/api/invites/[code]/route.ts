import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { getBlockState } from "@/lib/chat/blocks";
import { MAX_GROUP_MEMBERS } from "@/lib/chat/groups";
import { countMembers, findInviteByCode } from "@/lib/chat/invites";
import { isInviteCode } from "@/lib/chat/invites-shared";
import { checkConversationMembership } from "@/lib/chat/membership";
import { sharedRateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ code: string }>;
}

type Supabase = ReturnType<typeof createSupabaseAdminClient>;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

const NOT_FOUND = "This invite link doesn't work anymore. Ask for a new one.";

/**
 * ============================================================
 * /api/invites/[code]
 * ============================================================
 *
 * GET  → what the link opens: data { conversationId, name,
 *        memberCount, isMember }
 * POST → join the group: data { conversationId, joined }
 *
 * Signed in only, and limited per person across all servers so
 * codes can't be guessed.
 */

type Opened =
  | { ok: true; supabase: Supabase; userId: string; conversationId: string; createdBy: string; name: string }
  | { ok: false; response: NextResponse };

async function openInvite(code: string): Promise<Opened> {
  const user = await requireUser();

  if (!user) {
    return { ok: false, response: jsonError("Authentication required", 401) };
  }

  const limited = await sharedRateLimitResponse("inviteJoin", user.id);

  if (limited) {
    return { ok: false, response: limited };
  }

  if (!isInviteCode(code)) {
    return { ok: false, response: jsonError(NOT_FOUND, 404) };
  }

  const supabase = createSupabaseAdminClient();
  const found = await findInviteByCode(supabase, code);

  if (!found.ok) {
    return { ok: false, response: jsonError("Failed to open the invite link", 500) };
  }

  if (!found.invite) {
    return { ok: false, response: jsonError(NOT_FOUND, 404) };
  }

  const { data: conversation, error } = await supabase
    .from("conversations")
    .select("id, name, kind")
    .eq("id", found.invite.conversationId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load the invited group:", error.message);
    return { ok: false, response: jsonError("Failed to open the invite link", 500) };
  }

  if (conversation?.kind !== "group") {
    return { ok: false, response: jsonError(NOT_FOUND, 404) };
  }

  return {
    ok: true,
    supabase,
    userId: user.id,
    conversationId: found.invite.conversationId,
    createdBy: found.invite.createdBy,
    name: typeof conversation.name === "string" ? conversation.name : "",
  };
}

export async function GET(_request: Request, { params }: RouteContext) {
  const opened = await openInvite((await params).code);

  if (!opened.ok) return opened.response;

  const [memberCount, membership] = await Promise.all([
    countMembers(opened.supabase, opened.conversationId),
    checkConversationMembership(opened.supabase, opened.conversationId, opened.userId),
  ]);

  if (memberCount === null || (!membership.ok && membership.status === 500)) {
    return jsonError("Failed to open the invite link", 500);
  }

  return NextResponse.json({
    success: true,
    data: { conversationId: opened.conversationId, name: opened.name, memberCount, isMember: membership.ok },
  });
}

export async function POST(_request: Request, { params }: RouteContext) {
  const opened = await openInvite((await params).code);

  if (!opened.ok) return opened.response;

  const { supabase, userId, conversationId } = opened;
  const membership = await checkConversationMembership(supabase, conversationId, userId);

  if (membership.ok) {
    return NextResponse.json({ success: true, data: { conversationId, joined: false } });
  }

  if (membership.status === 500) {
    return jsonError("Could not join the group", 500);
  }

  // Whoever made the link and I must not have blocked each other.
  const blocks = await getBlockState(supabase, userId, opened.createdBy);

  if (blocks.blockedByMe || blocks.blockedMe) {
    return jsonError("You can't join this group", 403);
  }

  const memberCount = await countMembers(supabase, conversationId);

  if (memberCount === null) {
    return jsonError("Could not join the group", 500);
  }

  if (memberCount >= MAX_GROUP_MEMBERS) {
    return jsonError(`This group is full (${MAX_GROUP_MEMBERS} members)`, 409);
  }

  const { error } = await supabase
    .from("conversation_members")
    .upsert(
      { conversation_id: conversationId, user_id: userId, role: "member" },
      { onConflict: "conversation_id,user_id", ignoreDuplicates: true },
    );

  if (error) {
    console.error("Failed to join the group:", error.message);
    return jsonError("Could not join the group", 500);
  }

  return NextResponse.json({ success: true, data: { conversationId, joined: true } });
}
