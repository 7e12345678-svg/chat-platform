// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { COMPANION_ID } from "@/lib/companion/shared";
import type { DashboardOverview } from "@/lib/dashboard";

/* ============================================================
 * admin_dashboard() (migration 20270110000000), run in an
 * in-memory Postgres with Supabase's roles. The tables are
 * stand-ins with the columns it reads. As in Supabase, the
 * server's role may not read auth.users, and the function's
 * owner is no superuser.
 * ============================================================ */

const MIGRATION = resolve(__dirname, "../../../../supabase/migrations/20270110000000_admin_dashboard.sql");
const DARA = "11111111-1111-4111-8111-111111111111";
const SOK = "22222222-2222-4222-8222-222222222222";
const LINA = "33333333-3333-4333-8333-333333333333";

/** A time zone where it is about noon now, so "an hour ago" is always today. */
const offset = 12 - new Date().getUTCHours();
const NOON = offset === 0 ? "UTC" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;

type Counts = Omit<DashboardOverview, "speed">;

let db: PGlite;

const setUp = async () => {
  const database = new PGlite();

  await database.exec(`
    create role anon; create role authenticated; create role service_role bypassrls; create role owner bypassrls;
    grant usage on schema public to anon, authenticated, service_role, owner;
    create schema auth;
    create table auth.users (id uuid primary key, created_at timestamptz default now());
    grant usage on schema auth to service_role, owner;
    grant select on auth.users to owner;
    create table public.profiles (
      id uuid primary key references auth.users (id) on delete cascade,
      created_at timestamptz not null default now(), last_seen_at timestamptz
    );
    create table public.messages (
      id uuid primary key default gen_random_uuid(),
      sender_id text, content text, created_at timestamptz not null default now(), deleted_at timestamptz,
      image_url text, file_path text, file_type text, voice_duration_ms integer,
      sticker text, gif_url text, has_poll boolean, call_info jsonb, location jsonb
    );
    create table public.posts (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(), is_draft boolean not null default false);
    create table public.reports (id uuid primary key default gen_random_uuid(), status text not null default 'open');
    create schema storage;
    create table storage.objects (id uuid primary key default gen_random_uuid(), metadata jsonb);
    grant usage on schema storage to service_role, owner;
    grant select on all tables in schema public, storage to service_role, owner;
  `);

  return database;
};

beforeAll(async () => {
  db = await setUp();
  const sql = readFileSync(MIGRATION, "utf8");
  await db.exec(sql);
  // Safe to run more than once.
  await db.exec(sql);
  await db.exec("alter function public.admin_dashboard(integer, text) owner to owner");
});

beforeEach(async () => {
  await db.exec(`
    reset role;
    truncate auth.users, public.profiles, public.messages, public.posts, public.reports, storage.objects;
  `);
  for (const id of [DARA, SOK, LINA]) await join(id, "400 days");
});

afterAll(() => db.close());

const dashboard = async (days = 7, zone = NOON, database = db) =>
  (await database.query<{ data: Counts }>("select public.admin_dashboard($1, $2) as data", [days, zone])).rows[0].data;

/** An account and its profile, both made that long ago. */
const join = (id: string, ago = "0 days") =>
  db.exec(`
    insert into auth.users (id, created_at) values ('${id}', now() - interval '${ago}');
    insert into public.profiles (id, created_at) values ('${id}', now() - interval '${ago}');
  `);

const signedUp = (id: string, ago: string) =>
  db.exec(`update auth.users set created_at = now() - interval '${ago}' where id = '${id}'`);

/** A message; `ago` is a Postgres interval, `columns` its other columns as SQL. */
const say = (sender: string, ago = "1 hour", columns: Record<string, string> = {}) => {
  const names = Object.keys(columns);
  return db.exec(`
    insert into public.messages (sender_id, created_at${names.map((name) => `, ${name}`).join("")})
    values ('${sender}', now() - interval '${ago}'${names.map((name) => `, ${columns[name]}`).join("")})
  `);
};

