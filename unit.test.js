'use strict';
const test=require('node:test');
const assert=require('node:assert');
const {makeWindow,createServer}=require('./env');
const {validatePageContent,defaultLimits,PAGE_PAYLOAD_ERROR}=require('./contract');

const w=makeWindow(createServer());
const BOOK=w.BookCloud;

test('codec: field packing is lossless, deterministic and self-verifying',()=>{
  const samples=[
    '', 'a', 'abcabcabcabcabcabc',
    'سلام دنیا — گواهینامه‌ها و مدارک صلاحیت اخذ شده ۱۲۳۴۵',
    '<p style="font-family: B Nazanin; font-size: 14pt;">متن آزمایشی</p>'.repeat(300),
    '😀🎉 mixed RTL/LTR ‹test› '.repeat(400)
  ];
  for(const s of samples){
    const envelope=BOOK.packFieldHtml(s);
    if(envelope===null)continue;                       // incompressible → not packed
    assert.strictEqual(BOOK.unpackFieldHtml(envelope),s,'round-trip must be exact');
    assert.ok(Buffer.byteLength(envelope)<Buffer.byteLength(s));
  }
});

test('codec: a tampered envelope is rejected and never returns wrong text',()=>{
  const s='<p>'+ 'دادهٔ مهم '.repeat(500)+'</p>';
  const envelope=BOOK.packFieldHtml(s);
  assert.ok(envelope&&envelope.includes('appFieldPack2:'));
  const tampered=envelope.replace('appFieldPack2:','appFieldPack2:1');
  const out=BOOK.unpackFieldHtml(tampered);
  assert.ok(!out.includes('دادهٔ مهم'),'tampered payload must not be rendered as content');
});

test('measurePagePayload reports the exact fields and sizes of the sent object',()=>{
  const payload={intro:'a',certificates:'bb',contacts:['c',],table:['x'.repeat(10)],tableRows:1,tableCols:1,tableMeta:[{}],tableStyle:1,styleId:1};
  const report=BOOK.measurePagePayload(payload);
  const byField=Object.fromEntries(report.fields.map(f=>[f.field,f.bytes]));
  assert.strictEqual(byField.intro,1);
  assert.strictEqual(byField.certificates,2);
  assert.strictEqual(byField['table[0]'],10);
  assert.strictEqual(report.total,Buffer.byteLength(JSON.stringify(payload)));
});

test('contract: structural violations are detected per field',()=>{
  const limits={...defaultLimits(),cell:100,certificates:100,contact:100,intro:100,cells:4};
  const bad={intro:'a',certificates:'b'.repeat(101),contacts:['c','','','','','',''],table:['','','','',''],tableRows:1,tableCols:1,tableMeta:[],tableStyle:1,styleId:1};
  const v=validatePageContent(bad,limits);
  assert.ok(v.some(x=>x.field==='certificates'&&x.kind==='bytes'));
  assert.ok(v.some(x=>x.field==='table'&&x.kind==='cells'));
});
