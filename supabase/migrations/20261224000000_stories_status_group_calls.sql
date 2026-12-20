-- ============================================================
-- STORIES + STATUS + GROUP CALLS + CALL HISTORY
-- ============================================================
-- 1. profiles: custom status (emoji + text + expiry)
-- 2. stories + story_views (24-hour stories for friends)
--    and the private "stories" storage bucket
-- 3. group_calls + group_call_participants (mesh calls, 2–8)
-- 4. call_signals: new kinds 'state' (mute/camera/screen) and
--    'leave' (left a group call)
-- 5. messages.call_info: call history bubbles in the chat
--
-- New tables are used only by the API (service role): RLS is
-- on and browsers get no direct access.
-- Safe to run more than once.
-- ============================================================


-- ============================================================
-- 1. STATUS
-- ============================================================

alter table public.profiles add column if not exists status_text text;
alter table public.profiles add column if not exists status_emoji text;
alter table public.profiles add column if not exists status_expires_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_status_text_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_status_text_check
      check (status_text is null or char_length(status_text) <= 80);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_status_emoji_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_status_emoji_check
      check (status_emoji is null or char_length(status_emoji) <= 16);
  end if;
end;
$$;


-- ============================================================
-- 2. STORIES
-- ============================================================

create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('image', 'text')),
  image_path text,
  text text check (text is null or char_length(text) <= 500),
  background text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  check (kind = 'text' and text is not null or kind = 'image' and image_path is not null)
);

create index if not exists stories_user_expires_idx
  on public.stories (user_id, expires_at);

create table if not exists public.story_views (
  story_id uuid not null references public.stories (id) on delete cascade,
  viewer_id uuid not null references public.profiles (id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (story_id, viewer_id)
);

-- Private bucket: served through short-lived signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'stories',
  'stories',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;


-- ============================================================
-- 3. GROUP CALLS
-- ============================================================

create table if not exists public.group_calls (
  id uuid primary key default gen_random_uuid(),
  conversation_id text not null references public.conversations (id) on delete cascade,
  started_by uuid references public.profiles (id) on delete set null,
  video boolean not null default false,
  -- the "group call" message in the chat
  message_id uuid references public.messages (id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

create index if not exists group_calls_active_idx
  on public.group_calls (conversation_id)
  where ended_at is null;

create table if not exists public.group_call_participants (
  call_id uuid not null references public.group_calls (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  -- heartbeat: participants that stop sending it are gone
  last_seen_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (call_id, user_id)
);


-- ============================================================
-- 4. CALL SIGNALS: new kinds
-- ============================================================

alter table public.call_signals drop constraint if exists call_signals_kind_check;

alter table public.call_signals
  add constraint call_signals_kind_check
  check (kind in ('offer', 'answer', 'ice', 'end', 'decline', 'busy', 'state', 'leave'));


-- ============================================================
-- 5. CALL HISTORY IN CHAT
-- ============================================================

-- { callId, video, group, status, durationMs, ... }
alter table public.messages add column if not exists call_info jsonb;


-- ============================================================
-- 6. RLS + GRANTS (API only)
-- ============================================================

alter table public.stories enable row level security;
alter table public.story_views enable row level security;
alter table public.group_calls enable row level security;
alter table public.group_call_participants enable row level security;

revoke all on public.stories, public.story_views, public.group_calls, public.group_call_participants
  from anon, authenticated;

grant select, insert, update, delete
  on public.stories, public.story_views, public.group_calls, public.group_call_participants
  to service_role;


notify pgrst, 'reload schema';
