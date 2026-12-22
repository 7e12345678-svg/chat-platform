-- ============================================================
-- SHARED RATE LIMITS
--
-- The app counts requests in each server's memory. On Vercel
-- there are many servers, and a new one starts with empty
-- counters, so a limit like "5 SMS codes an hour" could be
-- passed by spreading requests across servers.
--
-- For the limits that guard against guessing or cost money
-- (password, two-factor codes, SMS codes, the AI chat) the
-- server also asks this database counter, which every server
-- shares. Busy limits (messages, call signals) stay in memory.
--
-- - Keys arrive hashed (SHA-256): no phone numbers or IP
--   addresses are stored.
-- - Only the server (service role) may call the function or
--   see the table.
-- - UNLOGGED: faster writes; after a database crash the counts
--   start again from zero, which is fine for rate limits.
--
-- Until this is run, the app keeps working with the memory
-- counters alone.
--
-- Safe to run more than once.
-- ============================================================


-- ============================================================
-- 1. THE HITS
-- ============================================================

create unlogged table if not exists public.rate_limit_hits (
  key text not null,
  hit_at timestamptz not null default now()
);

create index if not exists rate_limit_hits_key_hit_at_idx
  on public.rate_limit_hits (key, hit_at);

-- No policies: nobody but the service role gets in.
alter table public.rate_limit_hits enable row level security;
revoke all on public.rate_limit_hits from public, anon, authenticated;


-- ============================================================
-- 2. RECORD ONE REQUEST
--
-- Returns 0 when the request may go ahead (and counts it),
-- otherwise the number of seconds to wait.
--
-- Sliding window, like the memory counters. The advisory lock
-- makes requests for the same key wait for each other, so two
-- at once can't both slip under the limit.
-- ============================================================

create or replace function public.hit_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window interval;
  v_count integer;
  v_oldest timestamptz;
begin
  if p_key is null or length(p_key) = 0 or length(p_key) > 200
     or p_limit is null or p_limit < 1
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'invalid rate limit arguments' using errcode = '22023';
  end if;

  v_window := make_interval(secs => p_window_seconds);

  perform pg_advisory_xact_lock(hashtextextended('rate_limit:' || p_key, 0));

  delete from public.rate_limit_hits
  where key = p_key
    and hit_at <= now() - v_window;

  select count(*), min(hit_at)
  into v_count, v_oldest
  from public.rate_limit_hits
  where key = p_key;

  if v_count >= p_limit then
    return greatest(1, ceil(extract(epoch from (v_oldest + v_window - now())))::integer);
  end if;

  insert into public.rate_limit_hits (key) values (p_key);

  -- Now and then, drop keys nobody used for a day (the longest
  -- window allowed above), so the table can't grow forever.
  if random() < 0.01 then
    delete from public.rate_limit_hits where hit_at < now() - interval '1 day';
  end if;

  return 0;
end;
$$;

revoke all on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;
