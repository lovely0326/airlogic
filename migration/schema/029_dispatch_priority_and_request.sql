-- =============================================================================
-- 029_dispatch_priority_and_request.sql
-- Job Management shows a priority and the full request text on each concern.
--   * service_visits.priority         low | medium | high (blank = the app reads it from the concern)
--   * service_visits.request_details  free text: what the client reported
-- Run after 026. Safe to run more than once. Real jobs are not changed.
-- Also tops up the demo data from 027: priorities, request text and a few unassigned
-- demo concerns (references DSP-DEMO-nn) so the Existing Client Concerns list has content.
-- Run 027 first if you have not loaded the demo data; otherwise the demo part adds nothing.
-- =============================================================================

alter table service_visits add column if not exists priority text;
alter table service_visits add column if not exists request_details text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'service_visits_priority_check') then
    alter table service_visits add constraint service_visits_priority_check check (priority in ('low', 'medium', 'high'));
  end if;
end $$;

-- Demo jobs only.
delete from service_visits where reference in ('DSP-DEMO-19', 'DSP-DEMO-20', 'DSP-DEMO-21', 'DSP-DEMO-22');

update service_visits
   set priority = case when service_details ~* 'cool|leak|water|electric' then 'high' else 'medium' end
 where is_demo and reference like 'DSP-DEMO-%' and priority is null;

insert into service_visits (reference, client_id, service_details, request_details, priority, dispatch_status, state, scheduled_at, scheduled_end_at, visit_date, is_demo)
select v.ref, c.id, v.concern, v.request, v.priority, 'unscheduled', 'draft', v.start_ts, v.start_ts + interval '2 hours', coalesce(v.start_ts, now()), true
from (values
  ('DSP-DEMO-19', 'Casa Felicidad HOA',          'AC not cooling',      'Multiple residential units reporting inadequate cooling, especially in B1-B3. Please inspect the AC system, check chiller and AHUs, and recommend corrective action.', 'high',   null::timestamptz),
  ('DSP-DEMO-20', 'Alabang Town Center Admin',   'Water leaking',       'Water dripping from the ceiling unit in the admin corridor since yesterday.',                                                                                   'high',   null),
  ('DSP-DEMO-21', 'Bay City Professional',       'Routine maintenance', 'Quarterly preventive maintenance for all split-type units.',                                                                                    'medium', ((current_date at time zone 'Asia/Manila')::date + 1) + time '10:00' at time zone 'Asia/Manila'),
  ('DSP-DEMO-22', 'Sunrise Towers',              'AC not cooling',      'Lobby unit blowing warm air. Please check refrigerant level and compressor.',                                                                                   'high',   null)
) as v(ref, client, concern, request, priority, start_ts)
join clients c on c.name = v.client and c.is_demo;

update service_visits set request_details = 'Office unit not cooling since this morning. Staff asking for urgent check.'
 where reference = 'DSP-DEMO-15' and request_details is null;
