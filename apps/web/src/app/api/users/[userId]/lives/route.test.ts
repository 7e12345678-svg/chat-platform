// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { filterValue } from "@/test/fakeSupabase";
import { FRIEND, HOST, STRANGER, liveDatabase, liveRow, stubLiveEnv } from "@/test/liveFixtures";

import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  getFriendIds: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mocks.createSupabaseAdminClient }));
vi.mock("@/lib/live/r2", () => ({}));
vi.mock("@/lib/stories", () => ({ getFriendIds: mocks.getFriendIds }));

const saved = liveRow({
  status: "ended",
  title: null,
  ended_at: "2026-12-20T10:30:00.000Z",
  duration_ms: 1_800_000,
  recording_status: "ready",
  expires_at: "2027-01-19T10:30:00.000Z",
  started_at: "2026-12-20T10:00:00.000Z",
});

function database() {
  const fake = liveDatabase(null, {
    extra: (query) => (query.table === "lives" ? { data: [saved], error: null } : undefined),
  });
  mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
}

const list = (userId = HOST) => GET(new Request("http://localhost/api"), { params: Promise.resolve({ userId }) });
const as = (userId: string | null) => mocks.requireUser.mockResolvedValue(userId ? { id: userId } : null);

beforeEach(() => {
  vi.clearAllMocks();
  stubLiveEnv();
  as(FRIEND);
  mocks.getFriendIds.mockResolvedValue([FRIEND]);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/users/[userId]/lives", () => {
  it("needs sign-in", async () => {
    database();
    as(null);
    expect((await list()).status).toBe(401);
  });

  it("shows a friend the saved lives that haven't expired, newest first", async () => {
    const fake = database();

    const response = await list();

    expect(await response.json()).toEqual({
      success: true,
      data: [
        {
          id: saved.id,
          title: null,
          startedAt: "2026-12-20T10:00:00.000Z",
          durationMs: 1_800_000,
          expiresAt: "2027-01-19T10:30:00.000Z",
          mime: "video/mp4",
        },
      ],
    });

    const query = fake.calls.find((call) => call.table === "lives")!;
    expect(filterValue(query, "eq", "host_id")).toBe(HOST);
    expect(filterValue(query, "eq", "status")).toBe("ended");
    expect(filterValue(query, "eq", "recording_status")).toBe("ready");
    expect(Date.now() - Date.parse(filterValue(query, "gt", "expires_at") as string)).toBeLessThan(5_000);
    expect(filterValue(query, "order", "started_at")).toEqual({ ascending: false });
    expect(filterValue(query, "limit", "")).toBe(50);
  });

  it("shows the host their own", async () => {
    as(HOST);
    database();
    expect((await (await list()).json()).data).toHaveLength(1);
  });

  it("shows nothing after an unfriend or a block, or to strangers", async () => {
    mocks.getFriendIds.mockResolvedValue([]);
    const fake = database();
    expect(await (await list()).json()).toEqual({ success: true, data: [] });

    as(STRANGER);
    expect((await (await list()).json()).data).toEqual([]);
    expect(fake.calls.filter((call) => call.table === "lives")).toHaveLength(0);
  });

  it("shows nothing before Live is set up", async () => {
    vi.stubEnv("R2_LIVE_BUCKET", "");
    database();
    expect(await (await list()).json()).toEqual({ success: true, data: [] });

    stubLiveEnv();
    mocks.createSupabaseAdminClient.mockReturnValue(
      liveDatabase(null, { extra: () => ({ data: null, error: { message: "missing", code: "PGRST205" } }) }).client,
    );
    expect(await (await list()).json()).toEqual({ success: true, data: [] });
  });
});
