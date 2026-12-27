'use strict';
/* Boots the real index.html in jsdom (all local scripts evaluated in order) and
   asserts the application initialises without a runtime exception, with the new
   cloud.js in place. Network calls are expected to fail and must degrade. */
const test=require('node:test');
const assert=require('node:assert');
const fs=require('fs');
const path=require('path');
const {JSDOM}=require('jsdom');
require('fake-indexeddb/auto');
const ROOT=path.join(__dirname,'..');

function boot(){
  const html=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
  const errors=[];
  const dom=new JSDOM(html,{
    url:'https://example.test/',runScripts:'outside-only',resources:undefined,pretendToBeVisual:true,
    beforeParse(window){
      window.indexedDB=globalThis.indexedDB;
      window.IDBKeyRange=globalThis.IDBKeyRange;
      if(!window.CSS)window.CSS={};
      window.CSS.supports=()=>true;
      const proto=window.CSSStyleDeclaration&&window.CSSStyleDeclaration.prototype;
      if(proto&&!proto[Symbol.iterator])proto[Symbol.iterator]=function*(){for(let i=0;i<this.length;i++)yield this.item(i);};
      window.fetch=()=>Promise.reject(new Error('offline in smoke test'));
      if(!window.matchMedia)window.matchMedia=()=>({matches:false,media:'',onchange:null,
        addEventListener(){},removeEventListener(){},addListener(){},removeListener(){},dispatchEvent(){return false;}});
      window.console.error=(...args)=>errors.push(args.map(String).join(' '));
      window.addEventListener('error',event=>errors.push('window.error: '+(event.error&&event.error.message||event.message)));
      window.addEventListener('unhandledrejection',event=>errors.push('unhandled: '+(event.reason&&event.reason.message||event.reason)));
    }
  });
  // Evaluate every <script> in document order exactly as a browser would:
  // external files from disk, inline blocks from their text content.
  const scripts=[...dom.window.document.querySelectorAll('script')];
  for(const element of scripts){
    const src=element.getAttribute('src');
    if(src){
      const file=path.join(ROOT,src.split('?')[0]);
      if(!fs.existsSync(file)){errors.push('missing script '+src);continue;}
      try{dom.window.eval(fs.readFileSync(file,'utf8'));}
      catch(error){errors.push('script '+src+' threw: '+error.message);}
    }else{
      try{dom.window.eval(element.textContent||'');}
      catch(error){errors.push('inline script threw: '+error.message);}
    }
  }
  return {dom,w:dom.window,errors};
}

test('the application boots with the new cloud.js and no uncaught exception',()=>{
  const {w,errors}=boot();
  assert.deepStrictEqual(errors.filter(e=>!/offline in smoke test|channel closed/i.test(e)),[],
    'no runtime error may occur while booting');
  assert.strictEqual(typeof w.BookCloud.create,'function');
  assert.strictEqual(typeof w.BookCloud.diagnosePage,'function');
  assert.ok(typeof w.BookCloud.limits().certificates==='number');
  assert.ok(w.document.body);
  // The page keeps timers alive on purpose (45 s refresh, retry backoff); the
  // window is intentionally left open and the runner is started with
  // --test-force-exit so those timers cannot outlive the suite.
});
