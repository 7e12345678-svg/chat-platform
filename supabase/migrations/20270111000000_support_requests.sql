-- ============================================================
-- HELP & SUPPORT
--
-- support_requests: what people write to the admins from
-- Settings → Help & support, and the answer they get.
--
-- Only the app's server reads and writes it (it checks who is
-- asking). Deleted with the account.
--
-- Safe to run again. Run it in the Supabase SQL Editor.
-- ============================================================

create table if not exists public.support_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  topic text not null check (topic in ('bug', 'account', 'question', 'idea')),
  message text not null check (char_length(message) between 1 and 2000),
  -- the browser it was sent from, to find out what doesn't work
  user_agent text check (user_agent is null or char_length(user_agent) <= 300),
  status text not null default 'open' check (status in ('open', 'answered', 'closed')),
  reply text check (reply is null or char_length(reply) between 1 and 2000),
  replied_by uuid references public.profiles (id) on delete set null,
  replied_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists support_requests_user_idx
  on public.support_requests (user_id, created_at desc);
create index if not exists support_requests_status_idx
  on public.support_requests (status, created_at desc);

alter table public.support_requests enable row level security;

-- The app's server only.
revoke all on public.support_requests from public, anon, authenticated;
grant select, insert, update, delete on public.support_requests to service_role;

notify pgrst, 'reload schema';
