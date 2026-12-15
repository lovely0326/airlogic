-- 042: add the inspection items that the Aircon Service mockup has and the checklist did not, and make every new unit
-- get the full checklist automatically.
--   Indoor:        k53 Drain Line, k54 Blower Fan, k55 Fan Motor
--   Outdoor OFF:   k56 / k57 / k58 Megger U, V, W Phase (insulation resistance, MΩ)
--   Outdoor ON:    k59 Outdoor Anemometer (CFM, condenser)
-- 1. airlogic_checklist_template() holds the whole checklist (k01-k59) in one place.
-- 2. Units that already have an inspection form get the seven new rows (empty). Nothing existing is changed or removed.
-- 3. Open visits (draft, scheduled or in progress) whose units have no form yet get the full form.
-- 4. A trigger gives every unit added to a visit from now on the full form, so the phone and the website show it at once.
-- Safe to run again: rows are only added where they are missing.

begin;

alter table checklist_lines add column if not exists section text;
alter table checklist_lines add column if not exists standard text;

create or replace function airlogic_checklist_template()
returns table(phase int, section text, key text, label text, standard text)
language sql immutable as $$
  select * from (values
    (1, 'Ph 1 — Outdoor OFF', 'k01', 'Breaker Wires & Terminals', 'Normal'),
    (1, 'Ph 1 — Outdoor OFF', 'k02', 'Compressor Body', 'Normal'),
    (1, 'Ph 1 — Outdoor OFF', 'k03', 'Coils & Fins', 'Normal'),
    (1, 'Ph 1 — Outdoor OFF', 'k04', 'Motor & Fan', 'Normal'),
    (1, 'Ph 1 — Outdoor OFF', 'k05', 'PCB', 'Normal'),
    (1, 'Ph 1 — Outdoor OFF', 'k06', 'IPM', 'Normal'),
    (1, 'Ph 1 — Outdoor OFF', 'k07', 'Wires & Terminals', 'Normal'),
    (1, 'Ph 1 — Outdoor OFF', 'k08', 'Cable Ties/Paste/Grommets', 'Normal'),
    (1, 'Ph 1 — Outdoor OFF', 'k56', 'Megger U Phase', '≥ 1.0 MΩ'),
    (1, 'Ph 1 — Outdoor OFF', 'k57', 'Megger V Phase', '≥ 1.0 MΩ'),
    (1, 'Ph 1 — Outdoor OFF', 'k58', 'Megger W Phase', '≥ 1.0 MΩ'),
    (2, 'Ph 2 — Outdoor ON', 'k09', 'Line Voltage', '198–242 V'),
    (2, 'Ph 2 — Outdoor ON', 'k10', 'Amp Draw L1', 'Nameplate ±10%'),
    (2, 'Ph 2 — Outdoor ON', 'k11', 'Amp Draw L2', 'Nameplate ±10%'),
    (2, 'Ph 2 — Outdoor ON', 'k12', 'Amp Draw L3', 'Nameplate ±10%'),
    (2, 'Ph 2 — Outdoor ON', 'k59', 'Outdoor Anemometer (CFM)', 'condenser'),
    (3, 'Ph 3 — Indoor Unit', 'k13', 'Anemometer (CFM)', 'Per BTU rating'),
    (3, 'Ph 3 — Indoor Unit', 'k14', 'Coil & Fins', 'Normal'),
    (3, 'Ph 3 — Indoor Unit', 'k15', 'Drain Pan', 'Normal'),
    (3, 'Ph 3 — Indoor Unit', 'k53', 'Drain Line', 'Normal'),
    (3, 'Ph 3 — Indoor Unit', 'k54', 'Blower Fan', 'Normal'),
    (3, 'Ph 3 — Indoor Unit', 'k55', 'Fan Motor', 'Normal'),
    (3, 'Ph 3 — Indoor Unit', 'k16', 'Wires (tactile)', 'Normal'),
    (4, 'Ph 4 — Line Set', 'k17', 'Insulation Tape', 'Normal'),
    (4, 'Ph 4 — Line Set', 'k18', 'Wire Condition', 'Normal'),
    (4, 'Ph 4 — Line Set', 'k19', 'Condensation', 'Normal'),
    (4, 'Ph 4 — Line Set', 'k20', 'Leak Check', 'No Leak'),
    (4, 'Ph 4 — Line Set', 'k21', 'Tech Notes', '—'),
    (5, 'Fieldpiece — Air Side', 'k22', 'Return Air Dry Bulb', '—'),
    (5, 'Fieldpiece — Air Side', 'k23', 'Supply Air Dry Bulb', '—'),
    (5, 'Fieldpiece — Air Side', 'k24', 'Target Evaporator Exit', '—'),
    (5, 'Fieldpiece — Air Side', 'k25', 'Return Air Wet Bulb', '—'),
    (5, 'Fieldpiece — Air Side', 'k26', 'Supply Air Wet Bulb', '—'),
    (5, 'Fieldpiece — Air Side', 'k27', 'Return RH%', '—'),
    (5, 'Fieldpiece — Air Side', 'k28', 'Supply RH%', '—'),
    (5, 'Fieldpiece — Air Side', 'k29', 'Return Dew Point', '—'),
    (5, 'Fieldpiece — Air Side', 'k30', 'Supply Dew Point', '—'),
    (5, 'Fieldpiece — Air Side', 'k31', 'Return Enthalpy', '—'),
    (5, 'Fieldpiece — Air Side', 'k32', 'Supply Enthalpy', '—'),
    (5, 'Fieldpiece — Air Side', 'k33', 'Cooling Airflow', '—'),
    (5, 'Fieldpiece — Air Side', 'k34', 'Cooling System Capacity', '—'),
    (5, 'Fieldpiece — Air Side', 'k35', 'Heating Airflow', '—'),
    (5, 'Fieldpiece — Air Side', 'k36', 'Heating System Capacity', '—'),
    (5, 'Fieldpiece — Air Side', 'k37', 'Delta T (T1-T2)', '≥ 8 °C'),
    (6, 'Fieldpiece — Refrigerant Side', 'k38', 'Refrigerant Type', '—'),
    (6, 'Fieldpiece — Refrigerant Side', 'k39', 'Outdoor Dry Bulb Temp', '—'),
    (6, 'Fieldpiece — Refrigerant Side', 'k40', 'Suction Line Pressure', '—'),
    (6, 'Fieldpiece — Refrigerant Side', 'k41', 'Liquid Line Pressure', '—'),
    (6, 'Fieldpiece — Refrigerant Side', 'k42', 'Vapor Saturation Temp', '—'),
    (6, 'Fieldpiece — Refrigerant Side', 'k43', 'Liquid Saturation Temp', '—'),
    (6, 'Fieldpiece — Refrigerant Side', 'k44', 'Suction Line Temperature', '—'),
    (6, 'Fieldpiece — Refrigerant Side', 'k45', 'Liquid Line Temperature', '—'),
    (6, 'Fieldpiece — Refrigerant Side', 'k46', 'Target Superheat', '—'),
    (6, 'Fieldpiece — Refrigerant Side', 'k47', 'Actual Superheat', '—'),
    (6, 'Fieldpiece — Refrigerant Side', 'k48', 'Target Subcooling', '—'),
    (6, 'Fieldpiece — Refrigerant Side', 'k49', 'Actual Subcooling', '—'),
    (7, 'Fieldpiece — Manometer Pressure', 'k50', 'Manometer P1', '—'),
    (7, 'Fieldpiece — Manometer Pressure', 'k51', 'Manometer P2', '—'),
    (7, 'Fieldpiece — Manometer Pressure', 'k52', 'P1 − P2', '—')
  ) as t(phase, section, key, label, standard)
