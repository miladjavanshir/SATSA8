/*
 * book-effects.js — جلد واقعی‌نما + ورق‌زدن سه‌بعدی
 * مستقل از مدل داده و منطق ذخیره/ویرایش برنامهٔ اصلی.
 */
(()=>{'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>Array.from(r.querySelectorAll(s));
const store={get(k,d){try{const x=localStorage.getItem('ux:'+k);return x===null?d:JSON.parse(x)}catch(_){return d}},set(k,v){try{localStorage.setItem('ux:'+k,JSON.stringify(v))}catch(_){}}};
const S=(fa,en)=>document.documentElement.lang==='en'?en:fa;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const iconBook='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22Z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20M8 7h8M8 11h8"/></svg>';
const iconBack='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H4v17h13.5A2.5 2.5 0 0 1 20 22Z"/><path d="M20 18.5A2.5 2.5 0 0 0 17.5 16H4M8 7h8M8 11h6"/></svg>';
const iconGear='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.4"/><path d="M12 2.8v2.2M12 19v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.8 12H5M19 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/></svg>';
let overlay,openBtn,backOverlay,backCloseBtn,coverOpen=false,backOpen=false,lastFocus=null,lastPage=null,pendingFlip=null,flipTimer=null,observer=null;

function totalPages(){
  const x=$('#ofTotalPages')?.textContent||'';
  const n=x.replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).match(/\d+/);
  return n?Number(n[0])||94:94;
}
function currentPage(){return Number($('#pageNumber')?.value)||1}
function buildCover(){
  const dock=$('#uxDock');
  if(dock){
    const b=document.createElement('button');
    b.type='button';b.className='ux-dock-btn ux-cover-dock';b.dataset.bookCover='open';
    b.innerHTML=`${iconBook}<span class="ux-dock-label"></span>`;
    b.title=S('نمایش جلد کتاب','Show book cover');
    const before=$('[data-ux="search"]',dock);
    before?dock.insertBefore(b,before):dock.append(b);
    b.addEventListener('click',openCover);
    const bb=document.createElement('button');
    bb.type='button';bb.className='ux-dock-btn ux-back-cover-dock';bb.dataset.bookCover='back';
    bb.innerHTML=`${iconBack}<span class="ux-dock-label"></span>`;
    bb.title=S('نمایش جلد پشت','Show back cover');
    before?dock.insertBefore(bb,before):dock.append(bb);
    bb.addEventListener('click',openBackCover);
  }
  document.body.insertAdjacentHTML('beforeend',`
    <div class="ux-book-cover" id="uxBookCover" hidden role="dialog" aria-modal="true" aria-labelledby="uxCoverTitle">
      <button type="button" class="ux-cover-close" id="uxCoverClose">× <span></span></button>
      <div class="ux-book-cover-stage">
        <div class="ux-book-cover-shadow" aria-hidden="true"></div>
        <div class="ux-book-cover-pages" aria-hidden="true"></div>
        <div class="ux-book-spine" aria-hidden="true"></div>
        <section class="ux-book-cover-front">
          <div class="ux-cover-topline" id="uxCoverOrg"></div>
          <div class="ux-cover-rule"></div>
          <div class="ux-cover-seal" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M7 12.5A5.5 5.5 0 0 1 12.5 7H40v31H12.5A5.5 5.5 0 0 0 7 43.5Z"/><path d="M7 35a5.5 5.5 0 0 1 5.5-5.5H40M14 14h17M14 20h17M14 26h11"/><path d="m32 24 3 3 6-7"/></svg></div>
          <h1 class="ux-cover-title" id="uxCoverTitle"></h1>
          <p class="ux-cover-subtitle" id="uxCoverSubtitle"></p>
          <span class="ux-cover-count" id="uxCoverCount"></span>
          <button type="button" class="ux-cover-open" id="uxCoverOpen">${iconBook}<span></span></button>
          <span class="ux-cover-bottom" id="uxCoverBottom"></span>
          <span class="ux-cover-credit" id="uxCoverCredit" data-no-auto-translate>طرّاح و برنامه‌نویس: میلاد جوانشیر</span>
        </section>
      </div>
    </div>
    <div class="ux-book-back-cover" id="uxBookBackCover" hidden role="dialog" aria-modal="true" aria-labelledby="uxBackTitle">
      <button type="button" class="ux-cover-close" id="uxBackCoverTopClose">× <span></span></button>
      <div class="ux-book-back-stage">
        <div class="ux-book-back-shadow" aria-hidden="true"></div>
        <div class="ux-book-back-pages" aria-hidden="true"></div>
        <div class="ux-book-back-spine" aria-hidden="true"></div>
        <section class="ux-book-back-panel">
          <div class="ux-back-inner">
            <div class="ux-back-emblem" aria-hidden="true">${iconGear}</div>
            <span class="ux-back-kicker" id="uxBackKicker"></span>
            <h2 class="ux-back-title" id="uxBackTitle"></h2>
            <div class="ux-back-rule"></div>
            <p class="ux-back-desc" id="uxBackDesc"></p>
            <span class="ux-back-edition-line" id="uxBackEditionTitle"></span>
            <div class="ux-back-actions">
              <button type="button" class="ux-back-btn" id="uxBackReturn"></button>
              <button type="button" class="ux-back-btn is-secondary" id="uxBackToFront"></button>
            </div>
          </div>
        </section>
      </div>
    </div>
    <div class="ux-page-turn-stage" id="uxPageTurnStage" hidden></div>
  `);
  overlay=$('#uxBookCover');openBtn=$('#uxCoverOpen');
  backOverlay=$('#uxBookBackCover');backCloseBtn=$('#uxBackReturn');
  $('#uxCoverClose').addEventListener('click',closeCover);
  openBtn.addEventListener('click',closeCover);
  overlay.addEventListener('click',e=>{if(e.target===overlay)closeCover()});
  $('#uxBackCoverTopClose').addEventListener('click',closeBackCover);
  backCloseBtn.addEventListener('click',closeBackCover);
  $('#uxBackToFront').addEventListener('click',()=>{closeBackCover(true);showCover()});
  backOverlay.addEventListener('click',e=>{if(e.target===backOverlay)closeBackCover()});
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape')return;
    if(coverOpen){e.preventDefault();closeCover()}
    else if(backOpen){e.preventDefault();closeBackCover()}
  });
  updateCoverLabels();
  new MutationObserver(updateCoverLabels).observe(document.documentElement,{attributes:true,attributeFilter:['lang','dir']});
  if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)document.body.classList.add('ux-reduce-motion');
}
function setCoverTitle(node,title){
  if(!node)return;
  const isEnglish=document.documentElement.lang==='en';
  let lines;
  if(!isEnglish&&title.includes('کتاب دیجیتالی')){
    lines=['کتاب دیجیتالی','توانمندی‌های اعضای','انجمن سازندگان','تجهیزات صنعتی ایران'];
  }else if(isEnglish&&/Digital/i.test(title)){
    lines=['Digital Capabilities','of Members of Iran’s','Industrial Equipment','Manufacturers Association'];
  }else{
    const words=String(title).split(/\s+/).filter(Boolean);lines=[];let line='';
    const max=isEnglish?22:17;
    for(const word of words){
      if(line&&Array.from(line+' '+word).length>max){lines.push(line);line=word;}else line+=(line?' ':'')+word;
    }
    if(line)lines.push(line);
    if(lines.length>4){const tail=lines.splice(3).join(' ');lines.push(tail);}
  }
  node.replaceChildren();
  lines.forEach((line,i)=>{const span=document.createElement('span');span.className=i===0?'ux-cover-kicker':'ux-cover-title-line';span.textContent=line;node.appendChild(span);});
}
function updateCoverLabels(){
  const title=$('#mainTitle')?.textContent?.trim()||S('کتاب دیجیتالی توانمندی‌ها','Digital Book of Capabilities');
  const org=$('#orgSubTitle')?.textContent?.trim()||S('کتاب توانمندی‌ها','Capabilities book');
  const coverTitle=$('#uxCoverTitle');setCoverTitle(coverTitle,title);
  const coverOrg=$('#uxCoverOrg');if(coverOrg)coverOrg.textContent=org;
  const sub=$('#uxCoverSubtitle');if(sub)sub.textContent=S('کتاب دیجیتالی توانمندی‌های اعضا','Digital capabilities directory');
  const count=$('#uxCoverCount');if(count)count.textContent=`${S('مجموعهٔ کامل','Complete collection')} · ${document.documentElement.lang==='en'?totalPages():String(totalPages()).replace(/\d/g,d=>'۰۱۲۳۴۵۶۷۸۹'[+d])} ${S('صفحه','pages')}`;
  const close=$('#uxCoverClose');if(close){const s=$('span',close);if(s)s.textContent=S('رفتن به کتاب','Continue to book');close.setAttribute('aria-label',S('رفتن به کتاب','Continue to book'));}
  const btn=$('#uxCoverOpen');if(btn){const s=$('span',btn);if(s)s.textContent=S('باز کردن کتاب','Open the book');}
  const bottom=$('#uxCoverBottom');if(bottom)bottom.textContent=S('برای ورق‌زدن، صفحه‌ها را لمس کنید یا از کلیدهای ناوبری کمک بگیرید','Swipe pages or use the navigation controls to turn the book');
  const credit=$('#uxCoverCredit');if(credit)credit.textContent='طرّاح و برنامه‌نویس: میلاد جوانشیر';
  const dock=$('.ux-cover-dock');if(dock){const s=$('.ux-dock-label',dock);if(s)s.textContent=S('جلد','Cover');dock.title=S('نمایش جلد کتاب','Show book cover');dock.setAttribute('aria-label',S('باز کردن جلد کتاب','Open the book cover'));}
  const backDock=$('.ux-back-cover-dock');if(backDock){const s=$('.ux-dock-label',backDock);if(s)s.textContent=S('پشت جلد','Back');backDock.title=S('نمایش جلد پشت کتاب','Show back cover');backDock.setAttribute('aria-label',S('باز کردن جلد پشت کتاب','Open the back cover'));}
  const bk=$('#uxBackKicker');if(bk)bk.textContent=S('انجمن سازندگان تجهیزات صنعتی ایران','Iran Industrial Equipment Manufacturers Association');
  const bt=$('#uxBackTitle');if(bt)bt.textContent=S('مرجع دیجیتال توانمندی‌های صنعتی','Digital Industrial Capabilities Directory');
  const bd=$('#uxBackDesc');if(bd)bd.textContent=S('معرفی شرکت‌ها، تجهیزات و توانمندی‌های اعضای انجمن','Member company profiles, equipment and capabilities');
  const be=$('#uxBackEditionTitle');if(be)be.textContent=`${S('مجموعهٔ کامل','Complete edition')} · ${document.documentElement.lang==='en'?totalPages():String(totalPages()).replace(/\d/g,d=>'۰۱۲۳۴۵۶۷۸۹'[+d])} ${S('صفحه','pages')}`;
  const bc=$('#uxBackCoverTopClose');if(bc){const s=$('span',bc);if(s)s.textContent=S('بستن','Close');bc.setAttribute('aria-label',S('بستن جلد پشت','Close back cover'));}
  const br=$('#uxBackReturn');if(br)br.textContent=S('بازگشت به کتاب','Back to book');
  const bf=$('#uxBackToFront');if(bf)bf.textContent=S('مشاهدهٔ جلد رو','Front cover');
}
function showCover(){
  if(!overlay||coverOpen)return;
  if(!overlay.contains(document.activeElement)&&!backOverlay?.contains(document.activeElement))lastFocus=document.activeElement;
  coverOpen=true;
  overlay.hidden=false;overlay.classList.remove('is-opening');
  document.body.classList.add('book-cover-open','ux-scroll-lock');
  setTimeout(()=>openBtn?.focus({preventScroll:true}),40);
  store.set('coverSeenIndustrial',true);
}
function closeCover(){
  if(!overlay||!coverOpen)return;
  overlay.classList.add('is-opening');
  const reduced=(document.body.classList.contains('ux-reduce-motion')||document.body.classList.contains('low-power-mode'))||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const finish=()=>{
    coverOpen=false;overlay.hidden=true;overlay.classList.remove('is-opening');
    document.body.dataset.bookOpenedAt=String(Date.now());
    document.body.classList.remove('book-cover-open');
    if(!document.querySelector('#uxPalette:not([hidden]),#uxHelp:not([hidden]),#uxTourCard:not([hidden])'))document.body.classList.remove('ux-scroll-lock');
    if(lastFocus?.isConnected)try{lastFocus.focus({preventScroll:true})}catch(_){}
    document.dispatchEvent(new CustomEvent('ux:bookopened'));
  };
  if(reduced)finish();else setTimeout(finish,920);
  store.set('coverSeenIndustrial',true);
}
function showBackCover(){
  if(!backOverlay||backOpen)return;
  if(coverOpen){coverOpen=false;overlay.hidden=true;overlay.classList.remove('is-opening');}
  if(!overlay?.contains(document.activeElement)&&!backOverlay.contains(document.activeElement))lastFocus=document.activeElement;
  backOpen=true;
  backOverlay.hidden=false;backOverlay.classList.remove('is-closing');
  document.body.classList.add('book-cover-open','ux-scroll-lock');
  setTimeout(()=>backCloseBtn?.focus({preventScroll:true}),40);
}
function closeBackCover(immediate=false){
  if(!backOverlay||!backOpen)return;
  backOverlay.classList.add('is-closing');
  const reduced=immediate||(document.body.classList.contains('ux-reduce-motion')||document.body.classList.contains('low-power-mode'))||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const finish=()=>{
    backOpen=false;backOverlay.hidden=true;backOverlay.classList.remove('is-closing');
    if(!coverOpen)document.body.classList.remove('book-cover-open');
    if(!coverOpen&&!document.querySelector('#uxPalette:not([hidden]),#uxHelp:not([hidden]),#uxTourCard:not([hidden])'))document.body.classList.remove('ux-scroll-lock');
    if(!immediate&&lastFocus?.isConnected)try{lastFocus.focus({preventScroll:true})}catch(_){}
  };
  if(reduced)finish();else setTimeout(finish,760);
}
function openCover(){
  if(coverOpen)return;
  if(backOpen)closeBackCover(true);
  if($('#uxPalette')&&!$('#uxPalette').hidden){$('#uxPalette').hidden=true;document.body.classList.remove('ux-scroll-lock')}
  if($('#uxHelp')&&!$('#uxHelp').hidden){$('#uxHelp').hidden=true;document.body.classList.remove('ux-scroll-lock')}
  showCover();
}
function openBackCover(){
  if(backOpen)return;
  if($('#uxPalette')&&!$('#uxPalette').hidden){$('#uxPalette').hidden=true;document.body.classList.remove('ux-scroll-lock')}
  if($('#uxHelp')&&!$('#uxHelp').hidden){$('#uxHelp').hidden=true;document.body.classList.remove('ux-scroll-lock')}
  showBackCover();
}
function ready(){return document.documentElement.dataset.appReady==='true'}
function isPageReload(){
  try{
    const nav=performance.getEntriesByType?.('navigation')?.[0];
    if(nav&&nav.type)return nav.type==='reload';
    if(performance.navigation)return performance.navigation.type===1;
  }catch(_){}
  return false;
}
function waitForReady(){
  if(isPageReload()){
    try{sessionStorage.setItem('ux:coverSkippedOnReload','1');}catch(_){}
    return;
  }
  let shown=false;
  const launch=()=>{if(shown)return;shown=true;showCover();};
  if(ready()){
    setTimeout(launch,220);
    return;
  }
  const mo=new MutationObserver(()=>{
    if(!ready())return;mo.disconnect();
    setTimeout(launch,220);
  });
  mo.observe(document.documentElement,{attributes:true,attributeFilter:['data-app-ready']});
  setTimeout(launch,2500);
}

