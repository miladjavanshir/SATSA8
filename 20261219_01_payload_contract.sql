-- ============================================================================
-- 01 — PAYLOAD CONTRACT + FIELD DIAGNOSTICS   (ADDITIVE, non-destructive)
--
-- Why: app_save_page answers a rejected payload with
--        SQLSTATE 22023 / APP_INVALID_PAGE_PAYLOAD
--      and nothing else. The browser could not tell which field was refused,
--      and its only guard was a 4 MiB total cap, so a document that the editor
--      accepts can be impossible to store.
--
-- This migration adds, without touching any existing table or function:
--   * public.app_payload_contract  — one row of explicit limits (the contract)
--   * public.app_page_contract()   — the client reads the real limits at login
--   * public.app_page_payload_violations(jsonb) — the single validator
--   * public.app_diagnose_page_payload(jsonb)   — which field is over budget
--
-- Nothing is granted to service_role, no secret is created, existing rows and
-- RPCs keep working. Run it once; it is idempotent.
-- ============================================================================
begin;

create table if not exists public.app_payload_contract (
  id                int primary key default 1 check (id = 1),
  contract_version  int  not null default 2,
  intro_bytes       int  not null default 524288    check (intro_bytes > 0),
  certificates_bytes int not null default 1048576   check (certificates_bytes > 0),
  contact_bytes     int  not null default 196608    check (contact_bytes > 0),
  cell_bytes        int  not null default 98304     check (cell_bytes > 0),
  page_bytes        int  not null default 4194304   check (page_bytes > 0),
  cells_max         int  not null default 25000     check (cells_max > 0),
  extra_tables_max  int  not null default 100       check (extra_tables_max > 0),
  native_extras     boolean not null default false,
  updated_at        timestamptz not null default now()
);

insert into public.app_payload_contract (id) values (1) on conflict (id) do nothing;

comment on table public.app_payload_contract is
  'Server-enforced limits for app_save_page. Read by the web client through app_page_contract().';
comment on column public.app_payload_contract.native_extras is
  'When true the client may send top-level extraTables/contactExtras instead of packing them into HTML markers. Enable only after deploying migration 02.';

alter table public.app_payload_contract enable row level security;
drop policy if exists app_payload_contract_read on public.app_payload_contract;
create policy app_payload_contract_read on public.app_payload_contract
  for select to anon, authenticated using (true);

revoke all on public.app_payload_contract from anon, authenticated;
grant select on public.app_payload_contract to anon, authenticated;

-- ---------------------------------------------------------------------------
-- The contract as the client expects it: {version,nativeExtras,limits:{...}}
-- ---------------------------------------------------------------------------
create or replace function public.app_page_contract()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'version',      c.contract_version,
    'nativeExtras', c.native_extras,
    'limits', jsonb_build_object(
      'page',         c.page_bytes,
      'intro',        c.intro_bytes,
      'certificates', c.certificates_bytes,
      'contact',      c.contact_bytes,
      'cell',         c.cell_bytes,
      'cells',        c.cells_max,
      'extraTables',  c.extra_tables_max
    )
  )
  from public.app_payload_contract c where c.id = 1
$$;

