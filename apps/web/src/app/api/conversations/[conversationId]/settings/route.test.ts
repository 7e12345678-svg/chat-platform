import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { PATCH } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const FOLDER = "33333333-3333-4333-8333-333333333333";

interface State {
  member?: boolean;
  current?: Record<string, unknown> | null;
  pinnedCount?: number;
  folderExists?: boolean;
}

function useDatabase(state: State = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "conversation_members") {
      return { data: state.member === false ? null : { conversation_id: "c1", role: "member" }, error: null };
    }

    if (query.table === "chat_folders") {
      return { data: state.folderExists === false ? null : { id: FOLDER }, error: null };
    }

    if (query.table === "conversation_settings" && query.operation === "upsert") {
      const row = query.payload as Record<string, unknown>;
      return { data: { ...row }, error: null };
    }

    if (query.table === "conversation_settings" && query.single) {
      return { data: state.current ?? null, error: null };
    }

    if (query.table === "conversation_settings") {
      return { data: null, error: null, count: state.pinnedCount ?? 0 };
    }

    return { data: null, error: null };
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const patch = (body: unknown) =>
  PATCH(
    new Request("http://localhost:3000/api/conversations/c1/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ conversationId: "c1" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("PATCH /api/conversations/[conversationId]/settings", () => {
  it("requires sign-in and valid input", async () => {
    useDatabase();
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await patch({ archived: true })).status).toBe(401);
    expect((await patch({})).status).toBe(400);
    expect((await patch({ muteMinutes: "soon" })).status).toBe(400);
  });

  it("only works for members", async () => {
    useDatabase({ member: false });
    expect((await patch({ archived: true })).status).toBe(403);
  });

  it("mutes for a while and keeps the other settings", async () => {
    const fake = useDatabase({ current: { archived_at: "2026-12-01T00:00:00Z", pinned_at: null, folder_id: null, muted_until: null } });

    const response = await patch({ muteMinutes: 60 });
    const body = await response.json();

    expect(response.status).toBe(200);
    const saved = fake.calls.find((call) => call.operation === "upsert")!.payload as Record<string, unknown>;
    expect(saved.user_id).toBe(ME);
    expect(saved.archived_at).toBe("2026-12-01T00:00:00Z");
    expect(Date.parse(saved.muted_until as string)).toBeGreaterThan(Date.now() + 59 * 60_000);
    expect(body.data.archivedAt).toBe("2026-12-01T00:00:00Z");
  });

  it("limits pinned chats", async () => {
    useDatabase({ pinnedCount: 5 });
    expect((await patch({ pinned: true })).status).toBe(409);
  });

  it("only moves chats into my own folders", async () => {
    useDatabase({ folderExists: false });
    expect((await patch({ folderId: FOLDER })).status).toBe(404);

    const fake = useDatabase();
    expect((await patch({ folderId: FOLDER })).status).toBe(200);
    const folderQuery = fake.calls.find((call) => call.table === "chat_folders")!;
    expect(folderQuery.filters).toContainEqual(["eq", "user_id", ME]);
  });
});
