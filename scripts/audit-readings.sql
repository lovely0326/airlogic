-- Read-only audit: do Historical Service Jobs and Comparative Readings line up? Safe to run any time.
select 'service jobs' as check, count(*) as n from service_jobs
union all select 'jobs with no equipment', count(*) from service_jobs where equipment_id is null
union all select 'jobs whose equipment row is gone', count(*) from service_jobs j where equipment_id is not null and not exists (select 1 from equipment e where e.id = j.equipment_id)
union all select 'jobs whose visit is gone', count(*) from service_jobs j where not exists (select 1 from service_visits v where v.id = j.visit_id)
union all select 'same unit twice on one visit', count(*) from (select visit_id, equipment_id from service_jobs where equipment_id is not null group by 1,2 having count(*) > 1) d
union all select 'unit belongs to another client than the visit', count(*) from service_jobs j join equipment e on e.id = j.equipment_id join service_visits v on v.id = j.visit_id where e.client_id is distinct from v.client_id
union all select 'jobs with no checklist and no readings (shown as Not Recorded)', count(*) from service_jobs j where not exists (select 1 from checklist_lines c where c.job_id = j.id) and not exists (select 1 from reading_lines r where r.job_id = j.id)
union all select 'visits linked to a unit but without its job', count(*) from service_visits v where v.equipment_id is not null and not exists (select 1 from service_jobs j where j.visit_id = v.id and j.equipment_id = v.equipment_id);
