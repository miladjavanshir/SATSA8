#!/usr/bin/env node
'use strict';
/* Offline payload tooling (no browser, no network, no Supabase key needed).
 *
 *   node tools/payload-tools.js audit  <pages.json>            per-field sizes + contract check
 *   node tools/payload-tools.js unpack <pages.json> <out.json> expand appFieldPack2 envelopes
 *   node tools/payload-tools.js selftest                       codec round-trip self-check
 *
 * <pages.json> accepts either the backup produced by tools/backup-pages.js,
 * a Supabase export of app_pages ([{page_id,content,...}]) or the single-page
 * "download draft backup" JSON written by the web app.
 */
const fs=require('fs');

/* ---- codec (identical wire format to cloud.js / appFieldPack2) ---- */
function crc32(str){
  let table=crc32.table;
  if(!table){
    table=crc32.table=new Int32Array(256);
    for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;table[n]=c;}
  }
  const bytes=new TextEncoder().encode(str);
  let crc=-1;
  for(let i=0;i<bytes.length;i++)crc=(crc>>>8)^table[(crc^bytes[i])&0xFF];
  return ((crc^-1)>>>0);
}
const LZMIN=4,LZWIN=32768;
function lzDecode(b64){
  const binary=Buffer.from(String(b64||''),'base64');
  const src=new Uint8Array(binary);const out=[];let p=0;
  const readVar=()=>{let v=0,shift=0,b;do{if(p>=src.length)throw new Error('truncated');b=src[p++];v|=(b&0x7F)<<shift;shift+=7;if(shift>28)throw new Error('varint');}while(b&0x80);return v>>>0;};
  while(p<src.length){
    const op=src[p++];
    if(op===0){const len=readVar();if(p+len>src.length)throw new Error('literal-overrun');for(let k=0;k<len;k++)out.push(src[p++]);}
    else if(op===1){const len=readVar()+LZMIN,dist=readVar()+1;if(dist>out.length)throw new Error('distance');const start=out.length-dist;for(let k=0;k<len;k++)out.push(out[start+k]);}
    else throw new Error('opcode');
  }
  return new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(out));
}
const ENVELOPE=/<span title="appFieldPack2:(\d+):(\d+):([A-Za-z0-9+/=]*)" aria-hidden="true"><\/span>/g;
function unpackFields(html){
  if(typeof html!=='string'||!html.includes('appFieldPack2:'))return {html,unpacked:0,failed:0};
  let unpacked=0,failed=0;
  const out=html.replace(ENVELOPE,(match,length,crc,data)=>{
    let text=null;
    try{text=lzDecode(data);}catch(_){text=null;}
    if(text===null||Buffer.byteLength(text,'utf8')!==Number(length)||crc32(text)!==Number(crc)){failed++;return match;}
    unpacked++;return text;
  });
  return {html:out,unpacked,failed};
}
const bytes=s=>Buffer.byteLength(typeof s==='string'?s:'','utf8');

/* ---- contract defaults (keep in sync with migration 01) ---- */
const DEFAULTS={page:4*1024*1024,intro:512*1024,certificates:1024*1024,contact:192*1024,cell:96*1024,cells:25000,extraTables:100};

function measure(content){
  const fields=[];
  const push=(name,value)=>{const size=bytes(value);if(size)fields.push({field:name,bytes:size});};
  push('intro',content?.intro);
  push('certificates',content?.certificates);
  (Array.isArray(content?.contacts)?content.contacts:[]).forEach((v,i)=>push(`contacts[${i}]`,v));
  (Array.isArray(content?.table)?content.table:[]).forEach((v,i)=>push(`table[${i}]`,v));
  (Array.isArray(content?.extraTables)?content.extraTables:[]).forEach((t,i)=>{
    (t?.headers||[]).forEach((v,j)=>push(`extraTables[${i}].headers[${j}]`,v));
    (t?.cells||[]).forEach((v,j)=>push(`extraTables[${i}].cells[${j}]`,v));
  });
  (Array.isArray(content?.contactExtras)?content.contactExtras:[]).forEach((list,i)=>{
    (Array.isArray(list)?list:[]).forEach((v,j)=>push(`contactExtras[${i}][${j}]`,v));
  });
  fields.sort((a,b)=>b.bytes-a.bytes);
  return {fields,total:bytes(JSON.stringify(content??{}))};
}
function violations(content,limits=DEFAULTS){
  const out=[];
  const m=measure(content);
  const limitFor=name=>name==='intro'?limits.intro:name==='certificates'?limits.certificates:
    name.startsWith('contacts[')?limits.contact:limits.cell;
  for(const f of m.fields){const limit=limitFor(f.field);if(limit&&f.bytes>limit)out.push({...f,limit,kind:'bytes'});}
  if(Array.isArray(content?.contacts)&&(content.contacts.length<7||content.contacts.length>9))
    out.push({field:'contacts',bytes:content.contacts.length,limit:9,kind:'shape'});
  const cells=Number(content?.tableRows)*Number(content?.tableCols);
  if(Number.isFinite(cells)&&Array.isArray(content?.table)&&content.table.length!==cells)
    out.push({field:'table',bytes:content.table.length,limit:cells,kind:'cells'});
  if(cells>limits.cells)out.push({field:'table',bytes:cells,limit:limits.cells,kind:'cells'});
  if(Array.isArray(content?.extraTables)&&content.extraTables.length>limits.extraTables)
    out.push({field:'extraTables',bytes:content.extraTables.length,limit:limits.extraTables,kind:'shape'});
  if(m.total>limits.page)out.push({field:'page',bytes:m.total,limit:limits.page,kind:'total'});
  return {report:m,violations:out};
}

