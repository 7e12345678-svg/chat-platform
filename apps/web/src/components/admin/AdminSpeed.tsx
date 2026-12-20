"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useState } from "react";
import { ArrowLeft, CircleCheck, Gauge, OctagonAlert, TriangleAlert } from "lucide-react";

import { AdminsOnly } from "@/components/admin/AdminsOnly";
import { getLocale, t, tn } from "@/lib/i18n";
import { rate, type Device, type Metric, type PerformanceOverview, type Rating } from "@/lib/performance";

/* ============================================================
 * /admin/speed: how fast the app is for the people using it
 * (profiles.is_admin only). See src/lib/performance.ts.
 *
 * Every number is the p75: three out of four times it was at
 * least this fast, so one slow phone doesn't decide it.
 * ============================================================ */

const DEVICES: { id: Device | null; label: string }[] = [
  { id: null, label: "Everyone" },
  { id: "phone", label: "Phones" },
  { id: "computer", label: "Computers" },
];

const VITALS: Record<Exclude<Metric, "api">, string> = {
  LCP: "The main content shows",
  INP: "A tap gets an answer",
  CLS: "Things jump around",
  FCP: "Something shows",
  TTFB: "The server starts to answer",
};

const RATINGS: Record<Rating, { label: string; icon: typeof CircleCheck; color: string }> = {
  good: { label: "Good", icon: CircleCheck, color: "text-(--success)" },
  fair: { label: "Needs work", icon: TriangleAlert, color: "text-(--warning)" },
  poor: { label: "Poor", icon: OctagonAlert, color: "text-(--danger)" },
};

function formatNumber(value: number, digits = 0) {
  return value.toLocaleString(getLocale() === "km" ? "km-KH" : "en-US", { maximumFractionDigits: digits });
}

/** 640 → "640 ms", 1900 → "1.9 s". CLS has no unit. */
function formatValue(metric: Metric, value: number) {
  if (metric === "CLS") return formatNumber(value, 2);
  return value < 1000 ? `${formatNumber(value)} ms` : `${formatNumber(value / 1000, 1)} s`;
}

function Verdict({ metric, value }: { metric: Metric; value: number }) {
  const { label, icon: Icon, color } = RATINGS[rate(metric, value)];

  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-(--text-secondary)">
      <Icon aria-hidden="true" size={14} className={color} /> {t(label)}
    </span>
  );
}

type Answer = { overview: PerformanceOverview } | { status: 401 | 403 } | { message: string };

async function load(device: Device | null): Promise<Answer> {
  try {
    const response = await fetch(`/api/admin/performance${device ? `?device=${device}` : ""}`, { cache: "no-store" });
    const result = await response.json().catch(() => null);

    if (response.status === 401 || response.status === 403) return { status: response.status };
    if (!response.ok || !result?.success) return { message: result?.message ?? "Something went wrong" };
    return { overview: result.data as PerformanceOverview };
  } catch {
    return { message: "Network error. Please try again." };
  }
}

