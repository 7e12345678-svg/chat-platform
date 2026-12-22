// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { COMPANION_ID } from "@/lib/companion/shared";
import { getDirectKey } from "@/lib/profiles/profile";
import { resetRateLimits } from "@/lib/rate-limit";
import { resetFakeSharedRateLimit } from "@/test/fakeSharedRateLimit";
import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockVerifyPassword = vi.hoisted(() => vi.fn());
const mockDeleteData = vi.hoisted(() => vi.fn());
const mockUpdateUser = vi.hoisted(() => vi.fn());
const mockDeleteUser = vi.hoisted(() => vi.fn());
const mockSignOut = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/rate-limit-store", async () => ({
  hitSharedRateLimit: (await import("@/test/fakeSharedRateLimit")).fakeHitSharedRateLimit,
}));

vi.mock("@/lib/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/account")>()),
  verifyPassword: mockVerifyPassword,
  deleteAccountData: mockDeleteData,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => ({
    auth: { admin: { updateUserById: mockUpdateUser, deleteUser: mockDeleteUser } },
  }),
  createSupabaseServerClient: async () => ({ auth: { signOut: mockSignOut } }),
}));

import { POST } from "./password/route";
import { DELETE, GET } from "./route";

const ME = { id: "11111111-1111-4111-8111-111111111111", email: "me@example.test" };

const request = (method: string, body: unknown) =>
  new Request("http://localhost:3000/api/account", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  resetFakeSharedRateLimit();
  mockRequireUser.mockResolvedValue(ME);
  mockVerifyPassword.mockResolvedValue(true);
  mockUpdateUser.mockResolvedValue({ error: null });
  mockDeleteUser.mockResolvedValue({ error: null });
  mockSignOut.mockResolvedValue({ error: null });
  mockDeleteData.mockResolvedValue(undefined);
});

