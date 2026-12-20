import { NextResponse } from "next/server";

import { deleteAccountData, verifyPassword } from "@/lib/account";
import { requireUser } from "@/lib/auth/requireUser";
import { rateLimitResponse } from "@/lib/rate-limit";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * DELETE /api/account
 * ============================================================
 *
 * Body { password, confirm: "DELETE" }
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

  const limited = rateLimitResponse("password", user.id);

  if (limited) {
    return limited;
  }

  const body = await request.json().catch(() => null);

  if (body?.confirm !== "DELETE") {
    return jsonError('Type "DELETE" to confirm', 400);
  }

  if (typeof body?.password !== "string" || !body.password) {
    return jsonError("Password is required", 400);
  }

  if (!user.email || !(await verifyPassword(user.email, body.password))) {
    return jsonError("Password is incorrect", 400);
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
