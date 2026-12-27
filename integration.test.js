'use strict';
const test=require('node:test');
const assert=require('node:assert');
const {makeWindow,createServer,makeDb,defaultLimits}=require('./env');

const OWNER='11111111-1111-4111-8111-111111111111';
const B=s=>Buffer.byteLength(s,'utf8');

function pagePayload(over={}){
  const base={
    intro:'<p>دربارهٔ شرکت</p>',
    table:['<p>ردیف ۱</p>','<p>۲</p>','<p>۳</p>','<p>۴</p>','<p>۵</p>','<p>۶</p>','<p>۷</p>','<p>۸</p>','<p>۹</p>'],
    tableRows:3,tableCols:3,
    tableMeta:Array.from({length:9},()=>({})),
    tableStyle:1,
    certificates:'<p>ISO 9001</p>',
    contacts:['<p>021</p>','','','','','','<p>نشانی</p>'],
    styleId:1
  };
  return {...base,...over};
}

async function boot({limits=defaultLimits(),contract=null,pagePayload:seed=pagePayload()}={}){
  const server=createServer({limits,contract});
  const w=makeWindow(server);
  const db=await makeDb(w);
  const views=[];
  const cloud=w.BookCloud.create({database:()=>Promise.resolve(db),onChange:v=>views.push(v)});
  await cloud.connect({id:OWNER,email:'owner@example.com',pageNumber:1},{},{});
  return {server,w,db,cloud,views,seed};
}

test('save → server ACK → reload returns identical content',async()=>{
  const {server,cloud,w}=await boot();
  const payload=pagePayload();
  const saved=await cloud.savePage(1,payload,0,null);
  assert.strictEqual(saved.state,'synced','a valid page must be acknowledged by the server');
  assert.strictEqual(server.pages.get(1).version,1);
  const loaded=await cloud.loadPage(1);
  assert.strictEqual(w.BookCloud.cleanPage(loaded).certificates,'<p>ISO 9001</p>');
});

test('22023 rejection is recovered by lossless field packing (no data loss)',async()=>{
  const longHtml='<p style="font-family: &quot;B Nazanin&quot;; font-size: 14pt;">'+'گواهینامهٔ صلاحیت '.repeat(3000)+'</p>';
  const limits={...defaultLimits(),certificates:20*1024};     // simulated strict server cap
  const {server,cloud,w}=await boot({limits});
  assert.ok(B(longHtml)>limits.certificates,'fixture must exceed the cap');
  const saved=await cloud.savePage(1,pagePayload({certificates:longHtml}),0,null);
  assert.strictEqual(saved.state,'synced','save must complete after automatic rescue');
  assert.ok(cloud.lastRescue&&cloud.lastRescue.recovered,'rescue must be recorded');
  assert.ok(cloud.lastRescue.packed.some(p=>p.field==='certificates'));
  const storedCertificates=server.pages.get(1).content.certificates;
  assert.ok(storedCertificates.includes('appFieldPack2:'),'the stored field must carry the envelope');
  const loaded=await cloud.loadPage(1);
  const expected=w.BookCloud.cleanHtml(longHtml);
  assert.strictEqual(w.BookCloud.cleanPage(loaded).certificates,expected,'content must be byte-identical after unpack');
});

test('a known contract violation is refused locally, names the field, and keeps the draft',async()=>{
  const {server,cloud,w}=await boot();
  // The client learns the database limits through app_page_contract; here the
  // database is stricter than a 3×3 grid, so the preflight must refuse it.
  w.BookCloud.bindContract({version:2,limits:{...defaultLimits(),cells:4}});
  const saved=await cloud.savePage(1,pagePayload(),0,null);
  assert.notStrictEqual(saved.state,'synced');
  assert.ok(['validation','pending'].includes(saved.state));
  assert.strictEqual(server.pages.size,0,'nothing may be written when the contract fails');
  const report=cloud.lastServerError;
  assert.ok(report&&report.fieldReport,'a field report must accompany the failure');
  assert.ok(report.violations&&report.violations.some(v=>v.field==='table'),
    'the violating field must be named: '+JSON.stringify(report.violations));
  const queued=await cloud.entry('page:'+OWNER+':1');
  assert.ok(queued&&queued.state==='pending','the draft must stay in the outbox');
});

