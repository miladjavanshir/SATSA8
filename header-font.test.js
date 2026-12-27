'use strict';
/* Regression test: table headers default to Tahoma / 14px / Bold in both the
   standard layout and the free-design layout (page 86), while an explicit
   inline format chosen by the signed-in page owner still overrides the
   default. Runs against the real index.html stylesheets via jsdom. */
const test=require('node:test');
const assert=require('node:assert');
const fs=require('fs');
const path=require('path');
const {JSDOM}=require('jsdom');
const ROOT=path.join(__dirname,'..');

function boot(){
  const html=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
  const dom=new JSDOM(html,{url:'https://example.test/',pretendToBeVisual:true});
  return {w:dom.window,d:dom.window.document};
}
function makeTh(d,cls,wrapCls){
  const wrap=wrapCls?d.createElement('div'):null;
  if(wrap)wrap.className=wrapCls;
  const t=d.createElement('table');t.className=cls;
  const thead=d.createElement('thead'),tr=d.createElement('tr'),th=d.createElement('th');
  th.textContent='عنوان ستون';
  tr.appendChild(th);thead.appendChild(tr);t.appendChild(thead);
  (wrap||d.body).appendChild(t);
  if(wrap)d.body.appendChild(wrap);
  return th;
}
const isBold=fw=>fw==='700'||fw==='bold'||Number(fw)>=700;

test('standard layout: headers default to Tahoma 14px Bold (main + extra tables)',()=>{
  const {w,d}=boot();
  d.body.removeAttribute('data-free-table');
  for(const th of [makeTh(d,'data-table'),makeTh(d,'extra-data-table','extra-table-card')]){
    const s=w.getComputedStyle(th);
    assert.match(s.fontFamily,/Tahoma/i,'font-family must be Tahoma, got: '+s.fontFamily);
    assert.strictEqual(s.fontSize,'14px','font-size must be 14px, got: '+s.fontSize);
    assert.ok(isBold(s.fontWeight),'font-weight must be Bold, got: '+s.fontWeight);
  }
});

test('free-design layout (page 86): headers also default to Tahoma 14px Bold',()=>{
  const {w,d}=boot();
  d.body.setAttribute('data-free-table','1');
  const s=w.getComputedStyle(makeTh(d,'data-table'));
  assert.match(s.fontFamily,/Tahoma/i,'font-family must be Tahoma, got: '+s.fontFamily);
  assert.strictEqual(s.fontSize,'14px','font-size must be 14px, got: '+s.fontSize);
  assert.ok(isBold(s.fontWeight),'font-weight must be Bold, got: '+s.fontWeight);
});

test('an explicit owner format on a header overrides the default (both layouts)',()=>{
  const {w,d}=boot();
  for(const free of ['0','1']){
    d.body.setAttribute('data-free-table',free);
    const th=makeTh(d,'data-table');
    const span=d.createElement('span');
    span.textContent='عنوان سفارشی';
    span.setAttribute('style','font-family: Arial; font-size: 20px; font-weight: 400;');
    th.textContent='';th.appendChild(span);
    const s=w.getComputedStyle(span);
    assert.match(s.fontFamily,/Arial/i,'inline font-family must win, got: '+s.fontFamily);
    assert.strictEqual(s.fontSize,'20px','inline font-size must win, got: '+s.fontSize);
    assert.ok(!isBold(s.fontWeight),'inline font-weight must win, got: '+s.fontWeight);
  }
});
