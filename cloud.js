/* Capability Book — Supabase content sync, schema v2 (automatic page ownership).
   Only the public Publishable Key in supabase.js is used. Never add a Secret here. */
(()=>{'use strict';
const QUEUE='cloud_queue',META='cloud_meta',PAGES='richTexts';
const PAGE_LIMIT=4*1024*1024,PROFILE_LIMIT=12*1024*1024;

/* ─────────────────────────────────────────────────────────────────────────────
   PAYLOAD CONTRACT (single source of truth, mirrored by SQL app_page_contract())
   The deployed app_save_page validates `p_content` field by field and raises
   SQLSTATE 22023 / APP_INVALID_PAGE_PAYLOAD when one field is structurally or
   dimensionally unacceptable. The browser used to know only a 4 MiB total cap,
   so a page that the editor happily accepts could be rejected by the server
   with no indication of the offending field. Every outbound payload is now
   measured against these limits before it is sent, and an over-budget field is
   losslessly packed (appFieldPack2 envelope) instead of being refused.
   ────────────────────────────────────────────────────────────────────────────*/
const PAGE_CONTRACT=Object.freeze({
  version:2,
  nativeExtras:false,
  limits:Object.freeze({
    page:PAGE_LIMIT,          // whole JSON document
    intro:512*1024,
    certificates:1024*1024,
    contact:192*1024,         // one contact rich-text box
    cell:96*1024,             // one table cell
    cells:25000,              // tableRows * tableCols
    extraTables:100
  })
});
/* Learned from the database (app_page_contract RPC) when available. */
let contract=Object.freeze({...PAGE_CONTRACT,limits:{...PAGE_CONTRACT.limits}});
const contractLimits=()=>contract.limits||PAGE_CONTRACT.limits;
function bindContract(raw){
  if(!raw||typeof raw!=='object')return contract;
  const limits={...PAGE_CONTRACT.limits};
  const source=raw.limits&&typeof raw.limits==='object'?raw.limits:raw;
  for(const key of Object.keys(limits)){
    const value=Number(source?.[key]);
    if(Number.isFinite(value)&&value>0)limits[key]=value;
  }
  limits.page=Math.min(limits.page,PAGE_LIMIT);
  contract=Object.freeze({
    version:Number(raw.version)||2,
    nativeExtras:sanitizerReady()&&raw.nativeExtras===true,
    limits:Object.freeze(limits)
  });
  return contract;
}

/* ── lossless, synchronous codec used to shrink an over-budget field ── */
/* appFieldPack2 codec — deterministic, synchronous, lossless LZSS for UTF-16 safe text.
   Wire format (base64 of): [0x00 varint len  literal bytes...] | [0x01 varint (len-4) varint dist]
   Window 32768, minimum match 4, maximum match 259. */
function APPCRC32(str){
  let table=APPCRC32.table;
  if(!table){
    table=APPCRC32.table=new Int32Array(256);
    for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;table[n]=c;}
  }
  const bytes=typeof str==='string'?new TextEncoder().encode(str):str;
  let crc=-1;
  for(let i=0;i<bytes.length;i++)crc=(crc>>>8)^table[(crc^bytes[i])&0xFF];
  return ((crc^-1)>>>0);
}
const LZMIN=4,LZMAX=259,LZWIN=32768;
function lzEncode(text){
  const src=new TextEncoder().encode(text),n=src.length;
  const out=[];
  const putVar=v=>{while(v>=0x80){out.push((v&0x7F)|0x80);v>>>=7;}out.push(v&0x7F);};
  const head=new Map();const prev=new Int32Array(n).fill(-1);
  const hash=(i)=>(src[i]<<16)|(src[i+1]<<8)|src[i+2];
  let litStart=0,i=0;
  const flushLit=(end)=>{if(end>litStart){out.push(0);putVar(end-litStart);for(let k=litStart;k<end;k++)out.push(src[k]);}};
  while(i<n){
    let bestLen=0,bestDist=0;
    if(i+LZMIN<=n){
      const h=hash(i);
      let cand=head.get(h)??-1,tries=0;
      while(cand>=0&&tries++<64){
        const dist=i-cand;
        if(dist>LZWIN)break;
        let len=0,max=Math.min(LZMAX,n-i);
        while(len<max&&src[cand+len]===src[i+len])len++;
        if(len>bestLen){bestLen=len;bestDist=dist;if(len===max)break;}
        cand=prev[cand];
      }
    }
    if(bestLen>=LZMIN){
      flushLit(i);
      out.push(1);putVar(bestLen-LZMIN);putVar(bestDist-1);
      const end=i+bestLen;
      for(let k=i;k<end;k++){if(k+LZMIN<=n){const h=hash(k);prev[k]=head.get(h)??-1;head.set(h,k);}}
      i=end;litStart=i;
    }else{
      if(i+LZMIN<=n){const h=hash(i);prev[i]=head.get(h)??-1;head.set(h,i);}
      i++;
    }
  }
  flushLit(n);
  let binary='';
  for(let k=0;k<out.length;k+=0x8000)binary+=String.fromCharCode.apply(null,out.slice(k,k+0x8000));
  return btoa(binary);
}
function lzDecode(b64){
  const binary=atob(String(b64||''));
  const src=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)src[i]=binary.charCodeAt(i);
  const out=[];let p=0;
  const readVar=()=>{let v=0,shift=0,b;do{if(p>=src.length)throw new Error('lz:truncated');b=src[p++];v|=(b&0x7F)<<shift;shift+=7;if(shift>28)throw new Error('lz:varint');}while(b&0x80);return v>>>0;};
  while(p<src.length){
    const op=src[p++];
    if(op===0){
      const len=readVar();
      if(p+len>src.length)throw new Error('lz:literal-overrun');
      for(let k=0;k<len;k++)out.push(src[p++]);
    }else if(op===1){
      const len=readVar()+LZMIN,dist=readVar()+1;
      if(dist>out.length)throw new Error('lz:distance');
      const start=out.length-dist;
      for(let k=0;k<len;k++)out.push(out[start+k]);
    }else throw new Error('lz:opcode');
  }
  return new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(out));
}

const FIELD_PACK_MARK='appFieldPack2:';
const packUnavailable=value=>typeof value!=='string'||!value;
function packFieldHtml(html){
  if(packUnavailable(html))return null;
  let data=null;
  try{data=lzEncode(html);}catch(_){return null;}
  // Never write an envelope that cannot be decoded back to the exact original.
  try{if(lzDecode(data)!==html)return null;}catch(_){return null;}
  const envelope=`<span title="${FIELD_PACK_MARK}${bytes(html)}:${APPCRC32(html)}:${data}" aria-hidden="true"></span>`;
  return envelope.length<bytes(html)?envelope:null;
}
function parseHtmlContainer(html){
  const raw=String(html??'');
  if(typeof DOMParser==='function'){
    try{
      const doc=new DOMParser().parseFromString('<!doctype html><html><body>'+raw+'</body></html>','text/html');
      if(doc?.body)return doc.body;
    }catch(_){}
  }
  const box=document.createElement('div');
  box.innerHTML=raw;
  return box;
}
function unpackFieldHtml(html){
  let current=String(html??'');
  if(!current.includes(FIELD_PACK_MARK))return current;
  // Loop up to 5 passes so nested envelopes (e.g. rescue + budget pack) expand fully.
  for(let pass=0;pass<5&&current.includes(FIELD_PACK_MARK);pass++){
    let box;
    try{box=parseHtmlContainer(current);}catch(_){return current;}
    let expanded=0;
    for(const node of [...box.querySelectorAll('span')]){
      if(!node||node.tagName!=='SPAN'||node.querySelector('*'))continue;
      const title=String(node.getAttribute('title')||'');
      if(!title.startsWith(FIELD_PACK_MARK))continue;
      const raw=title.slice(FIELD_PACK_MARK.length);
      const first=raw.indexOf(':'),second=raw.indexOf(':',first+1);
      if(first<0||second<0)continue;
      const length=Number(raw.slice(0,first)),crc=Number(raw.slice(first+1,second));
      let text=null;
      try{text=lzDecode(raw.slice(second+1));}catch(_){text=null;}
      if(text===null||bytes(text)!==length||APPCRC32(text)!==crc)continue; // leave intact, never guess
      const holder=parseHtmlContainer(text);
      node.replaceWith(...holder.childNodes);
      expanded++;
    }
    if(!expanded)break;
    current=box.innerHTML;
  }
  return current;
}
/* When the database reports which field it refused (the diagnostic format used
   by supabase/migrations), turn it into the same violation objects the local
   preflight produces, so the UI always names the field. */
function parseServerFieldHint(error){
  const text=[error?.details,error?.hint,error?.message].filter(v=>typeof v==='string').join('\n');
  if(!text)return [];
  const out=[];
  const pattern=/([a-zA-Z_][a-zA-Z0-9_]*(?:\[\d+\])*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)?)\s*(?:=|:)?\s*(\d+)\s*(?:>|exceeds|بیشتر از|larger than)\s*(\d+)/g;
  let match;
  while((match=pattern.exec(text))){
    const bytes=Number(match[2]),limit=Number(match[3]);
    if(Number.isFinite(bytes)&&Number.isFinite(limit)&&bytes>limit)out.push({field:match[1],bytes,limit,kind:'bytes'});
  }
  return out;
}
/* Per-field measurements of the exact object handed to the RPC. */
function measurePagePayload(payload){
  const fields=[];
  const push=(name,value)=>{const size=value==null?0:bytes(String(value));fields.push({field:name,bytes:size});};
  push('intro',payload?.intro);
  push('certificates',payload?.certificates);
  const contacts=Array.isArray(payload?.contacts)?payload.contacts:[];
  contacts.forEach((value,index)=>push(`contacts[${index}]`,value));
  const table=Array.isArray(payload?.table)?payload.table:[];
  table.forEach((value,index)=>push(`table[${index}]`,value));
  const extras=payload?.extraTables;
  if(Array.isArray(extras))extras.forEach((table,i)=>{
    (table?.headers||[]).forEach((value,j)=>push(`extraTables[${i}].headers[${j}]`,value));
    (table?.cells||[]).forEach((value,j)=>push(`extraTables[${i}].cells[${j}]`,value));
  });
  const contactExtras=payload?.contactExtras;
  if(Array.isArray(contactExtras))contactExtras.forEach((list,i)=>(list||[]).forEach((value,j)=>push(`contactExtras[${i}][${j}]`,value)));
  fields.sort((a,b)=>b.bytes-a.bytes);
  return {fields,total:bytes(JSON.stringify(payload||{})),limits:contractLimits()};
}
/* Enforce the contract: pack over-budget fields, then report what still fails. */
function enforceFieldBudget(payload){
  const limits=contractLimits(),packed=[],violations=[];
  const limitFor=limitForField;
  const handle=(name,get,set)=>{
    const value=get();
    if(typeof value!=='string')return;
    const limit=limitFor(name);
    if(!limit||bytes(value)<=limit)return;
    const envelope=packFieldHtml(value);
    if(envelope&&bytes(envelope)<=limit){set(envelope);packed.push({field:name,before:bytes(value),after:bytes(envelope)});}
  };
  const root=[
    ['intro',v=>payload.intro,(v)=>payload.intro=v],
    ['certificates',v=>payload.certificates,(v)=>payload.certificates=v]
  ];
  for(const [name,get,set] of root)handle(name,get,set);
  if(Array.isArray(payload.contacts))payload.contacts.forEach((value,index)=>handle(`contacts[${index}]`,()=>payload.contacts[index],v=>payload.contacts[index]=v));
  if(Array.isArray(payload.table))payload.table.forEach((value,index)=>handle(`table[${index}]`,()=>payload.table[index],v=>payload.table[index]=v));
  if(Array.isArray(payload.extraTables))payload.extraTables.forEach((t,i)=>{
    if(Array.isArray(t?.headers))t.headers.forEach((value,j)=>handle(`extraTables[${i}].headers[${j}]`,()=>t.headers[j],v=>t.headers[j]=v));
    if(Array.isArray(t?.cells))t.cells.forEach((value,j)=>handle(`extraTables[${i}].cells[${j}]`,()=>t.cells[j],v=>t.cells[j]=v));
  });
  if(Array.isArray(payload.contactExtras))payload.contactExtras.forEach((list,i)=>{
    if(!Array.isArray(list))return;
    list.forEach((value,j)=>handle(`contactExtras[${i}][${j}]`,()=>list[j],v=>list[j]=v));
  });
  const report=measurePagePayload(payload);
  for(const item of report.fields){
    const limit=limitFor(item.field);
    if(limit&&item.bytes>limit)violations.push({field:item.field,bytes:item.bytes,limit});
  }
  if(Number(payload?.tableRows)*Number(payload?.tableCols)>limits.cells)
    violations.push({field:'table',bytes:Number(payload.tableRows)*Number(payload.tableCols),limit:limits.cells,kind:'cells'});
  if(report.total>limits.page)violations.push({field:'page',bytes:report.total,limit:limits.page,kind:'total'});
  return {packed,violations,report};
}
function limitForField(name){
  const limits=contractLimits();
  if(name==='intro')return limits.intro;
  if(name==='certificates')return limits.certificates;
  if(name.startsWith('contacts['))return limits.contact;
  return limits.cell;
}
const sanitizerReady=()=>!!window.DOMPurify?.isSupported;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const copy=o=>o==null?o:JSON.parse(JSON.stringify(o));
const uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const bytes=s=>new TextEncoder().encode(s).byteLength;
const fail=(code,message)=>Object.assign(new Error(message||code),{code});
const integer=(v,min,max,fallback)=>Number.isInteger(Number(v))&&Number(v)>=min&&Number(v)<=max?Number(v):fallback;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const chooseEntry=(disk,memory)=>memory?.durable===false&&(!disk||Date.parse(memory.queuedAt)>=Date.parse(disk.queuedAt))?memory:disk||null;
// Compatibility transport: older app_save_page validators accept the legacy
// seven-string `contacts` field but reject a new top-level `contactExtras` key.
// Pack extra rich contact boxes into an inert, sanitized title marker inside the
// existing contact HTML; unpack it again as soon as a page is read.
const CONTACT_EXTRAS_MARK='appContactExtras1:';
function encodeUtf8Base64(value){
  const bytes=new TextEncoder().encode(String(value||''));let binary='';
  for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
  return btoa(binary);
}
function decodeUtf8Base64(value){
  const binary=atob(String(value||'')),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}
