import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { getActiveGroupCall, startGroupCall } from "@/lib/calls/group-calls";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { notifyNewMessage, schedulePush } from "@/lib/push";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

type AdminClient = ReturnType<typeof createSupabaseAdminClient>;

/** Member of a group conversation, or an error response. */
async function checkGroup(supabase: AdminClient, conversationId: unknown, userId: string) {
  if (typeof conversationId !== "string" || !conversationId || conversationId.length > 200) {
    return jsonError("conversationId is required", 400);
  }

  const membership = await checkConversationMembership(supabase, conversationId, userId);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { data } = await supabase.from("conversations").select("kind").eq("id", conversationId).maybeSingle();

  if (data?.kind !== "group") {
    return jsonError("Group calls are only available in group chats", 400);
  }

  return null;
}

/**
 * GET /api/calls/group?conversationId=…
 * data: the running call { id, video, participantIds, … } or null
 */
export async function GET(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const conversationId = new URL(request.url).searchParams.get("conversationId");
  const supabase = createSupabaseAdminClient();
  const invalid = await checkGroup(supabase, conversationId, user.id);

  if (invalid) {
    return invalid;
  }

  try {
    return NextResponse.json({ success: true, data: await getActiveGroupCall(supabase, conversationId!) });
  } catch (error) {
    console.error("Failed to load group call:", error);
    return jsonError("Failed to load call", 500);
  }
}

/**
 * POST /api/calls/group   Body { conversationId, video }
 *
 * Starts a call (posting a "group call" message that members
 * can Join from), or returns the one already running.
 * data: { call, created }
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("groupCall", user.id);

  if (limited) {
    return limited;
  }

  const body = await request.json().catch(() => null);
  const supabase = createSupabaseAdminClient();
  const invalid = await checkGroup(supabase, body?.conversationId, user.id);

  if (invalid) {
    return invalid;
  }

  const conversationId = body.conversationId as string;

  try {
    const running = await getActiveGroupCall(supabase, conversationId);

    if (running) {
      return NextResponse.json({ success: true, data: { call: running, created: false } });
    }

    const video = body?.video === true;
    const call = await startGroupCall(supabase, conversationId, user.id, video);

    schedulePush(() =>
      notifyNewMessage(supabase, {
        conversationId,
        senderId: user.id,
        preview: video ? "📹 Started a group video call · tap to join" : "📞 Started a group call · tap to join",
      }),
    );

    return NextResponse.json({ success: true, data: { call, created: true } }, { status: 201 });
  } catch (error) {
    console.error("Failed to start group call:", error);
    return jsonError("Failed to start call", 500);
  }
}
