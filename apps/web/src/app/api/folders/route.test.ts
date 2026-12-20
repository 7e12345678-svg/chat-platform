import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { DELETE, PATCH } from "./[folderId]/route";
import { GET, POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const FOLDER = "33333333-3333-4333-8333-333333333333";

function useDatabase(respond: (query: FakeQuery) => { data: unknown; error: null; count?: number }) {
  const fake = createFakeSupabase(respond);
  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const json = (method: string, body?: unknown) =>
  new Request("http://localhost:3000/api/folders", {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const folderContext = { params: Promise.resolve({ folderId: FOLDER }) };

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("/api/folders", () => {
  it("lists only my folders", async () => {
    const fake = useDatabase(() => ({ data: [{ id: FOLDER, name: "Work", position: 0 }], error: null }));

    const body = await (await GET()).json();

    expect(body.data).toEqual([{ id: FOLDER, name: "Work", position: 0 }]);
    expect(fake.calls[0].filters).toContainEqual(["eq", "user_id", ME]);
  });

  it("creates a folder with a cleaned-up name", async () => {
    const fake = useDatabase((query) =>
      query.operation === "insert"
        ? { data: { id: FOLDER, name: "Work stuff", position: 2 }, error: null }
        : { data: null, error: null, count: 2 },
    );

    const response = await POST(json("POST", { name: "  Work   stuff " }));

    expect(response.status).toBe(201);
    expect(fake.calls.find((call) => call.operation === "insert")!.payload).toEqual({
      user_id: ME,
      name: "Work stuff",
      position: 2,
    });
  });

  it("rejects empty names and too many folders", async () => {
    useDatabase(() => ({ data: null, error: null, count: 10 }));
    expect((await POST(json("POST", { name: "   " }))).status).toBe(400);
    expect((await POST(json("POST", { name: "Eleventh" }))).status).toBe(409);
  });

  it("renames and deletes only my own folder", async () => {
    const fake = useDatabase((query) =>
      query.operation === "update"
        ? { data: { id: FOLDER, name: "Family", position: 0 }, error: null }
        : { data: [], error: null },
    );

    expect((await PATCH(json("PATCH", { name: "Family" }), folderContext)).status).toBe(200);
    expect((await DELETE(json("DELETE"), folderContext)).status).toBe(404);

    for (const call of fake.calls) {
      expect(call.filters).toContainEqual(["eq", "user_id", ME]);
    }
  });
});
