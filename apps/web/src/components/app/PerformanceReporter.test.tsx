import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const vitals = vi.hoisted(() => ({ report: null as null | ((metric: { name: string; value: number }) => void) }));
vi.mock("next/web-vitals", () => ({
  useReportWebVitals: (report: typeof vitals.report) => {
    vitals.report = report;
  },
}));

const ID = "6f9c2f0e-5b1d-4d55-9a51-0e5f3c9d7a11";

type Entry = { name: string; initiatorType: string; duration: number; responseStatus?: number };
let requestsDone: ((entries: Entry[]) => void) | null;
let stopped: boolean;
const beacon = vi.fn<(url: string, body: Blob) => boolean>(() => true);
let hidden = false;

const api = (path: string, duration = 120.4): Entry => ({ name: `${location.origin}${path}`, initiatorType: "fetch", duration, responseStatus: 200 });
const leave = (value: boolean) => {
  hidden = value;
  act(() => void document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
};
const sent = async () => Promise.all(beacon.mock.calls.map(async ([, body]) => JSON.parse(await body.text())));

beforeEach(async () => {
  vi.resetModules();
  beacon.mockClear();
  requestsDone = null;
  stopped = false;
  hidden = false;

  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { sendBeacon: beacon }));
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      constructor(callback: (list: { getEntries: () => Entry[] }) => void) {
        requestsDone = (entries) => callback({ getEntries: () => entries });
      }
      observe() {}
      disconnect() {
        stopped = true;
      }
    },
  );

  const { PerformanceReporter } = await import("./PerformanceReporter");
  render(<PerformanceReporter />);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PerformanceReporter", () => {
  it("sends how fast the visit was when the person leaves, without ids or searches", async () => {
    vitals.report!({ name: "LCP", value: 1500 });
    requestsDone!([api(`/api/conversations/${ID}/messages?before=2026`), api("/api/search/feed?q=secret")]);
    expect(beacon).not.toHaveBeenCalled();

    leave(true);
    expect(beacon.mock.calls[0][0]).toBe("/api/performance");
    expect(beacon.mock.calls[0][1].type).toBe("application/json");
    expect(await sent()).toEqual([
      {
        device: "phone",
        samples: [
          { metric: "LCP", target: "/", value: 1500 },
          { metric: "api", target: "/api/conversations/:id/messages", value: 120.4 },
          { metric: "api", target: "/api/search/feed", value: 120.4 },
        ],
      },
    ]);
  });

  it("sends each measurement once, and nothing when there's nothing", async () => {
    leave(true);
    expect(beacon).not.toHaveBeenCalled();

    vitals.report!({ name: "TTFB", value: 80 });
    leave(false);
    leave(true);
    expect(beacon).toHaveBeenCalledTimes(1);
  });

  it("sends one report per visit, with what is only known while leaving", async () => {
    // The measuring library listens for the same event, on the document.
    const late = () => vitals.report!({ name: "LCP", value: 1500 });
    document.addEventListener("visibilitychange", late);
    vitals.report!({ name: "TTFB", value: 80 });
    leave(true);
    document.removeEventListener("visibilitychange", late);

    const reports = await sent();
    expect(reports).toHaveLength(1);
    expect(reports[0].samples.map((sample: { metric: string }) => sample.metric)).toEqual(["TTFB", "LCP"]);
  });

  it("doesn't lose what comes even later", async () => {
    leave(true);
    vitals.report!({ name: "INP", value: 96 });
    expect((await sent())[0].samples).toEqual([{ metric: "INP", target: "/", value: 96 }]);
  });

  it("skips what isn't a person waiting for our server", async () => {
    requestsDone!([
      api("/api/profile/heartbeat"),
      api("/api/performance"),
      { name: "https://storage.test/api/photo", initiatorType: "fetch", duration: 5 },
      { name: `${location.origin}/_next/static/a.js`, initiatorType: "script", duration: 5 },
      { ...api("/api/stories"), responseStatus: 0 },
    ]);
    vitals.report!({ name: "FID", value: 3 });
    leave(true);
    expect(beacon).not.toHaveBeenCalled();
  });

  it("stops counting requests in a visit that lasts all day", async () => {
    requestsDone!(Array.from({ length: 500 }, () => api("/api/activity")));
    leave(true);
    leave(false);
    requestsDone!([api("/api/activity")]);
    leave(true);

    const reports = await sent();
    expect(reports).toHaveLength(1);
    expect(reports[0].samples).toHaveLength(40);
  });

  it("cleans up after itself", () => {
    vitals.report!({ name: "LCP", value: 1 });
    cleanup();
    expect(stopped).toBe(true);
    leave(true);
    expect(beacon).not.toHaveBeenCalled();
  });
});
