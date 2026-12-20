import type { SupabaseClient, User } from "@supabase/supabase-js";

import { hasVerifiedFactor, readSessionClaims } from "@/lib/auth/mfa";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/* ============================================================
 * REQUIRE USER
 *
 * Fast path: the access token is checked locally against the
 * project's signing keys (getClaims; the keys are cached), so
 * most API calls skip the round trip to Supabase Auth.
 *
 * Once a minute per session the full check runs again
 * (getUser), which notices a signed-out / revoked session and
 * a newly turned-on two-factor login.
 * ============================================================ */

/** The signed-in user, as the API routes need it. */
export interface AuthUser {
  id: string;
  email: string | null;
}

const SESSION_CHECK_MS = 60_000;
const MAX_CACHED_SESSIONS = 5_000;

interface SessionCheck {
  userId: string;
  hasFactor: boolean;
  at: number;
}

const checkedSessions = new Map<string, SessionCheck>();

/** Forget the cached checks of a user (after two-factor changes). */
export function forgetCheckedSessions(userId: string): void {
  for (const [sessionId, check] of checkedSessions) {
    if (check.userId === userId) {
      checkedSessions.delete(sessionId);
    }
  }
}

/** Tests: start with an empty cache. */
export function resetCheckedSessions(): void {
  checkedSessions.clear();
}

function rememberSession(sessionId: string, check: SessionCheck): void {
  if (checkedSessions.size >= MAX_CACHED_SESSIONS) {
    // Oldest first: Map keeps insertion order.
    const oldest = checkedSessions.keys().next().value;
    if (oldest !== undefined) checkedSessions.delete(oldest);
  }

  checkedSessions.delete(sessionId);
  checkedSessions.set(sessionId, check);
}

/** Full server check: session still exists, two-factor state. */
async function checkSession(supabase: SupabaseClient, userId: string): Promise<SessionCheck | null> {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user || user.id !== userId) {
    return null;
  }

  return { userId, hasFactor: hasVerifiedFactor(user), at: Date.now() };
}

/**
 * Require an authenticated Supabase user.
 *
 * Returns null when no valid session exists, or when the user
 * has two-factor login on and hasn't entered the code yet.
 *
 * { fresh: true } always asks Supabase Auth and returns the
 * full User: for password, account and two-factor changes.
 * { allowPendingMfa: true } (implies fresh) is for the routes
 * that finish the two-factor step itself.
 */
export async function requireUser(options: { fresh: true } | { allowPendingMfa: true }): Promise<User | null>;
export async function requireUser(options?: { fresh?: false; allowPendingMfa?: false }): Promise<AuthUser | null>;
export async function requireUser(
  options: { fresh?: boolean; allowPendingMfa?: boolean } = {},
): Promise<User | AuthUser | null> {
  const supabase = await createSupabaseServerClient();

  if (options.fresh || options.allowPendingMfa) {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return null;
    }

    if (!options.allowPendingMfa && hasVerifiedFactor(user)) {
      const { aal } = await readSessionClaims(supabase);

      if (aal !== "aal2") {
        return null;
      }
    }

    return user;
  }

  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;

  if (error || !claims || typeof claims.sub !== "string" || !claims.sub) {
    return null;
  }

  const userId = claims.sub;
  const sessionId = typeof claims.session_id === "string" ? claims.session_id : null;
  const cached = sessionId ? checkedSessions.get(sessionId) : undefined;
  let check: SessionCheck | null =
    cached && cached.userId === userId && Date.now() - cached.at < SESSION_CHECK_MS ? cached : null;

  if (!check) {
    check = await checkSession(supabase, userId);

    if (!check) {
      if (sessionId) checkedSessions.delete(sessionId);
      return null;
    }

    if (sessionId) rememberSession(sessionId, check);
  }

  if (check.hasFactor && claims.aal !== "aal2") {
    return null;
  }

  return { id: userId, email: typeof claims.email === "string" ? claims.email : null };
}
