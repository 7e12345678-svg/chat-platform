/* ============================================================
 * ADMIN DASHBOARD (browser-safe)
 *
 * What GET /api/admin/dashboard answers and /admin/dashboard
 * shows: how many, never who or what they wrote.
 *
 * Keep in sync with
 * supabase/migrations/20270110000000_admin_dashboard.sql
 * ============================================================ */

/** Days the dashboard can look back, today included. */
export const DASHBOARD_RANGES = [7, 30, 90] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

/** deleted: taken back by its sender, so what it was is gone. */
export type MessageKind = "text" | "photo" | "video" | "voice" | "file" | "sticker" | "gif" | "poll" | "location" | "deleted";

/** How many in the period, and in the same stretch of time before it. */
export interface Change {
  now: number;
  before: number;
}

export interface DashboardDay {
  /** "2026-12-23" where the admin is. */
  day: string;
  messages: number;
  /** Different people who sent a message that day. */
  people: number;
  /** New accounts. */
  accounts: number;
}

export interface DashboardOverview {
  now: {
    accounts: number;
    online: number;
    openedToday: number;
    /** In the last 30 days. */
    openedMonth: number;
    openReports: number;
    /** null: could not be read. */
    databaseBytes: number | null;
    fileBytes: number | null;
  };
  period: Record<"messages" | "people" | "accounts" | "calls" | "answeredCalls" | "posts", Change>;
  /** Oldest first; the last one is today, so far. */
  days: DashboardDay[];
  /** Most first. */
  kinds: { kind: MessageKind; count: number }[];
  /** When the main content shows (p75 of the last 7 days, ms). null: not measured. */
  speed: { value: number; samples: number } | null;
}

/** What Supabase's Free plan includes (supabase.com/pricing). */
export const FREE_PLAN = { databaseBytes: 500 * 1024 ** 2, fileBytes: 1024 ** 3 };

export type FillLevel = "fine" | "filling" | "full";

/** Says so while there is still time to make room. */
export function fillLevel(used: number, limit: number): FillLevel {
  const share = used / limit;
  return share >= 0.9 ? "full" : share >= 0.75 ? "filling" : "fine";
}

/** A chart's axis: at most five round, whole numbers from 0 to at least `max`. */
export function axisTicks(max: number): number[] {
  const roughStep = Math.max(1, max / 4);
  const power = 10 ** Math.floor(Math.log10(roughStep));
  const step = [1, 2, 5, 10].map((digit) => digit * power).find((candidate) => candidate >= roughStep)!;
  const steps = Math.max(1, Math.ceil(max / step));

  return Array.from({ length: steps + 1 }, (_, index) => index * step);
}
