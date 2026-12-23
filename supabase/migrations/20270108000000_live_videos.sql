-- ============================================================
-- LIVE VIDEOS
--
-- Someone goes live on camera to their friends. Friends watch,
-- comment and send hearts while it happens. The recording is
-- kept for 30 days (in a separate storage bucket, not here),
-- so friends who missed it can watch it again.
--
-- - lives: one row per live. At most one live at a time per
--   host. Only the server (service role) reads or writes it.
-- - live_viewers: who the server let in to watch a live, and
--   when they were last seen (the viewer count).
-- - live_comments: comments, hearts and the "ended" notice.
--   The server writes them; the host and admitted viewers read
--   them through Realtime, nobody else.
-- - Everything goes away with its host; viewers and comments go
--   with their live.
--
-- Until this is run, the Live button stays hidden and nothing
-- else in the app changes.
--
-- Safe to run more than once.
-- ============================================================

create table if not exists public.lives (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references auth.users (id) on delete cascade,
  title text check (title is null or char_length(title) between 1 and 100),
  status text not null default 'live' check (status in ('live', 'ended')),
  sfu_session_id text,
  started_at timestamptz not null default now(),
  last_heartbeat_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_ms integer,
  recording_status text not null default 'none'
    check (recording_status in ('none', 'recording', 'ready', 'failed')),
  recording_key text,
  recording_upload_id text,
  recording_mime text,
  recording_bytes bigint,
  expires_at timestamptz
);

-- One live at a time per host.
create unique index if not exists lives_one_live_per_host
  on public.lives (host_id) where status = 'live';

-- A host's lives, newest first (profile list).
create index if not exists lives_host_started_idx
  on public.lives (host_id, started_at desc);

create table if not exists public.live_viewers (
  live_id uuid not null references public.lives (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  sfu_session_id text,
  -- The viewer's track ids on the video server: closing them cuts
  -- off someone unfriended, blocked, or gone quiet.
  sfu_mids text[] not null default '{}',
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (live_id, user_id)
);

alter table public.live_viewers add column if not exists sfu_mids text[] not null default '{}';

create table if not exists public.live_comments (
  id uuid primary key default gen_random_uuid(),
  live_id uuid not null references public.lives (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  author_name text check (author_name is not null or kind = 'ended'),
  kind text not null check (kind in ('comment', 'heart', 'ended')),
  text text check (
    (kind = 'comment' and text is not null and char_length(btrim(text)) between 1 and 300)
    or (kind <> 'comment' and text is null)
  ),
  created_at timestamptz not null default now()
);

create index if not exists live_comments_live_created_idx
  on public.live_comments (live_id, created_at);


-- ============================================================
-- WHO MAY READ THE COMMENTS
--
-- The host, or someone the server admitted as a viewer.
-- security definer: the "authenticated" role can't read lives
-- or live_viewers itself.
-- ============================================================

create or replace function public.can_read_live_comments(p_live_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.lives l
    where l.id = p_live_id and l.host_id = auth.uid()
  ) or exists (
    select 1 from public.live_viewers v
    where v.live_id = p_live_id and v.user_id = auth.uid()
  );
$$;

revoke all on function public.can_read_live_comments(uuid) from public, anon;
grant execute on function public.can_read_live_comments(uuid) to authenticated, service_role;


-- ============================================================
-- RULES
--
-- No policies on lives and live_viewers: only the server gets
-- in. live_comments can be read (not written) by the host and
-- admitted viewers.
-- ============================================================

alter table public.lives enable row level security;
alter table public.live_viewers enable row level security;
alter table public.live_comments enable row level security;

revoke all on public.lives from public, anon, authenticated;
revoke all on public.live_viewers from public, anon, authenticated;
revoke all on public.live_comments from public, anon, authenticated;
grant select on public.live_comments to authenticated;
-- New tables don't reach the server's role by themselves: grant it.
grant select, insert, update, delete on public.lives, public.live_viewers, public.live_comments to service_role;

drop policy if exists "Host and viewers read live comments" on public.live_comments;
create policy "Host and viewers read live comments" on public.live_comments
  for select
  to authenticated
  using ((select public.can_read_live_comments(live_id)));

-- Two-factor rule, as in 20270104000000_require_mfa_in_rls.sql.
do $$
declare
  t text;
begin
  foreach t in array array['lives', 'live_viewers', 'live_comments'] loop
    execute format('drop policy if exists "Two-factor sessions only" on public.%I', t);
    execute format(
      'create policy "Two-factor sessions only" on public.%I as restrictive for all to authenticated '
      'using ((select public.session_meets_mfa())) with check ((select public.session_meets_mfa()))',
      t
    );
  end loop;
end;
$$;


-- ============================================================
-- REALTIME: comments, hearts and "ended" reach viewers at once
-- ============================================================

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'live_comments'
     ) then
    alter publication supabase_realtime add table public.live_comments;
  end if;
end;
$$;
