-- 051: Real-time notifications for the phone app (and the website bell).
-- Run once in the Supabase SQL Editor. Safe to run again. Nothing is deleted or renamed.
--
-- What it adds
--   * notifications.visit_id / quotation_id so tapping a notification opens the exact job or quotation.
--   * Triggers that create a notification from REAL changes in the data (nobody types them in):
--       job_assigned     a technician (field or senior) is given a job
--       job_updated      schedule, end time, request or service details of a job the technician already has changed
--       job_reassigned   the job was moved to someone else (the person it was taken from is told)
--       job_cancelled    the job was cancelled
--       job_approved     the manager approved the submitted job
--       job_revision     the manager sent the submitted job back for corrections (with the manager's note)
--       quote_approved   the manager approved the quotation
--       quote_rejected   the manager returned the quotation (with the manager's note)
--       mention          someone wrote @Name in Technician Notes
--   * Realtime: the notifications table is published, so the phone gets each new row instantly.
-- A person never gets a notification for something they did themselves.
-- Every trigger is wrapped so a notification problem can never block a save.

-- 1) Columns and index ---------------------------------------------------------
alter table service_visits add column if not exists review_notes text;   -- manager's note when a job is sent back (no-op if it already exists)
alter table notifications add column if not exists visit_id uuid references service_visits(id) on delete cascade;
alter table notifications add column if not exists quotation_id uuid references quotations(id) on delete cascade;
create index if not exists notifications_recipient_unread_idx on notifications (recipient_id, read_at, created_at desc);

-- Each person may read, mark as read and clear only their own notifications (selects/updates already exist from 020).
grant select, update on notifications to authenticated;

-- 2) Small helper: write one notification, skipping the person who caused it ------
create or replace function al_notify(p_to uuid, p_kind text, p_title text, p_body text, p_visit uuid default null, p_quote uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_to is null or p_to is not distinct from auth.uid() then return; end if;
  insert into notifications (recipient_id, kind, title, body, visit_id, quotation_id)
  values (p_to, p_kind, p_title, p_body, p_visit, p_quote);
exception when others then
  raise warning 'al_notify failed: %', sqlerrm;
end $$;

-- 3) Jobs: assigned / updated / reassigned / cancelled / approved / revision ---------
create or replace function notify_job_assigned() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ref text := coalesce(new.reference, 'job');
  when_text text := coalesce(to_char(new.scheduled_at at time zone 'Asia/Manila', 'Mon DD, HH24:MI'), 'Time to be confirmed');
  who uuid;
  was_assigned boolean;
  changed text[] := '{}';
begin
  -- the two people on the job now (field technician, senior technician)
  if tg_op = 'INSERT' then
    for who in select distinct x from (values (new.technician_id), (new.senior_technician_id)) v(x) where x is not null loop
      perform al_notify(who, 'job_assigned', 'New job assigned: ' || ref, when_text, new.id);
    end loop;
    return new;
  end if;

  -- cancelled
  if (new.dispatch_status = 'cancelled' and old.dispatch_status is distinct from 'cancelled')
     or (new.state = 'cancelled' and old.state is distinct from 'cancelled') then
    for who in select distinct x from (values (new.technician_id), (new.senior_technician_id), (old.technician_id), (old.senior_technician_id)) v(x) where x is not null loop
      perform al_notify(who, 'job_cancelled', 'Job cancelled: ' || ref, 'This job was cancelled.', new.id);
    end loop;
    return new;
  end if;

  -- newly assigned / taken away
  for who in select distinct x from (values (new.technician_id), (new.senior_technician_id)) v(x) where x is not null loop
    was_assigned := who is not distinct from old.technician_id or who is not distinct from old.senior_technician_id;
    if not was_assigned then
      perform al_notify(who, 'job_assigned', 'New job assigned: ' || ref, when_text, new.id);
    end if;
  end loop;
  for who in select distinct x from (values (old.technician_id), (old.senior_technician_id)) v(x) where x is not null loop
    if who is distinct from new.technician_id and who is distinct from new.senior_technician_id then
      perform al_notify(who, 'job_reassigned', 'Job reassigned: ' || ref, 'This job was moved to another technician.', new.id);
    end if;
  end loop;

  -- details changed for people who already had the job
  if new.scheduled_at is distinct from old.scheduled_at then changed := array_append(changed, 'schedule'); end if;
  if new.scheduled_end_at is distinct from old.scheduled_end_at then changed := array_append(changed, 'end time'); end if;
  if new.service_details is distinct from old.service_details then changed := array_append(changed, 'service details'); end if;
  if new.request_details is distinct from old.request_details then changed := array_append(changed, 'request details'); end if;
  if new.sublocation_id is distinct from old.sublocation_id or new.sublocation is distinct from old.sublocation
     or new.client_id is distinct from old.client_id then changed := array_append(changed, 'location'); end if;
  if array_length(changed, 1) > 0 then
    for who in select distinct x from (values (new.technician_id), (new.senior_technician_id)) v(x) where x is not null loop
      if who is not distinct from old.technician_id or who is not distinct from old.senior_technician_id then
        perform al_notify(who, 'job_updated', 'Job updated: ' || ref, 'Changed: ' || array_to_string(changed, ', ') || '. ' || when_text, new.id);
      end if;
    end loop;
  end if;

  -- manager decisions on the submitted job
  if new.state = 'approved' and old.state is distinct from 'approved' then
    for who in select distinct x from (values (new.technician_id), (new.senior_technician_id)) v(x) where x is not null loop
      perform al_notify(who, 'job_approved', 'Job approved: ' || ref, 'The manager approved your submitted job.', new.id);
    end loop;
  elsif new.state = 'rejected' and old.state is distinct from 'rejected' then
    for who in select distinct x from (values (new.technician_id), (new.senior_technician_id)) v(x) where x is not null loop
      perform al_notify(who, 'job_revision', 'Revision required: ' || ref, coalesce(nullif(new.review_notes, ''), 'The manager sent this job back for corrections.'), new.id);
    end loop;
  end if;
  return new;
