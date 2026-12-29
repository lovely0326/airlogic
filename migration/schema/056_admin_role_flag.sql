-- =============================================================================
-- 056_admin_role_flag.sql
-- "Admin" in User & Access. An Admin has exactly the same powers as a Manager: the person keeps role = 'manager'
-- and gets is_admin = true, so no permission, policy or function anywhere changes. The flag only changes the name shown.
-- Safe to run again.
-- =============================================================================
alter table profiles add column if not exists is_admin boolean not null default false;
notify pgrst, 'reload schema';
-- Then, on the website: Settings > User & Access > Edit (your account) > Role: Admin > Save changes.
