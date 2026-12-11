-- 032: editable Service Reports. One report = one service_visits row, so the report text lives on the visit.
-- Additive and safe to re-run. work_done / equipment_id / sublocation_id are also added by 030 / 031 and are repeated here so this file works alone.
alter table service_visits add column if not exists customer_concern text;
alter table service_visits add column if not exists diagnosis text;
alter table service_visits add column if not exists work_performed jsonb not null default '[]'::jsonb;   -- list of text items
alter table service_visits add column if not exists recommendations jsonb not null default '[]'::jsonb; -- list of text items
alter table service_visits add column if not exists report_equipment jsonb;                              -- {type, brand, model, location, serial}
alter table service_visits add column if not exists work_done text;
alter table service_visits add column if not exists equipment_id uuid references equipment(id) on delete set null;
alter table service_visits add column if not exists sublocation_id uuid references sublocations(id) on delete set null;

-- Visit photos. Images are shrunk in the browser (about 1280 px, JPEG) and stored here as data URLs.
create table if not exists service_report_photos (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references service_visits(id) on delete cascade,
  image text not null,
  created_by uuid default auth.uid() references profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists service_report_photos_visit_idx on service_report_photos(visit_id);
alter table service_report_photos enable row level security;
drop policy if exists "signed_in_all" on service_report_photos;
create policy "signed_in_all" on service_report_photos for all to authenticated using (true) with check (true);

notify pgrst, 'reload schema';
