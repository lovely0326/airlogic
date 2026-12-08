-- =============================================================================
-- GEN50: 50 generated test clients for load/filter testing.
-- Name prefix "GEN50 Client NN", email "gen50-NN@example.test".
-- Cities cycle through 8 Metro Manila cities.
-- Remove with 018_remove_generated_50_clients.sql.
-- Safe to rerun: skips rows that already exist.
-- =============================================================================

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