describe("admin_dashboard: who and what counts", () => {
  it("counts people's messages, not the AI friend's, the app's own lines or old test rows", async () => {
    await say(DARA);
    await say(DARA);
    await say(SOK);
    await say(COMPANION_ID);
    await say("test-user-id");
    await say(LINA, "1 hour", { call_info: `'{"event":"theme","theme":"night"}'` });

    const { period } = await dashboard();
    expect(period.messages.now).toBe(3);
    expect(period.people.now).toBe(2);
    expect(period.calls.now).toBe(0);
  });

  it("counts calls on their own, and how many were answered", async () => {
    await say(DARA, "1 hour", { call_info: `'{"callId":"1","status":"ended","durationMs":5000}'` });
    await say(DARA, "1 hour", { call_info: `'{"callId":"2","status":"ongoing"}'` });
    await say(DARA, "1 hour", { call_info: `'{"callId":"3","status":"missed"}'` });

    const { period, kinds } = await dashboard();
    expect(period.calls.now).toBe(3);
    expect(period.answeredCalls.now).toBe(2);
    expect(period.messages.now).toBe(0);
    expect(kinds).toEqual([]);
  });

  it("tells the kinds of messages apart, most first", async () => {
    await say(DARA);
    await say(DARA, "1 hour", { content: "'hi'" });
    await say(DARA, "2 hours", { content: "'hello'" });
    await say(DARA, "1 hour", { image_url: "'a.jpg'" });
    await say(SOK, "1 hour", { image_url: "'b.jpg'" });
    await say(DARA, "1 hour", { file_path: "'v.webm'", file_type: "'audio/webm'", voice_duration_ms: "900" });
    await say(DARA, "1 hour", { file_path: "'v.mp4'", file_type: "'video/mp4'" });
    await say(DARA, "1 hour", { file_path: "'a.pdf'", file_type: "'application/pdf'" });
    await say(DARA, "1 hour", { sticker: "'🐸'" });
    await say(DARA, "1 hour", { gif_url: "'g.gif'" });
    await say(DARA, "1 hour", { has_poll: "true" });
    await say(DARA, "1 hour", { location: `'{"lat":11,"lng":104}'` });
    await say(DARA, "1 hour", { deleted_at: "now()" });

    const { kinds, period } = await dashboard();
    expect(kinds.slice(0, 2)).toEqual([
      { kind: "text", count: 3 },
      { kind: "photo", count: 2 },
    ]);
    expect(Object.fromEntries(kinds.slice(2).map(({ kind, count }) => [kind, count]))).toEqual({
      voice: 1, video: 1, file: 1, sticker: 1, gif: 1, poll: 1, location: 1, deleted: 1,
    });
    // The parts add up to the whole.
    expect(kinds.reduce((sum, { count }) => sum + count, 0)).toBe(period.messages.now);
  });

  it("counts published posts, not drafts", async () => {
    await db.exec("insert into public.posts (is_draft) values (false), (false), (true)");
    expect((await dashboard()).period.posts).toEqual({ now: 2, before: 0 });
  });
});

describe("admin_dashboard: days", () => {
  it("gives every day of the period, today last, also the empty ones", async () => {
    await say(DARA);
    await say(DARA);
    await say(SOK, "3 days");
    await signedUp(SOK, "3 days");

    const { days } = await dashboard(7);
    const { rows } = await db.query<{ day: string }>(`select to_char((now() at time zone '${NOON}')::date, 'YYYY-MM-DD') as day`);

    expect(days).toHaveLength(7);
    expect(days.at(-1)).toEqual({ day: rows[0].day, messages: 2, people: 1, accounts: 0 });
    expect(days.at(-4)).toMatchObject({ messages: 1, people: 1, accounts: 1 });
    expect(days.filter(({ messages }) => messages === 0)).toHaveLength(5);
    expect(days.map(({ day }) => day)).toEqual(days.map(({ day }) => day).toSorted());
  });

  it("starts days at midnight where the admin is", async () => {
    // Kiribati and Baker Island never share a date.
    for (const zone of ["Etc/GMT-14", "Etc/GMT+12"]) {
      await db.exec("truncate public.messages");
      await db.exec(`
        insert into public.messages (sender_id, created_at)
        select '${DARA}', date_trunc('day', now() at time zone '${zone}') at time zone '${zone}' - interval '1 second'
      `);
      const { days } = await dashboard(7, zone);
      expect(days.at(-1)!.messages).toBe(0);
      expect(days.at(-2)!.messages).toBe(1);
    }

    const [east, west] = await Promise.all([dashboard(7, "Etc/GMT-14"), dashboard(7, "Etc/GMT+12")]);
    expect(east.days.at(-1)!.day > west.days.at(-1)!.day).toBe(true);
  });

  it("uses UTC for a time zone it doesn't know", async () => {
    const { days } = await dashboard(7, "Mars/Olympus_Mons");
    expect(days.at(-1)!.day).toBe(new Date().toISOString().slice(0, 10));
  });

  it("the days add up to the total", async () => {
    for (const ago of ["1 minute", "1 day", "2 days", "6 days", "8 days"]) await say(DARA, ago);

    const { days, period } = await dashboard(7);
    expect(days.reduce((sum, day) => sum + day.messages, 0)).toBe(4);
    expect(period.messages.now).toBe(4);
  });
});

