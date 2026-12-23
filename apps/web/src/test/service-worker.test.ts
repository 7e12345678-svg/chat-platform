// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

/* ============================================================
 * public/sw.js, run as it is, in a small stand-in for the
 * browser's service worker scope.
 * ============================================================ */

const APP = "https://chat.test";
const STORAGE = "https://db.supabase.co/storage/v1";
const IMMUTABLE = { "cache-control": "public, max-age=31536000, immutable" };

type RequestLike = { url: string; method: string; mode: string; destination: string };
type Key = string | RequestLike;

const addressOf = (key: Key) => new URL(typeof key === "string" ? key : key.url, APP).href;

class FakeCache {
  entries = new Map<string, Response>();
  /** Set to hold every save back, like a slow disk. */
  static disk: Promise<void> = Promise.resolve();

  async match(key: Key) {
    return this.entries.get(addressOf(key))?.clone();
  }

  async put(key: Key, response: Response) {
    await FakeCache.disk;
    const address = addressOf(key);
    this.entries.delete(address);
    this.entries.set(address, response);
  }

  async keys() {
    return [...this.entries.keys()].map((url) => ({ url }));
  }

  async delete(key: Key) {
    return this.entries.delete(addressOf(key));
  }
}

let stores: Map<string, FakeCache>;
let network: ReturnType<typeof vi.fn<(address: string) => Promise<Response>>>;
let worker: ReturnType<typeof startWorker>;

const fakeCaches = {
  async open(name: string) {
    if (!stores.has(name)) stores.set(name, new FakeCache());
    return stores.get(name)!;
  },
  async keys() {
    return [...stores.keys()];
  },
  async delete(name: string) {
    return stores.delete(name);
  },
  async match(key: Key, options?: { cacheName?: string }) {
    for (const [name, cache] of stores) {
      if (options?.cacheName && options.cacheName !== name) continue;
      const found = await cache.match(key);
      if (found) return found;
    }
    return undefined;
  },
};

function startWorker() {
  const listeners = new Map<string, (event: never) => void>();
  const preload = { enable: vi.fn(async () => undefined) };
  const showNotification = vi.fn(async () => undefined);
  const windows: { focused: boolean; visibilityState: string }[] = [];
  const scope = {
    location: new URL("/sw.js", APP),
    addEventListener: (type: string, listener: (event: never) => void) => listeners.set(type, listener),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => undefined), matchAll: async () => windows, openWindow: vi.fn() },
    registration: { navigationPreload: preload, showNotification },
  };
  const source = readFileSync(path.resolve(import.meta.dirname, "../../public/sw.js"), "utf8");

  new Function("self", "caches", "fetch", source)(scope, fakeCaches, (key: Key) => network(addressOf(key)));

  return {
    preload,
    showNotification,
    windows,
    async push(payload: object) {
      const work: Promise<unknown>[] = [];
      listeners.get("push")!({
        data: { json: () => payload },
        waitUntil: (task: Promise<unknown>) => work.push(task),
      } as never);
      await Promise.all(work);
    },
    async activate() {
      const work: Promise<unknown>[] = [];
      listeners.get("activate")!({ waitUntil: (task: Promise<unknown>) => work.push(task) } as never);
      await Promise.all(work);
    },
    /** What the page gets, or null when the worker stays out of it. */
    request(url: string, { mode = "cors", destination = "", early }: Partial<RequestLike> & { early?: Response } = {}) {
      const background: Promise<unknown>[] = [];
      let reply: Promise<Response> | null = null;

      listeners.get("fetch")!({
        request: { url: new URL(url, APP).href, method: "GET", mode, destination },
        preloadResponse: Promise.resolve(early),
        respondWith: (answer: Promise<Response>) => (reply = Promise.resolve(answer)),
        waitUntil: (task: Promise<unknown>) => background.push(task),
      } as never);

      return {
        reply: reply as Promise<Response> | null,
        /** Everything, background work too, is finished. */
        async done() {
          const response = await reply;
          await Promise.all(background);
          return response;
        },
      };
    },
  };
}

const text = async (response: Response | null | undefined) => response?.text();
const offline = () => network.mockRejectedValue(new TypeError("Failed to fetch"));

beforeEach(() => {
  stores = new Map();
  FakeCache.disk = Promise.resolve();
  network = vi.fn(async (address: string) => new Response(`from network: ${address}`));
  worker = startWorker();
});

