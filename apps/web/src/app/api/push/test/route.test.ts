// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.hoisted(() => vi.fn());
const sendTestPush = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser }));
vi.mock("@/lib/rate-limit", () => ({ rateLimitResponse: () => null }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: () => ({}) }));
vi.mock("@/lib/push", () => ({ sendTestPush }));

import { POST } from "./route";

const ask = async (body: unknown) => {
  const answer = POST(new Request("https://chat.test/api/push/test", { method: "POST", body: JSON.stringify(body) }));
  await vi.runAllTimersAsync();
  return answer;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ id: "me" });
});
afterEach(() => void vi.useRealTimers());

describe("POST /api/push/test", () => {
  it("sends to this device only, after time to lock the phone", async () => {
    sendTestPush.mockResolvedValue("sent");
    const answer = POST(new Request("https://chat.test", { method: "POST", body: JSON.stringify({ endpoint: "https://push.test/1" }) }));

    await vi.advanceTimersByTimeAsync(3000);
    expect(sendTestPush).not.toHaveBeenCalled();

    await vi.runAllTimersAsync();
    expect((await answer).status).toBe(200);
    expect(sendTestPush).toHaveBeenCalledWith(expect.anything(), "me", "https://push.test/1");
  });

  it.each([
    ["missing", 404],
    ["failed", 502],
    ["not-configured", 503],
  ])("tells when it is %s", async (outcome, status) => {
    sendTestPush.mockResolvedValue(outcome);
    const response = await ask({ endpoint: "https://push.test/1" });

    expect(response.status).toBe(status);
    expect((await response.json()).success).toBe(false);
  });

  it("needs an endpoint and a signed-in user", async () => {
    expect((await ask({})).status).toBe(400);
    requireUser.mockResolvedValue(null);
    expect((await ask({ endpoint: "https://push.test/1" })).status).toBe(401);
    expect(sendTestPush).not.toHaveBeenCalled();
  });
});