function pagesOf(doc){
  if(doc&&doc.pages&&typeof doc.pages==='object')return Object.entries(doc.pages).map(([id,row])=>({pageId:Number(id),content:row.content??row,meta:row}));
  if(Array.isArray(doc))return doc.map((row,i)=>({pageId:Number(row.page_id??row.pageId??i+1),content:row.content??row,meta:row}));
  if(doc&&doc.content)return [{pageId:Number(doc.pageId??doc.page_id??0),content:doc.content,meta:doc}];
  if(doc&&Array.isArray(doc.drafts))return doc.drafts.filter(d=>d.kind==='page').map(d=>({pageId:Number(d.pageId),content:d.payload,meta:d}));
  return [{pageId:0,content:doc,meta:doc}];
}

function audit(file){
  const doc=JSON.parse(fs.readFileSync(file,'utf8'));
  const rows=pagesOf(doc);
  let problems=0;
  for(const {pageId,content} of rows){
    const {report,violations:bad}=violations(content);
    const envelope=(JSON.stringify(content).match(/appFieldPack2:/g)||[]).length;
    console.log(`page ${pageId}: total ${report.total.toLocaleString()} B, largest: `+
      report.fields.slice(0,3).map(f=>`${f.field} ${f.bytes.toLocaleString()} B`).join(', ')+
      (envelope?`; compressed envelopes: ${envelope}`:''));
    for(const v of bad){problems++;console.log(`   ✗ ${v.field}: ${v.bytes} > ${v.limit} (${v.kind})`);}
  }
  console.log(problems?`\n${problems} contract violation(s) against the default limits.`:'\nAll pages fit the default contract.');
  return problems?1:0;
}

function unpackFile(inFile,outFile){
  const doc=JSON.parse(fs.readFileSync(inFile,'utf8'));
  let total=0,failed=0;
  const walk=value=>{
    if(typeof value==='string'){
      const r=unpackFields(value);total+=r.unpacked;failed+=r.failed;return r.html;
    }
    if(Array.isArray(value))return value.map(walk);
    if(value&&typeof value==='object'){for(const k of Object.keys(value))value[k]=walk(value[k]);return value;}
    return value;
  };
  const out=walk(doc);
  fs.writeFileSync(outFile,JSON.stringify(out,null,2));
  console.log(`expanded ${total} compressed field(s)${failed?`, ${failed} failed checksum(s) left untouched`:''} → ${outFile}`);
  return failed?1:0;
}

function selftest(){
  const samples=['','a','abcabcabcabc','سلام دنیا ۱۲۳ 😀','<p style="font-size:14pt">'+'گواهینامه '.repeat(500)+'</p>'];
  let ok=0;
  for(const s of samples){
    // decode of an encode produced by the browser is not reproducible here
    // without the encoder; instead verify that a hand-built literal stream works
    const raw=Buffer.from(s,'utf8'),header=[0];
    let len=raw.length;
    while(len>=0x80){header.push((len&0x7F)|0x80);len>>>=7;}
    header.push(len);
    const literal=Buffer.concat([Buffer.from(header),raw]);
    const envelope=`<span title="appFieldPack2:${Buffer.byteLength(s,'utf8')}:${crc32(s)}:${literal.toString('base64')}" aria-hidden="true"></span>`;
    const r=unpackFields(envelope);
    if(r.html===s&&r.unpacked===1)ok++;
  }
  console.log(`selftest: ${ok}/${samples.length} literal streams decoded exactly`);
  return ok===samples.length?0:1;
}

const [,,command,...args]=process.argv;
try{
  if(command==='audit')process.exitCode=audit(args[0]);
  else if(command==='unpack')process.exitCode=unpackFile(args[0],args[1]);
  else if(command==='selftest')process.exitCode=selftest();
  else{console.log('usage: payload-tools.js audit <file> | unpack <in> <out> | selftest');process.exitCode=2;}
}catch(error){
  console.error('payload-tools:',error.message);
  process.exitCode=1;
}
