/* ==========================================================================
   ux.js — لایهٔ تجربهٔ کاربری (User-Experience Layer)
   --------------------------------------------------------------------------
   اهداف:
   ۱. ساده‌سازی رابط با «افشای تدریجی» (نوار تمها، ریبون جدول، وضعیت سرور)
   ۲. دسترسی سریع: نوار ابزار شناور + فرمانها (Ctrl/⌘+K) + میانبرها
   ۳. راهنمایی: تور اولین بازدید، پنجرهٔ راهنما، نوار نکته‌ها، اعلانهای خوانا
   ۴. حالت مطالعه، چاپ، دسترسپذیری و سازگاری کامل با RTL/LTR و تمهای برنامه
   --------------------------------------------------------------------------
   این فایل هیچ تابعی از برنامهٔ اصلی را بازنویسی نمی‌کند؛ فقط با کلیک روی
   دکمه‌ها و رویدادهای موجود (app:pagechange, #pageNumber change) کار می‌کند.
   ========================================================================== */
(()=>{'use strict';

/* ------------------------------ ابزارهای پایه ---------------------------- */
const $=(s,r=document)=>r.querySelector(s);
const $$=(s,r=document)=>Array.from(r.querySelectorAll(s));
const lang=()=>document.documentElement.lang==='en'?'en':'fa';
const S=(fa,en)=>lang()==='en'?en:fa;
const num=n=>lang()==='en'?String(n):String(n).replace(/\d/g,d=>'۰۱۲۳۴۵۶۷۸۹'[+d]);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=s=>String(s??'').toLowerCase()
  .replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
  .replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d))
  .replace(/[\u064B-\u0652\u0640\u200c]/g,'').replace(/\s+/g,' ').trim();
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const store={
  get(k,d){try{const v=localStorage.getItem('ux:'+k);return v===null?d:JSON.parse(v);}catch(_){return d;}},
  set(k,v){try{localStorage.setItem('ux:'+k,JSON.stringify(v));}catch(_){}}
};
const I=p=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICON={
  search:I('<circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.2 4.2"/>'),
  command:I('<path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6Z"/>'),
  help:I('<circle cx="12" cy="12" r="9"/><path d="M9.6 9a2.5 2.5 0 1 1 3.6 2.2c-.8.5-1.2 1-1.2 1.8v.3"/><circle cx="12" cy="17.2" r=".9" fill="currentColor" stroke="none"/>'),
  book:I('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v16H6.5A2.5 2.5 0 0 0 4 21.5Z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H19"/>'),
  up:I('<path d="M12 19V5m-6 6 6-6 6 6"/>'),
  page:I('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  moon:I('<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z"/>'),
  globe:I('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3Z"/>'),
  theme:I('<circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="9" r="1.4"/><circle cx="15.5" cy="9" r="1.4"/><circle cx="12" cy="16" r="1.4"/>'),
  gear:I('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.1M12 19.1v2.1M4.9 4.9l1.5 1.5M17.6 17.6l1.5 1.5M2.8 12h2.1M19.1 12h2.1M4.9 19.1l1.5-1.5M17.6 6.4l1.5-1.5"/>'),
  table:I('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11M15 9v11"/>'),
  full:I('<path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/>'),
  key:I('<path d="M4 20V9m0-5v2m0 3h9m0 0V7m0 2h6m-6 11H4"/>'),
  user:I('<circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>'),
  save:I('<path d="M5 3h12l3 3v15H4V3Z"/><path d="M8 3v6h8V3M8 21v-7h8v7"/>'),
  print:I('<path d="M7 8V3h10v5M7 17H4V9h16v8h-3"/><path d="M7 14h10v7H7Z"/>'),
  down:I('<path d="M12 5v14m-6-6 6 6 6-6"/>'),
  bulb:I('<path d="M9 18h6m-5 3h4M8.5 14.5A6 6 0 1 1 15.5 14.5c-.8.7-1.2 1.5-1.3 2.5h-4.4c-.1-1-.5-1.8-1.3-2.5Z"/>'),
  sliders:I('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>')
};

/* ------------------------------- وضعیت ---------------------------------- */
let paletteOpen=false,helpOpen=false,tourOpen=false,tourIndex=0;
let paletteItems=[],activeCmd=0,lastFocus=null,lastToast='',lastToastAt=0;
let dockMin=false,progressTick=false;
const BAD_CLOUD=['setup','conflict','memory','permission','auth','validation','richschema','sanitizer','owned','verification'];

const visiblyOpen=el=>!!el&&!el.hidden&&getComputedStyle(el).display!=='none'&&getComputedStyle(el).visibility!=='hidden';
const busyModal=()=>document.body.classList.contains('book-cover-open')||visiblyOpen($('.modal.show'))||visiblyOpen($('#results.show'))||visiblyOpen($('#companySearchList'));
const click=(sel)=>{const el=$(sel);if(el){el.click();return true;}return false;};
const isVisible=(el)=>!!el&&!el.classList.contains('d-none')&&el.getComputedStyle?.().display!=='none';
const lockScroll=()=>{
  const on=paletteOpen||helpOpen||tourOpen;
  document.documentElement.classList.toggle('ux-scroll-lock',on);
  document.body.classList.toggle('ux-scroll-lock',on);
};
const isTyping=(t)=>{
  if(!t)return false;
  if(t.isContentEditable)return true;
  try{return !!t.closest?.('input,textarea,select,[contenteditable=""],[contenteditable="true"],.modal.show,.results-card,.cs-list,.ux-overlay');}catch(_){return false;}
};

/* ---------------------------- اعلانهای تازه ----------------------------- */
function toastType(msg){
  if(/موفق|انجام شد|ذخیره شد|اضافه شد|ایجاد شد|با موفقیت|saved|success|done|created/i.test(msg))return 'is-success';
  if(/خطا|نشد|ممنوع|امکان|مجاز نیست|تأیید|برقرار|failed|error|not allowed|invalid|cannot/i.test(msg))return 'is-error';
  if(/توجه|ابتدا|لطفاً|هشدار|نسخه|منتظر|please|wait|select|warning/i.test(msg))return 'is-warn';
  return '';
}
function showToast(msg,type){
  msg=String(msg||'').trim();if(!msg)return;
  const host=$('#uxToasts');if(!host)return;
  const box=document.createElement('div');
  const kind=type||toastType(msg);
  box.className='ux-toast '+kind;
  const signs={'is-success':'✓','is-error':'!','is-warn':'!','':'i'};
  box.innerHTML=`<span class="ux-tico">${signs[kind]}</span><p>${esc(msg)}</p><button type="button" aria-label="${esc(S('بستن','Close'))}">×</button>`;
  host.append(box);
  while(host.children.length>3)host.firstElementChild.remove();
  const kill=()=>{if(!box.isConnected)return;box.classList.add('ux-out');setTimeout(()=>box.remove(),240);};
  box.querySelector('button').addEventListener('click',kill);
  setTimeout(kill,4600);
}

/* --------------------------- ساخت اجزای رابط ---------------------------- */
function buildChrome(){
  document.body.insertAdjacentHTML('beforeend',`
    <a class="ux-skip" id="uxSkip" href="#mainContent">پرش به محتوای صفحه</a>
    <div id="uxProgress" aria-hidden="true"><span></span></div>

    <div id="uxDock" role="toolbar" aria-label="نوار ابزار سریع">
      <button type="button" class="ux-dock-btn" data-ux="prev"><span class="ux-arrow">→</span><span class="ux-dock-label">قبلی</span></button>
      <button type="button" class="ux-dock-page" data-ux="page"><span id="uxPageLabel">صفحه ۱ / ۹۴</span><span class="ux-page-bar" id="uxPageBar"></span></button>
      <button type="button" class="ux-dock-btn" data-ux="next"><span class="ux-dock-label">بعدی</span><span class="ux-arrow">←</span></button>
      <span class="ux-dock-sep"></span>
      <button type="button" class="ux-dock-btn" data-ux="search">${ICON.search}<span class="ux-dock-label">جستجو</span></button>
      <button type="button" class="ux-dock-btn" data-ux="palette">${ICON.command}<span class="ux-dock-label">فرمانها</span></button>
      <button type="button" class="ux-dock-btn" data-ux="help">${ICON.help}<span class="ux-dock-label">راهنما</span></button>
      <button type="button" class="ux-dock-btn" data-ux="reading">${ICON.book}<span class="ux-dock-label">مطالعه</span></button>
      <button type="button" class="ux-dock-btn" data-ux="top">${ICON.up}<span class="ux-dock-label">بالا</span></button>
      <span class="ux-dock-sep"></span>
      <span class="ux-dock-status" id="uxDockStatus"><i></i><span></span></span>
      <button type="button" class="ux-dock-btn ux-dock-toggle" data-ux="minimize" aria-label="کوچک کردن نوار">⌄</button>
    </div>

    <button type="button" id="uxReadingExit">${ICON.book}<span>خروج از حالت مطالعه</span></button>
    <div id="uxToasts" aria-live="polite" aria-atomic="false"></div>

    <div class="ux-overlay" id="uxPalette" hidden>
      <div class="ux-card" role="dialog" aria-modal="true" aria-label="فرمانها">
        <div class="ux-palette-head">
          <span class="ux-psicon">${ICON.command}</span>
          <input id="uxPaletteInput" type="text" autocomplete="off" spellcheck="false" dir="auto" aria-label="جستجوی فرمان">
          <kbd>Esc</kbd>
        </div>
        <div class="ux-palette-list" id="uxPaletteList" role="listbox"></div>
        <div class="ux-palette-foot" id="uxPaletteFoot"></div>
      </div>
    </div>

    <div class="ux-overlay" id="uxHelp" hidden>
      <div class="ux-card ux-help" role="dialog" aria-modal="true" aria-labelledby="uxHelpTitle">
        <div class="ux-help-head">
          <span class="ux-hicon">${ICON.help}</span>
          <div><h2 id="uxHelpTitle"></h2><p id="uxHelpSub"></p></div>
          <button type="button" class="ux-help-close" data-ux="close-help" aria-label="بستن">×</button>
        </div>
        <div class="ux-help-body" id="uxHelpBody"></div>
        <div class="ux-help-foot" id="uxHelpFoot"></div>
      </div>
    </div>

    <div class="ux-tour-veil" id="uxTourVeil" hidden></div>
    <div class="ux-tour-spot" id="uxTourSpot" hidden></div>
    <div class="ux-tour-card" id="uxTourCard" role="dialog" aria-modal="true" hidden></div>
  `);

  $('#uxDock').addEventListener('click',e=>{
    const b=e.target.closest('[data-ux]');if(!b)return;
    const a=b.dataset.ux;
    if(a==='prev')click('#prevBtn');
    else if(a==='next')click('#nextBtn');
    else if(a==='page')openPalette(num(Number($('#pageNumber')?.value)||1));
    else if(a==='search')focusSearch();
    else if(a==='palette')openPalette();
    else if(a==='help')openHelp();
    else if(a==='reading')toggleReading(true);
    else if(a==='top')window.scrollTo({top:0,behavior:reduceMotion()?'auto':'smooth'});
    else if(a==='minimize')toggleDockMin();
  });
  $('#uxReadingExit').addEventListener('click',()=>toggleReading(false));
  $('#uxPalette').addEventListener('click',e=>{
    if(e.target.id==='uxPalette')closePalette();
    const c=e.target.closest('.ux-cmd');if(c)runCommand(Number(c.dataset.i));
  });
  $('#uxPaletteInput').addEventListener('input',()=>{activeCmd=0;renderPalette();});
  $('#uxPaletteInput').addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      if(!paletteItems.length)return;
      activeCmd=(activeCmd+(e.key==='ArrowDown'?1:-1)+paletteItems.length)%paletteItems.length;
      renderPalette();scrollActiveCmd();
    }else if(e.key==='Enter'){e.preventDefault();runCommand(activeCmd);}
    else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closePalette();}
  });
  $('#uxHelp').addEventListener('click',e=>{
    if(e.target.id==='uxHelp'){closeHelp();return;}
    const b=e.target.closest('[data-ux]');if(!b)return;
    const a=b.dataset.ux;
    if(a==='close-help')closeHelp();
    else if(a==='tour'){closeHelp();startTour(true);}
    else if(a==='palette'){closeHelp();openPalette();}
    else if(a==='reset-tips'){store.set('tipsDismissed',false);const t=$('#uxTips');if(t)t.hidden=false;showToast(S('نوار راهنما دوباره نمایش داده می‌شود.','Quick tips restored.'),'is-success');}
    else if(a==='pref')applyPref(b.dataset.pref,b.checked);
  });
  $('#uxTourVeil').addEventListener('click',()=>endTour(true));
}

