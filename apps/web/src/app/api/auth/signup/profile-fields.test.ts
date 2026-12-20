import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeResult } from "@/test/fakeSupabase";

/* ============================================================
 * Signup: username / display name handling
 * ============================================================ */

const signUpMock = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: {
      signUp: signUpMock,
    },
  })),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
}));

import { POST } from "./route";

function signup(body: Record<string, unknown>) {
  return POST(
    new Request("http://localhost:3000/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "new@example.com",
        password: "Password123!",
        ...body,
      }),
    }),
  );
}

function usernameLookupReturns(result: FakeResult) {
  const fake = createFakeSupabase(() => result);
  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

beforeEach(() => {
  vi.clearAllMocks();

  signUpMock.mockResolvedValue({
    data: { user: { id: "new-user" } },
    error: null,
  });
});

describe("POST /api/auth/signup profile fields", () => {
  it("passes username and display name to Supabase as user metadata", async () => {
    usernameLookupReturns({ data: null, error: null });

    const response = await signup({
      username: "New_User",
      displayName: "  New User ",
    });

    expect(response.status).toBe(201);
    expect(signUpMock).toHaveBeenCalledWith({
      email: "new@example.com",
      password: "Password123!",
      options: {
        data: {
          username: "new_user",
          display_name: "New User",
        },
      },
    });
  });

  it("rejects an invalid username before creating the account", async () => {
    const response = await signup({ username: "a!" });

    expect(response.status).toBe(400);
    expect(signUpMock).not.toHaveBeenCalled();
  });

  it("returns 409 when the username is already taken", async () => {
    usernameLookupReturns({ data: { id: "someone" }, error: null });

    const response = await signup({ username: "dara" });

    expect(response.status).toBe(409);
    expect((await response.json()).message).toBe(
      "That username is already taken",
    );
    expect(signUpMock).not.toHaveBeenCalled();
  });
});
