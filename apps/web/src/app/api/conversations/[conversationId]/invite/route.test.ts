// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { isInviteCode } from "@/lib/chat/invites-shared";
import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

import { DELETE, GET, POST } from "./route";

const { requireUser, createSupabaseAdminClient } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient }));

const OWNER = "11111111-1111-1111-1111-111111111111";
const MEMBER = "22222222-2222-2222-2222-222222222222";
const STRANGER = "33333333-3333-3333-3333-333333333333";

const value = (query: FakeQuery, column: string) => query.filters.find(([, name]) => name === column)?.[2];

function database({ kind = "group", code = "Ab3_-Ab3_-Ab3_-x" as string | null } = {}) {
  const fake = createFakeSupabase((query): FakeResult => {
    if (query.table === "conversation_members") {
      const role = { [OWNER]: "owner", [MEMBER]: "member" }[value(query, "user_id") as string];
      return { data: role ? { conversation_id: "team", role } : null, error: null };
    }
    if (query.table === "conversations") return { data: { kind }, error: null };
    if (query.table === "group_invites" && query.operation === "select") {
      return { data: code ? { conversation_id: "team", code, created_by: OWNER } : null, error: null };
    }
    return { data: null, error: null };
  });
  createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
}

const context = { params: Promise.resolve({ conversationId: "team" }) };
const request = () => new Request("http://localhost/api", { method: "POST" });
const as = (userId: string | null) => requireUser.mockResolvedValue(userId ? { id: userId } : null);

beforeEach(() => {
  vi.clearAllMocks();
  as(OWNER);
});

describe("GET /invite", () => {
  it("shows every member the link; only the owner may change it", async () => {
    database();

    expect(await (await GET(request(), context)).json()).toEqual({ success: true, data: { code: "Ab3_-Ab3_-Ab3_-x", canManage: true } });

    as(MEMBER);
    expect(await (await GET(request(), context)).json()).toEqual({ success: true, data: { code: "Ab3_-Ab3_-Ab3_-x", canManage: false } });
  });

  it("is only for signed-in members of a group", async () => {
    database();
    as(null);
    expect((await GET(request(), context)).status).toBe(401);

    as(STRANGER);
    expect((await GET(request(), context)).status).toBe(403);

    database({ kind: "direct" });
    as(OWNER);
    expect((await GET(request(), context)).status).toBe(400);
  });
});

describe("POST /invite (new link)", () => {
  it("lets the owner make a new link that replaces the old one", async () => {
    const fake = database({ code: null });

    const response = await POST(request(), context);
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(isInviteCode(body.data.code)).toBe(true);

    const saved = fake.calls.find((query) => query.table === "group_invites" && query.operation === "upsert");
    expect(saved?.payload).toMatchObject({ conversation_id: "team", code: body.data.code, created_by: OWNER });
    expect(saved?.options).toEqual({ onConflict: "conversation_id" });
  });

  it("makes a different code each time", async () => {
    database();
    const first = (await (await POST(request(), context)).json()).data.code;
    const second = (await (await POST(request(), context)).json()).data.code;

    expect(first).not.toBe(second);
  });

  it("refuses other members", async () => {
    const fake = database();
    as(MEMBER);

    expect((await POST(request(), context)).status).toBe(403);
    expect(fake.calls.some((query) => query.operation === "upsert")).toBe(false);
  });
});

describe("DELETE /invite (turn the link off)", () => {
  it("lets the owner turn it off", async () => {
    const fake = database();

    const response = await DELETE(request(), context);

    expect(await response.json()).toEqual({ success: true, data: { code: null, canManage: true } });
    const removed = fake.calls.find((query) => query.table === "group_invites" && query.operation === "delete");
    expect(removed?.filters).toEqual([["eq", "conversation_id", "team"]]);
  });

  it("refuses other members", async () => {
    const fake = database();
    as(MEMBER);

    expect((await DELETE(request(), context)).status).toBe(403);
    expect(fake.calls.some((query) => query.operation === "delete")).toBe(false);
  });
});
