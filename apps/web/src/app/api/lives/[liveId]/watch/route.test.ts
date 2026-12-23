// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { filterValue, type FakeQuery } from "@/test/fakeSupabase";
import { FRIEND, HOST, LIVE_ID, STRANGER, isLiveClaim, liveDatabase, liveRow, stubLiveEnv } from "@/test/liveFixtures";
import type { LiveRow } from "@/lib/live/lives";

import { POST, PUT } from "./route";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  createSfuSession: vi.fn(),
  pullTracks: vi.fn(),
  renegotiate: vi.fn(),
  getFriendIds: vi.fn(),
  listUploadedParts: vi.fn(),
  completeMultipartUpload: vi.fn(),
  abortMultipartUpload: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mocks.createSupabaseAdminClient }));
vi.mock("@/lib/live/sfu", () => ({
  createSfuSession: mocks.createSfuSession,
  pullTracks: mocks.pullTracks,
  renegotiate: mocks.renegotiate,
}));
vi.mock("@/lib/live/r2", () => ({
  listUploadedParts: mocks.listUploadedParts,
  completeMultipartUpload: mocks.completeMultipartUpload,
  abortMultipartUpload: mocks.abortMultipartUpload,
}));
vi.mock("@/lib/stories", () => ({ getFriendIds: mocks.getFriendIds }));

const comment = (id: string, minutesAgo: number) => ({
  id,
  live_id: LIVE_ID,
  user_id: FRIEND,
  author_name: "Sok",
  kind: "comment",
  text: `hi ${id}`,
  created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
});

interface Setup {
  live?: LiveRow | null;
  others?: number;
  myRow?: { sfu_session_id: string | null } | null;
}

function database({ live = liveRow(), others = 0, myRow = null }: Setup = {}) {
  const fake = liveDatabase(live, {
    extra: (query: FakeQuery) => {
      if (query.table === "live_viewers" && query.operation === "select") {
        if (query.single) return { data: myRow, error: null };
        return { data: null, error: null, count: others };
      }
      if (query.table === "live_comments" && query.operation === "select") {
        // Newest first from the database.
        return { data: [comment("c2", 1), comment("c1", 2)], error: null };
      }
      return undefined;
    },
  });
  mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
}

const context = { params: Promise.resolve({ liveId: LIVE_ID }) };
const join = () => POST(new Request("http://localhost/api", { method: "POST" }), context);
const answer = (body: unknown) => PUT(new Request("http://localhost/api", { method: "PUT", body: JSON.stringify(body) }), context);
const as = (userId: string | null) => mocks.requireUser.mockResolvedValue(userId ? { id: userId } : null);
const viewerRows = (calls: FakeQuery[]) => calls.filter((call) => call.table === "live_viewers" && call.operation === "upsert");

