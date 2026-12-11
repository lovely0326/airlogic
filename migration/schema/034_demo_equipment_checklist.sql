-- 034: fill the demo units' inspection checklist so the Equipment Data tab shows a full readings matrix.
-- Uses the same 52-row checklist as the Aircon Service mockup (see 016): Ph 1 Outdoor OFF checks, Ph 2 voltage and
-- amps, Ph 3 indoor unit, Ph 4 line set, then Fieldpiece air side, refrigerant side and manometer rows.
-- Applies to the demo units linked by 033 (jobs DSP-DEMO-nn-EQn). Values are demo values, mostly normal, with a
-- few dust, rust and low-reading cases. Run after 033. Safe to run again: it replaces its own checklist rows.
-- It also removes the 033 reading_lines on those jobs, so the matrix does not show voltage twice.

begin;

alter table checklist_lines add column if not exists section text;
alter table checklist_lines add column if not exists standard text;

delete from checklist_lines where job_id in (select id from service_jobs where reference like 'DSP-DEMO-%-EQ%');
delete from reading_lines   where job_id in (select id from service_jobs where reference like 'DSP-DEMO-%-EQ%');

insert into checklist_lines (job_id, phase, key, label, value, section, standard, note)
select j.id, c.phase, c.key, c.label,
  case
    when c.key = 'k09' then (225 + h.n % 9) || ' V'
    when c.key in ('k10','k11','k12') then to_char(3 + (abs(hashtext(j.id::text || c.key)) % 20) / 10.0, 'FM990.0') || ' A'
    when c.key = 'k13' then (380 + h.n % 60) || ' CFM'
    when c.key = 'k21' then 'Routine maintenance, no issues found.'
    when c.key in ('k22','k39') then (27 + h.n % 3) || ' °C'
    when c.key = 'k23' then (12 + h.n % 3) || ' °C'
    when c.key = 'k37' then (9 + h.n % 4) || ' °C'
    when c.key = 'k38' then 'R32'
    when c.key = 'k40' then (112 + h.n % 12) || ' psi'
    when c.key = 'k41' then (310 + h.n % 30) || ' psi'
    when c.key = 'k47' then to_char(6 + (h.n % 30) / 10.0, 'FM990.0') || ' K'
    when c.key = 'k49' then to_char(5 + (h.n % 25) / 10.0, 'FM990.0') || ' K'
    when c.key = 'k20' then 'No Leak'
    when c.alt is not null and h.n % 5 = 0 then c.alt
    else c.good
  end,
  c.section, c.standard, null
from service_jobs j
cross join (values
  (1, 'Ph 1 — Outdoor OFF', 'k01', 'Breaker Wires & Terminals', 'Normal', 'Normal', null),
  (1, 'Ph 1 — Outdoor OFF', 'k02', 'Compressor Body', 'Normal', 'Normal', 'Minor rust'),
  (1, 'Ph 1 — Outdoor OFF', 'k03', 'Coils & Fins', 'Normal', 'Clean', 'Light dust'),
  (1, 'Ph 1 — Outdoor OFF', 'k04', 'Motor & Fan', 'Normal', 'Normal', null),
  (1, 'Ph 1 — Outdoor OFF', 'k05', 'PCB', 'Normal', 'Normal', null),
  (1, 'Ph 1 — Outdoor OFF', 'k06', 'IPM', 'Normal', 'Normal', null),
  (1, 'Ph 1 — Outdoor OFF', 'k07', 'Wires & Terminals', 'Normal', 'Normal', null),
  (1, 'Ph 1 — Outdoor OFF', 'k08', 'Cable Ties/Paste/Grommets', 'Normal', 'Normal', null),
  (2, 'Ph 2 — Outdoor ON', 'k09', 'Line Voltage', '198–242 V', null, null),
  (2, 'Ph 2 — Outdoor ON', 'k10', 'Amp Draw L1', 'Nameplate ±10%', null, null),
  (2, 'Ph 2 — Outdoor ON', 'k11', 'Amp Draw L2', 'Nameplate ±10%', null, null),
  (2, 'Ph 2 — Outdoor ON', 'k12', 'Amp Draw L3', 'Nameplate ±10%', null, null),
  (3, 'Ph 3 — Indoor Unit', 'k13', 'Anemometer (CFM)', 'Per BTU rating', null, null),
  (3, 'Ph 3 — Indoor Unit', 'k14', 'Coil & Fins', 'Normal', 'Normal', 'Light dust'),
  (3, 'Ph 3 — Indoor Unit', 'k15', 'Drain Pan', 'Normal', 'Normal', 'Moderate dust'),
  (3, 'Ph 3 — Indoor Unit', 'k16', 'Wires (tactile)', 'Normal', 'Normal', null),
  (4, 'Ph 4 — Line Set', 'k17', 'Insulation Tape', 'Normal', 'Normal', null),
  (4, 'Ph 4 — Line Set', 'k18', 'Wire Condition', 'Normal', 'Normal', null),
  (4, 'Ph 4 — Line Set', 'k19', 'Condensation', 'Normal', 'Normal', null),
  (4, 'Ph 4 — Line Set', 'k20', 'Leak Check', 'No Leak', 'No Leak', null),
  (4, 'Ph 4 — Line Set', 'k21', 'Tech Notes', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k22', 'Return Air Dry Bulb', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k23', 'Supply Air Dry Bulb', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k24', 'Target Evaporator Exit', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k25', 'Return Air Wet Bulb', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k26', 'Supply Air Wet Bulb', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k27', 'Return RH%', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k28', 'Supply RH%', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k29', 'Return Dew Point', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k30', 'Supply Dew Point', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k31', 'Return Enthalpy', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k32', 'Supply Enthalpy', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k33', 'Cooling Airflow', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k34', 'Cooling System Capacity', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k35', 'Heating Airflow', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k36', 'Heating System Capacity', '—', null, null),
  (5, 'Fieldpiece — Air Side', 'k37', 'Delta T (T1-T2)', '≥ 8 °C', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k38', 'Refrigerant Type', '—', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k39', 'Outdoor Dry Bulb Temp', '—', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k40', 'Suction Line Pressure', '—', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k41', 'Liquid Line Pressure', '—', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k42', 'Vapor Saturation Temp', '—', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k43', 'Liquid Saturation Temp', '—', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k44', 'Suction Line Temperature', '—', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k45', 'Liquid Line Temperature', '—', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k46', 'Target Superheat', '—', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k47', 'Actual Superheat', '—', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k48', 'Target Subcooling', '—', null, null),
  (6, 'Fieldpiece — Refrigerant Side', 'k49', 'Actual Subcooling', '—', null, null),
  (7, 'Fieldpiece — Manometer Pressure', 'k50', 'Manometer P1', '—', null, null),
  (7, 'Fieldpiece — Manometer Pressure', 'k51', 'Manometer P2', '—', null, null),
  (7, 'Fieldpiece — Manometer Pressure', 'k52', 'P1 − P2', '—', null, null)
) as c(phase, section, key, label, standard, good, alt)
cross join lateral (select abs(hashtext(j.id::text || c.key)) as n) h
where j.reference like 'DSP-DEMO-%-EQ%';

-- Check: rows per demo unit (should be 52)
select count(*) as demo_units, min(n) as min_rows, max(n) as max_rows from (
  select j.id, count(c.id) n from service_jobs j left join checklist_lines c on c.job_id = j.id
  where j.reference like 'DSP-DEMO-%-EQ%' group by j.id) t;

commit;
