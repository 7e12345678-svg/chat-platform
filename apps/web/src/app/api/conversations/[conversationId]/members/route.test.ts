import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFakeSupabase,
  filterValue,
  type FakeQuery,
  type FakeResult,
} from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
}));

import { GET, POST } from "./route";
import { DELETE } from "./[userId]/route";

/* ============================================================
 * FIXTURES: a tiny in-memory database
 * ============================================================ */

const OWNER = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";
const SOKHA = "33333333-3333-4333-8333-333333333333";
const STRANGER = "44444444-4444-4444-8444-444444444444";

const names: Record<string, string> = {
  [OWNER]: "Owner",
  [DARA]: "Dara",
  [SOKHA]: "Sokha",
  [STRANGER]: "Stranger",
};

interface Member {
  user_id: string;
  role: "owner" | "member";
  joined_at: string;
}

let kind: "group" | "direct";
let members: Member[];
let conversationDeleted: boolean;

function setupDatabase() {
  const fake = createFakeSupabase((query: FakeQuery): FakeResult => {
    if (query.table === "conversations" && query.operation === "select") {
      return { data: conversationDeleted ? null : { kind }, error: null };
    }

    if (query.table === "conversations" && query.operation === "delete") {
      conversationDeleted = true;
      return { data: null, error: null };
    }

    if (query.table === "profiles") {
      const ids = filterValue(query, "in", "id") as string[];
      return {
        data: ids
          .filter((id) => names[id])
          .map((id) => ({
            id,
            username: names[id].toLowerCase(),
            display_name: names[id],
            avatar_url: null,
          })),
        error: null,
      };
    }

    if (query.table === "conversation_members") {
      const userId = filterValue(query, "eq", "user_id") as string | undefined;

      if (query.operation === "delete") {
        const removed = members.filter((m) => m.user_id === userId);
        members = members.filter((m) => m.user_id !== userId);
        return { data: removed.map((m) => ({ user_id: m.user_id })), error: null };
      }

      if (query.operation === "update") {
        members = members.map((m) =>
          m.user_id === userId ? { ...m, ...(query.payload as Partial<Member>) } : m,
        );
        return { data: null, error: null };
      }

      if (query.operation === "upsert") {
        for (const row of query.payload as Member[]) {
          members.push({ ...row, joined_at: "2026-12-20T00:00:00Z" });
        }
        return { data: null, error: null };
      }

      if (query.single) {
        // Membership check.
        const member = members.find((m) => m.user_id === userId);
        return { data: member ? { conversation_id: "g1", role: member.role } : null, error: null };
      }

      return { data: members, error: null };
    }

    return { data: null, error: { message: "unexpected" } };
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const context = { params: Promise.resolve({ conversationId: "g1" }) };

const memberContext = (userId: string) => ({
  params: Promise.resolve({ conversationId: "g1", userId }),
});

function postRequest(body: unknown) {
  return new Request("http://localhost:3000/api/conversations/g1/members", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const deleteRequest = () =>
  new Request("http://localhost:3000/api/conversations/g1/members/x", {
    method: "DELETE",
  });

function signInAs(userId: string) {
  mockRequireUser.mockResolvedValue({ id: userId, email: "x@example.com" });
}

beforeEach(() => {
  vi.clearAllMocks();
  kind = "group";
  conversationDeleted = false;
  members = [
    { user_id: OWNER, role: "owner", joined_at: "2026-12-01T00:00:00Z" },
    { user_id: DARA, role: "member", joined_at: "2026-12-02T00:00:00Z" },
    { user_id: SOKHA, role: "member", joined_at: "2026-12-03T00:00:00Z" },
  ];
  signInAs(OWNER);
});

/* ============================================================
 * GET
 * ============================================================ */

describe("GET members", () => {
  it("lists members with profiles, owner first", async () => {
    setupDatabase();

    const response = await GET(new Request("http://x"), context);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.data.map((m: { user: { displayName: string }; role: string }) => [m.user.displayName, m.role])).toEqual([
      ["Owner", "owner"],
      ["Dara", "member"],
      ["Sokha", "member"],
    ]);
  });

  it("returns 403 for a non-member", async () => {
    setupDatabase();
    signInAs(STRANGER);

    const response = await GET(new Request("http://x"), context);

    expect(response.status).toBe(403);
  });
});

/* ============================================================
 * POST
 * ============================================================ */

describe("POST members", () => {
  it("lets any member add people", async () => {
    setupDatabase();
    signInAs(DARA);
    members = members.filter((m) => m.user_id !== SOKHA);

    const response = await POST(postRequest({ userIds: [SOKHA, DARA] }), context);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.data).toHaveLength(3);
    expect(members.find((m) => m.user_id === SOKHA)?.role).toBe("member");
  });

  it("rejects adding people to a direct conversation", async () => {
    setupDatabase();
    kind = "direct";

    const response = await POST(postRequest({ userIds: [STRANGER] }), context);

    expect(response.status).toBe(400);
  });

  it("returns 404 for an unknown user", async () => {
    setupDatabase();

    const response = await POST(
      postRequest({ userIds: ["55555555-5555-4555-8555-555555555555"] }),
      context,
    );

    expect(response.status).toBe(404);
  });

  it("rejects an invalid body", async () => {
    setupDatabase();

    const response = await POST(postRequest({ userIds: ["not-a-uuid"] }), context);

    expect(response.status).toBe(400);
  });
});

/* ============================================================
 * DELETE
 * ============================================================ */

describe("DELETE member", () => {
  it("does not let a regular member remove someone else", async () => {
    setupDatabase();
    signInAs(DARA);

    const response = await DELETE(deleteRequest(), memberContext(SOKHA));

    expect(response.status).toBe(403);
    expect(members).toHaveLength(3);
  });

  it("lets the owner remove a member", async () => {
    setupDatabase();

    const response = await DELETE(deleteRequest(), memberContext(SOKHA));
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.data).toMatchObject({ left: false, deleted: false });
    expect(members.map((m) => m.user_id)).toEqual([OWNER, DARA]);
  });

  it("lets a member leave", async () => {
    setupDatabase();
    signInAs(SOKHA);

    const response = await DELETE(deleteRequest(), memberContext(SOKHA));
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.data).toMatchObject({ left: true, deleted: false });
  });

  it("hands ownership to the oldest member when the owner leaves", async () => {
    setupDatabase();

    const response = await DELETE(deleteRequest(), memberContext(OWNER));
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(members.find((m) => m.user_id === DARA)?.role).toBe("owner");
    expect(result.data.members[0]).toMatchObject({ role: "owner", user: { id: DARA } });
  });

  it("deletes the group when the last member leaves", async () => {
    setupDatabase();
    members = [{ user_id: OWNER, role: "owner", joined_at: "2026-12-01T00:00:00Z" }];

    const response = await DELETE(deleteRequest(), memberContext(OWNER));
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.data).toMatchObject({ deleted: true });
    expect(conversationDeleted).toBe(true);
  });
});
