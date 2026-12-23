"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  CircleCheck,
  Gauge,
  LayoutDashboard,
  Minus,
  OctagonAlert,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";

import { AdminsOnly } from "@/components/admin/AdminsOnly";
import { formatBytes, formatClock, formatDay, formatNumber, formatValue, Verdict } from "@/components/admin/figures";
import { TrendChart } from "@/components/admin/TrendChart";
import {
  DASHBOARD_RANGES,
  fillLevel,
  FREE_PLAN,
  type Change,
  type DashboardOverview,
  type DashboardRange,
  type FillLevel,
  type MessageKind,
} from "@/lib/dashboard";
import { t } from "@/lib/i18n";

/* ============================================================
 * /admin/dashboard: how much the app is used, by how many, and
 * what needs attention (profiles.is_admin only).
 *
 * "Right now" is always about now; the buttons under it choose
 * the days for everything below them.
 * ============================================================ */

/** Counted again this often while someone looks. */
const REFRESH_MS = 60_000;

const KINDS: Record<MessageKind, string> = {
  text: "Text",
  photo: "Photos",
  video: "Videos",
  voice: "Voice messages",
  file: "Files",
  sticker: "Stickers",
  gif: "GIFs",
  poll: "Polls",
  location: "Locations",
  deleted: "Deleted since",
};

const LEVELS: Record<FillLevel, { color: string; warning: { icon: typeof TriangleAlert; label: string } | null }> = {
  fine: { color: "var(--primary)", warning: null },
  filling: { color: "var(--warning)", warning: { icon: TriangleAlert, label: "Filling up" } },
  full: { color: "var(--danger)", warning: { icon: OctagonAlert, label: "Almost full" } },
};

const cardClass = "rounded-2xl border border-(--border) bg-(--surface) p-4";
/** A line under a number. An icon in it stays beside the first words. */
const noteClass = "mt-1 flex items-start gap-1 text-xs text-(--text-secondary) [&>svg]:mt-px [&>svg]:shrink-0";
const iconLinkClass = "rounded-md p-1.5 text-(--text-secondary) hover:bg-(--surface-hover)";

/* ---------------- parts ---------------- */

function Figure({ title, value }: { title: string; value: string }) {
  return (
    <>
      <h3 className="text-xs text-(--text-secondary)">{title}</h3>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
    </>
  );
}

function Tile({ title, value, href, children }: { title: string; value: string; href?: string; children: ReactNode }) {
  const content = (
    <>
      <Figure title={title} value={value} />
      {children}
    </>
  );

  return (
    <li>
      {href ? (
        <Link href={href} className={`${cardClass} block h-full transition-colors hover:bg-(--surface-hover)`}>
          {content}
        </Link>
      ) : (
        <div className={`${cardClass} h-full`}>{content}</div>
      )}
    </li>
  );
}

/** How much of the free room is used. */
function Room({ title, used, limit }: { title: string; used: number | null; limit: number }) {
  if (used === null) {
    return (
      <Tile title={title} value="–">
        <p className={noteClass}>{t("Couldn't be read")}</p>
      </Tile>
    );
  }

  const { color, warning } = LEVELS[fillLevel(used, limit)];

  return (
    <Tile title={title} value={formatBytes(used)}>
      <div
        role="meter"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        aria-valuetext={`${formatBytes(used)} / ${formatBytes(limit)}`}
        className="mt-2 h-1.5 overflow-hidden rounded-full"
        style={{ background: `color-mix(in srgb, ${color} 22%, transparent)` }}
      >
        <div className="h-full min-w-1 rounded-full" style={{ width: `${Math.min(100, (used / limit) * 100)}%`, background: color }} />
      </div>
      {warning && (
        <p className={noteClass}>
          <warning.icon aria-hidden="true" size={14} style={{ color }} /> {t(warning.label)}
        </p>
      )}
      <p className={noteClass}>{t("Supabase's Free plan includes {limit}", { limit: formatBytes(limit) })}</p>
    </Tile>
  );
}