exception when others then
  raise warning 'notify_job_assigned failed: %', sqlerrm;
  return new;
end $$;

drop trigger if exists service_visits_notify_assigned on service_visits;
create trigger service_visits_notify_assigned
  after insert or update on service_visits
  for each row execute function notify_job_assigned();

-- 4) Quotations: approved / returned (rejected) -----------------------------------
create or replace function notify_quotation_review() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ref text; who uuid; vtech uuid;
begin
  if new.status is not distinct from old.status then return new; end if;
  if new.status not in ('approved', 'returned') then return new; end if;
  select reference, technician_id into ref, vtech from service_visits where id = new.visit_id;
  for who in
    select distinct x from (values (new.created_by), (new.updated_by), (vtech)) v(x) where x is not null
  loop
    if new.status = 'approved' then
      perform al_notify(who, 'quote_approved', 'Quotation approved: ' || coalesce(ref, ''), 'The manager approved your quotation.', new.visit_id, new.id);
    else
      perform al_notify(who, 'quote_rejected', 'Quotation returned: ' || coalesce(ref, ''), coalesce(nullif(new.review_notes, ''), 'The manager returned your quotation for changes.'), new.visit_id, new.id);
    end if;
  end loop;
  return new;
exception when others then
  raise warning 'notify_quotation_review failed: %', sqlerrm;
  return new;
end $$;

drop trigger if exists quotations_notify_review on quotations;
create trigger quotations_notify_review
  after update on quotations
  for each row execute function notify_quotation_review();

-- 5) Mentions: someone writes @Name (full name, or a first name nobody else shares) in Technician Notes ---
create or replace function notify_note_mention() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v uuid; ref text; p record; txt text; oldtxt text;
begin
  if new.value is null or new.value !~ '@' then return new; end if;
  if not (new.key = 'k21' or lower(coalesce(new.label, '')) like '%technician notes%') then return new; end if;
  txt := lower(new.value);
  oldtxt := case when tg_op = 'UPDATE' then lower(coalesce(old.value, '')) else '' end;
  select s.visit_id into v from service_jobs s where s.id = new.job_id;
  if v is null then return new; end if;
  select reference into ref from service_visits where id = v;
  for p in select id, full_name from profiles where full_name is not null and trim(full_name) <> '' loop
    if (txt ~ ('@' || lower(regexp_replace(trim(p.full_name), '\s+', '\\s+', 'g')) || '\M')
        or (txt ~ ('@' || lower(split_part(trim(p.full_name), ' ', 1)) || '\M')
            and (select count(*) from profiles q where lower(split_part(trim(q.full_name), ' ', 1)) = lower(split_part(trim(p.full_name), ' ', 1))) = 1))
       and not (oldtxt ~ ('@' || lower(split_part(trim(p.full_name), ' ', 1)) || '\M')) then
      perform al_notify(p.id, 'mention', 'You were mentioned: ' || coalesce(ref, 'a job'), left(new.value, 140), v);
    end if;
  end loop;
  return new;
exception when others then
  raise warning 'notify_note_mention failed: %', sqlerrm;
  return new;
end $$;

drop trigger if exists checklist_lines_notify_mention on checklist_lines;
create trigger checklist_lines_notify_mention
  after insert or update of value on checklist_lines
  for each row execute function notify_note_mention();

-- 6) Realtime: publish the table so the phone receives each new row instantly ---------
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table notifications;
  end if;
end $$;
alter table notifications replica identity full;   -- lets the phone see "marked as read" on its other devices

notify pgrst, 'reload schema';
