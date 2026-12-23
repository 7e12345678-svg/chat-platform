// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetStaleLivesTimer, type LiveRow } from "@/lib/live/lives";
import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, filterValue, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";
import { FRIEND, HOST, liveRow, profileRow, stubLiveEnv } from "@/test/liveFixtures";

import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  createSfuSession: vi.fn(),
  publishTracks: vi.fn(),
  createMultipartUpload: vi.fn(),
  listUploadedParts: vi.fn(),
  completeMultipartUpload: vi.fn(),
  abortMultipartUpload: vi.fn(),
  sendPushToUsers: vi.fn(),
  getFriendIds: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mocks.createSupabaseAdminClient }));
vi.mock("@/lib/live/sfu", () => ({ createSfuSession: mocks.createSfuSession, publishTracks: mocks.publishTracks }));
vi.mock("@/lib/live/r2", () => ({
  createMultipartUpload: mocks.createMultipartUpload,
  listUploadedParts: mocks.listUploadedParts,
  completeMultipartUpload: mocks.completeMultipartUpload,
  abortMultipartUpload: mocks.abortMultipartUpload,
}));
vi.mock("@/lib/push", () => ({
  sendPushToUsers: mocks.sendPushToUsers,
  schedulePush: (task: () => Promise<void>) => void task(),
}));
vi.mock("@/lib/stories", () => ({ getFriendIds: mocks.getFriendIds }));

interface Setup {
  existing?: LiveRow | null;
  insertError?: { message: string; code?: string };
  stale?: LiveRow[];
  feed?: LiveRow[];
}

const isClaim = (query: FakeQuery) =>
  query.table === "lives" && query.operation === "update" && filterValue(query, "eq", "status") === "live";

function database({ existing = null, insertError, stale = [], feed = [] }: Setup = {}) {
  const fake = createFakeSupabase((query): FakeResult => {
    if (query.table === "profiles") return { data: [profileRow(HOST, "Dara"), profileRow(FRIEND, "Sok")], error: null };
    if (query.table === "live_viewers") return { data: [], error: null };
    if (query.table !== "lives") return { data: null, error: null };

    if (query.operation === "insert") {
      if (insertError) return { data: null, error: insertError };
      return { data: { ...liveRow(), ...(query.payload as object), sfu_session_id: null, recording_upload_id: null }, error: null };
    }
    if (isClaim(query)) {
      const row = existing ?? stale[0];
      return { data: row ? { ...row, ...(query.payload as object) } : null, error: null };
    }
    if (query.operation === "select") {
      if (filterValue(query, "or", "")) return { data: stale, error: null };
      if (filterValue(query, "in", "host_id")) return { data: feed, error: null };
      return { data: existing, error: null };
    }
    return { data: null, error: null };
  });
  mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
}

const offerBody = { title: "  Morning walk  ", offer: "offer-sdp", mids: { audio: "0", video: "1" }, mime: "video/mp4;codecs=avc1,mp4a.40.2" };
const post = (body: unknown) => POST(new Request("http://localhost/api/lives", { method: "POST", body: JSON.stringify(body) }));
const get = () => GET();
const as = (userId: string | null) => mocks.requireUser.mockResolvedValue(userId ? { id: userId } : null);

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  resetStaleLivesTimer();
  stubLiveEnv();
  as(HOST);
  mocks.getFriendIds.mockResolvedValue([FRIEND]);
  mocks.createSfuSession.mockResolvedValue("s-host");
  mocks.publishTracks.mockResolvedValue("answer-sdp");
  mocks.createMultipartUpload.mockResolvedValue("up-1");
  mocks.listUploadedParts.mockResolvedValue([]);
  mocks.sendPushToUsers.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/lives", () => {
  it("needs sign-in", async () => {
    as(null);
    expect((await get()).status).toBe(401);
  });

  it("answers not ready without settings", async () => {
    vi.stubEnv("CLOUDFLARE_REALTIME_APP_ID", "");
    const fake = database();

    const response = await get();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: { ready: false, mine: null, friends: [] } });
    expect(fake.calls).toHaveLength(0);
  });

  it("lists friends' lives", async () => {
    database({ feed: [liveRow({ host_id: FRIEND })] });

    const { data } = await (await get()).json();

    expect(data.ready).toBe(true);
    expect(data.friends).toEqual([expect.objectContaining({ host: expect.objectContaining({ displayName: "Sok" }) })]);
  });

  it("ends a silent host's live", async () => {
    const silent = liveRow({ last_heartbeat_at: new Date(Date.now() - 90_000).toISOString() });
    const fake = database({ stale: [silent] });

    expect((await get()).status).toBe(200);

    expect(fake.calls.filter(isClaim)).toHaveLength(1);
    // The host is gone: the recording comes from the parts R2 holds.
    expect(mocks.listUploadedParts).toHaveBeenCalledWith(silent.recording_key, "up-1");
  });
});

