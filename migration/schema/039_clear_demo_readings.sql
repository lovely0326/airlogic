-- 039: demo units start with blank readings, so nothing shows as "Normal" before a technician checks it.
-- 034 filled every demo unit's inspection items with example values (mostly "Normal"). This clears those values on
-- demo jobs only (references DSP-DEMO-nn-EQn), and only where the visit has not been worked on yet:
-- not started, not submitted. Real visits and demo visits already in progress are not touched.
-- To get the example values back, run 034 again. Safe to run more than once.

update checklist_lines c set value = null
from service_jobs j join service_visits v on v.id = j.visit_id
where c.job_id = j.id
  and j.reference like 'DSP-DEMO-%-EQ%'
  and v.is_demo
  and v.started_at is null
  and v.state not in ('review','approved','invoiced')
  and c.value is not null;

-- Check (run after): demo lines still holding a value
-- select count(*) from checklist_lines c join service_jobs j on j.id=c.job_id where j.reference like 'DSP-DEMO-%-EQ%' and c.value is not null;
