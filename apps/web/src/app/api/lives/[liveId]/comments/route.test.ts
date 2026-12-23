// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { type FakeQuery } from "@/test/fakeSupabase";
import { FRIEND, HOST, LIVE_ID, STRANGER, liveDatabase, liveRow, stubLiveEnv } from "@/test/liveFixtures";
import type { LiveRow } from "@/lib/live/lives";

import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mocks.createSupabaseAdminClient }));
vi.mock("@/lib/live/r2", () => ({}));
vi.mock("@/lib/stories", () => ({ getFriendIds: async () => [FRIEND] }));

interface Setup {
  live?: LiveRow | null;
  lastSeenSecondsAgo?: number | null;
}

function database({ live = liveRow(), lastSeenSecondsAgo = 5 }: Setup = {}) {
  const fake = liveDatabase(live, {
    extra: (query: FakeQuery) => {
      if (query.table === "live_viewers" && query.operation === "select") {
        return {
          data:
            lastSeenSecondsAgo === null ? null : { last_seen_at: new Date(Date.now() - lastSeenSecondsAgo * 1000).toISOString() },
          error: null,
        };
      }
      if (query.table === "live_comments" && query.operation === "insert") {
        return {
          data: { id: "c-1", created_at: "2026-12-22T10:00:00.000Z", ...(query.payload as object) },
          error: null,
        };
      }
      return undefined;
    },
  });
  mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
}

const send = (body: unknown) =>
  POST(new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ liveId: LIVE_ID }),
  });
const as = (userId: string | null) => mocks.requireUser.mockResolvedValue(userId ? { id: userId } : null);
const inserts = (calls: FakeQuery[]) => calls.filter((call) => call.table === "live_comments" && call.operation === "insert");

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  stubLiveEnv();
  as(FRIEND);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/lives/[liveId]/comments", () => {
  it("needs sign-in", async () => {
    database();
    as(null);
    expect((await send({ kind: "comment", text: "hi" })).status).toBe(401);
  });

  it("saves a viewer's comment with their name", async () => {
    const fake = database();

    const response = await send({ kind: "comment", text: "  hi!  " });

    expect(response.status).toBe(201);
    expect((await response.json()).data.comment).toEqual({
      id: "c-1",
      liveId: LIVE_ID,
      userId: FRIEND,
      authorName: "Sok",
      kind: "comment",
      text: "hi!",
      createdAt: "2026-12-22T10:00:00.000Z",
    });
    expect(inserts(fake.calls)[0].payload).toEqual({ live_id: LIVE_ID, user_id: FRIEND, author_name: "Sok", kind: "comment", text: "hi!" });
  });

  it("sends hearts without text, and lets the host comment", async () => {
    const fake = database();
    expect((await send({ kind: "heart", text: "ignored" })).status).toBe(201);
    expect(inserts(fake.calls)[0].payload).toMatchObject({ kind: "heart", text: null });

    as(HOST);
    const host = database({ lastSeenSecondsAgo: null });
    expect((await send({ kind: "comment", text: "Thanks for watching" })).status).toBe(201);
    expect(inserts(host.calls)[0].payload).toMatchObject({ author_name: "Dara" });
  });

  it("checks the comment", async () => {
    const fake = database();

    expect((await send({ kind: "comment", text: "   " })).status).toBe(400);
    expect((await send({ kind: "comment", text: "x".repeat(301) })).status).toBe(400);
    expect((await send({ kind: "ended" })).status).toBe(400);
    expect(inserts(fake.calls)).toHaveLength(0);
  });

  it("is only for the host and viewers watching now, while live", async () => {
    as(STRANGER);
    database({ lastSeenSecondsAgo: null });
    expect((await send({ kind: "comment", text: "hi" })).status).toBe(403);

    as(FRIEND);
    database({ lastSeenSecondsAgo: 60 });
    expect((await send({ kind: "comment", text: "hi" })).status).toBe(403);

    database({ live: liveRow({ status: "ended" }) });
    expect((await send({ kind: "comment", text: "hi" })).status).toBe(410);
  });

  it("limits comments to 20 and hearts to 60 a minute", async () => {
    database();

    for (let i = 0; i < 20; i += 1) await send({ kind: "comment", text: "hi" });
    expect((await send({ kind: "comment", text: "hi" })).status).toBe(429);

    for (let i = 0; i < 60; i += 1) await send({ kind: "heart" });
    expect((await send({ kind: "heart" })).status).toBe(429);
  });
});
