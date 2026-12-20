// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const exchange = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { exchangeCodeForSession: exchange } }),
}));

import { GET } from "./route";

const go = async (query: string) =>
  (await GET(new NextRequest(`http://localhost:3000/auth/callback${query}`))).headers.get("location");

beforeEach(() => {
  exchange.mockReset().mockResolvedValue({ error: null });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("GET /auth/callback", () => {
  it("trades the code for a session and opens the app", async () => {
    expect(await go("?code=abc")).toBe("http://localhost:3000/");
    expect(exchange).toHaveBeenCalledWith("abc");
  });

  it("ignores ?next=, so a link can't send people to another site", async () => {
    expect(await go("?code=abc&next=//evil.test")).toBe("http://localhost:3000/");
  });

  it("goes back to login with a fixed code, never the provider's text", async () => {
    expect(await go("?error=access_denied&error_description=Call+me")).toBe("http://localhost:3000/auth/login?error=cancelled");
    expect(await go("?error=server_error")).toBe("http://localhost:3000/auth/login?error=failed");
    expect(await go("")).toBe("http://localhost:3000/auth/login?error=cancelled");

    exchange.mockResolvedValue({ error: { message: "bad" } });
    expect(await go("?code=abc")).toBe("http://localhost:3000/auth/login?error=failed");
  });
});
