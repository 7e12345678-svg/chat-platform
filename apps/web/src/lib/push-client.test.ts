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
