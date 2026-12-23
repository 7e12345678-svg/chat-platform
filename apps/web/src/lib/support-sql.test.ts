// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

/* The support_requests migration, on a real (in-memory) Postgres. */

const SQL = readFileSync(
  path.resolve(__dirname, "../../../../supabase/migrations/20270111000000_support_requests.sql"),
  "utf8",
);
const ME = "11111111-1111-4111-8111-111111111111";

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    -- Like the real project: new tables are open to browsers until closed.
    alter default privileges in schema public grant all on tables to anon, authenticated;
    create table public.profiles (id uuid primary key);
    insert into public.profiles values ('${ME}');
  `);
  await db.exec(SQL);
  // Safe to run again.
  await db.exec(SQL);
});

const add = (topic: string, message: string) =>
  db.query("insert into public.support_requests (user_id, topic, message) values ($1, $2, $3)", [ME, topic, message]);

const as = async (role: string, sql: string) => {
  await db.exec(`set role ${role}`);
  try {
    return await db.query(sql);
  } finally {
    await db.exec("reset role");
  }
};

describe("support_requests", () => {
  it("takes what people write, open at first", async () => {
    await add("bug", "It broke");
    const { rows } = await db.query("select status, reply from public.support_requests");
    expect(rows).toEqual([{ status: "open", reply: null }]);
  });

  it("refuses unknown topics, empty and endless messages", async () => {
    await expect(add("nonsense", "x")).rejects.toThrow();
    await expect(add("bug", "")).rejects.toThrow();
    await expect(add("bug", "x".repeat(2001))).rejects.toThrow();
  });

  it("is for the server only: browsers can't read what others wrote", async () => {
    await expect(as("anon", "select * from public.support_requests")).rejects.toThrow(/permission denied/);
    await expect(as("authenticated", "select * from public.support_requests")).rejects.toThrow(/permission denied/);
    expect((await as("service_role", "select id from public.support_requests")).rows).toHaveLength(1);
  });

  it("goes away with the account", async () => {
    await db.query("delete from public.profiles where id = $1", [ME]);
    expect((await db.query("select id from public.support_requests")).rows).toEqual([]);
  });
});
