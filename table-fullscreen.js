/* Isolated, read-only table view with universal in-page fallback. */
(function(){
  'use strict';
  function getText(){
    return document.documentElement.lang==='en'
      ?{title:'Table view',exit:'Close · Esc',fullscreen:'Enter full screen',hint:'Your browser needs a click to enter full screen.'}
      :{title:'نمایش جدول',exit:'بازگشت · Esc',fullscreen:'نمایش تمام‌صفحه',hint:'برای نمایش تمام‌صفحه در مرورگر، روی دکمه کلیک کنید.'};
  }
  function sanitizeClone(table){
    var clone=table.cloneNode(true);
    var removeSel='.text-toolbox,.tbl-col-resizer,.tbl-row-resizer,.tbl-box-resizer,script,iframe,object,embed';
    var toRemove=clone.querySelectorAll(removeSel);
    for(var i=0;i<toRemove.length;i++)if(toRemove[i].parentNode)toRemove[i].parentNode.removeChild(toRemove[i]);
    var editables=clone.querySelectorAll('[contenteditable]');
    for(var j=0;j<editables.length;j++){
      editables[j].setAttribute('contenteditable','false');
      editables[j].setAttribute('aria-readonly','true');
      editables[j].removeAttribute('role');
      editables[j].removeAttribute('tabindex');
    }
    var selected=clone.querySelectorAll('.cell-ctrl-selected,.cell-selected');
    for(var k=0;k<selected.length;k++){
      selected[k].classList.remove('cell-ctrl-selected');
      selected[k].classList.remove('cell-selected');
    }
    var all=[clone];
    var desc=clone.querySelectorAll('*');
    for(var m=0;m<desc.length;m++)all.push(desc[m]);
    for(var n=0;n<all.length;n++){
      var el=all[n];
      if(!el.attributes)continue;
      var attrs=[];
      for(var a=0;a<el.attributes.length;a++)attrs.push(el.attributes[a]);
      for(var b=0;b<attrs.length;b++){
        var attr=attrs[b];
        if(/^on/i.test(attr.name))el.removeAttribute(attr.name);
        else if((attr.name==='href'||attr.name==='src')&&/^\s*(javascript|vbscript|data:text\/html):/i.test(attr.value))el.removeAttribute(attr.name);
      }
    }
    return clone;
  }
  function requestFs(el){
    try{
      var fn=el.requestFullscreen||el.webkitRequestFullscreen||el.mozRequestFullScreen||el.msRequestFullscreen;
      if(!fn)return Promise.reject(new Error('unsupported'));
      var res=fn.call(el);
      return (res&&typeof res.then==='function')?res:Promise.resolve();
    }catch(e){return Promise.reject(e);}
  }
  function openInPageFallback(table){
    var msg=getText();
    var prevOverflow=document.body.style.overflow;
    var overlay=document.createElement('div');
    overlay.className='table-fs-inline-overlay';
    overlay.setAttribute('role','dialog');
    overlay.setAttribute('aria-modal','true');
    overlay.setAttribute('aria-label',msg.title);
    overlay.style.cssText='position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483000;background:var(--surface,#fff);color:var(--ink,#111);overflow:auto;padding:56px 12px 16px;box-sizing:border-box;';
    var controls=document.createElement('div');
    controls.style.cssText='position:fixed;top:10px;right:12px;left:12px;z-index:2147483001;display:flex;justify-content:flex-end;gap:8px;align-items:center;pointer-events:none;';
    var exit=document.createElement('button');
    exit.type='button';
    exit.textContent=msg.exit;
    exit.style.cssText='pointer-events:auto;border:1px solid var(--line,#888);background:var(--surface,#fff);color:var(--ink,#111);border-radius:8px;padding:7px 14px;cursor:pointer;font:700 13px var(--font,Tahoma,sans-serif);box-shadow:0 2px 10px rgba(0,0,0,.18);';
    controls.appendChild(exit);
    var wrap=document.createElement('div');
    wrap.className=table.classList.contains('extra-data-table')?'extra-table-card':'table-wrap';
    wrap.style.cssText='overflow:auto;max-width:100%;margin:0 auto;';
    var clone=sanitizeClone(table);
    wrap.appendChild(clone);
    overlay.appendChild(controls);
    overlay.appendChild(wrap);
    document.body.style.overflow='hidden';
    document.body.appendChild(overlay);
    var closed=false;
    function close(){
      if(closed)return;
      closed=true;
      document.removeEventListener('keydown',onKey,true);
      document.body.style.overflow=prevOverflow;
      if(overlay.parentNode)overlay.parentNode.removeChild(overlay);
    }
    function onKey(e){if(e.key==='Escape'){e.preventDefault();close();}}
    exit.addEventListener('click',close);
    document.addEventListener('keydown',onKey,true);
    try{exit.focus();}catch(_){}
  }
  function openTable(table){
    if(!table||!table.isConnected)return;
    var msg=getText();
    var view=null;
    try{
      view=window.open('','_blank','popup=yes,width='+Math.max(800,(screen.availWidth||1200))+',height='+Math.max(600,(screen.availHeight||800))+',left=0,top=0,scrollbars=yes,resizable=yes');
    }catch(_){}
    if(!view){
      /* Graceful fallback: works on every browser, mobile, and strict popup blockers. */
      openInPageFallback(table);
      return;
    }
    var doc;
    try{doc=view.document;}catch(_){openInPageFallback(table);return;}
    var source=document.documentElement;
    doc.documentElement.lang=source.lang||'fa';
    doc.documentElement.dir=source.dir||'rtl';
    var base=doc.createElement('base');base.href=document.baseURI;doc.head.appendChild(base);
    var title=doc.createElement('title');title.textContent=msg.title;doc.head.appendChild(title);
    var meta=doc.createElement('meta');meta.name='viewport';meta.content='width=device-width,initial-scale=1';doc.head.appendChild(meta);
    var styles=document.querySelectorAll('head link[rel="stylesheet"],head style');
    for(var i=0;i<styles.length;i++)doc.head.appendChild(styles[i].cloneNode(true));
    doc.body.className=document.body.className;
    if(document.body.attributes){
      for(var j=0;j<document.body.attributes.length;j++){
        var attr=document.body.attributes[j];
        if(attr.name.indexOf('data-')===0)doc.body.setAttribute(attr.name,attr.value);
      }
    }
    var style=doc.createElement('style');
    style.textContent='html,body{width:100%;height:100%;min-height:100%;margin:0!important;overflow:hidden!important}'
      +'body{background:var(--surface,#fff)!important;color:var(--ink,#111)}'
      +'.table-view-screen{position:fixed;top:0;right:0;bottom:0;left:0;overflow:auto;padding:52px 12px 12px;box-sizing:border-box}'
      +'.table-view-screen table{max-width:none!important;table-layout:auto!important;margin-left:auto;margin-right:auto}'
      +'.table-view-screen table:not(.has-table-alignment){min-width:100%!important;width:max-content!important}'
      +'.table-view-screen .editor{max-height:none!important;max-block-size:none!important;overflow:visible!important;min-height:0}'
      +'.table-view-screen .text-toolbox,.table-view-screen .tbl-col-resizer,.table-view-screen .tbl-row-resizer,.table-view-screen .tbl-box-resizer{display:none!important}'
      +'.table-view-controls{position:fixed;top:8px;right:12px;z-index:999999;display:flex;gap:8px;align-items:center;background:var(--surface,#fff);color:var(--ink,#111);padding:4px;border-radius:9px;box-shadow:0 2px 10px rgba(0,0,0,.2);font:14px Tahoma,sans-serif}'
      +'.table-view-controls button{border:1px solid var(--line,#888);background:var(--surface,#fff);color:var(--ink,#111);border-radius:7px;padding:7px 10px;cursor:pointer}'
      +'.table-view-controls button:focus-visible{outline:3px solid var(--primary,#006f6a)}'
      +'.table-view-controls [hidden]{display:none!important}';
    doc.head.appendChild(style);
    var controls=doc.createElement('div');controls.className='table-view-controls';
    var hint=doc.createElement('span');hint.textContent=msg.hint;hint.hidden=true;
    var enter=doc.createElement('button');enter.type='button';enter.textContent=msg.fullscreen;enter.hidden=true;
    var exit=doc.createElement('button');exit.type='button';exit.textContent=msg.exit;
    controls.appendChild(hint);controls.appendChild(enter);controls.appendChild(exit);doc.body.appendChild(controls);
    var screenEl=doc.createElement('main');screenEl.className='table-view-screen';
    var wrap=doc.createElement('div');wrap.className=table.classList.contains('extra-data-table')?'extra-table-card':'table-wrap';
    wrap.appendChild(sanitizeClone(table));
    screenEl.appendChild(wrap);doc.body.appendChild(screenEl);
    var entered=false,closing=false;
    function close(){if(closing)return;closing=true;try{view.close();}catch(_){}}
    function fail(){if(view.closed)return;enter.hidden=false;hint.hidden=false;}
    function request(){
      requestFs(doc.documentElement).then(function(){entered=true;hint.hidden=true;enter.hidden=true;}).catch(fail);
    }
    exit.addEventListener('click',close);
    enter.addEventListener('click',request);
    doc.addEventListener('keydown',function(event){if(event.key==='Escape'){event.preventDefault();close();}},true);
    doc.addEventListener('fullscreenchange',function(){if(doc.fullscreenElement){entered=true;hint.hidden=true;enter.hidden=true;}else if(entered)close();});
    try{view.focus();}catch(_){}
    request();
  }
  document.addEventListener('click',function(event){
    var target=event.target;
    if(!target||typeof target.closest!=='function')return;
    var button=target.closest('[data-table-fullscreen]');
    if(!button)return;
    var card=button.dataset.tableFullscreen==='extra'?button.closest('.extra-table-card'):null;
    var table=card?card.querySelector('table.extra-data-table'):document.querySelector('.table-wrap > .table-scroll > table.data-table');
    openTable(table);
  });
})();
