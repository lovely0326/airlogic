-- =============================================================================
-- 052_sample_client_2_full_history.sql
-- ONE made-up client with a complete history: "Greenfield Pharmacy" (sample client 2,
-- email sample-02@example.com). Everything is linked: 2 rooms, 2 units, 4 finished
-- visits over the last 9 months (readings, inspection results, technician notes,
-- diagnosis, work performed, recommendations, approved reports), quotations,
-- invoices (paid and unpaid) and 1 upcoming scheduled visit.
-- Run AFTER scripts/erase-all-data.sql if you erased everything, and after 051.
-- Find or remove later: client email sample-02@example.com, visit references SV-2026-G02-n.
-- Safe to run again: it skips anything that already exists. Nothing is deleted.
-- No "job assigned" notifications are created while it runs.
-- =============================================================================
begin;

do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'service_visits_notify_assigned') then alter table service_visits disable trigger service_visits_notify_assigned; end if;
  if exists (select 1 from pg_trigger where tgname = 'quotations_notify_review') then alter table quotations disable trigger quotations_notify_review; end if;
  if exists (select 1 from pg_trigger where tgname = 'checklist_lines_notify_mention') then alter table checklist_lines disable trigger checklist_lines_notify_mention; end if;
end $$;

-- 1) Client, rooms, units
insert into clients (name, address, email, phone, contact_person, is_demo)
select 'Greenfield Pharmacy', '88 Shaw Blvd., Brgy. Wack-Wack, Mandaluyong City', 'sample-02@example.com', '0917-202-1074', 'Mr. Paolo Reyes', false
where not exists (select 1 from clients where email = 'sample-02@example.com');

insert into sublocations (client_id, name)
select c.id, r.name from clients c cross join (values ('Main Office'), ('Meeting Room')) r(name)
where c.email = 'sample-02@example.com'
  and not exists (select 1 from sublocations x where x.client_id = c.id and x.name = r.name);

insert into equipment_brands (name) select b from (values ('Daikin'), ('Carrier')) v(b) where not exists (select 1 from equipment_brands e where e.name = v.b);
insert into equipment_categories (name) select b from (values ('Split Type'), ('Cassette')) v(b) where not exists (select 1 from equipment_categories e where e.name = v.b);

insert into equipment (name, client_id, sublocation_id, brand_id, category_id, model, serial_number, is_demo)
select 'AC ' || u.k || ' - ' || u.room, c.id,
       (select x.id from sublocations x where x.client_id = c.id and x.name = u.room),
       (select id from equipment_brands where name = u.brand), (select id from equipment_categories where name = u.cat),
       u.model, 'SMP2-' || u.k || '-' || upper(substr(md5(c.id::text || u.k), 1, 5)), false
from clients c
cross join (values (1, 'Main Office', 'Daikin', 'Split Type', 'FTKQ25'), (2, 'Meeting Room', 'Carrier', 'Cassette', '40MBFQ09')) u(k, room, brand, cat, model)
where c.email = 'sample-02@example.com'
  and not exists (select 1 from equipment e where e.client_id = c.id and e.name = 'AC ' || u.k || ' - ' || u.room);

