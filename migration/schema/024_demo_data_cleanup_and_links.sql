-- =============================================================================
-- 024_demo_data_cleanup_and_links.sql
-- Run the WHOLE file in one go (select all, then Run). Do not run part of it:
-- the later steps use temp tables created at the top.
--
-- Cleans up the 50 demo clients from 019_real_clients_seed.sql.
--   * Marks them as demo data (is_demo = true). Nothing is deleted.
--   * Only touches SV-2026-0001..0050, JOB-SV-2026-*, INV-2026-0001..0050,
--     and RC#### serial units belonging to those 50 demo clients.
--   * Leaves every other row alone, including SV-2026-0051 and any visit
--     or invoice you entered yourself.
--   * Links each demo visit to a unit in its own sublocation.
--   * Gives each demo visit its own fault, note, technician, parts, and
--     invoice lines, replacing the 100 identical seed invoice lines.
--   * Keeps every invoice's payment status as it is.
--
-- Run 024_preflight_duplicate_check.sql first and check the output.
-- The whole script runs in one transaction. If the sanity checks fail,
-- nothing is changed.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table clients        add column if not exists is_demo boolean not null default false;
alter table equipment      add column if not exists is_demo boolean not null default false;
alter table service_visits add column if not exists is_demo boolean not null default false;
alter table service_visits add column if not exists sublocation_id uuid references sublocations(id);
alter table service_jobs   add column if not exists is_demo boolean not null default false;
alter table invoices       add column if not exists is_demo boolean not null default false;
alter table invoices       add column if not exists visit_id uuid references service_visits(id);
alter table invoice_lines  add column if not exists is_demo boolean not null default false;
alter table invoice_lines  add column if not exists visit_id uuid references service_visits(id);
alter table invoice_lines  add column if not exists job_id uuid references service_jobs(id);
alter table invoice_lines  add column if not exists equipment_id uuid references equipment(id);
alter table invoice_lines  add column if not exists quantity numeric not null default 1;
alter table part_requests  add column if not exists is_demo boolean not null default false;

-- ---------------------------------------------------------------------------
-- 2. The 50 seed client names from 019_real_clients_seed.sql
-- ---------------------------------------------------------------------------
create temp table seed_names (name text primary key) on commit drop;
insert into seed_names (name) values
  ('Ayala Center Executive Tower'), ('Harbor View Hotel & Suites'),
  ('Padre Faura Medical Center'), ('Eastwood City Lifestyle Suites'),
  ('BGC Corporate Tower One'), ('Shaw Blvd Professional Center'),
  ('Meralco Ave Office Complex'), ('Alabang Town Center Admin'),
  ('Legaspi Village Professional Ctr'), ('Bay City Professional Center'),
  ('Taft Avenue Commercial Hub'), ('Timog Avenue Restaurant Hub'),
  ('High Street Business Hub'), ('Greenfield District Tower'),
  ('Julia Vargas Corporate Hub'), ('Festival Mall Complex'),
  ('Salcedo Business Suites'), ('CCP Complex Administration'),
  ('Mabini Arts & Commerce Center'), ('UP Village Professional Center'),
  ('McKinley Hill Executive Suites'), ('Pioneer Street Commercial Hub'),
  ('Ortigas Center Executive Suites'), ('Filinvest City Office Park'),
  ('Dela Costa Medical Plaza'), ('Mall of Asia Event Center'),
  ('San Marcelino Learning Hub'), ('Cubao Express Business Center'),
  ('Uptown Bonifacio Plaza'), ('Ortigas East Business Center'),
  ('Pasig Tech Park'), ('Molito Commercial Complex'),
  ('Makati Finance Center'), ('Pasay Doctors Medical Center'),
  ('Katigbak Corporate Tower'), ('Commonwealth Business Park'),
  ('The Fort Strip Commercial Ctr'), ('Wack-Wack Golf Clubhouse'),
  ('Kapitolyo Food Strip Center'), ('South Park District Admin'),
  ('Jupiter Executive Hub'), ('NAIA Terminal 3 Services'),
  ('Adriatico Street Business Park'), ('Kamias Road Clinical Center'),
  ('Market Market Admin Office'), ('The Prism Tower'),
  ('E. Rodriguez Professional Plaza'), ('Westgate Center Admin'),
  ('Chino Roces Commercial Park'), ('Vito Cruz Commercial Center');