/** More or fewer than just before? */
function Compared({ change, days }: { change: Change; days: number }) {
  const difference = change.now - change.before;
  const values = { n: formatNumber(Math.abs(difference)), days };

  return (
    <p className={noteClass}>
      {difference > 0 ? (
        <>
          <TrendingUp aria-hidden="true" size={14} className="text-(--success)" /> {t("{n} more than the {days} days before", values)}
        </>
      ) : difference < 0 ? (
        <>
          <TrendingDown aria-hidden="true" size={14} className="text-(--danger)" /> {t("{n} fewer than the {days} days before", values)}
        </>
      ) : (
        <>
          <Minus aria-hidden="true" size={14} /> {t("Same as the {days} days before", values)}
        </>
      )}
    </p>
  );
}

function TrendCard({
  title,
  change,
  days,
  points,
  describe,
  className,
}: {
  title: string;
  change: Change;
  days: number;
  points: { day: string; value: number }[];
  describe: (value: number) => string;
  className: string;
}) {
  return (
    <li className={`${cardClass} flex flex-col ${className}`}>
      <Figure title={title} value={formatNumber(change.now)} />
      <Compared change={change} days={days} />
      <TrendChart label={title} points={points} describe={describe} />
    </li>
  );
}

/* ---------------- page ---------------- */

type Answer = { overview: DashboardOverview } | { status: 401 | 403 } | { message: string };

async function load(days: DashboardRange): Promise<Answer> {
  const query = new URLSearchParams({ days: String(days), tz: Intl.DateTimeFormat().resolvedOptions().timeZone });

  try {
    const response = await fetch(`/api/admin/dashboard?${query}`, { cache: "no-store" });
    const result = await response.json().catch(() => null);

    if (response.status === 401 || response.status === 403) return { status: response.status };
    if (!response.ok || !result?.success) return { message: result?.message ?? "Something went wrong" };
    return { overview: result.data as DashboardOverview };
  } catch {
    return { message: "Network error. Please try again." };
  }
}