-- 2) Visits: 4 finished (oldest first) and 1 upcoming
create temp table _g2 (n int, days_ago int, concern text, diagnosis text, work jsonb, recs jsonb, state text, paid boolean, note1 text, note2 text) on commit drop;
insert into _g2 values
 (1, 270, 'Routine quarterly maintenance', 'Both units in good condition. Filters lightly dusty.', '["Cleaned filters","Washed indoor coils","Checked refrigerant pressure","Cleared drain line"]'::jsonb, '["Next quarterly service in 3 months"]'::jsonb, 'invoiced', true,
  'AC 1 filter heavily dusty, cleaned. Pressure normal.', 'AC 2 normal. Drain line cleared.'),
 (2, 180, 'AC 2 water dripping from indoor unit', 'Clogged drain line caused overflow of the drain pan.', '["Flushed drain line","Cleaned drain pan","Applied drain treatment","Checked for leaks"]'::jsonb, '["Clean drain line every quarter","Keep the area under the unit clear"]'::jsonb, 'invoiced', true,
  'AC 1 normal. Noted slight noise on fan, monitor.', 'Drain line was blocked with algae. Flushed and tested for 15 minutes, no more dripping.'),
 (3, 90, 'AC 1 not cooling well, takes long to cool the room', 'Low refrigerant and dirty outdoor coil.', '["Washed outdoor coil","Leak check on flare joints","Refrigerant top-up","Replaced fan capacitor"]'::jsonb, '["Replace AC 1 outdoor fan motor within 6 months","Quarterly coil washing"]'::jsonb, 'invoiced', true,
  'AC 1 supply air 9 C after top-up. Fan capacitor weak, replaced.', 'AC 2 normal, all readings in range.'),
 (4, 20, 'Quarterly maintenance and gas check', 'AC 1 outdoor fan motor drawing high amps. AC 2 normal.', '["Cleaned filters","Washed indoor and outdoor coils","Measured amp draw and pressures","Tightened electrical terminals"]'::jsonb, '["Replace AC 1 outdoor fan motor (quotation sent)","Next quarterly service in 3 months"]'::jsonb, 'approved', false,
  'AC 1 amp draw L1 above nameplate. Recommend fan motor replacement.', 'AC 2 all normal.'),
 (5, -3, 'Replace AC 1 outdoor fan motor', null, '[]'::jsonb, '[]'::jsonb, 'draft', false, null, null);

do $$
declare
  cid uuid; tech uuid; techname text; mgr uuid; r record; vid uuid; vdate timestamptz; eq record; jid uuid; qid uuid; iid uuid; done boolean;
  inv_no text; tot numeric;
