/* ============================================================
 * A FORGOTTEN PASSWORD: a code by email, then a new password
 *
 * Shared by POST /api/auth/reset and the sign-in page.
 * Safe for the browser.
 * ============================================================ */

/** /auth/login?reset=1 opens it (from Settings → Change password). */
export const RESET_PARAM = "reset";

/** The code from the email. Supabase → Authentication sets its length, 6 to 10 digits. */
export const RESET_CODE_PATTERN = /^\d{6,10}$/;

/** Supabase emails one person at most one code a minute. */
export const RESET_WAIT_SECONDS = 60;

/** "dara@example.com" from what the user typed, or null when it can't be an email. */
export function normalizeEmail(input: unknown): string | null {
  const email = typeof input === "string" ? input.trim().toLowerCase() : "";
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}
