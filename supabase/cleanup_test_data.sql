-- ============================================================
-- OPTIONAL: remove data left behind by the API integration tests
-- ============================================================
--
-- The route tests in apps/web create conversations such as
-- "edit-1790562082786", "read-own-…", "image-message-…" and
-- "tdd-…" in the real Supabase project, and older versions also wrote
-- "TDD message …" rows into real chats like "sopheak".
-- (Since 2026-12-19 the tests use a throwaway conversation and delete it.)
--
-- Step 1: run the SELECT and check the list.
-- Step 2: only if it looks right, run the DELETE.
--   messages / members / reactions are removed by ON DELETE CASCADE
--   if your foreign keys use it; otherwise they are deleted first.
-- ============================================================

-- Step 1: preview
-- 1a. Fake "TDD message …" rows the tests used to write into real chats
--     such as "sopheak" (sender "test-user-id" is not a real user).
select conversation_id, count(*)
from public.messages
where sender_id = 'test-user-id'
group by conversation_id
order by count(*) desc;

-- 1b. Conversations created by the tests
select id, name, created_at
from public.conversations
where id ~ '^(edit|read-own|image-message|tdd)-[0-9]+$'
order by created_at;

-- Step 2: delete (uncomment to run)
-- begin;
--
-- delete from public.message_reactions
-- where message_id in (
--   select id from public.messages where sender_id = 'test-user-id'
-- );
--
-- delete from public.messages
-- where sender_id = 'test-user-id';
--
-- delete from public.message_reactions
-- where message_id in (
--   select id from public.messages
--   where conversation_id ~ '^(edit|read-own|image-message|tdd)-[0-9]+$'
-- );
--
-- delete from public.messages
-- where conversation_id ~ '^(edit|read-own|image-message|tdd)-[0-9]+$';
--
-- delete from public.conversation_members
-- where conversation_id ~ '^(edit|read-own|image-message|tdd)-[0-9]+$';
--
-- delete from public.conversations
-- where id ~ '^(edit|read-own|image-message|tdd)-[0-9]+$';
--
-- commit;
