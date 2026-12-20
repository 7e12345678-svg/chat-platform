-- ============================================================
-- FEED SEARCH
--
-- 1. Fast caption search (ILIKE '%…%') with a trigram index.
-- 2. search_hashtags(prefix, limit): hashtags of public posts
--    that start with the prefix, most used first. An empty
--    prefix lists the most popular ones.
--    Called by the server (service role) only.
-- ============================================================

create extension if not exists pg_trgm with schema extensions;

create index if not exists posts_caption_trgm_idx
  on public.posts using gin (caption extensions.gin_trgm_ops);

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
    and starts_with(h.tag, lower(coalesce(p_prefix, '')))
  group by h.tag
  order by count(*) desc, h.tag
  limit least(greatest(coalesce(p_limit, 10), 1), 20);
$$;

revoke all on function public.search_hashtags(text, integer) from public, anon, authenticated;
grant execute on function public.search_hashtags(text, integer) to service_role;

notify pgrst, 'reload schema';