function isContactExtrasMarker(node){
  return !!node&&node.nodeType===1&&node.tagName==='SPAN'&&!node.querySelector('*')&&!String(node.textContent||'').trim()
    &&String(node.getAttribute('title')||'').startsWith(CONTACT_EXTRAS_MARK);
}
function extractContactExtras(html){
  const box=parseHtmlContainer(html);let extras=[];
  [...box.querySelectorAll('span')].forEach(node=>{
    if(!isContactExtrasMarker(node))return;
    try{
      const raw=String(node.getAttribute('title')||'').slice(CONTACT_EXTRAS_MARK.length);
      const parsed=JSON.parse(decodeUtf8Base64(raw));
      if(Array.isArray(parsed))for(const value of parsed){if(extras.length>=50)break;if(typeof value==='string')extras.push(value);}
    }catch(_){}
    node.remove();
  });
  return {html:box.innerHTML,extras};
}
function contactHtmlWithExtras(html,extras){
  const box=parseHtmlContainer(html);
  [...box.querySelectorAll('span')].forEach(node=>{if(isContactExtrasMarker(node))node.remove();});
  if(Array.isArray(extras)&&extras.length){
    const marker=document.createElement('span');
    marker.setAttribute('title',CONTACT_EXTRAS_MARK+encodeUtf8Base64(JSON.stringify(extras)));
    marker.setAttribute('aria-hidden','true');box.appendChild(marker);
  }
  return box.innerHTML;
}
// The legacy server accepts exactly seven contact strings. Store the eighth
// contact (postal code and its optional extra boxes) in an inert marker inside
// the address string, without changing the existing indices or server schema.
const POSTAL_MARK='appPostalContact1:';
function postalMarker(node){
  return !!node&&node.tagName==='SPAN'&&!node.querySelector('*')&&!String(node.textContent||'').trim()
    &&String(node.getAttribute('title')||'').startsWith(POSTAL_MARK);
}
function extractPostalContact(html){
  const box=parseHtmlContainer(html);
  let postal=null;
  for(const node of box.querySelectorAll('span')){
    if(!postalMarker(node))continue;
    try{
      const raw=String(node.getAttribute('title')||'').slice(POSTAL_MARK.length);
      const parsed=JSON.parse(decodeUtf8Base64(raw));
      if(parsed&&typeof parsed==='object'&&typeof parsed.html==='string')
        postal={html:parsed.html,extras:Array.isArray(parsed.extras)?parsed.extras:[]};
    }catch(_){}
    node.remove();
  }
  return {html:box.innerHTML,postal};
}
function addressWithPostal(html,postal,extras){
  const box=parseHtmlContainer(html);
  for(const node of box.querySelectorAll('span'))if(postalMarker(node))node.remove();
  if(postal||(Array.isArray(extras)&&extras.length)){
    const marker=document.createElement('span');
    marker.setAttribute('title',POSTAL_MARK+encodeUtf8Base64(JSON.stringify({html:postal||'',extras:extras||[]})));
    marker.setAttribute('aria-hidden','true');box.appendChild(marker);
  }
  return box.innerHTML;
}
// A ninth contact, telefax, is transported separately in the address field.
// The original seven server indices and the existing postal marker stay intact.
const TELEFAX_MARK='appTelefaxContact1:';
function isTelefaxMarker(node){
  return !!node&&node.tagName==='SPAN'&&!node.querySelector('*')&&!String(node.textContent||'').trim()
    &&String(node.getAttribute('title')||'').startsWith(TELEFAX_MARK);
}
function extractTelefaxContact(html){
  const box=parseHtmlContainer(html);let telefax=null;
  for(const node of box.querySelectorAll('span')){
    if(!isTelefaxMarker(node))continue;
    try{
      const parsed=JSON.parse(decodeUtf8Base64(String(node.getAttribute('title')||'').slice(TELEFAX_MARK.length)));
      if(parsed&&typeof parsed==='object'&&typeof parsed.html==='string')telefax={html:parsed.html,extras:Array.isArray(parsed.extras)?parsed.extras:[]};
    }catch(_){}
    node.remove();
  }
  return {html:box.innerHTML,telefax};
}
function addressWithTelefax(html,telefax,extras){
  const box=parseHtmlContainer(html);
  for(const node of box.querySelectorAll('span'))if(isTelefaxMarker(node))node.remove();
  if(telefax||(Array.isArray(extras)&&extras.length)){
    const marker=document.createElement('span');
    marker.setAttribute('title',TELEFAX_MARK+encodeUtf8Base64(JSON.stringify({html:telefax||'',extras:extras||[]})));
    marker.setAttribute('aria-hidden','true');box.appendChild(marker);
  }
  return box.innerHTML;
}
// Extra contacts: WhatsApp (9), Telegram (10), and Mobile (11).
// Transported in inert title markers inside contacts[6] so both legacy (7 slots)
// and deployed native (7..9 slots) app_save_page validators accept them without
// requiring any breaking database migration.
const WHATSAPP_MARK='appWhatsappContact1:';
const TELEGRAM_MARK='appTelegramContact1:';
const MOBILE_MARK='appMobileContact1:';
function isTaggedContactMarker(node,mark){
  return !!node&&node.tagName==='SPAN'&&!node.querySelector('*')&&!String(node.textContent||'').trim()
    &&String(node.getAttribute('title')||'').startsWith(mark);
}
function extractTaggedContact(html,mark){
  const box=parseHtmlContainer(html);let data=null;
  for(const node of box.querySelectorAll('span')){
    if(!isTaggedContactMarker(node,mark))continue;
    try{
      const parsed=JSON.parse(decodeUtf8Base64(String(node.getAttribute('title')||'').slice(mark.length)));
      if(parsed&&typeof parsed==='object'&&typeof parsed.html==='string')data={html:parsed.html,extras:Array.isArray(parsed.extras)?parsed.extras:[]};
    }catch(_){}
    node.remove();
  }
  return {html:box.innerHTML,data};
}
function addressWithTaggedContact(html,mark,value,extras){
  const box=parseHtmlContainer(html);
  for(const node of box.querySelectorAll('span'))if(isTaggedContactMarker(node,mark))node.remove();
  if(value||(Array.isArray(extras)&&extras.length)){
    const marker=document.createElement('span');
    marker.setAttribute('title',mark+encodeUtf8Base64(JSON.stringify({html:value||'',extras:extras||[]})));
    marker.setAttribute('aria-hidden','true');box.appendChild(marker);
  }
  return box.innerHTML;
}
// Extra tables hit the same legacy-validator wall as contactExtras: a new
// top-level `extraTables` key is rejected, so the whole array is packed into
// an inert title marker inside the certificates HTML and unpacked by
// cleanPage() as soon as a page is read. Without this, any page containing an
// extra table fails to save («سرور مقدار یا اندازهٔ یک فیلد را نپذیرفت»).
const EXTRA_TABLES_MARK='appExtraTables1:';
function isExtraTablesMarker(node){
  return !!node&&node.nodeType===1&&node.tagName==='SPAN'&&!node.querySelector('*')&&!String(node.textContent||'').trim()
    &&String(node.getAttribute('title')||'').startsWith(EXTRA_TABLES_MARK);
}
function extractExtraTables(html){
  const source=String(html||'');
  if(!source.includes(EXTRA_TABLES_MARK))return {html:source,tables:null};
  const box=parseHtmlContainer(source);let tables=null;
  [...box.querySelectorAll('span')].forEach(node=>{
    if(!isExtraTablesMarker(node))return;
    try{
      const parsed=JSON.parse(decodeUtf8Base64(String(node.getAttribute('title')||'').slice(EXTRA_TABLES_MARK.length)));
      if(Array.isArray(parsed)&&parsed.length&&!tables)tables=parsed;
    }catch(_){}
    node.remove();
  });
  return {html:box.innerHTML,tables};
}
function certificatesWithExtraTables(html,tables){
  const box=parseHtmlContainer(html||'<br>');
  [...box.querySelectorAll('span')].forEach(node=>{if(isExtraTablesMarker(node))node.remove();});
  if(Array.isArray(tables)&&tables.length){
    const marker=document.createElement('span');
    marker.setAttribute('title',EXTRA_TABLES_MARK+encodeUtf8Base64(JSON.stringify(tables)));
    marker.setAttribute('aria-hidden','true');box.appendChild(marker);
  }
  return box.innerHTML||'<br>';
}
// Older deployed app_save_page RPCs use a strict allow-list for the six legacy
// page fields. Keep newer presentation metadata out of the JSON object's
// top-level keys, but round-trip it inside an inert title marker in certificates.
const PAGE_META_MARK='appPageMeta1:';
function extractPageMeta(html){
  const box=parseHtmlContainer(html);let meta=null;
  [...box.querySelectorAll('span')].forEach(node=>{
    if(node.tagName!=='SPAN'||node.querySelector('*')||String(node.textContent||'').trim()||!String(node.getAttribute('title')||'').startsWith(PAGE_META_MARK))return;
    try{const parsed=JSON.parse(decodeUtf8Base64(String(node.getAttribute('title')||'').slice(PAGE_META_MARK.length)));if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))meta=parsed;}catch(_){}
    node.remove();
  });
  return {html:box.innerHTML,meta};
}
function certificatesWithPageMeta(html,meta){
  const box=parseHtmlContainer(html||'<br>');
  [...box.querySelectorAll('span')].forEach(node=>{if(node.tagName==='SPAN'&&!node.querySelector('*')&&!String(node.textContent||'').trim()&&String(node.getAttribute('title')||'').startsWith(PAGE_META_MARK))node.remove();});
  const marker=document.createElement('span');
  marker.setAttribute('title',PAGE_META_MARK+encodeUtf8Base64(JSON.stringify(meta||{})));
  marker.setAttribute('aria-hidden','true');box.appendChild(marker);
  return box.innerHTML||'<br>';
}
const CONTRACT_CACHE='cloud_contract';
function readContractCache(){
  try{
    const raw=localStorage.getItem(CONTRACT_CACHE);
    if(!raw)return null;
    const parsed=JSON.parse(raw);
    if(!parsed||!parsed.value)return null;
    if(Date.now()-Number(parsed.at||0)>7*24*3600*1000)return null;
    return parsed.value;
  }catch(_){return null;}
}
function writeContractCache(value){
  try{localStorage.setItem(CONTRACT_CACHE,JSON.stringify({at:Date.now(),value}));}catch(_){}
}
function serverPageContent(page,{enforce=true}={}){
  const content={...page},extras=Array.isArray(content.contactExtras)?content.contactExtras:[];
  const postal=content.contacts?.[7]||'',telefax=content.contacts?.[8]||'';
  const whatsapp=content.contacts?.[9]||'',telegram=content.contacts?.[10]||'',mobile=content.contacts?.[11]||'';
  const baseCore={
    intro:String(content.intro || ''),
    table:Array.isArray(content.table) ? content.table : [],
    tableRows:Number(content.tableRows),
    tableCols:Number(content.tableCols),
    certificates:String(content.certificates || '<br>')
  };
  const tables=Array.isArray(content.extraTables)?content.extraTables:[];
  const meta={
    tableMeta:Array.isArray(content.tableMeta)?content.tableMeta:[],
    tableStyle:Number(content.tableStyle)||1,
    styleId:Number(content.styleId)||1
  };
  let result;
  if(contract.nativeExtras){
    // Native contract (migration 02): no marker packing for extraTables,
    // contactExtras[0..8], postal (contacts[7]) or telefax (contacts[8]).
    // WhatsApp (9), Telegram (10) and Mobile (11) travel in inert markers inside
    // contacts[6] so existing 7..9-slot server validators accept them seamlessly.
    const nativeContacts=Array.from({length:7},(_,i)=>String(content.contacts?.[i]||''));
    nativeContacts[6]=addressWithTaggedContact(nativeContacts[6],WHATSAPP_MARK,whatsapp,extras[9]||[]);
    nativeContacts[6]=addressWithTaggedContact(nativeContacts[6],TELEGRAM_MARK,telegram,extras[10]||[]);
    nativeContacts[6]=addressWithTaggedContact(nativeContacts[6],MOBILE_MARK,mobile,extras[11]||[]);
    if(postal||telefax){nativeContacts.push(String(postal||''));if(telefax)nativeContacts.push(String(telefax||''));}
    result={...baseCore,contacts:nativeContacts,...meta};
    if(tables.length)result.extraTables=tables;
    if(extras.slice(0,9).some(list=>Array.isArray(list)&&list.length))result.contactExtras=extras.slice(0,9).map(list=>Array.isArray(list)?list.slice(0,50).map(v=>String(v||'')):[]);
  }else{
    // Legacy contract: only the six original keys are accepted, so postal,
    // telefax, whatsapp, telegram, mobile, contactExtras, presentation metadata
    // and extra tables travel in inert markers.
    const contacts=Array.from({length:7},(_,i)=>contactHtmlWithExtras(content.contacts?.[i]||'',extras[i]||[]));
    contacts[6]=addressWithPostal(contacts[6],postal,extras[7]||[]);
    contacts[6]=addressWithTelefax(contacts[6],telefax,extras[8]||[]);
    contacts[6]=addressWithTaggedContact(contacts[6],WHATSAPP_MARK,whatsapp,extras[9]||[]);
    contacts[6]=addressWithTaggedContact(contacts[6],TELEGRAM_MARK,telegram,extras[10]||[]);
    contacts[6]=addressWithTaggedContact(contacts[6],MOBILE_MARK,mobile,extras[11]||[]);
    const withTables=tables.length?certificatesWithExtraTables(baseCore.certificates,tables):baseCore.certificates;
    result={...baseCore,contacts,certificates:certificatesWithPageMeta(withTables,meta)};
  }
  // Measure against the contract before spending a 60 s RPC round-trip: any
  // field over budget is losslessly packed, and anything still over budget is
  // reported as the exact field (never as a generic failure).
  const budget=enforceFieldBudget(result);
  if(enforce&&budget.violations.length){
    const error=fail('payload_field_too_large','APP_INVALID_PAGE_PAYLOAD');
    error.violations=budget.violations;
    error.report=budget.report;
    error.packed=budget.packed;
    throw error;
  }
  return result;
}
/* Deterministic rescue used only after the server rejects a payload: every
   field above `threshold` bytes is packed losslessly (verified round-trip), so
   a legitimate large document is stored instead of being refused. */