begin
  select id into cid from clients where email = 'sample-02@example.com';
  select id, full_name into tech, techname from profiles where role in ('tech', 'senior_tech') order by (role = 'tech') desc, full_name limit 1;
  select id into mgr from profiles where role = 'manager' order by full_name limit 1;

  for r in select * from _g2 order by n loop
    continue when exists (select 1 from service_visits where reference = 'SV-2026-G02-' || r.n);
    done := r.state <> 'draft';
    vdate := ((current_date at time zone 'Asia/Manila')::date - r.days_ago) + make_time(9, 30, 0) at time zone 'Asia/Manila';
    insert into service_visits (reference, client_id, technician_id, technician_name, visit_date, service_details, customer_concern, diagnosis, work_performed, recommendations,
                                scheduled_at, scheduled_end_at, dispatch_status, state, report_status, report_approved_by, report_approved_at, assigned_at, work_done, is_demo)
    values ('SV-2026-G02-' || r.n, cid, tech, techname, vdate, r.concern, r.concern, r.diagnosis, r.work, r.recs,
            vdate, vdate + interval '2 hours', case when done then 'completed' else 'scheduled' end, r.state,
            case when done then 'approved' else 'review' end, case when done then mgr end, case when done then vdate + interval '1 day' end,
            vdate - interval '2 days', case when done then 'Service completed and tested.' end, false)
    returning id into vid;

    for eq in select q.id, q.name, row_number() over (order by q.name) rn from equipment q where q.client_id = cid and q.name like 'AC _ - %' loop
      insert into service_jobs (reference, visit_id, equipment_id, client_id, technician_id, visit_date, state, is_demo,
                                tech_notes, completed_at, completed_by, completed_by_name, diagnosis, work_performed, recommendations)
      values ('SV-2026-G02-' || r.n || '-EQ' || eq.rn, vid, eq.id, cid, tech, vdate, case when done then 'approved' else 'draft' end, false,
              case when done and eq.rn = 1 then r.note1 when done then r.note2 end,
              case when done then vdate + interval '2 hours' end, case when done then tech end, case when done then techname end,
              case when done then r.diagnosis end, case when done then r.work else '[]'::jsonb end, case when done then r.recs else '[]'::jsonb end)
      returning id into jid;

      -- Inspection results and readings (the database already added the blank form to the unit)
      if done then
        update checklist_lines set value = 'Normal' where job_id = jid and key in ('k01','k02','k03','k04','k05','k06','k14','k15','k16','k17','k18','k19');
        update checklist_lines set value = 'No Leak' where job_id = jid and key = 'k20';
        update checklist_lines set value = '229' where job_id = jid and key = 'k09';
        update checklist_lines set value = case when r.n = 4 and eq.rn = 1 then '9.8' else '7.2' end where job_id = jid and key = 'k10';
        update checklist_lines set value = case when r.n = 4 and eq.rn = 1 then '9.6' else '7.1' end where job_id = jid and key = 'k11';
        update checklist_lines set value = case when r.n = 4 and eq.rn = 1 then '9.7' else '7.2' end where job_id = jid and key = 'k12';
        update checklist_lines set value = case when eq.rn = 1 then '320' else '410' end where job_id = jid and key = 'k13';
        update checklist_lines set value = case when r.n = 4 and eq.rn = 1 then 'Needs Repair' else 'Normal' end where job_id = jid and key = 'k04';
        update checklist_lines set value = case when eq.rn = 1 then r.note1 else r.note2 end where job_id = jid and key = 'k21';
      end if;
    end loop;

    -- Quotations: visit 3 (gas top-up) approved, visit 4 (fan motor) approved
    if r.n in (3, 4) then
      insert into quotations (visit_id, client_id, quote_type, status, subtotal, total, remarks, approved_by, approved_at)
      values (vid, cid, 'one_time', 'approved', case r.n when 3 then 2350 else 4800 end, case r.n when 3 then 2350 else 4800 end,
              case r.n when 3 then 'Refrigerant top-up and capacitor' else 'Outdoor fan motor replacement' end, mgr, vdate + interval '1 day')
      returning id into qid;
      if r.n = 3 then
        insert into quotation_lines (quotation_id, name, qty, unit_price, amount, sort_order) values
          (qid, 'Coil washing', 1, 850, 850, 0), (qid, 'Freon Refill', 1, 1000, 1000, 1), (qid, 'Fan capacitor', 1, 500, 500, 2);
      else
        insert into quotation_lines (quotation_id, name, qty, unit_price, amount, sort_order) values
          (qid, 'Outdoor fan motor', 1, 3800, 3800, 0), (qid, 'Labor', 1, 1000, 1000, 1);
      end if;
    end if;

    -- Invoices for the first three visits (paid) and the latest (unpaid)
    if r.n <= 4 then
      inv_no := 'SMP2-INV-' || lpad(r.n::text, 3, '0');
      tot := case r.n when 1 then 1800 when 2 then 1500 when 3 then 2350 else 2400 end;
      insert into invoices (number, client_id, visit_id, issue_date, due_date, period_start, period_end, status, is_demo)
      values (inv_no, cid, vid, vdate::date + 1, vdate::date + 15, vdate::date, vdate::date, case when r.paid then 'paid' else 'unpaid' end, false)
      returning id into iid;
      insert into invoice_lines (invoice_id, visit_id, service_type, equipment_label, visits, quantity, unit_rate, amount)
      values (iid, vid, case r.n when 2 then 'Repair - Drain Line' when 3 then 'Repair - Refrigerant and Capacitor' else 'Preventive Maintenance' end, 'AC 1 and AC 2', 1, 1, tot, tot);
    end if;
  end loop;
end $$;

do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'service_visits_notify_assigned') then alter table service_visits enable trigger service_visits_notify_assigned; end if;
  if exists (select 1 from pg_trigger where tgname = 'quotations_notify_review') then alter table quotations enable trigger quotations_notify_review; end if;
  if exists (select 1 from pg_trigger where tgname = 'checklist_lines_notify_mention') then alter table checklist_lines enable trigger checklist_lines_notify_mention; end if;
end $$;

commit;

-- Check: expect 1 client, 2 units, 5 visits, 10 jobs, 2 quotations, 4 invoices
select (select count(*) from clients where email = 'sample-02@example.com') clients,
       (select count(*) from equipment e join clients c on c.id = e.client_id where c.email = 'sample-02@example.com') units,
       (select count(*) from service_visits where reference like 'SV-2026-G02-%') visits,
       (select count(*) from service_jobs where reference like 'SV-2026-G02-%') jobs,
       (select count(*) from quotations q join service_visits v on v.id = q.visit_id where v.reference like 'SV-2026-G02-%') quotations,
       (select count(*) from invoices where number like 'SMP2-INV-%') invoices;
