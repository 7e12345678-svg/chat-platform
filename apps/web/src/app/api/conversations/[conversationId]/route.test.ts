import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFakeSupabase,
  type FakeQuery,
  type FakeResult,
} from "@/test/fakeSupabase";

/* ============================================================
 * MOCKS
 * ============================================================ */

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
}));

import { DELETE, PATCH } from "./route";

/* ============================================================
 * HELPERS
 * ============================================================ */

const context = {
  params: Promise.resolve({ conversationId: "team" }),
};

function patchRequest(body: unknown) {
  return new Request("http://localhost:3000/api/conversations/team", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const deleteRequest = () =>
  new Request("http://localhost:3000/api/conversations/team", {
    method: "DELETE",
  });

/**
 * Database where the user is (or is not) a member of "team",
 * and "team" has the given kind.
 */
function useDatabase({
  isMember,
  kind = "group",
  role = "member",
}: {
  isMember: boolean;
  kind?: "group" | "direct";
  role?: "owner" | "member";
}) {
  const fake = createFakeSupabase((query: FakeQuery): FakeResult => {
    if (query.table === "conversation_members") {
      return {
        data: isMember ? { conversation_id: "team", role } : null,
        error: null,
      };
    }

    if (query.table === "conversations" && query.operation === "select") {
      return { data: { kind }, error: null };
    }

    if (query.table === "conversations") {
      return {
        data: { id: "team", name: "Renamed", fallback: "R", kind },
        error: null,
      };
    }

    return { data: null, error: { message: "unexpected" } };
  });

  mockAdminClient.mockReturnValue(fake.client);

  return fake;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: "user-1" });
});

/* ============================================================
 * PATCH
 * ============================================================ */

describe("PATCH /api/conversations/[conversationId]", () => {
  it("returns 401 when not authenticated", async () => {
    mockRequireUser.mockResolvedValueOnce(null);

    const response = await PATCH(patchRequest({ name: "x" }), context);

    expect(response.status).toBe(401);
  });

  it("rejects an empty name", async () => {
    useDatabase({ isMember: true });

    const response = await PATCH(patchRequest({ name: "   " }), context);

    expect(response.status).toBe(400);
  });

  it("returns 403 for a non-member and does not update", async () => {
    const fake = useDatabase({ isMember: false });

    const response = await PATCH(patchRequest({ name: "Hacked" }), context);

    expect(response.status).toBe(403);
    expect(fake.calls.some((call) => call.operation === "update")).toBe(false);
  });

  it("refuses to rename a direct conversation", async () => {
    const fake = useDatabase({ isMember: true, kind: "direct" });

    const response = await PATCH(patchRequest({ name: "New" }), context);

    expect(response.status).toBe(400);
    expect(fake.calls.some((call) => call.operation === "update")).toBe(false);
  });

  it("renames a group conversation for a member", async () => {
    const fake = useDatabase({ isMember: true });

    const response = await PATCH(patchRequest({ name: "Renamed" }), context);

    expect(response.status).toBe(200);

    const update = fake.calls.find((call) => call.operation === "update")!;
    expect(update.payload).toEqual({ name: "Renamed", fallback: "R" });
  });
});

/* ============================================================
 * DELETE
 * ============================================================ */

describe("DELETE /api/conversations/[conversationId]", () => {
  it("returns 401 when not authenticated", async () => {
    mockRequireUser.mockResolvedValueOnce(null);

    const response = await DELETE(deleteRequest(), context);

    expect(response.status).toBe(401);
  });

  it("returns 403 for a non-member and does not delete", async () => {
    const fake = useDatabase({ isMember: false });

    const response = await DELETE(deleteRequest(), context);

    expect(response.status).toBe(403);
    expect(fake.calls.some((call) => call.operation === "delete")).toBe(false);
  });

  it("does not let a non-owner delete a group", async () => {
    const fake = useDatabase({ isMember: true, kind: "group" });

    const response = await DELETE(deleteRequest(), context);

    expect(response.status).toBe(403);
    expect(fake.calls.some((call) => call.operation === "delete")).toBe(false);
  });

  it("lets the owner delete a group", async () => {
    const fake = useDatabase({ isMember: true, kind: "group", role: "owner" });

    const response = await DELETE(deleteRequest(), context);

    expect(response.status).toBe(200);
    expect(fake.calls.some((call) => call.operation === "delete")).toBe(true);
  });

  it("deletes a direct conversation for a member", async () => {
    const fake = useDatabase({ isMember: true, kind: "direct" });

    const response = await DELETE(deleteRequest(), context);

    expect(response.status).toBe(200);
    expect(fake.calls.some((call) => call.operation === "delete")).toBe(true);
  });
});
