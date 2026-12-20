-- ============================================================
-- MESSAGE FEATURES + UNREAD + FRIENDS/BLOCK + CALLS
-- ============================================================
--
-- Run this whole file once in the Supabase SQL Editor, after
-- 20261220000000_groups_and_profiles.sql. Safe to run again.
--
-- 1. messages: soft delete, replies, file attachments
--    + private "message-files" bucket
-- 2. unread counts: conversation_members.last_read_at and
--    get_conversation_overview() (unread + last message)
-- 3. friends (friend_requests), blocks, message privacy
-- 4. call_signals: WebRTC signalling for 1:1 calls
-- ============================================================


-- ============================================================
-- 1. MESSAGES
-- ============================================================

alter table public.messages add column if not exists deleted_at timestamptz;

alter table public.messages
  add column if not exists reply_to_id uuid
  references public.messages (id) on delete set null;

alter table public.messages add column if not exists file_path text;
alter table public.messages add column if not exists file_name text;
alter table public.messages add column if not exists file_size bigint;
alter table public.messages add column if not exists file_type text;

-- Private bucket: files are served through short-lived signed
-- URLs created by the API after a membership check.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'message-files',
  'message-files',
  false,
  10485760,
  array[
    'application/pdf',
    'text/plain',
    'text/csv',
    'application/zip',
    'application/x-zip-compressed',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'audio/mpeg',
    'audio/mp4',
    'audio/wav',
    'audio/webm',
    'video/mp4',
    'video/webm'
  ]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;


-- ============================================================
-- 2. UNREAD COUNTS
-- ============================================================

alter table public.conversation_members
  add column if not exists last_read_at timestamptz;

-- Existing members: treat everything up to now as read, so
-- nobody suddenly sees hundreds of old "unread" messages.
update public.conversation_members
set last_read_at = now()
where last_read_at is null;

alter table public.conversation_members
  alter column last_read_at set default now();

-- One row per conversation of p_user_id: unread count (messages
-- from others after last_read_at) and the latest message.
-- Only the API (service role) may call it.
create or replace function public.get_conversation_overview(p_user_id text)
returns table (
  conversation_id text,
  unread_count integer,
  last_message_id uuid,
  last_message_content text,
  last_message_sender_id text,
  last_message_at timestamptz,
  last_message_has_image boolean,
  last_message_file_name text,
  last_message_deleted boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    m.conversation_id,
    (
      select count(*)::integer
      from public.messages msg
      where msg.conversation_id = m.conversation_id
        and msg.sender_id <> p_user_id
        and msg.deleted_at is null
        and msg.created_at > coalesce(m.last_read_at, '-infinity'::timestamptz)
    ) as unread_count,
    last_msg.id,
    last_msg.content,
    last_msg.sender_id,
    last_msg.created_at,
    last_msg.image_url is not null,
    last_msg.file_name,
    last_msg.deleted_at is not null
  from public.conversation_members m
  left join lateral (
    select msg.*
    from public.messages msg
    where msg.conversation_id = m.conversation_id
    order by msg.created_at desc
    limit 1
  ) last_msg on true
  where m.user_id = p_user_id;
$$;

revoke all on function public.get_conversation_overview(text) from public, anon, authenticated;
grant execute on function public.get_conversation_overview(text) to service_role;


-- ============================================================
-- 3. FRIENDS, BLOCKS, MESSAGE PRIVACY
-- ============================================================

-- "Who can start a 1:1 chat with me": everyone or friends only.
alter table public.profiles
  add column if not exists message_privacy text not null default 'everyone';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_message_privacy_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_message_privacy_check
      check (message_privacy in ('everyone', 'friends'));
  end if;
end;
$$;

-- One row per pair of users. Pending = request sent,
-- accepted = friends. Declining / unfriending deletes the row.
create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  addressee_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (requester_id <> addressee_id)
);

create unique index if not exists friend_requests_pair_key
  on public.friend_requests (
    least(requester_id, addressee_id),
    greatest(requester_id, addressee_id)
  );

create index if not exists friend_requests_addressee_idx
  on public.friend_requests (addressee_id);

create table if not exists public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create index if not exists blocks_blocked_idx on public.blocks (blocked_id);


-- ============================================================
-- 4. CALL SIGNALS (WebRTC offer / answer / ICE / hang-up)
-- ============================================================
-- Inserted only by the API (membership + block checks). The
-- callee receives them through Realtime (RLS: to_user_id).

create table if not exists public.call_signals (
  id uuid primary key default gen_random_uuid(),
  conversation_id text not null references public.conversations (id) on delete cascade,
  call_id uuid not null,
  from_user_id uuid not null references public.profiles (id) on delete cascade,
  to_user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null
    check (kind in ('offer', 'answer', 'ice', 'end', 'decline', 'busy')),
  payload jsonb,
  created_at timestamptz not null default now()
);

create index if not exists call_signals_to_user_idx
  on public.call_signals (to_user_id, created_at);


-- ============================================================
-- 5. ROW LEVEL SECURITY + GRANTS for the new tables
-- ============================================================

alter table public.friend_requests enable row level security;
alter table public.blocks enable row level security;
alter table public.call_signals enable row level security;

revoke all on public.friend_requests, public.blocks, public.call_signals from anon;
revoke insert, update, delete on public.friend_requests, public.blocks, public.call_signals from authenticated;
grant select on public.friend_requests, public.blocks, public.call_signals to authenticated;
grant select, insert, update, delete on public.friend_requests, public.blocks, public.call_signals to service_role;

drop policy if exists "friend_requests_select_own" on public.friend_requests;
create policy "friend_requests_select_own"
  on public.friend_requests for select
  to authenticated
  using ((select auth.uid()) in (requester_id, addressee_id));

drop policy if exists "blocks_select_own" on public.blocks;
create policy "blocks_select_own"
  on public.blocks for select
  to authenticated
  using (blocker_id = (select auth.uid()));

drop policy if exists "call_signals_select_recipient" on public.call_signals;
create policy "call_signals_select_recipient"
  on public.call_signals for select
  to authenticated
  using (to_user_id = (select auth.uid()));


-- ============================================================
-- 6. REALTIME
-- ============================================================

do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['friend_requests', 'call_signals'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end;
$$;


notify pgrst, 'reload schema';
