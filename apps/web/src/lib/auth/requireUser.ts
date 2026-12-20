import { hasVerifiedFactor, readSessionClaims } from "@/lib/auth/mfa";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Require an authenticated Supabase user.
 *
 * Returns:
 * - User object when authenticated
 * - null when no valid session exists, or when the user has
 *   two-factor login on and hasn't entered the code yet
 *
 * Pass { allowPendingMfa: true } for the routes that finish
 * the two-factor step itself.
 */
export async function requireUser(options: { allowPendingMfa?: boolean } = {}) {
  const supabase = await createSupabaseServerClient();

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
