import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  heartbeatGroupCall,
  joinGroupCall,
  leaveGroupCall,
  loadGroupCall,
} from "@/lib/calls/group-calls";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { isUuid } from "@/lib/profiles/profile";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ callId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/calls/group/[callId]
 * ============================================================
 *
 * Body { action: "join" }       → data { otherIds } (people to
 *                                  connect to)
 * Body { action: "heartbeat" }  every ~15 s while in the call
 * Body { action: "leave" }      also sent with sendBeacon when
 *                                  the tab closes
 */
export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("callSignal", user.id);

  if (limited) {
    return limited;
  }

  const { callId } = await params;
  const body = await request.json().catch(() => null);
  const action = body?.action;

  if (!isUuid(callId)) {
    return jsonError("Call not found", 404);
  }

  if (action !== "join" && action !== "heartbeat" && action !== "leave") {
    return jsonError("Invalid action", 400);
  }

  const supabase = createSupabaseAdminClient();

  try {
    const call = await loadGroupCall(supabase, callId);

    if (!call) {
      return jsonError("Call not found", 404);
    }

    const membership = await checkConversationMembership(supabase, call.conversation_id, user.id);

    if (!membership.ok) {
      return membershipErrorResponse(membership);
    }

    if (action === "leave") {
      if (!call.ended_at) {
        await leaveGroupCall(supabase, call, user.id);
      }

      return NextResponse.json({ success: true });
    }

    if (call.ended_at) {
      return jsonError("This call has ended", 410);
    }

    if (action === "heartbeat") {
      await heartbeatGroupCall(supabase, call.id, user.id);
      return NextResponse.json({ success: true });
    }

    const joined = await joinGroupCall(supabase, call, user.id);

    if (!joined.ok) {
      return jsonError(joined.message, joined.status);
    }

    return NextResponse.json({
      success: true,
      data: { otherIds: joined.otherIds, video: call.video, conversationId: call.conversation_id },
    });
  } catch (error) {
    console.error("Group call action failed:", error);
    return jsonError("Call action failed", 500);
  }
}
