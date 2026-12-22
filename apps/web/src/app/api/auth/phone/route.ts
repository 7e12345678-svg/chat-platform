import { NextResponse } from "next/server";

import { hasVerifiedFactor } from "@/lib/auth/mfa";
import { maskPhone, normalizePhone, PHONE_CODE_PATTERN } from "@/lib/auth/phone";
import { sharedRateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/* ============================================================
 * POST /api/auth/phone
 *
 * Sign in (or sign up) with a phone number:
 *   { action: "send", phone }         → texts a 6-digit code
 *   { action: "verify", phone, code } → signs in (cookies)
 *
 * A new number creates the account; the on_auth_user_created
 * trigger gives it a profile. Supabase sends the SMS through
 * the provider set in Authentication → Providers → Phone.
 * ============================================================ */

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/** Supabase's wording for a turned-off provider. */
const isDisabled = (error: { code?: string; message: string }) =>
  error.code === "phone_provider_disabled" || /provider.*(disabled|not enabled)|unsupported phone provider/i.test(error.message);

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const phone = normalizePhone(body?.phone);

  if (!phone) {
    return jsonError("Enter a valid phone number", 400);
  }

  const supabase = await createSupabaseServerClient();

  if (body?.action === "send") {
    // Per number and per network, so no one can text many numbers.
    // Shared by all servers: every SMS costs money.
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const limited =
      (await sharedRateLimitResponse("phoneCodeIp", ip)) ?? (await sharedRateLimitResponse("phoneCode", phone));

    if (limited) {
      return limited;
    }

    const { error } = await supabase.auth.signInWithOtp({ phone, options: { shouldCreateUser: true } });

    if (error) {
      console.error(`Phone code for ${maskPhone(phone)} failed:`, error.message);

      if (isDisabled(error)) {
        return jsonError("Phone sign-in isn't set up yet", 503);
      }

      return jsonError("Couldn't send the code. Check the number and try again.", 400);
    }

    return NextResponse.json({ success: true, data: { phone } });
  }

  if (body?.action === "verify") {
    const code = typeof body.code === "string" ? body.code.trim() : "";

    if (!PHONE_CODE_PATTERN.test(code)) {
      return jsonError("Enter the 6-digit code", 400);
    }

    const limited = await sharedRateLimitResponse("phoneVerify", phone);

    if (limited) {
      return limited;
    }

    const { data, error } = await supabase.auth.verifyOtp({ phone, token: code, type: "sms" });

    if (error || !data.user) {
      return jsonError("That code is wrong or has expired", 401);
    }

    return NextResponse.json({
      success: true,
      data: { mfaRequired: hasVerifiedFactor(data.user) },
    });
  }

  return jsonError("Unknown action", 400);
}