describe("chats, messages and the feed", () => {
  it("answers right away, saving the copy afterwards", async () => {
    let release = () => {};
    FakeCache.disk = new Promise((resolve) => (release = resolve));
    const { reply, done } = worker.request("/api/conversations");

    const first = await Promise.race([reply, new Promise((resolve) => setTimeout(resolve, 50, "still saving"))]);
    expect(first).toBeInstanceOf(Response);

    release();
    await done();
    offline();
    expect(await text(await worker.request("/api/conversations").reply)).toContain("/api/conversations");
  });

  it("are always asked for again while online", async () => {
    await worker.request("/api/conversations").done();
    network.mockResolvedValue(new Response("newer"));
    expect(await text(await worker.request("/api/conversations").reply)).toBe("newer");
  });

  it("offline without a copy: says so", async () => {
    offline();
    const response = await worker.request("/api/stories").reply;
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({ message: "You're offline" });
  });

  it("an error never replaces a good copy", async () => {
    await worker.request("/api/posts").done();
    network.mockResolvedValue(new Response("broken", { status: 500 }));
    expect((await worker.request("/api/posts").done())?.status).toBe(500);

    offline();
    expect(await text(await worker.request("/api/posts").reply)).toContain("from network");
  });

  it("a full disk doesn't break the answer", async () => {
    FakeCache.disk = Promise.reject(new DOMException("Full", "QuotaExceededError"));
    FakeCache.disk.catch(() => undefined);
    expect(await text(await worker.request("/api/friends").done())).toContain("from network");
  });

  it("copies don't pile up, and single-message refreshes aren't kept", async () => {
    await worker.request("/api/conversations/c1/messages?ids=m1").done();
    expect([...stores.values()].flatMap((cache) => [...cache.entries.keys()])).toEqual([]);

    for (let index = 0; index < 300; index += 1) {
      await worker.request(`/api/conversations/${index}/messages`).done();
    }

    const kept = [...stores.values()].flatMap((cache) => [...cache.entries.keys()]);
    expect(kept.length).toBeLessThanOrEqual(200);
    expect(kept.at(-1)).toContain("/299/");
  });

  it("leaves everything else alone", () => {
    expect(worker.request("/api/auth/session").reply).toBeNull();
    expect(worker.request("https://elsewhere.test/a.js").reply).toBeNull();
  });
});

describe("the app's scripts and styles", () => {
  it("that never change come from the copy, without asking the network", async () => {
    network.mockImplementation(async () => new Response("code", { headers: IMMUTABLE }));
    await worker.request("/_next/static/chunks/a1b2.js").done();

    expect(await text(await worker.request("/_next/static/chunks/a1b2.js").reply)).toBe("code");
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("that may change (development) always come from the network", async () => {
    network.mockImplementation(async () => new Response("old", { headers: { "cache-control": "no-cache" } }));
    await worker.request("/_next/static/chunks/app.js").done();

    network.mockImplementation(async () => new Response("new", { headers: { "cache-control": "no-cache" } }));
    expect(await text(await worker.request("/_next/static/chunks/app.js").reply)).toBe("new");
  });

  it("of old versions don't pile up", async () => {
    network.mockImplementation(async () => new Response("code", { headers: IMMUTABLE }));

    for (let index = 0; index < 400; index += 1) {
      await worker.request(`/_next/static/chunks/${index}.js`).done();
    }

    const kept = [...stores.values()].flatMap((cache) => [...cache.entries.keys()]);
    expect(kept.length).toBeLessThanOrEqual(200);
    expect(kept).toContain(`${APP}/_next/static/chunks/399.js`);
    expect(kept).not.toContain(`${APP}/_next/static/chunks/0.js`);
  });
});

describe("photos", () => {
  const photo = (token: string) =>
    worker.request(`${STORAGE}/object/sign/message-images/u/c/a.png?token=${token}`, { destination: "image" });

  it("are downloaded once, though each URL has a new token", async () => {
    await photo("first").done();
    expect(await text(await photo("second").reply)).toContain("a.png");
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("are kept apart from each other", async () => {
    await photo("t").done();
    const other = worker.request(`${STORAGE}/object/sign/message-images/u/c/b.png?token=t`, { destination: "image" });
    expect(await text(await other.reply)).toContain("b.png");
  });

  it("that fail to load are asked for again", async () => {
    network.mockResolvedValueOnce(new Response("expired", { status: 400 }));
    expect((await photo("old").done())?.status).toBe(400);
    expect((await photo("new").done())?.status).toBe(200);
  });
});

describe("opening the app", () => {
  it("uses the answer the browser asked for while the worker was starting", async () => {
    const early = new Response("early page");
    expect(await text(await worker.request("/", { mode: "navigate", early }).done())).toBe("early page");
    expect(network).not.toHaveBeenCalled();

    offline();
    expect(await text(await worker.request("/", { mode: "navigate" }).reply)).toBe("early page");
  });

  it("other pages are never shown from a copy", async () => {
    const early = new Response("login page");
    expect(await text(await worker.request("/auth/login", { mode: "navigate", early }).done())).toBe("login page");

    offline();
    await expect(worker.request("/auth/login", { mode: "navigate" }).reply).rejects.toThrow("Failed to fetch");
  });

  it("a new version drops the copies of older ones and starts pages early", async () => {
    for (const name of ["page-v1", "api-v2", "media-v2", "someone-elses"]) await fakeCaches.open(name);
    await worker.activate();

    expect([...stores.keys()]).toEqual(["someone-elses"]);
    expect(worker.preload.enable).toHaveBeenCalled();
  });
});

describe("a push notification", () => {
  it.each(["message", "call"])("asks the device to play its sound for a %s", async (kind) => {
    await worker.push({ title: "Dara", body: "Hello", tag: "t", url: "/", kind });

    expect(worker.showNotification).toHaveBeenCalledWith(
      "Dara",
      expect.objectContaining({ silent: false, renotify: true }),
    );
  });

  it("stays away while the app is on screen, except a test I asked for", async () => {
    worker.windows.push({ focused: true, visibilityState: "visible" });

    await worker.push({ title: "Dara", url: "/", kind: "message" });
    expect(worker.showNotification).not.toHaveBeenCalled();

    await worker.push({ title: "Test", url: "/", kind: "test" });
    expect(worker.showNotification).toHaveBeenCalledTimes(1);
  });
});
