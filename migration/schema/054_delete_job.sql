-- =============================================================================
-- 054_delete_job.sql
-- Delete Job (phone: Job Details > three-dot menu). Only a manager or senior technician may delete,
-- and a job that already has real work on it is refused, on the server, so nothing can get around it:
--   * any reading typed in on any of its units (either stage)
--   * a service report that was submitted, approved or returned
--   * any invoice linked to the job
-- A job that is protected is left exactly as it was. Safe to run again.
-- =============================================================================
create or replace function delete_job(p_visit uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v service_visits%rowtype; r text;
begin
  select role::text into r from profiles where id = auth.uid();
  if r is null or r not in ('manager', 'senior_tech') then
    raise exception 'NOT_ALLOWED: Only a manager or senior technician can delete a job.' using errcode = '42501';
  end if;
  select * into v from service_visits where id = p_visit;
  if not found then return jsonb_build_object('ok', true, 'already', true); end if;

  if v.state is not null and v.state::text not in ('draft') then
    raise exception 'PROTECTED: This job has a service report (%). It cannot be deleted.', v.state using errcode = 'P0001';
  end if;
  if exists (select 1 from invoices where visit_id = p_visit) or exists (select 1 from invoice_lines where visit_id = p_visit) then
    raise exception 'PROTECTED: This job has an invoice. It cannot be deleted.' using errcode = 'P0001';
  end if;
  if exists (select 1 from service_report_audit where visit_id = p_visit) then
    raise exception 'PROTECTED: This job has a service report history. It cannot be deleted.' using errcode = 'P0001';
  end if;
  if exists (select 1 from checklist_lines c join service_jobs j on j.id = c.job_id
             where j.visit_id = p_visit and c.value is not null and btrim(c.value) <> '') then
    raise exception 'PROTECTED: This job already has readings. It cannot be deleted.' using errcode = 'P0001';
  end if;
  if exists (select 1 from reading_lines rl join service_jobs j on j.id = rl.job_id
             where j.visit_id = p_visit and rl.value is not null) then
    raise exception 'PROTECTED: This job already has readings. It cannot be deleted.' using errcode = 'P0001';
  end if;

  delete from service_visits where id = p_visit;   -- units, empty forms, notes, photos and quotation go with it
  return jsonb_build_object('ok', true);
end $$;
revoke all on function delete_job(uuid) from public;
grant execute on function delete_job(uuid) to authenticated;
notify pgrst, 'reload schema';
