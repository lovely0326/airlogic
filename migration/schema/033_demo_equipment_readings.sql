-- 033: demo equipment and readings for the Service Report > Equipment Data tab.
-- Gives every demo job (DSP-DEMO-nn) three AC units linked to its visit. Completed jobs also get
-- readings, with a few out-of-range values. Open jobs get the units with no readings yet.
-- Everything is marked is_demo = true. Safe to run again: it removes its own rows first and rebuilds them.
-- Run after 027 and 032. Nothing outside the demo rows is changed.

begin;

alter table equipment    add column if not exists is_demo boolean not null default false;
alter table service_jobs add column if not exists is_demo boolean not null default false;

-- 1) Own rows from an earlier run (jobs cascade to their readings).
delete from service_jobs where reference like 'DSP-DEMO-%-EQ%';
delete from equipment where is_demo and name like 'Demo AC %';

-- 2) Lookups used by the units and the readings.
insert into equipment_brands (name)
select b from (values ('Daikin'), ('Carrier'), ('LG')) v(b)
where not exists (select 1 from equipment_brands e where e.name = v.b);
insert into equipment_categories (name)
select c from (values ('Split Type'), ('Cassette'), ('Floor Standing')) v(c)
where not exists (select 1 from equipment_categories e where e.name = v.c);
insert into measurement_fields (section, name, unit, standard, sequence)
select m.section, m.name, m.unit, m.standard, m.seq from (values
  ('Electrical', 'Supply voltage',     'V',   '220–240', 10),
  ('Electrical', 'Compressor amps',    'A',   '≤ 12.5',  20),
  ('Electrical', 'Fan motor amps',     'A',   '≤ 1.5',   30),
  ('Refrigerant','Suction pressure',   'psi', '110–125', 40),
  ('Refrigerant','Discharge pressure', 'psi', '300–350', 50),
  ('Air',        'Supply air temp',    '°C',  '10–14',   60),
  ('Air',        'Return air temp',    '°C',  '24–28',   70)
) as m(section, name, unit, standard, seq)
where not exists (select 1 from measurement_fields x where x.name = m.name);

-- 3) Three demo units per demo client, each in its own room.
insert into sublocations (client_id, name)
select c.id, r.name from clients c cross join (values ('Lobby'), ('Mechanical Room'), ('Office Floor')) r(name)
where c.is_demo and not exists (select 1 from sublocations s where s.client_id = c.id and s.name = r.name);

insert into equipment (name, client_id, sublocation_id, brand_id, category_id, model, serial_number, is_demo)
select 'Demo AC ' || u.n, c.id,
       (select s.id from sublocations s where s.client_id = c.id and s.name = (array['Lobby','Mechanical Room','Office Floor'])[u.n]),
       (select id from equipment_brands   where name = (array['Daikin','Carrier','LG'])[u.n]),
       (select id from equipment_categories where name = (array['Split Type','Cassette','Floor Standing'])[u.n]),
       (array['FTKQ25','40MBFQ09','S4-W09JA3'])[u.n],
       'DEMO-' || upper(substr(md5(c.id::text || u.n), 1, 6)), true
from clients c cross join (values (1), (2), (3)) u(n)
where c.is_demo;

-- 4) Link the units to each demo visit.
insert into service_jobs (reference, visit_id, equipment_id, client_id, technician_id, visit_date, state, is_demo)
select v.reference || '-EQ' || e.rn, v.id, e.id, v.client_id, v.technician_id, v.visit_date,
       case when v.dispatch_status = 'completed' then 'approved' else 'draft' end, true
from service_visits v
join (select e.*, row_number() over (partition by client_id order by name) rn from equipment e where e.is_demo and e.name like 'Demo AC %') e
  on e.client_id = v.client_id
where v.is_demo and v.reference like 'DSP-DEMO-%' and v.dispatch_status <> 'cancelled';

-- 5) Readings for completed visits only: mostly in range, about one in ten out of range.
insert into reading_lines (job_id, measurement_field_id, value, is_out_of_range)
select j.id, f.id,
       case when b.bad then t.bad else t.good end,
       b.bad
from service_jobs j
join service_visits v on v.id = j.visit_id and v.dispatch_status = 'completed'
join (values
  ('Supply voltage',     '229',  '208'),
  ('Compressor amps',    '9.8',  '13.9'),
  ('Fan motor amps',     '1.2',  '1.9'),
  ('Suction pressure',   '118',  '96'),
  ('Discharge pressure', '325',  '372'),
  ('Supply air temp',    '12',   '17'),
  ('Return air temp',    '26',   '31')
) t(name, good, bad) on true
join measurement_fields f on f.name = t.name
cross join lateral (select (abs(hashtext(j.id::text || t.name)) % 10 = 0) as bad) b(bad)
where j.reference like 'DSP-DEMO-%-EQ%';

commit;
