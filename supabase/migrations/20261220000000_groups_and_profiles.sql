-- ============================================================
-- GROUP CHATS + PROFILE / ONLINE STATUS
-- ============================================================
--
-- Run this whole file once in the Supabase SQL Editor, after
-- 20261219000000_private_messenger.sql. It is safe to run again.
--
-- 1. conversation_members.role  (owner / member) for groups
-- 2. profiles.last_seen_at      for "last seen 5 min ago"
-- 3. avatars storage bucket     (public read, uploads go through
--                                the API with the service role)
-- 4. realtime for conversation_members, so a user who is added
--    to a group sees it immediately
-- ============================================================


-- ------------------------------------------------------------
-- 1. MEMBER ROLES
-- ------------------------------------------------------------

alter table public.conversation_members
  add column if not exists role text not null default 'member';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'conversation_members_role_check'
      and conrelid = 'public.conversation_members'::regclass
  ) then
    alter table public.conversation_members
      add constraint conversation_members_role_check
      check (role in ('owner', 'member'));
  end if;
end;
$$;


-- ------------------------------------------------------------
-- 2. LAST SEEN
-- ------------------------------------------------------------

alter table public.profiles
  add column if not exists last_seen_at timestamptz;


-- ------------------------------------------------------------
-- 3. AVATARS BUCKET
--    Public read (avatars are shown to every signed-in user).
--    No insert/update policies: only the API (service role)
--    uploads, after checking the file type and size.
-- ------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;


-- ------------------------------------------------------------
-- 4. REALTIME FOR MEMBERSHIPS
--    RLS (conversation_members_select_member) limits each user
--    to rows of conversations they belong to.
-- ------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'conversation_members'
     ) then
    alter publication supabase_realtime add table public.conversation_members;
  end if;
end;
$$;


-- ------------------------------------------------------------
-- 5. REFRESH THE API SCHEMA CACHE
-- ------------------------------------------------------------

notify pgrst, 'reload schema';
