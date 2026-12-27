'use strict';
/* Database tests: the migrations in supabase/migrations run on a real
   PostgreSQL engine (PGlite = PostgreSQL 16 compiled to WebAssembly). */
const test=require('node:test');
const assert=require('node:assert');
const fs=require('fs');
const path=require('path');
const {PGlite}=require('@electric-sql/pglite');

const MIG=path.join(__dirname,'..','supabase','migrations');
const read=f=>fs.readFileSync(path.join(MIG,f),'utf8');
const BACKUP=[path.join(__dirname,'..','backup','app_pages_backup_2026-12-19.json'),path.join(__dirname,'..','..','forensics','backup','app_pages_backup.json')].find(p=>fs.existsSync(p))||path.join(__dirname,'..','backup','app_pages_backup_2026-12-19.json');
const backup=fs.existsSync(BACKUP)?JSON.parse(fs.readFileSync(BACKUP,'utf8')).pages:null;

const OWNER='11111111-1111-4111-8111-111111111111';
const OTHER='22222222-2222-4222-8222-222222222222';

async function bootstrap({applyNative=false}={}){
  const db=new PGlite();
  // --- minimal Supabase environment ---------------------------------------
  await db.exec(`
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create role anon nologin;
    create role authenticated nologin;
    grant usage on schema public to anon, authenticated;
  `);
  // --- reconstruction of the deployed schema (structure only) --------------
  await db.exec(`
    create table public.app_pages(
      page_id int primary key,
      content jsonb not null,
      version int not null default 0,
      updated_at timestamptz not null default now()
    );
    create table public.app_profiles(
      user_id uuid primary key,
      profile jsonb not null default '{}'::jsonb,
      version int not null default 0,
      updated_at timestamptz not null default now()
    );
    create table public.app_company_memberships(
      user_id uuid primary key,
      page_id int not null unique
    );
    alter table public.app_pages enable row level security;
    create policy app_pages_public_read on public.app_pages for select to anon, authenticated using (true);
    grant select on public.app_pages to anon, authenticated;
    -- the legacy RPC as deployed today (only its existence matters here)
    create or replace function public.app_save_page(p_user_id uuid, p_page_id int, p_content jsonb, p_base_version int)
    returns public.app_pages language plpgsql as $$
    begin raise exception 'LEGACY_DEPLOYED_SAVE_PAGE'; end $$;
    grant execute on function public.app_save_page(uuid,int,jsonb,int) to authenticated;
    insert into public.app_company_memberships(user_id,page_id) values ('${OWNER}',17);
  `);
  await db.exec(read('20261219_01_payload_contract.sql'));
  if(applyNative)await db.exec(read('20261219_02_save_page_native_extras.sql'));
  return db;
}
const asUser=async(db,uid)=>db.exec(`select set_config('request.jwt.claim.sub','${uid}',false)`);

test('migration 01 exposes an explicit contract to the browser',async()=>{
  const db=await bootstrap();
  const {rows}=await db.query('select public.app_page_contract() as c');
  const c=rows[0].c;
  assert.strictEqual(c.version,2);
  assert.strictEqual(c.nativeExtras,false);
  assert.deepStrictEqual(Object.keys(c.limits).sort(),
    ['cell','cells','certificates','contact','extraTables','intro','page']);
  assert.strictEqual(c.limits.certificates,1048576);
});

test('the contract table is readable by anon but not writable',async()=>{
  const db=await bootstrap();
  await db.exec('set role anon');
  const {rows}=await db.query('select count(*)::int as n from public.app_payload_contract');
  assert.strictEqual(rows[0].n,1);
  await assert.rejects(db.query("update public.app_payload_contract set cell_bytes=1 where id=1"),
    /permission denied|row-level security/i);
  await db.exec('reset role');
});

test('diagnostics flag the exact over-budget field of a real page',async()=>{
  const db=await bootstrap();
  const content=backup['17'].content;
  const {rows}=await db.query('select public.app_diagnose_page_payload($1::jsonb) as d',[JSON.stringify(content)]);
  const d=rows[0].d;
  assert.strictEqual(d.ok,true,JSON.stringify(d.violations));
  assert.ok(d.topFields.length>0);

  // now push certificates over the configured limit
  await db.exec("update public.app_payload_contract set certificates_bytes=100000 where id=1");
  const {rows:r2}=await db.query('select public.app_diagnose_page_payload($1::jsonb) as d',[JSON.stringify(content)]);
  const d2=r2[0].d;
  assert.strictEqual(d2.ok,false);
  assert.strictEqual(d2.violations[0].field,'certificates');
  assert.ok(d2.violations[0].bytes>100000);
  assert.strictEqual(d2.violations[0].limit,100000);
});