/* ------------------------- ترجیحات و حالت مطالعه ------------------------ */
const reduceMotion=()=>document.body.classList.contains('ux-reduce-motion')||
  !!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
function applyPref(k,v){
  store.set(k,v);
  if(k==='showDock')document.body.classList.toggle('ux-no-dock',!v);
  if(k==='reduceMotion')document.body.classList.toggle('ux-reduce-motion',!!v);
  if(k==='readingMode')toggleReading(!!v);
}
function applyPrefs(){
  document.body.classList.toggle('ux-no-dock',store.get('showDock',true)===false);
  document.body.classList.toggle('ux-reduce-motion',store.get('reduceMotion',false)===true);
  dockMin=store.get('dockMin',false)===true;
  $('#uxDock')?.classList.toggle('ux-min',dockMin);
}
function toggleDockMin(){
  dockMin=!dockMin;store.set('dockMin',dockMin);
  $('#uxDock')?.classList.toggle('ux-min',dockMin);
  refreshLang();
}
function toggleReading(force){
  const on=force===undefined?!document.body.classList.contains('ux-reading'):!!force;
  document.body.classList.toggle('ux-reading',on);
  store.set('readingMode',on);
  if(on)showToast(S('حالت مطالعه روشن شد. با دکمهٔ پایین صفحه یا Esc خارج شوید.','Reading mode on. Use the button below or Esc to exit.'));
  if($('#uxHelp')&&!$('#uxHelp').hidden)renderHelp();
  updateProgress();
}

