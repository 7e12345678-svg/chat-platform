// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { DELETE, POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const subscription = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
  keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
};

const request = (method: string, body: unknown) =>
  new Request("http://localhost:3000/api/push/subscribe", {
    method,
    headers: { "Content-Type": "application/json", "User-Agent": "Test" },
    body: JSON.stringify(body),
  });

let fake: ReturnType<typeof createFakeSupabase>;

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
  fake = createFakeSupabase(() => ({ data: null, error: null }));
  mockAdminClient.mockReturnValue(fake.client);
});

describe("POST /api/push/subscribe", () => {
  it("returns 401 when not signed in", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await POST(request("POST", subscription))).status).toBe(401);
  });

  it("rejects endpoints that are not push services", async () => {
    const response = await POST(
      request("POST", { ...subscription, endpoint: "http://169.254.169.254/latest" }),
    );
    expect(response.status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });

  it("rejects malformed keys", async () => {
    const response = await POST(request("POST", { ...subscription, keys: { p256dh: "<bad>", auth: "x" } }));
    expect(response.status).toBe(400);
  });

  it("saves the subscription for me", async () => {
    expect((await POST(request("POST", subscription))).status).toBe(200);
    expect(fake.calls[0]).toMatchObject({
      table: "push_subscriptions",
      operation: "upsert",
      payload: { user_id: ME, endpoint: subscription.endpoint, user_agent: "Test" },
      options: { onConflict: "endpoint" },
    });
  });
});

describe("DELETE /api/push/subscribe", () => {
  it("deletes only my subscription", async () => {
    expect((await DELETE(request("DELETE", { endpoint: subscription.endpoint }))).status).toBe(200);
    expect(fake.calls[0].filters).toEqual([
      ["eq", "user_id", ME],
      ["eq", "endpoint", subscription.endpoint],
    ]);
  });
});