test('unknown keys, cell-count mismatches and bad dimensions are named',async()=>{
  const db=await bootstrap();
  const base={intro:'',table:['','','',''],tableRows:2,tableCols:2,certificates:'',contacts:['','','','','','','']};
  const cases=[
    [{...base,extraTables:[{rows:1,cols:1,cells:['']}]},'extraTables','unknown-key'],
    [{...base,table:['','']},'table','cells'],
    [{...base,tableRows:0},'tableRows','range'],
    [{...base,tableCols:99},'tableCols','range'],
    [{...base,contacts:['','']},'contacts','shape']
  ];
  for(const [content,field,kind] of cases){
    const {rows}=await db.query('select * from public.app_page_payload_violations($1::jsonb)',[JSON.stringify(content)]);
    assert.strictEqual(rows.length>0,true,field+' must be rejected');
    assert.strictEqual(rows[0].field,field,'expected '+field+' got '+rows[0].field);
    assert.strictEqual(rows[0].kind,kind,'expected kind '+kind+' got '+rows[0].kind);
  }
});

test('limits are measured in bytes, so Persian text is counted correctly',async()=>{
  const db=await bootstrap();
  const persian='گواهینامهٔ صلاحیت '.repeat(10);          // 190 characters
  await db.exec('update public.app_payload_contract set intro_bytes=\u0031 where id=1'.replace('\u0031','1'));
  const {rows}=await db.query('select * from public.app_page_payload_violations($1::jsonb)',
    [JSON.stringify({intro:persian,table:[''],tableRows:1,tableCols:1,certificates:'',contacts:['','','','','','','']})]);
  assert.strictEqual(rows[0].field,'intro');
  assert.strictEqual(Number(rows[0].bytes),Buffer.byteLength(persian,'utf8'));
  assert.ok(Buffer.byteLength(persian,'utf8')>persian.length,'Persian must cost more bytes than characters');
});

test('migration 02 saves with the shared validator, keeps ownership and versions',async()=>{
  const db=await bootstrap({applyNative:true});
  await asUser(db,OWNER);
  const payload=JSON.stringify({intro:'<p>سلام</p>',table:['<p>1</p>','<p>2</p>','<p>3</p>','<p>4</p>'],
    tableRows:2,tableCols:2,certificates:'<p>c</p>',contacts:['','','','','','',''],
    tableMeta:[{},{},{},{}],tableStyle:1,styleId:1,
    extraTables:[{rows:1,cols:1,hasHeaders:false,headers:[],cells:['<p>x</p>'],meta:[{}]}]});
  const first=await db.query('select * from public.app_save_page($1,$2,$3::jsonb,$4)',
    [OWNER,17,payload,0]);
  assert.strictEqual(first.rows[0].version,1);
  assert.strictEqual(first.rows[0].content.intro,'<p>سلام</p>');
  assert.ok(Array.isArray(first.rows[0].content.extraTables),'native extraTables accepted');

  const second=await db.query('select * from public.app_save_page($1,$2,$3::jsonb,$4)',[OWNER,17,payload,1]);
  assert.strictEqual(second.rows[0].version,2);

  await assert.rejects(db.query('select * from public.app_save_page($1,$2,$3::jsonb,$4)',[OWNER,17,payload,1]),
    e=>{assert.strictEqual(e.code,'40001');return true;},'stale base version must conflict');

  await assert.rejects(db.query('select * from public.app_save_page($1,$2,$3::jsonb,$4)',[OTHER,17,payload,2]),
    e=>{assert.strictEqual(e.code,'42501');return true;},'a foreign user must not save the page');
});

test('migration 02 rejects an oversized field with 22023 + the exact field name',async()=>{
  const db=await bootstrap({applyNative:true});
  await asUser(db,OWNER);
  await db.exec('update public.app_payload_contract set certificates_bytes=1000 where id=1');
  const payload=JSON.stringify({intro:'',table:[''],tableRows:1,tableCols:1,
    certificates:'<p>'+'x'.repeat(2000)+'</p>',contacts:['','','','','','','']});
  await assert.rejects(db.query('select * from public.app_save_page($1,$2,$3::jsonb,$4)',[OWNER,17,payload,0]),
    e=>{
      assert.strictEqual(e.code,'22023');
      assert.match(e.message,/APP_INVALID_PAGE_PAYLOAD/);
      assert.match(e.detail||'',/certificates: \d+ > 1000/);
      return true;
    });
});

test('migration 02 accepts the legacy marker transport as well (backward compatible)',async()=>{
  const db=await bootstrap({applyNative:true});
  await asUser(db,OWNER);
  const payload=JSON.stringify({intro:'',table:['<span title="appTableMeta1:e30="></span>'],tableRows:1,tableCols:1,
    certificates:'<p>c</p><span title="appPageMeta1:e30="></span>',contacts:['','','','','','','']});
  const {rows}=await db.query('select * from public.app_save_page($1,$2,$3::jsonb,$4)',[OWNER,17,payload,0]);
  assert.strictEqual(rows[0].version,1);
});

test('the rollback restores the previous definition verbatim',async()=>{
  const db=await bootstrap({applyNative:true});
  await db.exec(read('20261219_90_rollback_save_page.sql'));
  await assert.rejects(db.query('select * from public.app_save_page($1,$2,$3::jsonb,$4)',[OWNER,17,'{}',0]),
    e=>{assert.match(e.message,/LEGACY_DEPLOYED_SAVE_PAGE/);return true;});
  const {rows}=await db.query('select native_extras from public.app_payload_contract where id=1');
  assert.strictEqual(rows[0].native_extras,false);
});