/* ------------------------- نظمدهی به نوارهای قدیمی ---------------------- */
function buildDisplayRow(){
  const bar=$('#styleBar');const row=bar?.parentElement;if(!row)return;
  row.classList.add('ux-display-row');
  const btn=document.createElement('button');
  btn.type='button';btn.className='ux-display-toggle';btn.id='uxDisplayToggle';
  row.prepend(btn);
  let collapsed=store.get('displayCollapsed',true);
  row.classList.toggle('ux-collapsed',collapsed);
  btn.setAttribute('aria-expanded',String(!collapsed));
  btn.addEventListener('click',()=>toggleDisplay());
  $('#styleSelect')?.addEventListener('change',updateDisplayLabel);
  updateDisplayLabel();
}
function toggleDisplay(force){
  const row=$('.ux-display-row');if(!row)return;
  const on=force===undefined?row.classList.contains('ux-collapsed'):!!force;
  row.classList.toggle('ux-collapsed',!on);
  store.set('displayCollapsed',!on);
  updateDisplayLabel();
}
function updateDisplayLabel(){
  const btn=$('#uxDisplayToggle'),row=$('.ux-display-row');if(!btn||!row)return;
  const open=!row.classList.contains('ux-collapsed');
  const sel=$('#styleSelect');
  const theme=sel?S(`تم ${num(sel.value||1)}`,`Theme ${sel.value||1}`):'';
  btn.setAttribute('aria-expanded',String(open));
  btn.innerHTML=`${ICON.sliders}<span>${esc(open?S('بستن تنظیمات نمایش','Hide display options'):S('تم و جلوه‌ها','Theme & effects'))}</span>`+
    `<span class="ux-display-current">${esc(theme)}</span><span class="ux-chev">▾</span>`;
  btn.title=open?S('جمع کردن نوار تمها و افکتها','Collapse theme and effects bar'):S('نمایش تمها، رنگها و افکتها','Show themes, colors and effects');
}

function buildRibbon(){
  const wrap=$('.table-wrap'),toolbar=$('#tableToolbar');if(!wrap||!toolbar)return;
  const tog=document.createElement('button');
  tog.type='button';tog.className='ux-ribbon-toggle';tog.id='uxRibbonToggle';
  const quick=document.createElement('div');
  quick.className='ux-table-quickbar';quick.id='uxTableQuickbar';
  quick.innerHTML=`
    <button type="button" class="ux-qbtn" data-q="row">＋ <span data-q-label="row"></span></button>
    <button type="button" class="ux-qbtn" data-q="col">＋ <span data-q-label="col"></span></button>
    <button type="button" class="ux-qbtn" data-q="paste">📋 <span data-q-label="paste"></span></button>
    <button type="button" class="ux-qbtn" data-q="full">⛶ <span data-q-label="full"></span></button>
    <button type="button" class="ux-qbtn" data-q="more">⚙ <span data-q-label="more"></span></button>
    <span class="ux-qhint"></span>`;
  wrap.insertBefore(tog,toolbar);
  wrap.insertBefore(quick,toolbar);
  let collapsed=store.get('ribbonCollapsed',true);
  wrap.classList.toggle('ux-ribbon-collapsed',collapsed);
  tog.setAttribute('aria-expanded',String(!collapsed));
  tog.addEventListener('click',()=>toggleRibbon());
  quick.addEventListener('click',e=>{
    const b=e.target.closest('[data-q]');if(!b)return;
    const k=b.dataset.q;
    if(k==='row')click('#mainQuickAddRow');
    else if(k==='col')click('#mainQuickAddCol');
    else if(k==='paste')click('#pasteTableBtn');
    else if(k==='full')click('[data-table-fullscreen="main"]');
    else if(k==='more')toggleRibbon(true);
  });
  updateRibbonLabel();
}
function toggleRibbon(force){
  const wrap=$('.table-wrap'),tog=$('#uxRibbonToggle');if(!wrap||!tog)return;
  const open=force===undefined?wrap.classList.contains('ux-ribbon-collapsed'):!!force;
  wrap.classList.toggle('ux-ribbon-collapsed',!open);
  store.set('ribbonCollapsed',!open);
  tog.setAttribute('aria-expanded',String(open));
  updateRibbonLabel();
  if(open)$('#tableToolbar')?.scrollIntoView({block:'nearest',behavior:reduceMotion()?'auto':'smooth'});
}
function updateRibbonLabel(){
  const wrap=$('.table-wrap'),tog=$('#uxRibbonToggle');if(!wrap||!tog)return;
  const open=!wrap.classList.contains('ux-ribbon-collapsed');
  tog.innerHTML=`<span>⚙</span><span>${esc(open?S('ابزارهای پیشرفته جدول (بستن)','Advanced table tools (collapse)'):S('ابزارهای پیشرفته جدول','Advanced table tools'))}</span>`+
    `<small>${esc(S('طراحی، مرزها، رنگها و چیدمان','Design, borders, colors & layout'))}</small><span class="ux-chev">▾</span>`;
  const labels={
    row:S('ردیف','Row'),col:S('ستون','Column'),paste:S('چسباندن جدول','Paste table'),
    full:S('تمامصفحه','Fullscreen'),more:S('همهٔ ابزارها','All tools')
  };
  $$('#uxTableQuickbar [data-q-label]').forEach(sp=>{sp.textContent=labels[sp.dataset.qLabel]||'';});
  const hint=$('#uxTableQuickbar .ux-qhint');
  if(hint)hint.textContent=S('ابزارهای کمکاربرد در حالت پیشرفته','Less-used tools live in advanced mode');
}

function buildCloud(){
  const panel=$('#cloudPanel');if(!panel)return;
  panel.classList.add('ux-cloud');
  const head=document.createElement('button');
  head.type='button';head.className='ux-cloud-head';head.id='uxCloudHead';
  panel.prepend(head);
  let collapsed=store.get('cloudCollapsed',true);
  panel.classList.toggle('ux-collapsed',collapsed);
  head.addEventListener('click',()=>{
    const c=panel.classList.toggle('ux-collapsed');
    store.set('cloudCollapsed',c);updateCloudLabel();
  });
  const status=$('#cloudStatus');
  if(status){
    const keepTitle=()=>{status.title=status.textContent.trim();};
    new MutationObserver(keepTitle).observe(status,{childList:true,characterData:true,subtree:true});
    keepTitle();
  }
  new MutationObserver(()=>{
    updateCloudLabel();
    if(BAD_CLOUD.includes(panel.dataset.state))panel.classList.remove('ux-collapsed');
  }).observe(panel,{attributes:true,attributeFilter:['data-state']});
  updateCloudLabel();
}
const CLOUD_SHORT={
  loading:S('در حال دریافت…','Loading…'),synced:S('ذخیره شده','Saved'),pending:S('در صف ارسال','Queued'),
  syncing:S('در حال ارسال','Syncing'),setup:S('نیاز به راهاندازی','Setup needed'),conflict:S('تعارض نسخه‌ها','Conflict'),
  offline:S('آفلاین','Offline'),memory:S('ذخیره نشده','Not saved'),permission:S('عدم دسترسی','No permission'),
  auth:S('ورود لازم است','Sign in needed'),validation:S('بررسی پیش‌نویس','Check draft'),
  richschema:S('ارتقای ذخیره','Storage update'),sanitizer:S('کتابخانه ناقص','Library missing'),
  owned:S('صفحهٔ حساب دیگر','Other account'),verification:S('تأیید ایمیل','Verify email'),
  linking:S('اتصال خودکار','Linking'),empty:S('صفحهٔ خالی','Empty page'),public:S('نمایش عمومی','Public view')
};
function updateCloudLabel(){
  const panel=$('#cloudPanel'),head=$('#uxCloudHead');if(!panel||!head)return;
  const state=panel.dataset.state||'public';
  const short=lang()==='en'?{
    loading:'Loading…',synced:'Saved',pending:'Queued',syncing:'Syncing',setup:'Setup needed',
    conflict:'Conflict',offline:'Offline',memory:'Not saved',permission:'No permission',
    auth:'Sign in needed',validation:'Check draft',richschema:'Storage update',sanitizer:'Library missing',
    owned:'Other account',verification:'Verify email',linking:'Linking',empty:'Empty page',public:'Public view'
  }:CLOUD_SHORT;
  const open=!panel.classList.contains('ux-collapsed');
  head.setAttribute('aria-expanded',String(open));
  head.innerHTML=`<i></i><span>${esc(S('وضعیت ذخیره','Sync status'))}</span>`+
    `<strong style="color:var(--ux-primary)">${esc(short[state]||short.public)}</strong><span class="ux-chev">▾</span>`;
  head.title=open?S('خلاصه کردن وضعیت سرور','Collapse server status'):S('نمایش کامل وضعیت سرور','Expand server status');
}

