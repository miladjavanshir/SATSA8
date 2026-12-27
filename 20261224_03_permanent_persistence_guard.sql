-- ============================================================================
-- 03 — PERMANENT PERSISTENCE GUARD & IMMUTABLE VERSION HISTORY
--
-- Goal: Ensure data in Supabase (public.app_pages, public.app_profiles) stays
--       permanently unless the user themselves modifies or deletes it — AND
--       protect against accidental TRUNCATE, direct client overwrites/deletes,
--       and unrecoverable edits/deletions.
--
-- Safe & Idempotent:
--   * Additive only; does NOT drop or alter existing columns or data.
--   * Normal user edits via app_save_page / app_save_profile continue to work.
--   * Run AFTER:
--       1) 20261219_01_payload_contract.sql
--       2) 20261219_02_save_page_native_extras.sql
-- ============================================================================
begin;

-- ----------------------------------------------------------------------------
-- 1) Immutable append-only history tables
-- ----------------------------------------------------------------------------
create table if not exists public.app_pages_history (
  history_id   bigserial primary key,
  page_id      integer not null,
  content      jsonb not null,
  version      bigint not null,
  updated_at   timestamptz,
  operation    text not null check (operation in ('INSERT', 'UPDATE', 'DELETE', 'SEED')),
  changed_by   uuid,
  recorded_at  timestamptz not null default pg_catalog.now()
);

create index if not exists app_pages_history_page_idx
  on public.app_pages_history (page_id, history_id desc);

create table if not exists public.app_profiles_history (
  history_id   bigserial primary key,
  user_id      uuid not null,
  profile      jsonb not null,
  version      bigint not null,
  updated_at   timestamptz,
  operation    text not null check (operation in ('INSERT', 'UPDATE', 'DELETE', 'SEED')),
  changed_by   uuid,
  recorded_at  timestamptz not null default pg_catalog.now()
);

create index if not exists app_profiles_history_user_idx
  on public.app_profiles_history (user_id, history_id desc);

-- Lock down history tables so clients cannot modify, delete, or tamper with them
alter table public.app_pages_history enable row level security;
alter table public.app_profiles_history enable row level security;

revoke all on public.app_pages_history from public, anon, authenticated;
revoke all on public.app_profiles_history from public, anon, authenticated;

-- Allow only the owning user to read their own profile history (read-only)
drop policy if exists app_profiles_history_owner_read on public.app_profiles_history;
create policy app_profiles_history_owner_read on public.app_profiles_history
  for select to authenticated
  using (user_id = auth.uid());
grant select on public.app_profiles_history to authenticated;

-- ----------------------------------------------------------------------------
-- 2) Defense-in-depth: block direct INSERT/UPDATE/DELETE/TRUNCATE by clients
--    All legitimate writes must go through the verified SECURITY DEFINER RPCs.
-- ----------------------------------------------------------------------------
revoke insert, update, delete, truncate on public.app_pages from public, anon, authenticated;
revoke insert, update, delete, truncate on public.app_profiles from public, anon, authenticated;
revoke insert, update, delete, truncate on public.app_company_memberships from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3) Automatic snapshot triggers (preserve every state forever)
-- ----------------------------------------------------------------------------
create or replace function public.app_record_page_history()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid;
begin
  begin
    v_actor := auth.uid();
  exception when others then
    v_actor := null;
  end;

  if tg_op = 'DELETE' then
    insert into public.app_pages_history (page_id, content, version, updated_at, operation, changed_by)
    values (old.page_id, old.content, old.version, old.updated_at, 'DELETE', v_actor);
    return old;
  elsif tg_op = 'UPDATE' then
    insert into public.app_pages_history (page_id, content, version, updated_at, operation, changed_by)
    values (new.page_id, new.content, new.version, new.updated_at, 'UPDATE', v_actor);
    return new;
  elsif tg_op = 'INSERT' then
    insert into public.app_pages_history (page_id, content, version, updated_at, operation, changed_by)
    values (new.page_id, new.content, new.version, new.updated_at, 'INSERT', v_actor);
    return new;
  end if;
  return null;
end $function$;

drop trigger if exists trg_app_pages_history on public.app_pages;
create trigger trg_app_pages_history
  after insert or update or delete on public.app_pages
  for each row execute function public.app_record_page_history();

create or replace function public.app_record_profile_history()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid;
begin
  begin
    v_actor := auth.uid();
  exception when others then
    v_actor := null;
  end;

  if tg_op = 'DELETE' then
    insert into public.app_profiles_history (user_id, profile, version, updated_at, operation, changed_by)
    values (old.user_id, old.profile, old.version, old.updated_at, 'DELETE', v_actor);
    return old;
  elsif tg_op = 'UPDATE' then
    insert into public.app_profiles_history (user_id, profile, version, updated_at, operation, changed_by)
    values (new.user_id, new.profile, new.version, new.updated_at, 'UPDATE', v_actor);
    return new;
  elsif tg_op = 'INSERT' then
    insert into public.app_profiles_history (user_id, profile, version, updated_at, operation, changed_by)
    values (new.user_id, new.profile, new.version, new.updated_at, 'INSERT', v_actor);
    return new;
  end if;
  return null;
