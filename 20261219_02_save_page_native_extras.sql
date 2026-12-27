-- ============================================================================
-- 02 — Reconciled with LIVE Supabase Production (qlpnwgiidmwykpabrxps)
--      Verified on 2026-12-22 against live pg_get_functiondef() dump.
--
-- Critical fixes vs. previous draft:
--   1. Exact signature: public.app_save_page(uuid, integer, jsonb, bigint)
--      (previous draft used int for p_base_version, which would have created
--       a conflicting overload instead of replacing the live RPC).
--   2. Exact return type: returns jsonb (to_jsonb(result)), not public.app_pages.
--   3. Preserves SET search_path TO '' with schema-qualified references.
--   4. Preserves APP_ACCOUNT_MISMATCH (42501) and APP_BASE_VERSION_REQUIRED (22023).
--   5. Preserves first-save auto-claim: public.app_claim_company_page(caller, p_page_id).
--   6. Preserves pg_catalog.pg_advisory_xact_lock(173253, p_page_id) and post-lock
--      membership recheck (FOR SHARE) to prevent TOCTOU races during reassignment.
--   7. Preserves APP_VERSION_CONFLICT with ERRCODE='P0001' (matching live RPCs).
--   8. Preserves INSERT ... ON CONFLICT (page_id) DO UPDATE + statement_timestamp().
--   9. Replaces book_private.validate_page(p_content) with the shared contract
--      validator public.app_page_payload_violations(p_content) so field-level
--      diagnostics (field, bytes, limit_bytes, kind) are returned in DETAIL.
--
-- Prerequisite: Run 20261219_01_payload_contract.sql FIRST.
-- ============================================================================
begin;

create table if not exists public.app_function_backup (
  name       text primary key,
  definition text not null,
  saved_at   timestamptz not null default now()
);
revoke all on public.app_function_backup from anon, authenticated;

-- Keep the original live definition (idempotent: only the first real backup is kept)
insert into public.app_function_backup (name, definition)
select 'app_save_page', pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'app_save_page'
  and pg_get_function_identity_arguments(p.oid) = 'p_user_id uuid, p_page_id integer, p_content jsonb, p_base_version bigint'
on conflict (name) do nothing;

create or replace function public.app_save_page(
  p_user_id uuid,
  p_page_id integer,
  p_content jsonb,
  p_base_version bigint
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  caller uuid := auth.uid();
  existing public.app_pages%rowtype;
  result public.app_pages%rowtype;
  v_issue record;
begin
  if caller is null or p_user_id is distinct from caller then
    raise exception using errcode = '42501', message = 'APP_ACCOUNT_MISMATCH';
  end if;

  if not exists (
    select 1 from public.app_company_memberships m
    where m.page_id = p_page_id and m.user_id = caller
  ) then
    if exists (
      select 1 from public.app_company_memberships m
      where m.user_id = caller
    ) then
      raise exception using errcode = '42501', message = 'APP_NOT_PAGE_OWNER';
    end if;
    -- First save can claim the matching company page without manual approval.
    perform public.app_claim_company_page(caller, p_page_id);
  end if;

  if p_base_version is null or p_base_version < 0 then
    raise exception using errcode = '22023', message = 'APP_BASE_VERSION_REQUIRED';
  end if;

  if p_content is null or pg_catalog.jsonb_typeof(p_content) <> 'object' then
    raise exception 'APP_INVALID_PAGE_PAYLOAD'
      using errcode = '22023', detail = 'content: not a JSON object';
  end if;

  -- Shared validator (replaces book_private.validate_page with field-level DETAIL).
  for v_issue in select * from public.app_page_payload_violations(p_content) loop
    raise exception 'APP_INVALID_PAGE_PAYLOAD'
      using errcode = '22023',
            detail = pg_catalog.format('%s: %s > %s (%s)', v_issue.field, v_issue.bytes, v_issue.limit_bytes, v_issue.kind),
            hint   = 'select public.app_diagnose_page_payload(<payload>) for every field size.';
  end loop;

  perform pg_catalog.pg_advisory_xact_lock(173253, p_page_id);

  -- Recheck after locking so a simultaneous administrator reassignment is honored.
  perform 1 from public.app_company_memberships m
   where m.page_id = p_page_id and m.user_id = caller
   for share;
  if not found then
    raise exception using errcode = '42501', message = 'APP_NOT_PAGE_OWNER';
  end if;

  select * into existing from public.app_pages where page_id = p_page_id for update;
  if coalesce(existing.version, 0) <> p_base_version then
    raise exception using errcode = 'P0001', message = 'APP_VERSION_CONFLICT';
  end if;

  insert into public.app_pages (page_id, content, version, updated_at)
  values (p_page_id, p_content, p_base_version + 1, pg_catalog.statement_timestamp())
  on conflict (page_id) do update
    set content = excluded.content,
        version = excluded.version,
        updated_at = excluded.updated_at
  returning * into result;

  return pg_catalog.to_jsonb(result);
end $function$;

revoke all on function public.app_save_page(uuid, integer, jsonb, bigint) from public, anon;
grant execute on function public.app_save_page(uuid, integer, jsonb, bigint) to authenticated, service_role;

-- Let the browser switch to native extraTables / contactExtras keys.
update public.app_payload_contract set native_extras = true, updated_at = now() where id = 1;

commit;
