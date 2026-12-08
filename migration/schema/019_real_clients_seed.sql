-- =============================================================================
-- 019_real_clients_seed.sql
-- 50 real Metro Manila clients with sublocations, equipment, service visits,
-- service jobs, and invoices. Run after 001 and 006.
-- Safe to rerun: all inserts skip existing rows.
-- =============================================================================

-- Ensure columns used by the mobile app exist on service_visits
alter table service_visits add column if not exists sublocation text;
alter table service_visits add column if not exists technician_name text;

-- Brands
insert into equipment_brands (name)
select b.name from (values
  ('Daikin'),('Carrier'),('LG'),('Samsung'),('Mitsubishi'),('Panasonic')
) as b(name)
where not exists (select 1 from equipment_brands e where e.name = b.name);

-- ============================================================
-- 1. 50 clients
-- ============================================================
insert into clients (name, address, email, phone)
select v.n, v.a, v.e, v.p from (values
  ('Ayala Center Executive Tower',    '107 Ayala Ave, Brgy. Poblacion, Makati City',               'facilities@ayalacenterph.example',   '02-8810-0101'),
  ('Harbor View Hotel & Suites',      '114 Roxas Blvd, Brgy. San Isidro, Pasay City',              'ops@harborviewsuites.example',       '02-8810-0102'),
  ('Padre Faura Medical Center',      '121 Padre Faura St, Brgy. Ermita, Manila',                  'admin@padrefaura.example',           '02-8810-0103'),
  ('Eastwood City Lifestyle Suites',  '128 Eulogio Rodriguez Jr. Ave, Brgy. Diliman, Quezon City', 'admin@eastwoodsuites.example',       '02-8810-0104'),
  ('BGC Corporate Tower One',         '135 5th Ave, Brgy. Fort Bonifacio, Taguig City',            'facilities@bgctower1.example',       '02-8810-0105'),
  ('Shaw Blvd Professional Center',   '142 Shaw Blvd, Brgy. Wack-Wack, Mandaluyong City',         'admin@shawprocenter.example',        '02-8810-0106'),
  ('Meralco Ave Office Complex',      '149 Meralco Ave, Brgy. Kapitolyo, Pasig City',              'facilities@meralcoofficeplex.example','02-8810-0107'),
  ('Alabang Town Center Admin',       '156 Alabang-Zapote Rd, Brgy. Alabang, Muntinlupa City',     'admin@alabangtc.example',            '02-8810-0108'),
  ('Legaspi Village Professional Ctr','163 Legaspi St, Brgy. Poblacion, Makati City',              'admin@legaspipro.example',           '02-8810-0109'),
  ('Bay City Professional Center',    '170 Diosdado Macapagal Blvd, Brgy. San Isidro, Pasay City','ops@baycitypro.example',             '02-8810-0110'),
  ('Taft Avenue Commercial Hub',      '177 Taft Ave, Brgy. Ermita, Manila',                        'admin@taftavehub.example',           '02-8810-0111'),
  ('Timog Avenue Restaurant Hub',     '184 Timog Ave, Brgy. Diliman, Quezon City',                 'ops@timoghub.example',               '02-8810-0112'),
  ('High Street Business Hub',        '191 High Street South, Brgy. Fort Bonifacio, Taguig City',  'admin@highstreetbiz.example',        '02-8810-0113'),
  ('Greenfield District Tower',       '198 Mayflower St, Brgy. Wack-Wack, Mandaluyong City',      'facilities@greenfieldtwr.example',   '02-8810-0114'),
  ('Julia Vargas Corporate Hub',      '205 Julia Vargas Ave, Brgy. Kapitolyo, Pasig City',         'admin@juliavargashub.example',       '02-8810-0115'),
  ('Festival Mall Complex',           '212 Civic Dr, Brgy. Alabang, Muntinlupa City',              'admin@festivalmallph.example',       '02-8810-0116'),
  ('Salcedo Business Suites',         '219 Salcedo St, Brgy. Poblacion, Makati City',              'admin@salcedobiz.example',           '02-8810-0117'),
  ('CCP Complex Administration',      '226 Roxas Blvd, Brgy. San Isidro, Pasay City',              'admin@ccpcomplex.example',           '02-8810-0118'),
  ('Mabini Arts & Commerce Center',   '233 M.H. del Pilar St, Brgy. Ermita, Manila',               'ops@mabiniarts.example',             '02-8810-0119'),
  ('UP Village Professional Center',  '240 Katipunan Ave, Brgy. Diliman, Quezon City',             'admin@upvillagepro.example',         '02-8810-0120'),
  ('McKinley Hill Executive Suites',  '247 McKinley Pkwy, Brgy. Fort Bonifacio, Taguig City',      'admin@mckinleysuites.example',       '02-8810-0121'),
  ('Pioneer Street Commercial Hub',   '254 Pioneer St, Brgy. Wack-Wack, Mandaluyong City',        'ops@pioneerhub.example',             '02-8810-0122'),
  ('Ortigas Center Executive Suites', '261 ADB Ave, Brgy. Kapitolyo, Pasig City',                  'admin@ortigassuites.example',        '02-8810-0123'),
  ('Filinvest City Office Park',      '268 Northgate Ave, Brgy. Alabang, Muntinlupa City',         'facilities@filinvestcity.example',   '02-8810-0124'),
  ('Dela Costa Medical Plaza',        '275 H.V. dela Costa St, Brgy. Poblacion, Makati City',      'admin@delacostamedical.example',     '02-8810-0125'),
  ('Mall of Asia Event Center',       '282 Mall of Asia Complex, Brgy. San Isidro, Pasay City',    'ops@moaevents.example',              '02-8810-0126'),
  ('San Marcelino Learning Hub',      '289 San Marcelino St, Brgy. Ermita, Manila',                'admin@sanmarcelinohub.example',      '02-8810-0127'),
  ('Cubao Express Business Center',   '296 Gen. Romulo Ave, Brgy. Diliman, Quezon City',           'ops@cubaobiz.example',               '02-8810-0128'),
  ('Uptown Bonifacio Plaza',          '303 9th Ave, Brgy. Fort Bonifacio, Taguig City',            'facilities@uptownbonifacio.example', '02-8810-0129'),
  ('Ortigas East Business Center',    '310 Lourdes St, Brgy. Wack-Wack, Mandaluyong City',        'admin@ortigaseast.example',          '02-8810-0130'),
  ('Pasig Tech Park',                 '317 LGU Center Dr, Brgy. Kapitolyo, Pasig City',            'admin@pasigtechpark.example',        '02-8810-0131'),
  ('Molito Commercial Complex',       '324 Madrigal Ave, Brgy. Alabang, Muntinlupa City',          'ops@molitocomplex.example',          '02-8810-0132'),
  ('Makati Finance Center',           '331 Sen. Gil Puyat Ave, Brgy. Poblacion, Makati City',      'admin@makatifin.example',            '02-8810-0133'),
  ('Pasay Doctors Medical Center',    '338 F.B. Harrison St, Brgy. San Isidro, Pasay City',        'admin@pasaydoctors.example',         '02-8810-0134'),
  ('Katigbak Corporate Tower',        '345 Katigbak Dr, Brgy. Ermita, Manila',                     'facilities@katigbaktower.example',   '02-8810-0135'),
  ('Commonwealth Business Park',      '352 Commonwealth Ave, Brgy. Diliman, Quezon City',          'admin@commonwealthbiz.example',      '02-8810-0136'),
  ('The Fort Strip Commercial Ctr',   '359 Rizal Dr, Brgy. Fort Bonifacio, Taguig City',           'ops@fortstrip.example',              '02-8810-0137'),
  ('Wack-Wack Golf Clubhouse',        '366 Wack-Wack Rd, Brgy. Wack-Wack, Mandaluyong City',      'admin@wackwackgolf.example',         '02-8810-0138'),
  ('Kapitolyo Food Strip Center',     '373 United St, Brgy. Kapitolyo, Pasig City',                'ops@kapitolyostrip.example',         '02-8810-0139'),
  ('South Park District Admin',       '380 Commerce Ave, Brgy. Alabang, Muntinlupa City',          'admin@southparkdistrict.example',    '02-8810-0140'),
  ('Jupiter Executive Hub',           '387 Jupiter St, Brgy. Poblacion, Makati City',              'admin@jupiterhub.example',           '02-8810-0141'),
  ('NAIA Terminal 3 Services',        '394 Andrews Ave, Brgy. San Isidro, Pasay City',             'ops@naiat3services.example',         '02-8810-0142'),
  ('Adriatico Street Business Park',  '401 Adriatico St, Brgy. Ermita, Manila',                    'admin@adriaticobizpark.example',     '02-8810-0143'),
  ('Kamias Road Clinical Center',     '408 Kamias Rd, Brgy. Diliman, Quezon City',                 'admin@kamiasclinic.example',         '02-8810-0144'),
  ('Market Market Admin Office',      '415 26th St, Brgy. Fort Bonifacio, Taguig City',            'facilities@marketmarketph.example',  '02-8810-0145'),
  ('The Prism Tower',                 '422 University Pkwy, Brgy. Wack-Wack, Mandaluyong City',    'admin@theprismtower.example',        '02-8810-0146'),
  ('E. Rodriguez Professional Plaza', '429 E. Rodriguez Sr. Ave, Brgy. Kapitolyo, Pasig City',     'admin@erodriplaza.example',          '02-8810-0147'),
  ('Westgate Center Admin',           '436 Filinvest Ave, Brgy. Alabang, Muntinlupa City',         'admin@westgatecenter.example',       '02-8810-0148'),
  ('Chino Roces Commercial Park',     '443 Chino Roces Ave, Brgy. Poblacion, Makati City',         'ops@chinorocespark.example',         '02-8810-0149'),
  ('Vito Cruz Commercial Center',     '450 Vito Cruz Extension, Brgy. San Isidro, Pasay City',     'admin@vitocruzcenter.example',       '02-8810-0150')
) as v(n, a, e, p)
where not exists (select 1 from clients c where c.name = v.n);

