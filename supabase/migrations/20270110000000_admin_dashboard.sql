-- ============================================================
-- ADMIN DASHBOARD
--
-- admin_dashboard(): the numbers on /admin/dashboard. They are
-- counted here, so nobody's messages or names leave the
-- database for it.
--
-- Only what people did counts: not what the AI friend wrote, not
-- the app's own lines ("changed the theme"), and not the rows
-- old tests left behind (their sender isn't an account).
--
-- It runs as its owner, because sign-up dates are in auth.users,
-- which the server's role may not read. It gives out only counts,
-- and only to the server.
--
-- Safe to run again. Run it in the Supabase SQL Editor.
-- ============================================================

-- Messages are stored in the order they are sent, so a tiny BRIN
-- index is enough to skip everything older than the period.
create index if not exists messages_created_brin_idx
  on public.messages using brin (created_at);

create or replace function public.admin_dashboard(p_days integer, p_time_zone text default 'UTC')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- Keep in sync with COMPANION_ID in apps/web/src/lib/companion/shared.ts
  c_companion constant uuid := '6f0d2c1e-9b57-4e3a-a41c-2d7e5a90c3b8';
  c_account_id constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_days constant integer := least(greatest(coalesce(p_days, 30), 1), 366);
  v_zone text := coalesce(p_time_zone, 'UTC');
  v_local_now timestamp;
  v_today date;
  v_start timestamptz;
  v_before timestamptz;
  v_before_end timestamptz;
  v_database_bytes bigint;
  v_file_bytes bigint;
  v_result jsonb;
begin
  begin
    v_local_now := now() at time zone v_zone;
  exception when invalid_parameter_value then
    v_zone := 'UTC';
    v_local_now := now() at time zone v_zone;
  end;

  -- The period: v_days days in the admin's time zone, today last.
  -- It is compared with the same stretch of time just before it,
  -- up to this time of day: an unfinished today isn't a drop.
  v_today := v_local_now::date;
  v_start := (v_today - (v_days - 1))::timestamp at time zone v_zone;
  v_before := (v_today - (2 * v_days - 1))::timestamp at time zone v_zone;
  v_before_end := (v_local_now - make_interval(days => v_days)) at time zone v_zone;

  -- Room taken, counted the way Supabase counts it.
  select sum(pg_database_size(d.oid))::bigint into v_database_bytes
  from pg_database d
  where has_database_privilege(d.oid, 'connect');

  -- The rest of the dashboard doesn't depend on reading the files.
  begin
    select coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint into v_file_bytes from storage.objects o;
  exception when insufficient_privilege or undefined_table then
    v_file_bytes := null;
  end;

  with sent as (
    select
      m.sender_id,
      m.created_at >= v_start as in_period,
      (m.created_at at time zone v_zone)::date as day,
      m.call_info ->> 'status' as call_status,
      case
        when m.call_info is not null then 'call'
        when m.deleted_at is not null then 'deleted'
        when m.has_poll then 'poll'
        when m.sticker is not null then 'sticker'
        when m.gif_url is not null then 'gif'
        when m.location is not null then 'location'
        when m.voice_duration_ms is not null then 'voice'
        when m.file_type like 'video/%' then 'video'
        when m.image_url is not null then 'photo'
        when m.file_path is not null then 'file'
        else 'text'
      end as kind
    from public.messages m
    where m.created_at >= v_before
      and (m.created_at >= v_start or m.created_at < v_before_end)
      and m.sender_id ~ c_account_id
      and m.sender_id <> c_companion::text
      and (m.call_info is null or m.call_info ? 'callId')
  ),
  joined as (
    -- The day they signed up. Their profile can be much younger:
    -- the first ones were made for accounts that already existed.
    select
      u.created_at >= v_start as in_period,
      (u.created_at at time zone v_zone)::date as day
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.id <> c_companion
      and u.created_at >= v_before
      and (u.created_at >= v_start or u.created_at < v_before_end)
  ),
  published as (
    select p.created_at >= v_start as in_period
    from public.posts p
    where not p.is_draft
      and p.created_at >= v_before
      and (p.created_at >= v_start or p.created_at < v_before_end)
  ),
  sent_by_day as (
    select s.day, count(*) as messages, count(distinct s.sender_id) as people
    from sent s
    where s.in_period and s.kind <> 'call'
    group by s.day
  ),
  joined_by_day as (
    select j.day, count(*) as accounts from joined j where j.in_period group by j.day
  )
  select jsonb_build_object(
    'now', (
      select jsonb_build_object(
        'accounts', count(*),
        -- Open apps say so once a minute.
        'online', count(*) filter (where p.last_seen_at > now() - interval '2 minutes'),
        'openedToday', count(*) filter (where p.last_seen_at >= v_today::timestamp at time zone v_zone),
        'openedMonth', count(*) filter (where p.last_seen_at > now() - interval '30 days'),
        'openReports', (select count(*) from public.reports r where r.status = 'open'),
        'databaseBytes', v_database_bytes,
        'fileBytes', v_file_bytes
      )
      from public.profiles p
      where p.id <> c_companion
    ),
    'period', (
      select jsonb_build_object(
        'messages', jsonb_build_object(
          'now', count(*) filter (where s.in_period and s.kind <> 'call'),
          'before', count(*) filter (where not s.in_period and s.kind <> 'call')
        ),
        'people', jsonb_build_object(
          'now', count(distinct s.sender_id) filter (where s.in_period and s.kind <> 'call'),
          'before', count(distinct s.sender_id) filter (where not s.in_period and s.kind <> 'call')
        ),
        'calls', jsonb_build_object(
          'now', count(*) filter (where s.in_period and s.kind = 'call'),
          'before', count(*) filter (where not s.in_period and s.kind = 'call')
        ),
        'answeredCalls', jsonb_build_object(
          'now', count(*) filter (where s.in_period and s.kind = 'call' and s.call_status in ('ended', 'ongoing')),
          'before', count(*) filter (where not s.in_period and s.kind = 'call' and s.call_status in ('ended', 'ongoing'))
        ),
        'accounts', (
          select jsonb_build_object('now', count(*) filter (where j.in_period), 'before', count(*) filter (where not j.in_period))
          from joined j
        ),
        'posts', (
          select jsonb_build_object('now', count(*) filter (where p.in_period), 'before', count(*) filter (where not p.in_period))
          from published p
        )
      )
      from sent s
    ),
    'days', (
      select jsonb_agg(
        jsonb_build_object(
          'day', to_char(d.day, 'YYYY-MM-DD'),
          'messages', coalesce(s.messages, 0),
          'people', coalesce(s.people, 0),
          'accounts', coalesce(j.accounts, 0)
        )
        order by d.day
      )
      from (select v_today - ago as day from generate_series(0, v_days - 1) ago) d
      left join sent_by_day s on s.day = d.day
      left join joined_by_day j on j.day = d.day
    ),
    'kinds', (
      select coalesce(jsonb_agg(jsonb_build_object('kind', k.kind, 'count', k.count) order by k.count desc, k.kind), '[]'::jsonb)
      from (select s.kind, count(*) as count from sent s where s.in_period and s.kind <> 'call' group by s.kind) k
    )
  )
  into v_result;

  return v_result;
end;
$$;

-- The app's server only.
revoke all on function public.admin_dashboard(integer, text) from public, anon, authenticated;
grant execute on function public.admin_dashboard(integer, text) to service_role;

notify pgrst, 'reload schema';
