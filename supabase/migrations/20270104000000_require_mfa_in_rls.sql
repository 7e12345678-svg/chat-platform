-- ============================================================
-- TWO-FACTOR LOGIN IN THE DATABASE RULES
--
-- The API already refuses a session that hasn't entered its
-- two-factor code (requireUser). But the browser also talks to
-- the database directly (realtime), and anyone who knows only
-- the password can get such a half-finished session from
-- Supabase Auth and query the tables themselves.
--
-- So every table (and Storage) gets one more RESTRICTIVE rule:
-- a user who has two-factor login on must use a session that
-- entered the code (aal2). Users without two-factor login see
-- no change. The service role (server) isn't affected.
--
-- Restrictive rules are ANDed with the existing ones, so this
-- only ever takes access away, never adds it.
--
-- Safe to run more than once. Tables added later: run the
-- loop in section 2 again (or this whole file).
-- ============================================================


-- ============================================================
-- 1. THE CHECK
--
-- security definer: the "authenticated" role can't read
-- auth.mfa_factors itself.
-- ============================================================

create or replace function public.session_meets_mfa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
    or not exists (
      select 1
      from auth.mfa_factors f
      where f.user_id = auth.uid()
        and f.status = 'verified'
    );
$$;

revoke all on function public.session_meets_mfa() from public, anon;
grant execute on function public.session_meets_mfa() to authenticated, service_role;


-- ============================================================
-- 2. EVERY TABLE IN public WITH ROW LEVEL SECURITY
--
-- (select …) runs the check once per query, not once per row.
-- ============================================================

do $$
declare
  t record;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and c.relrowsecurity
  loop
    execute format('drop policy if exists "Two-factor sessions only" on public.%I', t.relname);
    execute format(
      'create policy "Two-factor sessions only" on public.%I as restrictive for all to authenticated '
      'using ((select public.session_meets_mfa())) with check ((select public.session_meets_mfa()))',
      t.relname
    );
  end loop;
end
$$;


-- ============================================================
-- 3. STORAGE (photos, files, voice messages, avatars)
-- ============================================================

do $$
begin
  drop policy if exists "Two-factor sessions only" on storage.objects;
  create policy "Two-factor sessions only" on storage.objects
    as restrictive
    for all
    to authenticated
    using ((select public.session_meets_mfa()))
    with check ((select public.session_meets_mfa()));
exception
  when insufficient_privilege then
    raise notice 'Storage rule skipped: no permission on storage.objects. Add it in Dashboard > Storage > Policies.';
end
$$;
