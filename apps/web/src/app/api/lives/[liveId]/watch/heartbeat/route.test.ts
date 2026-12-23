// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { filterValue, type FakeQuery } from "@/test/fakeSupabase";
import { FRIEND, LIVE_ID, liveDatabase, liveRow, stubLiveEnv } from "@/test/liveFixtures";
import type { LiveRow } from "@/lib/live/lives";

import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  closeTracks: vi.fn(),
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  getFriendIds: vi.fn(),
  listUploadedParts: vi.fn(),
  completeMultipartUpload: vi.fn(),
  abortMultipartUpload: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mocks.createSupabaseAdminClient }));
vi.mock("@/lib/live/r2", () => ({
  listUploadedParts: mocks.listUploadedParts,
  completeMultipartUpload: mocks.completeMultipartUpload,
  abortMultipartUpload: mocks.abortMultipartUpload,
}));
vi.mock("@/lib/stories", () => ({ getFriendIds: mocks.getFriendIds }));
vi.mock("@/lib/live/sfu", () => ({ closeTracks: mocks.closeTracks }));

function database({ live = liveRow(), joined = true }: { live?: LiveRow | null; joined?: boolean } = {}) {
  const fake = liveDatabase(live, {
    viewers: 6,
    extra: (query: FakeQuery) =>
      query.table === "live_viewers" && query.operation === "select" && query.single
        ? { data: joined ? { user_id: FRIEND, sfu_session_id: "s-v", sfu_mids: ["0", "1"] } : null, error: null }
        : undefined,
  });
  mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
}

const beat = () => POST(new Request("http://localhost/api", { method: "POST" }), { params: Promise.resolve({ liveId: LIVE_ID }) });
const as = (userId: string | null) => mocks.requireUser.mockResolvedValue(userId ? { id: userId } : null);

beforeEach(() => {
  vi.clearAllMocks();
  stubLiveEnv();
  as(FRIEND);
  mocks.getFriendIds.mockResolvedValue([FRIEND]);
  mocks.listUploadedParts.mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/lives/[liveId]/watch/heartbeat", () => {
  it("needs sign-in and a viewer who joined", async () => {
    database();
    as(null);
    expect((await beat()).status).toBe(401);

    as(FRIEND);
    database({ joined: false });
    expect((await beat()).status).toBe(403);
  });

  it("keeps the viewer counted and answers the count", async () => {
    const fake = database();

    expect(await (await beat()).json()).toEqual({ success: true, data: { status: "live", viewerCount: 6 } });

    const seen = fake.calls.find((call) => call.table === "live_viewers" && call.operation === "update")!;
    expect(filterValue(seen, "eq", "user_id")).toBe(FRIEND);
    expect(Date.parse((seen.payload as { last_seen_at: string }).last_seen_at)).toBeGreaterThan(Date.now() - 5_000);
  });

  it("tells the viewer the live ended", async () => {
    database({ live: liveRow({ status: "ended" }) });
    expect((await (await beat()).json()).data).toEqual({ status: "ended", viewerCount: 0 });

    database({ live: liveRow({ last_heartbeat_at: new Date(Date.now() - 2 * 60_000).toISOString() }) });
    expect((await (await beat()).json()).data.status).toBe("ended");
  });

  it("lets go of someone unfriended or blocked during the live", async () => {
    mocks.getFriendIds.mockResolvedValue([]);
    const fake = database();

    expect((await beat()).status).toBe(403);

    // Cloudflare stops sending them the video, whatever their app does.
    expect(mocks.closeTracks).toHaveBeenCalledWith("s-v", ["0", "1"]);
    const removed = fake.calls.find((call) => call.table === "live_viewers" && call.operation === "delete")!;
    expect(filterValue(removed, "in", "user_id")).toEqual([FRIEND]);
    expect(filterValue(removed, "eq", "live_id")).toBe(LIVE_ID);
  });
});