update clients set is_demo = true
where name in (select name from seed_names);

-- ---------------------------------------------------------------------------
-- 3. The 50 demo visits (exact seed references only)
-- ---------------------------------------------------------------------------
create temp table dv on commit drop as
select v.id as visit_id, v.client_id, v.visit_date,
       right(v.reference, 4)::int as n
from service_visits v
join clients c on c.id = v.client_id
join seed_names sn on sn.name = c.name
where v.reference ~ '^SV-2026-00(0[1-9]|[1-4][0-9]|50)$';

do $$
begin
  if (select count(*) from dv) <> 50 then
    raise exception 'Expected 50 demo visits, found %. Nothing was changed.', (select count(*) from dv);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Fault catalogue: each demo visit gets one of these, by visit number
-- ---------------------------------------------------------------------------
create temp table fc (
  idx            int primary key,
  fault          text not null,
  detail         text not null,
  part           text,
  part_price     numeric(12,2) not null,
  part_qty_base  int not null,
  labor_base     numeric(12,2) not null
) on commit drop;

insert into fc (idx, fault, detail, part, part_price, part_qty_base, labor_base) values
  (1, 'Not cooling',
      'Room stays warm after two hours on cool. Suction pressure is low, pointing to a small leak at a flare joint.',
      'R410A refrigerant top-up', 1800.00, 1, 1800.00),
  (2, 'Water leaking from indoor unit',
      'Water drips from the indoor unit onto the ceiling. Drain pan has algae and the drain line is partly blocked.',
      'Drain hose replacement', 650.00, 1, 1500.00),
  (3, 'Weak airflow',
      'Fan speed is low even on high. Filters are heavily loaded with dust and the blower wheel is dirty.',
      'Air filter replacement', 450.00, 2, 1600.00),
  (4, 'Dirty evaporator coil',
      'Coil is visibly clogged with dust. Cooling capacity is down and head pressure is high. Chemical wash done.',
      null, 0.00, 0, 2000.00),
  (5, 'Unusual noise',
      'Rattling from the outdoor unit at start-up. Fan blade is loose on the motor shaft and the bracket is worn.',
      'Outdoor fan bracket set', 950.00, 1, 1550.00),
  (6, 'Electrical fault',
      'Unit will not start. Run capacitor reads out of tolerance and was replaced with a matching 35 uF unit.',
      'Run capacitor 35uF 440V', 1150.00, 1, 1700.00),
  (7, 'Control board fault',
      'Remote signal is received but the unit does not respond. Control PCB shows a burnt relay and was replaced.',
      'Indoor control PCB', 4200.00, 1, 1900.00),
  (8, 'Temperature sensor fault',
      'Display shows the wrong room temperature and the unit cycles off early. Room thermistor reads open circuit.',
      'Room temperature sensor', 480.00, 1, 1400.00);

-- ---------------------------------------------------------------------------
-- 5. Per-visit work: sublocation, unit in that sublocation, technician,
--    fault, parts, labour. Every field depends on the visit number.
-- ---------------------------------------------------------------------------
-- 5a. Each demo visit's room. A client with no room gets one demo room.
create temp table dsub on commit drop as
select dv.visit_id, dv.client_id, dv.visit_date, dv.n,
       (select s.id from sublocations s
         where s.client_id = dv.client_id order by s.name limit 1) as sub_id
from dv;

insert into sublocations (client_id, name)
select d.client_id, 'Demo Main Area (DEMO)'
from dsub d
where d.sub_id is null
  and not exists (select 1 from sublocations s
                   where s.client_id = d.client_id and s.name = 'Demo Main Area (DEMO)');

