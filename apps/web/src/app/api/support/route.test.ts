// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const requireUser = vi.hoisted(() => vi.fn());
const adminClient = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: adminClient }));
vi.mock("@/lib/rate-limit", () => ({ rateLimitResponse: () => null }));
vi.mock("@/lib/push", () => ({ schedulePush: (task: () => Promise<void>) => void task(), sendPushToUsers: push }));

import { POST as ANSWER } from "../admin/support/[requestId]/route";
import { GET as LIST } from "../admin/support/route";

import { GET, POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const ID = "88888888-8888-4888-8888-888888888888";
const row = {
  id: ID, user_id: ME, topic: "bug", message: "It broke", status: "open", reply: null, replied_at: null,
  user_agent: "Safari", created_at: "2026-12-23T08:00:00Z",
};

function database({ admin = false, broken = false } = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "profiles" && query.columns === "is_admin") return { data: { is_admin: admin }, error: null };
    if (query.table === "profiles") return { data: [{ id: ME, username: "dara", display_name: "Dara" }], error: null };
    if (broken) return { data: null, error: { message: "no such table", code: "PGRST205" } };
    const saved = { ...row, ...(query.payload as object) };
    return { data: query.single ? saved : [row], error: null };
  });
  adminClient.mockReturnValue(fake.client);
  return { on: (operation: string) => fake.calls.filter((call) => call.table === "support_requests" && call.operation === operation) };
}

const post = (body: unknown) =>
  new Request("https://chat.test/api", { method: "POST", headers: { "user-agent": "Safari" }, body: JSON.stringify(body) });
const answer = (body: unknown, id = ID) => ANSWER(post(body), { params: Promise.resolve({ requestId: id }) });

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ id: ME });
});
afterEach(() => void vi.restoreAllMocks());

describe("/api/support", () => {
  it("saves what I wrote, as me", async () => {
    const db = database();
    const response = await POST(post({ topic: "bug", message: "  It broke  ", user_id: "someone else" }));

    expect(response.status).toBe(201);
    expect(db.on("insert")[0].payload).toEqual({ user_id: ME, topic: "bug", message: "It broke", user_agent: "Safari" });
  });

  it.each([{ topic: "bug", message: "   " }, { topic: "nope", message: "x" }, { topic: "bug", message: "x".repeat(2001) }, null])(
    "refuses %j",
    async (body) => {
      const db = database();
      expect((await POST(post(body))).status).toBe(400);
      expect(db.on("insert")).toEqual([]);
    },
  );

  it("shows me only my own, without what is meant for admins", async () => {
    const db = database();
    const { data } = await (await GET()).json();

    expect(db.on("select")[0].filters).toContainEqual(["eq", "user_id", ME]);
    expect(data).toEqual([
      { id: ID, topic: "bug", message: "It broke", status: "open", reply: null, createdAt: row.created_at, repliedAt: null },
    ]);
  });

  it("is only for people who are signed in", async () => {
    database();
    requireUser.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await POST(post({ topic: "bug", message: "x" }))).status).toBe(401);
  });

  it("answers with an error while the table isn't there", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    database({ broken: true });
    expect((await GET()).status).toBe(500);
    expect((await POST(post({ topic: "bug", message: "x" }))).status).toBe(500);
  });
});

describe("/api/admin/support", () => {
  const list = (query = "") => LIST(new Request(`https://chat.test/api/admin/support${query}`));

  it("is for admins only", async () => {
    const db = database();
    expect((await list()).status).toBe(403);
    expect((await answer({ action: "reply", reply: "Hi" })).status).toBe(403);
    expect(db.on("select")).toEqual([]);
    expect(db.on("update")).toEqual([]);
  });

  it("lists the open ones with who wrote them", async () => {
    const db = database({ admin: true });
    const { data } = await (await list("?status=anything")).json();

    expect(db.on("select")[0].filters).toContainEqual(["eq", "status", "open"]);
    expect(data[0]).toMatchObject({ id: ID, user: { name: "Dara", username: "dara" }, userAgent: "Safari" });
  });

  it("answers, and tells the person", async () => {
    const db = database({ admin: true });
    expect((await answer({ action: "reply", reply: " Fixed " })).status).toBe(200);

    expect(db.on("update")[0].payload).toMatchObject({ status: "answered", reply: "Fixed", replied_by: ME });
    expect(push).toHaveBeenCalledWith(expect.anything(), [ME], expect.objectContaining({ url: "/?support=1" }));
  });

  it("closes one without a word", async () => {
    const db = database({ admin: true });
    expect((await answer({ action: "close" })).status).toBe(200);
    expect(db.on("update")[0].payload).toEqual({ status: "closed" });
    expect(push).not.toHaveBeenCalled();
  });

  it("refuses an empty answer and a made-up id", async () => {
    const db = database({ admin: true });
    expect((await answer({ action: "reply", reply: " " })).status).toBe(400);
    expect((await answer({ action: "close" }, "x")).status).toBe(404);
    expect(db.on("update")).toEqual([]);
  });
});
