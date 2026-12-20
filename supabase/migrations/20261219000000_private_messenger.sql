-- ============================================================
-- Messdisgram: Private Messenger upgrade
-- ============================================================
--
-- Run once in the Supabase dashboard → SQL Editor.
-- The script is idempotent: running it again is safe.
--
-- What it does:
--   1. profiles table (username, display name, avatar) + trigger
--      that creates a profile for every new auth user, and a
--      backfill for existing users.
--   2. conversations.kind / direct_key so a one-to-one
--      conversation between two users is created only once.
--   3. conversations.updated_at bumps on every new message
--      (used to sort the conversation list by recent activity).
--   4. Row Level Security: a signed-in user can only read
--      conversations, members, messages and reactions of
--      conversations they belong to. All writes go through the
--      Next.js API (service role), so browsers get SELECT only.
--   5. Realtime publication for messages / reactions.
--
-- IMPORTANT: step 4 DROPS every existing RLS policy on
-- profiles, conversations, conversation_members, messages and
-- message_reactions and replaces them with the policies below.
-- ============================================================


-- ============================================================
-- 1. PROFILES
-- ============================================================

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique
    check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null
    check (char_length(btrim(display_name)) between 1 and 50),
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists profiles_display_name_lower_idx
  on public.profiles (lower(display_name));


-- Build a valid, unused username from any text (email prefix,
-- requested username, ...). Adds a numeric suffix when taken.
create or replace function public.generate_unique_username(base text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned text;
  candidate text;
  attempt int := 0;
begin
  cleaned := regexp_replace(lower(coalesce(base, '')), '[^a-z0-9_]', '_', 'g');
  cleaned := left(btrim(cleaned, '_'), 15);

  if cleaned = '' then
    cleaned := 'user';
  elsif char_length(cleaned) < 3 then
    cleaned := rpad(cleaned, 3, '0');
  end if;

  candidate := cleaned;

  while exists (select 1 from public.profiles p where p.username = candidate) loop
    attempt := attempt + 1;
    candidate := left(cleaned, 15) || '_' || (floor(random() * 9000) + 1000)::int;

    if attempt > 20 then
      candidate := 'user_' || left(replace(gen_random_uuid()::text, '-', ''), 12);
      exit;
    end if;
  end loop;

  return candidate;
end;
$$;


-- Create a profile for every new auth user.
-- Uses raw_user_meta_data.username / display_name sent by
-- /api/auth/signup when present.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  email_prefix text := split_part(coalesce(new.email, ''), '@', 1);
  requested_username text := lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  requested_display_name text := btrim(coalesce(new.raw_user_meta_data ->> 'display_name', ''));
  final_username text;
begin
  if requested_username ~ '^[a-z0-9_]{3,20}$'
     and not exists (select 1 from public.profiles p where p.username = requested_username) then
    final_username := requested_username;
  else
    final_username := public.generate_unique_username(
      coalesce(nullif(requested_username, ''), email_prefix)
    );
  end if;

  begin
    insert into public.profiles (id, username, display_name)
    values (
      new.id,
      final_username,
      left(coalesce(nullif(requested_display_name, ''), nullif(email_prefix, ''), final_username), 50)
    )
    on conflict (id) do nothing;
  exception when unique_violation then
    -- Someone took the username between the check and the insert:
    -- never block the signup, fall back to a generated username.
    insert into public.profiles (id, username, display_name)
    values (
      new.id,
      public.generate_unique_username(final_username),
      left(coalesce(nullif(requested_display_name, ''), nullif(email_prefix, ''), final_username), 50)
    )
    on conflict (id) do nothing;
  end;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- Backfill profiles for users that already exist.
do $$
declare
  u record;
  prefix text;
begin
  for u in
    select au.id, au.email
    from auth.users au
    where not exists (select 1 from public.profiles p where p.id = au.id)
    order by au.created_at
  loop
    prefix := split_part(coalesce(u.email, ''), '@', 1);

    insert into public.profiles (id, username, display_name)
    values (
      u.id,
      public.generate_unique_username(prefix),
      left(coalesce(nullif(prefix, ''), 'User'), 50)
    )
    on conflict (id) do nothing;
  end loop;
end;
$$;


-- ============================================================
-- 2. CONVERSATIONS: kind + direct_key
-- ============================================================
-- Existing rows become 'group' (legacy named rooms).
-- New one-to-one conversations are inserted with kind = 'direct'
-- and direct_key = '<smaller user id>:<larger user id>'.

alter table public.conversations
  add column if not exists kind text not null default 'group';

alter table public.conversations
  add column if not exists direct_key text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'conversations_kind_check'
      and conrelid = 'public.conversations'::regclass
  ) then
    alter table public.conversations
      add constraint conversations_kind_check
      check (kind in ('direct', 'group'));
  end if;
