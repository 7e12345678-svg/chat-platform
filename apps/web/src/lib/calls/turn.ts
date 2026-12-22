/* ============================================================
 * TURN RELAY (Cloudflare Realtime TURN) — server only
 *
 * Two phones on different networks often can't reach each other
 * directly (mobile carriers put many phones behind one address).
 * A TURN server then relays the call. Cloudflare hands out
 * credentials that work for a while; the long-lived key stays
 * here on the server and only those credentials go to browsers.
 *
 * Env: CLOUDFLARE_TURN_KEY_ID, CLOUDFLARE_TURN_KEY_API_TOKEN.
 * Without them, calls use STUN only, as before.
 * ============================================================ */

/** How long credentials work: a day. */
export const TURN_TTL_SECONDS = 24 * 60 * 60;

/** New credentials once less than this is left, so any handed out last for hours. */
const REFRESH_WHEN_LEFT_MS = (TURN_TTL_SECONDS / 2) * 1000;

let cache: { servers: RTCIceServer[]; expiresAt: number } | null = null;
let pending: Promise<RTCIceServer[] | null> | null = null;

/** Tests start clean. */
export function clearTurnCache() {
  cache = null;
  pending = null;
}

function isIceServer(value: unknown): value is RTCIceServer {
  const urls = (value as { urls?: unknown } | null)?.urls;
  return typeof urls === "string" || (Array.isArray(urls) && urls.length > 0 && urls.every((url) => typeof url === "string"));
}

async function requestCredentials(keyId: string, token: string, fetcher: typeof fetch, now: number) {
  try {
    const response = await fetcher(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: TURN_TTL_SECONDS }),
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      },
    );

    if (!response.ok) {
      console.error("Cloudflare TURN refused:", response.status);
      return null;
    }

    const body = (await response.json().catch(() => null)) as { iceServers?: unknown } | null;
    const servers = body?.iceServers;

    if (!Array.isArray(servers) || servers.length === 0 || !servers.every(isIceServer)) {
      console.error("Cloudflare TURN answered without ICE servers");
      return null;
    }

    cache = { servers, expiresAt: now + TURN_TTL_SECONDS * 1000 };
    return servers;
  } catch (error) {
    console.error("Cloudflare TURN request failed:", error);
    return null;
  }
}

/** ICE servers with TURN relays, or null when TURN is off or unreachable. */
export async function getTurnIceServers(fetcher: typeof fetch = fetch, now = Date.now()): Promise<RTCIceServer[] | null> {
  const keyId = process.env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const token = process.env.CLOUDFLARE_TURN_KEY_API_TOKEN?.trim();

  if (!keyId || !token) {
    return null;
  }

  if (cache && cache.expiresAt - now > REFRESH_WHEN_LEFT_MS) {
    return cache.servers;
  }

  pending ??= requestCredentials(keyId, token, fetcher, now).finally(() => {
    pending = null;
  });

  return pending;
}