function buildTips(){
  const anchor=$('#cloudPanel');if(!anchor)return;
  const tips=document.createElement('aside');
  tips.id='uxTips';tips.className='ux-tips';
  tips.hidden=store.get('tipsDismissed',false)===true;
  tips.innerHTML=`
    <strong>${ICON.bulb}<span data-ux-tips-title></span></strong>
    <div class="ux-tips-steps"><span data-ux-step="1"></span><span data-ux-step="2"></span><span data-ux-step="3"></span></div>
    <button type="button" data-ux="tips-help"></button>
    <button type="button" class="ux-tips-close" data-ux="tips-close" aria-label="بستن">×</button>`;
  anchor.before(tips);
  tips.addEventListener('click',e=>{
    const b=e.target.closest('[data-ux]');if(!b)return;
    if(b.dataset.ux==='tips-help')openHelp('quick');
    else{tips.hidden=true;store.set('tipsDismissed',true);}
  });
  updateTipsLabel();
}
function updateTipsLabel(){
  const tips=$('#uxTips');if(!tips)return;
  $('[data-ux-tips-title]',tips).textContent=S('تازه واردید؟','New here?');
  $('[data-ux-step="1"]',tips).innerHTML=`<b>۱</b> ${esc(S('جستجو کنید','Search'))}`;
  $('[data-ux-step="2"]',tips).innerHTML=`<b>۲</b> ${esc(S('صفحه‌ها را ورق بزنید','Flip pages'))}`;
  $('[data-ux-step="3"]',tips).innerHTML=`<b>۳</b> ${esc(S('مالک صفحه ویرایش می‌کند','Owners edit'))}`;
  $('[data-ux="tips-help"]',tips).textContent=S('راهنمای کامل ←','Full guide →');
  $('[data-ux="tips-close"]',tips).setAttribute('aria-label',S('بستن راهنما','Dismiss tip'));
}

/* -------------------------- برچسبها و همزبانی --------------------------- */
function refreshLang(){
  const rtl=document.documentElement.dir!=='ltr';
  const skip=$('#uxSkip');if(skip){skip.textContent=S('پرش به محتوای صفحه','Skip to main content');}
  const dock=$('#uxDock');if(!dock)return;
  dock.setAttribute('aria-label',S('نوار ابزار سریع','Quick toolbar'));
  const set=(a,label,title)=>{
    const b=$(`[data-ux="${a}"]`,dock);if(!b)return;
    const sp=$('.ux-dock-label',b);if(sp)sp.textContent=label;
    b.setAttribute('aria-label',title||label);b.title=title||label;
  };
  set('prev',S('قبلی','Previous'),S('صفحهٔ قبل','Previous page'));
  set('next',S('بعدی','Next'),S('صفحهٔ بعد','Next page'));
  set('search',S('جستجو','Search'),S('رفتن به جستجو (/)','Go to search (/)'));
  set('palette',S('فرمانها','Commands'),S('باز کردن فرمانها (Ctrl+K)','Open commands (Ctrl+K)'));
  set('help',S('راهنما','Help'),S('راهنما و میانبرها (?)','Help & shortcuts (?)'));
  set('reading',S('مطالعه','Reading'),S('حالت مطالعه بدون مزاحمت','Distraction-free reading'));
  set('top',S('بالا','Top'),S('بازگشت به بالای صفحه','Back to top'));
  const arrows=$$('.ux-arrow',dock);
  if(arrows.length===2){
    arrows[0].textContent=rtl?'→':'←';   // قبلی
    arrows[1].textContent=rtl?'←':'→';   // بعدی
  }
  const min=$('[data-ux="minimize"]',dock);
  if(min){min.textContent=dockMin?'⌃':'⌄';min.setAttribute('aria-label',dockMin?S('باز کردن نوار','Expand toolbar'):S('کوچک کردن نوار','Minimize toolbar'));}
  $('#uxReadingExit span').textContent=S('خروج از حالت مطالعه','Exit reading mode');
  updateDisplayLabel();updateRibbonLabel();updateCloudLabel();updateTipsLabel();updateDock();
  if(paletteOpen)renderPalette();
  if(helpOpen)renderHelp();
  if(tourOpen)renderTour();
  else{
    const ph=$('#uxPaletteInput');if(ph)ph.placeholder=S('یک فرمان بنویسید یا شمارهٔ صفحه…','Type a command or a page number…');
    const foot=$('#uxPaletteFoot');if(foot)foot.innerHTML=paletteFoot();
  }
}

/* ------------------------- نوار ابزار شناور / پیشرفت --------------------- */
function totalPages(){
  const txt=$('#ofTotalPages')?.textContent||'';
  const m=norm(txt).match(/\d+/);return m?Number(m[0])||94:94;
}
function updateDock(){
  const inp=$('#pageNumber');if(!inp)return;
  const p=clamp(Number(inp.value)||1,1,95),total=totalPages();
  const label=$('#uxPageLabel');if(label)label.textContent=`${S('صفحه','Page')} \u2066${num(p)}\u2069 / \u2066${num(total)}\u2069`;
  const bar=$('#uxPageBar');if(bar)bar.style.inlineSize=`${clamp(p/total*100,0,100)}%`;
  const page=$('[data-ux="page"]');if(page)page.title=S('رفتن به صفحهٔ دلخواه…','Jump to a page…');
  const prev=$('[data-ux="prev"]'),next=$('[data-ux="next"]');
  if(prev)prev.disabled=p<=1;
  if(next)next.disabled=p>=total;
  updateProgress();
}
function updateStatus(){
  const st=$('#status'),box=$('#uxDockStatus');if(!st||!box)return;
  const txt=(st.lastElementChild?.textContent||st.textContent||'').trim();
  $('span',box).textContent=txt;
  box.classList.toggle('is-error',st.classList.contains('error'));
  box.classList.toggle('is-warn',/ذخیره نشده|در صف|آفلاین|unsaved|queued|offline/i.test(txt));
  box.title=txt;
}
function updateProgress(){
  if(progressTick)return;progressTick=true;
  requestAnimationFrame(()=>{
    progressTick=false;
    const h=document.documentElement.scrollHeight-window.innerHeight;
    const p=h>0?clamp(window.scrollY/h*100,0,100):0;
    const bar=$('#uxProgress>span');if(bar)bar.style.inlineSize=p+'%';
  });
}