-- ============================================================
-- 2. Sublocations: 2 per client
-- ============================================================
insert into sublocations (client_id, name)
select c.id, s.room
from clients c
join (values
  ('Ayala Center Executive Tower',    'Main Lobby — Reception'),
  ('Ayala Center Executive Tower',    'Executive Offices — 5F'),
  ('Harbor View Hotel & Suites',      'Hotel Lobby & Front Desk'),
  ('Harbor View Hotel & Suites',      'Rooms 101-120 Corridor'),
  ('Padre Faura Medical Center',      'Ground Floor — Waiting Area'),
  ('Padre Faura Medical Center',      'Consultation Rooms — 2F'),
  ('Eastwood City Lifestyle Suites',  'Ground Floor — Retail Arcade'),
  ('Eastwood City Lifestyle Suites',  'Residential Suites — 3F'),
  ('BGC Corporate Tower One',         'Lobby & Guard Station'),
  ('BGC Corporate Tower One',         'Conference Rooms A-C — 4F'),
  ('Shaw Blvd Professional Center',   'Main Reception & Waiting'),
  ('Shaw Blvd Professional Center',   'Offices — 2F'),
  ('Meralco Ave Office Complex',      'Ground Floor — Reception'),
  ('Meralco Ave Office Complex',      'Server Room — 1F'),
  ('Alabang Town Center Admin',       'Admin Office — G/F'),
  ('Alabang Town Center Admin',       'Security & Operations Center'),
  ('Legaspi Village Professional Ctr','Reception & Meeting Room'),
  ('Legaspi Village Professional Ctr','Professional Offices — 3F'),
  ('Bay City Professional Center',    'Main Lobby'),
  ('Bay City Professional Center',    'Conference Suite — 2F'),
  ('Taft Avenue Commercial Hub',      'Ground Floor — Retail Units'),
  ('Taft Avenue Commercial Hub',      'Management Office — 2F'),
  ('Timog Avenue Restaurant Hub',     'Dining Hall — G/F'),
  ('Timog Avenue Restaurant Hub',     'Private Function Room — 2F'),
  ('High Street Business Hub',        'Ground Floor — Atrium'),
  ('High Street Business Hub',        'Co-Working Space — 3F'),
  ('Greenfield District Tower',       'Lobby & Concierge'),
  ('Greenfield District Tower',       'Offices — 4F'),
  ('Julia Vargas Corporate Hub',      'Main Reception Area'),
  ('Julia Vargas Corporate Hub',      'Boardroom Suite — 5F'),
  ('Festival Mall Complex',           'Main Concourse — G/F'),
  ('Festival Mall Complex',           'Cinema Foyer — 2F'),
  ('Salcedo Business Suites',         'Lobby & Mailroom'),
  ('Salcedo Business Suites',         'Executive Suites — 6F'),
  ('CCP Complex Administration',      'Admin Office — G/F'),
  ('CCP Complex Administration',      'Main Theater Foyer'),
  ('Mabini Arts & Commerce Center',   'Gallery & Reception — G/F'),
  ('Mabini Arts & Commerce Center',   'Commerce Offices — 2F'),
  ('UP Village Professional Center',  'Reception & Waiting Lounge'),
  ('UP Village Professional Center',  'Consultation Rooms — 2F'),
  ('McKinley Hill Executive Suites',  'Main Lobby & Security'),
  ('McKinley Hill Executive Suites',  'Executive Suites — 7F'),
  ('Pioneer Street Commercial Hub',   'Ground Floor — Showroom'),
  ('Pioneer Street Commercial Hub',   'Back Office — 2F'),
  ('Ortigas Center Executive Suites', 'Reception & Lounge — G/F'),
  ('Ortigas Center Executive Suites', 'Meeting Rooms — 3F'),
  ('Filinvest City Office Park',      'Ground Floor — Lobby'),
  ('Filinvest City Office Park',      'Open Plan Offices — 2F'),
  ('Dela Costa Medical Plaza',        'Medical Reception — G/F'),
  ('Dela Costa Medical Plaza',        'Procedure Rooms — 2F'),
  ('Mall of Asia Event Center',       'Event Hall — G/F'),
  ('Mall of Asia Event Center',       'VIP Lounge & Control Room'),
  ('San Marcelino Learning Hub',      'Main Hall & Reception'),
  ('San Marcelino Learning Hub',      'Classrooms — 2F'),
  ('Cubao Express Business Center',   'Ground Floor — Retail Stalls'),
  ('Cubao Express Business Center',   'Office Units — 3F'),
  ('Uptown Bonifacio Plaza',          'Plaza Level — Reception'),
  ('Uptown Bonifacio Plaza',          'Offices — 2F'),
  ('Ortigas East Business Center',    'Main Lobby'),
  ('Ortigas East Business Center',    'Finance Office — 4F'),
  ('Pasig Tech Park',                 'Ground Floor — Reception'),
  ('Pasig Tech Park',                 'Server & Data Room'),
  ('Molito Commercial Complex',       'Main Concourse — G/F'),
  ('Molito Commercial Complex',       'Admin & Security Office'),
  ('Makati Finance Center',           'Reception & Teller Area — G/F'),
  ('Makati Finance Center',           'Executive Floor — 8F'),
  ('Pasay Doctors Medical Center',    'Emergency & Triage — G/F'),
  ('Pasay Doctors Medical Center',    'Patient Wards — 3F'),
  ('Katigbak Corporate Tower',        'Main Lobby & Guard Desk'),
  ('Katigbak Corporate Tower',        'Corporate Offices — 5F'),
  ('Commonwealth Business Park',      'Ground Floor — Commercial Units'),
  ('Commonwealth Business Park',      'Management Suite — 2F'),
  ('The Fort Strip Commercial Ctr',   'Strip Level — Retail Row'),
  ('The Fort Strip Commercial Ctr',   'Back of House — G/F'),
  ('Wack-Wack Golf Clubhouse',        'Members Lounge & Reception'),
  ('Wack-Wack Golf Clubhouse',        'Dining & Function Hall'),
  ('Kapitolyo Food Strip Center',     'Ground Floor — Food Stalls'),
  ('Kapitolyo Food Strip Center',     'Mezzanine Dining Area'),
  ('South Park District Admin',       'Main Office — G/F'),
  ('South Park District Admin',       'Operations Center — 2F'),
  ('Jupiter Executive Hub',           'Lobby & Meeting Pods'),
  ('Jupiter Executive Hub',           'Executive Offices — 4F'),
  ('NAIA Terminal 3 Services',        'Service Office — G/F'),
  ('NAIA Terminal 3 Services',        'Staff Lounge & Break Room'),
  ('Adriatico Street Business Park',  'Commercial Units — G/F'),
  ('Adriatico Street Business Park',  'Offices — 2F'),
  ('Kamias Road Clinical Center',     'Medical Lobby — G/F'),
  ('Kamias Road Clinical Center',     'Exam Rooms — 2F'),
  ('Market Market Admin Office',      'Admin & Leasing — G/F'),
  ('Market Market Admin Office',      'Security Control Room'),
  ('The Prism Tower',                 'Main Lobby & Concierge'),
  ('The Prism Tower',                 'Premium Offices — 9F'),
  ('E. Rodriguez Professional Plaza', 'Reception & Waiting Area'),
  ('E. Rodriguez Professional Plaza', 'Professional Suites — 3F'),
  ('Westgate Center Admin',           'Admin Office — G/F'),
  ('Westgate Center Admin',           'Mall Operations Center'),
  ('Chino Roces Commercial Park',     'Ground Floor — Commercial Row'),
  ('Chino Roces Commercial Park',     'Back Office — 2F'),
  ('Vito Cruz Commercial Center',     'Main Lobby & Reception'),
  ('Vito Cruz Commercial Center',     'Office Units — 3F')
) as s(client_name, room) on c.name = s.client_name
where not exists (
  select 1 from sublocations x where x.client_id = c.id and x.name = s.room
);

