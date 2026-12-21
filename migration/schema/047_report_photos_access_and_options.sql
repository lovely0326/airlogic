-- 047: (1) fix "permission denied for table service_report_photos", (2) masterlists for the report dropdowns.
-- Run in the Supabase SQL editor. Safe to run again. Nothing is deleted. Row Level Security stays ON everywhere.

-- ============ 1. Photos: why the upload failed ============
-- Migration 032 created service_report_photos with Row Level Security and a policy, but never GRANTed the table to the
-- signed-in role. The Data API needs both: the GRANT says "this role may touch the table at all" and the policy says
-- "which rows". With no GRANT, every select / insert / delete is refused with "permission denied for table"
-- (a missing policy would say "violates row-level security policy" instead). The invoices and audit tables had their
-- grants (006, 043); the photos table was the one left out.
-- The photos themselves are stored in this table as shrunk JPEG data (column "image"), not in a Storage bucket,
-- so there is no bucket policy involved.

-- Who may remove or change a photo besides the person who added it: manager, senior technician, supervisor.
create or replace function airlogic_can_manage_reports() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles p where p.id = auth.uid() and p.role::text in ('manager', 'senior_tech', 'senior_technician', 'supervisor'));
$$;
grant execute on function airlogic_can_manage_reports() to authenticated;

alter table service_report_photos enable row level security;
grant select, insert, update, delete on service_report_photos to authenticated;

-- Replace the single allow-everything policy with one policy per action.
drop policy if exists "signed_in_all" on service_report_photos;
drop policy if exists "photos_read" on service_report_photos;
drop policy if exists "photos_add" on service_report_photos;
drop policy if exists "photos_change" on service_report_photos;
drop policy if exists "photos_remove" on service_report_photos;
-- any signed-in staff member can see the photos of a report
create policy "photos_read" on service_report_photos for select to authenticated using (true);
-- a photo is added under your own name, and only to a visit that exists
create policy "photos_add" on service_report_photos for insert to authenticated
  with check (created_by = auth.uid() and exists (select 1 from service_visits v where v.id = visit_id));
-- you can change or remove your own photos; managers and senior technicians can manage any
create policy "photos_change" on service_report_photos for update to authenticated
  using (created_by = auth.uid() or airlogic_can_manage_reports()) with check (created_by = auth.uid() or airlogic_can_manage_reports());
create policy "photos_remove" on service_report_photos for delete to authenticated
  using (created_by = auth.uid() or airlogic_can_manage_reports());

-- ============ 2. Masterlists for Work Performed and Recommendations ============
-- The report editor now picks from these lists (no free text). Managed in Settings > Masterlists.
create table if not exists report_options (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('work_performed', 'recommendation')),
  label text not null check (length(btrim(label)) > 0),
  active boolean not null default true,
  sort_order integer not null default 100,
  created_by uuid default auth.uid() references profiles(id),
  created_at timestamptz not null default now()
);
create unique index if not exists report_options_kind_label on report_options (kind, lower(btrim(label)));
alter table report_options enable row level security;
grant select, insert, update, delete on report_options to authenticated;
drop policy if exists "options_read" on report_options;
drop policy if exists "options_manage" on report_options;
create policy "options_read" on report_options for select to authenticated using (true);
create policy "options_manage" on report_options for all to authenticated
  using (airlogic_can_manage_reports()) with check (airlogic_can_manage_reports());

-- Starting lists (aircon service). Add, rename or switch off items in Settings > Masterlists.
insert into report_options (kind, label, sort_order) values
  ('work_performed', 'Cleaned indoor unit filters', 10),
  ('work_performed', 'Cleaned indoor coil and blower', 20),
  ('work_performed', 'Cleaned condenser coil', 30),
  ('work_performed', 'Flushed the drain line', 40),
  ('work_performed', 'Cleaned the drain pan', 50),
  ('work_performed', 'Checked refrigerant pressure', 60),
  ('work_performed', 'Topped up refrigerant and checked for leaks', 70),
  ('work_performed', 'Tightened electrical terminals', 80),
  ('work_performed', 'Tested the fan motor', 90),
  ('work_performed', 'Tested the compressor', 100),
  ('work_performed', 'Checked airflow and temperature drop', 110),
  ('work_performed', 'Checked thermostat and remote control', 120),
  ('work_performed', 'Lubricated the blower fan', 130),
  ('work_performed', 'Replaced the capacitor', 140),
  ('work_performed', 'Insulation (Megger) test', 150),
  ('recommendation', 'Re-check gas pressure in 3 months', 10),
  ('recommendation', 'Add drain-line cleaning to the quarterly schedule', 20),
  ('recommendation', 'Schedule a chemical coil wash', 30),
  ('recommendation', 'Replace the condenser fan capacitor at the next visit', 40),
  ('recommendation', 'Replace the fan motor', 50),
  ('recommendation', 'Repair the refrigerant leak', 60),
  ('recommendation', 'Replace the worn air filter', 70),
  ('recommendation', 'Install a voltage stabilizer or surge protector', 80),
  ('recommendation', 'Plan for unit replacement (budget)', 90),
  ('recommendation', 'Follow-up inspection on the next visit', 100),
  ('recommendation', 'Monitor the unit and report if the problem returns', 110)
on conflict do nothing;

-- ============ 3. Visits that show "Unassigned" ============
-- A visit can be submitted from the phone with a technician id but no technician name saved on it, or by a technician
-- who was never the assigned one. The admin read only technician_name, so those showed "Unassigned".
-- Fill the name from the assigned profile first, then from whoever marked the units done. Never overwrites a name.
update service_visits v set technician_name = p.full_name
from profiles p where p.id = v.technician_id and coalesce(btrim(v.technician_name), '') = '' and p.full_name is not null;
update service_visits v set technician_name = x.n
from (select j.visit_id, string_agg(distinct j.completed_by_name, ', ') as n from service_jobs j where j.completed_by_name is not null group by j.visit_id) x
where x.visit_id = v.id and coalesce(btrim(v.technician_name), '') = '' and v.technician_id is null;

notify pgrst, 'reload schema';

-- Check (run after): both should list rows; the second should show 4 policies on the photos table.
select kind, count(*) from report_options group by kind;
select policyname, cmd from pg_policies where tablename = 'service_report_photos' order by cmd;
