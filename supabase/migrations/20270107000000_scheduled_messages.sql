-- ============================================================
-- SCHEDULED MESSAGES
--
-- A text message written now and sent later, at a time the
-- sender picks. Until then only the sender sees it, and can
-- cancel it or send it at once.
--
-- - When its time comes the server moves it into messages, as
--   if the sender had pressed Send then: the others see it,
--   get a notification, and its @mentions work.
-- - It goes away with its chat or its sender.
-- - Only the server (service role) reads or writes this table:
--   the app checks who wrote each one.
--
-- Until this is run, scheduling answers with an error and
-- nothing else in the app changes.
--
-- Safe to run more than once.
-- ============================================================

create table if not exists public.scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id text not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references auth.users (id) on delete cascade,
  content text not null check (char_length(btrim(content)) between 1 and 4000),
  send_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- The server looks for the ones whose time has come.
create index if not exists scheduled_messages_send_at_idx
  on public.scheduled_messages (send_at);

-- A sender's list in one chat.
create index if not exists scheduled_messages_conversation_sender_idx
  on public.scheduled_messages (conversation_id, sender_id, send_at);

-- No policies: nobody but the service role gets in.
alter table public.scheduled_messages enable row level security;
revoke all on public.scheduled_messages from public, anon, authenticated;
-- New tables don't reach the server's role by themselves: grant it.
grant select, insert, update, delete on public.scheduled_messages to service_role;
