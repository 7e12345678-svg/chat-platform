import { NextResponse } from "next/server";

import { hasPassword, NewPasswordSchema } from "@/lib/account";
import { normalizeEmail, RESET_CODE_PATTERN } from "@/lib/auth/password-reset";
import { forgetCheckedSessions } from "@/lib/auth/requireUser";
import { sharedRateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient, createSupabasePublicClient } from "@/lib/supabase/server";

/* ============================================================
 * POST /api/auth/reset
 *
 * A forgotten password:
 *   { action: "send", email }                   → emails a code
 *   { action: "change", email, code, password } → saves the new one
 *
 * A code and not a link: on iPhone a link opens in Safari, not
 * in the installed app. Supabase sends the email, through the
 * SMTP server set in its dashboard, with the text of
 * supabase/templates/reset-password.html.
 *
 * This signs nobody in. People sign in with the new password
 * afterwards, so two-factor login still asks for its code.
 * ============================================================ */

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/** Supabase's wording when this person got a code less than a minute ago. */
const SENT_JUST_NOW = /only request this after/i;

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const email = normalizeEmail(body?.email);

  if (!email) {
    return jsonError("Enter a valid email", 400);
  }

  if (body.action === "send") {
    return sendCode(email, request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown");
  }

  if (body.action === "change") {
    return changePassword(email, body.code, body.password);
  }

  return jsonError("Unknown action", 400);
}

async function sendCode(email: string, ip: string) {
  // Shared by all servers: every email counts against the mail quota.
  const limited =
    (await sharedRateLimitResponse("resetCodeIp", ip)) ?? (await sharedRateLimitResponse("resetCode", email));

  if (limited) {
    return limited;
  }

  const { error } = await createSupabasePublicClient().auth.resetPasswordForEmail(email);

  // An email nobody uses is no error, so the answer doesn't tell who has an
  // account. A code sent just now isn't one either: it still works.
  if (error && !SENT_JUST_NOW.test(error.message)) {
    console.error("Password code not emailed:", error.code ?? error.name, error.message.replaceAll(email, "…"));
    return jsonError("The email couldn't be sent. Try again later.", 503);
  }

  return NextResponse.json({ success: true });
}

async function changePassword(email: string, typedCode: unknown, typedPassword: unknown) {
  const code = typeof typedCode === "string" ? typedCode.replace(/\s/g, "") : "";

  if (!RESET_CODE_PATTERN.test(code)) {
    return jsonError("Enter the code from the email", 400);
  }

  // Checked first: a code works only once.
  const password = NewPasswordSchema.safeParse(typedPassword);

  if (!password.success) {
    return jsonError(password.error.issues[0].message, 400);
  }

  const limited = await sharedRateLimitResponse("resetVerify", email);

  if (limited) {
    return limited;
  }

  const supabase = createSupabasePublicClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "recovery" });

  if (error || !data.user) {
    return jsonError("That code is wrong or has expired", 401);
  }

  if (!hasPassword(data.user)) {
    await supabase.auth.signOut({ scope: "local" });
    return jsonError("Your account signs in with Google, Apple or a phone number, so it has no password.", 400);
  }

  const { error: saveError } = await createSupabaseAdminClient().auth.admin.updateUserById(data.user.id, {
    password: password.data,
  });

  if (saveError) {
    console.error("Failed to save the new password:", saveError.code ?? saveError.name, saveError.message);
    await supabase.auth.signOut({ scope: "local" });
    return jsonError("Couldn't save the new password. Ask for a new code and try a stronger one.", 500);
  }

  // Someone who knew the old password may still be signed in somewhere.
  const { error: signOutError } = await supabase.auth.signOut({ scope: "global" });
  forgetCheckedSessions(data.user.id);

  if (signOutError) {
    console.error("Password changed, but other devices stay signed in:", signOutError.message);
  }

  return NextResponse.json({ success: true });
}
