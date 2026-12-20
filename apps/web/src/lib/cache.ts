import { runAfterResponse } from "@/lib/background";

/* ============================================================
 * SERVER CACHE
 *
 * Short-lived copies of things that are slow to get and the same
 * for everyone allowed to see them: signed photo URLs, popular
 * hashtags. Never who may see what (friends, blocks, members)
 * and never messages: those are read fresh on every request.
 *
 * With Redis (Upstash, over HTTPS) all servers share the copies:
 *   UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN, or
 *   KV_REST_API_URL + KV_REST_API_TOKEN (set by Vercel)
 * Without the keys, or while Redis is down, each server keeps
 * its own in memory: the app works the same, with fewer reuses.
 * ============================================================ */

export const MAX_MEMORY_ENTRIES = 5_000;
/** Loading it ourselves beats waiting longer than this. */
const REDIS_TIMEOUT_MS = 300;
/** After a failure, leave Redis alone for a while. */
export const REDIS_PAUSE_MS = 30_000;
const KEY_PREFIX = "chat:v1:";

/** The end time travels with the value, so a copy never outlives it. */
interface Entry {
  value: unknown;
  until: number;
}

/* ---------------- memory ---------------- */

const memory = new Map<string, Entry>();

function readMemory(key: string, now: number): Entry | null {
  const entry = memory.get(key);

  if (!entry) return null;
  if (entry.until > now) return entry;

  memory.delete(key);
  return null;
}

function writeMemory(key: string, entry: Entry): void {
  // Oldest first: Map keeps insertion order.
  memory.delete(key);
  memory.set(key, entry);

  if (memory.size > MAX_MEMORY_ENTRIES) {
    memory.delete(memory.keys().next().value!);
  }
}

/* ---------------- Redis ---------------- */

let redisPausedUntil = 0;

function redisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

  return url && token && Date.now() >= redisPausedUntil ? { url: url.replace(/\/+$/, ""), token } : null;
}

/** One call to Redis; null when it isn't set up or doesn't answer. */
async function askRedis(path: string, body: unknown): Promise<unknown> {
  const config = redisConfig();

  if (!config) {
    return null;
  }

  try {
    const response = await fetch(`${config.url}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return await response.json();
  } catch (error) {
    redisPausedUntil = Date.now() + REDIS_PAUSE_MS;
    console.warn("Redis isn't answering, using memory for a while:", error instanceof Error ? error.message : "unknown");
    return null;
  }
}

async function readRedis(keys: string[], now: number): Promise<Map<string, Entry>> {
  const found = new Map<string, Entry>();
  const answer = (await askRedis("", ["MGET", ...keys.map((key) => KEY_PREFIX + key)])) as {
    result?: (string | null)[];
  } | null;

  keys.forEach((key, index) => {
    const entry = parseEntry(answer?.result?.[index]);
    if (entry && entry.until > now) found.set(key, entry);
  });

  return found;
}

function parseEntry(text: string | null | undefined): Entry | null {
  if (!text) return null;

  try {
    const entry = JSON.parse(text) as Partial<Entry> | null;
    return entry && typeof entry.until === "number" ? { value: entry.value, until: entry.until } : null;
  } catch {
    return null;
  }
}

/* ---------------- API ---------------- */

/**
 * The values of `keys`: kept ones, and the rest from `load`,
 * which gets the missing keys and may leave out those it can't
 * find (they are asked for again next time).
 */
export async function cachedMany<T>(
  keys: string[],
  ttlSeconds: number,
  load: (missing: string[]) => Promise<Map<string, T>>,
): Promise<Map<string, T>> {
  const now = Date.now();
  const values = new Map<string, T>();
  let missing: string[] = [];

  for (const key of new Set(keys)) {
    const entry = readMemory(key, now);
    if (entry) values.set(key, entry.value as T);
    else missing.push(key);
  }

  if (missing.length > 0 && redisConfig()) {
    for (const [key, entry] of await readRedis(missing, now)) {
      writeMemory(key, entry);
      values.set(key, entry.value as T);
    }

    missing = missing.filter((key) => !values.has(key));
  }

  if (missing.length === 0) {
    return values;
  }

  const loaded = await load(missing);
  const until = Date.now() + ttlSeconds * 1000;

  for (const [key, value] of loaded) {
    writeMemory(key, { value, until });
    values.set(key, value);
  }

  if (loaded.size > 0 && redisConfig()) {
    const commands = [...loaded].map(([key, value]) => [
      "SET",
      KEY_PREFIX + key,
      JSON.stringify({ value, until } satisfies Entry),
      "EX",
      ttlSeconds,
    ]);

    runAfterResponse("Saving to Redis", () => askRedis("/pipeline", commands));
  }

  return values;
}

/** One value, kept for `ttlSeconds`. A failed load isn't kept. */
export async function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const values = await cachedMany<T>([key], ttlSeconds, async () => new Map([[key, await load()]]));
  return values.get(key) as T;
}

/** For tests. */
export function resetCache(): void {
  memory.clear();
  redisPausedUntil = 0;
}
