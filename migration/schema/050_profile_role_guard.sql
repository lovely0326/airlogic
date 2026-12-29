-- =============================================================================
-- 050  Profile guard: nobody can promote themselves
-- PROPOSED. NOT RUN. Needs the owner's yes before it is run on the live database.
--
-- Why: the draft policy "signed_in_all" lets any signed-in person change any row of any table, including their
-- own row in profiles. That means a technician (or anyone who self-registers) could set their own role to
-- 'manager'. This guard blocks that, and changes nothing else:
--   * only a manager can change a person's role or switch an account on / off
--   * a non-manager can only add a profile for themselves, as a plain technician
--   * the SQL Editor, the service role and the sign-up trigger are unaffected (auth.uid() is empty there)
--   * everything the apps do today (names, phone numbers, reading and writing visits and jobs) is untouched
-- Safe to run more than once. To undo:  drop trigger airlogic_guard_profile on profiles;
-- =============================================================================
begin;

create or replace function public.airlogic_guard_profile() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_manager boolean;
begin
  if auth.uid() is null then return new; end if;      -- SQL Editor / service role / sign-up trigger
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role::text = 'manager') into v_manager;
  if v_manager then return new; end if;
  if tg_op = 'INSERT' then
    if new.id is distinct from auth.uid() or new.role::text <> 'tech' then
      raise exception 'Only a manager can create a profile for someone else or with a higher role' using errcode = '42501';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.role is distinct from old.role or new.active is distinct from old.active then
      raise exception 'Only a manager can change a role or switch an account on or off' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.airlogic_guard_profile() from public, anon, authenticated;

drop trigger if exists airlogic_guard_profile on public.profiles;
create trigger airlogic_guard_profile before insert or update on public.profiles
  for each row execute function public.airlogic_guard_profile();

commit;
