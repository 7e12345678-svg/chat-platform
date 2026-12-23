-- ============================================================
-- KEPT TRANSLATIONS AND AUTO-TRANSLATE
--
-- 1. message_translations: Claude translates a message once per
--    language and the translation is kept, so opening the chat
--    again, or someone else asking for the same language, costs
--    nothing.
--    - source_hash is the SHA-256 of the text it was made from:
--      a translation of older text doesn't count.
--    - When a message's text changes (edited, or deleted for
--      everyone) its translations are thrown away, so a deleted
--      message leaves no text behind in any language.
--    - They go away with their message.
-- 2. chat_translation_settings: auto-translate in one chat, for
--    one person only: messages from the others show in
--    to_language. from_language is a hint about what they write
--    (null: any language). No row: auto-translate is off.
--    It goes away with its chat or its person.
--
-- Only the server (service role) reads or writes these tables:
-- the app checks who is in each chat.
--
-- Until this is run, translations aren't kept (each one asks
-- Claude again) and auto-translate can't be turned on; nothing
-- else in the app changes.
--
-- Safe to run more than once.
-- ============================================================

create table if not exists public.message_translations (
  message_id uuid not null references public.messages (id) on delete cascade,
  language text not null check (language in ('km', 'en', 'fr', 'es', 'pt-BR')),
  source_hash text not null check (char_length(source_hash) = 64),
  content text not null check (char_length(content) between 1 and 8000),
  created_at timestamptz not null default now(),
  primary key (message_id, language)
);

-- No policies: nobody but the service role gets in.
alter table public.message_translations enable row level security;
revoke all on public.message_translations from public, anon, authenticated;
-- New tables don't reach the server's role by themselves: grant it.
grant select, insert, update, delete on public.message_translations to service_role;

-- The text changed: its translations no longer say what it says.
-- Runs as the table owner, so whoever may change the message
-- (the server, or its sender) can also clear them.
create or replace function public.forget_message_translations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.message_translations where message_id = new.id;
  return new;
end;
$$;

revoke all on function public.forget_message_translations() from public, anon, authenticated;

drop trigger if exists messages_forget_translations on public.messages;
create trigger messages_forget_translations
  after update of content on public.messages
  for each row
  when (old.content is distinct from new.content)
  execute function public.forget_message_translations();

create table if not exists public.chat_translation_settings (
  user_id uuid not null references auth.users (id) on delete cascade,
  conversation_id text not null references public.conversations (id) on delete cascade,
  from_language text check (from_language in ('km', 'en', 'fr', 'es', 'pt-BR')),
  to_language text not null check (to_language in ('km', 'en', 'fr', 'es', 'pt-BR')),
  updated_at timestamptz not null default now(),
  primary key (user_id, conversation_id),
  check (from_language is distinct from to_language)
);

-- No policies: nobody but the service role gets in.
alter table public.chat_translation_settings enable row level security;
revoke all on public.chat_translation_settings from public, anon, authenticated;
grant select, insert, update, delete on public.chat_translation_settings to service_role;
