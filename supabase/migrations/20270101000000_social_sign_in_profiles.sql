-- ============================================================
-- PROFILES FOR GOOGLE / APPLE / PHONE SIGN-UPS
--
-- handle_new_user() only knew our own sign-up form (username,
-- display_name) and the email. Google and Apple send the name
-- as full_name / name; phone accounts have neither name nor
-- email. Use the real name when there is one. A phone number
-- is never used in the profile, which other users can see.
-- ============================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  email_prefix text := split_part(coalesce(new.email, ''), '@', 1);
  requested_username text := lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  requested_display_name text := coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
    ''
  );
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
