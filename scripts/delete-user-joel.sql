-- Delete the account joel@airlogic.ph (Joel, Regular Technician, inactive). Permanent.
-- Run in the Supabase SQL Editor. It stops with a message if Joel has visits or jobs on record
-- (then keep him Deactivated instead). Nothing else is touched.
do $$
declare uid uuid; n int := 0; t record; c int;
begin
  select id into uid from auth.users where lower(email) = 'joel@airlogic.ph';
  if uid is null then raise exception 'No account with the email joel@airlogic.ph was found.'; end if;

  select count(*) into c from service_visits where technician_id = uid or senior_technician_id = uid; n := n + c;
  select count(*) into c from service_jobs   where technician_id = uid;                                n := n + c;
  if n > 0 then
    raise exception 'Joel has % visit/job record(s). Not deleted. Keep the account Deactivated.', n;
  end if;

  begin delete from notifications where user_id = uid; exception when undefined_table or undefined_column then null; end;
  delete from profiles where id = uid;
  delete from auth.users where id = uid;
  raise notice 'Joel was deleted.';
end $$;
