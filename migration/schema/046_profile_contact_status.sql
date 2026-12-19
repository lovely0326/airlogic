-- =============================================================================
-- 046_profile_contact_status.sql
-- Settings page: staff email, contact number and Active/Inactive status.
--   profiles.email   shown in User & Access (copied from the sign-in account)
--   profiles.phone   contact number
--   profiles.active  false = cannot use the website or the phone app
-- Existing people stay active. Safe to run more than once. Nothing is deleted.
-- =============================================================================
begin;

alter table profiles add column if not exists email text;
alter table profiles add column if not exists phone text;
alter table profiles add column if not exists active boolean not null default true;

update profiles p set email = u.email from auth.users u where u.id = p.id and p.email is null;

-- New sign-ups also get their email on the profile.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_role text := coalesce(new.raw_app_meta_data ->> 'role', 'tech');
  v_name text := coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
                          nullif(split_part(coalesce(new.email, ''), '@', 1), ''), 'New user');
begin
  if v_role not in ('tech', 'senior_tech', 'manager') then v_role := 'tech'; end if;
  begin
    insert into public.profiles (id, full_name, role, email)
    select r.id, r.full_name, r.role, r.email
    from jsonb_populate_record(null::public.profiles, jsonb_build_object('id', new.id, 'full_name', v_name, 'role', v_role, 'email', new.email)) as r
    on conflict (id) do nothing;
  exception when others then
    raise warning 'handle_new_user: could not create profile for % (%): % [%]', new.id, new.email, sqlerrm, sqlstate;
  end;
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

commit;

select count(*) as people, count(*) filter (where active) as active, count(*) filter (where email is not null) as with_email from profiles;
