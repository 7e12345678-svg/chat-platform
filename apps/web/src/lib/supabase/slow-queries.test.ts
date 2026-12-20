import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));

import { createSupabaseAdminClient, createSupabaseServerClient } from "./server";
import { timedFetch } from "./slow-queries";

const BASE = "https://project.supabase.test";
const ID = "6f9c2f0e-5b1d-4d55-9a51-0e5f3c9d7a11";

const warn = vi.spyOn(console, "warn");
let takes: number;
let fails: boolean;

beforeEach(() => {
  vi.useFakeTimers();
  warn.mockReset();
  takes = 640;
  fails = false;

  vi.stubGlobal("fetch", async () => {
    vi.advanceTimersByTime(takes);
    if (fails) throw new TypeError("fetch failed");
    return new Response("[]", { headers: { "Content-Type": "application/json" } });
  });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", BASE);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "publishable");
  vi.stubEnv("SUPABASE_SECRET_KEY", "secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("slow database requests", () => {
  it.each([
    ["GET", `/rest/v1/messages?content=ilike.*private*&sender_id=eq.${ID}`, "GET messages"],
    ["POST", "/rest/v1/rpc/search_posts", "POST rpc/search_posts"],
    ["PUT", `/storage/v1/object/chat-media/${ID}/holiday.jpg`, "PUT storage"],
    ["GET", `/auth/v1/admin/users/${ID}`, "GET auth"],
  ])("are logged without filters, ids or file names: %s %s", async (method, address, name) => {
    await timedFetch(`${BASE}${address}`, { method });
    expect(warn.mock.calls).toEqual([[`Slow database request: ${name} took 640 ms`]]);
  });

  it("are told apart from quick ones, which stay out of the log", async () => {
    takes = 120;
    const response = await timedFetch(`${BASE}/rest/v1/messages`);
    expect(await response.json()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("include those that never got an answer", async () => {
    takes = 9000;
    fails = true;
    await expect(timedFetch(new URL(`${BASE}/rest/v1/messages`))).rejects.toThrow("fetch failed");
    expect(warn).toHaveBeenCalledWith("Slow database request: GET messages took 9000 ms");
  });

  it("are noticed by every client the server uses", async () => {
    await createSupabaseAdminClient().from("conversations").select("id");
    expect(warn).toHaveBeenLastCalledWith("Slow database request: GET conversations took 640 ms");

    await (await createSupabaseServerClient()).from("profiles").select("id");
    expect(warn).toHaveBeenLastCalledWith("Slow database request: GET profiles took 640 ms");
  });
});
