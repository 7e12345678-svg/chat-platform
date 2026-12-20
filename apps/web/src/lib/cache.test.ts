// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const REDIS_URL = "https://redis.test";
const REDIS_TOKEN = "secret-token";

/** A fresh copy of the module is what another server instance has. */
async function newServer() {
  vi.resetModules();
  return import("./cache");
}

/** Just enough of Upstash's REST API: MGET, and a pipeline of SET … EX. */
function fakeRedis() {
  const values = new Map<string, { value: string; until: number }>();
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${REDIS_TOKEN}`);
    const body = JSON.parse(String(init?.body));

    if (String(input) === REDIS_URL) {
      const [command, ...keys] = body as string[];
      expect(command).toBe("MGET");
      return Response.json({
        result: keys.map((key) => {
          const entry = values.get(key);
          return entry && entry.until > Date.now() ? entry.value : null;
        }),
      });
    }

    expect(String(input)).toBe(`${REDIS_URL}/pipeline`);

    for (const [command, key, value, option, seconds] of body as [string, string, string, string, number][]) {
      expect([command, option]).toEqual(["SET", "EX"]);
      values.set(key, { value, until: Date.now() + Number(seconds) * 1000 });
    }

    return Response.json(body.map(() => ({ result: "OK" })));
  });

  vi.stubGlobal("fetch", fetchMock);
  return { values, fetchMock };
}

function useRedis() {
  vi.stubEnv("UPSTASH_REDIS_REST_URL", REDIS_URL);
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", REDIS_TOKEN);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T10:00:00Z") });

  for (const name of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"]) {
    vi.stubEnv(name, "");
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

describe("in memory (no Redis keys)", () => {
  it("loads a value once, then again only when its time is up", async () => {
    const { cached } = await newServer();
    const load = vi.fn(async () => ["angkor"]);

    expect(await cached("tags", 60, load)).toEqual(["angkor"]);
    later(59);
    expect(await cached("tags", 60, load)).toEqual(["angkor"]);
    expect(load).toHaveBeenCalledTimes(1);

    later(2);
    await cached("tags", 60, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("loads only the missing ones of many", async () => {
    const { cachedMany } = await newServer();
    const load = vi.fn(async (keys: string[]) => new Map(keys.map((key) => [key, key.toUpperCase()])));

    await cachedMany(["a", "b"], 60, load);
    const values = await cachedMany(["a", "b", "c"], 60, load);

    expect(Object.fromEntries(values)).toEqual({ a: "A", b: "B", c: "C" });
    expect(load).toHaveBeenLastCalledWith(["c"]);
  });

  it("doesn't remember a failure", async () => {
    const { cached, cachedMany } = await newServer();
    const load = vi.fn<() => Promise<number>>().mockRejectedValueOnce(new Error("database is away")).mockResolvedValue(7);

    await expect(cached("count", 60, load)).rejects.toThrow("database is away");
    expect(await cached("count", 60, load)).toBe(7);

    // One of many couldn't be loaded: asked for again next time.
    expect((await cachedMany(["x"], 60, async () => new Map<string, string>())).size).toBe(0);
    expect((await cachedMany(["x"], 60, async () => new Map([["x", "X"]]))).get("x")).toBe("X");
  });

  it("forgets the oldest values instead of growing forever", async () => {
    const { cachedMany, MAX_MEMORY_ENTRIES } = await newServer();
    const keys = Array.from({ length: MAX_MEMORY_ENTRIES + 1 }, (_, index) => `k${index}`);
    const load = vi.fn(async (missing: string[]) => new Map(missing.map((key) => [key, key])));

    await cachedMany(keys, 60, load);
    await cachedMany([keys[0], keys.at(-1)!], 60, load);

    expect(load).toHaveBeenLastCalledWith([keys[0]]);
  });
});

describe("with Redis", () => {
  it("another server gets the value without loading it", async () => {
    useRedis();
    fakeRedis();

    const first = await newServer();
    await first.cachedMany(["a", "b"], 60, async (keys) => new Map(keys.map((key) => [key, { name: key }])));

    const second = await newServer();
    const load = vi.fn(async (keys: string[]) => new Map(keys.map((key) => [key, { name: `new ${key}` }])));
    const values = await second.cachedMany(["a", "b", "c"], 60, load);

    expect(Object.fromEntries(values)).toEqual({ a: { name: "a" }, b: { name: "b" }, c: { name: "new c" } });
    expect(load).toHaveBeenCalledExactlyOnceWith(["c"]);
  });

  it("a copied value ends when the original does", async () => {
    useRedis();
    fakeRedis();

    const first = await newServer();
    await first.cached("url", 60, async () => "first");

    later(50);
    const second = await newServer();
    expect(await second.cached("url", 60, async () => "second")).toBe("first");

    // 61 s old by now, though this server only got it 11 s ago.
    later(11);
    expect(await second.cached("url", 60, async () => "second")).toBe("second");
  });

  it("reads the names Vercel gives the keys too", async () => {
    vi.stubEnv("KV_REST_API_URL", REDIS_URL);
    vi.stubEnv("KV_REST_API_TOKEN", REDIS_TOKEN);
    const redis = fakeRedis();

    const { cached } = await newServer();
    await cached("a", 60, async () => 1);

    expect(redis.fetchMock).toHaveBeenCalled();
  });

  it("asks Redis nothing it already has in memory", async () => {
    useRedis();
    const redis = fakeRedis();
    const { cached } = await newServer();

    await cached("a", 60, async () => 1);
    const before = redis.fetchMock.mock.calls.length;
    await cached("a", 60, async () => 1);

    expect(redis.fetchMock).toHaveBeenCalledTimes(before);
  });

  it("works without Redis while it's down, trying again after a while", async () => {
    useRedis();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchMock = vi.fn(async () => new Response("unauthorized", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const { cached, REDIS_PAUSE_MS } = await newServer();

    expect(await cached("a", 60, async () => 1)).toBe(1);
    expect(await cached("b", 60, async () => 2)).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(REDIS_TOKEN);

    later(REDIS_PAUSE_MS / 1000 + 1);
    expect(await cached("c", 60, async () => 3)).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("doesn't wait for a slow Redis", async () => {
    useRedis();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // Never answers, unless it's told to stop.
    vi.stubGlobal(
      "fetch",
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
    );
    const { cached } = await newServer();

    const started = performance.now();
    expect(await cached("a", 60, async () => 1)).toBe(1);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