export default function AdminSpeed() {
  const router = useRouter();
  const [device, setDevice] = useState<Device | null>(null);
  const [overview, setOverview] = useState<PerformanceOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    void load(device).then((answer) => {
      if (cancelled) return;

      if ("overview" in answer) {
        setOverview(answer.overview);
      } else if ("message" in answer) {
        setError(answer.message);
      } else if (answer.status === 403) {
        setForbidden(true);
      } else {
        router.replace("/auth/login");
        return;
      }

      setIsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [device, router]);

  if (forbidden) {
    return <AdminsOnly />;
  }

  const isEmpty = overview?.vitals.length === 0 && overview.routes.length === 0;
  const slowest = Math.max(1, ...(overview?.routes.map((route) => route.p75) ?? []));

  return (
    <main className="min-h-dvh bg-(--background) text-(--text-primary)">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-(--border) bg-(--background) px-4 py-3">
        <div className="flex items-center gap-3">
          <Link href="/admin" className="rounded-md p-1.5 text-(--text-secondary) hover:bg-(--surface-hover)" aria-label={t("Moderation")}>
            <ArrowLeft aria-hidden="true" size={20} />
          </Link>
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Gauge aria-hidden="true" size={20} className="text-(--primary)" /> {t("Speed")}
          </h1>
        </div>
        <div className="flex gap-1 rounded-xl bg-(--surface) p-1" role="tablist">
          {DEVICES.map((item) => (
            <button
              key={item.label}
              type="button"
              role="tab"
              aria-selected={device === item.id}
              onClick={() => {
                if (device === item.id) return;
                setError(null);
                setIsLoading(true);
                setDevice(item.id);
              }}
              className={[
                "rounded-lg px-3 py-1 text-xs font-medium",
                device === item.id ? "bg-(--primary) text-white" : "text-(--text-secondary) hover:bg-(--surface-hover)",
              ].join(" ")}
            >
              {t(item.label)}
            </button>
          ))}
        </div>
      </header>

      <div className="mx-auto max-w-3xl space-y-4 p-4">
        {error && (
          <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
            {t(error)}
          </p>
        )}

        {!overview && isLoading && <p className="py-10 text-center text-sm text-(--text-muted)">{t("Loading...")}</p>}

        {isEmpty && (
          <p className="py-10 text-center text-sm text-(--text-muted)">
            {t("No measurements yet. They arrive when people close or leave the app.")}
          </p>
        )}

        {overview && !isEmpty && (
          <div
            aria-busy={isLoading}
            className={["space-y-4 transition-opacity", isLoading ? "opacity-50" : ""].join(" ")}
          >
            <p className="text-sm text-(--text-secondary)">
              {t("The last 7 days. Three out of four times it was at least this fast.")}
            </p>

            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {overview.vitals.map(({ metric, p75, samples }) => (
                <li key={metric} className="flex flex-col rounded-2xl border border-(--border) bg-(--surface) p-4">
                  <span className="text-xs text-(--text-secondary)">{t(VITALS[metric])}</span>
                  <span className="mt-1 text-2xl font-semibold">{formatValue(metric, p75)}</span>
                  <span className="mt-1">
                    <Verdict metric={metric} value={p75} />
                  </span>
                  <span className="mt-2 text-[11px] text-(--text-muted)">
                    {metric} · {tn(samples, "{n} measurement", "{n} measurements")}
                  </span>
                </li>
              ))}
            </ul>

            {overview.routes.length > 0 && (
              <section className="rounded-2xl border border-(--border) bg-(--surface)">
                <div className="border-b border-(--border) px-4 py-3">
                  <h2 id="waiting" className="text-sm font-semibold">
                    {t("Waiting for the server")}
                  </h2>
                  <p className="mt-0.5 text-xs text-(--text-muted)">{t("The slowest first. Fix these before the others.")}</p>
                </div>

                <ol aria-labelledby="waiting" className="divide-y divide-(--border-subtle)">
                  {overview.routes.map(({ target, samples, p50, p75, p95 }) => (
                    <li key={target} className="px-4 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="min-w-0 font-mono text-xs">
                          {/* A long address continues on the next line after a slash. */}
                          {target.split("/").map((part, index) => (
                            <Fragment key={index}>
                              {index > 0 && (
                                <>
                                  /<wbr />
                                </>
                              )}
                              {part}
                            </Fragment>
                          ))}
                        </span>
                        <span className="flex shrink-0 items-center gap-3">
                          <Verdict metric="api" value={p75} />
                          <span className="w-16 text-right text-sm font-semibold tabular-nums">{formatValue("api", p75)}</span>
                        </span>
                      </div>
                      <div
                        aria-hidden="true"
                        className="mt-2 h-1.5 min-w-1 rounded-r bg-(--primary)"
                        style={{ width: `${(p75 / slowest) * 100}%` }}
                      />
                      <p className="mt-1.5 text-xs text-(--text-muted)">
                        {t("Half within {half} · 95% within {most}", { half: formatValue("api", p50), most: formatValue("api", p95) })}
                        {" · "}
                        {tn(samples, "{n} request", "{n} requests")}
                      </p>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
