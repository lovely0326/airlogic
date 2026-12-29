-- =============================================================================
-- 057_equipment_delete.sql
-- Delete equipment (website: Equipment registry > the three-dot menu > Delete equipment).
-- For a unit that was added twice or to the wrong client by mistake. Only a manager or admin may
-- delete, and a unit that has any history is refused, on the server:
--   * any service job (so any reading or report) that used the unit
--   * any visit, invoice line or part request that points at it
-- Such a unit should be decommissioned instead. A unit with no history is removed together with its
-- contract link and decommission requests. Safe to run again.
-- =============================================================================
create or replace function delete_equipment(p_equipment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r text;
begin
  select role::text into r from profiles where id = auth.uid();
  if r is null or r <> 'manager' then
    raise exception 'NOT_ALLOWED: Only a manager or admin can delete equipment.' using errcode = '42501';
  end if;
  if not exists (select 1 from equipment where id = p_equipment) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if exists (select 1 from service_jobs where equipment_id = p_equipment)
     or exists (select 1 from service_visits where equipment_id = p_equipment) then
    raise exception 'PROTECTED: This unit already has service jobs. Request a decommission instead of deleting it.' using errcode = 'P0001';
  end if;
  if exists (select 1 from invoice_lines where equipment_id = p_equipment)
     or exists (select 1 from part_requests where equipment_id = p_equipment) then
    raise exception 'PROTECTED: This unit is on an invoice or a part request. Request a decommission instead.' using errcode = 'P0001';
  end if;
  delete from equipment where id = p_equipment;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function delete_equipment(uuid) to authenticated;
notify pgrst, 'reload schema';
