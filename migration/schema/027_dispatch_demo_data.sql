-- =============================================================================
-- 027_dispatch_demo_data.sql
-- Sample data for the Dispatch page (Job Summary and Job Management).
--   * 3 new recruited clients (no completed visit yet) and 14 existing clients.
--   * About 20 jobs dated around TODAY, so "Last 7 days" and "Today" show results.
--   * Technicians are the profiles that already exist (role tech / senior_tech),
--     shared out in turn. No logins are created. To see the names from the design
--     (Mark Ignacio, Juan dela Cruz, Ana Lim, Rico Santos, Carlo Reyes), create
--     those staff in Supabase Auth first, then run this file.
--   * All rows are marked is_demo = true, jobs use references DSP-DEMO-nn.
--     A real client with the same name is never touched; a separate demo copy is added.
--
-- Run after 023, 025 and 026. Safe to run again: it replaces the DSP-DEMO jobs,
-- which moves the dates to the current week. Real clients and jobs are not touched.
-- Technicians get no bell notices from this file.
-- =============================================================================

begin;

alter table clients        add column if not exists is_demo boolean not null default false;
alter table service_visits add column if not exists is_demo boolean not null default false;
alter table service_visits add column if not exists technician_name text;

-- Quiet the "job assigned" bell while demo jobs are written.
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'service_visits_notify_assigned') then
    alter table service_visits disable trigger service_visits_notify_assigned;
  end if;
end $$;

-- 1) Clients ------------------------------------------------------------------
create temp table _dsp_clients (name text, address text, phone text, contact text, note text) on commit drop;
insert into _dsp_clients values
 ('Ayala Center Executive Tower', '107 Ayala Ave, Brgy. Poblacion, Makati City',      '02-8810-0101', null,            'Initial inspection for office AC system. Check cooling performance, air quality, and overall condition.'),
 ('Casa Felicidad HOA',           'Rooftop Deck, Quezon City',                         '0917 624 8891', 'Ms. Elena Cruz', 'Inspect building AC systems, assess overall condition, and confirm service needs for multiple units.'),
 ('Eastwood City Lifestyle Suites','128 Eulogio Rodriguez Jr. Ave., Brgy. Diliman, Quezon City','0918 773 2205','Ms. Karen Dela Paz','Check multiple AC units (lobby, gym, and common areas), assess system condition, and recommend service plan.'),
 ('Ayala Center Makati Tower 1',  'Ayala Ave, Makati City',                            '02-8810-0202', null, null),
 ('San Lorenzo Condominium',      'San Lorenzo Village, Makati City',                  '02-8810-0303', null, null),
 ('Tektite Tower (Ortigas)',      'Exchange Rd, Ortigas Center, Pasig City',           '02-8810-0404', null, null),
 ('Robinsons Galleria Office',    'EDSA cor. Ortigas Ave, Quezon City',                '02-8810-0505', null, null),
 ('Pasig Prime Residences',       'Pasig Blvd, Pasig City',                            '02-8810-0606', null, null),
 ('Greenhills West Village',      'Greenhills, San Juan City',                         '02-8810-0707', null, null),
 ('SM Megamall - Admin Office',   'EDSA, Mandaluyong City',                            '02-8810-0808', null, null),
 ('Shangri-La at the Fort (BOH)', '30th St, Bonifacio Global City, Taguig',            '02-8810-0909', null, null),
 ('Adriatico Street Business Park','401 Adriatico St, Brgy. Ermita, Manila',           '02-8810-1010', null, null),
 ('Alabang Town Center Admin',    '156 Alabang-Zapote Rd, Brgy. Alabang, Muntinlupa City','02-8810-1111', null, null),
 ('Bay City Professional',        '12 Bay City Ave, Pasay City',                       '02-8810-1212', null, null),
 ('Sunrise Towers',               '2471 Orchard Rd., Quezon City',                     '02-8810-1313', null, null),
 ('Blue Ridge Mall',              'Retail Unit 12, Quezon City',                       '02-8810-1414', null, null),
 ('Riverside Office Center',      '36 Emilio Jacinto St., Pasig City',                 '02-8810-1515', null, null);

insert into clients (name, address, phone, contact_person, initial_visit_note, is_demo)
select d.name, d.address, d.phone, d.contact, d.note, true
from _dsp_clients d
where not exists (select 1 from clients c where c.name = d.name and c.is_demo);

-- 2) Jobs ---------------------------------------------------------------------
delete from service_visits where reference like 'DSP-DEMO-%';

