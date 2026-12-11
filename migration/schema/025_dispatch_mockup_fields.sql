-- 025: fields for the Dispatch redesign (Job Summary / Job Management).
--   * clients: contact person and initial visit note for New Recruited Clients.
--   * service_visits: senior technician on a job (field technician stays in technician_id).
--   * RLS: a senior technician can read jobs assigned to them, as well as a field technician.
-- Run after 023_dispatch_jobs.sql. Adds columns and one policy only; nothing is deleted.

alter table clients add column if not exists contact_person text;
alter table clients add column if not exists initial_visit_note text;

alter table service_visits add column if not exists senior_technician_id uuid references profiles(id);
create index if not exists service_visits_senior_sched_idx on service_visits (senior_technician_id, scheduled_at);

drop policy if exists "dispatch: technician reads assigned jobs" on service_visits;
create policy "dispatch: technician reads assigned jobs" on service_visits
  for select to authenticated
  using (technician_id = auth.uid() or senior_technician_id = auth.uid());
