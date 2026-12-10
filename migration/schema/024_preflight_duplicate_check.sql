-- =============================================================================
-- 024_preflight_duplicate_check.sql
-- Self-contained: no temp tables, so it can be run on its own.
-- READ ONLY. Run this before 024_demo_data_cleanup_and_links.sql.
-- Changes nothing. Shows how many duplicate values exist in the current data,
-- and which visit does not belong to the 50 demo visits.
-- =============================================================================

select 'clients: duplicate names' as check_name,
       count(*) - count(distinct name) as duplicates
from clients
union all
select 'sublocations: duplicate (client, room name)',
       count(*) - count(distinct (client_id, name))
from sublocations
union all
select 'equipment: duplicate serial numbers',
       count(*) - count(distinct serial_number)
from equipment
where serial_number is not null
union all
select 'service_jobs: duplicate tech notes',
       count(*) - count(distinct tech_notes)
from service_jobs
where tech_notes is not null
union all
select 'invoices: duplicate totals (seed invoices)',
       count(*) - count(distinct total)
from (
  select i.id, sum(l.amount) as total
  from invoices i
  join invoice_lines l on l.invoice_id = i.id
  where i.number like 'INV-2026-%'
  group by i.id
) t
union all
select 'invoices: identical line sets',
       count(*) - count(distinct sig)
from (
  select invoice_id,
         string_agg(service_type || ':' || amount::text, '|' order by service_type) as sig
  from invoice_lines
  group by invoice_id
) s
union all
select 'service_visits: SV-2026 rows',
       count(*)
from service_visits
where reference like 'SV-2026-%';

-- Any SV-2026 visit outside the 50 seed references (left untouched by 024)
select v.reference, c.name as client, v.visit_date, v.state, v.technician_name
from service_visits v
join clients c on c.id = v.client_id
where v.reference like 'SV-2026-%'
  and v.reference !~ '^SV-2026-00(0[1-9]|[1-4][0-9]|50)$';
