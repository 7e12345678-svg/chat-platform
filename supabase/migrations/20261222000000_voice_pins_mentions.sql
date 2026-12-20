-- ============================================================
-- VOICE MESSAGES + PINS + FORWARD + MENTIONS
-- ============================================================
-- 1. messages: voice_duration_ms, forwarded, pinned_at /
--    pinned_by, mentions
-- 2. message-files bucket: also accept audio/ogg (Firefox
--    records voice messages as Ogg/Opus)
-- 3. get_conversation_overview: + unread_mentions and
--    last_message_is_voice
--
-- "Seen by" in groups uses conversation_members.last_read_at
-- (previous migration) and needs no schema change.
-- Safe to run more than once.
-- ============================================================


-- ============================================================
-- 1. MESSAGES
-- ============================================================

-- Set only for recorded voice messages (an audio file).
alter table public.messages
  add column if not exists voice_duration_ms integer;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'messages_voice_duration_check'
      and conrelid = 'public.messages'::regclass
  ) then
    alter table public.messages
      add constraint messages_voice_duration_check
      check (voice_duration_ms is null or voice_duration_ms between 0 and 600000);
  end if;
end;
$$;

-- A copy of another message (shown as "Forwarded").
alter table public.messages
  add column if not exists forwarded boolean not null default false;

-- Pinned to the top of the conversation.
alter table public.messages add column if not exists pinned_at timestamptz;

alter table public.messages
  add column if not exists pinned_by uuid
  references public.profiles (id) on delete set null;

create index if not exists messages_pinned_idx
  on public.messages (conversation_id, pinned_at desc)
  where pinned_at is not null;

-- User ids mentioned with @username (members only, set by the API).
alter table public.messages
  add column if not exists mentions text[] not null default '{}';

create index if not exists messages_mentions_idx
  on public.messages using gin (mentions);


-- ============================================================
-- 2. STORAGE: voice recordings from every browser
-- ============================================================

update storage.buckets
set allowed_mime_types = array[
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
  'audio/ogg',
  'video/mp4',
  'video/webm'
]
where id = 'message-files';


-- ============================================================
-- 3. CONVERSATION OVERVIEW (+ mentions, + voice)
-- ============================================================
-- The return type changes, so the function is recreated.

drop function if exists public.get_conversation_overview(text);

create function public.get_conversation_overview(p_user_id text)
returns table (
  conversation_id text,
  unread_count integer,
  unread_mentions integer,
  last_message_id uuid,
  last_message_content text,
  last_message_sender_id text,
  last_message_at timestamptz,
  last_message_has_image boolean,
  last_message_file_name text,
  last_message_deleted boolean,
  last_message_is_voice boolean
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
    (
      select count(*)::integer
      from public.messages msg
      where msg.conversation_id = m.conversation_id
        and msg.sender_id <> p_user_id
        and msg.deleted_at is null
        and msg.mentions @> array[p_user_id]
        and msg.created_at > coalesce(m.last_read_at, '-infinity'::timestamptz)
    ) as unread_mentions,
    last_msg.id,
    last_msg.content,
    last_msg.sender_id,
    last_msg.created_at,
    last_msg.image_url is not null,
    last_msg.file_name,
    last_msg.deleted_at is not null,
    last_msg.voice_duration_ms is not null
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


notify pgrst, 'reload schema';