/* --------------------------- فرمانها (Palette) -------------------------- */
const GROUPS={
  nav:()=>S('ناوبری','Navigation'),
  view:()=>S('نمایش و ظاهر','Appearance'),
  tools:()=>S('ابزارها','Tools'),
  account:()=>S('حساب و ذخیره','Account & saving'),
  other:()=>S('سایر','Other')
};
function gotoPage(n){
  const inp=$('#pageNumber');if(!inp)return;
  const max=Number(inp.max)||95;
  inp.value=String(clamp(Math.round(Number(n)||1),1,max));
  inp.dispatchEvent(new Event('change',{bubbles:true}));
}
function focusSearch(){
  const f=$('#companySearchInput');
  if(f){window.scrollTo({top:0,behavior:reduceMotion()?'auto':'smooth'});setTimeout(()=>f.focus(),reduceMotion()?0:220);}
}
function cycleTheme(){
  const sel=$('#styleSelect');if(!sel)return;
  const vals=$$('option',sel).map(o=>o.value);
  const i=vals.indexOf(sel.value);
  sel.value=vals[(i+1)%vals.length]||'1';
  sel.dispatchEvent(new Event('change',{bubbles:true}));
  updateDisplayLabel();
  showToast(S(`تم ${num(sel.value)} اعمال شد.`,`Theme ${sel.value} applied.`),'is-success');
}
function loggedIn(){const b=$('#logoutBtn');return !!b&&!b.classList.contains('d-none');}
function accountAction(){
  if(loggedIn())click('#profileBtn');else click('#loginBtn');
}
function saveAction(){
  const b=$('#pageConfirmBtn');
  if(isVisible(b))b.click();
  else showToast(S('برای ذخیره، وارد حساب اختصاصی همین صفحه شوید.','Sign in to the owner account of this page to save.'),'is-warn');
}
function backupAction(){
  const b=$('#cloudBackup');
  if(isVisible(b))b.click();
  else showToast(S('پشتیبان‌گیری فقط پس از ورود به حساب در دسترس است.','Backups are available after signing in.'),'is-warn');
}
function jumpCommand(n){
  return {
    id:'goto',icon:ICON.page,group:'nav',
    title:()=>S(`رفتن به صفحهٔ ${num(n)}`,`Go to page ${n}`),
    hint:()=>S('پرش مستقیم به صفحه','Jump straight to this page'),
    keys:['↵'],run:()=>gotoPage(n)
  };
}
const COMMANDS=[
  {id:'search',icon:ICON.search,group:'nav',title:()=>S('جستجو در کتاب','Search the book'),
   hint:()=>S('نام شرکت، تجهیز یا متن صفحه‌ها','Company, equipment or page text'),keys:['/'],run:focusSearch},
  {id:'next',icon:ICON.page,group:'nav',title:()=>S('صفحهٔ بعد','Next page'),
   hint:()=>S('برگ بعدی کتاب','Next page of the book'),keys:['←'],run:()=>click('#nextBtn')},
  {id:'prev',icon:ICON.page,group:'nav',title:()=>S('صفحهٔ قبل','Previous page'),
   hint:()=>S('برگ قبلی کتاب','Previous page of the book'),keys:['→'],run:()=>click('#prevBtn')},
  {id:'first',icon:ICON.page,group:'nav',title:()=>S('صفحهٔ اول','First page'),hint:()=>'',keys:[],run:()=>gotoPage(1)},
  {id:'last',icon:ICON.page,group:'nav',title:()=>S('صفحهٔ آخر','Last page'),hint:()=>'',keys:[],run:()=>gotoPage(totalPages())},
  {id:'clearSearch',icon:ICON.search,group:'nav',title:()=>S('پاک کردن جستجو','Clear search'),hint:()=>'',keys:[],run:()=>click('#companySearchClear')},
  {id:'keywords',icon:ICON.key,group:'nav',title:()=>S('درخت کلمات کلیدی','Keyword tree'),
   hint:()=>S('مرور موضوعی صفحه‌ها','Browse topics'),keys:[],run:()=>{
     const d=$('#keywordBrowser');if(d){d.open=true;d.scrollIntoView({block:'center',behavior:reduceMotion()?'auto':'smooth'});}
   }},
  {id:'dark',icon:ICON.moon,group:'view',title:()=>S('حالت شب / روز','Dark / light mode'),
   hint:()=>S('تغییر روشنایی صفحه','Switch page brightness'),keys:[],run:()=>click('#darkBtn')},
  {id:'lang',icon:ICON.globe,group:'view',title:()=>S('تغییر زبان رابط','Switch language'),
   hint:()=>S('فارسی / English','Persian / English'),keys:[],run:()=>click('#langBtn')},
  {id:'theme',icon:ICON.theme,group:'view',title:()=>S('تم بعدی','Next color theme'),
   hint:()=>S('چرخش میان ۱۰ تم رنگی','Cycle through 10 themes'),keys:[],run:cycleTheme},
  {id:'display',icon:ICON.sliders,group:'view',title:()=>S('نوار تمها و جلوه‌ها','Themes & effects bar'),
   hint:()=>S('نمایش / پنهان کردن','Show or hide'),keys:[],run:()=>toggleDisplay(true)},
  {id:'reading',icon:ICON.book,group:'view',title:()=>S('حالت مطالعه','Reading mode'),
   hint:()=>S('مخفی کردن نوارها و ابزارها','Hide toolbars for calm reading'),keys:[],run:()=>toggleReading()},
  {id:'ribbon',icon:ICON.gear,group:'tools',title:()=>S('ابزارهای پیشرفته جدول','Advanced table tools'),
   hint:()=>S('طراحی، مرزها و چیدمان جدول','Table design, borders & layout'),keys:[],run:()=>toggleRibbon(true)},
  {id:'paste',icon:ICON.table,group:'tools',title:()=>S('چسباندن جدول از Word / Excel','Paste a table from Word / Excel'),
   hint:()=>'',keys:[],run:()=>click('#pasteTableBtn')},
  {id:'fullscreen',icon:ICON.full,group:'tools',title:()=>S('نمایش تمامصفحهٔ جدول','Fullscreen table'),
   hint:()=>S('نسخهٔ فقطخواندنی جدول','Read-only table view'),keys:[],run:()=>click('[data-table-fullscreen="main"]')},
  {id:'account',icon:ICON.user,group:'account',title:()=>loggedIn()?S('پروفایل من','My profile'):S('ورود به حساب','Sign in'),
   hint:()=>S('حساب اختصاصی صفحه','Page owner account'),keys:[],run:accountAction},
  {id:'register',icon:ICON.user,group:'account',title:()=>S('ثبتنام','Register'),
   hint:()=>S('ایجاد حساب شرکت','Create a company account'),keys:[],run:()=>click('#registerBtn'),
   when:()=>!loggedIn()},
  {id:'save',icon:ICON.save,group:'account',title:()=>S('تأیید و ذخیرهٔ صفحه','Confirm & save page'),
   hint:()=>S('ثبت تغییرات در سرور','Publish changes to the server'),keys:['Ctrl','S'],run:saveAction},
  {id:'backup',icon:ICON.save,group:'account',title:()=>S('دریافت پشتیبان پیش‌نویس','Download draft backup'),
   hint:()=>'',keys:[],run:backupAction},
  {id:'print',icon:ICON.print,group:'other',title:()=>S('چاپ / ذخیرهٔ PDF','Print / save as PDF'),
   hint:()=>S('چاپ تمیز بدون ابزارها','Clean print without toolbars'),keys:['Ctrl','P'],run:()=>window.print()},
  {id:'help',icon:ICON.help,group:'other',title:()=>S('راهنما و میانبرها','Help & shortcuts'),
   hint:()=>'',keys:['?'],run:()=>openHelp()},
  {id:'tour',icon:ICON.bulb,group:'other',title:()=>S('تور راهنمای سریع','Quick guided tour'),
   hint:()=>S('آشنایی ۴ مرحلهای','4 short steps'),keys:[],run:()=>startTour(true)},
  {id:'settings',icon:ICON.sliders,group:'other',title:()=>S('تنظیمات نمایش','Display settings'),
   hint:()=>S('نوار ابزار، انیمیشن، مطالعه','Toolbar, motion, reading'),keys:[],run:()=>openHelp('settings')},
  {id:'top',icon:ICON.up,group:'other',title:()=>S('بازگشت به بالا','Back to top'),hint:()=>'',keys:[],
   run:()=>window.scrollTo({top:0,behavior:reduceMotion()?'auto':'smooth'})},
  {id:'bottom',icon:ICON.down,group:'other',title:()=>S('رفتن به پایان صفحه','Go to bottom'),hint:()=>'',keys:[],
   run:()=>window.scrollTo({top:document.body.scrollHeight,behavior:reduceMotion()?'auto':'smooth'})}
];
function paletteFoot(){
  return `<span><kbd>↑</kbd><kbd>↓</kbd> ${esc(S('حرکت','Navigate'))}</span>`+
         `<span><kbd>↵</kbd> ${esc(S('اجرا','Run'))}</span>`+
         `<span><kbd>Esc</kbd> ${esc(S('بستن','Close'))}</span>`+
         `<span style="margin-inline-start:auto">${esc(S('یک شماره بنویسید تا مستقیم به همان صفحه بروید','Type a number to jump to that page'))}</span>`;
}
function renderPalette(){
  const list=$('#uxPaletteList');if(!list)return;
  const q=$('#uxPaletteInput').value.trim(),nq=norm(q);
  let items=COMMANDS.filter(c=>!c.when||c.when());
  if(/^\d{1,3}$/.test(nq)&&Number(nq)>=1&&Number(nq)<=95)items=[jumpCommand(Number(nq)),...items];
  if(nq)items=items.filter(c=>norm(`${c.title()} ${c.hint()} ${(c.keys||[]).join(' ')} ${GROUPS[c.group]()}`).includes(nq));
  paletteItems=items.slice(0,14);
  activeCmd=clamp(activeCmd,0,Math.max(0,paletteItems.length-1));
  let html='',last='';
  paletteItems.forEach((c,i)=>{
    if(c.group!==last){html+=`<div class="ux-palette-group">${esc(GROUPS[c.group]())}</div>`;last=c.group;}
    html+=`<button type="button" class="ux-cmd${i===activeCmd?' is-active':''}" data-i="${i}" role="option" aria-selected="${i===activeCmd}">`+
      `<span class="ux-cico">${c.icon||ICON.command}</span>`+
      `<span class="ux-ctext"><b>${esc(c.title())}</b>${c.hint()?`<small>${esc(c.hint())}</small>`:''}</span>`+
      `<span class="ux-ckeys">${(c.keys||[]).map(k=>`<kbd>${esc(k)}</kbd>`).join('')}</span></button>`;
  });
  list.innerHTML=html||`<div class="ux-palette-empty">${esc(S('فرمانی پیدا نشد. عبارت دیگری امتحان کنید.','No matching command. Try another phrase.'))}</div>`;
  const foot=$('#uxPaletteFoot');if(foot)foot.innerHTML=paletteFoot();
  const ph=$('#uxPaletteInput');if(ph)ph.placeholder=S('یک فرمان بنویسید یا شمارهٔ صفحه…','Type a command or a page number…');
}
function scrollActiveCmd(){
  const a=$('#uxPaletteList .ux-cmd.is-active');a?.scrollIntoView({block:'nearest'});
}
function openPalette(prefill){
  if(busyModal())return;
  if(helpOpen)closeHelp();
  if(tourOpen)endTour(true);
  paletteOpen=true;lastFocus=document.activeElement;
  const ov=$('#uxPalette');ov.hidden=false;lockScroll();
  const inp=$('#uxPaletteInput');inp.value=prefill||'';
  activeCmd=0;renderPalette();
  setTimeout(()=>{inp.focus();if(prefill)inp.select();},0);
}
function closePalette(){
  paletteOpen=false;
  const ov=$('#uxPalette');if(ov)ov.hidden=true;
  lockScroll();
  if(lastFocus?.isConnected)try{lastFocus.focus({preventScroll:true});}catch(_){}
}
function runCommand(i){
  const c=paletteItems[i];if(!c)return;
  closePalette();
  setTimeout(()=>{try{c.run();}catch(err){console.warn('[ux] command failed',err);}},0);
}

