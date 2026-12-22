-- ============================================================
-- CHAT THEMES (docs/superpowers/specs/2026-12-22-chat-themes-design.md)
--
-- 1. conversations: theme, theme_accent, theme_background_path
--    (one look per chat, seen by every member)
-- 2. A theme change is announced by a message whose call_info
--    is {"event": "theme", "theme": ...}. Such event lines:
--    - are not unread (get_conversation_overview)
--    - are not the chat's "last message" in the list
--    - don't move the chat to the top (touch trigger)
--
-- The background photo lives in the private "message-images"
-- bucket under <conversation id>/theme/; the app hands it out
-- with signed URLs to members only. No bucket change needed.
--
-- Safe to run more than once.
-- ============================================================


-- ============================================================
-- 1. CONVERSATIONS
-- ============================================================

alter table public.conversations
  add column if not exists theme text,
  add column if not exists theme_accent text,
  add column if not exists theme_background_path text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'conversations_theme_check'
      and conrelid = 'public.conversations'::regclass
  ) then
    alter table public.conversations
      add constraint conversations_theme_check
      check (
        theme is null
        or theme in ('ocean', 'sunset', 'forest', 'berry', 'night', 'rose', 'gold', 'mint', 'photo')
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'conversations_theme_photo_check'
      and conrelid = 'public.conversations'::regclass
  ) then
    alter table public.conversations
      add constraint conversations_theme_photo_check
      check (theme = 'photo' or theme_background_path is null);
  end if;
end;
$$;


-- ============================================================
-- 2. EVENT LINES: not unread, not the last message
-- ============================================================

create or replace function public.get_conversation_overview(p_user_id text)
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
        and (msg.call_info ->> 'event') is null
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
      and (msg.call_info ->> 'event') is null
    order by msg.created_at desc
    limit 1
  ) last_msg on true
  where m.user_id = p_user_id;
$$;

revoke all on function public.get_conversation_overview(text) from public, anon, authenticated;
grant execute on function public.get_conversation_overview(text) to service_role;


-- ============================================================
-- 3. EVENT LINES: the chat keeps its place in the list
-- ============================================================

create or replace function public.touch_conversation_on_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.call_info ->> 'event') is not null then
    return new;
  end if;

  update public.conversations
  set updated_at = coalesce(new.created_at, now())
  where id = new.conversation_id;

  return new;
end;
$$;


notify pgrst, 'reload schema';
