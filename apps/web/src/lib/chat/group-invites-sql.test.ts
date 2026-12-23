// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/* ============================================================
 * Group invite links (migration 20270106000000), run in an
 * in-memory Postgres with Supabase's roles and default grants.
 * `conversations` and `auth.users` are stand-ins: the real ones
 * were made by hand (conversation ids are text there too).
 * ============================================================ */

const MIGRATION = resolve(__dirname, "../../../../../supabase/migrations/20270106000000_group_invites.sql");
const OWNER = "11111111-1111-1111-1111-111111111111";
const CODE = "Ab3_-Ab3_-Ab3_-x";

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();

  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    -- Like the real project: new tables reach signed-in people and visitors
    -- by default (the migration must close them), but not the server's role
    -- (the migration must grant it).
    alter default privileges in schema public grant all on tables to anon, authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create table public.conversations (id text primary key, kind text);
    insert into auth.users values ('${OWNER}');
    insert into public.conversations values ('team', 'group'), ('other', 'group');
  `);

  const sql = readFileSync(MIGRATION, "utf8");
  await db.exec(sql);
  // Safe to run more than once.
  await db.exec(sql);
});

beforeEach(async () => {
  await db.exec("reset role; delete from public.group_invites");
});

afterAll(async () => {
  await db.close();
});

const insert = (conversationId: string, code: string) =>
  db.query("insert into public.group_invites (conversation_id, code, created_by) values ($1, $2, $3)", [conversationId, code, OWNER]);

describe("group_invites", () => {
  it("keeps one link per group, with a code no other group has", async () => {
    await insert("team", CODE);

    await expect(insert("team", "Zz9_-Zz9_-Zz9_-y")).rejects.toThrow(/duplicate key/);
    await expect(insert("other", CODE)).rejects.toThrow(/duplicate key/);
  });

  it("only takes 16-character link codes", async () => {
    await expect(insert("team", "short")).rejects.toThrow(/check constraint/);
    await expect(insert("team", "has spaces in it!")).rejects.toThrow(/check constraint/);
  });

  it("goes away with its group", async () => {
    await insert("team", CODE);
    await db.exec("delete from public.conversations where id = 'team'");

    const { rows } = await db.query("select * from public.group_invites");
    expect(rows).toEqual([]);
    await db.exec("insert into public.conversations values ('team', 'group')");
  });

  it("is closed to signed-in people and visitors: only the server reads it", async () => {
    await insert("team", CODE);

    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await expect(db.query("select code from public.group_invites")).rejects.toThrow(/permission denied/);
      await expect(insert("other", "Zz9_-Zz9_-Zz9_-y")).rejects.toThrow(/permission denied/);
      await db.exec("reset role");
    }
  });

  it("lets the server (service role) read, add, change and remove links", async () => {
    await db.exec("set role service_role");

    await insert("team", CODE);
    await db.query("update public.group_invites set code = $1 where conversation_id = 'team'", ["Zz9_-Zz9_-Zz9_-y"]);
    const { rows } = await db.query("select code from public.group_invites");
    expect(rows).toEqual([{ code: "Zz9_-Zz9_-Zz9_-y" }]);
    await db.query("delete from public.group_invites where conversation_id = 'team'");

    await db.exec("reset role");
  });
});
