-- =============================================================================
-- 022_generated_50_test_clients.sql
-- Rebuilds the 50 GEN50 test clients (removed by 018) for load and filter
-- testing, each with 2 sublocations. Run after 001 and 017/018.
-- Name prefix "GEN50 Client NN", email "gen50-NN@example.test".
-- Remove with 018_remove_generated_50_clients.sql (sublocations cascade).
-- Safe to rerun: skips clients and sublocations that already exist.
-- Does not create equipment, visits or invoices.
-- =============================================================================

-- 1. Clients
insert into clients (name, address, email, phone)
select
  'GEN50 Client ' || lpad(n::text, 2, '0'),
  (100 + 7 * n)::text || ' GEN50 Street, Brgy. ' ||
    case (n - 1) % 8
      when 0 then 'Poblacion, Makati City'
      when 1 then 'San Isidro, Pasay City'
      when 2 then 'Ermita, Manila'
      when 3 then 'Diliman, Quezon City'
      when 4 then 'Fort Bonifacio, Taguig City'
      when 5 then 'Wack-Wack, Mandaluyong City'
      when 6 then 'Kapitolyo, Pasig City'
      else        'Alabang, Muntinlupa City'
    end,
  'gen50-' || lpad(n::text, 2, '0') || '@example.test',
  '0917-050-' || lpad(n::text, 4, '0')
from generate_series(1, 50) as n
where not exists (
  select 1 from clients c
  where c.name = 'GEN50 Client ' || lpad(n::text, 2, '0')
);

-- 2. Sublocations: 2 per GEN50 client
insert into sublocations (client_id, name)
select c.id, s.room
from clients c
cross join lateral (
  values
    ('Ground Floor - Reception'),
    ('Server Room - Level 2')
) as s(room)
where c.name like 'GEN50 Client %'
  and not exists (
    select 1 from sublocations x
    where x.client_id = c.id and x.name = s.room
  );