-- ============================================================
-- 3. Equipment: one unit per sublocation
-- ============================================================
with subs as (
  select s.id as sub_id, s.client_id, s.name as sub_name,
         row_number() over (order by c.name, s.name) as n
  from sublocations s
  join clients c on c.id = s.client_id
  where c.name in (
    'Ayala Center Executive Tower','Harbor View Hotel & Suites',
    'Padre Faura Medical Center','Eastwood City Lifestyle Suites',
    'BGC Corporate Tower One','Shaw Blvd Professional Center',
    'Meralco Ave Office Complex','Alabang Town Center Admin',
    'Legaspi Village Professional Ctr','Bay City Professional Center',
    'Taft Avenue Commercial Hub','Timog Avenue Restaurant Hub',
    'High Street Business Hub','Greenfield District Tower',
    'Julia Vargas Corporate Hub','Festival Mall Complex',
    'Salcedo Business Suites','CCP Complex Administration',
    'Mabini Arts & Commerce Center','UP Village Professional Center',
    'McKinley Hill Executive Suites','Pioneer Street Commercial Hub',
    'Ortigas Center Executive Suites','Filinvest City Office Park',
    'Dela Costa Medical Plaza','Mall of Asia Event Center',
    'San Marcelino Learning Hub','Cubao Express Business Center',
    'Uptown Bonifacio Plaza','Ortigas East Business Center',
    'Pasig Tech Park','Molito Commercial Complex',
    'Makati Finance Center','Pasay Doctors Medical Center',
    'Katigbak Corporate Tower','Commonwealth Business Park',
    'The Fort Strip Commercial Ctr','Wack-Wack Golf Clubhouse',
    'Kapitolyo Food Strip Center','South Park District Admin',
    'Jupiter Executive Hub','NAIA Terminal 3 Services',
    'Adriatico Street Business Park','Kamias Road Clinical Center',
    'Market Market Admin Office','The Prism Tower',
    'E. Rodriguez Professional Plaza','Westgate Center Admin',
    'Chino Roces Commercial Park','Vito Cruz Commercial Center'
  )
),
catalogue as (
  select * from (values
    (1,'Daikin','FTKF25TV',2021),(2,'Daikin','FTKF35TV',2022),
    (3,'Carrier','40MBFQ09',2020),(4,'Carrier','40MBFQ12',2021),
    (5,'LG','S4-W09JA3',2019),(6,'LG','S4-Q12JA3',2022),
    (7,'Samsung','AR12TYHYCWK',2020),(8,'Mitsubishi','MSZ-GL25VGD',2021),
    (9,'Panasonic','CS-S18PKH',2019),(10,'Daikin','FTXS35G',2023)
  ) as c(i, brand, model, yr)
)
insert into equipment (name, client_id, sublocation_id, brand_id, model, serial_number, install_year, status)
select
  cat.brand || ' ' || cat.model,
  s.client_id,
  s.sub_id,
  (select b.id from equipment_brands b where b.name = cat.brand),
  cat.model,
  'RC' || lpad(s.n::text, 4, '0'),
  cat.yr,
  'active'
