-- 030: "work done" text on a job, shown in the Job Summary client history.
-- Additive and safe to re-run. The page still works before this runs (it falls back to the technicians' job notes).
alter table service_visits add column if not exists work_done text;

-- Fill in the demo jobs that are already completed, based on their concern.
update service_visits set work_done = case
  when service_details ilike '%cool%'    then 'Cleaned the coils and filters, recharged refrigerant and confirmed the unit cools to spec.'
  when service_details ilike '%leak%'    then 'Cleared the clogged condensate drain, resealed the connection and confirmed no further leaks.'
  when service_details ilike '%routine%' then 'Cleaned filters and coils, checked refrigerant pressure and electrical connections.'
  when service_details ilike '%initial%' then 'Inspected the units, recorded their condition and listed the equipment for the client file.'
  when service_details ilike '%follow%'  then 'Re-checked the earlier repair. Unit running normally, no further action needed.'
  when service_details ilike '%gas%'     then 'Chemical-cleaned the indoor and outdoor units and topped up refrigerant gas to the correct level.'
  when service_details ilike '%electric%' then 'Tightened loose terminals and replaced the faulty capacitor. Unit now starts normally.'
  else 'Work completed as requested.' end
where is_demo = true and work_done is null
  and (dispatch_status = 'completed' or state in ('approved','invoiced'));
