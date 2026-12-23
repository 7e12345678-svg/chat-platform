// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, filterValue, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

const r2 = vi.hoisted(() => ({
  listUploadedParts: vi.fn(),
  completeMultipartUpload: vi.fn(),
  abortMultipartUpload: vi.fn(),
}));
vi.mock("@/lib/live/r2", () => r2);

const friends = vi.hoisted(() => ({ getFriendIds: vi.fn() }));
vi.mock("@/lib/stories", () => friends);

const sfu = vi.hoisted(() => ({ closeTracks: vi.fn() }));
vi.mock("@/lib/live/sfu", () => sfu);

import {
  LIVE_SELECT,
  canWatchLive,
  countViewers,
  dropLostViewers,
  endLive,
  endStaleLives,
  isMissingLiveTable,
  loadLiveFeed,
  resetStaleLivesTimer,
  type LiveRow,
} from "@/lib/live/lives";

const HOST = "11111111-1111-1111-1111-111111111111";
const FRIEND = "22222222-2222-2222-2222-222222222222";
const STRANGER = "33333333-3333-3333-3333-333333333333";
const NOW = Date.parse("2026-12-22T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

function liveRow(overrides: Partial<LiveRow> = {}): LiveRow {
  return {
    id: "live-1",
    host_id: HOST,
    title: "Hello",
    status: "live",
    sfu_session_id: "s-host",
    started_at: new Date(NOW - 10 * 60_000).toISOString(),
    last_heartbeat_at: new Date(NOW - 5_000).toISOString(),
    ended_at: null,
    duration_ms: null,
    recording_status: "recording",
    recording_key: `lives/${HOST}/live-1.mp4`,
    recording_upload_id: "up-1",
    recording_mime: "video/mp4",
    recording_bytes: null,
    expires_at: null,
    ...overrides,
  };
}

const profileRow = (id: string, name: string) => ({
  id,
  username: name.toLowerCase(),
  display_name: name,
  avatar_url: null,
  last_seen_at: null,
  status_text: null,
  status_emoji: null,
  status_expires_at: null,
});

/** The claim answers with the ended row; later updates echo nothing. */
function endingSupabase(claimed: LiveRow | null, extra?: (query: FakeQuery) => FakeResult | undefined) {
  return createFakeSupabase((query) => {
    const answer = extra?.(query);
    if (answer) return answer;
    if (query.table === "lives" && query.operation === "update" && filterValue(query, "eq", "status") === "live") {
      return {
        data: claimed ? { ...claimed, ...(query.payload as object) } : null,
        error: null,
      };
    }
    return { data: null, error: null };
  });
}

const recordingUpdate = (calls: FakeQuery[]) =>
  calls.find((call) => call.table === "lives" && call.operation === "update" && !filterValue(call, "eq", "status"));
const endedNotices = (calls: FakeQuery[]) =>
  calls.filter((call) => call.table === "live_comments" && call.operation === "insert");

beforeEach(() => {
  vi.stubEnv("CLOUDFLARE_REALTIME_APP_ID", "app-1");
  vi.stubEnv("CLOUDFLARE_REALTIME_APP_TOKEN", "sfu-secret");
  vi.stubEnv("R2_ACCOUNT_ID", "acct");
  vi.stubEnv("R2_ACCESS_KEY_ID", "key-id");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "r2-secret");
  vi.stubEnv("R2_LIVE_BUCKET", "lives-bucket");
  friends.getFriendIds.mockResolvedValue([FRIEND]);
  r2.listUploadedParts.mockResolvedValue([]);
  r2.completeMultipartUpload.mockResolvedValue(undefined);
  r2.abortMultipartUpload.mockResolvedValue(undefined);
  sfu.closeTracks.mockResolvedValue(undefined);
  resetStaleLivesTimer();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("who may watch", () => {
  it("lets the host and friends watch, nobody else", async () => {
    const fake = createFakeSupabase(() => ({ data: null, error: null }));

    await expect(canWatchLive(fake.client as never, HOST, HOST)).resolves.toBe(true);
    await expect(canWatchLive(fake.client as never, FRIEND, HOST)).resolves.toBe(true);
    // Blocked friends are already missing from getFriendIds.
    await expect(canWatchLive(fake.client as never, STRANGER, HOST)).resolves.toBe(false);
    expect(friends.getFriendIds).toHaveBeenCalledWith(fake.client, HOST);
  });

  it("counts viewers seen in the last 45 seconds", async () => {
    const fake = createFakeSupabase(() => ({ data: null, error: null, count: 7 }));

    await expect(countViewers(fake.client as never, "live-1", NOW)).resolves.toBe(7);

    const [query] = fake.calls;
    expect(query.table).toBe("live_viewers");
    expect(filterValue(query, "eq", "live_id")).toBe("live-1");
    expect(filterValue(query, "gte", "last_seen_at")).toBe(new Date(NOW - 45_000).toISOString());
    expect(query.options).toMatchObject({ count: "exact", head: true });
  });
});

describe("cutting viewers off", () => {
  const FRIEND_2 = "44444444-4444-4444-4444-444444444444";
  const viewer = (userId: string, secondsAgo: number) => ({
    user_id: userId,
    sfu_session_id: `s-${userId.slice(0, 1)}`,
    sfu_mids: ["0", "1"],
    last_seen_at: new Date(NOW - secondsAgo * 1000).toISOString(),
  });

  it("stops sending the live to viewers no longer friends or gone quiet, and lets them go", async () => {
    friends.getFriendIds.mockResolvedValue([FRIEND, FRIEND_2]);
    const fake = createFakeSupabase((query) =>
      query.table === "live_viewers" && query.operation === "select"
        ? { data: [viewer(FRIEND, 5), viewer(STRANGER, 5), viewer(FRIEND_2, 60)], error: null }
        : { data: null, error: null },
    );

    await dropLostViewers(fake.client as never, liveRow(), NOW);

    expect(sfu.closeTracks.mock.calls).toEqual([
      ["s-3", ["0", "1"]],
      ["s-4", ["0", "1"]],
    ]);
    const removal = fake.calls.find((call) => call.table === "live_viewers" && call.operation === "delete")!;
    expect(filterValue(removal, "eq", "live_id")).toBe("live-1");
    expect(filterValue(removal, "in", "user_id")).toEqual([STRANGER, FRIEND_2]);
  });

  it("lets them go even when the video server can't be reached", async () => {
    sfu.closeTracks.mockRejectedValue(new Error("SFU close failed (502)"));
    const fake = createFakeSupabase((query) =>
      query.table === "live_viewers" && query.operation === "select"
        ? { data: [viewer(STRANGER, 5)], error: null }
        : { data: null, error: null },
    );

    await expect(dropLostViewers(fake.client as never, liveRow(), NOW)).resolves.toBeUndefined();

    expect(fake.calls.some((call) => call.table === "live_viewers" && call.operation === "delete")).toBe(true);
  });

  it("does nothing when everyone may stay", async () => {
    const fake = createFakeSupabase((query) =>
      query.table === "live_viewers" && query.operation === "select"
        ? { data: [viewer(FRIEND, 5)], error: null }
        : { data: null, error: null },
    );

    await dropLostViewers(fake.client as never, liveRow(), NOW);

    expect(sfu.closeTracks).not.toHaveBeenCalled();
    expect(fake.calls.some((call) => call.operation === "delete")).toBe(false);
  });
});

describe("ending a live", () => {
  it("ends a live once, completing the recording from the host's parts as R2 holds them", async () => {
    r2.listUploadedParts.mockResolvedValue([
      { partNumber: 1, etag: '"a"', size: 8_388_608 },
      { partNumber: 2, etag: '"b"', size: 2_000 },
    ]);
    const fake = endingSupabase(liveRow());
    const parts = [
      { partNumber: 1, etag: '"a"' },
      { partNumber: 2, etag: '"b"' },
    ];

    const ended = await endLive(fake.client as never, liveRow(), { now: NOW, parts });

    const claim = fake.calls[0];
    expect(claim.operation).toBe("update");
    expect(filterValue(claim, "eq", "id")).toBe("live-1");
    expect(claim.columns).toBe(LIVE_SELECT);
    expect(claim.payload).toMatchObject({
      status: "ended",
      ended_at: new Date(NOW).toISOString(),
      duration_ms: 10 * 60_000,
    });
    expect(r2.completeMultipartUpload).toHaveBeenCalledWith(`lives/${HOST}/live-1.mp4`, "up-1", parts);
    expect(recordingUpdate(fake.calls)?.payload).toEqual({ recording_status: "ready", recording_bytes: 8_390_608 });
    expect(ended).toMatchObject({ status: "ended", recording_status: "ready" });
  });

  it("uses only the parts the host reports", async () => {
    r2.listUploadedParts.mockResolvedValue([
      { partNumber: 1, etag: '"a"', size: 8_388_608 },
      { partNumber: 2, etag: '"b"', size: 8_388_608 },
    ]);
    const fake = endingSupabase(liveRow());

    await endLive(fake.client as never, liveRow(), { now: NOW, parts: [{ partNumber: 1, etag: '"a"' }] });

    expect(r2.completeMultipartUpload).toHaveBeenCalledWith(`lives/${HOST}/live-1.mp4`, "up-1", [{ partNumber: 1, etag: '"a"' }]);
  });

  it("refuses an upload with parts the recorder never makes (too big, or too many)", async () => {
    r2.listUploadedParts.mockResolvedValue([
      { partNumber: 1, etag: '"a"', size: 5 * 1024 * 1024 * 1024 },
      { partNumber: 2, etag: '"b"', size: 1_000 },
    ]);
    const fake = endingSupabase(liveRow());

    await endLive(fake.client as never, liveRow(), { now: NOW });

    expect(r2.completeMultipartUpload).not.toHaveBeenCalled();
    expect(r2.abortMultipartUpload).toHaveBeenCalledWith(`lives/${HOST}/live-1.mp4`, "up-1");
    expect(recordingUpdate(fake.calls)?.payload).toEqual({ recording_status: "failed", recording_bytes: null });

    vi.clearAllMocks();
    r2.listUploadedParts.mockResolvedValue(
      Array.from({ length: 201 }, (_, index) => ({ partNumber: index + 1, etag: `"${index}"`, size: 8_388_608 })),
    );
    r2.abortMultipartUpload.mockResolvedValue(undefined);
    await endLive(endingSupabase(liveRow()).client as never, liveRow(), { now: NOW });
    expect(r2.completeMultipartUpload).not.toHaveBeenCalled();
  });

  it("completes from the parts R2 holds when the host is gone", async () => {
    r2.listUploadedParts.mockResolvedValue([
      { partNumber: 1, etag: '"a"', size: 8_388_608 },
      { partNumber: 2, etag: '"b"', size: 1_000 },
    ]);
    const fake = endingSupabase(liveRow());

    await endLive(fake.client as never, liveRow(), { now: NOW });

    expect(r2.listUploadedParts).toHaveBeenCalledWith(`lives/${HOST}/live-1.mp4`, "up-1");
    expect(r2.completeMultipartUpload).toHaveBeenCalledWith(`lives/${HOST}/live-1.mp4`, "up-1", [
      { partNumber: 1, etag: '"a"' },
      { partNumber: 2, etag: '"b"' },
    ]);
    expect(recordingUpdate(fake.calls)?.payload).toEqual({ recording_status: "ready", recording_bytes: 8_389_608 });
  });

  it("drops an empty upload", async () => {
    const fake = endingSupabase(liveRow());

    await endLive(fake.client as never, liveRow(), { now: NOW });

    expect(r2.abortMultipartUpload).toHaveBeenCalledWith(`lives/${HOST}/live-1.mp4`, "up-1");
    expect(r2.completeMultipartUpload).not.toHaveBeenCalled();
    expect(recordingUpdate(fake.calls)?.payload).toEqual({ recording_status: "none", recording_bytes: null });
  });

  it("marks the recording failed when completing fails", async () => {
    r2.listUploadedParts.mockResolvedValue([{ partNumber: 1, etag: '"a"', size: 1_000 }]);
    r2.completeMultipartUpload.mockRejectedValue(new Error("R2 complete upload failed (400)"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fake = endingSupabase(liveRow());

    const ended = await endLive(fake.client as never, liveRow(), { now: NOW, parts: [{ partNumber: 1, etag: '"a"' }] });

    expect(recordingUpdate(fake.calls)?.payload).toEqual({ recording_status: "failed", recording_bytes: null });
    expect(ended?.recording_status).toBe("failed");
    errorSpy.mockRestore();
  });

  it("leaves a live without a recording alone in R2", async () => {
    const row = liveRow({ recording_status: "failed", recording_upload_id: null });
    const fake = endingSupabase(row);

    await endLive(fake.client as never, row, { now: NOW });

    expect(r2.listUploadedParts).not.toHaveBeenCalled();
    expect(r2.abortMultipartUpload).not.toHaveBeenCalled();
    expect(recordingUpdate(fake.calls)).toBeUndefined();
  });

  it("sets expiry 30 days after the end", async () => {
    const fake = endingSupabase(liveRow());

    await endLive(fake.client as never, liveRow(), { now: NOW });

    expect(fake.calls[0].payload).toMatchObject({ expires_at: new Date(NOW + 30 * DAY).toISOString() });
  });

  it("tells viewers it ended", async () => {
    const fake = endingSupabase(liveRow());

    await endLive(fake.client as never, liveRow(), { now: NOW });

    const notices = endedNotices(fake.calls);
    expect(notices).toHaveLength(1);
    expect(notices[0].payload).toEqual({ live_id: "live-1", user_id: HOST, author_name: null, kind: "ended", text: null });
  });

  it("does nothing the second time", async () => {
    const fake = endingSupabase(null);

    await expect(endLive(fake.client as never, liveRow(), { now: NOW })).resolves.toBeNull();

    expect(fake.calls).toHaveLength(1);
    expect(r2.listUploadedParts).not.toHaveBeenCalled();
    expect(endedNotices(fake.calls)).toHaveLength(0);
  });
});

describe("ending forgotten lives", () => {
  it("ends lives whose host went silent for a minute or that ran 2 minutes past their hour, at most every 30 s per server", async () => {
    const silent = liveRow({ id: "silent", last_heartbeat_at: new Date(NOW - 90_000).toISOString() });
    const tooLong = liveRow({
      id: "too-long",
      host_id: FRIEND,
      started_at: new Date(NOW - 63 * 60_000).toISOString(),
      recording_status: "none",
      recording_upload_id: null,
    });
    const fake = createFakeSupabase((query) => {
      if (query.table === "lives" && query.operation === "select") return { data: [silent, tooLong], error: null };
      if (query.table === "lives" && query.operation === "update" && filterValue(query, "eq", "status") === "live") {
        const row = filterValue(query, "eq", "id") === "silent" ? silent : tooLong;
        return { data: { ...row, ...(query.payload as object) }, error: null };
      }
      return { data: null, error: null };
    });

    await expect(endStaleLives(fake.client as never, NOW)).resolves.toBe(2);

    const lookup = fake.calls[0];
    expect(filterValue(lookup, "eq", "status")).toBe("live");
    expect(filterValue(lookup, "or", "")).toBe(
      // The host's app ends it at the hour itself; the server waits 2 more minutes so it can save its last part.
      `last_heartbeat_at.lt.${new Date(NOW - 60_000).toISOString()},started_at.lt.${new Date(NOW - 3_600_000 - 120_000).toISOString()}`,
    );

    const claims = fake.calls.filter((call) => call.operation === "update" && filterValue(call, "eq", "status") === "live");
    // A silent host's live ended around its last heartbeat; a long one at its hour.
    expect(claims.map((call) => (call.payload as { ended_at: string }).ended_at)).toEqual([
      new Date(NOW - 90_000 + 15_000).toISOString(),
      new Date(NOW - 63 * 60_000 + 3_600_000).toISOString(),
    ]);
    expect(r2.listUploadedParts).toHaveBeenCalledTimes(1);

    const callsSoFar = fake.calls.length;
    await expect(endStaleLives(fake.client as never, NOW + 10_000)).resolves.toBe(0);
    expect(fake.calls).toHaveLength(callsSoFar);

    await endStaleLives(fake.client as never, NOW + 31_000);
    expect(fake.calls.length).toBeGreaterThan(callsSoFar);
  });

  it("stays quiet when the table isn't there yet", async () => {
    const errorSpy = vi.spyOn(console, "error");
    const fake = createFakeSupabase(() => ({ data: null, error: { message: "missing", code: "PGRST205" } }));

    await expect(endStaleLives(fake.client as never, NOW)).resolves.toBe(0);

    expect(errorSpy).not.toHaveBeenCalled();
    expect(isMissingLiveTable({ code: "42P01" })).toBe(true);
    expect(isMissingLiveTable({ code: "23505" })).toBe(false);
  });
});

describe("the live list", () => {
  it("lists my live and my friends' lives with their hosts and viewer counts", async () => {
    const mine = liveRow({ id: "mine", started_at: new Date(NOW - 60_000).toISOString() });
    const theirs = liveRow({ id: "theirs", host_id: FRIEND, title: null });
    const fake = createFakeSupabase((query) => {
      if (query.table === "lives") return { data: [mine, theirs], error: null };
      if (query.table === "profiles") return { data: [profileRow(HOST, "Dara"), profileRow(FRIEND, "Sok")], error: null };
      if (query.table === "live_viewers") {
        return { data: [{ live_id: "theirs" }, { live_id: "theirs" }, { live_id: "mine" }], error: null };
      }
      return { data: null, error: null };
    });

    const feed = await loadLiveFeed(fake.client as never, HOST, NOW);

    expect(feed.ready).toBe(true);
    expect(feed.mine).toMatchObject({ id: "mine", host: { id: HOST, displayName: "Dara" }, viewerCount: 1 });
    expect(feed.friends).toEqual([
      {
        id: "theirs",
        host: expect.objectContaining({ id: FRIEND, displayName: "Sok" }),
        title: null,
        status: "live",
        startedAt: theirs.started_at,
        endedAt: null,
        viewerCount: 2,
      },
    ]);

    const lives = fake.calls.find((call) => call.table === "lives")!;
    expect(filterValue(lives, "eq", "status")).toBe("live");
    expect(filterValue(lives, "in", "host_id")).toEqual([HOST, FRIEND]);
    expect(filterValue(lives, "gte", "last_heartbeat_at")).toBe(new Date(NOW - 60_000).toISOString());
    const viewers = fake.calls.find((call) => call.table === "live_viewers")!;
    expect(filterValue(viewers, "gte", "last_seen_at")).toBe(new Date(NOW - 45_000).toISOString());
  });

  it("answers not ready without settings or table", async () => {
    const fake = createFakeSupabase(() => ({ data: null, error: { message: "missing", code: "PGRST205" } }));

    await expect(loadLiveFeed(fake.client as never, HOST, NOW)).resolves.toEqual({ ready: false, mine: null, friends: [] });

    vi.stubEnv("R2_LIVE_BUCKET", "");
    const unused = createFakeSupabase(() => ({ data: [], error: null }));
    await expect(loadLiveFeed(unused.client as never, HOST, NOW)).resolves.toEqual({ ready: false, mine: null, friends: [] });
    expect(unused.calls).toHaveLength(0);
  });
});
