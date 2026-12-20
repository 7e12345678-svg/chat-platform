import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  areFriends,
  blockMessage,
  getBlockState,
  getBlockedUserIds,
} from "@/lib/chat/blocks";
import { loadConversationSummaries } from "@/lib/chat/conversations";
import { companionReady } from "@/lib/companion/config";
import { isCompanion } from "@/lib/companion/shared";
import {
  countExistingProfiles,
  GroupNameSchema,
  MAX_GROUP_MEMBERS,
  parseUserIds,
} from "@/lib/chat/groups";
import { getDirectKey, getInitial, isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/* ============================================================
 * Helpers
 * ============================================================ */

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = "23505";

/**
 * ============================================================
 * GET /api/conversations
 * ============================================================
 *
 * Conversations the signed-in user is a member of, newest
 * activity first. Direct conversations are named after the
 * other person.
 *
 * companionReady: can «មិត្ត AI» answer, or is it "coming soon"?
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const supabase = createSupabaseAdminClient();

  const result = await loadConversationSummaries(supabase, user.id);

  if (!result.ok) {
    return jsonError(result.message, 500);
  }

  return NextResponse.json({
    success: true,
    data: result.data,
    companionReady: companionReady(),
  });
}

/**
 * ============================================================
 * POST /api/conversations
 * ============================================================
 *
 * Body: { userId: string }
 *   Start (or reopen) a one-to-one conversation with another
 *   user. The same pair of users always gets the same
 *   conversation (conversations.direct_key is unique).
 *   201 → created, 200 → already existed.
 *
 * Body: { kind: "group", name: string, memberIds: string[] }
 *   Create a group. The creator becomes its owner.
 *   201 → created.
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const body = await request.json().catch(() => null);

  if (body?.kind === "group") {
    return createGroup(user.id, body);
  }

  /* ----------------------------------------------------------
   * 1. Validate body.
   * ---------------------------------------------------------- */

  const otherUserId = body?.userId;

  if (!isUuid(otherUserId)) {
    return jsonError("A valid userId is required", 400);
  }

  if (otherUserId === user.id) {
    return jsonError("You cannot start a conversation with yourself", 400);
  }

  // Its introduction comes first: POST /api/companion.
  if (isCompanion(otherUserId)) {
    return jsonError("Please open the chat with the AI from its introduction.", 403);
  }

  const supabase = createSupabaseAdminClient();

  /* ----------------------------------------------------------
   * 2. The other user must exist.
   * ---------------------------------------------------------- */

  const { data: otherProfile, error: profileError } = await supabase
    .from("profiles")
    .select("id, display_name, message_privacy")
    .eq("id", otherUserId)
    .maybeSingle();

  if (profileError) {
    console.error("Failed to load profile:", profileError);
    return jsonError("Failed to start conversation", 500);
  }

  if (!otherProfile) {
    return jsonError("User not found", 404);
  }

  /* ----------------------------------------------------------
   * 2b. Blocks and the other person's message privacy.
   * ---------------------------------------------------------- */

  const blocked = blockMessage(
    await getBlockState(supabase, user.id, otherUserId),
  );

  if (blocked) {
    return jsonError(blocked, 403);
  }

  if (
    otherProfile.message_privacy === "friends" &&
    !(await areFriends(supabase, user.id, otherUserId))
  ) {
    return jsonError(
      "This person only accepts messages from friends. Send a friend request first.",
      403,
    );
  }

  /* ----------------------------------------------------------
   * 3. Reuse the existing conversation, or create it.
   * ---------------------------------------------------------- */

  const directKey = getDirectKey(user.id, otherUserId);

  const findExisting = () =>
    supabase
      .from("conversations")
      .select("id")
      .eq("direct_key", directKey)
      .maybeSingle();

  const { data: existing, error: existingError } = await findExisting();

  if (existingError) {
    console.error("Failed to look up conversation:", existingError);
    return jsonError("Failed to start conversation", 500);
  }

  let conversationId = existing?.id as string | undefined;
  let created = false;

  if (!conversationId) {
    const newId = crypto.randomUUID();

    const { error: insertError } = await supabase.from("conversations").insert({
      id: newId,
      // Stored name is only a fallback: each member sees the
      // other person's display name.
      name: otherProfile.display_name,
      fallback: getInitial(otherProfile.display_name),
      online: false,
      kind: "direct",
      direct_key: directKey,
    });

    if (insertError?.code === UNIQUE_VIOLATION) {
      // Both users started the conversation at the same time.
      const { data: raced } = await findExisting();
      conversationId = raced?.id;
    } else if (insertError) {
      console.error("Failed to create conversation:", insertError);
      return jsonError("Failed to start conversation", 500);
    } else {
      conversationId = newId;
      created = true;
    }
  }

  if (!conversationId) {
    return jsonError("Failed to start conversation", 500);
  }

  /* ----------------------------------------------------------
   * 4. Make sure both users are members.
   * ---------------------------------------------------------- */

  const { error: membersError } = await supabase
    .from("conversation_members")
    .upsert(
      [
        { conversation_id: conversationId, user_id: user.id },
        { conversation_id: conversationId, user_id: otherUserId },
      ],
      { onConflict: "conversation_id,user_id", ignoreDuplicates: true },
    );

  if (membersError) {
    console.error("Failed to add conversation members:", membersError);
    return jsonError("Failed to start conversation", 500);
  }

  /* ----------------------------------------------------------
   * 5. Return it shaped like GET.
   * ---------------------------------------------------------- */

  const result = await loadConversationSummaries(supabase, user.id, [
    conversationId,
  ]);

  if (!result.ok || result.data.length === 0) {
    return jsonError("Failed to start conversation", 500);
  }

  return NextResponse.json(
    {
      success: true,
      data: result.data[0],
    },
    { status: created ? 201 : 200 },
  );
}

