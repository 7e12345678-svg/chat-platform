/* ============================================================
 * ACTIVE SESSIONS (browser-safe helpers)
 * ============================================================ */

export interface ApiSession {
  id: string;
  createdAt: string;
  /** Last time the session was used / refreshed. */
  lastActiveAt: string;
  userAgent: string | null;
  ip: string | null;
  /** aal2 = passed two-factor login. */
  aal: string | null;
  current: boolean;
}

export interface SessionRow {
  id: string;
  created_at: string;
  updated_at: string | null;
  refreshed_at: string | null;
  user_agent: string | null;
  ip: string | null;
  aal: string | null;
}

export function mapSessionRow(row: SessionRow, currentSessionId: string | null): ApiSession {
  const candidates = [row.refreshed_at, row.updated_at, row.created_at]
    .filter((value): value is string => Boolean(value))
    .map((value) => ({ value, time: Date.parse(value) }))
    .filter((item) => !Number.isNaN(item.time))
    .sort((a, b) => b.time - a.time);

  return {
    id: row.id,
    createdAt: row.created_at,
    lastActiveAt: candidates[0] ? new Date(candidates[0].time).toISOString() : row.created_at,
    userAgent: row.user_agent,
    // inet values may come back as "1.2.3.4/32".
    ip: row.ip ? row.ip.replace(/\/\d+$/, "") : null,
    aal: row.aal,
    current: row.id === currentSessionId,
  };
}

/** "Chrome on macOS", "Safari on iPhone"… */
export function describeUserAgent(userAgent: string | null | undefined): { browser: string; os: string; icon: string } {
  const ua = userAgent ?? "";

  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macOS"
          : /Windows/.test(ua)
            ? "Windows"
            : /Linux/.test(ua)
              ? "Linux"
              : "Unknown device";

  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\/|FxiOS/.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS/.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : /node|undici|curl/i.test(ua)
              ? "Script"
              : "Browser";

  const icon = os === "iPhone" || os === "Android" ? "📱" : os === "iPad" ? "📲" : "💻";

  return { browser, os, icon };
}
