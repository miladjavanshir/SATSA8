'use strict';
/* jsdom + fake IndexedDB + a mock Supabase client, driving the real cloud.js. */
const fs=require('fs'),path=require('path');
const {JSDOM}=require('jsdom');
const FIDB=require('fake-indexeddb');
const {validatePageContent,defaultLimits,PAGE_PAYLOAD_ERROR}=require('./contract');
const ROOT=path.join(__dirname,'..');

/* Chainable PostgREST-style builder that resolves against a handler. */
function builder(exec){
  const state={};
  const api={
    select(cols){state.select=cols;return api;},
    eq(col,val){state.eq=state.eq||{};state.eq[col]=val;return api;},
    order(){return api;}, limit(){return api;},
    maybeSingle(){state.single=true;return api;},
    retry(){return api;}, abortSignal(){return api;},
    then(resolve,reject){return Promise.resolve().then(()=>exec(state)).then(resolve,reject);},
    catch(reject){return api.then(v=>v,reject);}
  };
  return api;
}

function createServer({limits=defaultLimits(),rpcDelayMs=0,contract=null}={}){
  const pages=new Map(),profiles=new Map();
  const calls=[];
  const server={
    limits,pages,profiles,calls,failNext:null,contract,nativeExtras:!!contract?.nativeExtras,
    setPage(pageId,content,version=1){pages.set(Number(pageId),{page_id:Number(pageId),content,version,updated_at:new Date().toISOString()});},
    client(){
      return {
        rpc(name,args){
          calls.push({name,args});
          return builder(async()=>{
            if(rpcDelayMs)await new Promise(r=>setTimeout(r,rpcDelayMs));
            if(server.failNext){
              const error=server.failNext;server.failNext=null;
              if(error==='network')throw Object.assign(new Error('Failed to fetch'),{code:'',status:0});
              throw error;
            }
            if(name==='app_page_contract'){
              if(!server.contract)throw Object.assign(new Error('Could not find the function public.app_page_contract in the schema cache'),{code:'PGRST202'});
              return {data:server.contract,error:null};
            }
            if(name==='app_claim_company_page'){
              const pageId=Number(args.p_page_id);
              if(!Number.isInteger(pageId)||pageId<1)throw Object.assign(new Error('APP_INVALID_PAGE'),{code:'22023'});
              return {data:{user_id:args.p_user_id,page_id:pageId},error:null};
            }
            if(name==='app_save_page')return {data:savePage(args),error:null};
            if(name==='app_save_profile')return {data:saveProfile(args),error:null};
            throw Object.assign(new Error('Could not find the function '+name),{code:'PGRST202'});
          });
        },
        from(table){
          return builder(async(state)=>{
            if(table==='app_pages'){
              const id=state.eq?.page_id;
              const row=pages.get(Number(id));
              return {data:state.single?(row||null):(row?[row]:[]),error:null};
            }
            if(table==='app_profiles'){
              const row=profiles.get(state.eq?.user_id);
              return {data:state.single?(row||null):(row?[row]:[]),error:null};
            }
            if(table==='app_company_memberships')return {data:null,error:null};
            return {data:null,error:null};
          });
        }
      };
    }
  };
  // capture eq() values for from()
  const originalFrom=server.client;
  function savePage(args){
    const {p_page_id,p_content,p_base_version}=args;
    const id=Number(p_page_id);
    const effective={...limits,allowNative:limits.allowNative||!!server.nativeExtras};
    const violations=validatePageContent(p_content,effective);
    if(violations.length)throw PAGE_PAYLOAD_ERROR();
    const current=pages.get(id);
    const version=Number(current?.version||0);
    if(Number(p_base_version)!==version){
      throw Object.assign(new Error('APP_VERSION_CONFLICT'),{code:'40001'});
    }
    const row={page_id:id,content:p_content,version:version+1,updated_at:new Date().toISOString()};
    pages.set(id,row);
    return row;
  }
  function saveProfile(args){
    const {p_user_id,p_profile,p_base_version}=args;
    const current=profiles.get(p_user_id);
    const version=Number(current?.version||0);
    if(Number(p_base_version)!==version)throw Object.assign(new Error('APP_VERSION_CONFLICT'),{code:'40001'});
    const row={user_id:p_user_id,profile:p_profile,version:version+1,updated_at:new Date().toISOString()};
    profiles.set(p_user_id,row);
    return row;
  }
  server.client=()=>originalFrom.call(server);
  return server;
}

function makeWindow(server){
  const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'https://example.test/',runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window;
  if(!w.CSS)w.CSS={};
  w.CSS.supports=()=>true;
  w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;
  w.crypto=require('crypto').webcrypto;
  const proto=w.CSSStyleDeclaration&&w.CSSStyleDeclaration.prototype;
  if(proto&&!proto[Symbol.iterator])proto[Symbol.iterator]=function*(){for(let i=0;i<this.length;i++)yield this.item(i);};
  w.indexedDB=FIDB.indexedDB;w.IDBKeyRange=FIDB.IDBKeyRange;
  w.eval(fs.readFileSync(path.join(ROOT,'purify.min.js'),'utf8'));
  const client=server?server.client():null;
  w.getSupabaseClient=()=>client;
  w.supabase={createClient:()=>client};
  w.eval(fs.readFileSync(process.env.CLOUD_FILE||path.join(ROOT,'cloud.js'),'utf8'));
  return w;
}

let dbCounter=0;
function makeDb(w){
  const name='test-db-'+(++dbCounter);
  return new Promise((resolve,reject)=>{
    const request=w.indexedDB.open(name,1);
    request.onupgradeneeded=()=>{
      const d=request.result;
      w.BookCloud.upgrade(d);                       // cloud_queue + cloud_meta
      if(!d.objectStoreNames.contains('richTexts')){
        const pages=d.createObjectStore('richTexts',{keyPath:'pageId'});
        pages.createIndex('by_updatedAt','updatedAt',{unique:false});
      }
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

module.exports={createServer,makeWindow,makeDb,defaultLimits,validatePageContent};
