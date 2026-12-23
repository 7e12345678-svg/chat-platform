import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { sendTestPush } from "@/lib/push";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/** Time to lock the phone and hear what a real one sounds like. */
const DELAY_MS = 4000;

export const maxDuration = 30;

const FAILURES = {
  missing: { status: 404, message: "This device is not registered. Turn push notifications off and on again." },
  failed: { status: 502, message: "The notification could not be sent. Turn push notifications off and on again." },
  "not-configured": { status: 503, message: "Push notifications are not set up on this server." },
} as const;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/push/test   Body { endpoint }
 * ============================================================
 *
 * Sends a test notification to this browser (one of my own
 * subscriptions) after 4 seconds, and answers how it went.
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("pushTest", user.id);

  if (limited) {
    return limited;
  }

  const body = await request.json().catch(() => null);

  if (typeof body?.endpoint !== "string" || !body.endpoint) {
    return jsonError("endpoint is required", 400);
  }

  await new Promise((resolve) => setTimeout(resolve, DELAY_MS));

  const outcome = await sendTestPush(createSupabaseAdminClient(), user.id, body.endpoint);

  if (outcome !== "sent") {
    return jsonError(FAILURES[outcome].message, FAILURES[outcome].status);
  }

  return NextResponse.json({ success: true });
}
