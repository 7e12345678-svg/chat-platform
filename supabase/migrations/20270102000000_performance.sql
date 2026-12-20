-- ============================================================
-- SPEED
--
-- 1. Indexes for lookups that read whole tables until now. With
--    a few hundred rows nobody notices; with many thousands
--    these are the first queries to get slow.
-- 2. performance_samples: how fast the app is for real people
--    (no user id, kept for 7 days), shown on /admin/speed.
--
-- Safe to run again. Run it in the Supabase SQL Editor.
-- ============================================================

-- ------------------------------------------------------------
-- 1. INDEXES
-- ------------------------------------------------------------

-- Friends are looked up from both sides; only the addressee had
-- an index. Used by the feed, stories and almost every screen.
create index if not exists friend_requests_requester_idx
  on public.friend_requests (requester_id);

-- "Who hid their stories from me?"
create index if not exists story_hidden_viewer_idx
  on public.story_hidden (hidden_user_id);

-- Searching people: ILIKE '%text%' on both names.
create extension if not exists pg_trgm with schema extensions;

create index if not exists profiles_username_trgm_idx
  on public.profiles using gin (username extensions.gin_trgm_ops);

create index if not exists profiles_display_name_trgm_idx
  on public.profiles using gin (display_name extensions.gin_trgm_ops);

-- No index on profiles.last_seen_at on purpose: it changes every
-- minute for everyone online, and each change would then have to
-- update every index of the table.

-- Reactions of a page of messages. This table is older than
-- these files, so only add the index if it has none like it.
do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_index i
    join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.message_reactions'::regclass
      and a.attname = 'message_id'
  ) then
    create index message_reactions_message_idx on public.message_reactions (message_id);
  end if;
end;
$$;

-- Deleting a row makes Postgres look for everything that points
-- to it. Without these it reads the whole table each time.
create index if not exists messages_reply_to_idx
  on public.messages (reply_to_id) where reply_to_id is not null;

create index if not exists starred_messages_message_idx
  on public.starred_messages (message_id);

create index if not exists activity_post_idx
  on public.activity_notifications (post_id) where post_id is not null;

create index if not exists activity_comment_idx
  on public.activity_notifications (comment_id) where comment_id is not null;

create index if not exists activity_actor_idx
  on public.activity_notifications (actor_id);

-- ------------------------------------------------------------
-- 2. SPEED MEASUREMENTS (API only, no user id)
-- ------------------------------------------------------------

create table if not exists public.performance_samples (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  -- TTFB, FCP, LCP, INP, CLS (what the browser measures) or api.
  metric text not null,
  -- Page or API address without ids: "/", "/api/posts/:id/like".
  target text not null,
  -- Milliseconds. CLS has no unit.
  value real not null check (value >= 0),
  device text not null check (device in ('phone', 'computer'))
);

create index if not exists performance_samples_created_idx
  on public.performance_samples (created_at);

alter table public.performance_samples enable row level security;

revoke all on public.performance_samples from anon, authenticated;
grant select, insert, delete on public.performance_samples to service_role;

-- p75: three out of four times it was at least this fast.
create or replace function public.performance_summary(p_since timestamptz, p_device text default null)
returns table (
  metric text,
  target text,
  samples bigint,
  p50 double precision,
  p75 double precision,
  p95 double precision
)
language sql
stable
set search_path = ''
as $$
  select
    s.metric,
    s.target,
    count(*) as samples,
    percentile_cont(0.5) within group (order by s.value) as p50,
    percentile_cont(0.75) within group (order by s.value) as p75,
    percentile_cont(0.95) within group (order by s.value) as p95
  from public.performance_samples s
  where s.created_at >= p_since
    and (p_device is null or s.device = p_device)
  group by s.metric, s.target;
$$;

revoke all on function public.performance_summary(timestamptz, text) from public, anon, authenticated;
grant execute on function public.performance_summary(timestamptz, text) to service_role;

notify pgrst, 'reload schema';
