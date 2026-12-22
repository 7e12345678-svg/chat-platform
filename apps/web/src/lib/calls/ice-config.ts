import { getIceServers } from "./call-controller";

/* ============================================================
 * ICE SERVERS FOR CALLS (browser)
 *
 * Asks the app for STUN + TURN relay servers (see lib/calls/turn)
 * and keeps the answer for an hour; the credentials last much
 * longer. When the app can't be asked, calls still start with
 * STUN only (and a TURN server from NEXT_PUBLIC_TURN_*, if set).
 * ============================================================ */

const KEEP_MS = 60 * 60_000;

let cache: { servers: RTCIceServer[]; until: number } | null = null;
let pending: Promise<RTCIceServer[]> | null = null;

/** Tests start clean. */
export function clearIceServerCache() {
  cache = null;
  pending = null;
}

async function request(fetcher: typeof fetch, now: number): Promise<RTCIceServer[]> {
  try {
    const response = await fetcher("/api/calls/ice-servers", {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    const body = (await response.json().catch(() => null)) as { data?: { iceServers?: unknown } } | null;
    const servers = body?.data?.iceServers;

    if (response.ok && Array.isArray(servers) && servers.length > 0) {
      cache = { servers: servers as RTCIceServer[], until: now + KEEP_MS };
      return cache.servers;
    }
  } catch (error) {
    console.warn("[call] could not load ICE servers:", error);
  }

  return getIceServers();
}

/** Never fails: the app's servers, or STUN only. */
export function loadIceServers(fetcher: typeof fetch = fetch, now = Date.now()): Promise<RTCIceServer[]> {
  if (cache && cache.until > now) {
    return Promise.resolve(cache.servers);
  }

  pending ??= request(fetcher, now).finally(() => {
    pending = null;
  });

  return pending;
}