-- day = days from today, h/m = start hour and minute (Manila), mins = length,
-- f = field technician slot, s = senior slot (null = none), done = completed job.
create temp table _dsp_jobs (n int, client text, day int, h int, m int, mins int, concern text, f int, s int, status text) on commit drop;
insert into _dsp_jobs values
 ( 1,'Ayala Center Makati Tower 1',  -6, 9, 0,120,'First inspection (new tenant)',     0, 0,'completed'),
 ( 2,'San Lorenzo Condominium',      -4,13, 0,120,'AC not cooling (Unit 12B)',         0, 0,'completed'),
 ( 3,'Tektite Tower (Ortigas)',      -2,14, 0,150,'Follow-up - check after repair',    0, 0,'scheduled'),
 ( 4,'Robinsons Galleria Office',    -5,10, 0,120,'Preventive maintenance (monthly)',  1, 0,'completed'),
 ( 5,'Pasig Prime Residences',       -3,15,30,120,'AC not cooling (Master BR)',        1, 0,'completed'),
 ( 6,'Greenhills West Village',      -6,14, 0, 90,'Initial inspection (AC upgrade)',   2, 0,'completed'),
 ( 7,'SM Megamall - Admin Office',   -3,16,30, 90,'AC maintenance (quarterly)',        2, 0,'scheduled'),
 ( 8,'Shangri-La at the Fort (BOH)', -4, 9,30,120,'AC not cooling (Meeting Rm 3)',     3, 0,'completed'),
 ( 9,'Sunrise Towers',               -2,11, 0,120,'Cleaning and gas check',            0, 0,'completed'),
 (10,'Blue Ridge Mall',              -1,10, 0,120,'Routine maintenance',               2, 0,'completed'),
 (11,'Riverside Office Center',      -1, 9, 0,120,'AC not cooling',                    1, 0,'completed'),
 (12,'Adriatico Street Business Park', 1, 9, 0,120,'AC not cooling',                   0, 0,'scheduled'),
 (13,'Alabang Town Center Admin',      2,13, 0,120,'Water leaking',                    4, 0,'scheduled'),
 (14,'Bay City Professional',          3,10, 0,120,'Routine maintenance',              2, 0,'scheduled'),
 (15,'Riverside Office Center',      null,null,null,null,'AC not cooling',          null,null,'unscheduled'),
 (16,'Casa Felicidad HOA',             1, 9, 0,120,'Initial Inspection',               3, 1,'scheduled'),
 (17,'Ayala Center Executive Tower', null,null,null,null,'Initial Inspection',          4, 0,'unscheduled'),
 (18,'Eastwood City Lifestyle Suites',null,null,null,null,'Initial Inspection',         2, 0,'unscheduled');

do $$
declare
  fields uuid[]; seniors uuid[];
  nf int; ns int; r record;
  fid uuid; sid uuid; fname text; start_ts timestamptz;
begin
  select coalesce(array_agg(id order by full_name), '{}') into fields  from profiles where role in ('tech', 'senior_tech');
  select coalesce(array_agg(id order by full_name), '{}') into seniors from profiles where role = 'senior_tech';
  nf := coalesce(array_length(fields, 1), 0);
  ns := coalesce(array_length(seniors, 1), 0);

  for r in select j.*, c.id as client_id from _dsp_jobs j join clients c on c.name = j.client and c.is_demo loop
    fid := case when nf > 0 and r.f is not null then fields[1 + (r.f % nf)] end;
    sid := case when ns > 0 and r.s is not null then seniors[1 + (r.s % ns)] end;
    fname := (select full_name from profiles where id = fid);
    start_ts := case when r.day is null then null
      else ((current_date at time zone 'Asia/Manila')::date + r.day) + make_time(r.h, r.m, 0) at time zone 'Asia/Manila' end;
    -- completed -> state approved; open jobs stay draft
    insert into service_visits
      (reference, client_id, technician_id, technician_name, senior_technician_id, visit_date, service_details,
       scheduled_at, scheduled_end_at, dispatch_status, state, assigned_at, is_demo)
    values
      ('DSP-DEMO-' || lpad(r.n::text, 2, '0'), r.client_id, fid, fname, sid, coalesce(start_ts, now()), r.concern,
       start_ts, start_ts + (r.mins || ' minutes')::interval, r.status,
       case when r.status = 'completed' then 'approved' else 'draft' end,
       case when fid is not null or sid is not null then now() end, true);
  end loop;
end $$;

do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'service_visits_notify_assigned') then
    alter table service_visits enable trigger service_visits_notify_assigned;
  end if;
end $$;

commit;