/* Capture the outgoing rendered page when navigation begins. After the new
   data reaches the DOM, turn that paper sheet away to reveal the new page. */
function cloneSnapshot(){
  const heading=$('#secAboutTitle')?.innerText?.trim()||$('#mainTitle')?.innerText?.trim()||S('کتاب توانمندی‌ها','Capabilities book');
  const intro=$('[data-editor="intro"] .editor')?.innerText?.trim()||'';
  const org=$('#orgSubTitle')?.innerText?.trim()||'';
  const page=currentPage();
  const rows=$$('#tableBody tr').slice(0,4).map(tr=>Array.from(tr.querySelectorAll('.cell-editor,.th-editor')).slice(0,3).map(c=>c.innerText.trim()).filter(Boolean)).filter(r=>r.length);
  const paper=document.createElement('article');
  paper.className='ux-page-paper';paper.dir=document.documentElement.dir||'rtl';paper.setAttribute('aria-hidden','true');
  const pageLabel=document.documentElement.lang==='en'?String(page):String(page).replace(/\d/g,d=>'۰۱۲۳۴۵۶۷۸۹'[+d]);
  paper.innerHTML=`<header class="ux-paper-head"><span>${esc(org)}</span><span>${esc(S('کتاب دیجیتالی توانمندی‌ها','Digital book of capabilities'))}</span></header>`+
    `<div class="ux-paper-rule"></div><h2>${esc(heading)}</h2>`+
    `<p class="ux-paper-intro">${esc(intro.slice(0,1250))}${intro.length>1250?'…':''}</p>`+
    (rows.length?`<div class="ux-paper-extract"><span>${esc(S('گزیده‌ای از اطلاعات این صفحه','A glimpse of this page'))}</span>${rows.map(row=>`<p>${row.map(x=>`<i>${esc(x.slice(0,120))}</i>`).join('<b>·</b>')}</p>`).join('')}</div>`:'')+
    `<footer class="ux-paper-foot"><i></i><span>${esc(pageLabel)}</span><i></i></footer>`;
  return {copy:paper};
}
function startFlip(pending){
  if(!pending||!pending.copy||coverOpen)return;
  const stage=$('#uxPageTurnStage');if(!stage)return;
  stage.replaceChildren();stage.hidden=false;stage.classList.remove('is-closing');
  const rtl=pending.rtl,next=pending.to>pending.from;
  const leaf=document.createElement('div');
  leaf.className=`ux-page-turn-leaf ${next?(rtl?'is-next-rtl':'is-next-ltr'):(rtl?'is-prev-rtl':'is-prev-ltr')}`;
  leaf.style.width=`${innerWidth}px`;leaf.style.height=`${innerHeight}px`;leaf.style.inset='0';
  const front=document.createElement('div');front.className='ux-page-turn-front';
  front.append(pending.copy);
  const back=document.createElement('div');back.className='ux-page-turn-back';
  const number=document.createElement('span');number.className='ux-page-turn-number';
  number.textContent=String(pending.to).replace(/\d/g,d=>document.documentElement.lang==='en'?d:'۰۱۲۳۴۵۶۷۸۹'[+d]);
  back.append(number);leaf.append(front,back);stage.append(leaf);
  const duration=(document.body.classList.contains('ux-reduce-motion')||document.body.classList.contains('low-power-mode'))||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?0:1200;
  if(!duration){stage.hidden=true;stage.replaceChildren();return}
  clearTimeout(flipTimer);
  flipTimer=setTimeout(()=>{
    stage.classList.add('is-closing');
    setTimeout(()=>{stage.hidden=true;stage.classList.remove('is-closing');stage.replaceChildren()},220);
  },duration);
}
function observePage(){
  const main=$('#mainContent');if(!main)return;
  observer=new MutationObserver(records=>{
    if(!pendingFlip||coverOpen)return;
    if(!records.some(r=>r.type==='childList'||r.type==='characterData'))return;
    const p=pendingFlip;pendingFlip=null;
    requestAnimationFrame(()=>setTimeout(()=>startFlip(p),45));
  });
  observer.observe(main,{subtree:true,childList:true,characterData:true});
  lastPage=currentPage();
  document.addEventListener('app:pagechange',e=>{
    const to=Number(e.detail?.page)||currentPage(),from=lastPage;
    lastPage=to;
    if(!ready()||!from||to===from||coverOpen)return;
    document.body.dataset.bookNavigated='true';
    clearTimeout(flipTimer);pendingFlip=null;
    const snap=cloneSnapshot();if(!snap)return;
    pendingFlip={copy:snap.copy,from,to,rtl:document.documentElement.dir!=='ltr',at:Date.now()};
    setTimeout(()=>{if(pendingFlip?.to===to)pendingFlip=null},9000);
  });
  window.addEventListener('resize',()=>{if(pendingFlip)pendingFlip=null},{passive:true});
}

