/* Why a Google / Apple sign-in came back to /auth/login?error=… */

const MESSAGES = {
  cancelled: "Sign-in was cancelled. Try again.",
  failed: "Couldn't finish signing in. Try again.",
} as const;

export type SignInError = keyof typeof MESSAGES;

/** Text for a known code; null for anything else in the URL. */
export function signInErrorMessage(code: string | null): string | null {
  return code && Object.hasOwn(MESSAGES, code) ? MESSAGES[code as SignInError] : null;
}
