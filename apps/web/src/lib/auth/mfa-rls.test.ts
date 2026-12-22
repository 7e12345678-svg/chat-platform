// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/* ============================================================
 * The two-factor database rule (migration 20270104000000),
 * run in an in-memory Postgres with a stand-in for Supabase's
 * auth schema: a session that skipped the code must not reach
 * rows directly, even with the right password.
 * ============================================================ */

const MIGRATION = resolve(__dirname, "../../../../../supabase/migrations/20270104000000_require_mfa_in_rls.sql");

const PLAIN = "11111111-1111-1111-1111-111111111111";
const TWO_FACTOR = "22222222-2222-2222-2222-222222222222";

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();

  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create table auth.mfa_factors (id serial, user_id uuid, status text);
    create function auth.jwt() returns jsonb language sql stable
      as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    grant usage on schema auth, storage, public to authenticated, anon, service_role;
    grant execute on all functions in schema auth to authenticated, anon;

    create table public.messages (id serial primary key, owner uuid, body text);
    alter table public.messages enable row level security;
    create policy "own" on public.messages for all to authenticated
      using (owner = auth.uid()) with check (owner = auth.uid());

    create table storage.objects (id serial, owner uuid, name text);
    alter table storage.objects enable row level security;
    create policy "own" on storage.objects for all to authenticated using (owner = auth.uid());

    grant all on public.messages, storage.objects to authenticated, service_role;
    grant all on all sequences in schema public, storage to authenticated, service_role;

    insert into public.messages (owner, body) values ('${PLAIN}', 'a'), ('${TWO_FACTOR}', 'b');
    insert into storage.objects (owner, name) values ('${TWO_FACTOR}', 'voice.webm');
    insert into auth.mfa_factors (user_id, status) values ('${TWO_FACTOR}', 'verified'), ('${PLAIN}', 'unverified');
  `);

  const sql = readFileSync(MIGRATION, "utf8");
  await db.exec(sql);
  // Safe to run more than once.
  await db.exec(sql);
});

afterAll(async () => {
  await db.close();
});

async function asUser(sub: string, aal: "aal1" | "aal2", query: string) {
  await db.exec(`reset role; select set_config('request.jwt.claims', '${JSON.stringify({ sub, aal })}', false);`);
  await db.exec("set role authenticated");

  try {
    return await db.query(query);
  } finally {
    await db.exec("reset role");
  }
}

describe("two-factor rule in the database", () => {
  it("changes nothing for a user without two-factor login", async () => {
    expect((await asUser(PLAIN, "aal1", "select * from public.messages")).rows).toHaveLength(1);
    expect(
      (await asUser(PLAIN, "aal1", `insert into public.messages (owner, body) values ('${PLAIN}', 'c') returning id`)).rows,
    ).toHaveLength(1);
  });

  it("lets a two-factor user in once the code was entered", async () => {
    expect((await asUser(TWO_FACTOR, "aal2", "select * from public.messages")).rows).toHaveLength(1);
    expect((await asUser(TWO_FACTOR, "aal2", "select * from storage.objects")).rows).toHaveLength(1);
  });

  it("hides rows and files from a two-factor user's password-only session", async () => {
    expect((await asUser(TWO_FACTOR, "aal1", "select * from public.messages")).rows).toHaveLength(0);
    expect((await asUser(TWO_FACTOR, "aal1", "select * from storage.objects")).rows).toHaveLength(0);
  });

  it("refuses writes from a two-factor user's password-only session", async () => {
    await expect(
      asUser(TWO_FACTOR, "aal1", `insert into public.messages (owner, body) values ('${TWO_FACTOR}', 'x')`),
    ).rejects.toThrow(/Two-factor sessions only/);
  });

  it("only takes access away: other rules still apply", async () => {
    // aal2 doesn't open another user's rows.
    expect((await asUser(TWO_FACTOR, "aal2", `select * from public.messages where owner = '${PLAIN}'`)).rows).toHaveLength(0);
  });

  it("is restrictive on every table with row level security, and the server's key is unaffected", async () => {
    const policies = await db.query<{ tablename: string; permissive: string }>(
      "select tablename, permissive from pg_policies where policyname = 'Two-factor sessions only' order by tablename",
    );
    expect(policies.rows).toEqual([
      { tablename: "messages", permissive: "RESTRICTIVE" },
      { tablename: "objects", permissive: "RESTRICTIVE" },
    ]);

    await db.exec("set role service_role");
    expect((await db.query("select * from public.messages")).rows.length).toBeGreaterThanOrEqual(2);
    await db.exec("reset role");
  });

  it("keeps the factor list private and the check off-limits to logged-out visitors", async () => {
    await expect(asUser(TWO_FACTOR, "aal2", "select * from auth.mfa_factors")).rejects.toThrow(/permission denied/);

    const anon = await db.query<{ allowed: boolean }>(
      "select has_function_privilege('anon', 'public.session_meets_mfa()', 'execute') as allowed",
    );
    expect(anon.rows[0].allowed).toBe(false);
  });
});
