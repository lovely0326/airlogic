-- 026: end time for a dispatch job, so the Job Summary can show "9:00 AM - 11:00 AM".
-- Run after 025. Adds one nullable column. Safe to run more than once. Nothing is deleted.
-- The admin app works without it (it then shows the start time only).

alter table service_visits add column if not exists scheduled_end_at timestamptz;
