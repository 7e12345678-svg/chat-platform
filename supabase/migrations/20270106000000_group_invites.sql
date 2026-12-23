-- ============================================================
-- GROUP INVITE LINKS
--
-- A group's owner can make a link (and its QR code): anyone
-- signed in who opens it can join the group, until the owner
-- makes a new link or turns it off.
--
-- - One link per group: making a new one replaces the old,
--   so the old link stops working.
-- - The code is random (96 bits), so links can't be guessed;
--   the app also limits how many codes a person may try.
-- - Only the server (service role) reads or writes this table:
--   the app checks who is the owner before it changes a link.
--
-- Until this is run, the invite link buttons answer with an
-- error and nothing else in the app changes.
--
-- Safe to run more than once.
-- ============================================================

create table if not exists public.group_invites (
  conversation_id text primary key references public.conversations (id) on delete cascade,
  code text not null unique check (code ~ '^[A-Za-z0-9_-]{16}$'),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- No policies: nobody but the service role gets in.
alter table public.group_invites enable row level security;
revoke all on public.group_invites from public, anon, authenticated;
-- New tables don't reach the server's role by themselves: grant it.
grant select, insert, update, delete on public.group_invites to service_role;
