// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { FRIEND, HOST, LIVE_ID, liveDatabase, liveRow, stubLiveEnv } from "@/test/liveFixtures";

import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  signUploadPart: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mocks.createSupabaseAdminClient }));
vi.mock("@/lib/live/r2", () => ({ signUploadPart: mocks.signUploadPart }));
vi.mock("@/lib/stories", () => ({ getFriendIds: async () => [FRIEND] }));

const sign = (partNumber: unknown) =>
  POST(new Request("http://localhost/api", { method: "POST", body: JSON.stringify({ partNumber }) }), {
    params: Promise.resolve({ liveId: LIVE_ID }),
  });
const as = (userId: string | null) => mocks.requireUser.mockResolvedValue(userId ? { id: userId } : null);
const use = (fake: ReturnType<typeof liveDatabase>) => {
  mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
};

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  stubLiveEnv();
  as(HOST);
  mocks.signUploadPart.mockResolvedValue("https://r2.example/part?X-Amz-Signature=x");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/lives/[liveId]/parts", () => {
  it("needs sign-in and is for the host only", async () => {
    use(liveDatabase(liveRow()));
    as(null);
    expect((await sign(1)).status).toBe(401);

    as(FRIEND);
    expect((await sign(1)).status).toBe(403);
    expect(mocks.signUploadPart).not.toHaveBeenCalled();
  });

  it("signs one part of the recording", async () => {
    use(liveDatabase(liveRow()));

    const response = await sign(3);

    expect(await response.json()).toEqual({ success: true, data: { url: "https://r2.example/part?X-Amz-Signature=x" } });
    expect(mocks.signUploadPart).toHaveBeenCalledWith(liveRow().recording_key, "up-1", 3);
  });

  it("takes part numbers 1 to 200 only", async () => {
    use(liveDatabase(liveRow()));

    // 200 parts of 8 MiB are far more than an hour of video.
    for (const bad of [0, 201, 10_000, 1.5, "2", null]) {
      expect((await sign(bad)).status, String(bad)).toBe(400);
    }
    expect((await sign(200)).status).toBe(200);
  });

  it("refuses parts after the end, or when nothing is being recorded", async () => {
    use(liveDatabase(liveRow({ status: "ended" })));
    expect((await sign(1)).status).toBe(410);

    use(liveDatabase(liveRow({ recording_status: "failed" })));
    expect((await sign(1)).status).toBe(409);
    expect(mocks.signUploadPart).not.toHaveBeenCalled();
  });

  it("limits how many parts are signed", async () => {
    use(liveDatabase(liveRow()));

    for (let i = 0; i < 600; i += 1) await sign(1);

    expect((await sign(1)).status).toBe(429);
  });
});