/* Touch flicks behave like physical page turns. Editable fields and table
   scrollers retain their native selection/scroll gestures. */
function bindSwipe(){
  const main=$('#mainContent');if(!main)return;
  let start=null;
  const ignored=t=>t?.closest?.('[contenteditable="true"],input,textarea,select,button,a,.table-scroll,.table-wrap,.ux-page-turn-stage,.modal,.ux-book-cover');
  main.addEventListener('touchstart',e=>{
    if(e.touches.length!==1||ignored(e.target)){start=null;return}
    const t=e.touches[0];start={x:t.clientX,y:t.clientY};
  },{passive:true});
  main.addEventListener('touchend',e=>{
    if(!start||!e.changedTouches.length){start=null;return}
    const t=e.changedTouches[0],dx=t.clientX-start.x,dy=t.clientY-start.y;start=null;
    if(Math.abs(dx)<74||Math.abs(dy)>90)return;
    const rtl=document.documentElement.dir!=='ltr';
    const next=rtl?dx<0:dx>0;
    const button=$(next?'#nextBtn':'#prevBtn');
    if(button&&!button.disabled){e.preventDefault();button.click()}
  },{passive:false});
}
function init(){buildCover();observePage();bindSwipe();waitForReady();}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
window.BookCover={open:openCover,close:closeCover,openBack:openBackCover,closeBack:closeBackCover,isOpen:()=>coverOpen,isBackOpen:()=>backOpen};
})();
