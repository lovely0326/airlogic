-- =============================================================================
-- Removes the 50 clients added by 017_generated_50_clients.sql.
-- The final SELECT returning 0 rows confirms the delete succeeded.
-- =============================================================================

delete from clients
where name like 'GEN50 Client %';

-- Confirm: should return 0 rows
select count(*) as remaining_gen50_clients
from clients
where name like 'GEN50 Client %';
