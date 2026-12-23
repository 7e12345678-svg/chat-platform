"use client";

import { CircleCheck, OctagonAlert, TriangleAlert } from "lucide-react";

import { getLocale, t } from "@/lib/i18n";
import { rate, type Metric, type Rating } from "@/lib/performance";

/* ============================================================
 * NUMBERS ON THE /admin PAGES
 * ============================================================ */

const locale = () => (getLocale() === "km" ? "km-KH" : "en-US");

export function formatNumber(value: number, digits = 0) {
  return value.toLocaleString(locale(), { maximumFractionDigits: digits });
}

/** 640 → "640 ms", 1900 → "1.9 s". CLS has no unit. */
export function formatValue(metric: Metric, value: number) {
  if (metric === "CLS") return formatNumber(value, 2);
  return value < 1000 ? `${formatNumber(value)} ms` : `${formatNumber(value / 1000, 1)} s`;
}

/** 5_452_595 → "5.2 MB", 1_073_741_824 → "1 GB". The space never breaks into two lines. */
export function formatBytes(bytes: number) {
  const megabytes = bytes / 1024 ** 2;
  if (megabytes >= 1000) return `${formatNumber(megabytes / 1024, 1)}\u00a0GB`;
  return `${formatNumber(megabytes, megabytes < 10 ? 1 : 0)}\u00a0MB`;
}

/** Chrome has no Khmer dates, so the names are written here. */
const KHMER_MONTHS = ["មករា", "កុម្ភៈ", "មីនា", "មេសា", "ឧសភា", "មិថុនា", "កក្កដា", "សីហា", "កញ្ញា", "តុលា", "វិច្ឆិកា", "ធ្នូ"];
const KHMER_WEEKDAYS = ["អាទិត្យ", "ចន្ទ", "អង្គារ", "ពុធ", "ព្រហស្បតិ៍", "សុក្រ", "សៅរ៍"];

/** "2026-12-23" → "Dec 23". It has no time, so it is the same day everywhere. */
export function formatDay(day: string, withWeekday = false) {
  const date = new Date(`${day}T00:00:00Z`);

  if (getLocale() === "km") {
    const name = `${date.getUTCDate()} ${KHMER_MONTHS[date.getUTCMonth()]}`;
    return withWeekday ? `${KHMER_WEEKDAYS[date.getUTCDay()]} ${name}` : name;
  }

  return date.toLocaleDateString("en-US", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(withWeekday ? { weekday: "short" as const } : {}),
  });
}

export function formatClock(time: number) {
  return new Date(time).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

const RATINGS: Record<Rating, { label: string; icon: typeof CircleCheck; color: string }> = {
  good: { label: "Good", icon: CircleCheck, color: "text-(--success)" },
  fair: { label: "Needs work", icon: TriangleAlert, color: "text-(--warning)" },
  poor: { label: "Poor", icon: OctagonAlert, color: "text-(--danger)" },
};

export function Verdict({ metric, value }: { metric: Metric; value: number }) {
  const { label, icon: Icon, color } = RATINGS[rate(metric, value)];

  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-(--text-secondary)">
      <Icon aria-hidden="true" size={14} className={color} /> {t(label)}
    </span>
  );
}
