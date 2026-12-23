// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FRIEND, HOST, LIVE_ID, isLiveClaim, liveDatabase, liveRow, stubLiveEnv } from "@/test/liveFixtures";

import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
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
vi.mock("@/lib/stories", () => ({ getFriendIds: async () => [FRIEND] }));

const end = (body: unknown) =>
  POST(new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ liveId: LIVE_ID }),
  });
const as = (userId: string | null) => mocks.requireUser.mockResolvedValue(userId ? { id: userId } : null);
const use = (fake: ReturnType<typeof liveDatabase>) => {
  mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
};
const parts = [
  { partNumber: 1, etag: '"a"' },
  { partNumber: 2, etag: '"b"' },
];

beforeEach(() => {
  vi.clearAllMocks();
  stubLiveEnv();
  as(HOST);
  mocks.listUploadedParts.mockResolvedValue([{ partNumber: 1, etag: '"a"', size: 100 }]);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/lives/[liveId]/end", () => {
  it("needs sign-in and is for the host only", async () => {
    const fake = use(liveDatabase(liveRow()));
    as(null);
    expect((await end({ parts })).status).toBe(401);

    as(FRIEND);
    expect((await end({ parts })).status).toBe(403);
    expect(fake.calls.filter(isLiveClaim)).toHaveLength(0);
  });

  it("ends the live and saves the recording from the host's parts", async () => {
    mocks.listUploadedParts.mockResolvedValue([
      { partNumber: 1, etag: '"a"', size: 8 * 1024 * 1024 },
      { partNumber: 2, etag: '"b"', size: 100 },
    ]);
    const fake = use(liveDatabase(liveRow()));

    const response = await end({ parts });

    expect(await response.json()).toEqual({ success: true, data: { status: "ended" } });
    expect(fake.calls.filter(isLiveClaim)).toHaveLength(1);
    expect(mocks.completeMultipartUpload).toHaveBeenCalledWith(liveRow().recording_key, "up-1", parts);
  });

  it("uses the parts R2 holds when the host's list is missing or broken", async () => {
    use(liveDatabase(liveRow()));

    await end({ parts: [{ partNumber: "one", etag: 5 }] });

    expect(mocks.listUploadedParts).toHaveBeenCalledWith(liveRow().recording_key, "up-1");
    expect(mocks.completeMultipartUpload).toHaveBeenCalledWith(liveRow().recording_key, "up-1", [
      { partNumber: 1, etag: '"a"' },
    ]);
  });

  it("answers the same when it already ended", async () => {
    const fake = use(liveDatabase(liveRow({ status: "ended" })));

    expect(await (await end({ parts })).json()).toEqual({ success: true, data: { status: "ended" } });
    expect(fake.calls.filter(isLiveClaim)).toHaveLength(0);
  });
});
