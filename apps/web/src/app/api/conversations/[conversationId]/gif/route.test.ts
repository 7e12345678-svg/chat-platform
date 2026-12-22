// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const CHAT = "chat-1";
const GIF = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const storage = {
  copy: vi.fn(async (_from: string, to: string) => ({ data: { path: to }, error: null as { message: string } | null })),
};

function useDatabase(member = true) {
  const fake = createFakeSupabase((query: FakeQuery): FakeResult =>
    query.table === "conversation_members"
      ? { data: member ? { conversation_id: CHAT, role: "member" } : null, error: null }
      : { data: null, error: null },
  );

  mockAdminClient.mockReturnValue({ ...fake.client, storage: { from: () => storage } });
}

const send = (gifId: unknown) =>
  POST(
    new Request(`http://localhost/api/conversations/${CHAT}/gif`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gifId }),
    }),
    { params: Promise.resolve({ conversationId: CHAT }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST /api/conversations/[conversationId]/gif", () => {
  it("needs a signed-in user", async () => {
    mockRequireUser.mockResolvedValue(null);
    useDatabase();

    expect((await send(GIF)).status).toBe(401);
  });

  it("copies my GIF into the chat folder", async () => {
    useDatabase();

    const response = await send(GIF);
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data.path).toMatch(new RegExp(`^${ME}/${CHAT}/[0-9a-f-]{36}-gif\\.gif$`));
    expect(storage.copy).toHaveBeenCalledWith(`${ME}/gifs/${GIF}.gif`, body.data.path);
  });

  it("refuses an id that could leave my folder", async () => {
    useDatabase();

    expect((await send("../../someone/gifs/x")).status).toBe(400);
    expect((await send(null)).status).toBe(400);
    expect(storage.copy).not.toHaveBeenCalled();
  });

  it("refuses a chat I'm not in", async () => {
    useDatabase(false);

    expect((await send(GIF)).status).toBe(403);
    expect(storage.copy).not.toHaveBeenCalled();
  });

  it("says when the GIF is gone", async () => {
    useDatabase();
    storage.copy.mockResolvedValueOnce({ data: null as never, error: { message: "Object not found" } });

    expect((await send(GIF)).status).toBe(404);
  });
});
