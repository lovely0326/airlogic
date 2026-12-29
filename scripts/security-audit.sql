-- AirLogic security audit. READ-ONLY: it only reads settings. Safe to run in the Supabase SQL Editor.
-- Run each block and look at the result. Anything listed under "should be empty" needs attention.

-- 1) Tables in the public schema WITHOUT row level security (should be empty)
select c.relname as table_without_rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
order by 1;

-- 2) Policies that let the public/anonymous (not signed-in) role in (should be empty)
select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public' and (roles::text like '%anon%' or roles::text like '%public%');

-- 3) Table rights granted to anon (the key that is inside the website). Should be empty.
select table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and grantee = 'anon'
order by 1, 2;

-- 4) Functions anon may run (should be empty or only harmless ones)
select p.proname as function_name, p.prosecdef as runs_as_owner
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
order by 1;

-- 5) Every policy that lets ANY signed-in user do everything (these are the ones to tighten by role)
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public' and roles::text like '%authenticated%' and qual = 'true'
order by 1, 2;

-- 6) Who is what (check nobody has the manager role who should not)
select role::text as role, count(*) as people, bool_and(coalesce(active, true)) as all_active
from profiles group by 1 order by 1;
select id, full_name, email, role::text as role, active from profiles where role::text = 'manager' order by full_name;

-- 7) Is the profile guard from migration 050 installed? (one row = yes)
select tgname from pg_trigger where tgname = 'airlogic_guard_profile' and not tgisinternal;
