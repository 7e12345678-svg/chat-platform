import { after } from "next/server";

/**
 * Run work after the response is sent, so nobody waits for it.
 * Outside a request (tests, scripts) it runs right away, in the
 * background. A failure is logged, never thrown.
 */
export function runAfterResponse(what: string, task: () => Promise<unknown>): void {
  const run = () =>
    task().catch((error) => {
      console.error(`${what} failed:`, error);
    });

  try {
    after(run);
  } catch {
    void run();
  }
}
