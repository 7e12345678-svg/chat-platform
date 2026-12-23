// @vitest-environment node
import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_GROUP_MEMBERS } from "@/lib/chat/groups";
import { createFakeSupabase, filterValue, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

import { GET, POST } from "./route";

const { requireUser, createSupabaseAdminClient, sharedRateLimitResponse } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  sharedRateLimitResponse: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient }));
vi.mock("@/lib/rate-limit", () => ({ sharedRateLimitResponse }));

const OWNER = "11111111-1111-1111-1111-111111111111";
const ME = "44444444-4444-4444-4444-444444444444";
const CODE = "Ab3_-Ab3_-Ab3_-x";

interface World {
  invite?: boolean;
  kind?: string;
  members?: string[];
  blocked?: boolean;
}

function database({ invite = true, kind = "group", members = [OWNER], blocked = false }: World = {}) {
  const fake = createFakeSupabase((query: FakeQuery): FakeResult => {
    switch (query.table) {
      case "group_invites":
        return {
          data: invite && filterValue(query, "eq", "code") === CODE ? { conversation_id: "team", code: CODE, created_by: OWNER } : null,
          error: null,
        };
      case "conversations":
        return { data: { id: "team", name: "Weekend trip", kind }, error: null };
      case "conversation_members":
        if (query.operation === "upsert") return { data: null, error: null };
        if (query.options && (query.options as { head?: boolean }).head) return { data: null, error: null, count: members.length };
        return { data: members.includes(filterValue(query, "eq", "user_id") as string) ? { conversation_id: "team", role: "member" } : null, error: null };
      case "blocks":
        return { data: blocked ? [{ blocker_id: OWNER, blocked_id: ME }] : [], error: null };
      default:
        return { data: null, error: null };
    }
  });
  createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
}

const context = (code = CODE) => ({ params: Promise.resolve({ code }) });
const request = () => new Request("http://localhost/api", { method: "POST" });
const joined = (fake: ReturnType<typeof database>) =>
  fake.calls.filter((query) => query.table === "conversation_members" && query.operation === "upsert");

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ id: ME });
  sharedRateLimitResponse.mockResolvedValue(null);
});

describe("GET /api/invites/[code]", () => {
  it("shows which group the link opens", async () => {
    database({ members: [OWNER, "x", "y"] });

    expect(await (await GET(request(), context())).json()).toEqual({
      success: true,
      data: { conversationId: "team", name: "Weekend trip", memberCount: 3, isMember: false },
    });
  });

  it("says a link that was reset, turned off or mistyped doesn't work", async () => {
    database({ invite: false });
    expect((await GET(request(), context())).status).toBe(404);

    database();
    expect((await GET(request(), context("not a code"))).status).toBe(404);
  });

  it("is for signed-in people, a limited number of tries", async () => {
    database();
    requireUser.mockResolvedValue(null);
    expect((await GET(request(), context())).status).toBe(401);

    requireUser.mockResolvedValue({ id: ME });
    sharedRateLimitResponse.mockResolvedValue(NextResponse.json({ success: false }, { status: 429 }));
    expect((await GET(request(), context())).status).toBe(429);
    expect(sharedRateLimitResponse).toHaveBeenCalledWith("inviteJoin", ME);
  });
});

describe("POST /api/invites/[code] (join)", () => {
  it("adds me to the group as a member", async () => {
    const fake = database();

    expect(await (await POST(request(), context())).json()).toEqual({ success: true, data: { conversationId: "team", joined: true } });
    expect(joined(fake).map((query) => query.payload)).toEqual([{ conversation_id: "team", user_id: ME, role: "member" }]);
  });

  it("just opens the chat when I'm already in it", async () => {
    const fake = database({ members: [OWNER, ME] });

    expect(await (await POST(request(), context())).json()).toEqual({ success: true, data: { conversationId: "team", joined: false } });
    expect(joined(fake)).toEqual([]);
  });

  it("won't let me in when the link's owner and I blocked each other", async () => {
    const fake = database({ blocked: true });

    expect((await POST(request(), context())).status).toBe(403);
    expect(joined(fake)).toEqual([]);
  });

  it("won't go past the group size limit", async () => {
    const fake = database({ members: Array.from({ length: MAX_GROUP_MEMBERS }, (_, index) => `member-${index}`) });

    expect((await POST(request(), context())).status).toBe(409);
    expect(joined(fake)).toEqual([]);
  });

  it("only works for group links that still exist", async () => {
    let fake = database({ invite: false });
    expect((await POST(request(), context())).status).toBe(404);
    expect(joined(fake)).toEqual([]);

    fake = database({ kind: "direct" });
    expect((await POST(request(), context())).status).toBe(404);
    expect(joined(fake)).toEqual([]);
  });
});
