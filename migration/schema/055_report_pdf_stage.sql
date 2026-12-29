-- =============================================================================
-- 055_report_pdf_stage.sql
-- Separate PDF attachments for Before Service and After Service on the same unit.
-- Every existing attachment stays and counts as Before. An After PDF never replaces a Before PDF.
-- Run after 053. Safe to run again.
-- =============================================================================
alter table service_report_photos add column if not exists stage text not null default 'before';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'service_report_photos_stage_check') then
    alter table service_report_photos add constraint service_report_photos_stage_check check (stage in ('before', 'after'));
  end if;
end $$;
notify pgrst, 'reload schema';
