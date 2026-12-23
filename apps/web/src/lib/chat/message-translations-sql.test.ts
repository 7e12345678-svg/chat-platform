// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/* ============================================================
 * Kept translations and auto-translate (migration
 * 20270109000000), run in an in-memory Postgres with Supabase's
 * roles and default grants. `messages`, `conversations` and
 * `auth.users` are stand-ins: the real ones were made by hand.
 * ============================================================ */

const MIGRATION = resolve(__dirname, "../../../../../supabase/migrations/20270109000000_message_translations.sql");
const ME = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";
const MESSAGE = "33333333-3333-3333-3333-333333333333";
const HASH = "a".repeat(64);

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
    create table public.messages (
      id uuid primary key,
      conversation_id text not null references public.conversations (id) on delete cascade,
      content text,
      pinned_at timestamptz
    );
    insert into auth.users values ('${ME}'), ('${OTHER}');
    insert into public.conversations values ('team', 'group');
  `);

  const sql = readFileSync(MIGRATION, "utf8");
  await db.exec(sql);
  // Safe to run more than once.
  await db.exec(sql);
});

beforeEach(async () => {
  await db.exec(`
    reset role;
    delete from public.message_translations;
    delete from public.chat_translation_settings;
    delete from public.messages;
    insert into public.messages (id, conversation_id, content) values ('${MESSAGE}', 'team', 'Hasta mañana');
  `);
});

afterAll(async () => {
  await db.close();
});

const keep = (language: string, content: string, hash = HASH) =>
  db.query("insert into public.message_translations (message_id, language, source_hash, content) values ($1, $2, $3, $4)", [
    MESSAGE,
    language,
    hash,
    content,
  ]);

const kept = async () =>
  (await db.query("select language, content from public.message_translations order by language")).rows;

const setAuto = (from: string | null, to: string, user = ME) =>
  db.query("insert into public.chat_translation_settings (user_id, conversation_id, from_language, to_language) values ($1, 'team', $2, $3)", [
    user,
    from,
    to,
  ]);

describe("message_translations", () => {
  it("keeps one translation per message and language", async () => {
    await keep("fr", "À demain");
    await keep("km", "ជួបគ្នាថ្ងៃស្អែក");

    await expect(keep("fr", "À plus tard")).rejects.toThrow(/duplicate key/);
    expect(await kept()).toEqual([
      { language: "fr", content: "À demain" },
      { language: "km", content: "ជួបគ្នាថ្ងៃស្អែក" },
    ]);
  });

  it("takes only the five languages, a full hash and 1 to 8000 characters", async () => {
    await expect(keep("de", "Bis morgen")).rejects.toThrow(/check constraint/);
    await expect(keep("pt", "Até amanhã")).rejects.toThrow(/check constraint/);
    await expect(keep("fr", "")).rejects.toThrow(/check constraint/);
    await expect(keep("fr", "x".repeat(8001))).rejects.toThrow(/check constraint/);
    await expect(keep("fr", "À demain", "short")).rejects.toThrow(/check constraint/);

    await expect(keep("pt-BR", "Até amanhã")).resolves.toBeTruthy();
    await expect(keep("es", "x".repeat(8000))).resolves.toBeTruthy();
  });

  it("forgets the translations once the message is edited or deleted for everyone", async () => {
    await keep("fr", "À demain");
    await db.query("update public.messages set content = 'Hasta luego' where id = $1", [MESSAGE]);
    expect(await kept()).toEqual([]);

    await keep("fr", "À plus tard");
    await db.query("update public.messages set content = null where id = $1", [MESSAGE]);
    expect(await kept()).toEqual([]);
  });

  it("keeps them when something else about the message changes (a pin)", async () => {
    await keep("fr", "À demain");

    await db.query("update public.messages set pinned_at = now() where id = $1", [MESSAGE]);
    await db.query("update public.messages set content = 'Hasta mañana' where id = $1", [MESSAGE]);

    expect(await kept()).toEqual([{ language: "fr", content: "À demain" }]);
  });

  it("still lets a signed-in person edit their message, though they can't touch translations", async () => {
    await db.exec("grant select, update on public.messages to authenticated");
    await keep("fr", "À demain");

    await db.exec("set role authenticated");
    await db.query("update public.messages set content = 'Hasta luego' where id = $1", [MESSAGE]);
    await db.exec("reset role");

    expect(await kept()).toEqual([]);
    await db.exec("revoke select, update on public.messages from authenticated");
  });

  it("goes away with its message", async () => {
    await keep("fr", "À demain");

    await db.query("delete from public.messages where id = $1", [MESSAGE]);

    expect(await kept()).toEqual([]);
  });
});

describe("chat_translation_settings", () => {
  it("keeps one auto-translate per person and chat, from any language or a named one", async () => {
    await setAuto(null, "fr");
    await setAuto("km", "en", OTHER);

    await expect(setAuto("es", "km")).rejects.toThrow(/duplicate key/);
    const { rows } = await db.query("select user_id, from_language, to_language from public.chat_translation_settings order by user_id");
    expect(rows).toEqual([
      { user_id: ME, from_language: null, to_language: "fr" },
      { user_id: OTHER, from_language: "km", to_language: "en" },
    ]);
  });

  it("takes only the five languages, and never the same one both ways", async () => {
    await expect(setAuto(null, "de")).rejects.toThrow(/check constraint/);
    await expect(setAuto("de", "km")).rejects.toThrow(/check constraint/);
    await expect(setAuto("fr", "fr")).rejects.toThrow(/check constraint/);
    await expect(setAuto("pt-BR", "km")).resolves.toBeTruthy();
  });

  it("goes away with its chat or its person", async () => {
    await setAuto(null, "fr");
    await setAuto(null, "km", OTHER);

    await db.exec(`delete from auth.users where id = '${OTHER}'`);
    expect((await db.query("select user_id from public.chat_translation_settings")).rows).toEqual([{ user_id: ME }]);

    await db.exec("delete from public.conversations where id = 'team'");
    expect((await db.query("select * from public.chat_translation_settings")).rows).toEqual([]);

    await db.exec(`insert into public.conversations values ('team', 'group'); insert into auth.users values ('${OTHER}')`);
  });
});

describe("who gets in", () => {
  it("is closed to signed-in people and visitors: only the server reads them", async () => {
    await keep("fr", "À demain");
    await setAuto(null, "fr");

    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await expect(db.query("select content from public.message_translations")).rejects.toThrow(/permission denied/);
      await expect(keep("es", "Hasta mañana")).rejects.toThrow(/permission denied/);
      await expect(db.query("select to_language from public.chat_translation_settings")).rejects.toThrow(/permission denied/);
      await expect(setAuto(null, "km", OTHER)).rejects.toThrow(/permission denied/);
      await db.exec("reset role");
    }
  });

  it("lets the server (service role) read, add, change and remove both", async () => {
    await db.exec("set role service_role");

    await keep("fr", "À demain");
    await db.query("update public.message_translations set content = 'À plus' where message_id = $1", [MESSAGE]);
    expect(await kept()).toEqual([{ language: "fr", content: "À plus" }]);
    await db.query("delete from public.message_translations where message_id = $1", [MESSAGE]);

    await setAuto(null, "fr");
    await db.query("update public.chat_translation_settings set to_language = 'km' where user_id = $1", [ME]);
    expect((await db.query("select to_language from public.chat_translation_settings")).rows).toEqual([{ to_language: "km" }]);
    await db.query("delete from public.chat_translation_settings where user_id = $1", [ME]);

    await db.exec("reset role");
  });

  it("lets the server edit a message and forget its translations", async () => {
    await keep("fr", "À demain");
    await db.exec("grant select, update on public.messages to service_role");

    await db.exec("set role service_role");
    await db.query("update public.messages set content = null where id = $1", [MESSAGE]);
    await db.exec("reset role");

    expect(await kept()).toEqual([]);
  });
});