from subs s
join catalogue cat on cat.i = ((s.n - 1) % 10) + 1
where not exists (
  select 1 from equipment e where e.sublocation_id = s.sub_id
);

-- ============================================================
-- 4. Service visits: one per client, spread over Jun–Nov 2026
-- ============================================================
insert into service_visits (reference, client_id, visit_date, state, sublocation, technician_name)
select
  'SV-2026-' || lpad(rn::text, 4, '0'),
  c.id,
  (date '2026-06-01' + ((rn - 1) * 3))::timestamptz,
  (array['approved','approved','review','invoiced','approved'])[1 + ((rn - 1) % 5)],
  (select s.name from sublocations s where s.client_id = c.id order by s.name limit 1),
  (array['Juan Cruz','Maria Reyes','Carlo Santos','Mark Ignacio'])[1 + ((rn - 1) % 4)]
from (
  select c2.id,
         row_number() over (order by c2.name) as rn
  from clients c2
  where c2.name in (
    'Ayala Center Executive Tower','Harbor View Hotel & Suites',
    'Padre Faura Medical Center','Eastwood City Lifestyle Suites',
    'BGC Corporate Tower One','Shaw Blvd Professional Center',
    'Meralco Ave Office Complex','Alabang Town Center Admin',
    'Legaspi Village Professional Ctr','Bay City Professional Center',
    'Taft Avenue Commercial Hub','Timog Avenue Restaurant Hub',
    'High Street Business Hub','Greenfield District Tower',
    'Julia Vargas Corporate Hub','Festival Mall Complex',
    'Salcedo Business Suites','CCP Complex Administration',
    'Mabini Arts & Commerce Center','UP Village Professional Center',
    'McKinley Hill Executive Suites','Pioneer Street Commercial Hub',
    'Ortigas Center Executive Suites','Filinvest City Office Park',
    'Dela Costa Medical Plaza','Mall of Asia Event Center',
    'San Marcelino Learning Hub','Cubao Express Business Center',
    'Uptown Bonifacio Plaza','Ortigas East Business Center',
    'Pasig Tech Park','Molito Commercial Complex',
    'Makati Finance Center','Pasay Doctors Medical Center',
    'Katigbak Corporate Tower','Commonwealth Business Park',
    'The Fort Strip Commercial Ctr','Wack-Wack Golf Clubhouse',
    'Kapitolyo Food Strip Center','South Park District Admin',
    'Jupiter Executive Hub','NAIA Terminal 3 Services',
    'Adriatico Street Business Park','Kamias Road Clinical Center',
    'Market Market Admin Office','The Prism Tower',
    'E. Rodriguez Professional Plaza','Westgate Center Admin',
    'Chino Roces Commercial Park','Vito Cruz Commercial Center'
  )
) c
on conflict (reference) do nothing;

