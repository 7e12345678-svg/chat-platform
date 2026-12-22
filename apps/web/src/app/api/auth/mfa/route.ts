import { NextResponse } from "next/server";

import {
  hasVerifiedFactor,
  normalizeTotpCode,
  readSessionClaims,
  verifiedTotpFactorId,
} from "@/lib/auth/mfa";
import { forgetCheckedSessions } from "@/lib/auth/requireUser";
import { sharedRateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

async function currentUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  return { supabase, user: error ? null : user };
}

/**
 * ============================================================
 * GET /api/auth/mfa
 * ============================================================
 *
 * data: { enabled, verified (this session passed the code
 * check), pendingFactorId (setup started but not finished) }
 */
export async function GET() {
  const { supabase, user } = await currentUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { aal } = await readSessionClaims(supabase);

  return NextResponse.json({
    success: true,
    data: {
      enabled: hasVerifiedFactor(user),
      verified: aal === "aal2",
    },
  });
}

/**
 * ============================================================
 * POST /api/auth/mfa
 * ============================================================
 *
 * { action: "enroll" }
 *   Start setup. data: { factorId, qrCode (SVG data URL), secret }
 * { action: "confirm", factorId, code }
 *   Finish setup with the first code from the app.
 * { action: "verify", code }
 *   Sign-in step 2: check the code of the verified factor.
 * { action: "disable", code }
 *   Turn two-factor login off (needs a current code).
 */
export async function POST(request: Request) {
  const { supabase, user } = await currentUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const body = await request.json().catch(() => null);
  const action = body?.action;

  if (action === "enroll") {
    if (hasVerifiedFactor(user)) {
      return jsonError("Two-factor login is already on", 409);
    }

    // Drop setups that were never finished.
    const { data: factors } = await supabase.auth.mfa.listFactors();

    for (const factor of factors?.all ?? []) {
      if (factor.status !== "verified") {
        await supabase.auth.mfa.unenroll({ factorId: factor.id });
      }
    }

    const { data, error } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}`,
    });

    if (error || !data) {
      console.error("MFA enroll failed:", error);
      return jsonError(
        error?.message?.toLowerCase().includes("disabled")
          ? "Two-factor login is not enabled for this project"
          : "Could not start two-factor setup",
        500,
      );
    }

    return NextResponse.json({
      success: true,
      data: { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret },
    });
  }

  if (action !== "confirm" && action !== "verify" && action !== "disable") {
    return jsonError("Unknown action", 400);
  }

  const code = normalizeTotpCode(body?.code);

  if (!code) {
    return jsonError("Enter the 6-digit code from your app", 400);
  }

  // Shared by all servers, so codes can't be guessed by spreading tries.
  const limited = await sharedRateLimitResponse("mfa", user.id);

  if (limited) {
    return limited;
  }

  const factorId =
    action === "confirm"
      ? typeof body?.factorId === "string"
        ? body.factorId
        : null
      : verifiedTotpFactorId(user);

  if (!factorId) {
    return jsonError(action === "confirm" ? "Start the setup again" : "Two-factor login is off", 400);
  }

  const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });

  if (verifyError) {
    return jsonError("That code didn't work. Check the time on your phone and try again.", 400);
  }

  if (action === "disable") {
    const { error } = await supabase.auth.mfa.unenroll({ factorId });

    if (error) {
      console.error("MFA unenroll failed:", error);
      return jsonError("Could not turn off two-factor login", 500);
    }

    forgetCheckedSessions(user.id);
    return NextResponse.json({ success: true, data: { enabled: false } });
  }

  forgetCheckedSessions(user.id);
  return NextResponse.json({ success: true, data: { enabled: true, verified: true } });
}
