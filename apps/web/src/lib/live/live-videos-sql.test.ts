// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/* ============================================================
 * Live videos (migration 20270108000000), run in an in-memory
 * Postgres with Supabase's roles, default grants and a stand-in
 * auth schema. Comments reach browsers through Realtime, so the
 * read rule must let in only the host and the viewers the server
 * admitted.
 * ============================================================ */

const MIGRATION = resolve(__dirname, "../../../../../supabase/migrations/20270108000000_live_videos.sql");
const HOST = "11111111-1111-1111-1111-111111111111";
const VIEWER = "22222222-2222-2222-2222-222222222222";
const STRANGER = "33333333-3333-3333-3333-333333333333";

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
    grant usage on schema auth to anon, authenticated, service_role;
    create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable
      as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    grant execute on all functions in schema auth to anon, authenticated;
    create function public.session_meets_mfa() returns boolean language sql stable
      as $$ select (auth.jwt() ->> 'mfa') is distinct from 'needed' $$;
    create publication supabase_realtime;
    insert into auth.users values ('${HOST}'), ('${VIEWER}'), ('${STRANGER}');
  `);

  const sql = readFileSync(MIGRATION, "utf8");
  await db.exec(sql);
  // Safe to run more than once.
  await db.exec(sql);
});

beforeEach(async () => {
  await db.exec("reset role; delete from public.lives");
});

afterAll(async () => {
  await db.close();
});

async function startLive(host = HOST) {
  const { rows } = await db.query<{ id: string }>("insert into public.lives (host_id) values ($1) returning id", [host]);
  return rows[0].id;
}

async function comment(liveId: string, text: string, user = HOST) {
  await db.query(
    "insert into public.live_comments (live_id, user_id, author_name, kind, text) values ($1, $2, 'Dara', 'comment', $3)",
    [liveId, user, text],
  );
}

async function as(claims: Record<string, string>, query: string, role = "authenticated") {
  await db.exec(`reset role; select set_config('request.jwt.claims', '${JSON.stringify(claims)}', false);`);
  await db.exec(`set role ${role}`);

  try {
    return await db.query(query);
  } finally {
    await db.exec("reset role");
  }
}

describe("live videos tables", () => {
  it("allows one live at a time per host", async () => {
    const first = await startLive();

    await expect(startLive()).rejects.toThrow(/lives_one_live_per_host/);

    await db.query("update public.lives set status = 'ended' where id = $1", [first]);
    await expect(startLive()).resolves.toMatch(/^[0-9a-f-]{36}$/);
  });

  it("checks titles, comments and kinds", async () => {
    await expect(
      db.query("insert into public.lives (host_id, title) values ($1, $2)", [HOST, "x".repeat(101)]),
    ).rejects.toThrow(/check constraint/);

    const live = await startLive();
    await expect(comment(live, "   ")).rejects.toThrow(/check constraint/);
    await expect(
      db.query(
        "insert into public.live_comments (live_id, user_id, author_name, kind, text) values ($1, $2, 'Dara', 'heart', 'x')",
        [live, HOST],
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      db.query(
        "insert into public.live_comments (live_id, user_id, author_name, kind) values ($1, $2, 'Dara', 'wave')",
        [live, HOST],
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(comment(live, "x".repeat(301))).rejects.toThrow(/check constraint/);
    await expect(comment(live, "hi!")).resolves.toBeUndefined();
  });

  it("goes away with its host; viewers and comments go with their live", async () => {
    const live = await startLive(STRANGER);
    await db.query("insert into public.live_viewers (live_id, user_id) values ($1, $2)", [live, VIEWER]);
    await comment(live, "hello", VIEWER);

    await db.exec(`delete from auth.users where id = '${STRANGER}'`);

    expect((await db.query("select id from public.lives")).rows).toEqual([]);
    expect((await db.query("select * from public.live_viewers")).rows).toEqual([]);
    expect((await db.query("select * from public.live_comments")).rows).toEqual([]);
    await db.exec(`insert into auth.users values ('${STRANGER}')`);
  });

  it("remembers each viewer's tracks on the video server, so they can be cut off", async () => {
    const live = await startLive();
    await db.query("insert into public.live_viewers (live_id, user_id, sfu_session_id, sfu_mids) values ($1, $2, 's-v', $3)", [
      live,
      VIEWER,
      ["0", "1"],
    ]);

    expect((await db.query("select sfu_mids from public.live_viewers")).rows).toEqual([{ sfu_mids: ["0", "1"] }]);
  });

  it("lets only the host and admitted viewers read the comments", async () => {
    const live = await startLive();
    await comment(live, "welcome");

    expect((await as({ sub: VIEWER }, "select text from public.live_comments")).rows).toEqual([]);

    await db.query("insert into public.live_viewers (live_id, user_id) values ($1, $2)", [live, VIEWER]);

    expect((await as({ sub: VIEWER }, "select text from public.live_comments")).rows).toEqual([{ text: "welcome" }]);
    expect((await as({ sub: HOST }, "select text from public.live_comments")).rows).toEqual([{ text: "welcome" }]);
    expect((await as({ sub: STRANGER }, "select text from public.live_comments")).rows).toEqual([]);
  });

  it("keeps two-factor accounts out until their second step", async () => {
    const live = await startLive();
    await comment(live, "welcome");

    expect((await as({ sub: HOST, mfa: "needed" }, "select text from public.live_comments")).rows).toEqual([]);
  });

  it("is closed to everything else", async () => {
    const live = await startLive();

    await expect(as({ sub: HOST }, "select * from public.lives")).rejects.toThrow(/permission denied/);
    await expect(as({ sub: HOST }, "select * from public.live_viewers")).rejects.toThrow(/permission denied/);
    await expect(
      as(
        { sub: HOST },
        `insert into public.live_comments (live_id, user_id, author_name, kind, text) values ('${live}', '${HOST}', 'Dara', 'comment', 'x')`,
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(as({}, "select * from public.live_comments", "anon")).rejects.toThrow(/permission denied/);
  });

  it("sends comments through Realtime", async () => {
    const { rows } = await db.query(
      "select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'live%'",
    );

    expect(rows).toEqual([{ tablename: "live_comments" }]);
  });

  it("lets the server (service role) read and write every table", async () => {
    await db.exec("set role service_role");

    try {
      const liveId = await startLive();
      await db.query("update public.lives set title = 'Hello' where id = $1", [liveId]);
      await db.query(
        "insert into public.live_viewers (live_id, user_id) values ($1, $2) on conflict (live_id, user_id) do update set last_seen_at = now()",
        [liveId, VIEWER],
      );
      await db.query("update public.live_viewers set sfu_mids = '{0,1}' where live_id = $1", [liveId]);
      await comment(liveId, "Hi");

      const { rows } = await db.query(
        "select (select count(*)::int from public.live_viewers) as viewers, (select count(*)::int from public.live_comments) as comments",
      );
      expect(rows).toEqual([{ viewers: 1, comments: 1 }]);

      await db.query("delete from public.live_comments where live_id = $1", [liveId]);
      await db.query("delete from public.live_viewers where live_id = $1", [liveId]);
      await db.query("delete from public.lives where id = $1", [liveId]);
    } finally {
      await db.exec("reset role");
    }
  });
});