/* ------------------------------ پنجرهٔ راهنما --------------------------- */
function renderHelp(){
  const body=$('#uxHelpBody');if(!body)return;
  $('#uxHelpTitle').textContent=S('راهنمای استفاده از کتاب دیجیتال','Using the digital book');
  $('#uxHelpSub').textContent=S('همهچیز سر جای خودش؛ فقط آنچه نیاز دارید نمایش داده می‌شود.','Everything in its place — only what you need is shown.');
  const tile=(ico,title,text,note)=>`<div class="ux-help-tile"><b>${ico} ${esc(title)}</b><span>${esc(text)}</span>${note?`<em>${esc(note)}</em>`:''}</div>`;
  const shortcuts=[
    [S('جستجو در کتاب','Search the book'),'/'],
    [S('کادر جستجوی شرکت (برنامه)','Company search (built-in)'),'Alt + K'],
    [S('باز کردن فرمانها','Open commands'),'Ctrl / ⌘ + K'],
    [S('صفحهٔ قبل / بعد','Previous / next page'),document.documentElement.dir==='ltr'?'← / →':'→ / ←'],
    [S('ذخیرهٔ صفحه (مالک)','Save page (owner)'),'Ctrl + S'],
    [S('کادر قالب‌بندی (مالک)','Formatting box (owner)'),'Ctrl + Q'],
    [S('باز کردن این راهنما','Open this help'),'?'],
    [S('بستن پنجره‌ها / خروج از مطالعه','Close overlays / exit reading'),'Esc'],
    [S('چاپ یا ذخیرهٔ PDF','Print / save as PDF'),'Ctrl + P']
  ];
  const prefRow=(id,title,desc,checked)=>`<label class="ux-switch-row"><span>${esc(title)}<small>${esc(desc)}</small></span>`+
    `<span class="ux-switch"><input type="checkbox" data-ux="pref" data-pref="${id}" ${checked?'checked':''}><span></span></span></label>`;
  body.innerHTML=`
    <h3>🚀 ${esc(S('شروع سریع','Quick start'))}</h3>
    <div class="ux-help-grid">
      ${tile('🔎',S('جستجو کنید','Search'),S('نام شرکت، تجهیز یا هر عبارتی از متن کتاب را در کادر بالا بنویسید.','Type a company, equipment, or any phrase from the book in the top box.'),S('میانبر: /','Shortcut: /'))}
      ${tile('📖',S('صفحه‌ها را ورق بزنید','Flip pages'),S('از نوار شناور پایین صفحه یا کلیدهای جهت‌دار استفاده کنید؛ شمارهٔ صفحه را هم می‌توانید مستقیم بنویسید.','Use the floating bottom bar or arrow keys; you can also type a page number.'),S('Ctrl+K ← شماره صفحه','Ctrl+K → page number'))}
      ${tile('✍️',S('ویرایش فقط برای مالک','Owners only edit'),S('بازدیدکنندگان فقط می‌بینند. برای ویرایش، با حساب اختصاصی همان صفحه وارد شوید و «تأیید» بزنید.','Visitors read only. Sign in with the page owner account, then press Confirm.'),'')}
      ${tile('🎨',S('سلیقهٔ شما','Make it yours'),S('تم رنگی، حالت شب، زبان، افکتها و ابزارهای پیشرفته جدول، همگی قابل تغییر و پنهان کردناند.','Themes, dark mode, language, effects and advanced table tools are all adjustable.'),S('فرمانها ← نمایش و ظاهر','Commands → Appearance'))}
    </div>

    <h3>⌨️ ${esc(S('میانبرهای صفحهکلید','Keyboard shortcuts'))}</h3>
    <table class="ux-shortcuts"><tbody>${shortcuts.map(([a,b])=>
      `<tr><td>${esc(a)}</td><td>${b.split(' / ').map(k=>`<kbd class="ux-kbd">${esc(k)}</kbd>`).join(' / ')}</td></tr>`).join('')}</tbody></table>

    <h3>⚙️ ${esc(S('تنظیمات نمایش','Display settings'))}</h3>
    ${prefRow('showDock',S('نوار ابزار شناور','Floating quick toolbar'),S('دسترسی سریع به صفحه‌ها، جستجو و فرمانها','Quick access to pages, search and commands'),store.get('showDock',true))}
    ${prefRow('reduceMotion',S('کاهش انیمیشنها','Reduce motion'),S('حذف حرکتهای تزئینی و انتقالها','Remove decorative animations and transitions'),store.get('reduceMotion',false))}
    ${prefRow('readingMode',S('حالت مطالعه','Reading mode'),S('مخفی کردن نوارها و ابزارها برای خواندن آرام','Hide toolbars for distraction-free reading'),document.body.classList.contains('ux-reading'))}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-block-start:10px">
      <button type="button" class="ux-btn" data-ux="tour">🧭 ${esc(S('نمایش تور راهنما','Replay guided tour'))}</button>
      <button type="button" class="ux-btn" data-ux="palette">⌘ ${esc(S('باز کردن فرمانها','Open commands'))}</button>
      <button type="button" class="ux-btn" data-ux="reset-tips">↺ ${esc(S('بازگرداندن نوار نکته‌ها','Restore quick tips'))}</button>
    </div>

    <h3>💡 ${esc(S('چند نکتهٔ کوچک','Small but useful details'))}</h3>
    <div class="ux-help-grid">
      ${tile('📌',S('وضعیت ذخیره','Save status'),S('نوار وضعیت سرور خلاصه شده؛ روی آن کلیک کنید تا جزئیات و دکمه‌ها نمایش داده شود.','The server status bar is summarized; click it for details and actions.'),'')}
      ${tile('🧰',S('ابزارها سر جای خود','Tools on demand'),S('ابزارهای پرکاربرد جدول همیشه هستند؛ بقیه پشت «ابزارهای پیشرفته» پنهاناند.','Common table tools stay visible; the rest live behind “Advanced tools”.'),'')}
      ${tile('🖨️',S('چاپ تمیز','Clean print'),S('هنگام چاپ، نوارها و ابزارها بهطور خودکار حذف می‌شوند.','Toolbars are automatically removed when printing.'),'')}
    </div>`;
  const foot=$('#uxHelpFoot');
  foot.innerHTML=`<button type="button" class="ux-btn primary" data-ux="close-help">${esc(S('متوجه شدم','Got it'))}</button>`;
  const close=$('[data-ux="close-help"]',$('#uxHelp'));if(close)close.setAttribute('aria-label',S('بستن','Close'));
}
function openHelp(section){
  if(busyModal())return;
  if(paletteOpen)closePalette();
  if(tourOpen)endTour(true);
  helpOpen=true;lastFocus=document.activeElement;
  const ov=$('#uxHelp');ov.hidden=false;lockScroll();renderHelp();
  if(section==='settings'){
    const h=$$('#uxHelpBody h3')[2];setTimeout(()=>h?.scrollIntoView({block:'start'}),40);
  }
  setTimeout(()=>$('[data-ux="close-help"]',$('#uxHelp'))?.focus({preventScroll:true}),0);
}
function closeHelp(){
  helpOpen=false;
  const ov=$('#uxHelp');if(ov)ov.hidden=true;
  lockScroll();
  if(lastFocus?.isConnected)try{lastFocus.focus({preventScroll:true});}catch(_){}
}

