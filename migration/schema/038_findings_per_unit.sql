-- 038: Findings & work are kept per AC unit, not per location/visit.
-- Each AC unit on a visit is one service_jobs row. The technician's diagnosis, work performed, recommendations and
-- photos are now stored on that row (photos point to it with job_id), so two units at the same place never mix.
-- The visit-level columns on service_visits stay in place: they hold older notes and are still shown on the report.
-- Safe to run more than once. It never overwrites text that is already on a unit.

-- A text "recommendations" column can already exist on service_jobs from an earlier setup. Turn it into a list
-- (empty text becomes an empty list; any text that is there is kept as one list item) before adding the rest.
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'service_jobs' and column_name = 'recommendations' and data_type = 'text') then
    alter table service_jobs alter column recommendations type jsonb
      using (case when recommendations is null or btrim(recommendations) = '' then '[]'::jsonb else jsonb_build_array(recommendations) end);
  end if;
end $$;

alter table service_jobs
  add column if not exists diagnosis text,
  add column if not exists work_performed jsonb not null default '[]'::jsonb,
  add column if not exists recommendations jsonb;
update service_jobs set work_performed = '[]'::jsonb where work_performed is null;
update service_jobs set recommendations = '[]'::jsonb where recommendations is null;
alter table service_jobs alter column recommendations set default '[]'::jsonb, alter column recommendations set not null;

alter table service_report_photos
  add column if not exists job_id uuid references service_jobs(id) on delete cascade;
create index if not exists service_report_photos_job_idx on service_report_photos(job_id);

-- Older reports: a visit with exactly one unit hands its visit-level findings and photos to that unit.
-- (A visit with several units cannot tell which unit the old notes were about, so those stay as whole-visit notes.)
update service_jobs j set
  diagnosis = coalesce(j.diagnosis, v.diagnosis),
  work_performed = case when jsonb_array_length(j.work_performed) = 0 and jsonb_typeof(v.work_performed) = 'array' then v.work_performed else j.work_performed end,
  recommendations = case when jsonb_array_length(j.recommendations) = 0 and jsonb_typeof(v.recommendations) = 'array' then v.recommendations else j.recommendations end
from service_visits v
where v.id = j.visit_id
  and (select count(*) from service_jobs q where q.visit_id = v.id) = 1
  and j.diagnosis is null and jsonb_array_length(j.work_performed) = 0 and jsonb_array_length(j.recommendations) = 0;

update service_report_photos p set job_id = (select j.id from service_jobs j where j.visit_id = p.visit_id)
where p.job_id is null and (select count(*) from service_jobs j where j.visit_id = p.visit_id) = 1;

-- Demo reports with several units: give every unit its own illustrative findings and photo (only where a unit has none).
with u as (
  select j.id as job_id, j.visit_id, e.name as unit_name, row_number() over (partition by j.visit_id order by e.name, j.id) as n
  from service_jobs j join service_visits v on v.id = j.visit_id left join equipment e on e.id = j.equipment_id
  where v.is_demo and (select count(*) from service_jobs q where q.visit_id = v.id) > 1
)
update service_jobs j set
  diagnosis = case (u.n % 3)
    when 1 then 'Low refrigerant charge; evaporator coil dirty.'
    when 2 then 'Condenser fan motor drawing high current.'
    else 'Drain line partly blocked; water dripping from the indoor unit.' end,
  work_performed = case (u.n % 3)
    when 1 then '["Cleaned indoor filter and coil","Topped up refrigerant and checked for leaks"]'::jsonb
    when 2 then '["Cleaned condenser coil","Tightened electrical terminals","Tested the fan motor"]'::jsonb
    else '["Flushed the drain line","Cleaned the drain pan","Checked airflow and temperature drop"]'::jsonb end,
  recommendations = case (u.n % 3)
    when 1 then '["Re-check gas pressure in 3 months"]'::jsonb
    when 2 then '["Replace the condenser fan capacitor at the next visit"]'::jsonb
    else '["Add a drain-line cleaning to the quarterly schedule"]'::jsonb end
from u
where j.id = u.job_id and j.diagnosis is null and jsonb_array_length(j.work_performed) = 0 and jsonb_array_length(j.recommendations) = 0;

insert into service_report_photos (visit_id, job_id, image)
select j.visit_id, j.id, (select p.image from service_report_photos p where p.visit_id = j.visit_id and p.job_id is null order by p.created_at limit 1)
from service_jobs j join service_visits v on v.id = j.visit_id
where v.is_demo and (select count(*) from service_jobs q where q.visit_id = v.id) > 1
  and not exists (select 1 from service_report_photos p where p.job_id = j.id)
  and exists (select 1 from service_report_photos p where p.visit_id = j.visit_id and p.job_id is null);

-- Check (run after): units with findings / units, and photos linked to a unit
-- select count(*) filter (where diagnosis is not null) as units_with_findings, count(*) as units from service_jobs;
-- select count(*) filter (where job_id is not null) as unit_photos, count(*) as photos from service_report_photos;
