import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { isAllowedPushEndpoint } from "@/lib/push";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/** base64url, as PushSubscription.toJSON() gives the keys. */
const KEY_PATTERN = /^[A-Za-z0-9_-]+={0,2}$/;

function isKey(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length >= 16 && value.length <= max && KEY_PATTERN.test(value);
}

/**
 * ============================================================
 * POST /api/push/subscribe
 * ============================================================
 *
 * Body: PushSubscription.toJSON() → { endpoint, keys: { p256dh, auth } }
 *
 * Saves this browser for push notifications. An endpoint is one
 * browser profile: if another account used it before, it moves
 * to the signed-in user.
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const body = await request.json().catch(() => null);
  const endpoint = body?.endpoint;
  const p256dh = body?.keys?.p256dh;
  const auth = body?.keys?.auth;

  if (!isAllowedPushEndpoint(endpoint) || !isKey(p256dh, 200) || !isKey(auth, 100)) {
    return jsonError("Invalid push subscription", 400);
  }

  const { error } = await createSupabaseAdminClient()
    .from("push_subscriptions")
    .upsert(
      {
        user_id: user.id,
        endpoint,
        p256dh,
        auth,
        user_agent: (request.headers.get("user-agent") ?? "").slice(0, 300) || null,
      },
      { onConflict: "endpoint" },
    );

  if (error) {
    console.error("Failed to save push subscription:", error);
    return jsonError("Failed to enable notifications", 500);
  }

  return NextResponse.json({ success: true });
}

/**
 * DELETE /api/push/subscribe   Body { endpoint }
 * Stops push for this browser.
 */
export async function DELETE(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const body = await request.json().catch(() => null);

  if (typeof body?.endpoint !== "string" || !body.endpoint) {
    return jsonError("endpoint is required", 400);
  }

  const { error } = await createSupabaseAdminClient()
    .from("push_subscriptions")
    .delete()
    .eq("user_id", user.id)
    .eq("endpoint", body.endpoint);

  if (error) {
    console.error("Failed to delete push subscription:", error);
    return jsonError("Failed to turn off notifications", 500);
  }

  return NextResponse.json({ success: true });
}
