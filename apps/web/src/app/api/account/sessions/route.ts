import { NextResponse } from "next/server";

import { readSessionClaims } from "@/lib/auth/mfa";
import { requireUser } from "@/lib/auth/requireUser";
import { mapSessionRow, type SessionRow } from "@/lib/auth/sessions";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

async function currentSessionId() {
  const supabase = await createSupabaseServerClient();
  return (await readSessionClaims(supabase)).sessionId;
}

/**
 * ============================================================
 * GET /api/account/sessions
 * ============================================================
 *
 * Devices signed in to my account, most recently used first.
 * data: ApiSession[] (current: true marks this browser)
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const supabase = createSupabaseAdminClient();
  const [{ data, error }, sessionId] = await Promise.all([
    supabase.rpc("list_user_sessions", { p_user_id: user.id }),
    currentSessionId(),
  ]);

  if (error) {
    console.error("Failed to list sessions:", error);
    return jsonError("Could not load your sessions", 500);
  }

  const sessions = ((data ?? []) as SessionRow[]).map((row) => mapSessionRow(row, sessionId));

  // This device first.
  sessions.sort((a, b) => Number(b.current) - Number(a.current));

  return NextResponse.json({ success: true, data: sessions });
}

/**
 * ============================================================
 * DELETE /api/account/sessions
 * ============================================================
 *
 * Body { sessionId }  sign out one other device
 * Body { others: true }  sign out every device except this one
 *
 * The device's refresh token stops working at once; its API
 * calls fail from the next request. data: { removed }
 */
export async function DELETE(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const body = await request.json().catch(() => null);
  const supabase = createSupabaseAdminClient();
  const sessionId = await currentSessionId();

  if (body?.others === true) {
    const { data, error } = await supabase.rpc("list_user_sessions", { p_user_id: user.id });

    if (error) {
      console.error("Failed to list sessions:", error);
      return jsonError("Could not sign out other sessions", 500);
    }

    const others = ((data ?? []) as SessionRow[]).filter((row) => row.id !== sessionId);
    let removed = 0;

    for (const row of others) {
      const { data: ok, error: revokeError } = await supabase.rpc("revoke_user_session", {
        p_user_id: user.id,
        p_session_id: row.id,
      });

      if (revokeError) {
        console.error("Failed to revoke session:", revokeError);
        return jsonError("Could not sign out other sessions", 500);
      }

      if (ok) removed += 1;
    }

    return NextResponse.json({ success: true, data: { removed } });
  }

  const target = body?.sessionId;

  if (!isUuid(target)) {
    return jsonError("sessionId is required", 400);
  }

  if (target === sessionId) {
    return jsonError("Use Log out to end this session", 400);
  }

  const { data: ok, error } = await supabase.rpc("revoke_user_session", {
    p_user_id: user.id,
    p_session_id: target,
  });

  if (error) {
    console.error("Failed to revoke session:", error);
    return jsonError("Could not sign out that session", 500);
  }

  if (!ok) {
    return jsonError("Session not found", 404);
  }

  return NextResponse.json({ success: true, data: { removed: 1 } });
}