beforeEach(() => {
  vi.clearAllMocks();
  stubLiveEnv();
  as(FRIEND);
  mocks.getFriendIds.mockResolvedValue([FRIEND]);
  mocks.createSfuSession.mockResolvedValue("s-v");
  mocks.pullTracks.mockResolvedValue({ offerSdp: "offer-sdp", requiresRenegotiation: true, mids: ["0", "1"] });
  mocks.renegotiate.mockResolvedValue(undefined);
  mocks.listUploadedParts.mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/lives/[liveId]/watch", () => {
  it("needs sign-in and settings", async () => {
    database();
    as(null);
    expect((await join()).status).toBe(401);

    as(FRIEND);
    vi.stubEnv("CLOUDFLARE_REALTIME_APP_TOKEN", "");
    expect((await join()).status).toBe(503);
  });

  it("knows only real lives, and ended ones are gone", async () => {
    database({ live: null });
    expect((await join()).status).toBe(404);

    database({ live: liveRow({ status: "ended" }) });
    const response = await join();
    expect(response.status).toBe(410);
    expect((await response.json()).message).toBe("This live has ended");
  });

  it("keeps out someone who isn't the host's friend, even with the link", async () => {
    as(STRANGER);
    const fake = database();

    const response = await join();

    expect(response.status).toBe(403);
    expect((await response.json()).message).toBe("Only the host's friends can watch");
    expect(mocks.createSfuSession).not.toHaveBeenCalled();
    expect(viewerRows(fake.calls)).toHaveLength(0);
    expect(mocks.getFriendIds).toHaveBeenCalledWith(fake.client, HOST);
  });

  it("keeps out a blocked friend", async () => {
    // getFriendIds leaves out anyone blocked either way.
    mocks.getFriendIds.mockResolvedValue([]);
    const fake = database();

    expect((await join()).status).toBe(403);
    expect(viewerRows(fake.calls)).toHaveLength(0);
  });

  it("lets a friend in: pulls the host's tracks and saves the viewer", async () => {
    const fake = database({ others: 4 });

    const response = await join();
    const { data } = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.pullTracks).toHaveBeenCalledWith("s-v", "s-host", ["audio", "video"]);
    expect(data.sessionId).toBe("s-v");
    expect(data.offer).toBe("offer-sdp");
    expect(data.live).toMatchObject({ id: LIVE_ID, status: "live", host: { id: HOST, displayName: "Dara" } });
    // Oldest first.
    expect(data.recentComments.map((c: { id: string }) => c.id)).toEqual(["c1", "c2"]);

    const [saved] = viewerRows(fake.calls);
    expect(saved.payload).toMatchObject({ live_id: LIVE_ID, user_id: FRIEND, sfu_session_id: "s-v", sfu_mids: ["0", "1"] });
    expect(saved.options).toMatchObject({ onConflict: "live_id,user_id" });

    const others = fake.calls.find((call) => call.table === "live_viewers" && call.operation === "select" && !call.single)!;
    expect(filterValue(others, "neq", "user_id")).toBe(FRIEND);
    const windowStart = Date.parse(filterValue(others, "gte", "last_seen_at") as string);
    expect(Date.now() - windowStart).toBeGreaterThanOrEqual(45_000);
    expect(Date.now() - windowStart).toBeLessThan(47_000);
  });

  it("is full at 200 viewers, but someone already in may come back", async () => {
    const full = database({ others: 200 });
    const response = await join();
    expect(response.status).toBe(409);
    expect((await response.json()).message).toBe("This live is full");
    expect(viewerRows(full.calls)).toHaveLength(0);

    const back = database({ others: 200, myRow: { sfu_session_id: "s-old" } });
    expect((await join()).status).toBe(200);
    // Joining again updates the same row (one per viewer).
    expect(viewerRows(back.calls)).toHaveLength(1);
  });

  it("ends the live when its host is gone", async () => {
    const fake = database({ live: liveRow({ last_heartbeat_at: new Date(Date.now() - 2 * 60_000).toISOString() }) });

    expect((await join()).status).toBe(410);
    expect(fake.calls.filter(isLiveClaim)).toHaveLength(1);
    expect(mocks.createSfuSession).not.toHaveBeenCalled();
  });

  it("says when the video server fails", async () => {
    mocks.pullTracks.mockRejectedValue(new Error("SFU pull failed (502)"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fake = database();

    expect((await join()).status).toBe(502);
    expect(viewerRows(fake.calls)).toHaveLength(0);
  });
});

describe("PUT /api/lives/[liveId]/watch", () => {
  it("answers the video server for the viewer's own session only", async () => {
    database({ myRow: { sfu_session_id: "s-v" } });
    expect((await answer({ sessionId: "s-other", answer: "a" })).status).toBe(403);
    expect(mocks.renegotiate).not.toHaveBeenCalled();

    const response = await answer({ sessionId: "s-v", answer: "a" });
    expect(await response.json()).toEqual({ success: true });
    expect(mocks.renegotiate).toHaveBeenCalledWith("s-v", "a");
  });

  it("needs a joined viewer and an answer", async () => {
    database({ myRow: null });
    expect((await answer({ sessionId: "s-v", answer: "a" })).status).toBe(403);

    database({ myRow: { sfu_session_id: "s-v" } });
    expect((await answer({ sessionId: "s-v", answer: "" })).status).toBe(400);
  });
});