/* -------------------------------- تور راهنما ---------------------------- */
const TOUR=[
  {target:'#companySearchBox',title:()=>S('از اینجا شروع کنید','Start here'),
   text:()=>S('نام شرکت، تجهیز یا عبارتی از کتاب را بنویسید. نتایج، صفحهٔ موردنظر را مستقیم باز می‌کنند.','Type a company, equipment or any phrase. Results open the right page directly.')},
  {target:'.nav-bar',title:()=>S('رفتن به هر صفحه','Jump to any page'),
   text:()=>S('شمارهٔ صفحه را بنویسید، از دکمه‌های قبل/بعد استفاده کنید، یا Ctrl+K بزنید و شماره را وارد کنید.','Type a page number, use previous/next, or press Ctrl+K and enter a number.')},
  {target:'#mainContent .table-wrap',title:()=>S('اطلاعات اصلی، بدون شلوغی','The content, uncluttered'),
   text:()=>S('جدول تجهیزات و متنها اینجایند. ابزارهای ویرایش فقط برای صاحب صفحه و بهصورت جمع‌شده نمایش داده می‌شود.','Equipment tables and text live here. Editing tools appear only for the page owner, neatly collapsed.')},
  {target:'#uxDock',title:()=>S('همهچیز زیر دستتان','Everything within reach'),
   text:()=>S('این نوار شناور همیشه همراه شماست: صفحه‌ها، جستجو، فرمانها، حالت مطالعه و راهنما.','This floating bar stays with you: pages, search, commands, reading mode and help.')}
];
function renderTour(){
  const card=$('#uxTourCard');if(!card)return;
  const step=TOUR[tourIndex];
  card.innerHTML=`<div class="ux-tstep">${esc(S('راهنمای سریع','Quick tour'))} · ${num(tourIndex+1)} / ${num(TOUR.length)}</div>`+
    `<h3>${esc(step.title())}</h3><p>${esc(step.text())}</p>`+
    `<div class="ux-tour-dots">${TOUR.map((_,i)=>`<i class="${i===tourIndex?'on':''}"></i>`).join('')}</div>`+
    `<div class="ux-tour-actions">`+
      `<button type="button" class="ux-btn ux-skip-btn" data-tour="skip">${esc(S('رد کردن','Skip'))}</button>`+
      (tourIndex>0?`<button type="button" class="ux-btn" data-tour="prev">${esc(S('قبلی','Back'))}</button>`:'')+
      `<button type="button" class="ux-btn primary" data-tour="next">${esc(tourIndex===TOUR.length-1?S('پایان','Finish'):S('بعدی','Next'))}</button>`+
    `</div>`;
  card.querySelectorAll('[data-tour]').forEach(b=>b.addEventListener('click',()=>{
    const a=b.dataset.tour;
    if(a==='skip')endTour(true);
    else if(a==='prev'){tourIndex=Math.max(0,tourIndex-1);showTourStep();}
    else if(tourIndex===TOUR.length-1)endTour(true);
    else{tourIndex++;showTourStep();}
  }));
  positionTour();
}
function positionTour(){
  if(!tourOpen)return;
  const step=TOUR[tourIndex],t=$(step.target);
  const spot=$('#uxTourSpot'),card=$('#uxTourCard');if(!spot||!card)return;
  let r=t?.getBoundingClientRect();
  if(!r||r.width<8||r.height<8)r={left:innerWidth/2-120,top:innerHeight/2-50,width:240,height:100,right:innerWidth/2+120,bottom:innerHeight/2+50};
  const pad=8;
  const left=clamp(r.left-pad,6,innerWidth-20),top=clamp(r.top-pad,6,innerHeight-20);
  spot.style.left=left+'px';spot.style.top=top+'px';
  spot.style.width=clamp(r.width+pad*2,40,innerWidth-left-8)+'px';
  spot.style.height=clamp(r.height+pad*2,40,innerHeight-top-8)+'px';
  const cw=card.offsetWidth||330,ch=card.offsetHeight||190;
  let cy=r.bottom+16;
  if(cy+ch>innerHeight-12)cy=Math.max(12,r.top-ch-16);
  card.style.top=clamp(cy,12,Math.max(12,innerHeight-ch-12))+'px';
  card.style.left=clamp(r.left,12,Math.max(12,innerWidth-cw-12))+'px';
}
function showTourStep(){
  const step=TOUR[tourIndex],t=$(step.target);
  if(t)t.scrollIntoView({block:'center',behavior:reduceMotion()?'auto':'smooth'});
  renderTour();
  setTimeout(positionTour,reduceMotion()?30:340);
}
function startTour(force){
  if(tourOpen||busyModal())return;
  if(!force&&store.get('tourDone',false))return;
  if(paletteOpen)closePalette();if(helpOpen)closeHelp();
  tourOpen=true;tourIndex=0;
  $('#uxTourVeil').hidden=false;$('#uxTourSpot').hidden=false;$('#uxTourCard').hidden=false;
  lockScroll();showTourStep();
}
function endTour(done){
  tourOpen=false;
  ['#uxTourVeil','#uxTourSpot','#uxTourCard'].forEach(s=>{const e=$(s);if(e)e.hidden=true;});
  if(done)store.set('tourDone',true);
  lockScroll();
}