export default function AdminDashboard() {
  const router = useRouter();
  const [days, setDays] = useState<DashboardRange>(30);
  /** Counts up to load again. */
  const [round, setRound] = useState(0);
  /** The numbers on screen, and the days they are about. */
  const [shown, setShown] = useState<{ overview: DashboardOverview; days: DashboardRange; at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    void load(days).then((answer) => {
      if (cancelled) return;

      if ("overview" in answer) {
        setShown({ overview: answer.overview, days, at: Date.now() });
        setError(null);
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
  }, [days, round, router]);

  useEffect(() => {
    const again = () => {
      if (!document.hidden) setRound((value) => value + 1);
    };

    const timer = window.setInterval(again, REFRESH_MS);
    document.addEventListener("visibilitychange", again);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, []);

  if (forbidden) {
    return <AdminsOnly />;
  }

  return (
    <main className="min-h-dvh bg-(--background) text-(--text-primary)">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-(--border) bg-(--background) px-4 py-3">
        <div className="flex items-center gap-3">
          <Link href="/" className={iconLinkClass} aria-label={t("Back to chats")}>
            <ArrowLeft aria-hidden="true" size={20} />
          </Link>
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <LayoutDashboard aria-hidden="true" size={20} className="text-(--primary)" /> {t("Dashboard")}
          </h1>
          <div className="flex">
            <Link href="/admin" className={iconLinkClass} aria-label={t("Moderation")} title={t("Moderation")}>
              <ShieldCheck aria-hidden="true" size={20} />
            </Link>
            <Link href="/admin/speed" className={iconLinkClass} aria-label={t("Speed")} title={t("Speed")}>
              <Gauge aria-hidden="true" size={20} />
            </Link>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setError(null);
            setIsLoading(true);
            setRound((value) => value + 1);
          }}
          disabled={isLoading}
          aria-label={t("Refresh")}
          title={t("Refresh")}
          className={`${iconLinkClass} disabled:opacity-50`}
        >
          <RefreshCw aria-hidden="true" size={18} className={isLoading ? "animate-spin" : ""} />
        </button>
      </header>

      <div className="mx-auto max-w-5xl space-y-6 p-4">
        {error && (
          <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
            {t(error)}
          </p>
        )}

        {!shown && isLoading && <p className="py-10 text-center text-sm text-(--text-muted)">{t("Loading...")}</p>}

        {shown && (
          <>
            <RightNow overview={shown.overview} at={shown.at} />
            <Activity
              overview={shown.overview}
              days={shown.days}
              chosen={days}
              onChoose={(range) => {
                if (range === days) return;
                setError(null);
                setIsLoading(true);
                setDays(range);
              }}
              isLoading={isLoading}
            />
          </>
        )}
      </div>
    </main>
  );
}

function RightNow({ overview: { now, speed }, at }: { overview: DashboardOverview; at: number }) {
  return (
    <section aria-labelledby="now" className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="now" className="text-sm font-semibold">
          {t("Right now")}
        </h2>
        <p className="text-xs text-(--text-muted)">{t("Updated {time}", { time: formatClock(at) })}</p>
      </div>

      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Tile title={t("Online now")} value={formatNumber(now.online)}>
          <p className={noteClass}>{t("{n} opened the app today", { n: formatNumber(now.openedToday) })}</p>
        </Tile>

        <Tile title={t("Accounts")} value={formatNumber(now.accounts)}>
          <p className={noteClass}>{t("{n} opened the app in the last 30 days", { n: formatNumber(now.openedMonth) })}</p>
        </Tile>

        <Tile title={t("Open reports")} value={formatNumber(now.openReports)} href="/admin">
          <p className={noteClass}>
            {now.openReports > 0 ? (
              <>
                <TriangleAlert aria-hidden="true" size={14} className="text-(--warning)" /> {t("Waiting for you")}
              </>
            ) : (
              <>
                <CircleCheck aria-hidden="true" size={14} className="text-(--success)" /> {t("Nothing to review")}
              </>
            )}
          </p>
        </Tile>

        <Tile title={t("Speed")} value={speed ? formatValue("LCP", speed.value) : "–"} href="/admin/speed">
          {speed ? (
            <>
              <p className={noteClass}>
                <Verdict metric="LCP" value={speed.value} />
              </p>
              <p className={noteClass}>{t("Until the main content shows")}</p>
            </>
          ) : (
            <p className={noteClass}>{t("No measurements yet. They arrive when people close or leave the app.")}</p>
          )}
        </Tile>

        <Room title={t("Database")} used={now.databaseBytes} limit={FREE_PLAN.databaseBytes} />
        <Room title={t("Photos and files")} used={now.fileBytes} limit={FREE_PLAN.fileBytes} />
      </ul>
    </section>
  );
}

function Activity({
  overview,
  days,
  chosen,
  onChoose,
  isLoading,
}: {
  overview: DashboardOverview;
  days: DashboardRange;
  chosen: DashboardRange;
  onChoose: (range: DashboardRange) => void;
  isLoading: boolean;
}) {
  const { period, kinds } = overview;
  const byDay = (what: "messages" | "people" | "accounts") => overview.days.map((day) => ({ day: day.day, value: day[what] }));
  const lastDay = overview.days.length - 1;

  return (
    <section aria-labelledby="activity" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="activity" className="text-sm font-semibold">
          {t("Activity")}
        </h2>
        <div className="flex gap-1 rounded-xl bg-(--surface) p-1" role="tablist" aria-labelledby="activity">
          {DASHBOARD_RANGES.map((range) => (
            <button
              key={range}
              type="button"
              role="tab"
              aria-selected={chosen === range}
              onClick={() => onChoose(range)}
              className={[
                "rounded-lg px-3 py-1 text-xs font-medium",
                chosen === range ? "bg-(--primary) text-white" : "text-(--text-secondary) hover:bg-(--surface-hover)",
              ].join(" ")}
            >
              {t("{n} days", { n: range })}
            </button>
          ))}
        </div>
      </div>

      <div aria-busy={isLoading} className={["space-y-3 transition-opacity", isLoading ? "opacity-50" : ""].join(" ")}>
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <TrendCard
            title={t("Messages")}
            change={period.messages}
            days={days}
            points={byDay("messages")}
            describe={(value) => t(value === 1 ? "{n} message" : "{n} messages", { n: formatNumber(value) })}
            className="col-span-2 md:row-span-2"
          />

          <Tile title={t("Calls")} value={formatNumber(period.calls.now)}>
            <p className={noteClass}>{t("{n} answered", { n: formatNumber(period.answeredCalls.now) })}</p>
            <Compared change={period.calls} days={days} />
          </Tile>

          <Tile title={t("Posts")} value={formatNumber(period.posts.now)}>
            <Compared change={period.posts} days={days} />
          </Tile>

          <TrendCard
            title={t("People who sent a message")}
            change={period.people}
            days={days}
            points={byDay("people")}
            describe={(value) => t(value === 1 ? "{n} person" : "{n} people", { n: formatNumber(value) })}
            className="col-span-2 md:col-span-1"
          />

          <TrendCard
            title={t("New accounts")}
            change={period.accounts}
            days={days}
            points={byDay("accounts")}
            describe={(value) => t(value === 1 ? "{n} account" : "{n} accounts", { n: formatNumber(value) })}
            className="col-span-2 md:col-span-1"
          />

          <li className={`${cardClass} col-span-2 md:col-span-1`}>
            <h3 id="kinds" className="text-xs text-(--text-secondary)">
              {t("What people send")}
            </h3>

            {kinds.length === 0 ? (
              <p className="mt-3 text-sm text-(--text-muted)">{t("No messages in these days.")}</p>
            ) : (
              <ol aria-labelledby="kinds" className="mt-3 grid grid-cols-[auto_1fr_auto] gap-x-3 gap-y-2.5 text-xs">
                {kinds.map(({ kind, count }) => (
                  <li key={kind} className="col-span-3 grid grid-cols-subgrid items-center">
                    <span className="text-(--text-secondary)">{t(KINDS[kind])}</span>
                    <span
                      aria-hidden="true"
                      className="h-1.5 min-w-1 rounded-r bg-(--primary)"
                      style={{ width: `${(count / kinds[0].count) * 100}%` }}
                    />
                    <span className="text-right font-semibold tabular-nums">{formatNumber(count)}</span>
                  </li>
                ))}
              </ol>
            )}
          </li>
        </ul>

        <details className="rounded-2xl border border-(--border) bg-(--surface)">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">{t("Every day in a table")}</summary>
          <div className="max-h-96 overflow-auto border-t border-(--border)">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-(--surface) text-left text-xs text-(--text-secondary)">
                <tr>
                  <th className="px-4 py-2 font-medium">{t("Day")}</th>
                  <th className="px-4 py-2 text-right font-medium">{t("Messages")}</th>
                  <th className="px-4 py-2 text-right font-medium">{t("People who sent a message")}</th>
                  <th className="px-4 py-2 text-right font-medium">{t("New accounts")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--border-subtle)">
                {overview.days
                  .map((day, index) => (
                    <tr key={day.day}>
                      <th className="whitespace-nowrap px-4 py-2 text-left font-normal text-(--text-secondary)">
                        {index === lastDay ? t("Today, so far") : formatDay(day.day, true)}
                      </th>
                      <td className="px-4 py-2 text-right tabular-nums">{formatNumber(day.messages)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{formatNumber(day.people)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{formatNumber(day.accounts)}</td>
                    </tr>
                  ))
                  .reverse()}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </section>
  );
}
