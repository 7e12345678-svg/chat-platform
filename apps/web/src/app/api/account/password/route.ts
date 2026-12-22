import { NextResponse } from "next/server";

import { hasPassword, NewPasswordSchema, verifyPassword } from "@/lib/account";
import { requireUser } from "@/lib/auth/requireUser";
import { sharedRateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/account/password
 * ============================================================
 *
 * Body { currentPassword, newPassword }
 */
export async function POST(request: Request) {
  // Fresh check: password and account changes never trust a cached session.
  const user = await requireUser({ fresh: true });

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  // Shared by all servers: guards the current-password check.
  const limited = await sharedRateLimitResponse("password", user.id);

  if (limited) {
    return limited;
  }

  if (!hasPassword(user)) {
    return jsonError("Your account signs in with Google, Apple or a phone number, so it has no password.", 400);
  }

  const body = await request.json().catch(() => null);
  const currentPassword = body?.currentPassword;
  const parsed = NewPasswordSchema.safeParse(body?.newPassword);

  if (typeof currentPassword !== "string" || !currentPassword) {
    return jsonError("Current password is required", 400);
  }

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0].message, 400);
  }

  if (parsed.data === currentPassword) {
    return jsonError("The new password must be different", 400);
  }

  if (!user.email || !(await verifyPassword(user.email, currentPassword))) {
    return jsonError("Current password is incorrect", 400);
  }

  const { error } = await createSupabaseAdminClient().auth.admin.updateUserById(user.id, {
    password: parsed.data,
  });

  if (error) {
    console.error("Failed to change password:", error);
    return jsonError("Failed to change password", 500);
  }

  return NextResponse.json({ success: true });
}
