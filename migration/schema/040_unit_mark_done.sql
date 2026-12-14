-- 040: "Mark Done" on each AC unit of a visit.
-- The technician taps Mark Done when finished with ONE unit. The unit (service_jobs row) records when that happened and
-- who did it. Nothing else on the unit changes: readings, findings, work performed and photos stay as they are.
-- The visit itself is not completed by this; it stays In Progress until it is submitted with every unit done.
-- Safe to run more than once. It does not change any existing row.

alter table service_jobs
  add column if not exists completed_at timestamptz,
  add column if not exists completed_by uuid,
  add column if not exists completed_by_name text;

create index if not exists service_jobs_completed_idx on service_jobs(visit_id) where completed_at is not null;