describe("admin_dashboard: compared with before", () => {
  it("compares with the same stretch of time, so an unfinished today isn't a drop", async () => {
    await say(DARA, "1 hour");
    // A week ago, before this time of day: counts. Later that day: not yet.
    await say(DARA, "7 days 1 hour");
    await say(SOK, "7 days 2 hours");
    await say(SOK, "6 days 23 hours");
    // Before both periods.
    await say(LINA, "15 days");

    const { period } = await dashboard(7);
    expect(period.messages).toEqual({ now: 1, before: 2 });
    expect(period.people).toEqual({ now: 1, before: 2 });
  });

  it("does the same for new accounts, without the AI friend", async () => {
    await signedUp(DARA, "2 days");
    await signedUp(SOK, "9 days");
    await join(COMPANION_ID);
    expect((await dashboard(7)).period.accounts).toEqual({ now: 1, before: 1 });
  });

  it("goes by the day someone signed up: the first profiles were made much later", async () => {
    await db.exec("update public.profiles set created_at = now() - interval '2 days'");

    const { period, days } = await dashboard(7);
    expect(period.accounts).toEqual({ now: 0, before: 0 });
    expect(days.reduce((sum, { accounts }) => sum + accounts, 0)).toBe(0);
  });
});

describe("admin_dashboard: right now", () => {
  it("counts accounts, who is online and who came by", async () => {
    await join(COMPANION_ID);
    await db.exec(`
      update public.profiles set last_seen_at = now() where id = '${COMPANION_ID}';
      update public.profiles set last_seen_at = now() - interval '30 seconds' where id = '${DARA}';
      update public.profiles set last_seen_at = now() - interval '3 hours' where id = '${SOK}';
      update public.profiles set last_seen_at = now() - interval '20 days' where id = '${LINA}';
      insert into public.reports (status) values ('open'), ('open'), ('resolved'), ('dismissed');
    `);

    expect((await dashboard()).now).toMatchObject({ accounts: 3, online: 1, openedToday: 2, openedMonth: 3, openReports: 2 });
  });

  it("knows how much room the database and the files take", async () => {
    await db.exec(`insert into storage.objects (metadata) values ('{"size": 1000}'), ('{"size": 2500}'), (null)`);

    const { now } = await dashboard();
    expect(now.fileBytes).toBe(3500);
    expect(now.databaseBytes).toBeGreaterThan(1_000_000);
  });

  it("still answers when the files can't be read", async () => {
    await db.exec("revoke usage on schema storage from service_role, owner; set role service_role");
    const { now, days } = await dashboard();
    await db.exec("reset role; grant usage on schema storage to service_role, owner");

    expect(now.fileBytes).toBeNull();
    expect(days).toHaveLength(7);
  });
});

describe("admin_dashboard: who may ask", () => {
  it("the server only", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await expect(dashboard()).rejects.toThrow(/permission denied/);
      await db.exec("reset role");
    }

    await db.exec("set role service_role");
    expect((await dashboard()).days).toHaveLength(7);
  });

  it("keeps to a sensible number of days", async () => {
    expect((await dashboard(0)).days).toHaveLength(1);
    expect((await dashboard(100_000)).days).toHaveLength(366);
  });
});
