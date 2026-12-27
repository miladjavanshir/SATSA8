-- ============================================================================
-- 90 — ROLLBACK for migration 02
-- Restores app_save_page(uuid, integer, jsonb, bigint) exactly as it was
-- before migration 02 was applied.
-- ============================================================================
do $$
declare v_definition text;
begin
  select definition into v_definition
  from public.app_function_backup where name = 'app_save_page';
  if v_definition is null then
    raise exception 'No app_save_page backup found; nothing to roll back';
  end if;
  execute v_definition;
  update public.app_payload_contract set native_extras = false, updated_at = now() where id = 1;
  raise notice 'app_save_page restored from public.app_function_backup';
end $$;

-- Clean up any accidental wrong-signature overloads from earlier drafts.
drop function if exists public.app_save_page_v2(uuid, int, jsonb, int);
drop function if exists public.app_save_page(uuid, int, jsonb, int);