function rescuePagePayload(page,threshold=48*1024){
  const out=copy(page||{}),packed=[];
  const attempt=(name,get,set)=>{
    const value=get();
    if(typeof value!=='string'||bytes(value)<threshold)return;
    const envelope=packFieldHtml(value);
    if(!envelope)return;
    set(envelope);
    packed.push({field:name,before:bytes(value),after:bytes(envelope)});
  };
  attempt('intro',()=>out.intro,value=>out.intro=value);
  attempt('certificates',()=>out.certificates,value=>out.certificates=value);
  if(Array.isArray(out.contacts))out.contacts.forEach((value,index)=>attempt(`contacts[${index}]`,()=>out.contacts[index],next=>out.contacts[index]=next));
  if(Array.isArray(out.table))out.table.forEach((value,index)=>attempt(`table[${index}]`,()=>out.table[index],next=>out.table[index]=next));
  if(Array.isArray(out.extraTables))out.extraTables.forEach((table,i)=>{
    if(Array.isArray(table?.headers))table.headers.forEach((value,j)=>attempt(`extraTables[${i}].headers[${j}]`,()=>table.headers[j],next=>table.headers[j]=next));
    if(Array.isArray(table?.cells))table.cells.forEach((value,j)=>attempt(`extraTables[${i}].cells[${j}]`,()=>table.cells[j],next=>table.cells[j]=next));
  });
  if(Array.isArray(out.contactExtras))out.contactExtras.forEach((list,i)=>{
    if(!Array.isArray(list))return;
    list.forEach((value,j)=>attempt(`contactExtras[${i}][${j}]`,()=>list[j],next=>list[j]=next));
  });
  return {payload:out,packed};
}
function upgrade(database){
  if(!database.objectStoreNames.contains(QUEUE))database.createObjectStore(QUEUE,{keyPath:'key'});
  if(!database.objectStoreNames.contains(META))database.createObjectStore(META,{keyPath:'key'});
}

