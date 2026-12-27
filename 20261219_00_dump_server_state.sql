-- ============================================================================
-- 00 — READ-ONLY SERVER STATE DUMP  (safe: SELECT statements only, no changes)
-- Run each block in the Supabase SQL Editor and keep the output. The body of
-- app_save_page is not part of the web bundle, so this dump is the evidence
-- that proves which limit raised SQLSTATE 22023 / APP_INVALID_PAGE_PAYLOAD
-- and establishes the pre-migration baseline for all three RPCs.
-- ============================================================================

-- 1) Current definitions and security metadata of every RPC ------------------
select p.oid::regprocedure as signature,
       pg_get_userbyid(p.proowner) as owner,
       l.lanname as language,
       p.prosecdef as security_definer,
       p.proconfig as config,
       p.proacl as acl,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
join pg_language l on l.oid = p.prolang
where n.nspname = 'public'
  and p.proname in ('app_save_page','app_save_profile','app_claim_company_page',
                    'app_page_contract','app_diagnose_page_payload',
                    'app_page_payload_violations')
order by 1;

-- 1b) Explicit EXECUTE privileges on those RPCs ------------------------------
select routine_name, grantee, string_agg(privilege_type, ',' order by privilege_type) as privileges
from information_schema.role_routine_grants
where routine_schema = 'public'
  and routine_name in ('app_save_page','app_save_profile','app_claim_company_page',
                       'app_page_contract','app_diagnose_page_payload',
                       'app_page_payload_violations')
group by routine_name, grantee
order by 1, 2;


-- 1c) Private validator functions (referenced by live app_save_page / app_save_profile)
select p.oid::regprocedure as signature,
       pg_get_userbyid(p.proowner) as owner,
       p.prosecdef as security_definer,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'book_private'
order by 1;

-- 2) Tables and columns ------------------------------------------------------
select c.relname as table_name,
       string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) as columns
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'app\_%'
group by c.relname
order by c.relname;

-- 3) Constraints -------------------------------------------------------------
select conrelid::regclass as table_name, conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where connamespace = 'public'::regnamespace
  and conrelid::regclass::text like 'app\_%'
order by 1, 2;

-- 4) Row level security, policies and triggers -------------------------------
select c.relname as table_name, c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname like 'app\_%'
order by 1;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

select event_object_table as table_name, trigger_name, action_timing,
       string_agg(event_manipulation, ',' order by event_manipulation) as events,
       action_statement
from information_schema.triggers
where trigger_schema = 'public' and event_object_table like 'app\_%'
group by event_object_table, trigger_name, action_timing, action_statement
order by 1, 2;

-- 5) Grants ------------------------------------------------------------------
select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public' and table_name like 'app\_%'
group by table_name, grantee
order by 1, 2;

-- 6) Largest stored fields per page: where a 22023 limit is reached ----------
select page_id, version, updated_at,
       pg_column_size(content)                                        as content_size_bytes,
       octet_length(content->>'certificates')                          as certificates_bytes,
       octet_length(content->>'intro')                                 as intro_bytes,
       case when jsonb_typeof(content->'table') = 'array'
            then jsonb_array_length(content->'table') else 0 end       as table_cells,
       case when (content->>'tableRows') ~ '^-?[0-9]+$'
                 and (content->>'tableCols') ~ '^-?[0-9]+$'
            then (content->>'tableRows')::int * (content->>'tableCols')::int
            else null end                                              as declared_cells,
       (select max(octet_length(value)) from jsonb_array_elements_text(coalesce(content->'table','[]'::jsonb)) value)
                                                                       as widest_cell_bytes,
       (select max(octet_length(value)) from jsonb_array_elements_text(coalesce(content->'contacts','[]'::jsonb)) value)
                                                                       as widest_contact_bytes,
       (select count(*) from jsonb_object_keys(content))               as top_level_keys
from public.app_pages
order by content_size_bytes desc
limit 25;

-- 7) Pages that already carry packed transport markers ----------------------
select page_id, version,
       position('appPageMeta1:'     in coalesce(content->>'certificates','')) > 0 as has_page_meta_marker,
       position('appExtraTables1:'  in coalesce(content->>'certificates','')) > 0 as has_extra_tables_marker,
       position('appContactExtras1:' in coalesce(content->'contacts'->>6,'')) > 0 as has_contact_extras_marker,
       position('appFieldPack2:'    in coalesce(content::text,'')) > 0 as has_any_compressed_field
from public.app_pages
where position('appPageMeta1:'     in coalesce(content->>'certificates','')) > 0
   or position('appExtraTables1:'  in coalesce(content->>'certificates','')) > 0
   or position('appContactExtras1:' in coalesce(content->'contacts'->>6,'')) > 0
   or position('appFieldPack2:'    in coalesce(content::text,'')) > 0
order by page_id;
