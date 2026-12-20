/* ============================================================
 * SIGN-IN PROVIDERS
 *
 * Which ways to sign in are turned on in Supabase
 * (Authentication → Providers). Read from the public
 * /auth/v1/settings endpoint and kept for 5 minutes, so the
 * login page only offers what works.
 * Server only (uses fetch with the project's publishable key).
 * ============================================================ */

export interface AuthProviders {
  google: boolean;
  apple: boolean;
  phone: boolean;
}

const CACHE_MS = 5 * 60_000;

let cached: { value: AuthProviders; at: number } | null = null;

const NONE: AuthProviders = { google: false, apple: false, phone: false };

export async function readAuthProviders(now: number = Date.now()): Promise<AuthProviders> {
  if (cached && now - cached.at < CACHE_MS) {
    return cached.value;
  }

  const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
    headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! },
    cache: "no-store",
  }).catch(() => null);

  const settings = response?.ok ? await response.json().catch(() => null) : null;
  const external = settings?.external;

  if (!external || typeof external !== "object") {
    // Unknown: don't cache, try again next time.
    return NONE;
  }

  const value: AuthProviders = {
    google: external.google === true,
    apple: external.apple === true,
    phone: external.phone === true,
  };

  cached = { value, at: now };
  return value;
}

/** Tests: forget the cached settings. */
export function resetAuthProvidersCache() {
  cached = null;
}
