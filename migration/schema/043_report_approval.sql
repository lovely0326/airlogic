-- 043: Service report approval, separate from visit approval.
-- A visit approved in Visits creates its service report with status 'review'. The manager then approves or
-- rejects the report itself. Additive only: nothing is deleted or renamed. Safe to re-run.
do $$
begin
  if not exists (select 1 from information_schema.columns where table_name = 'service_visits' and column_name = 'report_status') then
    alter table service_visits add column report_status text not null default 'review' check (report_status in ('review', 'approved', 'rejected'));
    alter table service_visits add column report_approved_by uuid references profiles(id);
    alter table service_visits add column report_approved_at timestamptz;
    alter table service_visits add column report_rejected_by uuid references profiles(id);
    alter table service_visits add column report_rejected_at timestamptz;
    alter table service_visits add column report_reject_reason text;
    -- Reports that already exist keep working: they start as Approved (a one-time step, only when the column is first added).
    update service_visits set report_status = 'approved', report_approved_at = coalesce(reviewed_at, now()), report_approved_by = reviewed_by
      where state in ('approved', 'invoiced');
  end if;
end $$;

-- Who changed what on a report, newest last.
create table if not exists service_report_audit (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references service_visits(id) on delete cascade,
  action text not null,                       -- edited | approved | rejected | resubmitted
  detail jsonb not null default '{}'::jsonb,
  changed_by uuid default auth.uid() references profiles(id),
  changed_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists service_report_audit_visit_idx on service_report_audit(visit_id, created_at);
alter table service_report_audit enable row level security;
drop policy if exists "signed_in_all" on service_report_audit;
create policy "signed_in_all" on service_report_audit for all to authenticated using (true) with check (true);
grant select, insert on service_report_audit to authenticated;

notify pgrst, 'reload schema';
