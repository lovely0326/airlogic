-- =============================================================================
-- 045_sample_clients_visits.sql
-- 50 made-up clients for trying out the whole flow (Masterlist, Dispatch, phone,
-- reports, invoices). They are NOT marked demo, so they behave like real clients.
-- Each has 2 rooms, 2 units and one scheduled visit with both units on it,
-- assigned to your technicians in turn, spread over the next 14 days.
-- How to find or remove them later: client email  sample-NN@example.com,
-- visit reference  SV-2026-SNN.  (example.com never delivers mail.)
-- Safe to run again: anything already created is skipped. Nothing is deleted.
-- =============================================================================
begin;

-- No "job assigned" bell for 50 visits at once.
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'service_visits_notify_assigned') then
    alter table service_visits disable trigger service_visits_notify_assigned;
  end if;
end $$;

create temp table _smp (n int, name text, address text, contact text) on commit drop;
insert into _smp values
  (1, 'Mabini Dental Clinic', '14 Mabini St., Brgy. Poblacion, Makati City', 'Dr. Rina Mabini'),
  (2, 'Greenfield Pharmacy', '88 Shaw Blvd., Brgy. Wack-Wack, Mandaluyong City', 'Mr. Paolo Reyes'),
  (3, 'Santos Law Offices', 'Unit 1204 Cityland Tower, Ortigas Center, Pasig City', 'Atty. Maria Santos'),
  (4, 'Kapitolyo Coffee Roasters', '21 Brixton St., Brgy. Kapitolyo, Pasig City', 'Ms. Joy Valdez'),
  (5, 'Bonifacio Fitness Studio', '3F High Street South, Bonifacio Global City, Taguig', 'Mr. Carlo Ramos'),
  (6, 'Little Scholars Learning Center', '55 Scout Tuason St., Brgy. Laging Handa, Quezon City', 'Ms. Teresa Lim'),
  (7, 'Alabang Medical Plaza', 'Madrigal Ave., Ayala Alabang, Muntinlupa City', 'Ms. Grace Tan'),
  (8, 'Cubao Tech Hub', '12 Gen. Romulo Ave., Cubao, Quezon City', 'Mr. Dennis Cruz'),
  (9, 'Pasay Bayview Hotel', 'Roxas Blvd. cor. Buendia, Pasay City', 'Ms. Liza Aquino'),
  (10, 'San Juan Family Restaurant', '7 N. Domingo St., Brgy. Pinaglabanan, San Juan City', 'Mr. Eddie Chua'),
  (11, 'Mandaluyong Print Works', '210 Boni Ave., Brgy. Barangka, Mandaluyong City', 'Mr. Nestor Bautista'),
  (12, 'Marikina Shoe Gallery', '45 Shoe Ave., Brgy. Sto. Nino, Marikina City', 'Ms. Ana Villanueva'),
  (13, 'Taguig Data Center Annex', 'Upper McKinley Rd., McKinley Hill, Taguig', 'Mr. Kevin Ong'),
  (14, 'Paranaque Sports Club', 'Dr. A. Santos Ave., Brgy. San Dionisio, Paranaque City', 'Mr. Rafael Soriano'),
  (15, 'Las Pinas Community Clinic', 'Alabang-Zapote Rd., Brgy. Almanza Uno, Las Pinas City', 'Dr. Beth Navarro'),
  (16, 'Makati Creative Studio', '6780 Ayala Ave., Brgy. San Lorenzo, Makati City', 'Ms. Camille Dizon'),
  (17, 'Ortigas Insurance Brokers', 'Unit 8B Strata 100, Emerald Ave., Ortigas Center, Pasig City', 'Mr. Jerome Castillo'),
  (18, 'Katipunan Bookshop Cafe', 'Katipunan Ave., Brgy. Loyola Heights, Quezon City', 'Ms. Patricia Gomez'),
  (19, 'Eastwood Call Center Floor 4', 'Eastwood Cyberpark, Libis, Quezon City', 'Mr. Mark Fernandez'),
  (20, 'Binondo Trading Co.', 'Ongpin St., Binondo, Manila', 'Mr. William Go'),
  (21, 'Malate Boutique Inn', 'Adriatico St., Malate, Manila', 'Ms. Rowena Pascual'),
  (22, 'Valenzuela Cold Storage Office', 'MacArthur Highway, Brgy. Karuhatan, Valenzuela City', 'Mr. Ricky Mendoza'),
  (23, 'Caloocan Auto Parts Depot', '10th Ave., Brgy. 120, Caloocan City', 'Mr. Jun Salazar'),
  (24, 'Pateros Wellness Spa', 'M. Almeda St., Brgy. San Roque, Pateros', 'Ms. Jocelyn Cabrera'),
  (25, 'Muntinlupa Learning Hub', 'Filinvest Corporate City, Alabang, Muntinlupa City', 'Ms. Daisy Flores'),
  (26, 'Quezon Ave Medical Lab', 'Quezon Ave., Brgy. Sto. Domingo, Quezon City', 'Dr. Arturo Diaz'),
  (27, 'Timog Event Venue', 'Timog Ave., Brgy. South Triangle, Quezon City', 'Ms. Faith Herrera'),
  (28, 'Rockwell Dental Group', 'Power Plant Mall, Rockwell Center, Makati City', 'Dr. Victor Lee'),
  (29, 'Greenhills Jewelry Center', 'Ortigas Ave., Greenhills, San Juan City', 'Ms. Susan Yap'),
  (30, 'Ermita Language School', 'Padre Faura St., Ermita, Manila', 'Ms. Helen Ocampo'),
  (31, 'Pasig Riverside Clinic', 'C. Raymundo Ave., Brgy. Maybunga, Pasig City', 'Dr. Lorna Pineda'),
  (32, 'BGC Law and Tax Partners', '26th St. cor. 9th Ave., Bonifacio Global City, Taguig', 'Mr. Anthony Co'),
  (33, 'Sampaloc Printing Press', 'Espana Blvd., Sampaloc, Manila', 'Mr. Danilo Rivera'),
  (34, 'Quezon City Veterinary Clinic', 'Tomas Morato Ave., Brgy. Sacred Heart, Quezon City', 'Dr. Mia Torres'),
  (35, 'Fairview Bakeshop', 'Regalado Ave., Brgy. Fairview, Quezon City', 'Ms. Nena Aguilar'),
  (36, 'Mckinley Wellness Center', 'McKinley Parkway, Fort Bonifacio, Taguig', 'Ms. Isabel Moreno'),
  (37, 'Cainta Furniture Showroom', 'Ortigas Ave. Extension, Cainta, Rizal', 'Mr. Gilbert Santiago'),
  (38, 'Antipolo Hilltop Resort Office', 'Sumulong Highway, Antipolo City', 'Ms. Marites Lopez'),
  (39, 'San Pedro Logistics Office', 'National Highway, Brgy. Landayan, San Pedro, Laguna', 'Mr. Romeo Garcia'),
  (40, 'Paco Medical Supplies', 'Pedro Gil St., Paco, Manila', 'Mr. Alvin Domingo'),
  (41, 'Pioneer Trading Post', 'Pioneer St., Brgy. Highway Hills, Mandaluyong City', 'Ms. Cecilia Uy'),
  (42, 'Bacoor Community Bank', 'Aguinaldo Highway, Bacoor, Cavite', 'Mr. Raymond Delos Reyes'),
  (43, 'Imus Computer Center', 'Nueno Ave., Brgy. Pasong Buaya, Imus, Cavite', 'Mr. Joel Manalo'),
  (44, 'Dasmarinas Dental Care', 'Aguinaldo Highway, Dasmarinas, Cavite', 'Dr. Karen Bernardo'),
  (45, 'Muntinlupa Seafood Grill', 'Commerce Ave., Filinvest, Alabang, Muntinlupa City', 'Mr. Francis Yu'),
  (46, 'Sta. Mesa Fabrics', 'Ramon Magsaysay Blvd., Sta. Mesa, Manila', 'Ms. Leonora Padilla'),
  (47, 'Pioneer Business Suites', 'Pioneer St. cor. EDSA, Mandaluyong City', 'Mr. Sherwin Abad'),
  (48, 'Libis Tower Property Office', 'E. Rodriguez Jr. Ave., Libis, Quezon City', 'Ms. Annabelle Tiu'),
  (49, 'Pasay Airport Cargo Office', 'Domestic Rd., Brgy. 183, Pasay City', 'Mr. Harold Javier'),
  (50, 'Tandang Sora Hardware', 'Tandang Sora Ave., Brgy. Culiat, Quezon City', 'Mr. Benjie Matias');

