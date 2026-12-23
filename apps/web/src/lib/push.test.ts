// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockSend = vi.hoisted(() => vi.fn());

// Same shape as the real package: web-push 4 has named exports and no default export.
vi.mock("web-push", () => ({ setVapidDetails: vi.fn(), sendNotification: mockSend }));

const ENV = {
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: "test-public",
  VAPID_PRIVATE_KEY: "test-private",
};

async function loadPush() {
  vi.resetModules();
  Object.assign(process.env, ENV);
  return import("./push");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("isAllowedPushEndpoint", () => {
  it("accepts browser push services only", async () => {
    const { isAllowedPushEndpoint } = await loadPush();

    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QG")).toBe(true);
    expect(isAllowedPushEndpoint("https://wns2-par02p.notify.windows.com/w/?token=x")).toBe(true);

    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://evil.example/fcm.googleapis.com")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com.evil.example/")).toBe(false);
    expect(isAllowedPushEndpoint("https://127.0.0.1/")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com:8443/x")).toBe(false);
  });
});

describe("sendPushToUsers", () => {
  it("sends to each subscription and deletes dead ones", async () => {
    const { sendPushToUsers } = await loadPush();

    const fake = createFakeSupabase((query: FakeQuery) =>
      query.operation === "select"
        ? {
            data: [
              { id: "s1", endpoint: "https://fcm.googleapis.com/a", p256dh: "k1", auth: "a1" },
              { id: "s2", endpoint: "https://fcm.googleapis.com/b", p256dh: "k2", auth: "a2" },
            ],
            error: null,
          }
        : { data: null, error: null },
    );

    mockSend.mockResolvedValueOnce({}).mockRejectedValueOnce({ statusCode: 410 });

    await sendPushToUsers(fake.client as never, ["u1"], {
      title: "Hi",
      body: "There",
      url: "/",
      kind: "message",
    });

    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(JSON.parse(mockSend.mock.calls[0][1])).toMatchObject({ title: "Hi", body: "There" });

    const deleted = fake.calls.find((call) => call.operation === "delete");
    expect(deleted?.filters).toContainEqual(["in", "id", ["s2"]]);
  });

  it("does nothing without VAPID keys", async () => {
    vi.resetModules();
    delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    const { sendPushToUsers } = await import("./push");

    const fake = createFakeSupabase(() => ({ data: [], error: null }));
    await sendPushToUsers(fake.client as never, ["u1"], { title: "x", body: "", url: "/", kind: "message" });

    expect(fake.calls).toHaveLength(0);
    expect(mockSend).not.toHaveBeenCalled();
  });
});

describe("notifyNewMessage", () => {
  it("skips blocked members and tells mentioned members", async () => {
    const { notifyNewMessage } = await loadPush();
    const pushedTo: unknown[] = [];

    const fake = createFakeSupabase((query: FakeQuery) => {
      switch (query.table) {
        case "conversation_members":
          return { data: [{ user_id: "friend" }, { user_id: "blocker" }, { user_id: "tagged" }], error: null };
        case "conversations":
          return { data: { kind: "group", name: "Team" }, error: null };
        case "profiles":
          return { data: { display_name: "Ana", username: "ana" }, error: null };
        case "blocks":
          return query.columns === "blocker_id"
            ? { data: [{ blocker_id: "blocker" }], error: null }
            : { data: [], error: null };
        case "push_subscriptions": {
          const ids = query.filters.find(([, column]) => column === "user_id")?.[2] as string[];
          pushedTo.push(ids);
          return { data: ids.map((id) => ({ id: `s-${id}`, endpoint: "https://fcm.googleapis.com/x", p256dh: "k", auth: "a" })), error: null };
        }
        default:
          return { data: null, error: null };
      }
    });

    mockSend.mockResolvedValue({});

    await notifyNewMessage(fake.client as never, {
      conversationId: "c1",
      senderId: "11111111-1111-4111-8111-111111111111",
      preview: "Hello team",
      mentions: ["tagged"],
    });

    expect(pushedTo).toEqual(expect.arrayContaining([["friend"], ["tagged"]]));
    const payloads = mockSend.mock.calls.map((call) => JSON.parse(call[1]));
    expect(payloads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: "Ana · Team", body: "Hello team", url: "/?c=c1" }),
        expect.objectContaining({ title: "Ana mentioned you in Team" }),
      ]),
    );
  });
});

describe("web-push package", () => {
  it("still has the named exports the mock above stands in for", async () => {
    const { sendNotification, setVapidDetails } = await vi.importActual<typeof import("web-push")>("web-push");

    expect(typeof setVapidDetails).toBe("function");
    expect(typeof sendNotification).toBe("function");
  });
});

describe("sendTestPush", () => {
  const row = { id: "s1", endpoint: "https://fcm.googleapis.com/a", p256dh: "k1", auth: "a1" };
  const database = (data: unknown) =>
    createFakeSupabase((query: FakeQuery) => ({ data: query.operation === "select" ? data : null, error: null }));

  it("sends one marked as a test", async () => {
    const { sendTestPush } = await loadPush();
    mockSend.mockResolvedValueOnce({});

    expect(await sendTestPush(database(row).client as never, "u1", row.endpoint)).toBe("sent");
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mockSend.mock.calls[0][1])).toMatchObject({ kind: "test" });
  });

  it("sends nothing to a device that isn't mine, and tells what failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { sendTestPush } = await loadPush();

    expect(await sendTestPush(database(null).client as never, "u1", row.endpoint)).toBe("missing");
    expect(mockSend).not.toHaveBeenCalled();

    mockSend.mockRejectedValueOnce({ statusCode: 410 });
    expect(await sendTestPush(database(row).client as never, "u1", row.endpoint)).toBe("missing");
    mockSend.mockRejectedValueOnce({ statusCode: 403 });
    expect(await sendTestPush(database(row).client as never, "u1", row.endpoint)).toBe("failed");
  });
});