$$;

-- 2. The seven new items on units that already have an inspection form
insert into checklist_lines (job_id, phase, key, label, value, section, standard)
select j.id, t.phase, t.key, t.label, null, t.section, t.standard
from service_jobs j
cross join airlogic_checklist_template() t
where t.key in ('k53','k54','k55','k56','k57','k58','k59')
  and exists (select 1 from checklist_lines c where c.job_id = j.id and c.key = 'k01')
  and not exists (select 1 from checklist_lines c where c.job_id = j.id and c.key = t.key);

-- 3. Open visits whose units have no form yet get the full form
insert into checklist_lines (job_id, phase, key, label, value, section, standard)
select j.id, t.phase, t.key, t.label, null, t.section, t.standard
from service_jobs j
join service_visits v on v.id = j.visit_id
cross join airlogic_checklist_template() t
where v.state = 'draft' and coalesce(v.dispatch_status, '') in ('scheduled', 'in_progress')
  and not exists (select 1 from checklist_lines c where c.job_id = j.id);

-- 4. Every unit added to a visit from now on gets the full form
create or replace function airlogic_seed_checklist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from checklist_lines where job_id = new.id) then
    insert into checklist_lines (job_id, phase, key, label, value, section, standard)
    select new.id, t.phase, t.key, t.label, null, t.section, t.standard from airlogic_checklist_template() t;
  end if;
  return new;
end $$;

drop trigger if exists service_jobs_seed_checklist on service_jobs;
create trigger service_jobs_seed_checklist after insert on service_jobs
  for each row execute function airlogic_seed_checklist();

commit;

-- Check: units with a form, and how many now have the new rows
select count(distinct job_id) filter (where key = 'k01') as units_with_form,
       count(distinct job_id) filter (where key = 'k53') as units_with_new_rows
from checklist_lines;
