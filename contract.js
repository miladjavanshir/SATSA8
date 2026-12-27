'use strict';
/* Reference implementation of the app_save_page payload contract.
   It mirrors supabase/migrations/20261219_01_payload_contract.sql and is used by
   the tests to emulate the deployed RPC (including its 22023 rejection). */
const LEGACY_KEYS=['intro','table','tableRows','tableCols','certificates','contacts'];
const EXTRA_KEYS=['tableMeta','tableStyle','styleId'];
const NATIVE_KEYS=['extraTables','contactExtras'];
const B=s=>typeof s==='string'?Buffer.byteLength(s,'utf8'):-1;
const isObj=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const isInt=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;

function defaultLimits(){
  return {page:4*1024*1024,intro:512*1024,certificates:1024*1024,contact:192*1024,cell:96*1024,cells:25000,extraTables:100,allowNative:false};
}
function violation(field,bytes,limit,kind){return {field,bytes,limit,kind:kind||'bytes'};}

/* Strict structural + size validation. Returns an array of violations. */
function validatePageContent(content,limits=defaultLimits()){
  const v=[];
  if(!isObj(content)){v.push(violation('content',0,0,'type'));return v;}
  const allowed=new Set([...LEGACY_KEYS,...EXTRA_KEYS,...(limits.allowNative?NATIVE_KEYS:[])]);
  for(const key of Object.keys(content))if(!allowed.has(key))v.push(violation(key,0,0,'unknown-key'));
  for(const key of LEGACY_KEYS)if(!(key in content))v.push(violation(key,0,0,'missing-key'));
  if(typeof content.intro!=='string')v.push(violation('intro',0,0,'type'));
  else if(B(content.intro)>limits.intro)v.push(violation('intro',B(content.intro),limits.intro));
  if(typeof content.certificates!=='string')v.push(violation('certificates',0,0,'type'));
  else if(B(content.certificates)>limits.certificates)v.push(violation('certificates',B(content.certificates),limits.certificates));
  if(!Array.isArray(content.contacts)||content.contacts.length<7||content.contacts.length>9)v.push(violation('contacts',content.contacts?.length??0,9,'shape'));
  else content.contacts.forEach((c,i)=>{
    if(typeof c!=='string')v.push(violation(`contacts[${i}]`,0,0,'type'));
    else if(B(c)>limits.contact)v.push(violation(`contacts[${i}]`,B(c),limits.contact));
  });
  const rows=content.tableRows,cols=content.tableCols;
  if(!isInt(rows,1,500))v.push(violation('tableRows',Number(rows)||0,500,'range'));
  if(!isInt(cols,1,50))v.push(violation('tableCols',Number(cols)||0,50,'range'));
  if(!Array.isArray(content.table))v.push(violation('table',0,0,'type'));
  else{
    if(isInt(rows,1,500)&&isInt(cols,1,50)){
      if(content.table.length!==rows*cols)v.push(violation('table',content.table.length,rows*cols,'cells'));
      if(rows*cols>limits.cells)v.push(violation('table',rows*cols,limits.cells,'cells'));
    }
    content.table.forEach((cell,i)=>{
      if(typeof cell!=='string')v.push(violation(`table[${i}]`,0,0,'type'));
      else if(B(cell)>limits.cell)v.push(violation(`table[${i}]`,B(cell),limits.cell));
    });
  }
  if('tableMeta' in content){
    if(!Array.isArray(content.tableMeta))v.push(violation('tableMeta',0,0,'type'));
    else content.tableMeta.forEach((m,i)=>{
      if(!isObj(m))return v.push(violation(`tableMeta[${i}]`,0,0,'type'));
      for(const key of Object.keys(m))if(!['bg','align'].includes(key))v.push(violation(`tableMeta[${i}].${key}`,0,0,'unknown-key'));
    });
  }
  if('tableStyle' in content&&!isInt(Number(content.tableStyle),1,6))v.push(violation('tableStyle',0,6,'range'));
  if('styleId' in content&&!isInt(Number(content.styleId),1,10))v.push(violation('styleId',0,10,'range'));
  if('contactExtras' in content){
    if(!Array.isArray(content.contactExtras)||content.contactExtras.length>9)v.push(violation('contactExtras',0,9,'shape'));
    else content.contactExtras.forEach((list,i)=>{
      if(!Array.isArray(list)||list.length>50)return v.push(violation(`contactExtras[${i}]`,list?.length??0,50,'shape'));
      list.forEach((html,j)=>{
        if(typeof html!=='string')return v.push(violation(`contactExtras[${i}][${j}]`,0,0,'type'));
        if(B(html)>limits.cell)v.push(violation(`contactExtras[${i}][${j}]`,B(html),limits.cell));
      });
    });
  }
  if('extraTables' in content){
    if(!Array.isArray(content.extraTables)||content.extraTables.length>limits.extraTables)v.push(violation('extraTables',content.extraTables?.length??0,limits.extraTables,'shape'));
    else content.extraTables.forEach((t,i)=>{
      if(!isObj(t))return v.push(violation(`extraTables[${i}]`,0,0,'type'));
      const r=Number(t.rows),c=Number(t.cols);
      if(!isInt(r,1,500))v.push(violation(`extraTables[${i}].rows`,r||0,500,'range'));
      if(!isInt(c,1,50))v.push(violation(`extraTables[${i}].cols`,c||0,50,'range'));
      if(isInt(r,1,500)&&isInt(c,1,50)){
        if(!Array.isArray(t.cells)||t.cells.length!==r*c)v.push(violation(`extraTables[${i}].cells`,t.cells?.length??0,r*c,'cells'));
        else t.cells.forEach((html,j)=>{if(typeof html!=='string')v.push(violation(`extraTables[${i}].cells[${j}]`,0,0,'type'));else if(B(html)>limits.cell)v.push(violation(`extraTables[${i}].cells[${j}]`,B(html),limits.cell));});
      }
      if(t.hasHeaders&&(!Array.isArray(t.headers)||t.headers.length!==c))v.push(violation(`extraTables[${i}].headers`,t.headers?.length??0,c,'shape'));
      else if(Array.isArray(t.headers))t.headers.forEach((html,j)=>{if(typeof html!=='string')v.push(violation(`extraTables[${i}].headers[${j}]`,0,0,'type'));else if(B(html)>limits.cell)v.push(violation(`extraTables[${i}].headers[${j}]`,B(html),limits.cell));});
    });
  }
  const total=B(JSON.stringify(content));
  if(total>limits.page)v.push(violation('page',total,limits.page,'total'));
  return v;
}
const PAGE_PAYLOAD_ERROR=()=>Object.assign(new Error('APP_INVALID_PAGE_PAYLOAD'),{code:'22023',details:'payload rejected',hint:null});
module.exports={validatePageContent,defaultLimits,PAGE_PAYLOAD_ERROR,B,LEGACY_KEYS,EXTRA_KEYS,NATIVE_KEYS};