revoke all on function public.app_page_contract() from public;
grant execute on function public.app_page_contract() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- One validator for both sides. Returns one row per violated rule.
-- `field` uses the same path syntax as the browser (table[12], contacts[6]).
-- ---------------------------------------------------------------------------
create or replace function public.app_page_payload_violations(p_content jsonb)
returns table (field text, bytes bigint, limit_bytes bigint, kind text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c public.app_payload_contract%rowtype;
  allowed_legacy constant text[] := array['intro','table','tableRows','tableCols','certificates','contacts'];
  allowed_meta   constant text[] := array['tableMeta','tableStyle','styleId'];
  allowed_native constant text[] := array['extraTables','contactExtras'];
  allowed text[];
  v_rows int; v_cols int; v_len int; v_elem jsonb;
  v_key text; i int; j int;
begin
  select * into c from public.app_payload_contract where id = 1;
  if c.id is null then
    -- contract row missing: fall back to the defaults of migration 01
    c.contract_version := 2; c.intro_bytes := 524288; c.certificates_bytes := 1048576;
    c.contact_bytes := 196608; c.cell_bytes := 98304; c.page_bytes := 4194304;
    c.cells_max := 25000; c.extra_tables_max := 100; c.native_extras := false;
  end if;

  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    field := 'content'; bytes := 0; limit_bytes := 0; kind := 'type'; return next; return;
  end if;

  allowed := allowed_legacy || allowed_meta || (case when c.native_extras then allowed_native else array[]::text[] end);

  for v_key in select jsonb_object_keys(p_content) loop
    if not v_key = any(allowed) then
      field := v_key; bytes := 0; limit_bytes := 0; kind := 'unknown-key'; return next;
    end if;
  end loop;
  foreach v_key in array allowed_legacy loop
    if not p_content ? v_key then
      field := v_key; bytes := 0; limit_bytes := 0; kind := 'missing-key'; return next;
    end if;
  end loop;

  -- intro
  if jsonb_typeof(p_content->'intro') <> 'string' then
    field := 'intro'; bytes := 0; limit_bytes := c.intro_bytes; kind := 'type'; return next;
  elsif octet_length(p_content->>'intro') > c.intro_bytes then
    field := 'intro'; bytes := octet_length(p_content->>'intro'); limit_bytes := c.intro_bytes; kind := 'bytes'; return next;
  end if;

  -- certificates
  if jsonb_typeof(p_content->'certificates') <> 'string' then
    field := 'certificates'; bytes := 0; limit_bytes := c.certificates_bytes; kind := 'type'; return next;
  elsif octet_length(p_content->>'certificates') > c.certificates_bytes then
    field := 'certificates'; bytes := octet_length(p_content->>'certificates'); limit_bytes := c.certificates_bytes; kind := 'bytes'; return next;
  end if;

  -- contacts (7 legacy slots, 8 = postal, 9 = telefax)
  if jsonb_typeof(p_content->'contacts') <> 'array' then
    field := 'contacts'; bytes := 0; limit_bytes := 9; kind := 'shape'; return next;
  end if;
  v_len := jsonb_array_length(p_content->'contacts');
  if v_len < 7 or v_len > 9 then
    field := 'contacts'; bytes := v_len; limit_bytes := 9; kind := 'shape'; return next;
  end if;
  for i in 0 .. v_len - 1 loop
    v_elem := p_content->'contacts'->i;
    if jsonb_typeof(v_elem) <> 'string' then
      field := 'contacts['||i||']'; bytes := 0; limit_bytes := c.contact_bytes; kind := 'type'; return next;
    elsif octet_length(v_elem #>> '{}') > c.contact_bytes then
      field := 'contacts['||i||']'; bytes := octet_length(v_elem #>> '{}'); limit_bytes := c.contact_bytes; kind := 'bytes'; return next;
    end if;
  end loop;

  -- table dimensions and cells (safe integer parsing prevents unhandled 22P02)
  if jsonb_typeof(p_content->'tableRows') <> 'number'
     or not ((p_content->>'tableRows') ~ '^-?[0-9]+$') then
    field := 'tableRows'; bytes := 0; limit_bytes := 500; kind := 'type'; return next; return;
  end if;
  v_rows := (p_content->>'tableRows')::int;
  if v_rows < 1 or v_rows > 500 then
    field := 'tableRows'; bytes := v_rows; limit_bytes := 500; kind := 'range'; return next; return;
  end if;
  if jsonb_typeof(p_content->'tableCols') <> 'number'
     or not ((p_content->>'tableCols') ~ '^-?[0-9]+$') then
    field := 'tableCols'; bytes := 0; limit_bytes := 50; kind := 'type'; return next; return;
  end if;
  v_cols := (p_content->>'tableCols')::int;
  if v_cols < 1 or v_cols > 50 then
    field := 'tableCols'; bytes := v_cols; limit_bytes := 50; kind := 'range'; return next; return;
  end if;

  if jsonb_typeof(p_content->'table') <> 'array' then
    field := 'table'; bytes := 0; limit_bytes := 0; kind := 'type'; return next;
  end if;
  v_len := jsonb_array_length(p_content->'table');
  if v_len <> v_rows * v_cols then
    field := 'table'; bytes := v_len; limit_bytes := v_rows * v_cols; kind := 'cells'; return next;
  end if;
  if v_rows * v_cols > c.cells_max then
    field := 'table'; bytes := v_rows * v_cols; limit_bytes := c.cells_max; kind := 'cells'; return next;
  end if;
  for i in 0 .. v_len - 1 loop
    v_elem := p_content->'table'->i;
    if jsonb_typeof(v_elem) <> 'string' then
      field := 'table['||i||']'; bytes := 0; limit_bytes := c.cell_bytes; kind := 'type'; return next;
    elsif octet_length(v_elem #>> '{}') > c.cell_bytes then
      field := 'table['||i||']'; bytes := octet_length(v_elem #>> '{}'); limit_bytes := c.cell_bytes; kind := 'bytes'; return next;
    end if;
  end loop;

  -- optional presentation metadata
  if p_content ? 'tableMeta' then
    if jsonb_typeof(p_content->'tableMeta') <> 'array' then
      field := 'tableMeta'; bytes := 0; limit_bytes := 0; kind := 'type'; return next;
    end if;
    for i in 0 .. jsonb_array_length(p_content->'tableMeta') - 1 loop
      v_elem := p_content->'tableMeta'->i;
      if jsonb_typeof(v_elem) <> 'object' then
        field := 'tableMeta['||i||']'; bytes := 0; limit_bytes := 0; kind := 'type'; return next;
      end if;
      for v_key in select jsonb_object_keys(v_elem) loop
        if v_key not in ('bg','align') then
          field := 'tableMeta['||i||'].'||v_key; bytes := 0; limit_bytes := 0; kind := 'unknown-key'; return next;
        end if;
      end loop;
    end loop;
  end if;
  if p_content ? 'tableStyle' then
    if jsonb_typeof(p_content->'tableStyle') <> 'number' or not ((p_content->>'tableStyle') ~ '^-?[0-9]+$') then
      field := 'tableStyle'; bytes := 0; limit_bytes := 6; kind := 'type'; return next;
    elsif (p_content->>'tableStyle')::int not between 1 and 6 then
      field := 'tableStyle'; bytes := (p_content->>'tableStyle')::bigint; limit_bytes := 6; kind := 'range'; return next;
    end if;
  end if;
  if p_content ? 'styleId' then
    if jsonb_typeof(p_content->'styleId') <> 'number' or not ((p_content->>'styleId') ~ '^-?[0-9]+$') then
      field := 'styleId'; bytes := 0; limit_bytes := 10; kind := 'type'; return next;
    elsif (p_content->>'styleId')::int not between 1 and 10 then
      field := 'styleId'; bytes := (p_content->>'styleId')::bigint; limit_bytes := 10; kind := 'range'; return next;
    end if;
  end if;

  -- native optional blocks (accepted only when native_extras is enabled)
  if p_content ? 'contactExtras' then
    if jsonb_typeof(p_content->'contactExtras') <> 'array'
       or jsonb_array_length(p_content->'contactExtras') > 9 then
      field := 'contactExtras'; bytes := case when jsonb_typeof(p_content->'contactExtras')='array'
                     then jsonb_array_length(p_content->'contactExtras') else 0 end;
      limit_bytes := 9; kind := 'shape'; return next;
    end if;
    for i in 0 .. jsonb_array_length(p_content->'contactExtras') - 1 loop
      v_elem := p_content->'contactExtras'->i;
      if jsonb_typeof(v_elem) <> 'array' or jsonb_array_length(v_elem) > 50 then
        field := 'contactExtras['||i||']'; bytes := 0; limit_bytes := 50; kind := 'shape'; return next;
      end if;
      for j in 0 .. jsonb_array_length(v_elem) - 1 loop
        if jsonb_typeof(v_elem->j) <> 'string' then
          field := 'contactExtras['||i||']['||j||']'; bytes := 0; limit_bytes := c.cell_bytes; kind := 'type'; return next;
        elsif octet_length(v_elem->>j) > c.cell_bytes then
          field := 'contactExtras['||i||']['||j||']'; bytes := octet_length(v_elem->>j); limit_bytes := c.cell_bytes; kind := 'bytes'; return next;
        end if;
      end loop;
    end loop;
  end if;

  if p_content ? 'extraTables' then
    if jsonb_typeof(p_content->'extraTables') <> 'array'
       or jsonb_array_length(p_content->'extraTables') > c.extra_tables_max then
      field := 'extraTables'; bytes := case when jsonb_typeof(p_content->'extraTables')='array'
                    then jsonb_array_length(p_content->'extraTables') else 0 end;
      limit_bytes := c.extra_tables_max; kind := 'shape'; return next;
    end if;
    for i in 0 .. jsonb_array_length(p_content->'extraTables') - 1 loop
      v_elem := p_content->'extraTables'->i;
      if jsonb_typeof(v_elem) <> 'object' then
        field := 'extraTables['||i||']'; bytes := 0; limit_bytes := 0; kind := 'type'; return next;
      end if;
      if jsonb_typeof(v_elem->'rows') <> 'number' or not ((v_elem->>'rows') ~ '^-?[0-9]+$') then
        field := 'extraTables['||i||'].rows'; bytes := 0; limit_bytes := 500; kind := 'type'; return next; continue;
      end if;
      if jsonb_typeof(v_elem->'cols') <> 'number' or not ((v_elem->>'cols') ~ '^-?[0-9]+$') then
        field := 'extraTables['||i||'].cols'; bytes := 0; limit_bytes := 50; kind := 'type'; return next; continue;
      end if;
      v_rows := (v_elem->>'rows')::int;
      v_cols := (v_elem->>'cols')::int;
      if v_rows not between 1 and 500 then
        field := 'extraTables['||i||'].rows'; bytes := v_rows; limit_bytes := 500; kind := 'range'; return next; continue;
      end if;
      if v_cols not between 1 and 50 then
        field := 'extraTables['||i||'].cols'; bytes := v_cols; limit_bytes := 50; kind := 'range'; return next; continue;
      end if;
      if jsonb_typeof(v_elem->'cells') <> 'array' or jsonb_array_length(v_elem->'cells') <> v_rows * v_cols then
        field := 'extraTables['||i||'].cells'; bytes := coalesce(jsonb_array_length(v_elem->'cells'),0);
        limit_bytes := v_rows * v_cols; kind := 'cells'; return next; continue;
      end if;
      for j in 0 .. jsonb_array_length(v_elem->'cells') - 1 loop
        if jsonb_typeof(v_elem->'cells'->j) <> 'string' then
          field := 'extraTables['||i||'].cells['||j||']'; bytes := 0; limit_bytes := c.cell_bytes; kind := 'type'; return next;
        elsif octet_length(v_elem->'cells'->>j) > c.cell_bytes then
          field := 'extraTables['||i||'].cells['||j||']'; bytes := octet_length(v_elem->'cells'->>j);
          limit_bytes := c.cell_bytes; kind := 'bytes'; return next;
        end if;
      end loop;
    end loop;
  end if;

  -- whole document
  if octet_length(p_content::text) > c.page_bytes then
    field := 'page'; bytes := octet_length(p_content::text); limit_bytes := c.page_bytes; kind := 'total'; return next;
  end if;

  return;
end $$;

revoke all on function public.app_page_payload_violations(jsonb) from public;
grant execute on function public.app_page_payload_violations(jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Diagnostics: per-field sizes plus every violated rule, for one payload.
--   select public.app_diagnose_page_payload(content) from public.app_pages where page_id = 17;
--   select public.app_diagnose_page_payload('<draft json>'::jsonb);
-- ---------------------------------------------------------------------------
create or replace function public.app_diagnose_page_payload(p_content jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c public.app_payload_contract%rowtype;
  fields jsonb := '[]'::jsonb;
  violations jsonb := '[]'::jsonb;
  v_elem jsonb; i int;
begin
  select * into c from public.app_payload_contract where id = 1;
  if c.id is null then
    c.contract_version := 2; c.intro_bytes := 524288; c.certificates_bytes := 1048576;
    c.contact_bytes := 196608; c.cell_bytes := 98304; c.page_bytes := 4194304;
    c.cells_max := 25000; c.extra_tables_max := 100; c.native_extras := false;
  end if;

  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    return jsonb_build_object('ok', false, 'total', 0, 'limits', '{}'::jsonb,
                              'fields', fields,
                              'violations', jsonb_build_array(jsonb_build_object('field','content','kind','type')));
  end if;

  fields := fields || jsonb_build_object('field','intro','bytes',octet_length(coalesce(p_content->>'intro','')));
  fields := fields || jsonb_build_object('field','certificates','bytes',octet_length(coalesce(p_content->>'certificates','')));
  if jsonb_typeof(p_content->'contacts')='array' then
    for i in 0 .. jsonb_array_length(p_content->'contacts') - 1 loop
      fields := fields || jsonb_build_object('field','contacts['||i||']','bytes',octet_length(coalesce(p_content->'contacts'->>i,'')));
    end loop;
  end if;
  if jsonb_typeof(p_content->'table')='array' then
    for i in 0 .. jsonb_array_length(p_content->'table') - 1 loop
      fields := fields || jsonb_build_object('field','table['||i||']','bytes',octet_length(coalesce(p_content->'table'->>i,'')));
    end loop;
  end if;
  if jsonb_typeof(p_content->'extraTables')='array' then
    for i in 0 .. jsonb_array_length(p_content->'extraTables') - 1 loop
      v_elem := p_content->'extraTables'->i;
      if jsonb_typeof(v_elem->'cells')='array' then
        fields := fields || jsonb_build_object('field','extraTables['||i||'].cells','bytes',
          (select coalesce(sum(octet_length(value)),0) from jsonb_array_elements_text(v_elem->'cells') value));
      end if;
    end loop;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('field',v.field,'bytes',v.bytes,'limit',v.limit_bytes,'kind',v.kind)),'[]'::jsonb)
    into violations from public.app_page_payload_violations(p_content) v;

  return jsonb_build_object(
    'ok',            jsonb_array_length(violations) = 0,
    'total',         octet_length(p_content::text),
    'limits',        jsonb_build_object('page',c.page_bytes,'intro',c.intro_bytes,
                        'certificates',c.certificates_bytes,'contact',c.contact_bytes,
                        'cell',c.cell_bytes,'cells',c.cells_max,'extraTables',c.extra_tables_max,
                        'nativeExtras',c.native_extras),
    'topFields',     (select coalesce(jsonb_agg(f order by (f->>'bytes')::bigint desc),'[]'::jsonb)
                      from (select elem as f from jsonb_array_elements(fields) as elem order by (elem->>'bytes')::bigint desc limit 500) s),
    'fields',        fields,
    'violations',    violations
  );
end $$;

revoke all on function public.app_diagnose_page_payload(jsonb) from public;
grant execute on function public.app_diagnose_page_payload(jsonb) to anon, authenticated;

commit;