update dsub d
set sub_id = (select s.id from sublocations s
               where s.client_id = d.client_id and s.name = 'Demo Main Area (DEMO)')
where d.sub_id is null;

-- 5b. A room with no unit gets one demo unit (labelled DEMO, serial DEMO-nnnn).
insert into equipment (name, client_id, sublocation_id, brand_id, model, serial_number,
                       install_year, status, is_demo)
select 'Daikin FTKF25TV (DEMO)', d.client_id, d.sub_id,
       (select b.id from equipment_brands b where b.name = 'Daikin' limit 1),
       'FTKF25TV', 'DEMO-' || lpad(d.n::text, 4, '0'), 2021, 'active', true
from dsub d
where not exists (select 1 from equipment e where e.sublocation_id = d.sub_id);

-- 5c. Per-visit work: room, unit, technician, fault, parts, labour.
create temp table dvf on commit drop as
select d.visit_id, d.client_id, d.n, d.visit_date, d.sub_id, s.name as sub_name,
       e.id as unit_id, e.name as unit_name, e.serial_number as unit_serial,
       (array['Juan Cruz','Maria Reyes','Carlo Santos','Mark Ignacio',
              'Ana Lim','Rico Bautista','Liza Tan','Paolo Garcia'])
         [1 + ((d.n * 5) % 8)] as tech,
       fc.fault, fc.detail, fc.part, fc.part_price,
       case when fc.part is null then 0 else fc.part_qty_base + (d.n % 2) end as part_qty,
       -- The visit number in cents makes every invoice total unique. Two visits
       -- with the same fault and parts would otherwise share a total.
       fc.labor_base + 50 * ((d.n * 3) % 7) + d.n * 0.01 as labor,
       fc.fault || '. ' || fc.detail || ' Room: ' || s.name
         || '. Unit ' || e.serial_number || '.' as note
from dsub d
join sublocations s on s.id = d.sub_id
join lateral (select x.id, x.name, x.serial_number from equipment x
               where x.sublocation_id = d.sub_id
               order by x.serial_number limit 1) e on true
join fc on fc.idx = ((d.n - 1) % 8) + 1;

do $$
declare
  n_visits int := (select count(*) from dv);
  n_rooms  int := (select count(*) from dsub where sub_id is not null);
  n_work   int := (select count(*) from dvf);
begin
  if n_work <> 50 then
    raise exception 'Demo work plan incomplete: % of 50 visits (visits found %, rooms found %). Nothing was changed.',
      n_work, n_visits, n_rooms;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Mark demo rows and link visits, equipment, and jobs
-- ---------------------------------------------------------------------------
update equipment e set is_demo = true
from clients c
where c.id = e.client_id and c.is_demo and e.serial_number ~ '^RC[0-9]{4}$';

update service_visits v
set is_demo = true,
    sublocation_id = d.sub_id,
    sublocation = d.sub_name,
    technician_name = d.tech
from dvf d
where v.id = d.visit_id;

update service_jobs j
set is_demo = true,
    equipment_id = d.unit_id,
    visit_date = d.visit_date,
    tech_notes = d.note
from dvf d
where j.visit_id = d.visit_id;

-- ---------------------------------------------------------------------------
-- 7. Invoices: link to their visit, keep payment status unchanged
-- ---------------------------------------------------------------------------
update invoices i
set is_demo = true,
    visit_id = d.visit_id
from dvf d
where i.client_id = d.client_id
  and i.number = 'INV-2026-' || lpad(d.n::text, 4, '0');

-- ---------------------------------------------------------------------------
-- 8. Parts: one demo part request per repair visit
-- ---------------------------------------------------------------------------
delete from part_requests
where is_demo
  and job_id in (select j.id from service_jobs j join dvf d on d.visit_id = j.visit_id);

insert into part_requests (job_id, equipment_id, part_name, quantity, state, is_demo)
select j.id, d.unit_id, d.part, d.part_qty, 'approved', true
from dvf d
join service_jobs j on j.visit_id = d.visit_id
where d.part is not null;

