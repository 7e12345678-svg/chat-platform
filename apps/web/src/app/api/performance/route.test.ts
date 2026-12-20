// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";

function useDatabase(error: { message: string; code?: string } | null = null) {
  const fake = createFakeSupabase(() => ({ data: null, error }));
  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const send = (body: unknown) => POST(new Request("http://localhost/api/performance", { method: "POST", body: JSON.stringify(body) }));

const report = {
  device: "phone",
  samples: [
    { metric: "LCP", target: "/", value: 1834.56 },
    { metric: "api", target: "/api/conversations/:id/messages", value: 212 },
  ],
};

beforeEach(() => {
  resetRateLimits();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST /api/performance", () => {
  it("saves the measurements without saying whose they are", async () => {
    const fake = useDatabase();
    expect((await send(report)).status).toBe(204);

    const insert = fake.calls.find((call) => call.operation === "insert")!;
    expect(insert.table).toBe("performance_samples");
    expect(insert.payload).toEqual([
      { device: "phone", metric: "LCP", target: "/", value: 1834.6 },
      { device: "phone", metric: "api", target: "/api/conversations/:id/messages", value: 212 },
    ]);
    expect(JSON.stringify(fake.calls)).not.toContain(ME);
  });

  it("drops measurements older than a week", async () => {
    const fake = useDatabase();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-08T00:00:00Z") });
    await send(report);
    vi.useRealTimers();

    const cleanup = fake.calls.find((call) => call.operation === "delete")!;
    expect(cleanup.filters).toEqual([["lt", "created_at", "2027-03-01T00:00:00.000Z"]]);
  });

  it("refuses anything that isn't a measurement", async () => {
    const fake = useDatabase();

    for (const bad of [
      null,
      {},
      { ...report, device: "fridge" },
      { ...report, samples: [] },
      { ...report, samples: [{ metric: "name", target: "/", value: 1 }] },
      { ...report, samples: [{ metric: "LCP", target: "/", value: -1 }] },
      { ...report, samples: [{ metric: "LCP", target: "/", value: "fast" }] },
      // An address with an id or a search in it.
      { ...report, samples: [{ metric: "api", target: `/api/posts/${ME}`, value: 1 }] },
      { ...report, samples: [{ metric: "api", target: "/api/search?q=hello", value: 1 }] },
      { ...report, samples: Array.from({ length: 61 }, () => report.samples[0]) },
    ]) {
      expect((await send(bad)).status).toBe(400);
    }

    expect(fake.calls).toEqual([]);
  });

  it("needs a signed-in user, and not too often", async () => {
    useDatabase();
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await send(report)).status).toBe(401);

    const statuses: number[] = [];
    for (let index = 0; index < 31; index += 1) statuses.push((await send(report)).status);
    expect(statuses.at(0)).toBe(204);
    expect(statuses.at(-1)).toBe(429);
  });

  it("stays quiet until the database has the table", async () => {
    useDatabase({ message: "Could not find the table", code: "PGRST205" });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await send(report)).status).toBe(204);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
