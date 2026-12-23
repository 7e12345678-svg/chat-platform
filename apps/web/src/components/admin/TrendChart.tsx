"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";

import { formatDay, formatNumber } from "@/components/admin/figures";
import { axisTicks } from "@/lib/dashboard";
import { t } from "@/lib/i18n";

/* ============================================================
 * ONE NUMBER, DAY BY DAY
 *
 * A mouse, a finger or the arrow keys pick a day and show its
 * number above the chart, in room kept free for it. The browser
 * stretches the line to the card, so nothing has to be measured.
 * ============================================================ */

export interface TrendChartProps {
  /** What is counted. */
  label: string;
  /** Oldest first; the last one is today. */
  points: { day: string; value: number }[];
  /** 34 → "34 messages" */
  describe: (value: number) => string;
}

const dotClass =
  "pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-(--primary) ring-2 ring-(--surface)";

const round = (value: number) => Math.round(value * 100) / 100;

export function TrendChart({ label, points, describe }: TrendChartProps) {
  const [picked, setPicked] = useState<number | null>(null);

  const last = points.length - 1;
  const shown = picked === null ? null : Math.min(picked, last);

  const ticks = axisTicks(Math.max(...points.map(({ value }) => value)));
  const top = ticks[ticks.length - 1];
  const shortTicks = top >= 10_000;

  /** Where a day and a number are, in percent from the left and the bottom. */
  const across = (index: number) => round(last > 0 ? (index / last) * 100 : 50);
  const up = (value: number) => round((value / top) * 100);

  const line = points.map(({ value }, index) => `${index === 0 ? "M" : "L"}${across(index)},${100 - up(value)}`).join(" ");
  const middle = Math.floor(last / 2);

  const nameOf = (index: number) => (index === last ? t("Today, so far") : formatDay(points[index].day, true));
  const pick = (index: number) => setPicked(Math.min(last, Math.max(0, index)));

  const handlePointer = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    pick(Math.round(((event.clientX - left) / (width || 1)) * last));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      setPicked(null);
      return;
    }

    const from = shown ?? last;
    const targets: Record<string, number> = {
      ArrowLeft: from - 1,
      ArrowDown: from - 1,
      ArrowRight: from + 1,
      ArrowUp: from + 1,
      Home: 0,
      End: last,
    };

    if (event.key in targets) {
      event.preventDefault();
      pick(targets[event.key]);
    }
  };

  return (
    <div className="flex flex-1 flex-col pt-8 pl-9">
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={(shown ?? last) + 1}
        aria-valuetext={`${nameOf(shown ?? last)}: ${describe(points[shown ?? last].value)}`}
        onPointerDown={handlePointer}
        onPointerMove={handlePointer}
        // A finger lifts to read; a mouse has moved on.
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setPicked(null);
        }}
        // The finger was scrolling the page.
        onPointerCancel={() => setPicked(null)}
        onFocus={() => setPicked((current) => current ?? last)}
        onBlur={() => setPicked(null)}
        onKeyDown={handleKeyDown}
        className="relative min-h-36 flex-1 cursor-crosshair touch-pan-y rounded-sm outline-offset-4 outline-(--primary) focus-visible:outline-2"
      >
        {ticks.map((tick) => (
          <div
            key={tick}
            className={["absolute inset-x-0 h-px", tick === 0 ? "bg-(--border)" : "bg-(--border-subtle)"].join(" ")}
            style={{ bottom: `${up(tick)}%` }}
          >
            <span className="absolute right-full mr-2 -translate-y-1/2 text-[11px] tabular-nums text-(--text-muted)">
              {shortTicks ? tick.toLocaleString("en-US", { notation: "compact" }) : formatNumber(tick)}
            </span>
          </div>
        ))}

        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
          <path d={`${line} L${across(last)},100 L${across(0)},100 Z`} fill="var(--primary)" opacity={0.1} />
          <path
            d={line}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {shown !== null && (
          <div className="pointer-events-none absolute inset-y-0 w-px bg-(--text-muted)" style={{ left: `${across(shown)}%` }} />
        )}

        <span className={dotClass} style={{ left: `${across(last)}%`, bottom: `${up(points[last].value)}%` }} />

        {shown !== null && (
          <>
            <span className={dotClass} style={{ left: `${across(shown)}%`, bottom: `${up(points[shown].value)}%` }} />
            {/* It leans to the middle, so it stays inside the card on the first and last days. */}
            <p
              className="pointer-events-none absolute bottom-full z-10 mb-1 flex w-max gap-1.5 rounded-lg border border-(--border) bg-(--surface-active) px-2 py-0.5 text-xs shadow-(--shadow-md)"
              style={{ left: `${across(shown)}%`, transform: `translateX(-${across(shown)}%)` }}
            >
              <span className="font-semibold text-(--text-primary)">{describe(points[shown].value)}</span>
              <span className="text-(--text-secondary)">{nameOf(shown)}</span>
            </p>
          </>
        )}
      </div>

      <div aria-hidden="true" className="relative mt-2 h-4 text-[11px] text-(--text-muted)">
        <span className="absolute left-0">{formatDay(points[0].day)}</span>
        {middle > 0 && (
          <span className="absolute -translate-x-1/2" style={{ left: `${across(middle)}%` }}>
            {formatDay(points[middle].day)}
          </span>
        )}
        <span className="absolute right-0">{t("Today")}</span>
      </div>
    </div>
  );
}
