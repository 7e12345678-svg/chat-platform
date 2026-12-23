import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
  Object.defineProperty(navigator, "serviceWorker", { value: undefined, configurable: true });
});

async function loadWithKey() {
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "BAAA");
  return import("./push-client");
}

describe("enablePush", () => {
  it("subscribes only once the service worker is active (first time on Android/PC)", async () => {
    const subscription = { toJSON: () => ({ endpoint: "https://push.test/1" }) };
    const subscribe = vi.fn().mockResolvedValue(subscription);
    // Just registered: installing, no active worker yet.
    const installing = { pushManager: { getSubscription: vi.fn(), subscribe: vi.fn().mockRejectedValue(new Error("no active Service Worker")) } };
    const active = { pushManager: { getSubscription: vi.fn().mockResolvedValue(null), subscribe } };

    vi.stubGlobal("Notification", { permission: "default", requestPermission: vi.fn().mockResolvedValue("granted") });
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
    Object.defineProperty(navigator, "serviceWorker", {
      value: { register: vi.fn().mockResolvedValue(installing), ready: Promise.resolve(active) },
      configurable: true,
    });

    const { enablePush } = await loadWithKey();

    expect(await enablePush()).toBeNull();
    expect(subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
    expect(installing.pushManager.subscribe).not.toHaveBeenCalled();
  });

  it("explains when notifications are blocked", async () => {
    vi.stubGlobal("Notification", { permission: "default", requestPermission: vi.fn().mockResolvedValue("denied") });
    vi.stubGlobal("PushManager", class {});
    Object.defineProperty(navigator, "serviceWorker", { value: {}, configurable: true });

    const { enablePush } = await loadWithKey();

    expect(await enablePush()).toMatch(/blocked/);
  });
});

describe("a subscription made with another key", () => {
  /** "BAAA" is the bytes 4, 0, 0. */
  const withKey = (...bytes: number[]) => ({
    endpoint: "https://push.test/old",
    options: { applicationServerKey: new Uint8Array(bytes).buffer },
    unsubscribe: vi.fn().mockResolvedValue(true),
    toJSON: () => ({ endpoint: "https://push.test/old" }),
  });

  const browserHas = (subscription: ReturnType<typeof withKey>) => {
    const fresh = { toJSON: () => ({ endpoint: "https://push.test/new" }) };
    const pushManager = { getSubscription: vi.fn().mockResolvedValue(subscription), subscribe: vi.fn().mockResolvedValue(fresh) };
    const registration = { pushManager };
    const fetch = vi.fn().mockResolvedValue({ ok: true });

    vi.stubGlobal("Notification", { permission: "granted", requestPermission: vi.fn().mockResolvedValue("granted") });
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("fetch", fetch);
    Object.defineProperty(navigator, "serviceWorker", {
      value: { register: vi.fn().mockResolvedValue(registration), getRegistration: vi.fn().mockResolvedValue(registration), ready: Promise.resolve(registration) },
      configurable: true,
    });
    return { pushManager, fetch };
  };

  it("counts as off: nothing would ever arrive", async () => {
    browserHas(withKey(9, 9, 9));
    expect(await (await loadWithKey()).getPushState()).toBe("off");

    browserHas(withKey(4, 0, 0));
    expect(await (await loadWithKey()).getPushState()).toBe("on");
  });

  it("is replaced when push is turned on", async () => {
    const old = withKey(9, 9, 9);
    const { pushManager, fetch } = browserHas(old);

    expect(await (await loadWithKey()).enablePush()).toBeNull();
    expect(old.unsubscribe).toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalled();
    expect(fetch.mock.calls.at(-1)![1].body).toContain("push.test/new");
  });
});

describe("sendTestPush", () => {
  it("asks for this device, and passes on what went wrong", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false, message: "Nope" }), { status: 502 }));
    const registration = { pushManager: { getSubscription: async () => ({ endpoint: "https://push.test/1" }) } };
    vi.stubGlobal("fetch", fetch);
    Object.defineProperty(navigator, "serviceWorker", { value: { getRegistration: async () => registration }, configurable: true });
    const { sendTestPush } = await loadWithKey();

    expect(await sendTestPush()).toBe("Nope");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ endpoint: "https://push.test/1" });

    fetch.mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    expect(await sendTestPush()).toBeNull();
  });
});
