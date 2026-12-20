-- ============================================================
-- PUSH NOTIFICATIONS + RICH MESSAGES + POLLS + PAGINATION
-- ============================================================
-- 1. push_subscriptions: Web Push endpoints per browser
-- 2. messages: sticker, gif_url, has_poll
-- 3. polls + poll_votes (groups)
-- 4. link_previews: cached page titles/images for URLs
-- 5. index for loading older messages page by page
--
-- New tables are used only by the API (service role): RLS is
-- on and browsers get no direct access.
-- Safe to run more than once.
-- ============================================================


-- ============================================================
-- 1. PUSH SUBSCRIPTIONS
-- ============================================================

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);


-- ============================================================
-- 2. MESSAGES: stickers, GIFs, polls
-- ============================================================

alter table public.messages add column if not exists sticker text;
alter table public.messages add column if not exists gif_url text;
alter table public.messages add column if not exists has_poll boolean not null default false;

-- Newest-first pages per conversation.
create index if not exists messages_conversation_created_idx
  on public.messages (conversation_id, created_at desc);


-- ============================================================
-- 3. POLLS
-- ============================================================

create table if not exists public.polls (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null unique references public.messages (id) on delete cascade,
  conversation_id text not null references public.conversations (id) on delete cascade,
  question text not null check (char_length(question) between 1 and 300),
  -- [{ "id": "a1", "text": "Option" }, ...]
  options jsonb not null,
  allow_multiple boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.poll_votes (
  poll_id uuid not null references public.polls (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  option_id text not null,
  created_at timestamptz not null default now(),
  primary key (poll_id, user_id, option_id)
);


-- ============================================================
-- 4. LINK PREVIEW CACHE
-- ============================================================

create table if not exists public.link_previews (
  url text primary key,
  title text,
  description text,
  image_url text,
  site_name text,
  -- false = fetched but nothing usable (don't retry for a while)
  ok boolean not null default true,
  fetched_at timestamptz not null default now()
);


-- ============================================================
-- 5. RLS + GRANTS (API only)
-- ============================================================

alter table public.push_subscriptions enable row level security;
alter table public.polls enable row level security;
alter table public.poll_votes enable row level security;
alter table public.link_previews enable row level security;

revoke all on public.push_subscriptions, public.polls, public.poll_votes, public.link_previews
  from anon, authenticated;

grant select, insert, update, delete
  on public.push_subscriptions, public.polls, public.poll_votes, public.link_previews
  to service_role;


notify pgrst, 'reload schema';
