'use strict';
/* Regression suite over the 50 real pages of the production database
   (read-only snapshot taken 2026-12-19, stored in forensics/backup). */
const test=require('node:test');
const assert=require('node:assert');
const fs=require('fs');
const path=require('path');
const {makeWindow,createServer}=require('./env');
const {validatePageContent,defaultLimits}=require('./contract');

const BACKUP=[path.join(__dirname,'..','backup','app_pages_backup_2026-12-19.json'),path.join(__dirname,'..','..','forensics','backup','app_pages_backup.json')].find(p=>fs.existsSync(p))||path.join(__dirname,'..','backup','app_pages_backup_2026-12-19.json');
const hasBackup=fs.existsSync(BACKUP);
const pages=hasBackup?JSON.parse(fs.readFileSync(BACKUP,'utf8')).pages:{};

const w=makeWindow(createServer());
const BOOK=w.BookCloud;
function textOf(html){
  const div=w.document.createElement('div');
  div.innerHTML=String(html||'');
  return (div.textContent||'').replace(/\s+/g,' ').trim();
}
function imageCount(html){
  const div=w.document.createElement('div');
  div.innerHTML=String(html||'');
  return div.querySelectorAll('img').length;
}

test('every production page passes the strict contract after enforcement',{skip:!hasBackup},()=>{
  const strict={...defaultLimits(),certificates:128*1024,contact:64*1024,cell:32*1024,page:512*1024,cells:8000};
  // The client adopts the limits the database advertises (app_page_contract).
  BOOK.bindContract({version:2,limits:strict});
  const failures=[];
  for(const [pid,row] of Object.entries(pages)){
    const clean=BOOK.cleanPage(row.content);
    assert.ok(clean,`page ${pid} must normalise`);
    // Build the exact object the RPC receives through the real send path.
    const sent=w.__serverPageContentForTest?w.__serverPageContentForTest(clean):null;
    assert.ok(sent,`page ${pid} must produce a server payload`);
    const violations=validatePageContent(sent,strict);
    if(violations.length)failures.push({page:Number(pid),violations:violations.slice(0,5)});
  }
  assert.deepStrictEqual(failures,[],'no page may violate the strict contract after enforcement');
});

test('production pages keep their visible text and images through packing',{skip:!hasBackup},()=>{
  const strict={...defaultLimits(),certificates:128*1024,contact:64*1024,cell:32*1024,page:512*1024,cells:8000};
  BOOK.bindContract({version:2,limits:strict});
  const failures=[];
  for(const [pid,row] of Object.entries(pages)){
    const clean=BOOK.cleanPage(row.content);
    const sent=w.__serverPageContentForTest?w.__serverPageContentForTest(clean):null;
    // emulate storage + read back
    const back=BOOK.cleanPage(sent);
    const pairs=[['intro',clean.intro,back.intro],['certificates',clean.certificates,back.certificates]];
    clean.table.forEach((cell,index)=>pairs.push([`table[${index}]`,cell,back.table[index]]));
    clean.contacts.forEach((contact,index)=>pairs.push([`contacts[${index}]`,contact,back.contacts[index]]));
    for(const [field,before,after] of pairs){
      if(textOf(before)!==textOf(after)||imageCount(before)!==imageCount(after)){
        failures.push({page:Number(pid),field,before:textOf(before).slice(0,60),after:textOf(after).slice(0,60)});
      }
    }
  }
  assert.deepStrictEqual(failures,[],'visible content must survive the transport unchanged');
});
