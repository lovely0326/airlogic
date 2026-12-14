-- 037: "New" label for clients added from Dispatch.
-- A client created from New Client is flagged is_new = true. The flag clears by itself the first time one of that
-- client's jobs gets a technician assigned, so the "New" label and top-of-list position go away once it is scheduled.
-- Existing clients are not flagged. Safe to run more than once.

alter table clients add column if not exists is_new boolean not null default false;

create or replace function clear_client_new_flag() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.technician_id is not null or new.senior_technician_id is not null) then
    update clients set is_new = false where id = new.client_id and is_new;
  end if;
  return new;
end $$;

drop trigger if exists service_visits_clear_new on service_visits;
create trigger service_visits_clear_new
  after insert or update of technician_id, senior_technician_id on service_visits
  for each row execute function clear_client_new_flag();