end $function$;

drop trigger if exists trg_app_profiles_history on public.app_profiles;
create trigger trg_app_profiles_history
  after insert or update or delete on public.app_profiles
  for each row execute function public.app_record_profile_history();

-- ----------------------------------------------------------------------------
-- 4) Block accidental TRUNCATE on core & history tables
-- ----------------------------------------------------------------------------
create or replace function public.app_prevent_truncate()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  raise exception 'APP_TRUNCATE_BLOCKED: Table public.% is protected for permanent persistence.', tg_table_name
    using errcode = '42501';
end $function$;

drop trigger if exists trg_app_pages_no_truncate on public.app_pages;
create trigger trg_app_pages_no_truncate
  before truncate on public.app_pages
  for each statement execute function public.app_prevent_truncate();

drop trigger if exists trg_app_profiles_no_truncate on public.app_profiles;
create trigger trg_app_profiles_no_truncate
  before truncate on public.app_profiles
  for each statement execute function public.app_prevent_truncate();

drop trigger if exists trg_app_pages_history_no_truncate on public.app_pages_history;
create trigger trg_app_pages_history_no_truncate
  before truncate on public.app_pages_history
  for each statement execute function public.app_prevent_truncate();

drop trigger if exists trg_app_profiles_history_no_truncate on public.app_profiles_history;
create trigger trg_app_profiles_history_no_truncate
  before truncate on public.app_profiles_history
  for each statement execute function public.app_prevent_truncate();

-- ----------------------------------------------------------------------------
-- 5) One-time idempotent SEED snapshot of current live rows
-- ----------------------------------------------------------------------------
insert into public.app_pages_history (page_id, content, version, updated_at, operation, changed_by)
select p.page_id, p.content, p.version, p.updated_at, 'SEED', null
from public.app_pages p
where not exists (
  select 1 from public.app_pages_history h
  where h.page_id = p.page_id and h.version = p.version
);

insert into public.app_profiles_history (user_id, profile, version, updated_at, operation, changed_by)
select pr.user_id, pr.profile, pr.version, pr.updated_at, 'SEED', null
from public.app_profiles pr
where not exists (
  select 1 from public.app_profiles_history h
  where h.user_id = pr.user_id and h.version = pr.version
);

-- ----------------------------------------------------------------------------
-- 6) Recovery RPC (admin / service_role only)
--    Usage: select public.app_restore_page_from_history(17, 42);
-- ----------------------------------------------------------------------------
create or replace function public.app_restore_page_from_history(
  p_page_id integer,
  p_history_id bigint
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  h public.app_pages_history%rowtype;
  cur_ver bigint;
  result public.app_pages%rowtype;
begin
  select * into h
  from public.app_pages_history
  where history_id = p_history_id and page_id = p_page_id;

  if not found then
    raise exception 'APP_HISTORY_NOT_FOUND: No snapshot % for page %', p_history_id, p_page_id
      using errcode = 'P0002';
  end if;

  select coalesce(max(version), 0) into cur_ver
  from public.app_pages
  where page_id = p_page_id;

  insert into public.app_pages (page_id, content, version, updated_at)
  values (p_page_id, h.content, greatest(cur_ver, h.version) + 1, pg_catalog.statement_timestamp())
  on conflict (page_id) do update
    set content = excluded.content,
        version = excluded.version,
        updated_at = excluded.updated_at
  returning * into result;

  return pg_catalog.to_jsonb(result);
end $function$;

revoke all on function public.app_restore_page_from_history(integer, bigint) from public, anon, authenticated;
grant execute on function public.app_restore_page_from_history(integer, bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 7) Read-only status check helper
--    Usage: select public.app_persistence_status();
-- ----------------------------------------------------------------------------
create or replace function public.app_persistence_status()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select pg_catalog.jsonb_build_object(
    'live_pages', (select count(*) from public.app_pages),
    'page_history_rows', (select count(*) from public.app_pages_history),
    'live_profiles', (select count(*) from public.app_profiles),
    'profile_history_rows', (select count(*) from public.app_profiles_history),
    'pages_rls_enabled', (
      select relrowsecurity from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'app_pages'
    ),
    'profiles_rls_enabled', (
      select relrowsecurity from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'app_profiles'
    ),
    'history_triggers_active', (
      select count(*) = 2 from pg_catalog.pg_trigger t
      where t.tgname in ('trg_app_pages_history', 'trg_app_profiles_history')
        and not t.tgisinternal
    ),
    'truncate_guards_active', (
      select count(*) = 4 from pg_catalog.pg_trigger t
      where t.tgname in (
        'trg_app_pages_no_truncate',
        'trg_app_profiles_no_truncate',
        'trg_app_pages_history_no_truncate',
        'trg_app_profiles_history_no_truncate'
      ) and not t.tgisinternal
    ),
    'checked_at', pg_catalog.now()
  );
$function$;

revoke all on function public.app_persistence_status() from public, anon, authenticated;
grant execute on function public.app_persistence_status() to service_role;

commit;