/* ------------------------------ رویدادهای کلی ---------------------------- */
function bindEvents(){
  document.addEventListener('ux:bookopened',()=>{
    const page=$('#pageNumber')?.value;
    if(!store.get('tourDone',false))setTimeout(()=>{
      if(document.body.dataset.bookNavigated!=='true'&&$('#pageNumber')?.value===page)startTour(false);
    },2600);
  });
  document.addEventListener('keydown',e=>{
    const k=e.key;
    if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&(e.code==='KeyK'||k.toLowerCase()==='k')){
      e.preventDefault();e.stopPropagation();
      if(paletteOpen)closePalette();else openPalette();
      return;
    }
    if(paletteOpen||helpOpen||tourOpen){
      if(k==='Escape'){e.preventDefault();e.stopPropagation();
        if(paletteOpen)closePalette();else if(helpOpen)closeHelp();else endTour(true);}
      return;
    }
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    if(isTyping(e.target)||busyModal())return;
    if(k==='?'||(k==='/'&&e.shiftKey)){e.preventDefault();openHelp();return;}
    if(k==='/'){e.preventDefault();focusSearch();return;}
    if(k==='Escape'){
      if(document.body.classList.contains('ux-reading')){e.preventDefault();toggleReading(false);}
      return;
    }
    if(k==='ArrowLeft'||k==='ArrowRight'){
      const rtl=document.documentElement.dir!=='ltr';
      const next=rtl?k==='ArrowLeft':k==='ArrowRight';
      const btn=$(next?'#nextBtn':'#prevBtn');
      if(btn&&!btn.disabled){e.preventDefault();btn.click();}
    }
  },true);

  window.addEventListener('scroll',updateProgress,{passive:true});
  window.addEventListener('resize',()=>{updateProgress();if(tourOpen)positionTour();},{passive:true});
  document.addEventListener('app:pagechange',()=>{updateDock();updateProgress();});
  $('#pageNumber')?.addEventListener('change',()=>setTimeout(updateDock,0));
  $('#styleSelect')?.addEventListener('change',updateDisplayLabel);

  new MutationObserver(()=>refreshLang()).observe(document.documentElement,{attributes:true,attributeFilter:['lang','dir']});
  const status=$('#status');
  if(status)new MutationObserver(updateStatus).observe(status,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['class']});
  const cloud=$('#cloudPanel');
  if(cloud)new MutationObserver(updateStatus).observe(cloud,{childList:true,characterData:true,subtree:true});

  const tm=$('#toastMessage');
  if(tm)new MutationObserver(()=>{
    const msg=tm.textContent.trim(),now=Date.now();
    if(!msg||(msg===lastToast&&now-lastToastAt<1200))return;
    lastToast=msg;lastToastAt=now;showToast(msg);
  }).observe(tm,{childList:true,characterData:true,subtree:true});

  document.addEventListener('keydown',e=>{
    if(e.key!=='Tab')return;
    const overlay=$('#uxPalette:not([hidden]) .ux-card,#uxHelp:not([hidden]) .ux-card,#uxTourCard:not([hidden])');
    if(!overlay)return;
    const f=$$('button,input,[href],[tabindex]:not([tabindex="-1"])',overlay).filter(x=>!x.disabled&&x.offsetParent!==null);
    if(!f.length)return;
    const first=f[0],last=f[f.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  });
}

/* --------------------------------- آغاز --------------------------------- */
function init(){
  buildChrome();
  applyPrefs();
  buildDisplayRow();
  buildRibbon();
  buildCloud();
  buildTips();
  bindEvents();
  refreshLang();
  updateStatus();
  if(store.get('readingMode',false))document.body.classList.add('ux-reading');
  // تور فقط پس از آماده شدن کامل برنامه و در نخستین بازدید
  let tries=0;
  const check=()=>{
    const openedAt=Number(document.body.dataset.bookOpenedAt)||0;
    const justOpened=openedAt&&Date.now()-openedAt<2600;
    if(document.body.dataset.bookNavigated==='true')return;
    if(document.documentElement.dataset.appReady!=='true'||busyModal()||justOpened){
      if(++tries<24)setTimeout(check,700);return;
    }
    setTimeout(()=>startTour(false),900);
  };
  setTimeout(check,1200);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});
else init();

})();