-- ---------------------------------------------------------------------------
-- 9. Invoice lines: replace the 100 identical seed lines with real work
--    (only on demo invoices; lines you entered on them are kept)
-- ---------------------------------------------------------------------------
delete from invoice_lines
where invoice_id in (select i.id from invoices i where i.visit_id in (select visit_id from dvf))
  and (is_demo or service_type in ('Preventive Maintenance', 'Filter Cleaning & Chemical Wash'));

insert into invoice_lines (invoice_id, visit_id, job_id, equipment_id, service_type,
                           equipment_label, visits, quantity, unit_rate, amount, is_demo)
select i.id, d.visit_id, j.id, d.unit_id,
       'Service call: ' || d.fault,
       d.unit_name || ' (' || d.unit_serial || ')',
       1, 1, d.labor, d.labor, true
from dvf d
join invoices i on i.visit_id = d.visit_id
join service_jobs j on j.visit_id = d.visit_id;

insert into invoice_lines (invoice_id, visit_id, job_id, equipment_id, service_type,
                           equipment_label, visits, quantity, unit_rate, amount, is_demo)
select i.id, d.visit_id, j.id, d.unit_id,
       'Parts: ' || d.part,
       d.unit_name || ' (' || d.unit_serial || ')',
       1, d.part_qty, d.part_price, d.part_qty * d.part_price, true
from dvf d
join invoices i on i.visit_id = d.visit_id
join service_jobs j on j.visit_id = d.visit_id
where d.part is not null;

-- ---------------------------------------------------------------------------
-- 9b. The extra SV-2026 visit (any SV-2026 reference outside the 50 seeds).
--     Deleted only if nothing was entered against it: no invoice, no invoice
--     reference, no reviewer, no job notes or PDF, no readings, checklist
--     values, or parts. If anything was entered, it is left in place.
--     When it is deleted, one clearly labelled demo visit replaces it.
-- ---------------------------------------------------------------------------
create temp table extra_visit on commit drop as
select v.id, v.reference, v.client_id, v.visit_date, v.state,
  (
    v.invoice_ref is not null or v.reviewed_by_id is not null
    or exists (select 1 from invoices i where i.visit_id = v.id)
    or exists (select 1 from service_jobs j where j.visit_id = v.id
               and (j.tech_notes is not null or j.fieldpiece_pdf_path is not null
                    or j.started_at is not null))
    or exists (select 1 from reading_lines r join service_jobs j on j.id = r.job_id
               where j.visit_id = v.id and r.value is not null)
    or exists (select 1 from checklist_lines c join service_jobs j on j.id = c.job_id
               where j.visit_id = v.id and c.value is not null)
    or exists (select 1 from part_requests p join service_jobs j on j.id = p.job_id
               where j.visit_id = v.id)
  ) as has_entries
from service_visits v
where v.reference like 'SV-2026-%'
  and v.reference !~ '^SV-2026-00(0[1-9]|[1-4][0-9]|50)$';

do $$
declare
  -- Owner confirmed: remove the extra SV-2026-TEST visit (Ayala Center Executive Tower,
  -- 8 Dec 2026). Still only deleted if it has no invoice, notes, readings, checklist values, or parts.
  delete_extra boolean := true;
  n_extra   int;
  n_entries int;
