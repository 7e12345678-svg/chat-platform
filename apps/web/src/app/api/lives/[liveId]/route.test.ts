// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { filterValue } from "@/test/fakeSupabase";
import { FRIEND, HOST, LIVE_ID, liveDatabase, liveRow, stubLiveEnv } from "@/test/liveFixtures";

import { DELETE, PUT } from "./route";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  createSfuSession: vi.fn(),
  publishTracks: vi.fn(),
  deleteObject: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mocks.createSupabaseAdminClient }));
vi.mock("@/lib/live/sfu", () => ({ createSfuSession: mocks.createSfuSession, publishTracks: mocks.publishTracks }));
vi.mock("@/lib/live/r2", () => ({ deleteObject: mocks.deleteObject }));
vi.mock("@/lib/stories", () => ({ getFriendIds: async () => [FRIEND] }));

const context = (liveId = LIVE_ID) => ({ params: Promise.resolve({ liveId }) });
const body = { offer: "offer-2", mids: { audio: "0", video: "1" } };
const put = (payload: unknown = body, liveId?: string) =>
  PUT(new Request("http://localhost/api", { method: "PUT", body: JSON.stringify(payload) }), context(liveId));
const as = (userId: string | null) => mocks.requireUser.mockResolvedValue(userId ? { id: userId } : null);
const use = (fake: ReturnType<typeof liveDatabase>) => {
  mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
};

beforeEach(() => {
  vi.clearAllMocks();
  stubLiveEnv();
  as(HOST);
  mocks.createSfuSession.mockResolvedValue("s-new");
  mocks.publishTracks.mockResolvedValue("answer-2");
  mocks.deleteObject.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("PUT /api/lives/[liveId] (the host's network came back)", () => {
  it("needs sign-in and settings", async () => {
    use(liveDatabase(liveRow()));
    as(null);
    expect((await put()).status).toBe(401);

    as(HOST);
    vi.stubEnv("R2_ACCOUNT_ID", "");
    expect((await put()).status).toBe(503);
  });

  it("knows only real lives", async () => {
    use(liveDatabase(null));
    expect((await put()).status).toBe(404);
    expect((await put(body, "not-a-live")).status).toBe(404);
  });

  it("is for the host only, while live", async () => {
    use(liveDatabase(liveRow()));
    as(FRIEND);
    expect((await put()).status).toBe(403);

    as(HOST);
    use(liveDatabase(liveRow({ status: "ended" })));
    expect((await put()).status).toBe(410);
    expect(mocks.createSfuSession).not.toHaveBeenCalled();
  });

  it("publishes again on a new session", async () => {
    const fake = use(liveDatabase(liveRow()));

    const response = await put();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: { answer: "answer-2" } });
    expect(mocks.publishTracks).toHaveBeenCalledWith("s-new", "offer-2", [
      { mid: "0", trackName: "audio" },
      { mid: "1", trackName: "video" },
    ]);
    const saved = fake.calls.find((call) => call.table === "lives" && call.operation === "update")!;
    expect(saved.payload).toMatchObject({ sfu_session_id: "s-new" });
    expect(filterValue(saved, "eq", "id")).toBe(LIVE_ID);
  });

  it("needs an offer, and says when the video server fails", async () => {
    use(liveDatabase(liveRow()));
    expect((await put({ offer: "" })).status).toBe(400);

    mocks.publishTracks.mockRejectedValue(new Error("SFU publish failed (502)"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await put()).status).toBe(502);
  });
});

describe("DELETE /api/lives/[liveId] (the host removes a saved live)", () => {
  const remove = () => DELETE(new Request("http://localhost/api", { method: "DELETE" }), context());
  const saved = () => liveRow({ status: "ended", recording_status: "ready" });

  it("is for the host only", async () => {
    const fake = use(liveDatabase(saved()));
    as(FRIEND);

    expect((await remove()).status).toBe(403);
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    expect(fake.calls.filter((call) => call.operation === "delete")).toHaveLength(0);
  });

  it("deletes the video and the live", async () => {
    const fake = use(liveDatabase(saved()));

    expect(await (await remove()).json()).toEqual({ success: true });

    expect(mocks.deleteObject).toHaveBeenCalledWith(saved().recording_key);
    const removed = fake.calls.find((call) => call.table === "lives" && call.operation === "delete")!;
    expect(filterValue(removed, "eq", "id")).toBe(LIVE_ID);
    expect(filterValue(removed, "eq", "host_id")).toBe(HOST);
  });

  it("waits until the live has ended", async () => {
    use(liveDatabase(liveRow()));

    const response = await remove();

    expect(response.status).toBe(409);
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  });

  it("keeps the live when the video can't be deleted", async () => {
    mocks.deleteObject.mockRejectedValue(new Error("R2 delete failed (500)"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fake = use(liveDatabase(saved()));

    expect((await remove()).status).toBe(502);
    expect(fake.calls.filter((call) => call.operation === "delete")).toHaveLength(0);
  });
});
