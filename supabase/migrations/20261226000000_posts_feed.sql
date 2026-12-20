-- ============================================================
-- POSTS FEED (photos + videos)
-- ============================================================
-- 1. posts: caption + up to 10 photos/videos, friends or public
-- 2. post_likes, post_comments (+ counters kept by triggers)
-- 3. private "posts" storage bucket (≤ 50 MB per file);
--    browsers upload with signed upload URLs from the API
-- 4. reports.post_id: report a post; admins can delete it
--
-- New tables are used only by the API (service role): RLS is
-- on and browsers get no direct access.
-- Safe to run more than once.
-- ============================================================


-- ============================================================
-- 1. POSTS
-- ============================================================

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  caption text check (caption is null or char_length(caption) <= 2200),
  -- [{ path, kind: 'image' | 'video', width?, height? }]
  media jsonb not null default '[]'::jsonb
    check (jsonb_typeof(media) = 'array' and jsonb_array_length(media) <= 10),
  visibility text not null default 'friends' check (visibility in ('friends', 'public')),
  like_count integer not null default 0,
  comment_count integer not null default 0,
  created_at timestamptz not null default now(),
  edited_at timestamptz
);

create index if not exists posts_user_created_idx on public.posts (user_id, created_at desc);
create index if not exists posts_created_idx on public.posts (created_at desc);


-- ============================================================
-- 2. LIKES + COMMENTS
-- ============================================================

create table if not exists public.post_likes (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create index if not exists post_likes_user_idx on public.post_likes (user_id);

create table if not exists public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (char_length(content) between 1 and 1000),
  created_at timestamptz not null default now()
);

create index if not exists post_comments_post_idx on public.post_comments (post_id, created_at);

-- Keep posts.like_count / comment_count in step.
create or replace function public.update_post_counters()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  delta integer := case when tg_op = 'INSERT' then 1 else -1 end;
  target uuid := case when tg_op = 'INSERT' then new.post_id else old.post_id end;
begin
  if tg_table_name = 'post_likes' then
    update public.posts set like_count = greatest(like_count + delta, 0) where id = target;
  else
    update public.posts set comment_count = greatest(comment_count + delta, 0) where id = target;
  end if;

  return null;
end;
$$;

drop trigger if exists post_likes_counter on public.post_likes;
create trigger post_likes_counter
  after insert or delete on public.post_likes
  for each row execute function public.update_post_counters();

drop trigger if exists post_comments_counter on public.post_comments;
create trigger post_comments_counter
  after insert or delete on public.post_comments
  for each row execute function public.update_post_counters();


-- ============================================================
-- 3. STORAGE (private, served with signed URLs)
-- ============================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'posts',
  'posts',
  false,
  52428800,
  array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/webm', 'video/quicktime'
  ]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;


-- ============================================================
-- 4. REPORT A POST
-- ============================================================

alter table public.reports
  add column if not exists post_id uuid references public.posts (id) on delete set null;

-- One open report per reporter per message / post / user.
drop index if exists public.reports_open_unique_idx;
create unique index reports_open_unique_idx
  on public.reports (
    reporter_id,
    coalesce(message_id::text, ''),
    coalesce(post_id::text, ''),
    coalesce(target_user_id::text, '')
  )
  where status = 'open';


-- ============================================================
-- 5. RLS + GRANTS (API only)
-- ============================================================

alter table public.posts enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_comments enable row level security;

revoke all on public.posts, public.post_likes, public.post_comments from anon, authenticated;

grant select, insert, update, delete on public.posts, public.post_likes, public.post_comments
  to service_role;


notify pgrst, 'reload schema';
