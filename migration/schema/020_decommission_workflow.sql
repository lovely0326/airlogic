-- =============================================================================
-- 020_decommission_workflow.sql
-- Decommission workflow with Senior Technician approval.
--   * A Regular Technician requests decommission and picks ONE Senior Technician.
--   * The unit shows as "pending_decommission" (Waiting for Approval).
--   * Only that Senior Technician gets a bell notification and can approve/reject.
--   * The requesting technician gets a bell notification with the result.
--   * Every step is written to equipment_decommission_history.
--   * The rules are enforced by a trigger, so they hold even if the app is bypassed.
--
-- Roles: uses the live profiles.role values 'tech', 'senior_tech', 'manager'
-- (reference/setup-roles.sql). An earlier draft (019_decommission_workflow on
-- the claude/generated-50-clients branch) used 'senior_technician', which does
-- not match the live data. Run this file instead of that draft.
--
-- Run in the Supabase SQL Editor after 001. Safe to run more than once.
-- =============================================================================

-- 1) Request fields on equipment ----------------------------------------------
alter table equipment add column if not exists decommission_reason text;
alter table equipment add column if not exists decommission_requested_by uuid references profiles(id);
alter table equipment add column if not exists decommission_requested_at timestamptz;
alter table equipment add column if not exists decommission_reviewer_id uuid references profiles(id);
alter table equipment add column if not exists decommission_decided_by uuid references profiles(id);
alter table equipment add column if not exists decommission_decided_at timestamptz;
create index if not exists equipment_decom_reviewer_idx on equipment (decommission_reviewer_id);

-- 2) Signed-in staff can see each other's name and role -----------------------
-- Needed so a technician can pick a Senior Technician, and so the apps can show
-- "Waiting for <name>" / "Approved by <name>". profiles holds only id, name, role.
drop policy if exists "profiles: signed-in read" on profiles;
create policy "profiles: signed-in read" on profiles
  for select to authenticated using (true);

-- 3) Approval history -----------------------------------------------------------
create table if not exists equipment_decommission_history (
  id uuid primary key default gen_random_uuid(),
  equipment_id uuid not null references equipment(id) on delete cascade,
  action text not null check (action in ('requested', 'approved', 'rejected')),
  actor_id uuid references profiles(id),      -- who did this step
  reviewer_id uuid references profiles(id),   -- the Senior Technician assigned
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists decom_history_equipment_idx on equipment_decommission_history (equipment_id, created_at desc);
alter table equipment_decommission_history enable row level security;
drop policy if exists "signed_in_read" on equipment_decommission_history;
create policy "signed_in_read" on equipment_decommission_history
  for select to authenticated using (true);
-- No insert/update policy: rows are written only by the trigger below.

-- 4) Bell notifications, one row per recipient ---------------------------------
create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references profiles(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  equipment_id uuid references equipment(id) on delete cascade,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_recipient_idx on notifications (recipient_id, created_at desc);
alter table notifications enable row level security;
drop policy if exists "own_notifications_read" on notifications;
create policy "own_notifications_read" on notifications
  for select to authenticated using (recipient_id = auth.uid());
drop policy if exists "own_notifications_mark_read" on notifications;
create policy "own_notifications_mark_read" on notifications
  for update to authenticated using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());
-- No insert policy: notifications are created only by the trigger below.

-- 5) The workflow trigger ----------------------------------------------------------
create or replace function airlogic_decommission_workflow()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := auth.uid();
  actor_role text;
  reviewer_role text;
  unit_label text;
begin
  unit_label := coalesce(new.name, 'Unit') || ' (S/N ···' || right(coalesce(new.serial_number, ''), 4) || ')';

  -- A) New request: -> pending_decommission
  if old.status is distinct from 'pending_decommission' and new.status = 'pending_decommission' then
    if actor is null then
      raise exception 'You must be signed in to request decommission.';
    end if;
    select role::text into actor_role from profiles where id = actor;
    if actor_role is null or actor_role = 'senior_tech' then
      raise exception 'Senior Technicians review decommission requests; they cannot request one.';
    end if;
    if new.decommission_reviewer_id is null then
      raise exception 'Choose a Senior Technician to review this decommission request.';
    end if;
    select role::text into reviewer_role from profiles where id = new.decommission_reviewer_id;
    if reviewer_role is distinct from 'senior_tech' then
      raise exception 'The selected reviewer is not a Senior Technician.';
    end if;
    if coalesce(trim(new.decommission_reason), '') = '' then
      raise exception 'Enter a reason for decommission.';
    end if;

    new.decommission_requested_by := actor;
    new.decommission_requested_at := now();
    new.decommission_decided_by := null;
    new.decommission_decided_at := null;

    insert into equipment_decommission_history (equipment_id, action, actor_id, reviewer_id, reason)
    values (new.id, 'requested', actor, new.decommission_reviewer_id, new.decommission_reason);

    -- Notify ONLY the selected Senior Technician
    insert into notifications (recipient_id, kind, title, body, equipment_id)
    values (new.decommission_reviewer_id, 'decommission_requested',
            'Decommission approval needed',
            unit_label || ' · Reason: ' || new.decommission_reason,
            new.id);

  -- B) Decision: pending_decommission -> decommissioned (approve) or active (reject)
  elsif old.status = 'pending_decommission' and new.status in ('decommissioned', 'active') then
    if actor is null then
      raise exception 'You must be signed in to decide a decommission request.';
    end if;
    select role::text into actor_role from profiles where id = actor;
    if actor_role is distinct from 'senior_tech' or actor is distinct from old.decommission_reviewer_id then
      raise exception 'Only the Senior Technician assigned to this request can approve or reject it.';
    end if;

    new.decommission_decided_by := actor;
    new.decommission_decided_at := now();

    insert into equipment_decommission_history (equipment_id, action, actor_id, reviewer_id, reason)
    values (new.id,
            case when new.status = 'decommissioned' then 'approved' else 'rejected' end,
            actor, old.decommission_reviewer_id, old.decommission_reason);

    -- Tell the Regular Technician who asked
    if old.decommission_requested_by is not null then
      insert into notifications (recipient_id, kind, title, body, equipment_id)
      values (old.decommission_requested_by,
              case when new.status = 'decommissioned' then 'decommission_approved' else 'decommission_rejected' end,
              case when new.status = 'decommissioned' then 'Decommission approved' else 'Decommission rejected' end,
              unit_label || case when new.status = 'decommissioned'
                                 then ' was approved and decommissioned.'
                                 else ' was rejected and stays active.' end,
              new.id);
    end if;

  -- C) Any other way out of pending_decommission is blocked
  elsif old.status = 'pending_decommission' and new.status is distinct from old.status then
    raise exception 'This unit is waiting for Senior Technician approval.';
  end if;

  return new;
end;
$$;

drop trigger if exists equipment_decommission_workflow on equipment;
create trigger equipment_decommission_workflow
  before update of status on equipment
  for each row execute function airlogic_decommission_workflow();

-- Check: the trigger exists, and there is at least one Senior Technician to pick
select tgname from pg_trigger where tgname = 'equipment_decommission_workflow';
select id, full_name, role from profiles where role::text = 'senior_tech';
