import { NextResponse, type NextRequest } from "next/server";

import type { SignInError } from "@/lib/auth/sign-in-error";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/* ============================================================
 * GET /auth/callback
 *
 * Google / Apple send the user back here with ?code=… after
 * they agree. Trade the code for a session (cookies), then go
 * to the app; the proxy asks for the 2FA code if the account
 * has one. New users get their profile from the
 * on_auth_user_created trigger.
 * ============================================================ */

/** A fixed code, not text: anyone can write a link to the login page. */
function toLogin(request: NextRequest, reason: SignInError) {
  const url = new URL("/auth/login", request.url);
  url.searchParams.set("error", reason);
  return NextResponse.redirect(url);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const providerError = params.get("error");

  if (providerError) {
    console.error("OAuth provider error:", providerError, params.get("error_description"));
    return toLogin(request, providerError === "access_denied" ? "cancelled" : "failed");
  }

  const code = params.get("code");

  if (!code) {
    return toLogin(request, "cancelled");
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    console.error("OAuth sign-in failed:", error.message);
    return toLogin(request, "failed");
  }

  return NextResponse.redirect(new URL("/", request.url));
}
