-- =============================================================================
-- 021_restore_handle_new_user.sql
-- Automatically create a profiles row whenever a new Supabase Auth user is
-- created (dashboard "Add user", invite, or sign-up).
--
-- Why: the old handle_new_user trigger was dropped, so every new user had to be
-- inserted into profiles by hand. This brings it back with two safety rules:
--   * It can NEVER block user creation. Any error is caught, logged as a
--     WARNING (Supabase Dashboard -> Logs -> Postgres), and the user is still
--     created. You can then add the profile by hand as before.
--   * It never overwrites an existing profile (ON CONFLICT DO NOTHING).
--
-- Role: every new user starts as 'tech'. The only way to start with another
-- role is app_metadata.role ('senior_tech' or 'manager'), which only an admin /
-- service-role key can set. user_metadata is NOT trusted for the role, because
-- anyone signing up can put whatever they like there.
-- To promote someone afterwards:
--   update public.profiles set role = 'senior_tech' where id = '<user id>';
--
-- Name: user_metadata.full_name, then user_metadata.name, then the part of the
-- email before '@'.
--
-- Run in the Supabase SQL Editor. Safe to run more than once.
-- =============================================================================

-- 1) The function ---------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(new.raw_app_meta_data ->> 'role', 'tech');
  v_name text := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'New user'
  );
begin
  if v_role not in ('tech', 'senior_tech', 'manager') then
    v_role := 'tech';
  end if;

  begin
    -- jsonb_populate_record converts the role to whatever type profiles.role
    -- is (plain text or an enum), so this works with either setup.
    insert into public.profiles (id, full_name, role)
    select r.id, r.full_name, r.role
    from jsonb_populate_record(
      null::public.profiles,
      jsonb_build_object('id', new.id, 'full_name', v_name, 'role', v_role)
    ) as r
    on conflict (id) do nothing;
  exception when others then
    -- Never block sign-up. Log it and let the user be created without a profile.
    raise warning 'handle_new_user: could not create profile for % (%): % [%]',
      new.id, new.email, sqlerrm, sqlstate;
  end;

  return new;
end;
$$;

-- Only the trigger should call this, not API users.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- 2) The trigger ----------------------------------------------------------------
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3) Optional: give a profile to existing users who still have none ------------
-- Uncomment and run once if some Auth users were created without a profile.
-- They get role 'tech'; existing profiles are not touched.
--
-- insert into public.profiles (id, full_name, role)
-- select u.id,
--        coalesce(nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
--                 nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
--                 'New user'),
--        'tech'
-- from auth.users u
-- left join public.profiles p on p.id = u.id
-- where p.id is null
-- on conflict (id) do nothing;

-- 4) Check ------------------------------------------------------------------------
-- Should return one row: on_auth_user_created | O (enabled)
-- select tgname, tgenabled from pg_trigger where tgname = 'on_auth_user_created';
