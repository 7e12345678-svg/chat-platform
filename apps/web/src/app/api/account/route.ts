import { NextResponse } from "next/server";

import { deleteAccountData, hasPassword, signedInRecently, signInMethods, verifyPassword } from "@/lib/account";
import { requireUser } from "@/lib/auth/requireUser";
import { sharedRateLimitResponse } from "@/lib/rate-limit";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * GET /api/account → { hasPassword, methods }: how I sign in, so
 * settings only ask for a password when there is one.
 */
export async function GET() {
  const user = await requireUser({ fresh: true });

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  return NextResponse.json({
    success: true,
    data: { hasPassword: hasPassword(user), methods: signInMethods(user) },
  });
}

/**
 * ============================================================
 * DELETE /api/account
 * ============================================================
 *
 * Body { password, confirm: "DELETE" }. Accounts without a
 * password (Google, Apple, phone) must have signed in within
 * the last 10 minutes instead.
 *
 * Permanently deletes the signed-in account: leaves all chats,
 * clears sent messages and uploads, then deletes the user.
 */
export async function DELETE(request: Request) {
  // Fresh check: password and account changes never trust a cached session.
  const user = await requireUser({ fresh: true });

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  // Shared by all servers: guards the password check.
  const limited = await sharedRateLimitResponse("password", user.id);

  if (limited) {
    return limited;
  }

  const body = await request.json().catch(() => null);

  if (body?.confirm !== "DELETE") {
    return jsonError('Type "DELETE" to confirm', 400);
  }

  if (hasPassword(user)) {
    if (typeof body?.password !== "string" || !body.password) {
      return jsonError("Password is required", 400);
    }

    if (!user.email || !(await verifyPassword(user.email, body.password))) {
      return jsonError("Password is incorrect", 400);
    }
  } else if (!signedInRecently(user)) {
    // Google / Apple / phone: no password, so prove it's you by signing in again.
    return jsonError("For your safety, sign out and sign in again, then delete your account.", 403);
  }

  const admin = createSupabaseAdminClient();

  try {
    await deleteAccountData(admin, user.id);
  } catch (error) {
    console.error("Failed to delete account data:", error);
    return jsonError("Failed to delete account", 500);
  }

  const { error } = await admin.auth.admin.deleteUser(user.id);

  if (error) {
    console.error("Failed to delete auth user:", error);
    return jsonError("Failed to delete account", 500);
  }

  // Clear this browser's session cookies.
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);

  return NextResponse.json({ success: true, data: { deleted: true } });
}
