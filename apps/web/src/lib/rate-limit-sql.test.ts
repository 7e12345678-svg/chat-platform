// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/* ============================================================
 * The shared rate-limit counter (migration 20270105000000),
 * run in an in-memory Postgres with Supabase's roles and its
 * default grants (every new table and function open to anon
 * and authenticated until a migration says otherwise).
 * ============================================================ */

const MIGRATION = resolve(__dirname, "../../../../supabase/migrations/20270105000000_shared_rate_limits.sql");

let db: PGlite;

async function hit(key: string, limit: number, windowSeconds: number): Promise<number> {
  const result = await db.query<{ wait: number }>("select public.hit_rate_limit($1, $2, $3) as wait", [
    key,
    limit,
    windowSeconds,
  ]);
  return result.rows[0].wait;
}

async function hitsFor(key: string): Promise<number> {
  const result = await db.query<{ n: number }>("select count(*)::int as n from public.rate_limit_hits where key = $1", [key]);
  return result.rows[0].n;
}

beforeAll(async () => {
  db = new PGlite();

  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);

  const sql = readFileSync(MIGRATION, "utf8");
  await db.exec(sql);
  // Safe to run more than once.
  await db.exec(sql);
});

beforeEach(async () => {
  await db.exec("reset role; delete from public.rate_limit_hits");
});

afterAll(async () => {
  await db.close();
});

describe("hit_rate_limit", () => {
  it("lets requests through up to the limit, then says how long to wait", async () => {
    expect([await hit("k", 3, 60), await hit("k", 3, 60), await hit("k", 3, 60)]).toEqual([0, 0, 0]);

    const wait = await hit("k", 3, 60);
    expect(wait).toBeGreaterThanOrEqual(59);
    expect(wait).toBeLessThanOrEqual(60);
  });

  it("doesn't count refused requests", async () => {
    await hit("k", 2, 60);
    await hit("k", 2, 60);
    await hit("k", 2, 60);
    await hit("k", 2, 60);

    expect(await hitsFor("k")).toBe(2);
  });

  it("counts each key on its own", async () => {
    await hit("a", 1, 60);

    expect(await hit("a", 1, 60)).toBeGreaterThan(0);
    expect(await hit("b", 1, 60)).toBe(0);
  });

  it("is a sliding window: the wait ends when the oldest request leaves it", async () => {
    await hit("k", 2, 60);
    await hit("k", 2, 60);
    // The oldest request was 50 seconds ago.
    await db.exec(`
      update public.rate_limit_hits set hit_at = now() - interval '50 seconds'
      where ctid = (select ctid from public.rate_limit_hits where key = 'k' limit 1)
    `);

    const wait = await hit("k", 2, 60);
    expect(wait).toBeGreaterThanOrEqual(9);
    expect(wait).toBeLessThanOrEqual(11);
  });

  it("lets requests through again once the window has passed", async () => {
    await hit("k", 1, 60);
    expect(await hit("k", 1, 60)).toBeGreaterThan(0);

    await db.exec("update public.rate_limit_hits set hit_at = now() - interval '61 seconds' where key = 'k'");

    expect(await hit("k", 1, 60)).toBe(0);
    // The old hit is cleaned up, not kept.
    expect(await hitsFor("k")).toBe(1);
  });

  it.each([
    ["an empty key", "", 5, 60],
    ["a limit below 1", "k", 0, 60],
    ["a window longer than a day", "k", 5, 86_401],
    ["a window of 0", "k", 5, 0],
  ])("refuses %s", async (_label, key, limit, windowSeconds) => {
    await expect(hit(key, limit, windowSeconds)).rejects.toThrow(/invalid rate limit arguments/);
  });

  it("can only be used by the server", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await expect(hit("k", 5, 60)).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.rate_limit_hits")).rejects.toThrow(/permission denied/);
      await db.exec("reset role");
    }

    await db.exec("set role service_role");
    expect(await hit("k", 5, 60)).toBe(0);
    await db.exec("reset role");
  });
});
