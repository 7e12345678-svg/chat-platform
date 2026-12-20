"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";

import { t } from "@/lib/i18n";

/* ============================================================
 * PULL TO REFRESH (touch screens)
 *
 * Pass `attach` as the ref of a scrolling element. Pulling down while it is
 * scrolled to the top shows an arrow; letting go past the
 * threshold calls onRefresh and spins until it finishes.
 * ============================================================ */

export const PULL_THRESHOLD = 64;
const MAX_PULL = 110;

export function usePullToRefresh<T extends HTMLElement>(
  onRefresh?: () => Promise<unknown> | unknown,
): [attach: (element: T | null) => void, indicator: ReactNode, refreshing: boolean] {
  const [element, setElement] = useState<T | null>(null);
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const onRefreshRef = useRef(onRefresh);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  });

  useEffect(() => {
    if (!element) return;

    let startY: number | null = null;
    let distance = 0;
    let busy = false;

    const start = (event: TouchEvent) => {
      startY = !busy && onRefreshRef.current && element.scrollTop <= 0 && event.touches.length === 1 ? event.touches[0].clientY : null;
      distance = 0;
    };

    const move = (event: TouchEvent) => {
      if (startY === null) return;

      const dy = event.touches[0].clientY - startY;

      if (dy <= 0 || element.scrollTop > 0) {
        if (distance) setPull(0);
        distance = 0;
        return;
      }

      // Resistance: the arrow moves half as far as the finger.
      distance = Math.min(MAX_PULL, dy * 0.5);
      if (event.cancelable) event.preventDefault();
      setPull(distance);
    };

    const end = async () => {
      if (startY === null) return;
      startY = null;

      if (distance >= PULL_THRESHOLD && onRefreshRef.current) {
        busy = true;
        setRefreshing(true);
        setPull(PULL_THRESHOLD);

        try {
          await onRefreshRef.current();
        } finally {
          busy = false;
          setRefreshing(false);
          setPull(0);
        }
      } else {
        setPull(0);
      }

      distance = 0;
    };

    element.addEventListener("touchstart", start, { passive: true });
    element.addEventListener("touchmove", move, { passive: false });
    element.addEventListener("touchend", end);
    element.addEventListener("touchcancel", end);

    return () => {
      element.removeEventListener("touchstart", start);
      element.removeEventListener("touchmove", move);
      element.removeEventListener("touchend", end);
      element.removeEventListener("touchcancel", end);
    };
  }, [element]);

  const ready = pull >= PULL_THRESHOLD;
  const indicator =
    pull > 0 || refreshing ? (
      <div
        role="status"
        aria-label={refreshing ? t("Refreshing…") : ready ? t("Release to refresh") : t("Pull to refresh")}
        className="flex items-center justify-center overflow-hidden text-(--text-secondary) transition-[height] duration-150"
        style={{ height: refreshing ? PULL_THRESHOLD * 0.75 : pull }}
      >
        <span
          className={["flex h-8 w-8 items-center justify-center rounded-full bg-(--surface-hover)", refreshing ? "animate-spin" : ""].join(" ")}
          style={refreshing ? undefined : { transform: `rotate(${pull * 3}deg)`, opacity: Math.min(1, pull / PULL_THRESHOLD) }}
        >
          <RefreshCw aria-hidden="true" size={18} />
        </span>
      </div>
    ) : null;

  return [setElement, indicator, refreshing];
}