-- ============================================================
-- 5. Service jobs: one per visit, linked to first equipment unit
-- ============================================================
insert into service_jobs (reference, visit_id, equipment_id, client_id, visit_date, state)
select
  'JOB-' || v.reference || '-01',
  v.id,
  (select e.id from equipment e where e.client_id = v.client_id order by e.name limit 1),
  v.client_id,
  v.visit_date,
  'draft'
from service_visits v
where v.reference like 'SV-2026-%'
  and not exists (select 1 from service_jobs j where j.reference = 'JOB-' || v.reference || '-01');

-- ============================================================
-- 6. Invoices: one per client
-- ============================================================
insert into invoices (number, client_id, issue_date, due_date, period_start, period_end, status)
select
  'INV-2026-' || lpad(rn::text, 4, '0'),
  c.id,
  (date '2026-07-01' + ((rn - 1) * 3)),
  (date '2026-07-15' + ((rn - 1) * 3)),
  date '2026-06-01',
  date '2026-06-30',
  (array['paid','paid','unpaid','unpaid','draft'])[1 + ((rn - 1) % 5)]
from (
  select c2.id,
         row_number() over (order by c2.name) as rn
  from clients c2
  where c2.name in (
    'Ayala Center Executive Tower','Harbor View Hotel & Suites',
    'Padre Faura Medical Center','Eastwood City Lifestyle Suites',
    'BGC Corporate Tower One','Shaw Blvd Professional Center',
    'Meralco Ave Office Complex','Alabang Town Center Admin',
    'Legaspi Village Professional Ctr','Bay City Professional Center',
    'Taft Avenue Commercial Hub','Timog Avenue Restaurant Hub',
    'High Street Business Hub','Greenfield District Tower',
    'Julia Vargas Corporate Hub','Festival Mall Complex',
    'Salcedo Business Suites','CCP Complex Administration',
    'Mabini Arts & Commerce Center','UP Village Professional Center',
    'McKinley Hill Executive Suites','Pioneer Street Commercial Hub',
    'Ortigas Center Executive Suites','Filinvest City Office Park',
    'Dela Costa Medical Plaza','Mall of Asia Event Center',
    'San Marcelino Learning Hub','Cubao Express Business Center',
    'Uptown Bonifacio Plaza','Ortigas East Business Center',
    'Pasig Tech Park','Molito Commercial Complex',
    'Makati Finance Center','Pasay Doctors Medical Center',
    'Katigbak Corporate Tower','Commonwealth Business Park',
    'The Fort Strip Commercial Ctr','Wack-Wack Golf Clubhouse',
    'Kapitolyo Food Strip Center','South Park District Admin',
    'Jupiter Executive Hub','NAIA Terminal 3 Services',
    'Adriatico Street Business Park','Kamias Road Clinical Center',
    'Market Market Admin Office','The Prism Tower',
    'E. Rodriguez Professional Plaza','Westgate Center Admin',
    'Chino Roces Commercial Park','Vito Cruz Commercial Center'
  )
) c
on conflict (number) do nothing;