/* ============================================================
 * CREATE GROUP
 * ============================================================ */

async function createGroup(
  userId: string,
  body: { name?: unknown; memberIds?: unknown },
) {
  const parsedName = GroupNameSchema.safeParse(body.name);

  if (!parsedName.success) {
    return jsonError(parsedName.error.issues[0].message, 400);
  }

  const memberIds = parseUserIds(body.memberIds)?.filter(
    (id) => id !== userId,
  );

  if (!memberIds || memberIds.length === 0) {
    return jsonError("Choose at least one person for the group", 400);
  }

  if (memberIds.length + 1 > MAX_GROUP_MEMBERS) {
    return jsonError(
      `A group can have at most ${MAX_GROUP_MEMBERS} members`,
      400,
    );
  }

  const supabase = createSupabaseAdminClient();

  const existing = await countExistingProfiles(supabase, memberIds);

  if (!existing.ok) {
    return jsonError("Failed to create group", 500);
  }

  if (existing.count !== memberIds.length) {
    return jsonError("User not found", 404);
  }

  const blockedIds = await getBlockedUserIds(supabase, userId);

  if (memberIds.some((id) => blockedIds.has(id))) {
    return jsonError("You can't add some of these people", 403);
  }

  const name = parsedName.data;
  const conversationId = crypto.randomUUID();

  const { error: insertError } = await supabase.from("conversations").insert({
    id: conversationId,
    name,
    fallback: getInitial(name),
    online: false,
    kind: "group",
  });

  if (insertError) {
    console.error("Failed to create group:", insertError);
    return jsonError("Failed to create group", 500);
  }

  const { error: membersError } = await supabase
    .from("conversation_members")
    .insert([
      { conversation_id: conversationId, user_id: userId, role: "owner" },
      ...memberIds.map((memberId) => ({
        conversation_id: conversationId,
        user_id: memberId,
        role: "member",
      })),
    ]);

  if (membersError) {
    console.error("Failed to add group members:", membersError);
    // Do not leave an empty group behind.
    await supabase.from("conversations").delete().eq("id", conversationId);
    return jsonError("Failed to create group", 500);
  }

  const result = await loadConversationSummaries(supabase, userId, [
    conversationId,
  ]);

  if (!result.ok || result.data.length === 0) {
    return jsonError("Failed to create group", 500);
  }

  return NextResponse.json(
    { success: true, data: result.data[0] },
    { status: 201 },
  );
}
