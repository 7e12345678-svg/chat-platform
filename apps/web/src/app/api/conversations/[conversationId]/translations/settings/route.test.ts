// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

import { DELETE, GET, PUT } from "./route";

const { requireUser, companionReady, createSupabaseAdminClient } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  companionReady: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser }));
vi.mock("@/lib/companion/config", () => ({ companionReady }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient }));

const MISSING = { message: "Could not find the table 'public.chat_translation_settings'", code: "PGRST205" };

/** The member row, and what chat_translation_settings answers. */
function database({
  member = { conversation_id: "c1", role: "member" } as Record<string, unknown> | null,
  saved = null as Record<string, unknown> | null,
  error = null as FakeResult["error"],
} = {}) {
  const settings: FakeQuery[] = [];
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "conversation_members") return { data: member, error: null };
    settings.push(query);
    if (error) return { data: null, error };
    if (query.operation === "upsert") return { data: query.payload, error: null };
    return { data: query.operation === "select" ? saved : null, error: null };
  });

  createSupabaseAdminClient.mockReturnValue(fake.client);
  return settings;
}

const context = { params: Promise.resolve({ conversationId: "c1" }) };
const request = (method: string, body?: unknown) =>
  new Request("http://localhost/api", {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  requireUser.mockResolvedValue({ id: "u1" });
  companionReady.mockReturnValue(true);
});

describe("GET /translations/settings", () => {
  it("gives my auto-translate for this chat", async () => {
    const calls = database({ saved: { from_language: "km", to_language: "fr" } });

    const response = await GET(request("GET"), context);

    await expect(response.json()).resolves.toEqual({ success: true, data: { from: "km", to: "fr" } });
    expect(calls[0].filters).toEqual(expect.arrayContaining([["eq", "user_id", "u1"], ["eq", "conversation_id", "c1"]]));
  });

  it("is null when it's off, and before the migration is run", async () => {
    database();
    await expect((await GET(request("GET"), context)).json()).resolves.toEqual({ success: true, data: null });

    database({ error: MISSING });
    await expect((await GET(request("GET"), context)).json()).resolves.toEqual({ success: true, data: null });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("is only for signed-in members of the chat", async () => {
    database({ member: null });
    expect((await GET(request("GET"), context)).status).toBe(403);

    requireUser.mockResolvedValue(null);
    expect((await GET(request("GET"), context)).status).toBe(401);
  });
});

describe("PUT /translations/settings", () => {
  it("turns it on with the languages I picked, for me only", async () => {
    const calls = database();

    const response = await PUT(request("PUT", { from: "km", to: "fr" }), context);

    await expect(response.json()).resolves.toEqual({ success: true, data: { from: "km", to: "fr" } });
    expect(calls[0].operation).toBe("upsert");
    expect(calls[0].options).toEqual({ onConflict: "user_id,conversation_id" });
    expect(calls[0].payload).toEqual(
      expect.objectContaining({ user_id: "u1", conversation_id: "c1", from_language: "km", to_language: "fr" }),
    );
  });

  it("takes any language as where they come from, and drops a 'from' that is the 'to'", async () => {
    database();
    await expect((await PUT(request("PUT", { to: "km" }), context)).json()).resolves.toEqual({ success: true, data: { from: null, to: "km" } });

    const calls = database();
    await expect((await PUT(request("PUT", { from: "fr", to: "fr" }), context)).json()).resolves.toEqual({
      success: true,
      data: { from: null, to: "fr" },
    });
    expect(calls[0].payload).toEqual(expect.objectContaining({ from_language: null }));
  });

  it("needs languages it offers", async () => {
    database();

    for (const body of [{}, { to: "de" }, { from: "xx", to: "km" }, null]) {
      expect((await PUT(request("PUT", body), context)).status).toBe(400);
    }
  });

  it("says when it can't be turned on yet: no Claude key, or before the migration", async () => {
    companionReady.mockReturnValue(false);
    database();
    expect((await PUT(request("PUT", { to: "km" }), context)).status).toBe(503);

    companionReady.mockReturnValue(true);
    database({ error: MISSING });
    const response = await PUT(request("PUT", { to: "km" }), context);
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ success: false, message: "Auto-translate isn't ready yet. Please try again later." });
  });

  it("is only for signed-in members of the chat", async () => {
    database({ member: null });
    expect((await PUT(request("PUT", { to: "km" }), context)).status).toBe(403);

    requireUser.mockResolvedValue(null);
    expect((await PUT(request("PUT", { to: "km" }), context)).status).toBe(401);
  });
});

describe("DELETE /translations/settings", () => {
  it("turns it off for me", async () => {
    const calls = database();

    const response = await DELETE(request("DELETE"), context);

    await expect(response.json()).resolves.toEqual({ success: true, data: null });
    expect(calls[0].operation).toBe("delete");
    expect(calls[0].filters).toEqual(expect.arrayContaining([["eq", "user_id", "u1"], ["eq", "conversation_id", "c1"]]));
  });

  it("has nothing to turn off before the migration", async () => {
    database({ error: MISSING });

    await expect((await DELETE(request("DELETE"), context)).json()).resolves.toEqual({ success: true, data: null });
  });

  it("reports a database failure", async () => {
    database({ error: { message: "connection reset", code: "08006" } });

    expect((await DELETE(request("DELETE"), context)).status).toBe(500);
    expect((await GET(request("GET"), context)).status).toBe(500);
    expect((await PUT(request("PUT", { to: "km" }), context)).status).toBe(500);
  });
});