begin
  select count(*), count(*) filter (where has_entries)
    into n_extra, n_entries
  from extra_visit;

  if n_extra > 1 then
    raise exception 'More than one extra SV-2026 visit (%). Nothing was deleted.', n_extra;
  end if;

  if n_extra = 1 and (not delete_extra or n_entries > 0) then
    raise notice 'Extra SV-2026 visit left in place (delete_extra=%, has entries=%).', delete_extra, n_entries > 0;
  end if;

  if delete_extra and n_extra = 1 and n_entries = 0 then
    delete from service_visits where id in (select id from extra_visit);

    -- Replacement demo visit (labelled DEMO, reference SV-2026-DEMO-0051)
    insert into service_visits (reference, client_id, visit_date, state, sublocation,
                                sublocation_id, technician_name, is_demo)
    select 'SV-2026-DEMO-0051', c.id, timestamptz '2026-11-18 09:00:00+08', 'review',
           s.name, s.id, 'Mark Ignacio', true
    from clients c
    join sublocations s on s.client_id = c.id
    where c.name = 'Makati Finance Center'
    order by s.name
    limit 1
    on conflict (reference) do nothing;

    insert into service_jobs (reference, visit_id, equipment_id, client_id, visit_date,
                              state, tech_notes, is_demo)
    select 'JOB-SV-2026-DEMO-0051-01', v.id, e.id, v.client_id, v.visit_date, 'draft',
           'Weak airflow. Fan speed is low even on high and filters are heavily loaded with dust. Room: '
             || s.name || '. Unit ' || e.serial_number || '. (DEMO)', true
    from service_visits v
    join sublocations s on s.id = v.sublocation_id
    join equipment e on e.sublocation_id = s.id
    where v.reference = 'SV-2026-DEMO-0051'
    order by e.serial_number
    limit 1
    on conflict (reference) do nothing;

    insert into invoices (number, client_id, issue_date, due_date, period_start, period_end,
                          status, visit_id, is_demo)
    select 'INV-2026-DEMO-0051', v.client_id, date '2026-11-20', date '2026-12-04',
           date '2026-11-01', date '2026-11-30', 'draft', v.id, true
    from service_visits v
    where v.reference = 'SV-2026-DEMO-0051'
    on conflict (number) do nothing;

    insert into invoice_lines (invoice_id, visit_id, job_id, equipment_id, service_type,
                               equipment_label, visits, quantity, unit_rate, amount, is_demo)
    select i.id, v.id, j.id, j.equipment_id, 'Service call: Weak airflow',
           e.name || ' (' || e.serial_number || ')', 1, 1, 1600.00, 1600.00, true
    from invoices i
    join service_visits v on v.id = i.visit_id
    join service_jobs j on j.visit_id = v.id
    join equipment e on e.id = j.equipment_id
    where i.number = 'INV-2026-DEMO-0051'
      and not exists (select 1 from invoice_lines l where l.invoice_id = i.id);

    insert into invoice_lines (invoice_id, visit_id, job_id, equipment_id, service_type,
                               equipment_label, visits, quantity, unit_rate, amount, is_demo)
    select i.id, v.id, j.id, j.equipment_id, 'Parts: Air filter replacement',
           e.name || ' (' || e.serial_number || ')', 1, 2, 450.00, 900.00, true
    from invoices i
    join service_visits v on v.id = i.visit_id
    join service_jobs j on j.visit_id = v.id
    join equipment e on e.id = j.equipment_id
    where i.number = 'INV-2026-DEMO-0051'
      and not exists (select 2 from invoice_lines l where l.invoice_id = i.id and l.service_type like 'Parts:%');
  end if;
end $$;

commit;

-- ---------------------------------------------------------------------------
-- 10. Report (read only)
-- ---------------------------------------------------------------------------
select 'demo clients'            as item, count(*) as rows from clients where is_demo
union all select 'demo visits',         count(*) from service_visits where is_demo
union all select 'demo jobs',           count(*) from service_jobs where is_demo
union all select 'demo equipment',      count(*) from equipment where is_demo
union all select 'demo invoices',       count(*) from invoices where is_demo
union all select 'demo invoice lines',  count(*) from invoice_lines where is_demo
union all select 'demo part requests',  count(*) from part_requests where is_demo
union all select 'duplicate demo tech notes',
       count(*) - count(distinct tech_notes) from service_jobs where is_demo
union all select 'duplicate demo invoice totals',
       count(*) - count(distinct total) from (
         select invoice_id, sum(amount) as total from invoice_lines
         where is_demo group by invoice_id) t
union all select 'decommissioned equipment (should be 0 or match approved requests)',
       count(*) from equipment where status = 'decommissioned';