describe("POST /api/lives", () => {
  it("needs sign-in", async () => {
    as(null);
    expect((await post(offerBody)).status).toBe(401);
  });

  it("isn't available without settings", async () => {
    vi.stubEnv("R2_LIVE_BUCKET", "");
    const response = await post(offerBody);

    expect(response.status).toBe(503);
    expect((await response.json()).message).toBe("Live isn't available yet.");
  });

  it("publishes the offer with the two mids and returns the answer", async () => {
    const fake = database();

    const response = await post(offerBody);
    const { data } = await response.json();

    expect(response.status).toBe(201);
    expect(mocks.publishTracks).toHaveBeenCalledWith("s-host", "offer-sdp", [
      { mid: "0", trackName: "audio" },
      { mid: "1", trackName: "video" },
    ]);
    expect(data.answer).toBe("answer-sdp");
    expect(data.recording).toBe(true);
    expect(data.live).toMatchObject({ title: "Morning walk", status: "live", viewerCount: 0, host: { id: HOST, displayName: "Dara" } });

    const insert = fake.calls.find((call) => call.table === "lives" && call.operation === "insert")!;
    const liveId = (insert.payload as { id: string }).id;
    expect(data.live.id).toBe(liveId);
    expect(insert.payload).toMatchObject({
      host_id: HOST,
      title: "Morning walk",
      recording_status: "recording",
      recording_key: `lives/${HOST}/${liveId}.mp4`,
      recording_mime: "video/mp4",
    });
    expect(mocks.createMultipartUpload).toHaveBeenCalledWith(`lives/${HOST}/${liveId}.mp4`, "video/mp4");

    const saved = fake.calls.find((call) => call.table === "lives" && call.operation === "update")!;
    expect(saved.payload).toEqual({ sfu_session_id: "s-host", recording_upload_id: "up-1", recording_status: "recording" });
  });

  it("records WebM where the browser can't record MP4", async () => {
    const fake = database();

    await post({ ...offerBody, mime: "video/webm;codecs=vp8,opus" });

    const insert = fake.calls.find((call) => call.table === "lives" && call.operation === "insert")!;
    expect((insert.payload as { recording_key: string }).recording_key).toMatch(/\.webm$/);
    expect(insert.payload).toMatchObject({ recording_mime: "video/webm" });
  });

  it("goes live without a recording when the browser can't record", async () => {
    const fake = database();

    const { data } = await (await post({ ...offerBody, mime: null })).json();

    expect(data.recording).toBe(false);
    expect(mocks.createMultipartUpload).not.toHaveBeenCalled();
    const insert = fake.calls.find((call) => call.table === "lives" && call.operation === "insert")!;
    expect(insert.payload).toMatchObject({ recording_status: "none", recording_key: null, recording_mime: null });
  });

  it("refuses a second live", async () => {
    database({ existing: liveRow() });
    const response = await post(offerBody);
    expect(response.status).toBe(409);
    expect((await response.json()).message).toBe("You're already live");
    expect(mocks.createSfuSession).not.toHaveBeenCalled();

    // Two tabs at the same moment: the database's one-live rule.
    database({ insertError: { message: "duplicate key", code: "23505" } });
    expect((await post(offerBody)).status).toBe(409);
    expect(mocks.createSfuSession).not.toHaveBeenCalled();
  });

  it("ends my own forgotten live first", async () => {
    const forgotten = liveRow({ last_heartbeat_at: new Date(Date.now() - 2 * 60_000).toISOString() });
    const fake = database({ existing: forgotten });

    const response = await post(offerBody);

    expect(response.status).toBe(201);
    expect(fake.calls.filter(isClaim).map((call) => filterValue(call, "eq", "id"))).toEqual([forgotten.id]);
  });

  it("removes the live when the video server fails", async () => {
    mocks.publishTracks.mockRejectedValue(new Error("SFU publish failed (502)"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fake = database();

    const response = await post(offerBody);

    expect(response.status).toBe(502);
    expect((await response.json()).message).toBe("Could not start the live. Please try again.");
    const insert = fake.calls.find((call) => call.table === "lives" && call.operation === "insert")!;
    const removed = fake.calls.find((call) => call.table === "lives" && call.operation === "delete")!;
    expect(filterValue(removed, "eq", "id")).toBe((insert.payload as { id: string }).id);
    expect(mocks.createMultipartUpload).not.toHaveBeenCalled();
    expect(mocks.sendPushToUsers).not.toHaveBeenCalled();
  });

  it("still goes live when storage fails, without a recording", async () => {
    mocks.createMultipartUpload.mockRejectedValue(new Error("R2 start upload failed (403)"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fake = database();

    const response = await post(offerBody);

    expect(response.status).toBe(201);
    expect((await response.json()).data.recording).toBe(false);
    const saved = fake.calls.find((call) => call.table === "lives" && call.operation === "update")!;
    expect(saved.payload).toEqual({ sfu_session_id: "s-host", recording_upload_id: null, recording_status: "failed" });
  });

  it("tells the friends", async () => {
    const fake = database();

    const { data } = await (await post(offerBody)).json();

    expect(mocks.sendPushToUsers).toHaveBeenCalledWith(fake.client, [FRIEND], {
      kind: "activity",
      title: "Dara is live",
      body: "Morning walk",
      url: `/?live=${data.live.id}`,
      tag: `live-${data.live.id}`,
    });

    await post({ ...offerBody, title: "" });
    expect(mocks.sendPushToUsers.mock.calls.at(-1)![2]).toMatchObject({ body: "Tap to watch" });
  });

  it("checks the title and the offer", async () => {
    database();

    expect((await post({ ...offerBody, title: "x".repeat(101) })).status).toBe(400);
    expect((await post({ ...offerBody, offer: "" })).status).toBe(400);
    expect((await post({ ...offerBody, mids: { audio: "0" } })).status).toBe(400);
    expect(mocks.createSfuSession).not.toHaveBeenCalled();
  });

  it("limits how often someone starts a live", async () => {
    database({ existing: liveRow() });

    for (let i = 0; i < 10; i += 1) await post(offerBody);

    expect((await post(offerBody)).status).toBe(429);
  });
});