test('an unknown server-side rejection still produces a field report and preserved draft',async()=>{
  const limits={...defaultLimits(),cells:4};      // server is stricter than the client's default
  const {server,cloud}=await boot({limits});
  const saved=await cloud.savePage(1,pagePayload(),0,null);
  assert.strictEqual(saved.error,'validation');
  assert.strictEqual(server.pages.size,0);
  const report=cloud.lastServerError;
  assert.ok(report&&report.fieldReport&&report.fieldReport.top.length,'top fields must be reported');
  assert.strictEqual(report.code,'22023');
  assert.ok(await cloud.entry('page:'+OWNER+':1'),'draft kept');
});

test('a server detail naming a field is parsed into an exact violation',async()=>{
  const {cloud,w}=await boot();
  const parsed=w.BookCloud.parseServerFieldHint({code:'22023',details:'certificates: 612345 > 524288',hint:null,message:'APP_INVALID_PAGE_PAYLOAD'});
  assert.strictEqual(JSON.stringify(parsed),JSON.stringify([{field:'certificates',bytes:612345,limit:524288,kind:'bytes'}]));
});

test('version conflict is surfaced as a conflict, never overwritten',async()=>{
  const {server,cloud}=await boot();
  server.setPage(1,{intro:'<p>server</p>',table:['','','','','','','','',''],tableRows:3,tableCols:3,certificates:'',contacts:['','','','','','','']},7);
  const saved=await cloud.savePage(1,pagePayload({intro:'<p>mine</p>'}),6,null);
  assert.strictEqual(saved.state,'conflict');
  assert.strictEqual(server.pages.get(1).version,7,'server row must be untouched');
  assert.ok(server.pages.get(1).content.intro.includes('server'));
});

test('network failure queues the draft and retry publishes it',async()=>{
  const {server,cloud}=await boot();
  server.failNext='network';
  const failed=await cloud.savePage(1,pagePayload(),0,null);
  assert.notStrictEqual(failed.state,'synced');
  assert.ok(await cloud.entry('page:'+OWNER+':1'),'draft must be queued');
  await cloud.retry();
  const entry=await cloud.entry('page:'+OWNER+':1');
  assert.ok(!entry||entry.state!=='pending','draft must be published after retry');
  assert.strictEqual(server.pages.get(1).version,1);
});

test('Persian/RTL and emoji text survives save and reload byte for byte',async()=>{
  const text='متنِ فارسی با نیم‌فاصله، اعرابِ كاملة، و ایموجی 🎉🙂 و انگلیسی ABC';
  const {cloud,w}=await boot();
  const saved=await cloud.savePage(1,pagePayload({intro:'<p dir="rtl">'+text+'</p>'}),0,null);
  assert.strictEqual(saved.state,'synced');
  const loaded=await cloud.loadPage(1);
  const intro=w.BookCloud.cleanPage(loaded).intro;
  const textContent=w.eval(`(function(h){const d=document.createElement('div');d.innerHTML=h;return d.textContent})(${JSON.stringify(intro)})`);
  assert.strictEqual(textContent,text);
});

test('extra tables, contact extras, postal code and telefax round-trip through the legacy transport',async()=>{
  const {cloud,w}=await boot();
  const payload=pagePayload({
    contacts:['<p>021</p>','','','','','','<p>نشانی</p>','<p>1234567890</p>','<p>telefax</p>'],
    contactExtras:[['<p>+98 21 000</p>'],['<p>fax</p>'],['<p>mail@example.com</p>'],['<p>site</p>'],['<p>insta</p>'],['<p>linkedin</p>'],[],['<p>کد پستی اضافی</p>'],[]],
    extraTables:[{rows:2,cols:2,hasHeaders:true,headers:['<p>a</p>','<p>b</p>'],cells:['<p>1</p>','<p>2</p>','<p>3</p>','<p>4</p>'],meta:[{},{},{},{}]}]
  });
  const saved=await cloud.savePage(1,payload,0,null);
  assert.strictEqual(saved.state,'synced');
  const loaded=w.BookCloud.cleanPage(await cloud.loadPage(1));
  assert.strictEqual(loaded.extraTables.length,1);
  assert.strictEqual(JSON.stringify(loaded.extraTables[0].cells),JSON.stringify(['<p>1</p>','<p>2</p>','<p>3</p>','<p>4</p>']));
  assert.ok(loaded.contacts[7].includes('1234567890'),'postal code must survive');
  assert.ok(loaded.contacts[8].includes('telefax'),'telefax must survive');
  assert.strictEqual(JSON.stringify(loaded.contactExtras[1]),JSON.stringify(['<p>fax</p>']));
  assert.strictEqual(JSON.stringify(loaded.contactExtras[7]),JSON.stringify(['<p>کد پستی اضافی</p>']));
});