-- 1) Clients
insert into clients (name, address, email, phone, contact_person, is_demo)
select s.name, s.address, 'sample-' || lpad(s.n::text, 2, '0') || '@example.com',
       '0917-' || lpad((200 + s.n)::text, 3, '0') || '-' || lpad((1000 + s.n * 37)::text, 4, '0'), s.contact, false
from _smp s
where not exists (select 1 from clients c where c.email = 'sample-' || lpad(s.n::text, 2, '0') || '@example.com');

-- 2) Two rooms per client
insert into sublocations (client_id, name)
select c.id, r.name
from clients c join _smp s on c.email = 'sample-' || lpad(s.n::text, 2, '0') || '@example.com'
cross join (values ('Main Office'), ('Meeting Room')) r(name)
where not exists (select 1 from sublocations x where x.client_id = c.id and x.name = r.name);

-- 3) Two units per client (brand, type and model rotate)
insert into equipment (name, client_id, sublocation_id, brand_id, category_id, model, serial_number, is_demo)
select 'AC ' || u.k || ' - ' || (array['Main Office','Meeting Room'])[u.k], c.id,
       (select x.id from sublocations x where x.client_id = c.id and x.name = (array['Main Office','Meeting Room'])[u.k]),
       (select id from equipment_brands   where name = (array['Daikin','Carrier','LG'])[1 + (s.n + u.k) % 3]),
       (select id from equipment_categories where name = (array['Split Type','Cassette','Floor Standing'])[1 + (s.n + u.k) % 3]),
       (array['FTKQ25','40MBFQ09','S4-W09JA3'])[1 + (s.n + u.k) % 3],
       'SMP-' || upper(substr(md5(c.id::text || u.k), 1, 7)), false