-- Invoice lines: PM service + filter cleaning per invoice
insert into invoice_lines (invoice_id, service_type, equipment_label, visits, unit_rate, amount)
select i.id, 'Preventive Maintenance', 'Split-type air conditioning units', 1, 2500.00, 2500.00
from invoices i
where i.number like 'INV-2026-%'
  and not exists (select 1 from invoice_lines l where l.invoice_id = i.id and l.service_type = 'Preventive Maintenance');

insert into invoice_lines (invoice_id, service_type, equipment_label, visits, unit_rate, amount)
select i.id, 'Filter Cleaning & Chemical Wash', 'Indoor and outdoor units', 1, 800.00, 800.00
from invoices i
where i.number like 'INV-2026-%'
  and not exists (select 1 from invoice_lines l where l.invoice_id = i.id and l.service_type = 'Filter Cleaning & Chemical Wash');

-- ============================================================
-- Summary
-- ============================================================
select 'clients'    as table_name, count(*) as rows_added from clients      where name in ('Ayala Center Executive Tower','Vito Cruz Commercial Center')
union all
select 'sublocations', count(*) from sublocations s join clients c on c.id = s.client_id
  where c.name in ('Ayala Center Executive Tower','Harbor View Hotel & Suites','Vito Cruz Commercial Center')
union all
select 'equipment',  count(*) from equipment e join clients c on c.id = e.client_id
  where c.name like '%Executive%' or c.name like '%Hub%'
union all
select 'visits',     count(*) from service_visits  where reference like 'SV-2026-%'
union all
select 'jobs',       count(*) from service_jobs    where reference like 'JOB-SV-2026-%'
union all
select 'invoices',   count(*) from invoices        where number    like 'INV-2026-%'
union all
select 'inv_lines',  count(*) from invoice_lines l
  join invoices i on i.id = l.invoice_id  where i.number like 'INV-2026-%';