// DOMPurify removes active HTML; the second pass also removes unsafe CSS and URLs.
// A missing sanitizer fails closed to escaped text, never to raw innerHTML.
function cleanHtml(input){
  const raw=typeof input==='string'?input:'';
  if(!window.DOMPurify?.isSupported){const div=document.createElement('div');div.textContent=raw;return div.innerHTML;}
  const fragment=DOMPurify.sanitize(raw,{
    RETURN_DOM_FRAGMENT:true,ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false,
    ALLOWED_TAGS:['p','br','b','strong','i','em','u','s','strike','span','div','font','ul','ol','li','a','blockquote','pre','code','h1','h2','h3','h4','h5','h6','sub','sup','table','thead','tbody','tfoot','tr','th','td','hr','img','mark','colgroup','col','figure','figcaption','caption'],
    ALLOWED_ATTR:['href','title','target','rel','dir','style','color','face','size','align','colspan','rowspan','start','type','src','alt','width','height','valign','bgcolor','border','cellpadding','cellspacing','data-list-style','data-industrial-img','data-paste-source','span']
  });
  const noUnsafe=v=>!/url\s*\(|expression\s*\(|javascript:|@import|[;{}<>\\]/i.test(v);
  const color=v=>noUnsafe(v)&&(/^(transparent|currentcolor|#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]+\)|hsla?\([\d\s.,%a-z/]+\)|[a-z]{1,24})$/i.test(v))&&CSS.supports('color',v);
  const family=v=>noUnsafe(v)&&/^[\p{L}\p{N} _,'"-]{1,160}$/u.test(v);
  const len=v=>/^(0|\d{1,4}(\.\d{1,3})?(px|pt|em|rem|%|cm|mm|in)|thin|medium|thick|auto)$/i.test(v);
  const sLen=v=>/^(0|-?\d{1,4}(\.\d{1,3})?(px|pt|em|rem|%|cm|mm|in)|auto)$/i.test(v);
  const multiLen=v=>noUnsafe(v)&&v.split(/\s+/).length<=4&&v.split(/\s+/).every(len);
  const multiSLen=v=>noUnsafe(v)&&v.split(/\s+/).length<=4&&v.split(/\s+/).every(sLen);
  const bStyle=v=>/^(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)$/i.test(v);
  const multiBStyle=v=>noUnsafe(v)&&v.split(/\s+/).length<=4&&v.split(/\s+/).every(bStyle);
  const bShorthand=v=>noUnsafe(v)&&v.length<=80&&CSS.supports('border',v);
  const listStyle=v=>/^(disc|circle|square|decimal|decimal-leading-zero|lower-roman|upper-roman|lower-greek|lower-latin|upper-latin|lower-alpha|upper-alpha|persian|arabic-indic|persian-alpha|persian-abjad|none)$/i.test(v);
  const cssRules={
    color, 'background-color':color, 'background':color,
    'font-family':family,
    'font-size':v=>/^(\d{1,3}(\.\d{1,2})?(px|pt|em|rem|%)|xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large)$/i.test(v),
    'font-weight':v=>/^(normal|bold|bolder|lighter|[1-9]\d{0,2}|1000)$/i.test(v),
    'font-style':v=>/^(normal|italic|oblique)$/i.test(v),
    'text-align':v=>/^(start|end|left|right|center|justify)$/i.test(v),
    // ترازهای تکمیلی پاراگراف: مقدارهای خط آخر و ترازِ واژه‌ای که از منوی
    // قالب‌بندی درج می‌شوند، پس از ذخیره/بازخوانی هم باید زنده بمانند.
    'text-align-last':v=>/^(auto|start|end|left|right|center|justify)$/i.test(v),
    'text-justify':v=>/^(auto|inter-word|inter-character|none)$/i.test(v),
    'text-last-align':v=>/^(auto|start|end|left|right|center|justify)$/i.test(v),
    'text-decoration':v=>noUnsafe(v)&&v.length<=80&&(/^(none|underline|line-through|overline)( (underline|line-through|overline))*$/i.test(v)||CSS.supports('text-decoration',v)),
    'text-decoration-line':v=>/^(none|underline|line-through|overline)( (underline|line-through|overline))*$/i.test(v),
    'text-decoration-style':v=>/^(solid|double|dotted|dashed|wavy)$/i.test(v),
    'text-decoration-color':color,
    'overflow-wrap':v=>/^(normal|break-word|anywhere)$/i.test(v),
    'word-break':v=>/^(normal|break-all|keep-all|break-word)$/i.test(v),
    'white-space':v=>/^(normal|nowrap|pre|pre-wrap|pre-line|break-spaces)$/i.test(v),
    'line-height':v=>/^(normal|\d{1,3}(\.\d{1,3})?(px|pt|em|rem|%)?)$/i.test(v),
    'word-spacing':v=>/^(normal|-?\d{1,3}(\.\d{1,3})?(px|pt|em))$/i.test(v),
    'font-variant':v=>/^(normal|small-caps)$/i.test(v),
    'text-transform':v=>/^(none|capitalize|uppercase|lowercase|full-width|full-size-kana)$/i.test(v),
    'box-sizing':v=>/^(content-box|border-box)$/i.test(v),
    'caption-side':v=>/^(top|bottom)$/i.test(v),
    'empty-cells':v=>/^(show|hide)$/i.test(v),
    'max-height':v=>v==='none'||len(v),
    'letter-spacing':v=>/^(normal|-?\d{1,2}(\.\d{1,2})?(px|pt|em))$/i.test(v),
    'text-indent':sLen,
    'direction':v=>/^(rtl|ltr)$/i.test(v),
    'unicode-bidi':v=>/^(normal|embed|isolate|bidi-override|isolate-override|plaintext)$/i.test(v),
    'vertical-align':v=>/^(baseline|sub|super|text-top|text-bottom|middle|top|bottom|-?\d{1,3}(\.\d{1,2})?(px|pt|%))$/i.test(v),
    'width':len, 'min-width':len, 'max-width':v=>v==='none'||len(v),
    'height':len, 'min-height':len,
    'padding':multiLen, 'padding-top':len, 'padding-right':len, 'padding-bottom':len, 'padding-left':len,
    'padding-inline':multiLen, 'padding-inline-start':len, 'padding-inline-end':len, 'padding-block':multiLen, 'padding-block-start':len, 'padding-block-end':len,
    'margin':multiSLen, 'margin-top':sLen, 'margin-right':sLen, 'margin-bottom':sLen, 'margin-left':sLen,
    'margin-inline':multiSLen, 'margin-inline-start':sLen, 'margin-inline-end':sLen, 'margin-block':multiSLen, 'margin-block-start':sLen, 'margin-block-end':sLen,
    'border':bShorthand, 'border-top':bShorthand, 'border-right':bShorthand, 'border-bottom':bShorthand, 'border-left':bShorthand,
    'border-width':multiLen, 'border-top-width':len, 'border-right-width':len, 'border-bottom-width':len, 'border-left-width':len,
    'border-style':multiBStyle, 'border-top-style':bStyle, 'border-right-style':bStyle, 'border-bottom-style':bStyle, 'border-left-style':bStyle,
    'border-color':v=>noUnsafe(v)&&CSS.supports('border-color',v),
    'border-top-color':color, 'border-right-color':color, 'border-bottom-color':color, 'border-left-color':color,
    'border-collapse':v=>/^(collapse|separate)$/i.test(v),
    'border-spacing':multiLen,
    'border-radius':multiLen, 'border-top-left-radius':len, 'border-top-right-radius':len, 'border-bottom-right-radius':len, 'border-bottom-left-radius':len,
    'table-layout':v=>/^(auto|fixed)$/i.test(v),
    'display':v=>/^(block|inline|inline-block|list-item|table|table-row|table-cell|table-caption|table-row-group|table-header-group|table-footer-group|table-column|table-column-group)$/i.test(v),
    'list-style-type':listStyle,
    'list-style-position':v=>/^(inside|outside)$/i.test(v)
  };
  fragment.querySelectorAll('*').forEach(el=>{
    if(el.tagName==='IMG'){
      const rawSrc=String(el.getAttribute('src')||'').replace(/\s+/g,'');
      if(!/^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(rawSrc)){el.remove();return;}
      el.setAttribute('src',rawSrc);
      if(el.hasAttribute('data-industrial-img'))el.setAttribute('data-industrial-img','1');
      if(el.hasAttribute('alt'))el.setAttribute('alt',String(el.getAttribute('alt')||'').slice(0,160));
    }else{
      el.removeAttribute('src');el.removeAttribute('alt');el.removeAttribute('data-industrial-img');
    }
    const safe=[];
    for(const name of [...el.style]){
      const value=el.style.getPropertyValue(name).trim();
      if(cssRules[name]?.(value))safe.push([name,value,el.closest('[data-paste-source="1"]')?el.style.getPropertyPriority(name):'']);
    }
    // Modern CSSOM may enumerate longhands instead of these supported shorthands.
    for(const name of ['white-space','font-variant','border-spacing']){
      const value=el.style.getPropertyValue(name).trim();
      if(value&&cssRules[name]?.(value)&&!safe.some(([k])=>k===name))safe.push([name,value,el.closest('[data-paste-source="1"]')?el.style.getPropertyPriority(name):'']);
    }
    // Preserve custom @counter-style list-style-type (e.g. persian-alpha, persian-abjad) if browser omitted it from [...el.style]
    const rawStyleAttr=el.getAttribute('style')||'';
    const customLs=rawStyleAttr.match(/list-style-type\s*:\s*(persian-alpha|persian-abjad)/i);
    if(customLs&&!safe.some(([k])=>k==='list-style-type'))safe.push(['list-style-type',customLs[1].toLowerCase()]);
    el.removeAttribute('style');
    safe.forEach(([k,v,priority])=>el.style.setProperty(k,v,priority||''));
    if(el.hasAttribute('data-paste-source')&&(el.tagName!=='DIV'||el.getAttribute('data-paste-source')!=='1'))el.removeAttribute('data-paste-source');
    if(customLs&&!el.style.getPropertyValue('list-style-type'))el.setAttribute('style',((el.getAttribute('style')||'').replace(/;?\s*$/,'')+';list-style-type:'+customLs[1].toLowerCase()).replace(/^;/,''));
    if(el.hasAttribute('data-list-style')&&!/^[a-z0-9-]{1,32}$/i.test(el.getAttribute('data-list-style')))el.removeAttribute('data-list-style');
    if(!['UL','OL','LI'].includes(el.tagName))el.removeAttribute('data-list-style');
    if(el.hasAttribute('dir')&&!/^(rtl|ltr|auto)$/.test(el.getAttribute('dir')))el.removeAttribute('dir');
    if(el.hasAttribute('align')&&!/^(left|right|center|justify)$/i.test(el.getAttribute('align')))el.removeAttribute('align');
    if(el.hasAttribute('valign')&&!/^(top|middle|bottom|baseline)$/i.test(el.getAttribute('valign')))el.removeAttribute('valign');
    if(el.hasAttribute('bgcolor')&&!color(el.getAttribute('bgcolor')))el.removeAttribute('bgcolor');
    if(el.hasAttribute('color')&&!color(el.getAttribute('color')))el.removeAttribute('color');
    if(el.hasAttribute('face')&&!family(el.getAttribute('face')))el.removeAttribute('face');
    if(el.hasAttribute('size')&&!/^[1-7]$/.test(el.getAttribute('size')))el.removeAttribute('size');
    for(const attr of ['width','height'])if(el.hasAttribute(attr)&&!/^\d{1,4}%?$/.test(el.getAttribute(attr)))el.removeAttribute(attr);
    for(const attr of ['border','cellpadding','cellspacing'])if(el.hasAttribute(attr)&&!/^\d{1,2}$/.test(el.getAttribute(attr)))el.removeAttribute(attr);
    for(const attr of ['colspan','rowspan','start'])if(el.hasAttribute(attr)&&!/^\d{1,3}$/.test(el.getAttribute(attr)))el.removeAttribute(attr);
    if(el.tagName==='A'){
      const href=String(el.getAttribute('href')||'').trim();
      if(!/^(https?:\/\/|mailto:|tel:)/i.test(href)||/[\u0000-\u0020\u007f]/.test(href))el.removeAttribute('href');
      el.setAttribute('rel','noopener noreferrer');
      if(el.getAttribute('target')!=='_blank')el.removeAttribute('target');
    }else{el.removeAttribute('href');el.removeAttribute('target');el.removeAttribute('rel');}
  });
  const div=document.createElement('div');div.append(fragment);return div.innerHTML;
}
function cellMeta(meta){
  const value={};
  if(meta&&typeof meta==='object'){
    if(typeof meta.bg==='string'&&meta.bg.length<=40&&/^(#[0-9a-f]{3,8}|rgba?\([\d\s.,]+\))$/i.test(meta.bg)&&CSS.supports('color',meta.bg))value.bg=meta.bg;
    if(['left','right','center'].includes(meta.align))value.align=meta.align;
    // تراز عمودی (valign) عمداً در payload ارسالی نمی‌آید: اعتبارسنج سرور برای هر سلول
    // فقط {bg, align} را می‌پذیرد و کلید valign (که جدول‌های Word/Excel تقریباً همیشه دارند)
    // باعث خطای «سرور مقدار یا اندازهٔ یک فیلد را نپذیرفت» می‌شد. تراز عمودی در عوض داخل
    // نشانهٔ متای جدول (span title) که سرور می‌پذیرد نگهداری می‌شود و هنگام بارگذاری برگردانده می‌شود.
  }
  return value;
}
/* Expand any appFieldPack2 envelope before the page is normalised, so every
   consumer (editor, dirty-check, export, translation) only ever sees real HTML. */
function unpackPageSource(src){
  if(!src||typeof src!=='object')return src;
  const mapField=value=>typeof value==='string'?unpackFieldHtml(value):value;
  const out={...src};
  if(typeof src.intro==='string')out.intro=mapField(src.intro);
  if(typeof src.certificates==='string')out.certificates=mapField(src.certificates);
  if(Array.isArray(src.contacts))out.contacts=src.contacts.map(mapField);
  if(Array.isArray(src.table))out.table=src.table.map(mapField);
  if(Array.isArray(src.contactExtras))out.contactExtras=src.contactExtras.map(list=>Array.isArray(list)?list.map(mapField):list);
  if(Array.isArray(src.extraTables))out.extraTables=src.extraTables.map(table=>{
    if(!table||typeof table!=='object')return table;
    const copyTable={...table};
    if(Array.isArray(table.headers))copyTable.headers=table.headers.map(mapField);
    if(Array.isArray(table.cells))copyTable.cells=table.cells.map(mapField);
    return copyTable;
  });
  return out;
}
function cleanPage(src={}){
  src=unpackPageSource(src);
  const rows=integer(src.tableRows,1,500,3),cols=integer(src.tableCols,1,50,3);
  // Extra tables stored by serverPageContent() arrive packed in a marker
  // inside certificates; unpack them here so the app always sees the normal
  // top-level key, and so the marker never reaches the editor DOM.
  const packedMeta=extractPageMeta(src.certificates);
  const packedTables=extractExtraTables(packedMeta.html);
  const parsedContacts=Array.from({length:7},(_,i)=>extractContactExtras(cleanHtml(src.contacts?.[i])));
  const address=extractPostalContact(parsedContacts[6].html);
  const tele=extractTelefaxContact(address.html);
  const wa=extractTaggedContact(tele.html,WHATSAPP_MARK);
  const tg=extractTaggedContact(wa.html,TELEGRAM_MARK);
  const mob=extractTaggedContact(tg.html,MOBILE_MARK);
  parsedContacts[6].html=mob.html;
  const explicitPostal=Array.isArray(src.contacts)&&src.contacts.length>7;
  const postal=explicitPostal?src.contacts[7]:address.postal?.html;
  parsedContacts.push({html:cleanHtml(typeof postal==='string'?postal:''),extras:address.postal?.extras||[]});
  const explicitTelefax=Array.isArray(src.contacts)&&src.contacts.length>8;
  const telefax=explicitTelefax?src.contacts[8]:tele.telefax?.html;
  parsedContacts.push({html:cleanHtml(typeof telefax==='string'?telefax:''),extras:tele.telefax?.extras||[]});
  const explicitWhatsapp=Array.isArray(src.contacts)&&src.contacts.length>9;
  const whatsapp=explicitWhatsapp?src.contacts[9]:wa.data?.html;
  parsedContacts.push({html:cleanHtml(typeof whatsapp==='string'?whatsapp:''),extras:wa.data?.extras||[]});
  const explicitTelegram=Array.isArray(src.contacts)&&src.contacts.length>10;
  const telegram=explicitTelegram?src.contacts[10]:tg.data?.html;
  parsedContacts.push({html:cleanHtml(typeof telegram==='string'?telegram:''),extras:tg.data?.extras||[]});
  const explicitMobile=Array.isArray(src.contacts)&&src.contacts.length>11;
  const mobile=explicitMobile?src.contacts[11]:mob.data?.html;
  parsedContacts.push({html:cleanHtml(typeof mobile==='string'?mobile:''),extras:mob.data?.extras||[]});
  const out={
    intro:cleanHtml(src.intro),
    table:Array.from({length:rows*cols},(_,i)=>cleanHtml(typeof src.table?.[i]==='string'?src.table[i]:'<br>')),
    tableRows:rows,tableCols:cols,
    tableMeta:Array.from({length:rows*cols},(_,i)=>cellMeta((Array.isArray(src.tableMeta)?src.tableMeta:packedMeta.meta?.tableMeta)?.[i])),
    tableStyle:integer(src.tableStyle??packedMeta.meta?.tableStyle,1,6,1),certificates:cleanHtml(packedTables.html),
    contacts:parsedContacts.map(item=>item.html),styleId:integer(src.styleId??packedMeta.meta?.styleId,1,10,1)
  };
  // Keep the application-facing format (contacts + contactExtras), but do not
  // send the newer top-level key to older RPC validators. serverPageContent()
  // packs extras into an inert title marker inside each existing contact string.
  const cleanExtras=list=>Array.isArray(list)?list.slice(0,50).map(x=>cleanHtml(typeof x==='string'?x:'')).filter(html=>html&&html!=='<br>'):[];
  const contactExtras=Array.from({length:12},(_,i)=>{
    const explicit=cleanExtras(src.contactExtras?.[i]);
    return explicit.length?explicit:cleanExtras(parsedContacts[i].extras);
  });
  if(contactExtras.some(list=>list.length))out.contactExtras=contactExtras;
  const sourceExtraTables=Array.isArray(src.extraTables)?src.extraTables:packedTables.tables;
  if(Array.isArray(sourceExtraTables)&&sourceExtraTables.length){
    const extras=sourceExtraTables.slice(0,100).map(t=>{
      if(!t||typeof t!=='object')return null;
      const r=integer(t.rows,1,500,1),c=integer(t.cols,1,50,1),hasHeaders=!!t.hasHeaders;
      const item={
        rows:r,cols:c,hasHeaders,
        headers:hasHeaders?Array.from({length:c},(_,i)=>cleanHtml(typeof t.headers?.[i]==='string'?t.headers[i]:'')):[],
        cells:Array.from({length:r*c},(_,i)=>cleanHtml(typeof t.cells?.[i]==='string'?t.cells[i]:'<br>')),
        meta:Array.from({length:r*c},(_,i)=>cellMeta(t.meta?.[i]))
      };
      if(Array.isArray(t.colWidths)&&t.colWidths.some(v=>Number(v)>0))item.colWidths=Array.from({length:c},(_,i)=>integer(t.colWidths[i],0,2400,0));
      if(Array.isArray(t.rowHeights)&&t.rowHeights.some(v=>Number(v)>0))item.rowHeights=Array.from({length:r},(_,i)=>integer(t.rowHeights[i],0,2000,0));
      if(Number(t.tableWidth)>0)item.tableWidth=integer(t.tableWidth,0,2400,0);
      if(Number(t.tableStyle)>=1&&Number(t.tableStyle)<=6)item.tableStyle=integer(t.tableStyle,1,6,1);
      if(['all','outside','horizontal','none'].includes(t.borders))item.borders=t.borders;
      if(t.banded)item.banded=true; if(t.firstCol)item.firstCol=true; if(t.headerEmph===false)item.headerEmph=false; if(typeof t.borderColor==='string'&&/^#[0-9a-f]{6}$/i.test(t.borderColor))item.borderColor=t.borderColor; if(typeof t.cellPad==='string'&&/^\d+ \d+$/.test(t.cellPad))item.cellPad=t.cellPad;
      return item;
    }).filter(Boolean);
    if(extras.length)out.extraTables=extras;
  }
  if(bytes(JSON.stringify(out))>PAGE_LIMIT)throw fail('payload_too_large');
  // Never enforce the field contract here: cleanPage also runs when a draft is
  // being preserved, and a violated contract must not cost the user their draft.
  if(bytes(JSON.stringify(serverPageContent(out,{enforce:false})))>PAGE_LIMIT)throw fail('payload_too_large');
  return out;
}
function safePhoto(photo){
  if(typeof photo!=='string')return '';
  if(/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(photo))return photo;
  if(/^https:\/\/[^\s<>"']+$/i.test(photo)&&photo.length<=2048)return photo;
  return '';
}
// Rich profile fields are PRIVATE, with a separate plain-text projection for Auth/labels.
// Legacy six-field profiles remain valid; no HTML is placed in Auth metadata.
function plainFromRich(input){
  const div=document.createElement('div');div.innerHTML=cleanHtml(input);
  // Native Enter often produces text followed by a DIV, not two P elements.
  // Keep both boundaries and table-cell separators; textContent alone joins words.
  const blocks=new Set(['P','DIV','LI','UL','OL','BLOCKQUOTE','PRE','H1','H2','H3','H4','H5','H6','TR','TABLE','THEAD','TBODY','TFOOT']);
  let value='';const line=()=>{value=value.replace(/\t+$/,'');if(value&&!value.endsWith('\n'))value+='\n';};
  const stack=[[div,false]];
  while(stack.length){
    const [node,exit]=stack.pop();
    if(node.nodeType===3){value+=node.textContent;continue;}
    if(node.nodeType!==1)continue;
    const tag=node.tagName;
    if(tag==='BR'){value+='\n';continue;}
    if(tag==='HR'){line();continue;}
    if(exit){if(tag==='TD'||tag==='TH')value+='\t';else if(blocks.has(tag))line();continue;}
    if(blocks.has(tag))line();stack.push([node,true]);
    for(let child=node.lastChild;child;child=child.previousSibling)stack.push([child,false]);
  }
  return value.replace(/\u200b/g,'').replace(/\u00a0/g,' ').replace(/\n{3,}/g,'\n\n').trim();
}
function cleanProfile(src={}){
  const out={fullname:String(src.fullname||'').trim(),role:String(src.role||'').trim(),phone:String(src.phone||'').trim(),bio:String(src.bio||'').trim(),photo:safePhoto(src.photo),profileTags:[]};
  const sourceRich=src.richText&&typeof src.richText==='object'&&!Array.isArray(src.richText)?src.richText:null,rich={};
  if(sourceRich&&!sanitizerReady())throw fail('sanitizer_unavailable');
  function richHtml(value,limit){
    if(typeof value!=='string')throw fail('profile_field_invalid');
    if(bytes(value)>limit)throw fail('profile_field_too_long','richText');
    const html=cleanHtml(value);if(bytes(html)>limit)throw fail('profile_field_too_long','richText');return html;
  }
  for(const key of ['fullname','role','phone','bio'])if(sourceRich&&own(sourceRich,key)){
    rich[key]=richHtml(sourceRich[key],key==='bio'?2*1024*1024:524288);out[key]=plainFromRich(rich[key]);
  }
  const tags=Array.isArray(src.profileTags)?src.profileTags:[],richTags=sourceRich&&own(sourceRich,'profileTags')?sourceRich.profileTags:null;
  if(richTags!==null&&(!Array.isArray(richTags)||richTags.length!==tags.length))throw fail('profile_field_invalid','profileTags');
  if(tags.length>100)throw fail('profile_field_too_long','profileTags');
  if(richTags)rich.profileTags=[];
  tags.forEach((tag,index)=>{
    const html=richTags?richHtml(richTags[index],262144):null,text=html!==null?(plainFromRich(html)||(/<img\b/i.test(html)?'📷':'')):String(tag).trim();
    if(text){out.profileTags.push(text);if(richTags)rich.profileTags.push(html);}
  });
  for(const [key,max] of Object.entries({fullname:200,role:200,phone:80,bio:20000}))if([...out[key]].length>max)throw fail('profile_field_too_long',key);
  if(out.profileTags.some(x=>[...x].length>200))throw fail('profile_field_too_long','profileTags');
  if(Object.keys(rich).length)out.richText=rich;
  if(bytes(JSON.stringify(out))>PROFILE_LIMIT)throw fail('payload_too_large');
  return out;
}
function pageRecord(row){return {pageId:Number(row.page_id),...cleanPage(row.content),_cloudVersion:Number(row.version)||0,_cloudSource:true,updatedAt:row.updated_at||null};}
function profileRecord(row){return {key:'profile:'+row.user_id,profile:cleanProfile(row.profile),version:Number(row.version)||0,updatedAt:row.updated_at||null};}
function blankPage(page){return {pageId:page,...cleanPage(),_cloudSource:true,_cloudVersion:0};}
function hasPageData(src){
  if(!src)return false;
  const page=cleanPage(src);
  return [page.intro,page.certificates,...page.table,...page.contacts,...(page.contactExtras||[]).flat()].some(x=>/<img\b/i.test(x)||x.replace(/<[^>]*>/g,'').trim())||(Array.isArray(page.extraTables)&&page.extraTables.length>0)||page.styleId!==1||page.tableRows!==3||page.tableCols!==3||page.tableStyle!==1;
}
function errorKind(error){
  const code=String(error?.code||''),message=String(error?.message||'').toLowerCase();
  if(['PGRST205','PGRST202','42P01','42883'].includes(code))return 'setup';
  if(message.includes('app_version_conflict'))return 'conflict';
  // بعضی نسخه‌های سرور، ناسازگاری نسخهٔ پایه را به‌جای پیام اختصاصی با یک SQLSTATE عددی
  // (مثل 22023/23514) و عبارتی مانند «version mismatch» گزارش می‌کنند. این حالت باید
  // «تعارض نسخه» شناخته شود تا کاربر بتواند پیش‌نویس خود را ارسال کند، نه خطای «محدودیت فیلد».
  if(/\bversion\b/.test(message)&&/(conflict|mismatch|does not match|not match|outdated|stale|expected|base)/.test(message))return 'conflict';
  if(message.includes('app_page_already_assigned')||message.includes('app_account_already_assigned'))return 'owned';
  if(message.includes('app_email_confirmation_required'))return 'verification';
  if(code==='42501'||message.includes('app_not_page_owner'))return 'permission';
  if(message.includes('app_invalid_profile_payload'))return 'richschema';
  // The RPC uses this application error for a rejected/unknown JSON field.
  // Treat it as a non-retriable payload/schema rejection, not an offline error.
  if([code,message,String(error?.details||''),String(error?.hint||'')].join(' ').toLowerCase().includes('app_invalid_page_fields'))return 'validation';
  if(message.includes('app_invalid_page_payload'))return 'validation';
  if(['22001','23514','22023','payload_too_large','payload_field_too_large','profile_field_too_long','profile_field_invalid'].includes(code))return 'validation';
  if(code==='PGRST301'||code==='session_missing'||Number(error?.status)===401)return 'auth';
  return 'network';
}
// Full Jitter Exponential Backoff (AWS Architecture Blog / Google SRE Book)
const RETRY_BASE_MS=2000,RETRY_CAP_MS=60000,CB_FAILURE_THRESHOLD=4;
function fullJitterBackoff(attempts,baseMs=RETRY_BASE_MS,capMs=RETRY_CAP_MS){
  const exp=Math.min(capMs,baseMs*(2**Math.min(Math.max(0,Number(attempts)||0),6)));
  return Math.max(250,Math.round(Math.random()*exp));
}
function shouldRescueValidationError(error){
  const hints=parseServerFieldHint(error);
  if(!Array.isArray(hints)||!hints.length)return true;
  return hints.some(h=>!h?.kind||h.kind==='bytes'||h.kind==='cells'||h.kind==='size');
}
function adaptiveTimeoutMs(base=12000){
  try{
    const c=navigator.connection||navigator.mozConnection||navigator.webkitConnection;
    if(c&&(/2g|3g/i.test(String(c.effectiveType||''))||c.saveData))return Math.max(base,22000);
  }catch(_){}
  return base;
}
async function request(builder,timeoutMs=12000){
  const waitMs=adaptiveTimeoutMs(timeoutMs);
  const hasAbort=typeof AbortController==='function';
  const controller=hasAbort?new AbortController():null;
  let timer=null,timedOut=false;
  // The outbox owns retry/backoff; SDK GET retries would delay offline startup.
  if(typeof builder.retry==='function')builder=builder.retry(false);
  try{
    if(controller&&typeof builder.abortSignal==='function'){
      timer=setTimeout(()=>{timedOut=true;try{controller.abort();}catch(_){}},waitMs);
      const {data,error}=await builder.abortSignal(controller.signal);
      if(error)throw error;
      return data;
    }
    const timeoutPromise=new Promise((_,reject)=>{
      timer=setTimeout(()=>{timedOut=true;const e=new Error('Request timed out');e.name='AbortError';reject(e);},waitMs);
    });
    const {data,error}=await Promise.race([builder,timeoutPromise]);
    if(error)throw error;
    return data;
  }catch(err){
    if(timedOut&&(!err||err.name!=='AbortError')){const e=new Error('Request timed out');e.name='AbortError';throw e;}
    throw err;
  }finally{if(timer!==null)clearTimeout(timer);}
}

class Sync{
  constructor({database,onChange=()=>{},onProfile=()=>{},onAccount=()=>{},onPageSaved=()=>{}}){
    this.database=database;this.onChange=onChange;this.onProfile=onProfile;this.onAccount=onAccount;this.onPageSaved=onPageSaved;
    this.writerId=uid();this.identity=null;this.member=null;this.memberCached=false;this.membershipIssue=null;this.currentPage=1;this.generation=0;
    this.memoryQueue=new Map();this.memoryCache=new Map();this.errors=new Map();this.inFlight=new Set();
    this.heads=new Map();this.acknowledged=new Map();this.queueView=[];this.freshPages=new Set();this.loading=false;this.timer=null;this.flushPromise=null;
    this.cbFailures=0;this.cbTrips=0;this.cbOpenUntil=0;
    this.notifySequence=0;this.lastServerError=null;
    this._searchCache=null;this._searchInFlight=null;this._pageInFlight=new Map();this._pageReadAt=new Map();
  }
  meta(kind,pageId){const ownerId=this.identity?.id;if(!ownerId)throw fail('session_missing');return {kind,ownerId,pageId,writerId:this.writerId,key:kind==='page'?`page:${ownerId}:${pageId}`:`profile:${ownerId}`};}
  cacheId(meta){return meta.kind==='page'?Number(meta.pageId):'profile:'+meta.ownerId;}
  async read(store,key){
    const database=await this.database();
    return new Promise((resolve,reject)=>{const tx=database.transaction(store,'readonly'),req=tx.objectStore(store).get(key);tx.oncomplete=()=>resolve(req.result||null);tx.onerror=tx.onabort=()=>reject(tx.error||new Error('Local read failed'));});
  }
  async allQueue(){
    let values=[],readOK=false;
    try{const database=await this.database();values=await new Promise((resolve,reject)=>{const tx=database.transaction(QUEUE,'readonly'),req=tx.objectStore(QUEUE).getAll();tx.oncomplete=()=>resolve(req.result||[]);tx.onerror=tx.onabort=()=>reject(tx.error||new Error('Local read failed'));});readOK=true;}catch(_){}
    const merged=new Map(values.map(e=>[e.key,e]));this.memoryQueue.forEach((e,k)=>{if(!readOK||e.durable===false)merged.set(k,chooseEntry(merged.get(k),e)||e);});return [...merged.values()];
  }
  async entry(key){try{return chooseEntry(await this.read(QUEUE,key),this.memoryQueue.get(key));}catch(_){return this.memoryQueue.get(key)||null;}}
  async cached(meta){const id=this.cacheId(meta);try{const v=await this.read(meta.kind==='page'?PAGES:META,id);if(v)this.memoryCache.set(id,v);return v||this.memoryCache.get(id)||null;}catch(_){return this.memoryCache.get(id)||null;}}
  // The outbox and public/server cache are changed in one IndexedDB transaction.
  // A failed local transaction uses memory only; the caller must await a real server ACK.
  async change(meta,transform){
    const id=this.cacheId(meta),store=meta.kind==='page'?PAGES:META;
    const applyMemory=patch=>{
      if(own(patch,'entry')){if(patch.entry)this.memoryQueue.set(meta.key,patch.entry);else this.memoryQueue.delete(meta.key);}
      if(own(patch,'cache'))this.memoryCache.set(id,patch.cache);
    };
    let patch,readEntry,readCache;
    try{
      const database=await this.database();
      await new Promise((resolve,reject)=>{
        const tx=database.transaction([QUEUE,PAGES,META],'readwrite'),q=tx.objectStore(QUEUE).get(meta.key),c=tx.objectStore(store).get(id);let count=0;
        const ready=()=>{if(++count!==2)return;try{
          readEntry=chooseEntry(q.result,this.memoryQueue.get(meta.key));readCache=c.result||this.memoryCache.get(id)||null;
          patch=transform(readEntry,readCache);
          if(own(patch,'entry')){if(patch.entry){patch.entry.durable=true;tx.objectStore(QUEUE).put(patch.entry);}else tx.objectStore(QUEUE).delete(meta.key);}
          if(own(patch,'cache'))tx.objectStore(store).put(patch.cache);
          if(patch.backup)tx.objectStore(META).put(patch.backup);
        }catch(error){reject(error);try{tx.abort();}catch(_){}}};
        q.onsuccess=c.onsuccess=ready;
        tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error||new Error('Local save failed'));
      });
      applyMemory(patch);return {value:patch.value,durable:true};
    }catch(error){
      this.lastLocalError={at:new Date().toISOString(),kind:meta.kind,pageId:meta.pageId??null,message:error?.message||String(error),name:error?.name||null};
      try{console.warn('[BookCloud] local outbox write failed (memory-only fallback)',this.lastLocalError);}catch(_){}
      patch=transform(readEntry!==undefined?readEntry:(this.memoryQueue.get(meta.key)||null),readCache!==undefined?readCache:(this.memoryCache.get(id)||null));
      if(patch.entry)patch.entry.durable=false;
      applyMemory(patch);return {value:patch.value,durable:false};
    }
  }
  async putMeta(value){try{const database=await this.database();await new Promise((resolve,reject)=>{const tx=database.transaction(META,'readwrite');tx.objectStore(META).put(value);tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);});}catch(_){} }
  async notify(){
    const sequence=++this.notifySequence,entries=await this.allQueue();if(sequence!==this.notifySequence)return;
    this.queueView=entries.filter(e=>e.ownerId===this.identity?.id);
    const conflict=this.queueView.find(e=>e.state==='conflict'&&(e.kind==='profile'||Number(e.pageId)===this.currentPage));
    const pending=this.queueView.filter(e=>e.state!=='conflict');
    let state='public';
    if(!sanitizerReady())state='sanitizer';
    else if([...this.errors.values()].includes('setup'))state='setup';
    else if(conflict)state='conflict';
    else if(this.queueView.some(e=>e.durable===false))state='memory';
    else if(this.inFlight.size)state='syncing';
    else if(pending.some(e=>e.error==='permission'))state='permission';
    else if(pending.some(e=>e.error==='richschema'))state='richschema';
    else if(pending.some(e=>e.error==='validation'))state='validation';
    else if(pending.some(e=>e.error==='auth'))state='auth';
    else if(pending.some(e=>e.error==='owned'))state='owned';
    else if(pending.some(e=>e.error==='verification'))state='verification';
    else if(pending.length)state='pending';
    else if(this.loading)state='loading';
    else if(this.errors.has('page:'+this.currentPage)||this.errors.has('profile'))state='offline';
    else if(this.membershipIssue==='owned')state='owned';
    else if(this.membershipIssue==='verification')state='verification';
    else if(this.identity&&!this.member)state='permission';
    else if(this.member?.provisional)state='linking';
    else if((this.heads.get(this.currentPage)?.version||0)>0)state='synced';
    else state='empty';
    this.onChange({state,pending:pending.length,conflict:copy(conflict),canEdit:!!this.member,memberCached:this.memberCached,memberPending:!!this.member?.provisional,page:this.currentPage,version:Number(this.heads.get(this.currentPage)?.version)||0,updatedAt:this.heads.get(this.currentPage)?.updated_at||null,lastServerError:this.lastServerError?copy(this.lastServerError):null,lastRescue:this.lastRescue?copy(this.lastRescue):null});
  }
  note(error,scope){this.errors.set(scope,errorKind(error));}
  rememberAck(entry,version){
    if(!entry?.localId||!Number.isInteger(version)||version<1)return;
    const known=this.acknowledged.get(entry.key)||new Map();known.set(entry.localId,version);
    while(known.size>64)known.delete(known.keys().next().value);
    this.acknowledged.set(entry.key,known);
  }
  async fetchPage(page){
    const existing=this._pageInFlight.get(page);
    if(existing)return existing;
    const p=(async()=>{
      const data=await request(getSupabaseClient().from('app_pages').select('page_id,content,version,updated_at').eq('page_id',page).maybeSingle());
      this.errors.delete('page:'+page);
      for(const [key,kind] of this.errors)if(key.startsWith('page:')&&kind==='setup')this.errors.delete(key);
      this._pageReadAt.set(Number(page),Date.now());
      this._updateSearchCacheFromRow(page,data);
      return data;
    })().finally(()=>{this._pageInFlight.delete(page);});
    this._pageInFlight.set(page,p);
    return p;
  }
  _updateSearchCacheFromRow(page,row){
    if(!this._searchCache||!this._searchCache.byPage)return;
    const id=Number(page);
    if(row&&row.content!==undefined){
      const rec=pageRecord(row);
      this._searchCache.byPage.set(id,rec);
      this._searchCache.manifest.set(id,`${Number(row.version)||0}|${row.updated_at||''}`);
    }
  }
  async fetchProfile(ownerId){
    const data=await request(getSupabaseClient().from('app_profiles').select('user_id,profile,version,updated_at').eq('user_id',ownerId).maybeSingle());
    this.errors.delete('profile');return data;
  }
  async fetchMember(identity){
    const row=await request(getSupabaseClient().from('app_company_memberships').select('page_id,user_id').eq('user_id',identity.id).maybeSingle());
    this.errors.delete('membership');
    if(row&&(row.user_id!==identity.id||!integer(row.page_id,1,95,0)))throw fail('profile_invalid');
    return row?{pageId:Number(row.page_id),ownerId:identity.id}:null;
  }
  async claimMember(identity){
    if(!integer(identity.pageNumber,1,95,0))throw fail('profile_invalid');
    let row;
    try{row=await request(getSupabaseClient().rpc('app_claim_company_page',{p_user_id:identity.id,p_page_id:Number(identity.pageNumber)}));}
    catch(error){
      if(String(error?.message||'').includes('APP_ACCOUNT_ALREADY_ASSIGNED')){
        const existing=await this.fetchMember(identity);if(existing)return existing;
      }
      throw error;
    }
    if(!row||row.user_id!==identity.id||!integer(row.page_id,1,95,0))throw fail('invalid_server_response');
    this.errors.delete('membership');return {pageId:Number(row.page_id),ownerId:identity.id};
  }
  async syncMembership(identity,generation=this.generation){
    let member=null,cached=false,issue=null;
    const valid=()=>this.identity?.id===identity.id&&this.generation===generation;
    try{
      member=await this.fetchMember(identity);
      if(!member)member=await this.claimMember(identity);
      if(!valid())return null;
      await this.putMeta({key:'member:'+identity.id,member});
      this.errors.delete('membership');
    }catch(error){
      if(!valid())return null;
      issue=errorKind(error);this.note(error,'membership');
      if(['setup','network'].includes(issue)){
        // This grants local editing only. Every server save still checks the
        // real Auth UID, company domain and unique ownership in PostgreSQL.
        try{const saved=await this.read(META,'member:'+identity.id);if(saved?.member?.ownerId===identity.id&&integer(saved.member.pageId,1,95,0)){member={...saved.member};cached=true;}}catch(_){}
        if(!member&&integer(identity.pageNumber,1,95,0))member={pageId:Number(identity.pageNumber),ownerId:identity.id,provisional:true};
      }else await this.putMeta({key:'member:'+identity.id,member:null});
    }
    if(!valid())return null;
    this.member=member;this.memberCached=cached;this.membershipIssue=issue;
    this.onAccount({ownerId:identity.id,member:copy(member),cached,pending:!!member?.provisional});
    return member;
  }
  /* Ask the database for its real limits (added by supabase/migrations). When the
     RPC is not deployed the conservative built-in contract is used instead. */
  async loadContract(){
    const cached=readContractCache();
    if(cached)bindContract(cached);
    try{
      const raw=await request(getSupabaseClient().rpc('app_page_contract'),4000);
      if(raw&&typeof raw==='object'){bindContract(raw);writeContractCache(raw);}
    }catch(_){}
    return contract;
  }
  /* A draft parked with error='validation' by an older client version would
     otherwise never be retried, because the automatic flush skips it. Release
     that lock once per login: the contract-aware builder and the lossless
     rescue now have a real chance to publish the user's work. */
  async releaseValidationLocks(){
    if(!this.identity)return 0;
    let released=0;
    const activeVersion=Number(contract.version)||2;
    for(const entry of await this.allQueue()){
      if(entry.ownerId!==this.identity.id||entry.error!=='validation')continue;
      // Release legacy drafts (no validationContractVersion) or drafts parked under an older contract.
      if(Number(entry.validationContractVersion)===activeVersion)continue;
      await this.change(entry,latest=>latest?{entry:{...latest,state:'pending',error:null,validationContractVersion:null,nextAttemptAt:0,attempts:0}}:null);
      released++;
    }
    return released;
  }
  async connect(identity,fallback={},options={}){
    const generation=++this.generation;this.identity={...identity};this.member=null;this.memberCached=false;this.acknowledged.clear();
    await this.loadContract().catch(()=>{});
    await this.releaseValidationLocks().catch(()=>{});
    this.errors.delete('profile');this.errors.delete('membership');clearTimeout(this.timer);
    const guard=()=>generation===this.generation&&this.identity?.id===identity.id;
    await this.syncMembership(identity,generation);
    if(!guard())throw fail('session_missing');
    await this.recoverEmergency();
    try{const staged=await this.read(META,'registration-draft:'+identity.id);if(staged?.profile&&!options.draft)fallback={...fallback,...staged.profile};}catch(_){}
    const meta=this.meta('profile');let remote=null,readOK=false;
    try{remote=await this.fetchProfile(identity.id);readOK=true;}catch(error){this.note(error,'profile');}
    if(!guard())throw fail('session_missing');
    const existing=await this.entry(meta.key),knownProfile=await this.cached(meta);
    const head=remote?profileRecord(remote):{key:'profile:'+identity.id,profile:cleanProfile(fallback),version:0};
    const fallbackProfile=cleanProfile(fallback);
    let seed=null;
    const needsMigration=(!remote&&readOK)||options.legacy||options.draft||(!readOK&&!knownProfile);
    if(!existing&&needsMigration&&Object.values(fallbackProfile).some(v=>Array.isArray(v)?v.length:!!v)){
      if(!remote||!same(cleanProfile(remote.profile),fallbackProfile))seed={...meta,payload:fallbackProfile,baseVersion:readOK?Number(remote?.version||0):null,localId:uid(),origin:'migration',state:remote?'conflict':'pending',remoteVersion:Number(remote?.version||0),queuedAt:new Date().toISOString(),attempts:0};
    }
    if(readOK)await this.accept(meta,remote,{seed});
    else if(seed)await this.change(meta,e=>({entry:e||seed}));
    const queued=await this.entry(meta.key),cached=await this.cached(meta);
    const selected=queued?.payload||cached?.profile||head.profile;
    await this.notify();
    // A profile failure must not invent an auth failure or a fake local login.
    await this.flush();
    const after=await this.entry(meta.key),profileCache=await this.cached(meta);
    return {profile:copy(after?.payload||profileCache?.profile||selected),profileVersion:Number(profileCache?.version)||0,profileLocalId:after?.localId||null,profileState:after?after.state:(readOK?'synced':'pending'),pageNumber:this.member?.pageId||identity.pageNumber,canEdit:!!this.member,memberCached:this.memberCached,memberPending:!!this.member?.provisional};
  }
  disconnect(){
    ++this.generation;this.identity=null;this.member=null;this.memberCached=false;this.membershipIssue=null;this.acknowledged.clear();clearTimeout(this.timer);
    for(const key of [...this.errors.keys()])if(key==='profile'||key==='membership'||key.startsWith('rpc:'))this.errors.delete(key);
    this.notify().catch(()=>{});
  }
  async accept(meta,remote,{seed=null}={}){
    const version=Number(remote?.version)||0;
    if(meta.kind==='page'){
      const known=this.heads.get(Number(meta.pageId));
      if(known&&Number(known.version)>version)remote=known;
      else this.heads.set(Number(meta.pageId),remote);
    }
    const actualVersion=Number(remote?.version)||0;
    const payload=remote?(meta.kind==='page'?cleanPage(remote.content):cleanProfile(remote.profile)):null;
    const incoming=meta.kind==='page'?(remote?pageRecord(remote):blankPage(meta.pageId)):(remote?profileRecord(remote):{key:'profile:'+meta.ownerId,profile:cleanProfile(),version:0});
    let acceptedPending=false,acceptedEntry=null;
    const result=await this.change(meta,(entry,cache)=>{
      let next=entry||seed;
      if(next&&!this.inFlight.has(meta.key)){
        if(payload&&same(next.payload,payload)){acceptedEntry=next;this.rememberAck(next,actualVersion);next=null;acceptedPending=true;}
        else if(next.baseVersion===null){
          next={...next,baseVersion:actualVersion,state:remote?'conflict':'pending',remoteVersion:actualVersion};
        }else if(next.baseVersion!==actualVersion)next={...next,state:'conflict',remoteVersion:actualVersion,error:null};
      }
      const oldVersion=Number(meta.kind==='page'?cache?._cloudVersion:cache?.version)||0;
      if(acceptedEntry)incoming._cloudAck={ownerId:meta.ownerId,localId:acceptedEntry.localId,version:actualVersion};
      else if(cache?._cloudAck?.ownerId===meta.ownerId&&cache._cloudAck.version===actualVersion)incoming._cloudAck=cache._cloudAck;
      return {entry:next,cache:oldVersion>actualVersion?cache:incoming,value:next};
    });
    if(acceptedPending&&this.identity?.id===meta.ownerId){
      this.errors.delete('rpc:'+meta.kind);
      if(meta.kind==='page')this.onPageSaved({ownerId:meta.ownerId,pageId:Number(meta.pageId),version:actualVersion,localId:acceptedEntry?.localId,writerId:acceptedEntry?.writerId});
      else this.onProfile({ownerId:meta.ownerId,profile:copy(payload),version:actualVersion});
    }
    return result.value;
  }
  async loadPage(page,legacy=null){
    page=integer(page,1,95,1);this.currentPage=page;this.loading=true;await this.notify();
    let savedLegacy=null;
    if(legacy&&!legacy._cloudSource&&hasPageData(legacy)){
      savedLegacy={key:'legacy-page:'+page,record:copy(legacy),consumed:false};
      try{const old=await this.read(META,savedLegacy.key);savedLegacy=old||savedLegacy;}catch(_){}
      await this.putMeta(savedLegacy);
    }else{try{savedLegacy=await this.read(META,'legacy-page:'+page);}catch(_){} }
    const ownerId=this.identity?.id;
    const canEdit=!!ownerId&&this.member?.pageId===page&&sanitizerReady();
    const meta=canEdit?this.meta('page',page):{key:'public:'+page,kind:'page',pageId:page,ownerId:''};
    let remote=null,readOK=false;
    const recentRead=!canEdit&&Date.now()-(this._pageReadAt.get(page)||0)<60000;
    const cachedSnap=recentRead?await this.cached(meta):null;
    if(recentRead&&cachedSnap?._cloudSource){
      this.freshPages.add(page);
    }else{
      try{remote=await this.fetchPage(page);readOK=true;this.freshPages.add(page);}catch(error){this.note(error,'page:'+page);}
    }
    // Never attach a previous account's draft to a newly signed-in account.
    const stillOwner=canEdit&&this.identity?.id===ownerId&&this.member?.pageId===page;
    let seed=null;
    if(stillOwner&&savedLegacy&&!savedLegacy.consumed&&!await this.entry(meta.key)){
      const payload=cleanPage(savedLegacy.record);
      if(!remote||!same(payload,cleanPage(remote.content)))seed={...meta,payload,baseVersion:readOK?Number(remote?.version||0):null,localId:uid(),origin:'migration',state:remote?'conflict':'pending',remoteVersion:Number(remote?.version||0),queuedAt:new Date().toISOString(),attempts:0};
      if(seed){const stored=await this.change(meta,e=>({entry:e||seed,backup:{...savedLegacy,consumed:true,ownerId}}));if(!stored.durable)savedLegacy.consumed=false;}
      else if(readOK)await this.putMeta({...savedLegacy,consumed:true,ownerId});
    }
    if(readOK)await this.accept(meta,remote);
    const pending=stillOwner?await this.entry(meta.key):null;
    let cache=await this.cached(meta);
    if(!cache?._cloudSource)cache=null;
    this.loading=false;await this.notify();
    if(stillOwner&&pending?.state!=='conflict')this.flush().catch(()=>{});
    return pending?{pageId:page,...copy(pending.payload),_cloudPending:true,_cloudVersion:pending.baseVersion,_cloudLocalId:pending.localId,_cloudAncestors:pending.ancestors||[]}:cache||blankPage(page);
  }
  async queue(kind,payload,pageId,baseVersion,parentId=null){
    const meta=this.meta(kind,pageId);
    if(kind==='page'&&!sanitizerReady())throw fail('sanitizer_unavailable');
    if(kind==='page'&&this.member?.pageId!==Number(pageId))throw fail('42501','APP_NOT_PAGE_OWNER');
    const clean=kind==='page'?cleanPage(payload):cleanProfile(payload);
    const token=uid(),at=new Date().toISOString();
    const saved=await this.change(meta,(entry,cache)=>{
      const known=baseVersion!==undefined?baseVersion:(kind==='page'?(this.heads.has(Number(pageId))?Number(this.heads.get(Number(pageId))?.version||0):cache?._cloudVersion):cache?.version);
      const foreign=!!entry&&entry.writerId!==this.writerId&&parentId!==entry.localId&&!same(entry.payload,clean);
      // An ACK can clear the previous outbox item AFTER the UI captured its
      // baseVersion but BEFORE this transaction reads it. Rebase only when the
      // exact parent mutation is acknowledged, never from an unrelated/latest
      // cache version (which could belong to another device or tab).
      const memoryAck=parentId?this.acknowledged.get(meta.key)?.get(parentId):null;
      const cacheAck=parentId&&cache?._cloudAck?.ownerId===meta.ownerId&&cache._cloudAck.localId===parentId?cache._cloudAck.version:null;
      const linkedVersion=Math.max(Number(memoryAck)||0,Number(cacheAck)||0);
      const captured=Number.isFinite(known)?Number(known):null;
      const base=entry&&!foreign?entry.baseVersion:(linkedVersion?Math.max(captured||0,linkedVersion):captured);
      const ancestors=entry&&!foreign?[entry.localId,...(entry.ancestors||[])].slice(0,32):[];
      return {entry:{...meta,payload:clean,baseVersion:base,state:entry?.state==='conflict'||foreign?'conflict':'pending',reason:foreign?'other-tab':entry?.reason,remoteVersion:entry?.remoteVersion,localId:token,ancestors,origin:'edit',queuedAt:at,attempts:0,error:null},
        ...(foreign?{backup:{key:'backup:'+meta.key+':'+token,entry:copy(entry),savedAt:at}}:{}),value:{localId:token,ancestors}};
    });
    await this.notify();
    const sending=this.flush();
    if(!saved.durable){await sending;if(await this.entry(meta.key))throw fail('local_unavailable');}
    return {durable:saved.durable,key:meta.key,localId:token,ancestors:saved.value?.ancestors||[]};
  }
  async savePage(page,payload,baseVersion,parentId){
    const pageNumber=Number(page),meta=this.meta('page',pageNumber);
    const result=await this.queue('page',payload,pageNumber,baseVersion,parentId);
    // «تأیید» must mean the server really accepted the page, not merely that the
    // payload reached the local outbox. Callers use this state to decide whether
    // they may show success or safely leave the page/sign out.
    await this.flush();
    const entry=await this.entry(result.key),cache=await this.cached(meta);
    const ackVersion=Number(this.acknowledged.get(result.key)?.get(result.localId))||
      (cache?._cloudAck?.ownerId===this.identity?.id&&cache?._cloudAck?.localId===result.localId?Number(cache._cloudAck.version)||0:0);
    // An empty outbox is not itself a success signal: only the server RPC
    // response (or an exact-content server read acknowledged by accept()) is.
    const state=entry?entry.state:(ackVersion>0?'synced':'pending');
    if(state==='synced')this.clearEmergency(pageNumber,payload);
    const version=Number(cache?._cloudVersion)||0;
    return {...result,state,error:entry?.error||(state==='pending'&&!entry?'network':null),version,localId:entry?.localId||result.localId,
      ...(state==='synced'&&version>0?{serverVersion:version}:{})};
  }
  async saveProfile(payload,baseVersion,parentId){
    const saved=await this.queue('profile',payload,undefined,baseVersion,parentId);
    await this.flush();
    const entry=await this.entry(saved.key),cache=await this.cached(this.meta('profile'));
    const ackVersion=Number(this.acknowledged.get(saved.key)?.get(saved.localId))||
      (cache?._cloudAck?.ownerId===this.identity?.id&&cache?._cloudAck?.localId===saved.localId?Number(cache._cloudAck.version)||0:0);
    // Do not infer a server save merely because the local queue was cleared or
    // IndexedDB failed. Only the exact mutation's RPC ACK is success.
    const state=entry?entry.state:(ackVersion>0?'synced':'pending');
    return {state,error:entry?.error||(state==='pending'&&!entry?'network':null),version:Number(cache?.version)||0,localId:entry?.localId||saved.localId,
      ...(state==='synced'&&ackVersion>0?{serverVersion:ackVersion}:{})};
  }
  async send(entry){
    if(!this.identity||this.identity.id!==entry.ownerId)return;
    if(entry.kind==='page'&&this.member?.pageId!==Number(entry.pageId))return;
    const meta={key:entry.key,kind:entry.kind,pageId:entry.pageId,ownerId:entry.ownerId};
    if(entry.baseVersion===null){
      const row=entry.kind==='page'?await this.fetchPage(entry.pageId):await this.fetchProfile(entry.ownerId);
      await this.accept(meta,row);entry=await this.entry(entry.key);if(!entry||entry.state==='conflict')return;
    }
    if(this.identity?.id!==entry.ownerId)return;
    this.inFlight.add(entry.key);await this.notify();
    try{
      const page=entry.kind==='page';
      const args={p_user_id:entry.ownerId,p_base_version:entry.baseVersion,...(page?{p_page_id:Number(entry.pageId)}:{})};
      // Save RPCs can take longer than ordinary reads; allow up to 60 seconds before aborting.
      const callSave=content=>request(getSupabaseClient().rpc(page?'app_save_page':'app_save_profile',
        page?{...args,p_content:content}:{...args,p_profile:content}),60000);
      let row;
      try{
        row=await callSave(page?serverPageContent(entry.payload):entry.payload);
      }catch(error){
        // A 22023 / APP_INVALID_PAGE_PAYLOAD rejection means the server refused a
        // field (value or size). The payload is rebuilt with every large field
        // losslessly packed and the call is repeated exactly once, so a valid but
        // oversized document is stored instead of being permanently stuck.
        if(!page||entry.rescued||errorKind(error)!=='validation'||!shouldRescueValidationError(error))throw error;
        const rescue=rescuePagePayload(entry.payload);
        this.lastRescue={at:new Date().toISOString(),pageId:Number(entry.pageId),
          firstError:{code:error?.code??null,message:error?.message||String(error),details:error?.details??null,hint:error?.hint??null},
          packed:rescue.packed,recovered:false};
        if(!rescue.packed.length){error.rescue=this.lastRescue;throw error;}
        try{
          row=await callSave(serverPageContent(rescue.payload));
          this.lastRescue.recovered=true;
          try{console.info('[BookCloud] payload recovered by lossless field packing',this.lastRescue);}catch(_){}
        }catch(retryError){retryError.rescue=this.lastRescue;throw retryError;}
      }
      if(!row||Number(row.version)<1||(page?Number(row.page_id)!==Number(entry.pageId):row.user_id!==entry.ownerId))throw fail('invalid_server_response');
      const cache={...(page?pageRecord(row):profileRecord(row)),_cloudAck:{ownerId:entry.ownerId,localId:entry.localId,version:Number(row.version)}};
      this.rememberAck(entry,Number(row.version));
      if(page)this.heads.set(Number(entry.pageId),row);
      const acknowledged=await this.change(meta,(latest,previous)=>{
        let next=latest;
        if(latest?.localId===entry.localId)next=null;
        else if(latest&&latest.baseVersion===entry.baseVersion&&(latest.writerId===entry.writerId||latest.ancestors?.includes(entry.localId)))next={...latest,baseVersion:Number(row.version),state:'pending',error:null,nextAttemptAt:0};
        const oldVersion=Number(page?previous?._cloudVersion:previous?.version)||0;
        return {entry:next,cache:oldVersion>Number(row.version)?previous:cache,value:next};
      });
      this.cbFailures=0;this.cbTrips=0;this.cbOpenUntil=0;
      this.errors.delete('rpc:'+entry.kind);
      this.lastServerError=null;
      if(page&&this.identity?.id===entry.ownerId&&this.member?.provisional){
        this.member={pageId:Number(entry.pageId),ownerId:entry.ownerId};this.membershipIssue=null;this.errors.delete('membership');
        await this.putMeta({key:'member:'+entry.ownerId,member:this.member});
        this.onAccount({ownerId:entry.ownerId,member:copy(this.member),cached:false,pending:false});
      }
      if(page&&this.identity?.id===entry.ownerId)this.onPageSaved({ownerId:entry.ownerId,pageId:Number(entry.pageId),version:Number(row.version),localId:entry.localId,writerId:entry.writerId});
      if(!page&&!acknowledged.value&&this.identity?.id===entry.ownerId)this.onProfile({ownerId:entry.ownerId,profile:copy(cache.profile),version:cache.version});
    }catch(error){
      let kind=errorKind(error);
      // خطای واقعی سرور برای تشخیص دقیق نگه داشته می‌شود (در «پشتیبان پیش‌نویس» و کنسول).
      let fieldReport=null;
      try{fieldReport=measurePagePayload(entry.kind==='page'?serverPageContent(entry.payload,{enforce:false}):entry.payload);}
      catch(measureError){fieldReport=measureError?.report||null;}
      this.lastServerError={at:new Date().toISOString(),kind:entry.kind,pageId:entry.pageId??null,baseVersion:entry.baseVersion??null,code:error?.code??null,message:error?.message||String(error),details:error?.details??null,hint:error?.hint??null,classifiedAs:kind,
        violations:error?.violations||error?.rescue?.firstError?.violations||parseServerFieldHint(error),
        rescue:error?.rescue||this.lastRescue||null,
        fieldReport:fieldReport?{total:fieldReport.total,limits:fieldReport.limits,top:fieldReport.fields.slice(0,8)}:null};
      try{console.warn('[BookCloud] server save error',this.lastServerError);}catch(_){}
      // اگر سرور ناسازگاریِ نسخهٔ پایه را به‌شکل خطای اعتبارسنجی گزارش کرده باشد، نسخهٔ واقعی
      // سرور خوانده می‌شود؛ در صورت اختلاف با نسخهٔ پایهٔ پیش‌نویس، این «تعارض نسخه» است و
      // باید مسیر رفع تعارض (ارسال پیش‌نویس / نمایش نسخهٔ سرور) فعال شود، نه پیام «محدودیت فیلد».
      let conflictRow=null;
      if(kind==='validation'){
        try{
          const row=entry.kind==='page'?await this.fetchPage(entry.pageId):await this.fetchProfile(entry.ownerId);
          if(row&&Number(row.version)!==Number(entry.baseVersion)){kind='conflict';conflictRow=row;}
        }catch(_){}
      }
      if(kind==='conflict'){
        this.inFlight.delete(entry.key);
        const row=conflictRow||(entry.kind==='page'?await this.fetchPage(entry.pageId):await this.fetchProfile(entry.ownerId));
        const page=entry.kind==='page';
        const remoteMatch=row&&Number(row.version)>=1&&(page?same(cleanPage(row.content),cleanPage(entry.payload)):same(cleanProfile(row.profile),cleanProfile(entry.payload)));
        if(remoteMatch){
          // Previous save committed on server before HTTP response dropped (False 40001 recovery).
          this.cbFailures=0;this.cbTrips=0;this.cbOpenUntil=0;
          const cache={...(page?pageRecord(row):profileRecord(row)),_cloudAck:{ownerId:entry.ownerId,localId:entry.localId,version:Number(row.version)}};
          this.rememberAck(entry,Number(row.version));
          if(page)this.heads.set(Number(entry.pageId),row);
          const acknowledged=await this.change(meta,(latest,previous)=>{
            let next=latest;
            if(latest?.localId===entry.localId)next=null;
            else if(latest&&latest.baseVersion===entry.baseVersion&&(latest.writerId===entry.writerId||latest.ancestors?.includes(entry.localId)))next={...latest,baseVersion:Number(row.version),state:'pending',error:null,nextAttemptAt:0};
            const oldVersion=Number(page?previous?._cloudVersion:previous?.version)||0;
            return {entry:next,cache:oldVersion>Number(row.version)?previous:cache,value:next};
          });
          this.errors.delete('rpc:'+entry.kind);
          this.lastServerError=null;
          if(page&&this.identity?.id===entry.ownerId)this.onPageSaved({ownerId:entry.ownerId,pageId:Number(entry.pageId),version:Number(row.version),localId:entry.localId,writerId:entry.writerId});
          if(!page&&!acknowledged.value&&this.identity?.id===entry.ownerId)this.onProfile({ownerId:entry.ownerId,profile:copy(cache.profile),version:cache.version});
          return;
        }
        await this.accept(meta,row);
      }else{
        if(entry.kind==='page'&&['owned','verification'].includes(kind)&&this.identity?.id===entry.ownerId){
          this.member=null;this.membershipIssue=kind;await this.putMeta({key:'member:'+entry.ownerId,member:null});
          this.onAccount({ownerId:entry.ownerId,member:null,cached:false,pending:false});
        }
        this.note(error,'rpc:'+entry.kind);
        const isTransient=kind!=='validation'&&kind!=='owned'&&kind!=='verification';
        if(isTransient){
          this.cbFailures=(this.cbFailures||0)+1;
          if(this.cbFailures>=CB_FAILURE_THRESHOLD){
            this.cbTrips=(this.cbTrips||0)+1;
            const cooldown=fullJitterBackoff(this.cbTrips-1,10000,60000);
            this.cbOpenUntil=Math.max(this.cbOpenUntil||0,Date.now()+cooldown);
          }
        }
        await this.change(meta,latest=>({entry:latest?{...latest,error:kind,...(kind==='validation'?{validationContractVersion:Number(contract.version)||2}:{}),attempts:(latest.attempts||0)+1,nextAttemptAt:Date.now()+fullJitterBackoff(latest.attempts||0)}:null}));
      }
    }finally{this.inFlight.delete(entry.key);await this.notify();}
  }
  flush({force=false}={}){
    if(this.flushPromise){this.flushAgain=true;return this.flushPromise;}
    this.flushPromise=(async()=>{
      if(!this.identity)return;
      if(!force&&this.cbOpenUntil&&this.cbOpenUntil>Date.now())return;
      let rounds=0;
      do{
        this.flushAgain=false;
        const entries=(await this.allQueue()).filter(e=>e.ownerId===this.identity?.id&&e.state!=='conflict'&&(force||e.error!=='validation')&&(force||!e.nextAttemptAt||e.nextAttemptAt<=Date.now())&&(e.kind!=='page'||(sanitizerReady()&&this.member?.pageId===Number(e.pageId))));
        for(const entry of entries){
          try{await this.send(entry);}catch(error){
            this.note(error,'rpc:'+entry.kind);
            await this.change(entry,latest=>({entry:latest?{...latest,error:errorKind(error),attempts:(latest.attempts||0)+1,nextAttemptAt:Date.now()+fullJitterBackoff(latest.attempts||0)}:null}));
          }
        }
        const newer=(await this.allQueue()).some(e=>e.ownerId===this.identity?.id&&e.state==='pending'&&!e.error&&!e.nextAttemptAt&&(e.kind!=='page'||(sanitizerReady()&&this.member?.pageId===Number(e.pageId))));
        this.flushAgain=this.flushAgain||newer;
      }while(this.identity&&this.flushAgain&&++rounds<8);
    })().finally(async()=>{
      this.flushPromise=null;await this.notify();this.armRetry();
    });
    return this.flushPromise;
  }
  async armRetry(){
    clearTimeout(this.timer);
    if(!this.identity)return;
    const entries=(await this.allQueue()).filter(e=>e.ownerId===this.identity.id&&e.state==='pending'&&e.error!=='validation'&&(e.kind!=='page'||(sanitizerReady()&&this.member?.pageId===Number(e.pageId))));
    if(!entries.length)return;
    const cbWait=Math.max(0,(this.cbOpenUntil||0)-Date.now());
    const delay=Math.max(1500,cbWait,Math.min(...entries.map(e=>Math.max(0,(e.nextAttemptAt||0)-Date.now()))));
    this.timer=setTimeout(()=>this.flush().catch(()=>{}),delay);
  }
  async retry(){
    if(this.identity){
      const ownerId=this.identity.id;
      await this.syncMembership({...this.identity});
      if(this.identity?.id===ownerId){
        const meta=this.meta('profile');
        try{
          const row=await this.fetchProfile(ownerId);
          if(this.identity?.id===ownerId){
            await this.accept(meta,row);
            if(row&&!await this.entry(meta.key))this.onProfile({ownerId,profile:cleanProfile(row.profile),version:Number(row.version)});
          }
        }catch(error){this.note(error,'profile');}
      }
    }
    await this.flush({force:true});await this.notify();
  }
  async resolve(useLocal){
    const entry=(await this.allQueue()).find(e=>e.ownerId===this.identity?.id&&e.state==='conflict'&&(e.kind==='profile'||Number(e.pageId)===this.currentPage));
    if(!entry)return;
    const row=entry.kind==='page'?await this.fetchPage(entry.pageId):await this.fetchProfile(entry.ownerId);
    const version=Number(row?.version)||0,meta={key:entry.key,kind:entry.kind,pageId:entry.pageId,ownerId:entry.ownerId};
    const cache=entry.kind==='page'?(row?pageRecord(row):blankPage(entry.pageId)):(row?profileRecord(row):{key:'profile:'+entry.ownerId,profile:cleanProfile(),version:0});
    await this.change(meta,latest=>({entry:useLocal&&latest?{...latest,state:'pending',baseVersion:version,error:null,nextAttemptAt:0,localId:uid()}:null,cache,backup:{key:'backup:'+entry.key+':'+uid(),entry:copy(latest||entry),savedAt:new Date().toISOString()}}));
    if(entry.kind==='page')this.heads.set(Number(entry.pageId),row);
    else if(!useLocal)this.onProfile({ownerId:entry.ownerId,profile:cache.profile,version:cache.version});
    await this.notify();if(useLocal)await this.flush({force:true});
  }
  async stageRegistrationProfile(remote,profile){
    if(remote?.id)await this.putMeta({key:'registration-draft:'+remote.id,profile:cleanProfile(profile)});
  }
  emergencyPage(){
    return false;
  }
  clearEmergency(page,payload){
    try{const key='book-emergency:'+this.identity?.id+':'+page,raw=localStorage.getItem(key);if(raw&&same(cleanPage(JSON.parse(raw).payload),cleanPage(payload)))localStorage.removeItem(key);}catch(_){}
  }
  async recoverEmergency(){
    if(!this.identity||!this.member)return;
    try{localStorage.removeItem('book-emergency:'+this.identity.id+':'+this.member.pageId);}catch(_){}
  }
  async _loadSearchSnapshot(){
    if(this._searchCache)return this._searchCache;
    try{
      const saved=await this.read(META,'search-snapshot-v1');
      if(saved&&Array.isArray(saved.records)){
        const byPage=new Map(),manifest=new Map();
        for(const rec of saved.records){
          if(rec&&rec.pageId!=null){
            const id=Number(rec.pageId);
            byPage.set(id,rec);
            manifest.set(id,`${Number(rec._cloudVersion)||0}|${rec.updatedAt||''}`);
          }
        }
        this._searchCache={savedAt:Number(saved.savedAt)||0,byPage,manifest};
        return this._searchCache;
      }
    }catch(_){}
    this._searchCache={savedAt:0,byPage:new Map(),manifest:new Map()};
    return this._searchCache;
  }
  async _persistSearchSnapshot(cache){
    try{
      await this.putMeta({key:'search-snapshot-v1',savedAt:cache.savedAt,records:[...cache.byPage.values()]});
    }catch(_){}
  }
  async searchPages(localRecords=[],{force=false}={}){
    const TTL=120000;
    const snap=await this._loadSearchSnapshot();
    const byPage=new Map();
    for(const r of snap.byPage.values())if(r&&r.pageId!=null)byPage.set(Number(r.pageId),r);
    for(const r of localRecords)if(r?._cloudSource&&r.pageId!=null){
      const id=Number(r.pageId),cur=byPage.get(id);
      if(!cur||Number(r._cloudVersion||0)>Number(cur._cloudVersion||0))byPage.set(id,r);
    }
    const finalize=async online=>{
      for(const entry of await this.allQueue())if(entry.kind==='page'&&entry.ownerId===this.identity?.id)byPage.set(Number(entry.pageId),{pageId:Number(entry.pageId),...copy(entry.payload)});
      return {records:[...byPage.values()],online};
    };
    if(!force&&snap.savedAt>0&&snap.byPage.size>0&&Date.now()-snap.savedAt<TTL){
      return finalize(true);
    }
    if(this._searchInFlight){
      const online=await this._searchInFlight;
      for(const [id,rec] of snap.byPage.entries())byPage.set(id,rec);
      return finalize(online);
    }
    this._searchInFlight=(async()=>{
      let online=false;
      try{
        // Step 1: Tiny version manifest (~3 KB instead of ~3.65 MB for all 95 pages).
        const manifestRows=[];
        for(let from=0;;from+=500){
          const batch=await request(getSupabaseClient().from('app_pages').select('page_id,version,updated_at').order('page_id').range(from,from+499));
          if(Array.isArray(batch)&&batch.length)manifestRows.push(...batch);
          if(!Array.isArray(batch)||batch.length<500)break;
        }
        const liveIds=new Set(),changedIds=[];
        for(const m of manifestRows||[]){
          const id=Number(m.page_id),sig=`${Number(m.version)||0}|${m.updated_at||''}`;
          liveIds.add(id);
          if(!snap.byPage.has(id)||snap.manifest.get(id)!==sig)changedIds.push(id);
        }
        // Remove pages that no longer exist on the server.
        for(const id of [...snap.byPage.keys()]){
          if(!liveIds.has(id)){snap.byPage.delete(id);snap.manifest.delete(id);byPage.delete(id);}
        }
        // Step 2: Fetch full content ONLY for new or changed pages.
        for(let i=0;i<changedIds.length;i+=25){
          const chunk=changedIds.slice(i,i+25);
          const rows=await request(getSupabaseClient().from('app_pages').select('page_id,content,version,updated_at').in('page_id',chunk).order('page_id'),15000);
          for(const row of rows||[]){
            const id=Number(row.page_id),rec=pageRecord(row);
            snap.byPage.set(id,rec);
            snap.manifest.set(id,`${Number(row.version)||0}|${row.updated_at||''}`);
            byPage.set(id,rec);
          }
        }
        snap.savedAt=Date.now();
        online=true;
        this.errors.delete('search');
        this._persistSearchSnapshot(snap).catch(()=>{});
      }catch(error){this.note(error,'search');}
      return online;
    })().finally(()=>{this._searchInFlight=null;});
    const online=await this._searchInFlight;
    return finalize(online);
  }
  async exportDrafts(){
    const ownerId=this.identity?.id;let archives=[];
    try{const database=await this.database();archives=await new Promise((resolve,reject)=>{const tx=database.transaction(META),read=tx.objectStore(META).getAll();tx.oncomplete=()=>resolve(read.result||[]);tx.onerror=()=>reject(tx.error);});}catch(_){}
    return {format:'capability-book-local-drafts-v1',exportedAt:new Date().toISOString(),
      lastServerError:this.lastServerError||null,
      drafts:(await this.allQueue()).filter(e=>e.ownerId===ownerId).map(({kind,pageId,payload,baseVersion,queuedAt})=>({kind,pageId,payload,baseVersion,queuedAt})),
      conflictBackups:archives.filter(e=>e.key.startsWith('backup:')&&e.entry?.ownerId===ownerId).map(e=>({kind:e.entry.kind,pageId:e.entry.pageId,payload:e.entry.payload,baseVersion:e.entry.baseVersion,savedAt:e.savedAt})),
      legacyPages:archives.filter(e=>e.key.startsWith('legacy-page:')&&e.ownerId===ownerId).map(e=>({pageId:e.record.pageId,payload:cleanPage(e.record)}))};
  }
}
window.BookCloud=Object.freeze({
  upgrade,sanitizerReady,cleanHtml,cleanPage,cleanProfile,plainFromRich,safePhoto,errorKind,
  create:options=>new Sync(options),
  // Payload-contract surface (used by the UI diagnostics, the tests and the CLI).
  limits:()=>contractLimits(),
  contract:()=>contract,
  bindContract,
  measurePagePayload,
  diagnosePage:page=>{const payload=serverPageContent(page,{enforce:false});const budget=enforceFieldBudget(payload);return {...budget,payload,bytes:bytes(JSON.stringify(payload))};},
  packFieldHtml,
  parseServerFieldHint,
  unpackFieldHtml,
  rescuePagePayload
});
})();
