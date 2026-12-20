"use client";

import { useReportWebVitals } from "next/web-vitals";
import { useEffect } from "react";

import { MAX_SAMPLES, METRICS, routeOf, type Metric, type PerformanceReport, type PerformanceSample } from "@/lib/performance";

/* ============================================================
 * HOW FAST WAS THIS VISIT?
 *
 * Collects what the browser measures (web vitals) and how long
 * our API took, and sends it once the person leaves or switches
 * away, so measuring never slows the app down. Shows nothing.
 * See src/lib/performance.ts.
 * ============================================================ */

/** Enough to know; an open tab asks for things all day. */
const MAX_REQUESTS = 40;
/** The app's own messages to the server: nobody waits for them. */
const UNSEEN = ["/api/profile/heartbeat", "/api/performance"];

let measuring = false;
/** The page is hidden and its report is sent. */
let left = false;
let waiting: PerformanceSample[] = [];

function send() {
  if (waiting.length === 0) return;

  const report: PerformanceReport = {
    device: window.matchMedia("(min-width: 48rem)").matches ? "computer" : "phone",
    samples: waiting.slice(0, MAX_SAMPLES),
  };
  waiting = [];

  // `next dev` builds pages while you wait: its numbers mean nothing.
  if (process.env.NODE_ENV === "development") return;

  navigator.sendBeacon?.("/api/performance", new Blob([JSON.stringify(report)], { type: "application/json" }));
}

function reportVital({ name, value }: { name: string; value: number }) {
  if (!measuring || name === "api" || !METRICS.includes(name as Metric)) return;

  waiting.push({ metric: name as Metric, target: routeOf(window.location.pathname), value });

  // Too late for the report: send it on its own.
  if (left) send();
}

function watchRequests(): () => void {
  if (typeof PerformanceObserver === "undefined") return () => undefined;

  let count = 0;
  const ours = `${window.location.origin}/api/`;

  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
      const target = entry.name.startsWith(ours) ? routeOf(entry.name) : null;

      // Status 0: no connection. Hidden pages are slowed down on purpose.
      if (!target || UNSEEN.includes(target) || entry.responseStatus === 0 || document.hidden || count >= MAX_REQUESTS) {
        continue;
      }

      count += 1;
      waiting.push({ metric: "api", target, value: entry.duration });
    }
  });

  observer.observe({ type: "resource", buffered: true });
  return () => observer.disconnect();
}

export function PerformanceReporter() {
  useEffect(() => {
    const handleVisibility = () => {
      left = document.hidden;
      if (left) send();
    };

    measuring = true;
    const stopWatching = watchRequests();
    // On the window, so it runs after the browser's last numbers
    // (reported by listeners on the document): one report, not four.
    window.addEventListener("visibilitychange", handleVisibility);

    return () => {
      measuring = false;
      left = false;
      waiting = [];
      stopWatching();
      window.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useReportWebVitals(reportVital);

  return null;
}
