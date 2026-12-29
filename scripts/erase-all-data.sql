-- ERASE ALL BUSINESS DATA (irreversible, no backup). Keeps: user accounts (profiles / auth),
-- roles, and configuration lists (brands, categories, HP, report options, measurement fields,
-- quotation config and prices, zones, history tags).
-- Run in the Supabase SQL Editor. Nothing is deleted until you run it.
do $$
declare t text;
begin
  foreach t in array array[
    'notifications','service_report_audit','service_report_photos','job_revisions',
    'job_history_tags','reading_lines','checklist_lines','visit_jobs','invoice_lines','invoices',
    'quotation_lines','quotations','consumable_requests','part_requests','dispatch_requests',
    'service_jobs','service_visits','equipment_decommission_history','contract_equipment',
    'service_contracts','equipment','sublocations','clients','files'
  ] loop
    if to_regclass('public.'||t) is not null then
      execute format('truncate table public.%I restart identity cascade', t);
      raise notice 'emptied %', t;
    end if;
  end loop;
end $$;
