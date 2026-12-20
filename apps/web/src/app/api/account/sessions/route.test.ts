// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());
const mockServerClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
  createSupabaseServerClient: mockServerClient,
}));

import { DELETE, GET } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const CURRENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const session = (id: string, updated: string) => ({
  id,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: updated,
  refreshed_at: null,
  user_agent: "Mozilla/5.0 (Windows NT 10.0) Firefox/133.0",
  ip: "198.51.100.7",
  aal: "aal1",
});

function useDatabase(revoked = true) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "rpc:list_user_sessions") {
      return { data: [session(OTHER, "2026-12-20T09:00:00Z"), session(CURRENT, "2026-12-19T09:00:00Z")], error: null };
    }
    if (query.table === "rpc:revoke_user_session") return { data: revoked, error: null };
    return { data: null, error: null };
  });
  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const del = (body: unknown) =>
  DELETE(new Request("http://localhost/api/account/sessions", { method: "DELETE", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
  const token = `x.${Buffer.from(JSON.stringify({ session_id: CURRENT, aal: "aal1" })).toString("base64url")}.y`;
  mockServerClient.mockResolvedValue({
    auth: { getSession: async () => ({ data: { session: { access_token: token } } }) },
  });
});

describe("/api/account/sessions", () => {
  it("lists my sessions with this device first", async () => {
    const fake = useDatabase();
    const body = await (await GET()).json();

    expect(body.data.map((item: { id: string; current: boolean }) => [item.id, item.current])).toEqual([
      [CURRENT, true],
      [OTHER, false],
    ]);
    expect(fake.calls[0].payload).toEqual({ p_user_id: ME });
  });

  it("signs out another device, but not this one", async () => {
    const fake = useDatabase();

    expect((await del({ sessionId: OTHER })).status).toBe(200);
    expect(fake.calls.find((call) => call.table === "rpc:revoke_user_session")!.payload).toEqual({
      p_user_id: ME,
      p_session_id: OTHER,
    });

    expect((await del({ sessionId: CURRENT })).status).toBe(400);
    expect((await del({ sessionId: "nope" })).status).toBe(400);
  });

  it("signs out all other devices", async () => {
    const fake = useDatabase();
    const body = await (await del({ others: true })).json();

    expect(body.data.removed).toBe(1);
    const revoked = fake.calls.filter((call) => call.table === "rpc:revoke_user_session");
    expect(revoked.map((call) => (call.payload as { p_session_id: string }).p_session_id)).toEqual([OTHER]);
  });

  it("404s an unknown session", async () => {
    useDatabase(false);
    expect((await del({ sessionId: OTHER })).status).toBe(404);
  });
});
