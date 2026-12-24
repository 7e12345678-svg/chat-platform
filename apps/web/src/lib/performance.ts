/* ============================================================
 * SPEED MEASUREMENTS (browser-safe)
 *
 * Each visit measures how fast the app felt (what the browser
 * reports) and how long the server took to answer, without
 * saying who it was (components/app/PerformanceReporter.tsx).
 * /admin/speed shows the result.
 *
 * Keep in sync with
 * supabase/migrations/20270102000000_performance.sql
 * ============================================================ */

/**
 * TTFB  the server starts to answer      FCP  something shows
 * LCP   the main content shows           INP  a tap shows its result
 * CLS   how much things jump around      api  one request to our server
 */
export const METRICS = ["TTFB", "FCP", "LCP", "INP", "CLS", "api"] as const;
export type Metric = (typeof METRICS)[number];

export const DEVICES = ["phone", "computer"] as const;
export type Device = (typeof DEVICES)[number];

export interface PerformanceSample {
  metric: Metric;
  /** Address without ids, e.g. "/api/posts/:id/like". */
  target: string;
  /** Milliseconds; CLS has no unit. */
  value: number;
}

export interface PerformanceReport {
  device: Device;
  samples: PerformanceSample[];
}

/** Samples per report, as the API accepts them. */
export const MAX_SAMPLES = 60;

/** p75: three out of four times it was at least this fast. */
export interface VitalSummary {
  metric: Exclude<Metric, "api">;
  samples: number;
  p75: number;
}

export interface RouteSummary {
  target: string;
  samples: number;
  p50: number;
  p75: number;
  p95: number;
}

export interface PerformanceOverview {
  vitals: VitalSummary[];
  /** Slowest first. */
  routes: RouteSummary[];
}

/* ---------------- good or bad? ---------------- */

export type Rating = "good" | "fair" | "poor";

/** Up to the first is good, above the second is poor (web.dev/vitals; api: ours). */
const LIMITS: Record<Metric, [number, number]> = {
  TTFB: [800, 1800],
  FCP: [1800, 3000],
  LCP: [2500, 4000],
  INP: [200, 500],
  CLS: [0.1, 0.25],
  api: [500, 2000],
};

export function rate(metric: Metric, value: number): Rating {
  const [good, poor] = LIMITS[metric];
  return value <= good ? "good" : value <= poor ? "fair" : "poor";
}

/* ---------------- addresses without ids ---------------- */

/** Every fixed word in the app's addresses; anything else is an id or a name. */
const WORDS = new Set(
  (
    "account activity admin api auth avatar blocks calls comments companion conversations cover dashboard end feed files folders follow friends " +
    "gif gifs group health heartbeat ice-servers image invite invites like link-preview lives log login logout members messages mfa mine parts password performance phone " +
    "pins polls posts prefs profile providers push reactions read recording reply reports requests reset save scheduled search session sessions " +
    "settings signal signup stars stories subscribe suggestions support test theme translate translations upload uploads users view watch"
  ).split(" "),
);

/** "/api/posts/6f9c…/like?x=1" → "/api/posts/:id/like". */
export function routeOf(address: string): string {
  const path = address.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0];
  const parts = path.split("/").filter(Boolean);

  return `/${parts.map((part) => (WORDS.has(part) ? part : ":id")).join("/")}`;
}