describe("POST /api/account/password", () => {
  it("returns 401 when not signed in", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await POST(request("POST", {}))).status).toBe(401);
  });

  it("rejects a short new password", async () => {
    const response = await POST(request("POST", { currentPassword: "old-pass-1", newPassword: "short" }));
    expect(response.status).toBe(400);
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it("rejects a wrong current password", async () => {
    mockVerifyPassword.mockResolvedValueOnce(false);
    const response = await POST(
      request("POST", { currentPassword: "wrong-pass", newPassword: "new-password-1" }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe("Current password is incorrect");
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it("changes the password", async () => {
    const response = await POST(
      request("POST", { currentPassword: "old-pass-1", newPassword: "new-password-1" }),
    );
    expect(response.status).toBe(200);
    expect(mockVerifyPassword).toHaveBeenCalledWith(ME.email, "old-pass-1");
    expect(mockUpdateUser).toHaveBeenCalledWith(ME.id, { password: "new-password-1" });
  });

  it("rate-limits repeated attempts", async () => {
    mockVerifyPassword.mockResolvedValue(false);
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      statuses.push(
        (await POST(request("POST", { currentPassword: "x-pass-1", newPassword: "new-password-1" })))
          .status,
      );
    }
    expect(statuses.at(-1)).toBe(429);
  });

  it("keeps limiting password guesses when they land on other servers", async () => {
    mockVerifyPassword.mockResolvedValue(false);
    const attempt = () => POST(request("POST", { currentPassword: "x-pass-1", newPassword: "new-password-1" }));

    for (let i = 0; i < 5; i += 1) await attempt();

    resetRateLimits(); // the next guess reaches a fresh server
    expect((await attempt()).status).toBe(429);
    expect(mockVerifyPassword).toHaveBeenCalledTimes(5);
  });
});

describe("DELETE /api/account", () => {
  it("keeps limiting password guesses when they land on other servers", async () => {
    mockVerifyPassword.mockResolvedValue(false);
    const attempt = () => DELETE(request("DELETE", { password: "wrong-pass", confirm: "DELETE" }));

    for (let i = 0; i < 5; i += 1) await attempt();

    resetRateLimits();
    expect((await attempt()).status).toBe(429);
    expect(mockVerifyPassword).toHaveBeenCalledTimes(5);
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });

  it("requires typing DELETE", async () => {
    const response = await DELETE(request("DELETE", { password: "pass-1234", confirm: "delete" }));
    expect(response.status).toBe(400);
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });

  it("rejects a wrong password", async () => {
    mockVerifyPassword.mockResolvedValueOnce(false);
    const response = await DELETE(request("DELETE", { password: "nope-1234", confirm: "DELETE" }));
    expect(response.status).toBe(400);
    expect(mockDeleteData).not.toHaveBeenCalled();
  });

  it("deletes data, the auth user, and signs out", async () => {
    const response = await DELETE(request("DELETE", { password: "pass-1234", confirm: "DELETE" }));
    expect(response.status).toBe(200);
    expect(mockDeleteData).toHaveBeenCalledWith(expect.anything(), ME.id);
    expect(mockDeleteUser).toHaveBeenCalledWith(ME.id);
    expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("does not delete the user when cleaning data fails", async () => {
    mockDeleteData.mockRejectedValueOnce(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await DELETE(request("DELETE", { password: "pass-1234", confirm: "DELETE" }));
    expect(response.status).toBe(500);
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });
});

/* ---------------- deleteAccountData ---------------- */

describe("deleteAccountData", () => {
  const GROUP = "group-1";
  const DIRECT = "direct-1";
  const OTHER = "22222222-2222-4222-8222-222222222222";

  it("leaves chats, hands over group ownership, removes uploads", async () => {
    const { deleteAccountData } = await vi.importActual<typeof import("@/lib/account")>("@/lib/account");
    const removed: { bucket: string; paths: string[] }[] = [];

    const fake = createFakeSupabase((query: FakeQuery) => {
      if (query.table === "conversation_members" && query.operation === "select") {
        const forUser = query.filters.some(([, column]) => column === "user_id");
        if (forUser) {
          return {
            data: [
              { conversation_id: GROUP, role: "owner" },
              { conversation_id: DIRECT, role: null },
            ],
            error: null,
          };
        }
        return { data: [{ user_id: OTHER, role: "member", joined_at: "2026-01-01" }], error: null };
      }
      if (query.table === "conversations" && query.operation === "select") {
        const id = query.filters.find(([, column]) => column === "id")?.[2];
        return { data: { kind: id === GROUP ? "group" : "direct" }, error: null };
      }
      if (query.table === "messages" && query.operation === "select") {
        return { data: [{ image_url: `${ME.id}/c/a.png`, file_path: null }], error: null };
      }
      if (query.table === "profiles") {
        return { data: { avatar_url: null }, error: null };
      }
      return { data: null, error: null };
    });

    const client = Object.assign(fake.client, {
      storage: {
        from: (bucket: string) => ({
          remove: async (paths: string[]) => {
            removed.push({ bucket, paths });
            return { error: null };
          },
        }),
      },
    });

    await deleteAccountData(client as never, ME.id);

    const ownerUpdate = fake.calls.find(
      (call) => call.table === "conversation_members" && call.operation === "update",
    );
    expect(ownerUpdate?.payload).toEqual({ role: "owner" });
    expect(ownerUpdate?.filters).toContainEqual(["eq", "user_id", OTHER]);

    const leaves = fake.calls.filter(
      (call) => call.table === "conversation_members" && call.operation === "delete",
    );
    expect(leaves).toHaveLength(2);

    expect(removed).toEqual([{ bucket: "message-images", paths: [`${ME.id}/c/a.png`] }]);

    const cleared = fake.calls.find((call) => call.table === "messages" && call.operation === "update");
    expect(cleared?.payload).toMatchObject({ content: null, image_url: null });
  });

  it("removes the chat with the AI completely: nobody else needs it", async () => {
    const { deleteAccountData } = await vi.importActual<typeof import("@/lib/account")>("@/lib/account");
    const AI_CHAT = "ai-chat";

    const fake = createFakeSupabase((query: FakeQuery) => {
      if (query.table === "conversation_members" && query.operation === "select") {
        return { data: [AI_CHAT, DIRECT].map((id) => ({ conversation_id: id, role: null })), error: null };
      }
      if (query.table === "conversations" && query.operation === "select") {
        const id = query.filters.find(([, column]) => column === "id")?.[2];
        return { data: { kind: "direct", direct_key: getDirectKey(ME.id, id === AI_CHAT ? COMPANION_ID : OTHER) }, error: null };
      }
      return { data: query.table === "profiles" ? { avatar_url: null } : [], error: null };
    });

    await deleteAccountData(fake.client as never, ME.id);

    const deleted = fake.calls.filter((call) => call.table === "conversations" && call.operation === "delete");
    expect(deleted.map((call) => call.filters)).toEqual([[["eq", "id", AI_CHAT]]]);
  });
});

describe("accounts without a password (Google, Apple, phone)", () => {
  const google = (minutesAgo: number) => ({
    ...ME,
    identities: [{ provider: "google" }],
    last_sign_in_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  });

  it("GET says how I sign in", async () => {
    mockRequireUser.mockResolvedValue(google(1));
    expect((await (await GET()).json()).data).toEqual({ hasPassword: false, methods: ["google"] });

    mockRequireUser.mockResolvedValue({ ...ME, identities: [{ provider: "email" }, { provider: "google" }] });
    expect((await (await GET()).json()).data).toEqual({ hasPassword: true, methods: ["email", "google"] });
  });

  it("deletes right after signing in, without a password", async () => {
    mockRequireUser.mockResolvedValue(google(1));
    expect((await DELETE(request("DELETE", { confirm: "DELETE" }))).status).toBe(200);
    expect(mockDeleteUser).toHaveBeenCalledWith(ME.id);
  });

  it("asks to sign in again after 10 minutes", async () => {
    mockRequireUser.mockResolvedValue(google(11));
    expect((await DELETE(request("DELETE", { confirm: "DELETE" }))).status).toBe(403);
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });

  it("still needs the password when there is one", async () => {
    mockRequireUser.mockResolvedValue({ ...google(1), identities: [{ provider: "email" }, { provider: "google" }] });
    expect((await DELETE(request("DELETE", { confirm: "DELETE" }))).status).toBe(400);
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });
});
