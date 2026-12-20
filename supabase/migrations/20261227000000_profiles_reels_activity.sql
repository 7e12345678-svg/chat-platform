-- ============================================================
-- PROFILES + FOLLOW, REELS, REACTIONS, ACTIVITY
-- ============================================================
-- 1. profiles.bio / cover_url (avatars bucket → 5 MB), follows
-- 2. posts: reels, hashtags, view counts, reaction counts
-- 3. post_likes.reaction (❤️ 😂 😮 😢 😡 👍), comment replies
-- 4. post_views, saved_posts
-- 5. activity_notifications (reactions, comments, replies,
--    mentions, follows)
--
-- New tables are used only by the API (service role): RLS is
-- on and browsers get no direct access.
-- Safe to run more than once.
-- ============================================================


-- ============================================================
-- 1. PROFILES + FOLLOWS
-- ============================================================

alter table public.profiles add column if not exists bio text;
alter table public.profiles add column if not exists cover_url text;

alter table public.profiles drop constraint if exists profiles_bio_length;
alter table public.profiles
  add constraint profiles_bio_length check (bio is null or char_length(bio) <= 160);

create table if not exists public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  followee_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);

create index if not exists follows_followee_idx on public.follows (followee_id);

-- Cover photos share the public "avatars" bucket (≤ 5 MB; the API
-- still keeps profile pictures at 2 MB).
update storage.buckets set file_size_limit = 5242880 where id = 'avatars';


-- ============================================================
-- 2. POSTS: REELS, HASHTAGS, COUNTERS
-- ============================================================

alter table public.posts add column if not exists is_reel boolean not null default false;
alter table public.posts add column if not exists hashtags text[] not null default '{}';
alter table public.posts add column if not exists view_count integer not null default 0;
-- { "❤️": 3, "😂": 1 }
alter table public.posts add column if not exists reaction_counts jsonb not null default '{}'::jsonb;

create index if not exists posts_reels_idx on public.posts (created_at desc) where is_reel;
create index if not exists posts_hashtags_idx on public.posts using gin (hashtags);
create index if not exists posts_public_idx on public.posts (created_at desc) where visibility = 'public';


-- ============================================================
-- 3. REACTIONS + REPLIES
-- ============================================================

alter table public.post_likes add column if not exists reaction text not null default '❤️';

alter table public.post_likes drop constraint if exists post_likes_reaction_check;
alter table public.post_likes
  add constraint post_likes_reaction_check check (reaction in ('❤️', '😂', '😮', '😢', '😡', '👍'));

alter table public.post_comments
  add column if not exists parent_id uuid references public.post_comments (id) on delete cascade;

create index if not exists post_comments_parent_idx on public.post_comments (parent_id) where parent_id is not null;

-- like_count = all reactions; reaction_counts per emoji.
create or replace function public.update_post_counters()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'post_likes' then
    if tg_op in ('DELETE', 'UPDATE') then
      update public.posts
        set like_count = greatest(like_count - 1, 0),
            reaction_counts = case
              when coalesce((reaction_counts ->> old.reaction)::int, 0) <= 1
                then reaction_counts - old.reaction
              else jsonb_set(reaction_counts, array[old.reaction], to_jsonb((reaction_counts ->> old.reaction)::int - 1))
            end
        where id = old.post_id;
    end if;

    if tg_op in ('INSERT', 'UPDATE') then
      update public.posts
        set like_count = like_count + 1,
            reaction_counts = jsonb_set(
              reaction_counts,
              array[new.reaction],
              to_jsonb(coalesce((reaction_counts ->> new.reaction)::int, 0) + 1)
            )
        where id = new.post_id;
    end if;
  elsif tg_table_name = 'post_comments' then
    update public.posts
      set comment_count = greatest(comment_count + case when tg_op = 'INSERT' then 1 else -1 end, 0)
      where id = case when tg_op = 'INSERT' then new.post_id else old.post_id end;
  elsif tg_table_name = 'post_views' then
    update public.posts set view_count = view_count + 1 where id = new.post_id;
  end if;

  return null;
end;
$$;

drop trigger if exists post_likes_counter on public.post_likes;
create trigger post_likes_counter
  after insert or delete or update of reaction on public.post_likes
  for each row execute function public.update_post_counters();

-- Existing likes → reaction counts.
update public.posts p
  set reaction_counts = coalesce(
    (select jsonb_object_agg(reaction, n)
       from (select reaction, count(*) as n from public.post_likes l where l.post_id = p.id group by reaction) s),
    '{}'::jsonb
  );


-- ============================================================
-- 4. VIEWS + SAVED
-- ============================================================

create table if not exists public.post_views (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

drop trigger if exists post_views_counter on public.post_views;
create trigger post_views_counter
  after insert on public.post_views
  for each row execute function public.update_post_counters();

create table if not exists public.saved_posts (
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create index if not exists saved_posts_user_idx on public.saved_posts (user_id, created_at desc);


-- ============================================================
-- 5. ACTIVITY NOTIFICATIONS
-- ============================================================

create table if not exists public.activity_notifications (
  id uuid primary key default gen_random_uuid(),
  -- who is told
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- who did it
  actor_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null
    check (kind in ('post_reaction', 'post_comment', 'comment_reply', 'mention', 'follow')),
  post_id uuid references public.posts (id) on delete cascade,
  comment_id uuid references public.post_comments (id) on delete cascade,
  reaction text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index if not exists activity_user_idx on public.activity_notifications (user_id, created_at desc);

-- One "reacted to your post" / "followed you" per person (refreshed).
create unique index if not exists activity_reaction_unique_idx
  on public.activity_notifications (user_id, actor_id, post_id)
  where kind = 'post_reaction';

create unique index if not exists activity_follow_unique_idx
  on public.activity_notifications (user_id, actor_id)
  where kind = 'follow';


-- ============================================================
-- 6. RLS + GRANTS (API only)
-- ============================================================

alter table public.follows enable row level security;
alter table public.post_views enable row level security;
alter table public.saved_posts enable row level security;
alter table public.activity_notifications enable row level security;

revoke all on public.follows, public.post_views, public.saved_posts, public.activity_notifications
  from anon, authenticated;

grant select, insert, update, delete
  on public.follows, public.post_views, public.saved_posts, public.activity_notifications
  to service_role;


notify pgrst, 'reload schema';
