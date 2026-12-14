-- 041: client status for the admin Masterlist.
-- A client that is no longer served is marked inactive instead of deleted, so every visit, report,
-- equipment record and invoice that points at the client keeps working. Inactive clients are hidden
-- from the pickers for new work (new concerns, new equipment) but stay in history.
alter table clients add column if not exists active boolean not null default true;
create index if not exists clients_active_idx on clients (active);
