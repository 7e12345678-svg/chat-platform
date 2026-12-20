-- ============================================================
-- POST DRAFTS + SCHEDULED POSTS
--
-- A draft (is_draft) is seen by its author only.
-- A scheduled post is a normal post whose created_at is in the
-- future: nobody else sees it until then, and it then appears in
-- feeds in time order. notify_pending marks scheduled posts whose
-- @mentions still have to be told (done by the server once due).
-- ============================================================

alter table public.posts add column if not exists is_draft boolean not null default false;
alter table public.posts add column if not exists notify_pending boolean not null default false;

-- The author's drafts and scheduled posts.
create index if not exists posts_unpublished_idx
  on public.posts (user_id, created_at desc)
  where is_draft;

-- Scheduled posts whose mentions are still to be sent.
create index if not exists posts_notify_pending_idx
  on public.posts (created_at)
  where notify_pending;

-- Hashtag search: published posts only.
create or replace function public.search_hashtags(p_prefix text, p_limit integer default 10)
returns table (tag text, post_count bigint)
language sql
stable
set search_path = ''
as $$
  select h.tag, count(*) as post_count
  from public.posts p
  cross join lateral unnest(p.hashtags) as h(tag)
  where p.visibility = 'public'
    and not p.is_draft
    and p.created_at <= now()
    and starts_with(h.tag, lower(coalesce(p_prefix, '')))
  group by h.tag
  order by count(*) desc, h.tag
  limit least(greatest(coalesce(p_limit, 10), 1), 20);
$$;

revoke all on function public.search_hashtags(text, integer) from public, anon, authenticated;
grant execute on function public.search_hashtags(text, integer) to service_role;

notify pgrst, 'reload schema';
