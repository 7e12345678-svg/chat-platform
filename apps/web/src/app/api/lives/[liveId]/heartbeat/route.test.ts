// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { filterValue } from "@/test/fakeSupabase";
import { FRIEND, HOST, LIVE_ID, STRANGER, isLiveClaim, liveDatabase, liveRow, stubLiveEnv } from "@/test/liveFixtures";

import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  listUploadedParts: vi.fn(),
  completeMultipartUpload: vi.fn(),
  abortMultipartUpload: vi.fn(),
  closeTracks: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mocks.createSupabaseAdminClient }));
vi.mock("@/lib/live/r2", () => ({
  listUploadedParts: mocks.listUploadedParts,
  completeMultipartUpload: mocks.completeMultipartUpload,
  abortMultipartUpload: mocks.abortMultipartUpload,
}));
vi.mock("@/lib/stories", () => ({ getFriendIds: async () => [FRIEND] }));
vi.mock("@/lib/live/sfu", () => ({ closeTracks: mocks.closeTracks }));

const beat = () => POST(new Request("http://localhost/api", { method: "POST" }), { params: Promise.resolve({ liveId: LIVE_ID }) });
const as = (userId: string | null) => mocks.requireUser.mockResolvedValue(userId ? { id: userId } : null);
const use = (fake: ReturnType<typeof liveDatabase>) => {
  mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
};
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  stubLiveEnv();
  as(HOST);
  mocks.listUploadedParts.mockResolvedValue([{ partNumber: 1, etag: '"a"', size: 100 }]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/lives/[liveId]/heartbeat", () => {
  it("needs sign-in and is for the host only", async () => {
    use(liveDatabase(liveRow()));
    as(null);
    expect((await beat()).status).toBe(401);

    as(FRIEND);
    expect((await beat()).status).toBe(403);
  });

  it("keeps the live going and answers the viewer count", async () => {
    const fake = use(liveDatabase(liveRow(), { viewers: 3 }));

    const response = await beat();

    expect(await response.json()).toEqual({ success: true, data: { status: "live", viewerCount: 3 } });
    const saved = fake.calls.find((call) => call.table === "lives" && call.operation === "update")!;
    expect(Date.parse((saved.payload as { last_heartbeat_at: string }).last_heartbeat_at)).toBeGreaterThan(Date.now() - 5_000);
    expect(filterValue(saved, "eq", "status")).toBe("live");
  });

  it("cuts off a viewer who is no longer the host's friend", async () => {
    const seen = new Date().toISOString();
    const fake = use(
      liveDatabase(liveRow(), {
        viewers: 1,
        extra: (query) =>
          query.table === "live_viewers" && query.operation === "select" && !(query.options as { head?: boolean } | undefined)?.head
            ? {
                data: [
                  { user_id: FRIEND, sfu_session_id: "s-f", sfu_mids: ["0", "1"], last_seen_at: seen },
                  { user_id: STRANGER, sfu_session_id: "s-x", sfu_mids: ["0", "1"], last_seen_at: seen },
                ],
                error: null,
              }
            : undefined,
      }),
    );

    expect((await beat()).status).toBe(200);

    expect(mocks.closeTracks).toHaveBeenCalledTimes(1);
    expect(mocks.closeTracks).toHaveBeenCalledWith("s-x", ["0", "1"]);
    const removed = fake.calls.find((call) => call.table === "live_viewers" && call.operation === "delete")!;
    expect(filterValue(removed, "in", "user_id")).toEqual([STRANGER]);
  });

  it("lets the host's app end it at the hour, and ends it 2 minutes later", async () => {
    use(liveDatabase(liveRow({ started_at: minutesAgo(61) })));
    expect((await (await beat()).json()).data.status).toBe("live");

    const fake = use(liveDatabase(liveRow({ started_at: minutesAgo(63) })));
    expect((await (await beat()).json()).data).toEqual({ status: "ended", viewerCount: 0 });
    expect(fake.calls.filter(isLiveClaim)).toHaveLength(1);
    expect(mocks.completeMultipartUpload).toHaveBeenCalled();
  });

  it("tells a host whose live already ended", async () => {
    const fake = use(liveDatabase(liveRow({ status: "ended" })));

    expect((await (await beat()).json()).data).toEqual({ status: "ended", viewerCount: 0 });
    expect(fake.calls.filter((call) => call.operation === "update")).toHaveLength(0);
  });
});
