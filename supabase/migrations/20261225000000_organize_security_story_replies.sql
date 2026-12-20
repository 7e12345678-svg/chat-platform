-- ============================================================
-- CHAT ORGANIZATION + SECURITY/ADMIN + STORY REPLIES
-- ============================================================
-- 1. chat_folders + conversation_settings (per-user mute,
--    archive, pin, folder: private, never sent to others)
-- 2. starred_messages (saved messages)
-- 3. fast text search over messages (pg_trgm)
-- 4. reports + profiles.is_admin / banned_at
-- 5. session list / remote sign-out (auth.sessions, via RPCs
--    callable by the API only)
-- 6. stories: reactions, replies (messages.story_ref), mute a
--    friend's stories, hide my stories from someone
--
-- New tables are used only by the API (service role): RLS is
-- on and browsers get no direct access.
-- Safe to run more than once.
-- ============================================================


-- ============================================================
-- 1. FOLDERS + PER-USER CHAT SETTINGS
-- ============================================================

create table if not exists public.chat_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists chat_folders_user_idx on public.chat_folders (user_id, position);

create table if not exists public.conversation_settings (
  user_id uuid not null references public.profiles (id) on delete cascade,
  conversation_id text not null references public.conversations (id) on delete cascade,
  -- null = not muted; far future = muted forever
  muted_until timestamptz,
  archived_at timestamptz,
  pinned_at timestamptz,
  folder_id uuid references public.chat_folders (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (user_id, conversation_id)
);

create index if not exists conversation_settings_conversation_idx
  on public.conversation_settings (conversation_id);


-- ============================================================
-- 2. STARRED (SAVED) MESSAGES
-- ============================================================

create table if not exists public.starred_messages (
  user_id uuid not null references public.profiles (id) on delete cascade,
  message_id uuid not null references public.messages (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, message_id)
);

create index if not exists starred_messages_user_idx
  on public.starred_messages (user_id, created_at desc);


-- ============================================================
-- 3. SEARCH (ILIKE '%…%' uses this trigram index)
-- ============================================================

create extension if not exists pg_trgm with schema extensions;

create index if not exists messages_content_trgm_idx
  on public.messages using gin (content extensions.gin_trgm_ops);


-- ============================================================
-- 4. REPORTS + ADMINS + BANS
-- ============================================================

alter table public.profiles add column if not exists is_admin boolean not null default false;
alter table public.profiles add column if not exists banned_at timestamptz;

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references public.profiles (id) on delete set null,
  target_user_id uuid references public.profiles (id) on delete set null,
  message_id uuid references public.messages (id) on delete set null,
  conversation_id text references public.conversations (id) on delete set null,
  reason text not null
    check (reason in ('spam', 'harassment', 'hate', 'violence', 'sexual', 'self_harm', 'other')),
  details text check (details is null or char_length(details) <= 1000),
  -- copy of the reported text, kept even if the message changes
  message_snapshot text,
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolution text,
  resolved_by uuid references public.profiles (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists reports_status_idx on public.reports (status, created_at desc);

-- One open report per reporter per message / user.
create unique index if not exists reports_open_unique_idx
  on public.reports (reporter_id, coalesce(message_id::text, ''), coalesce(target_user_id::text, ''))
  where status = 'open';


-- ============================================================
-- 5. SESSIONS (auth schema is not exposed: SECURITY DEFINER
--    functions, executable by the service role only)
-- ============================================================

create or replace function public.list_user_sessions(p_user_id uuid)
returns table (
  id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  refreshed_at text,
  user_agent text,
  ip text,
  aal text
)
language sql
security definer
set search_path = ''
as $$
  select
    s.id,
    s.created_at,
    s.updated_at,
    to_jsonb(s) ->> 'refreshed_at',
    to_jsonb(s) ->> 'user_agent',
    to_jsonb(s) ->> 'ip',
    to_jsonb(s) ->> 'aal'
  from auth.sessions s
  where s.user_id = p_user_id
    and (s.not_after is null or s.not_after > now())
  order by coalesce(s.updated_at, s.created_at) desc;
$$;

create or replace function public.revoke_user_session(p_user_id uuid, p_session_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from auth.sessions where id = p_session_id and user_id = p_user_id;
  get diagnostics removed = row_count;
  return removed > 0;
end;
$$;

create or replace function public.revoke_all_user_sessions(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.list_user_sessions(uuid) from public, anon, authenticated;
revoke all on function public.revoke_user_session(uuid, uuid) from public, anon, authenticated;
revoke all on function public.revoke_all_user_sessions(uuid) from public, anon, authenticated;

grant execute on function public.list_user_sessions(uuid) to service_role;
grant execute on function public.revoke_user_session(uuid, uuid) to service_role;
grant execute on function public.revoke_all_user_sessions(uuid) to service_role;


-- ============================================================
-- 6. STORY REACTIONS, REPLIES, MUTE, HIDE
-- ============================================================

-- { storyId, ownerId, kind, text, background, imagePath, reaction? }
alter table public.messages add column if not exists story_ref jsonb;

create table if not exists public.story_reactions (
  story_id uuid not null references public.stories (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (story_id, user_id)
);

-- I don't want to see this friend's stories in my bar.
create table if not exists public.story_mutes (
  user_id uuid not null references public.profiles (id) on delete cascade,
  muted_user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, muted_user_id)
);

-- This person can't see my stories.
create table if not exists public.story_hidden (
  owner_id uuid not null references public.profiles (id) on delete cascade,
  hidden_user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, hidden_user_id)
);


-- ============================================================
-- 7. RLS + GRANTS (API only)
-- ============================================================

alter table public.chat_folders enable row level security;
alter table public.conversation_settings enable row level security;
alter table public.starred_messages enable row level security;
alter table public.reports enable row level security;
alter table public.story_reactions enable row level security;
alter table public.story_mutes enable row level security;
alter table public.story_hidden enable row level security;

revoke all on
  public.chat_folders, public.conversation_settings, public.starred_messages, public.reports,
  public.story_reactions, public.story_mutes, public.story_hidden
  from anon, authenticated;

grant select, insert, update, delete on
  public.chat_folders, public.conversation_settings, public.starred_messages, public.reports,
  public.story_reactions, public.story_mutes, public.story_hidden
  to service_role;

-- Nobody can make themselves admin from the browser.
revoke update (is_admin, banned_at) on public.profiles from anon, authenticated;


notify pgrst, 'reload schema';
