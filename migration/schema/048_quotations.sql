-- =============================================================================
-- 048: Quotations (phone Quotation page, website review, invoice basis)
-- =============================================================================
-- ADDITIVE ONLY. Nothing existing is changed, renamed or deleted. Safe to re-run.
-- Adds 4 new tables:
--   quotation_prices   price list (Retainer unit types + One-time services), managed in
--                      Website > Settings > Configuration. Only managers can change it.
--   quotation_config   discount bands, site minimum, prepay discount, rounding step.
--   quotations         ONE quotation per visit (unique visit_id, so no duplicates).
--   quotation_lines    the items of a quotation (price kept as it was when saved).
-- The existing visit status is never touched by saving a quotation.
-- Prices shown below the seed come from the "ALAS quotation prices" sheet (Retainer).
-- One-time services start at 0 - enter your real prices in Settings > Configuration.
-- =============================================================================

-- Who is a manager (works whether profiles.role is an enum or text).
create or replace function quotation_is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles p where p.id = auth.uid() and p.role::text = 'manager');
$$;
grant execute on function quotation_is_manager() to authenticated;

-- ---------- price list -----------------------------------------------------
create table if not exists quotation_prices (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('one_time', 'retainer')),
  name text not null,
  price numeric(12,2) not null default 0 check (price >= 0),
  note text,
  sort_order integer not null default 100,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, name)
);

create table if not exists quotation_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- ---------- quotations -----------------------------------------------------
create table if not exists quotations (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null unique references service_visits(id) on delete cascade,   -- one per visit
  client_id uuid references clients(id),
  quote_type text not null default 'one_time' check (quote_type in ('one_time', 'retainer')),
  prepay boolean not null default false,               -- Retainer: client prepays the quarter
  status text not null default 'saved' check (status in ('saved', 'submitted', 'approved', 'returned')),
  subtotal numeric(12,2) not null default 0,
  discount_pct numeric(6,2) not null default 0,
  discount_amount numeric(12,2) not null default 0,
  minimum_adjust numeric(12,2) not null default 0,     -- added when the site minimum applies
  total numeric(12,2) not null default 0,
  remarks text,
  review_notes text,                                    -- manager note when returned
  created_by uuid default auth.uid(),
  updated_by uuid default auth.uid(),
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists quotations_client_idx on quotations(client_id);

create table if not exists quotation_lines (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references quotations(id) on delete cascade,
  item_id uuid references quotation_prices(id) on delete set null,
  name text not null,
  qty integer not null default 1 check (qty >= 1),
  unit_price numeric(12,2) not null default 0,
  amount numeric(12,2) not null default 0,
  sort_order integer not null default 0
);
create index if not exists quotation_lines_q_idx on quotation_lines(quotation_id, sort_order);

-- ---------- keep updated_at fresh ---------------------------------------------
do $$ begin
  if exists (select 1 from pg_proc where proname = 'set_updated_at') then
    drop trigger if exists trg_quotations_updated on quotations;
    create trigger trg_quotations_updated before update on quotations for each row execute function set_updated_at();
    drop trigger if exists trg_quotation_prices_updated on quotation_prices;
    create trigger trg_quotation_prices_updated before update on quotation_prices for each row execute function set_updated_at();
  end if;
end $$;

-- ---------- technicians cannot change a configured price ---------------------
-- A line that points at a price-list item always takes that item's CURRENT price unless the user is a manager.
create or replace function quotation_line_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare cur numeric(12,2);
begin
  if new.item_id is not null and not quotation_is_manager() then
    select price into cur from quotation_prices where id = new.item_id;
    if cur is not null then new.unit_price := cur; end if;
  end if;
  new.amount := round(new.qty * new.unit_price, 2);
  return new;
end $$;
drop trigger if exists trg_quotation_line_guard on quotation_lines;
create trigger trg_quotation_line_guard before insert or update on quotation_lines
  for each row execute function quotation_line_guard();

-- Only a manager may approve or return a quotation (the phone can only save / submit).
create or replace function quotation_status_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.status in ('approved', 'returned') and new.status is distinct from old.status and not quotation_is_manager() then
    raise exception 'Only a manager can approve or return a quotation.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists trg_quotation_status_guard on quotations;
create trigger trg_quotation_status_guard before update on quotations
  for each row execute function quotation_status_guard();

-- ---------- access ------------------------------------------------------------
alter table quotation_prices enable row level security;
alter table quotation_config enable row level security;
alter table quotations enable row level security;
alter table quotation_lines enable row level security;

drop policy if exists "prices_read" on quotation_prices;
create policy "prices_read" on quotation_prices for select to authenticated using (true);
drop policy if exists "prices_manager_write" on quotation_prices;
create policy "prices_manager_write" on quotation_prices for all to authenticated using (quotation_is_manager()) with check (quotation_is_manager());

drop policy if exists "config_read" on quotation_config;
create policy "config_read" on quotation_config for select to authenticated using (true);
drop policy if exists "config_manager_write" on quotation_config;
create policy "config_manager_write" on quotation_config for all to authenticated using (quotation_is_manager()) with check (quotation_is_manager());

drop policy if exists "signed_in_all" on quotations;
create policy "signed_in_all" on quotations for all to authenticated using (true) with check (true);
drop policy if exists "signed_in_all" on quotation_lines;
create policy "signed_in_all" on quotation_lines for all to authenticated using (true) with check (true);

grant select on quotation_prices, quotation_config to authenticated;
grant insert, update, delete on quotation_prices, quotation_config to authenticated;   -- limited to managers by the policies above
grant select, insert, update, delete on quotations, quotation_lines to authenticated;

-- ---------- starting price list (from the ALAS quotation prices sheet) ---------
insert into quotation_prices (kind, name, price, note, sort_order) values
  ('retainer', 'Window ≤1.0 HP',      300,  'Per unit per month. Includes quarterly PM cleaning + 24h SLA; parts billed separately at cost', 10),
  ('retainer', 'Window 1.5–2 HP',     350,  'Per unit per month', 20),
  ('retainer', 'Wall split ≤1.5 HP',  550,  'Per unit per month', 30),
  ('retainer', 'Wall split 2–2.5 HP', 700,  'Per unit per month', 40),
  ('retainer', 'Ceiling 2–3 HP',      1100, 'Per unit per month', 50),
  ('retainer', 'Ceiling 4–5 HP',      1200, 'Per unit per month', 60),
  ('one_time', 'AC Cleaning',         0,    'Set your price in Settings > Configuration', 10),
  ('one_time', 'Freon Refill',        0,    'Set your price in Settings > Configuration', 20),
  ('one_time', 'Other Service',       0,    'Set your price in Settings > Configuration', 30)
on conflict (kind, name) do nothing;

insert into quotation_config (key, value) values
  ('retainer_bands', '[{"min_units":1,"discount_pct":0},{"min_units":6,"discount_pct":5},{"min_units":11,"discount_pct":10},{"min_units":21,"discount_pct":15}]'),
  ('retainer_terms', '{"site_minimum":3000,"prepay_discount_pct":3,"rounding_step":10,"pm_visits_per_year":4}'),
  ('one_time_terms', '{"discount_pct":0,"minimum_charge":0,"rounding_step":1}')
on conflict (key) do nothing;

notify pgrst, 'reload schema';
