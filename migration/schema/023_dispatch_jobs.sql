-- =============================================================================
-- 023_dispatch_jobs.sql
-- Dispatch tab support: customer + service request, technician, schedule, status.
--   * Adds scheduling and status columns to service_visits (one row = one job).
--   * Office staff (manager, senior_tech) create and reschedule jobs in web Dispatch.
--   * The assigned technician reads their own jobs in the phone app.
--   * A bell notification goes to the technician when a job is assigned or moved.
--
-- Roles: live profiles.role values 'tech', 'senior_tech', 'manager'.
-- Do NOT use 'senior_technician'.
--
-- Not run on Supabase yet. Run in the SQL Editor after 001 and after the
-- earlier migrations it depends on. Safe to run more than once.
-- =============================================================================

-- 1) Job columns on service_visits -------------------------------------------
alter table service_visits add column if not exists technician_id uuid references profiles(id);
alter table service_visits add column if not exists service_details text;
alter table service_visits add column if not exists scheduled_at timestamptz;
alter table service_visits add column if not exists dispatch_status text not null default 'unscheduled'
  check (dispatch_status in ('unscheduled', 'scheduled', 'in_progress', 'completed', 'cancelled'));
alter table service_visits add column if not exists assigned_by uuid references profiles(id);
alter table service_visits add column if not exists assigned_at timestamptz;

create index if not exists service_visits_tech_sched_idx on service_visits (technician_id, scheduled_at);

-- 2) Access ---------------------------------------------------------------------
-- Adds permissive policies only. Existing policies are left as they are.
-- Technicians can read the jobs assigned to them.
drop policy if exists "dispatch: technician reads assigned jobs" on service_visits;
create policy "dispatch: technician reads assigned jobs" on service_visits
  for select to authenticated
  using (technician_id = auth.uid());

-- Manager and senior tech (office staff) can create and change jobs.
drop policy if exists "dispatch: office manages jobs" on service_visits;
create policy "dispatch: office manages jobs" on service_visits
  for all to authenticated
  using (exists (select 1 from profiles p where p.id = auth.uid() and p.role in ('manager', 'senior_tech')))
  with check (exists (select 1 from profiles p where p.id = auth.uid() and p.role in ('manager', 'senior_tech')));

-- 3) Bell notice to the technician on assign or reschedule ----------------------
-- Wrapped in an EXCEPTION handler so a notification problem never blocks a save.
create or replace function notify_job_assigned() returns trigger
language plpgsql as $$
begin
  if new.technician_id is not null and (
       tg_op = 'INSERT'
       or new.technician_id is distinct from old.technician_id
       or new.scheduled_at is distinct from old.scheduled_at
     ) then
    insert into notifications (recipient_id, kind, title, body)
    values (
      new.technician_id,
      'job_assigned',
      'Job ' || coalesce(new.reference, '') || ' assigned to you',
      coalesce(to_char(new.scheduled_at at time zone 'Asia/Manila', 'Mon DD, HH24:MI'), 'Time to be confirmed')
    );
  end if;
  return new;
exception when others then
  raise warning 'notify_job_assigned failed: %', sqlerrm;
  return new;
end $$;

drop trigger if exists service_visits_notify_assigned on service_visits;
create trigger service_visits_notify_assigned
  after insert or update on service_visits
  for each row execute function notify_job_assigned();
