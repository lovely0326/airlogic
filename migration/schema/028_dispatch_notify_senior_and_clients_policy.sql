-- 028: two Dispatch fixes. Run after 023, 025 and 026. Safe to run more than once.
--   1) The bell notice now also goes to the senior technician on a job (023 only told the field tech).
--      Someone who is both field and senior on the same job gets one notice, not two.
--   2) Manager and senior tech (office staff) may add and change clients, which the Dispatch
--      Create New Client and Edit screens need. This adds a policy only; existing ones stay.

create or replace function notify_job_assigned() returns trigger
language plpgsql as $$
declare
  when_text text;
  who uuid;
begin
  when_text := coalesce(to_char(new.scheduled_at at time zone 'Asia/Manila', 'Mon DD, HH24:MI'), 'Time to be confirmed');
  for who in
    select distinct x from (values (new.technician_id), (new.senior_technician_id)) v(x)
    where x is not null
      and (
        tg_op = 'INSERT'
        or new.scheduled_at is distinct from old.scheduled_at
        or (x = new.technician_id and new.technician_id is distinct from old.technician_id)
        or (x = new.senior_technician_id and new.senior_technician_id is distinct from old.senior_technician_id)
      )
  loop
    insert into notifications (recipient_id, kind, title, body)
    values (who, 'job_assigned', 'Job ' || coalesce(new.reference, '') || ' assigned to you', when_text);
  end loop;
  return new;
exception when others then
  raise warning 'notify_job_assigned failed: %', sqlerrm;
  return new;
end $$;

do $$ begin
  if to_regclass('public.clients') is not null then
    execute 'drop policy if exists "dispatch: office manages clients" on clients';
    execute $p$create policy "dispatch: office manages clients" on clients
      for all to authenticated
      using (exists (select 1 from profiles p where p.id = auth.uid() and p.role in ('manager', 'senior_tech')))
      with check (exists (select 1 from profiles p where p.id = auth.uid() and p.role in ('manager', 'senior_tech')))$p$;
  end if;
end $$;
