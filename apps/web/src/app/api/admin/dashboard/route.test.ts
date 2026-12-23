// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { GET } from "./route";

const COUNTS = { now: { accounts: 17 }, period: {}, days: [], kinds: [] };
const LCP = { metric: "LCP", target: "/", samples: 12, p50: 1200, p75: 1900.4, p95: 4100 };

function withDatabase({
  isAdmin = true,
  counts = { data: COUNTS, error: null } as { data: unknown; error: { message: string; code?: string } | null },
  speed = { data: [{ ...LCP, metric: "api", target: "/api/posts" }, LCP], error: null } as typeof counts,
} = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "profiles") return { data: { is_admin: isAdmin }, error: null };
    if (query.table === "rpc:admin_dashboard") return counts;
    if (query.table === "rpc:performance_summary") return speed;
    return { data: null, error: null };
  });

  mockAdminClient.mockReturnValue(fake.client);
  return { asked: (name: string) => fake.calls.find((call) => call.table === `rpc:${name}`)?.payload };
}

const get = (query = "") => GET(new Request(`http://localhost/api/admin/dashboard${query}`));

beforeEach(() => mockRequireUser.mockResolvedValue({ id: "11111111-1111-4111-8111-111111111111" }));
afterEach(() => vi.restoreAllMocks());

describe("GET /api/admin/dashboard", () => {
  it("is for admins only", async () => {
    const { asked } = withDatabase({ isAdmin: false });
    expect((await get()).status).toBe(403);

    mockRequireUser.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect(asked("admin_dashboard")).toBeUndefined();
  });

  it("gives the counts and how fast the app shows", async () => {
    const { asked } = withDatabase();
    const response = await get("?days=7&tz=Asia%2FPhnom_Penh");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: { ...COUNTS, speed: { value: 1900, samples: 12 } } });
    expect(asked("admin_dashboard")).toEqual({ p_days: 7, p_time_zone: "Asia/Phnom_Penh" });
  });

  it("looks back 30 days when asked for anything else", async () => {
    for (const query of ["", "?days=9999", "?days=abc"]) {
      const { asked } = withDatabase();
      await get(query);
      expect(asked("admin_dashboard")).toEqual({ p_days: 30, p_time_zone: "UTC" });
    }
  });

  it("does without the speed when that can't be read, or was never measured", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    for (const speed of [{ data: null, error: { message: "boom" } }, { data: [], error: null }]) {
      withDatabase({ speed });
      const response = await get();
      expect(response.status).toBe(200);
      expect((await response.json()).data.speed).toBeNull();
    }
  });

  it("says when the database migration hasn't been run", async () => {
    withDatabase({ counts: { data: null, error: { message: "Could not find the function", code: "PGRST202" } } });
    const response = await get();
    expect(response.status).toBe(503);
    expect((await response.json()).message).toBe("Run the newest database migration first");
  });

  it("reports other failures", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    withDatabase({ counts: { data: null, error: { message: "boom", code: "XX000" } } });
    expect((await get()).status).toBe(500);
    expect(log).toHaveBeenCalled();
  });
});
