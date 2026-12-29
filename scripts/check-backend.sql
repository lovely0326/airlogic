-- Read-only check of what the phone app and the website need from the database.
-- Paste into Supabase > SQL Editor > Run. It changes nothing. Every row says OK or MISSING.
select what, case when ok then 'OK' else 'MISSING' end as status, fix from (values
  ('Before/After readings (checklist_lines.stage)', exists (select 1 from information_schema.columns where table_name='checklist_lines' and column_name='stage'), 'run 053'),
  ('Delete Job function (delete_job)', exists (select 1 from pg_proc where proname='delete_job'), 'run 054'),
  ('Before/After PDF (service_report_photos.stage)', exists (select 1 from information_schema.columns where table_name='service_report_photos' and column_name='stage'), 'run 055'),
  ('Admin role flag (profiles.is_admin)', exists (select 1 from information_schema.columns where table_name='profiles' and column_name='is_admin'), 'run 056'),
  ('Delete Equipment function (delete_equipment)', exists (select 1 from pg_proc where proname='delete_equipment'), 'run 057'),
  ('Notifications table', exists (select 1 from information_schema.tables where table_name='notifications'), 'run 051'),
  ('Report status columns (service_visits.report_status)', exists (select 1 from information_schema.columns where table_name='service_visits' and column_name='report_status'), 'earlier migration 03x'),
  ('Profiles has email column', exists (select 1 from information_schema.columns where table_name='profiles' and column_name='email'), 'earlier migration')
) t(what, ok, fix) order by ok, what;

-- Users whose email is not confirmed (they cannot sign in)
select email, created_at, 'email not confirmed' as problem from auth.users where email_confirmed_at is null order by created_at desc;

-- Row counts
select (select count(*) from clients) as clients, (select count(*) from equipment) as equipment, (select count(*) from service_visits) as visits,
       (select count(*) from invoices) as invoices, (select count(*) from profiles) as users;