test('native extra-table transport is used once the database advertises it',async()=>{
  const contract={version:2,nativeExtras:true,limits:{...defaultLimits()}};
  const {server,cloud}=await boot({contract});
  const payload=pagePayload({extraTables:[{rows:1,cols:1,hasHeaders:false,headers:[],cells:['<p>x</p>'],meta:[{}]}]});
  const saved=await cloud.savePage(1,payload,0,null);
  assert.strictEqual(saved.state,'synced');
  const stored=server.pages.get(1).content;
  assert.ok(Array.isArray(stored.extraTables),'the native key must be used');
  assert.ok(!stored.certificates.includes('appExtraTables1:'),'no marker packing in native mode');
  assert.ok('tableMeta' in stored&&'styleId' in stored,'presentation metadata travels natively');
});

test('profile save reports pending after a network error and synced only after the server ACK',async()=>{
  const {server,cloud}=await boot();
  server.failNext='network';
  const profile={fullname:'نام تازه',role:'',phone:'',bio:'',photo:'',profileTags:[]};
  const failed=await cloud.saveProfile(profile,0,null);
  assert.strictEqual(failed.state,'pending','a missing RPC ACK must never be reported as synced');
  assert.ok(await cloud.entry('profile:'+OWNER),'failed profile draft must remain queued');
  await cloud.retry();
  const entry=await cloud.entry('profile:'+OWNER);
  assert.ok(!entry||entry.state!=='pending','profile draft should publish on retry');
  assert.strictEqual(server.profiles.get(OWNER).version,1);
});

test('a draft stuck as "validation" by the previous client is retried and published',async()=>{
  const strict={...defaultLimits(),certificates:20*1024};
  const server=createServer({limits:strict});
  const w=makeWindow(server);
  const db=await makeDb(w);
  // Seed the outbox exactly as the old client left it: oversized certificates,
  // parked with error='validation' and therefore never retried automatically.
  const big='<p>'+'گواهینامه '.repeat(4000)+'</p>';
  const entry={key:`page:${OWNER}:1`,kind:'page',ownerId:OWNER,pageId:1,writerId:'legacy-writer',
    payload:{intro:'',table:['<br>'],tableRows:1,tableCols:1,tableMeta:[{}],tableStyle:1,
      certificates:big,contacts:['','','','','','',''],styleId:1},
    baseVersion:0,state:'pending',error:'validation',localId:'legacy-local',ancestors:[],queuedAt:new Date().toISOString(),attempts:3};
  await new Promise((resolve,reject)=>{
    const tx=db.transaction('cloud_queue','readwrite');
    tx.objectStore('cloud_queue').put(entry);
    tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
  });
  const cloud=w.BookCloud.create({database:()=>Promise.resolve(db),onChange:()=>{}});
  await cloud.connect({id:OWNER,email:'owner@example.com',pageNumber:1},{},{});
  await cloud.flush({force:true});
  const left=await cloud.entry(`page:${OWNER}:1`);
  assert.ok(!left,'the stuck draft must leave the outbox once published');
  assert.strictEqual(server.pages.get(1).version,1,'the draft must reach the server');
  const loaded=w.BookCloud.cleanPage(await cloud.loadPage(1));
  assert.strictEqual(w.BookCloud.cleanHtml(big),loaded.certificates,'no content may be lost');
});
