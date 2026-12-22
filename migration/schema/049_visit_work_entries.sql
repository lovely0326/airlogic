-- 049: Add Job / Add Unit / Quotation entries record who made them and when.
-- Safe to run twice. Adds one new table and new columns only. Nothing existing is changed or deleted.
--
-- 1. visit_jobs      : the "jobs" a technician adds under a visit (Add Job on the phone).
-- 2. service_jobs    : who added a unit to the visit, and who last changed it (Add Unit).
-- 3. equipment       : who created a unit from the phone.
-- 4. quotations      : the names of who created / last changed the quotation (the ids already exist).

-- ---------- 1. jobs added under a visit ---------------------------------------
create table if not exists visit_jobs (
  id uuid primary key default gen_random_uuid(),     -- made on the phone, so the same job is never created twice
  visit_id uuid not null references service_visits(id) on delete cascade,
  title text not null,
  details text,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_by_name text,
  updated_at timestamptz not null default now()
);
create index if not exists visit_jobs_visit_idx on visit_jobs(visit_id, created_at);

-- updated_at is set by the phone (the time the technician made the change), so it also works offline.

alter table visit_jobs enable row level security;
drop policy if exists "signed_in_all" on visit_jobs;
create policy "signed_in_all" on visit_jobs for all to authenticated using (true) with check (true);
grant select, insert, update, delete on visit_jobs to authenticated;

-- ---------- 2. units added to a visit ----------------------------------------
alter table service_jobs add column if not exists added_by uuid;
alter table service_jobs add column if not exists added_by_name text;
alter table service_jobs add column if not exists added_at timestamptz;
alter table service_jobs add column if not exists updated_by uuid;
alter table service_jobs add column if not exists updated_by_name text;

-- ---------- 3. units created from the phone ----------------------------------
alter table equipment add column if not exists created_by uuid;
alter table equipment add column if not exists created_by_name text;
alter table equipment add column if not exists updated_by uuid;
alter table equipment add column if not exists updated_by_name text;

-- ---------- 4. quotations: who ------------------------------------------------
alter table quotations add column if not exists created_by_name text;
alter table quotations add column if not exists updated_by_name text;

notify pgrst, 'reload schema';
