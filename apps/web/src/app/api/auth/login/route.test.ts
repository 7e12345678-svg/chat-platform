import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
/**
 * ============================================================
 * MOCK NEXT.JS COOKIES
 * ============================================================
 *
 * Vitest calls the Route Handler directly, so there is no
 * real Next.js request scope.
 *
 * This mock provides the cookie store required by
 * createSupabaseServerClient().
 * ============================================================
 */
const cookieStore = {
  getAll: vi.fn(() => []),
  set: vi.fn(),
};

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
}));

import { POST } from "./route";

/*
 * These tests sign in for real, so they need a real account in the
 * Supabase project. It is deleted afterwards: accounts that stay
 * behind show up in people search and friend suggestions.
 */
const adminClient = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
);
const email = `login-${Date.now()}@example.com`;
const password = "TestPassword123!";
let accountId: string | undefined;

beforeAll(async () => {
  const { data, error } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });

  if (error) throw new Error(error.message);
  accountId = data.user.id;
});

afterAll(async () => {
  if (!accountId) return;

  const { error } = await adminClient.auth.admin.deleteUser(accountId);
  if (error) throw new Error(`The test account is still there: ${error.message}`);
});

const login = () =>
  POST(
    new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),
  );

describe("POST /api/auth/login", () => {
  it("logs in an existing user with email and password", async () => {
    const response = await login();
    expect(response.status).toBe(200);

    const result = await response.json();
    expect(result.success).toBe(true);
    expect(result.data.user.email).toBe(email);
  });

  it("returns a session when login succeeds, and keeps it in cookies", async () => {
    cookieStore.set.mockClear();

    const response = await login();
    expect(response.status).toBe(200);

    const { session } = (await response.json()).data;
    expect(session.access_token).toBeDefined();
    expect(session.refresh_token).toBeDefined();

    const cookieNames = cookieStore.set.mock.calls.map(([name]) => name);
    expect(cookieNames.some((name) => name.startsWith("sb-"))).toBe(true);
  });
});
