-- 031: link a customer concern (service_visits row) to the AC unit it is about.
-- Additive and safe to re-run. sublocation_id already exists from migration 024.
-- The Dispatch page still saves concerns before this runs; the unit is then written into the request details instead.
alter table service_visits add column if not exists equipment_id uuid references equipment(id) on delete set null;
alter table service_visits add column if not exists sublocation_id uuid references sublocations(id) on delete set null;
create index if not exists service_visits_equipment_idx on service_visits(equipment_id);
