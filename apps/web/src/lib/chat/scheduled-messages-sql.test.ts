// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/* ============================================================
 * Scheduled messages (migration 20270107000000), run in an
 * in-memory Postgres with Supabase's roles and default grants.
 * `conversations` and `auth.users` are stand-ins: the real ones
 * were made by hand (conversation ids are text there too).
 * ============================================================ */

const MIGRATION = resolve(__dirname, "../../../../../supabase/migrations/20270107000000_scheduled_messages.sql");
const SENDER = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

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
    insert into auth.users values ('${SENDER}'), ('${OTHER}');
    insert into public.conversations values ('team', 'group');
  `);

  const sql = readFileSync(MIGRATION, "utf8");
  await db.exec(sql);
  // Safe to run more than once.
  await db.exec(sql);
});

beforeEach(async () => {
  await db.exec("reset role; delete from public.scheduled_messages");
});

afterAll(async () => {
  await db.close();
});

const insert = (content: string, sender = SENDER) =>
  db.query(
    "insert into public.scheduled_messages (conversation_id, sender_id, content, send_at) values ('team', $1, $2, now() + interval '1 hour') returning id",
    [sender, content],
  );

describe("scheduled_messages", () => {
  it("keeps a message with its own id and the time it was written", async () => {
    const { rows } = await insert("See you at 9");
    const id = (rows[0] as { id: string }).id;

    const saved = await db.query("select content, created_at from public.scheduled_messages where id = $1", [id]);

    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(saved.rows).toEqual([{ content: "See you at 9", created_at: expect.any(Date) }]);
  });

  it("takes 1 to 4000 characters of text, not only spaces", async () => {
    await expect(insert("   ")).rejects.toThrow(/check constraint/);
    await expect(insert("x".repeat(4001))).rejects.toThrow(/check constraint/);
    await expect(insert("x".repeat(4000))).resolves.toBeTruthy();
  });

  it("goes away with its chat or its sender", async () => {
    await insert("From the sender");
    await insert("From someone else", OTHER);

    await db.exec(`delete from auth.users where id = '${OTHER}'`);
    expect((await db.query("select content from public.scheduled_messages")).rows).toEqual([
      { content: "From the sender" },
    ]);

    await db.exec("delete from public.conversations where id = 'team'");
    expect((await db.query("select * from public.scheduled_messages")).rows).toEqual([]);

    await db.exec(`insert into public.conversations values ('team', 'group'); insert into auth.users values ('${OTHER}')`);
  });

  it("is closed to signed-in people and visitors: only the server reads it", async () => {
    await insert("Secret plan");

    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await expect(db.query("select content from public.scheduled_messages")).rejects.toThrow(/permission denied/);
      await expect(insert("Sneaky")).rejects.toThrow(/permission denied/);
      await db.exec("reset role");
    }
  });

  it("lets the server (service role) read, add, change and remove messages", async () => {
    await db.exec("set role service_role");

    const { rows: added } = await insert("See you at 8");
    const id = (added[0] as { id: string }).id;
    await db.query("update public.scheduled_messages set content = 'See you at 9' where id = $1", [id]);
    const { rows } = await db.query("select content from public.scheduled_messages");
    expect(rows).toEqual([{ content: "See you at 9" }]);
    await db.query("delete from public.scheduled_messages where id = $1", [id]);

    await db.exec("reset role");
  });
});