end;
$$;

create unique index if not exists conversations_direct_key_key
  on public.conversations (direct_key)
  where direct_key is not null;

create index if not exists conversation_members_user_id_idx
  on public.conversation_members (user_id);

create index if not exists messages_conversation_created_idx
  on public.messages (conversation_id, created_at);


-- ============================================================
-- 3. BUMP conversations.updated_at ON NEW MESSAGE
-- ============================================================

create or replace function public.touch_conversation_on_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations
  set updated_at = coalesce(new.created_at, now())
  where id = new.conversation_id;

  return new;
end;
$$;

drop trigger if exists on_message_created_touch_conversation on public.messages;

create trigger on_message_created_touch_conversation
  after insert on public.messages
  for each row execute function public.touch_conversation_on_message();


-- ============================================================
-- 4. ROW LEVEL SECURITY
-- ============================================================

-- Membership check used by the policies. SECURITY DEFINER avoids
-- infinite recursion when conversation_members checks itself.
create or replace function public.is_conversation_member(p_conversation_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversation_members m
    where m.conversation_id = p_conversation_id
      and m.user_id = (select auth.uid())::text
  );
$$;

revoke all on function public.is_conversation_member(text) from public, anon;
grant execute on function public.is_conversation_member(text) to authenticated;

-- Drop every existing policy on the chat tables.
do $$
declare
  pol record;
begin
  for pol in
    select policyname, tablename
    from pg_policies
    where schemaname = 'public'
      and tablename in (
        'profiles',
        'conversations',
        'conversation_members',
        'messages',
        'message_reactions'
      )
  loop
    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end;
$$;

alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.message_reactions enable row level security;

-- Browsers (anon / authenticated) may only read. Writes go
-- through the Next.js API, which uses the service role.
revoke all on public.profiles, public.conversations, public.conversation_members,
  public.messages, public.message_reactions from anon;

revoke insert, update, delete on public.profiles, public.conversations,
  public.conversation_members, public.messages, public.message_reactions from authenticated;

grant select on public.profiles, public.conversations, public.conversation_members,
  public.messages, public.message_reactions to authenticated;

grant update (display_name, avatar_url) on public.profiles to authenticated;

-- The Next.js API uses the service role. This project does not
-- grant new tables to service_role by default, so grant explicitly.
grant select, insert, update, delete on public.profiles, public.conversations,
  public.conversation_members, public.messages, public.message_reactions to service_role;

-- profiles: public fields are readable by signed-in users
-- (needed for user search); only the owner may edit.
create policy "profiles_select_authenticated"
  on public.profiles for select
  to authenticated
  using (true);

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "conversations_select_member"
  on public.conversations for select
  to authenticated
  using (public.is_conversation_member(id));

create policy "conversation_members_select_member"
  on public.conversation_members for select
  to authenticated
  using (public.is_conversation_member(conversation_id));

create policy "messages_select_member"
  on public.messages for select
  to authenticated
  using (public.is_conversation_member(conversation_id));

create policy "message_reactions_select_member"
  on public.message_reactions for select
  to authenticated
  using (
    exists (
      select 1
      from public.messages msg
      where msg.id = message_reactions.message_id
        and public.is_conversation_member(msg.conversation_id)
    )
  );


-- ============================================================
-- 5. REALTIME
-- ============================================================
-- Realtime respects the SELECT policies above, so each user
-- only receives changes from their own conversations.

do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['messages', 'message_reactions'] loop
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

-- Needed so DELETE events on message_reactions include message_id.
alter table public.message_reactions replica identity full;


-- ============================================================
-- 6. Reload the API schema cache so new tables/columns are visible.
-- ============================================================

notify pgrst, 'reload schema';
