import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { POST } from "./[reportId]/route";
import { GET } from "./route";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const BAD = "22222222-2222-4222-8222-222222222222";
const REPORT = "88888888-8888-4888-8888-888888888888";
const M1 = "44444444-4444-4444-8444-444444444444";
const P1 = "55555555-5555-4555-8555-555555555555";

const reportRow = {
  id: REPORT,
  reporter_id: ADMIN,
  target_user_id: BAD,
  message_id: M1,
  post_id: null as string | null,
  conversation_id: "c1",
  reason: "spam",
  details: null,
  message_snapshot: "buy now",
  status: "open",
  resolution: null,
  resolved_at: null,
  created_at: "2026-12-20T10:00:00Z",
};

function useDatabase(options: { admin?: boolean } = {}) {
  const updateUserById = vi.fn(async () => ({ data: {}, error: null }));
  const remove = vi.fn(async () => ({ data: [], error: null }));

  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "profiles" && query.columns === "is_admin") {
      return { data: { is_admin: options.admin !== false }, error: null };
    }
    if (query.table === "profiles") {
      return {
        data: [
          { id: ADMIN, username: "admin", display_name: "Admin", banned_at: null },
          { id: BAD, username: "spammer", display_name: "Spammer", banned_at: null },
        ],
        error: null,
      };
    }
    if (query.table === "reports" && query.operation === "update") {
      return { data: { ...reportRow, ...(query.payload as object) }, error: null };
    }
    if (query.table === "reports") {
      return { data: query.single ? reportRow : [reportRow], error: null };
    }
    if (query.table === "messages" && query.single) {
      return { data: { id: M1, image_url: "c1/a.jpg", file_path: null, deleted_at: null }, error: null };
    }
    if (query.table === "messages") return { data: [{ id: M1, deleted_at: null }], error: null };
    if (query.table === "posts" && query.operation === "delete") return { data: null, error: null };
    if (query.table === "posts" && query.single) {
      return { data: { id: P1, media: [{ path: `${BAD}/a.jpg`, kind: "image" }] }, error: null };
    }
    if (query.table === "posts") return { data: [{ id: P1 }], error: null };
    return { data: null, error: null };
  });

  const client = Object.assign(fake.client, {
    auth: { admin: { updateUserById } },
    storage: { from: () => ({ remove }) },
  });
  mockAdminClient.mockReturnValue(client);
  return { fake, updateUserById, remove };
}

const act = (body: unknown) =>
  POST(new Request("http://localhost/api/admin/reports/x", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ reportId: REPORT }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ADMIN });
});

describe("admin reports", () => {
  it("is for admins only", async () => {
    useDatabase({ admin: false });
    expect((await GET(new Request("http://localhost/api/admin/reports"))).status).toBe(403);
    expect((await act({ action: "dismiss" })).status).toBe(403);

    mockRequireUser.mockResolvedValueOnce(null);
    expect((await GET(new Request("http://localhost/api/admin/reports"))).status).toBe(401);
  });

  it("lists open reports with names", async () => {
    useDatabase();
    const body = await (await GET(new Request("http://localhost/api/admin/reports?status=open"))).json();

    expect(body.data[0]).toMatchObject({
      id: REPORT,
      reason: "spam",
      messageSnapshot: "buy now",
      messageDeleted: false,
      reporter: { id: ADMIN, name: "Admin" },
      target: { id: BAD, username: "spammer", bannedAt: null },
    });
  });

  it("deletes the reported message and resolves the report", async () => {
    const { fake, remove } = useDatabase();

    const response = await act({ action: "delete_message" });

    expect(response.status).toBe(200);
    const deleteUpdate = fake.calls.find((call) => call.table === "messages" && call.operation === "update")!;
    expect(deleteUpdate.payload).toMatchObject({ content: null, image_url: null });
    expect(remove).toHaveBeenCalledWith(["c1/a.jpg"]);
    const reportUpdate = fake.calls.find((call) => call.table === "reports" && call.operation === "update")!;
    expect(reportUpdate.payload).toMatchObject({ status: "resolved", resolution: "Message deleted", resolved_by: ADMIN });
  });

  it("bans: blocks sign-in, ends sessions, marks the profile", async () => {
    const { fake, updateUserById } = useDatabase();

    expect((await act({ action: "ban" })).status).toBe(200);
    expect(updateUserById).toHaveBeenCalledWith(BAD, { ban_duration: "876000h" });
    expect(fake.calls.some((call) => call.table === "rpc:revoke_all_user_sessions")).toBe(true);
    expect(
      fake.calls.find((call) => call.table === "profiles" && call.operation === "update")!.payload,
    ).toMatchObject({ banned_at: expect.any(String) });

    expect((await act({ action: "unban" })).status).toBe(200);
    expect(updateUserById).toHaveBeenLastCalledWith(BAD, { ban_duration: "none" });
  });

  it("rejects unknown actions", async () => {
    useDatabase();
    expect((await act({ action: "nuke" })).status).toBe(400);
  });

  it("deletes a reported post and its files", async () => {
    reportRow.post_id = P1;
    const { fake, remove } = useDatabase();

    const response = await act({ action: "delete_post" });
    const body = await response.json();
    reportRow.post_id = null;

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({ status: "resolved", resolution: "Post deleted", postId: P1 });
    expect(fake.calls.some((call) => call.table === "posts" && call.operation === "delete")).toBe(true);
    expect(remove).toHaveBeenCalledWith([`${BAD}/a.jpg`]);
  });
});
