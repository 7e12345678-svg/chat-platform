import type { SupabaseClient, User } from "@supabase/supabase-js";

/* ============================================================
 * TWO-FACTOR LOGIN (TOTP authenticator apps)
 *
 * A user with a verified TOTP factor must pass a code check
 * after the password: their session is then "aal2". Until
 * then the API treats them as signed out (requireUser).
 * ============================================================ */

/** The user turned on two-factor login. */
export function hasVerifiedFactor(user: Pick<User, "factors"> | null | undefined): boolean {
  return Boolean(user?.factors?.some((factor) => factor.status === "verified"));
}

/** Payload of a JWT, without checking it (only use after getUser()). */
export function decodeJwtPayload(token: string | undefined | null): Record<string, unknown> | null {
  const part = token?.split(".")[1];

  if (!part) {
    return null;
  }

  try {
    const json = Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const payload = JSON.parse(json);
    return payload && typeof payload === "object" ? payload : null;
  } catch {
    return null;
  }
}

/**
 * aal + session id of the current cookie session. Call only
 * after supabase.auth.getUser() succeeded on the same client.
 */
export async function readSessionClaims(
  supabase: SupabaseClient,
): Promise<{ aal: string | null; sessionId: string | null }> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const payload = decodeJwtPayload(session?.access_token);

  return {
    aal: typeof payload?.aal === "string" ? payload.aal : null,
    sessionId: typeof payload?.session_id === "string" ? payload.session_id : null,
  };
}

/** The verified TOTP factor's id, if any. */
export function verifiedTotpFactorId(user: Pick<User, "factors"> | null | undefined): string | null {
  return (
    user?.factors?.find((factor) => factor.status === "verified" && factor.factor_type === "totp")?.id ?? null
  );
}

/** Six digits, spaces allowed while typing. */
export function normalizeTotpCode(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const code = value.replace(/\s+/g, "");
  return /^\d{6}$/.test(code) ? code : null;
}
