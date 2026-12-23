import type { CallSignalRow } from "@/lib/chat/realtime";

/* ============================================================
 * CALL SIGNALS: LIVE, AND THOSE FROM BEFORE I WAS LISTENING
 *
 * Realtime only brings what happens while it is connected. An
 * app opened from the "Incoming call" notification missed the
 * offer, so it also asks the server which call is ringing.
 * The two can overlap: every signal is passed on once, and a
 * call that is over by then doesn't ring.
 * ============================================================ */

/** How long the caller lets it ring. */
export const RING_TIMEOUT_MS = 45_000;

/** Signals of the call that is ringing for me now; none on failure. */
export async function loadRingingSignals(): Promise<CallSignalRow[]> {
  try {
    const response = await fetch("/api/calls/signal", { cache: "no-store" });
    const result = response.ok ? await response.json() : null;

    return Array.isArray(result?.data) ? (result.data as CallSignalRow[]) : [];
  } catch {
    // Offline: asked again when the connection is back.
    return [];
  }
}

export function createSignalInbox(userId: string, deliver: (signal: CallSignalRow) => void) {
  const seen = new Set<string>();
  /** Calls that ended, or that one of my devices answered or declined. */
  const settled = new Set<string>();

  const pass = (signal: CallSignalRow) => {
    if (seen.has(signal.id)) return;
    seen.add(signal.id);

    if (signal.kind === "end" || signal.from_user_id === userId) {
      settled.add(signal.call_id);
    }

    deliver(signal);
  };

  return {
    receive: pass,
    /** Loaded signals, oldest first. */
    replay(signals: CallSignalRow[]) {
      for (const signal of signals) {
        if (!settled.has(signal.call_id)) pass(signal);
      }
    },
  };
}
