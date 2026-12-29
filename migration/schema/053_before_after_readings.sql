-- =============================================================================
-- 053_before_after_readings.sql
-- Before Service / After Service readings. Every inspection line now exists twice per unit
-- (same job, same visit): one row with stage = 'before' and one with stage = 'after'.
--   * Readings recorded before this migration are kept and treated as BEFORE (your decision).
--   * AFTER rows start empty. Nothing is ever copied from Before into After.
--   * An empty reading stays empty (NULL). It is never stored as zero.
--   * Units, jobs and visits are not duplicated and not changed.
--   * recorded_at keeps a timestamp for the last time each reading was saved, per stage.
--   * Units added from now on get both sets at once. The phone's Sync fills in a unit that has none.
-- Run after 044 and 051. Safe to run again: rows are only added where they are missing.
-- =============================================================================
begin;

alter table checklist_lines add column if not exists stage text;
alter table checklist_lines add column if not exists recorded_at timestamptz;

-- Old readings count as Before.
update checklist_lines set stage = 'before' where stage is null;
alter table checklist_lines alter column stage set default 'before';
alter table checklist_lines alter column stage set not null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'checklist_lines_stage_check') then
    alter table checklist_lines add constraint checklist_lines_stage_check check (stage in ('before', 'after'));
  end if;
end $$;

-- One row per item per stage on a unit (skipped, with a notice, if old duplicates exist).
do $$ begin
  if exists (select 1 from checklist_lines group by job_id, key, stage having count(*) > 1) then
    raise notice 'Duplicate inspection lines exist on some units, so the unique index was not created.';
  else
    create unique index if not exists checklist_lines_job_key_stage on checklist_lines (job_id, key, stage);
  end if;
end $$;

-- Time of the last save of each reading
create or replace function checklist_stamp_recorded() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.value is not null then new.recorded_at := coalesce(new.recorded_at, now()); end if;
  elsif new.value is distinct from old.value then
    new.recorded_at := case when new.value is null then null else now() end;
  end if;
  return new;
end $$;
drop trigger if exists checklist_lines_stamp on checklist_lines;
create trigger checklist_lines_stamp before insert or update on checklist_lines
  for each row execute function checklist_stamp_recorded();

-- New units get both sets
create or replace function airlogic_seed_checklist() returns trigger
language plpgsql security definer set search_path = public as $$
declare s text;
begin
  foreach s in array array['before', 'after'] loop
    if not exists (select 1 from checklist_lines where job_id = new.id and stage = s) then
      insert into checklist_lines (job_id, phase, key, label, value, section, standard, stage)
      select new.id, t.phase, t.key, t.label, null, t.section, t.standard, s from airlogic_checklist_template() t;
    end if;
  end loop;
  return new;
end $$;

-- The phone calls this on Sync for a unit that still lacks a set
create or replace function ensure_job_checklist(p_job uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s text;
begin
  foreach s in array array['before', 'after'] loop
    if not exists (select 1 from checklist_lines where job_id = p_job and stage = s) then
      insert into checklist_lines (job_id, phase, key, label, value, section, standard, stage)
      select p_job, t.phase, t.key, t.label, null, t.section, t.standard, s from airlogic_checklist_template() t;
    end if;
  end loop;
end $$;
grant execute on function ensure_job_checklist(uuid) to authenticated;

-- One-time: every existing unit gets an empty After set (rows that have a Before set but no After set)
insert into checklist_lines (job_id, phase, key, label, value, section, standard, stage)
select c.job_id, c.phase, c.key, c.label, null, c.section, c.standard, 'after'
from checklist_lines c
where c.stage = 'before'
  and not exists (select 1 from checklist_lines a where a.job_id = c.job_id and a.stage = 'after');

-- A second PDF per unit: the After Service measurement report (Before keeps fieldpiece_pdf_path)
alter table service_jobs add column if not exists fieldpiece_pdf_path_after text;

commit;

-- Check: units with both sets, units missing the After set (should be 0), and untouched Before values
select count(*) filter (where b > 0 and a > 0) as units_with_both_sets,
       count(*) filter (where b > 0 and a = 0) as units_missing_after
from (select j.id, count(*) filter (where c.stage = 'before') b, count(*) filter (where c.stage = 'after') a
      from service_jobs j left join checklist_lines c on c.job_id = j.id group by j.id) q;
