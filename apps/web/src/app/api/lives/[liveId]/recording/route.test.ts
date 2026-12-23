// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FRIEND, LIVE_ID, STRANGER, liveDatabase, liveRow, stubLiveEnv } from "@/test/liveFixtures";
import type { LiveRow } from "@/lib/live/lives";

import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  getFriendIds: vi.fn(),
  signGetUrl: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mocks.createSupabaseAdminClient }));
vi.mock("@/lib/live/r2", () => ({ signGetUrl: mocks.signGetUrl }));
vi.mock("@/lib/stories", () => ({ getFriendIds: mocks.getFriendIds }));

const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60_000).toISOString();
const ready = (overrides: Partial<LiveRow> = {}) =>
  liveRow({ status: "ended", recording_status: "ready", expires_at: inDays(20), ...overrides });

const use = (live: LiveRow | null) => mocks.createSupabaseAdminClient.mockReturnValue(liveDatabase(live).client);
const open = () => GET(new Request("http://localhost/api"), { params: Promise.resolve({ liveId: LIVE_ID }) });
const as = (userId: string | null) => mocks.requireUser.mockResolvedValue(userId ? { id: userId } : null);

beforeEach(() => {
  vi.clearAllMocks();
  stubLiveEnv();
  as(FRIEND);
  mocks.getFriendIds.mockResolvedValue([FRIEND]);
  mocks.signGetUrl.mockResolvedValue("https://r2.example/video?X-Amz-Signature=x");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/lives/[liveId]/recording", () => {
  it("needs sign-in", async () => {
    use(ready());
    as(null);
    expect((await open()).status).toBe(401);
  });

  it("gives a friend an hour-long link", async () => {
    use(ready());

    expect(await (await open()).json()).toEqual({
      success: true,
      data: { url: "https://r2.example/video?X-Amz-Signature=x", mime: "video/mp4" },
    });
    expect(mocks.signGetUrl).toHaveBeenCalledWith(ready().recording_key, 3600);
  });

  it("refuses after an unfriend or a block, and strangers", async () => {
    use(ready());
    mocks.getFriendIds.mockResolvedValue([]);
    expect((await open()).status).toBe(403);

    as(STRANGER);
    expect((await open()).status).toBe(403);
    expect(mocks.signGetUrl).not.toHaveBeenCalled();
  });

  it("is gone once expired, failed or never saved", async () => {
    for (const live of [
      ready({ expires_at: inDays(-1) }),
      ready({ recording_status: "failed" }),
      ready({ recording_status: "none" }),
      liveRow(),
      null,
    ]) {
      use(live);
      const response = await open();
      expect(response.status).toBe(404);
      if (live) expect((await response.json()).message).toBe("This live video is no longer available");
    }
    expect(mocks.signGetUrl).not.toHaveBeenCalled();
  });
});