from clients c join _smp s on c.email = 'sample-' || lpad(s.n::text, 2, '0') || '@example.com'
cross join (values (1), (2)) u(k)
where not exists (select 1 from equipment e where e.client_id = c.id and e.name = 'AC ' || u.k || ' - ' || (array['Main Office','Meeting Room'])[u.k]);

-- 4) One scheduled visit per client, assigned to the technicians in turn
do $$
declare
  fields uuid[]; nf int; r record; fid uuid; fname text; start_ts timestamptz;
begin
  select coalesce(array_agg(id order by full_name), '{}') into fields from profiles where role in ('tech', 'senior_tech');
  nf := coalesce(array_length(fields, 1), 0);
  for r in select s.n, c.id as client_id from _smp s join clients c on c.email = 'sample-' || lpad(s.n::text, 2, '0') || '@example.com' order by s.n loop
    continue when exists (select 1 from service_visits where reference = 'SV-2026-S' || lpad(r.n::text, 2, '0'));
    fid := case when nf > 0 then fields[1 + (r.n % nf)] end;
    fname := (select full_name from profiles where id = fid);
    start_ts := ((current_date at time zone 'Asia/Manila')::date + (r.n % 14)) + make_time(9 + (r.n % 6), 0, 0) at time zone 'Asia/Manila';
    insert into service_visits (reference, client_id, technician_id, technician_name, visit_date, service_details,
                                scheduled_at, scheduled_end_at, dispatch_status, state, assigned_at, is_demo)
    values ('SV-2026-S' || lpad(r.n::text, 2, '0'), r.client_id, fid, fname, start_ts,
            (array['Routine maintenance','AC not cooling','Preventive maintenance (quarterly)','Water leaking','Cleaning and gas check'])[1 + r.n % 5],
            start_ts, start_ts + interval '2 hours', 'scheduled', 'draft', case when fid is not null then now() end, false);
  end loop;
end $$;

-- 5) Put each client's two units on its visit (the database adds the checklist)
insert into service_jobs (reference, visit_id, equipment_id, client_id, technician_id, visit_date, state, is_demo)
select v.reference || '-EQ' || e.rn, v.id, e.id, v.client_id, v.technician_id, v.visit_date, 'draft', false
from service_visits v
join (select e.*, row_number() over (partition by client_id order by name) rn from equipment e where e.serial_number like 'SMP-%') e on e.client_id = v.client_id
where v.reference like 'SV-2026-S__'
  and not exists (select 1 from service_jobs j where j.visit_id = v.id and j.equipment_id = e.id);

do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'service_visits_notify_assigned') then
    alter table service_visits enable trigger service_visits_notify_assigned;
  end if;
end $$;

commit;

-- Check: expect 50 / 100 / 50 / 100
select (select count(*) from clients where email like 'sample-%@example.com') clients,
       (select count(*) from equipment where serial_number like 'SMP-%') units,
       (select count(*) from service_visits where reference like 'SV-2026-S__') visits,
       (select count(*) from service_jobs where reference like 'SV-2026-S__-EQ_') jobs;
