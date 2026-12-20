// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { GET } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";

function useDatabase({ isAdmin = true, missing = false } = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "profiles") return { data: { is_admin: isAdmin }, error: null };
    if (query.table === "rpc:performance_summary") {
      return missing
        ? { data: null, error: { message: "Could not find the function", code: "PGRST202" } }
        : {
            data: [
              { metric: "api", target: "/api/stories", samples: 40, p50: 90.2, p75: 140.6, p95: 400 },
              { metric: "LCP", target: "/", samples: 12, p50: 1200, p75: 1900.4, p95: 4100 },
              { metric: "CLS", target: "/", samples: 12, p50: 0.01, p75: 0.0234, p95: 0.2 },
              { metric: "api", target: "/api/posts", samples: 8, p50: 300, p75: 700, p95: 900 },
            ],
            error: null,
          };
    }
    return { data: null, error: null };
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const get = (query = "") => GET(new Request(`http://localhost/api/admin/performance${query}`));

beforeEach(() => mockRequireUser.mockResolvedValue({ id: ME }));

describe("GET /api/admin/performance", () => {
  it("is for admins only", async () => {
    const fake = useDatabase({ isAdmin: false });
    expect((await get()).status).toBe(403);
    expect(fake.calls.some((call) => call.table.startsWith("rpc:"))).toBe(false);

    mockRequireUser.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
  });

  it("gives the page's numbers, and the server's addresses with the slowest first", async () => {
    const fake = useDatabase();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-08T00:00:00Z") });
    const body = await (await get("?device=phone")).json();
    vi.useRealTimers();

    expect(body.data.vitals).toEqual([
      { metric: "LCP", samples: 12, p75: 1900 },
      { metric: "CLS", samples: 12, p75: 0.023 },
    ]);
    expect(body.data.routes).toEqual([
      { target: "/api/posts", samples: 8, p50: 300, p75: 700, p95: 900 },
      { target: "/api/stories", samples: 40, p50: 90, p75: 141, p95: 400 },
    ]);

    const call = fake.calls.find((query) => query.table === "rpc:performance_summary")!;
    expect(call.payload).toEqual({ p_since: "2027-01-01T00:00:00.000Z", p_device: "phone" });
  });

  it("without a device (or an unknown one): everyone", async () => {
    const fake = useDatabase();
    await get("?device=fridge");
    expect(fake.calls.find((query) => query.table === "rpc:performance_summary")!.payload).toMatchObject({ p_device: null });
  });

  it("says when the database migration hasn't been run", async () => {
    useDatabase({ missing: true });
    const response = await get();
    expect(response.status).toBe(503);
    expect((await response.json()).message).toBe("Run the newest database migration first");
  });
});
