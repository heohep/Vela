/* Vela motion for browser chrome only. None of the handlers intercept input. */
(() => {
  "use strict";
  if (document.documentURI !== "chrome://browser/content/browser.xhtml") return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const contrast = matchMedia("(forced-colors: active)");
  const active = new Set(), slots = new WeakMap(), inkLayers = new Set();
  const decel = "cubic-bezier(.05,.7,.1,1)";
  const standard = "cubic-bezier(.2,0,0,1)";
  const emphasized = "cubic-bezier(.2,0,.05,1)";
  const ready = () => !reduced.matches && !contrast.matches &&
    !document.hidden && !document.documentElement.hasAttribute("customizing");
  function motion(el,key,frames,duration,easing=standard,delay=0) {
    if (!el || !el.isConnected || !ready()) return null;
    let group=slots.get(el);
    if (!group) slots.set(el,group=new Map());
    group.get(key)?.cancel();
    const a=el.animate(frames,{duration,easing,delay,fill:"backwards",id:"vela-"+key});
    group.set(key,a);
    active.add(a);
    const done=()=>{
      active.delete(a);
      if(group.get(key)===a) group.delete(key);
    };
    a.finished.then(done,done);
    return a;
  }
  function stop(){
    clearTyping();
    for(const a of active)a.cancel();
    for(const layer of inkLayers)layer.remove();
    inkLayers.clear();
  }
  for(const pref of [reduced,contrast])pref.addEventListener("change",stop);
  window.addEventListener("unload",stop,{once:true});
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stop()});
  const html = tag => document.createElementNS("http://www.w3.org/1999/xhtml",tag);
  function circle(box,x,y,release=false) {
    if (!ready() || !box.width || !box.height) return;
    if(inkLayers.size>=5){
      const oldest=inkLayers.values().next().value;
      oldest.remove();inkLayers.delete(oldest);
    }
    const layer=html("div"),ink=html("span");
    layer.className="vela-ink";
    layer.setAttribute("aria-hidden","true");
    const dx=Math.max(0,Math.min(box.width,x-box.left));
    const dy=Math.max(0,Math.min(box.height,y-box.top));
    const r=Math.hypot(Math.max(dx,box.width-dx),Math.max(dy,box.height-dy));
    Object.assign(layer.style,{left:box.left+"px",top:box.top+"px",width:box.width+"px",height:box.height+"px"});
    Object.assign(ink.style,{left:(dx-r)+"px",top:(dy-r)+"px",width:(r*2)+"px",height:(r*2)+"px"});
    layer.append(ink);
    document.body.append(layer);
    inkLayers.add(layer);
    const wave=motion(ink,"wave",[
      {transform:"scale(.08)",opacity:.19},
      {transform:"scale(.67)",opacity:.135,offset:.49},
      {transform:"scale(1)",opacity:0}
    ],release?240:380,standard);
    const clean=()=>{inkLayers.delete(layer);layer.remove()};
    if(wave)wave.finished.then(clean,clean);else clean();
  }

  const targets=".tab-close-button,.tabbrowser-tab,toolbarbutton,.urlbar-page-action,.bookmark-item";
  // Ctrl+L and Alt+D also expand the field when the pointer is over the page.
  // Initial autofocus on about:newtab deliberately keeps the thin resting line.
  document.addEventListener("keydown",e=>{
    if(!e.isTrusted||e.repeat)return;
    const bar=document.getElementById("urlbar");
    if(!bar)return;
    if(e.key==="Escape")bar.removeAttribute("vela-edit");
    if((e.ctrlKey&&e.code==="KeyL")||(e.altKey&&e.code==="KeyD")||e.key==="F6"){
      requestAnimationFrame(()=>{
        if(bar.contains(document.activeElement))bar.setAttribute("vela-edit","true");
      });
    }
    if(!ready()||!["Enter"," "].includes(e.key))return;
    const control=e.target.closest?.("toolbarbutton,.tab-close-button,.urlbar-page-action");
    if(!control?.closest("#vertical-tabs,#nav-bar,#PersonalToolbar")||control.closest("panel,menupopup,.titlebar-buttonbox-container"))return;
    const b=control.getBoundingClientRect();
    if(b.width<340&&b.height<58)circle(b,b.x+b.width/2,b.y+b.height/2,true);
  },{capture:true,passive:true});
  document.addEventListener("focusout",e=>{
    if(e.target.id!=="urlbar-input")return;
    clearTyping();
    document.getElementById("urlbar")?.removeAttribute("vela-edit");
  },true);
  document.addEventListener("pointerdown",e=>{
    if(!ready()||!e.isTrusted||e.button!==0)return;
    const el=e.composedPath().find(part=>part?.matches?.(targets));
    if(!el||el.ownerDocument!==document||el.matches("[disabled],[disabled=true]")||
        !el.closest("#vertical-tabs,#nav-bar,#PersonalToolbar")||
        el.closest("panel,menupopup,.urlbarView,.titlebar-buttonbox-container"))return;
    const paint=el.querySelector(".tab-background")||el.querySelector(".toolbarbutton-badge-stack,.toolbarbutton-icon")||el;
    let box=paint.getBoundingClientRect();
    if(box.width<23||box.height<23)box=el.getBoundingClientRect();
    if(box.width>340||box.height>58)return;
    circle(box,e.clientX,e.clientY);
  },{capture:true,passive:true});

  // Keep the caret stationary. A burst of edits extends one continuous pulse.
  let typingTimer;
  function clearTyping(){
    clearTimeout(typingTimer);
    document.getElementById("urlbar")?.removeAttribute("vela-typing");
  }
  document.addEventListener("input",e=>{
    if(e.target.id!=="urlbar-input" || !e.isTrusted || !ready())return;
    const bar=e.target.closest("#urlbar");
    if(!bar || !bar.matches(":focus-within"))return;
    const wide=bar.getAttribute("vela-typing")!=="wide";
    bar.setAttribute("vela-typing",wide ? "wide" : "compact");
    clearTimeout(typingTimer);
    typingTimer=setTimeout(clearTyping,230);
  },true);

  // Use the live incoming panel, never a copy of the previous page or URL.
  // Firefox may finish switching before TabSelect (warm tab) or afterwards.
  let pageMotion, domainMotion, shieldMotion, accentMotion, pending, lastSwitch=-Infinity;
  function cancelAddress(){
    domainMotion?.cancel();
    shieldMotion?.cancel();
    accentMotion?.cancel();
  }
  function cancelSwitch(){
    pending=null;
    pageMotion?.cancel();
    cancelAddress();
    clearTyping();
  }
  function revealPage(){
    if(!pending)return;
    const {tab,quick,started}=pending;
    if(!ready() || tab.closing || gBrowser.selectedTab!==tab ||
       performance.now()-started>750 || document.documentElement.hasAttribute("inDOMFullscreen")){
      pending=null;
      return;
    }
    const deck=gBrowser.tabpanels;
    const panel=gBrowser.getPanel(tab.linkedBrowser);
    if(!panel || deck.selectedPanel!==panel || deck.hasAttribute("pendingpaint"))return;
    pending=null;
    const shape={transformOrigin:"50% 50%",clipPath:"inset(0 round var(--vela-page-corners, 0px))"};
    pageMotion=motion(panel,"page",[
      {...shape,opacity:quick ? .7 : .32,transform:quick ? "scale(.986)" : "scale(.958)"},
      {...shape,opacity:1,transform:"scale(1)"}
    ],quick?175:320,decel);
  }
  function switchTab(e){
    cancelSwitch();
    const tab=e.target, old=e.detail?.previousTab;
    if(!old || tab===old || !ready() || !window.gBrowser ||
       document.documentElement.matches("[popup-window],[inDOMFullscreen]") ||
       tab.closest("[movingtab],tab-split-view-wrapper") || e.detail.previousTabInAdoptedSplitView)return;
    const started=performance.now();
    const quick=started-lastSwitch<175;
    lastSwitch=started;
    pending={tab,quick,started};
    requestAnimationFrame(()=>{
      if(gBrowser.selectedTab!==tab || started!==lastSwitch || !ready())return;
      revealPage();
      const bar=document.getElementById("urlbar");
      if(!bar || bar.matches("[focused],[usertyping],[open],[popover-open],[searchmode],:focus-within") ||
         bar.getAttribute("pageproxystate")!=="valid")return;
      domainMotion=motion(bar.querySelector(".urlbar-input"),"domain",[
        {opacity:.32,translate:quick ? "0 4px" : "0 9px"},
        {opacity:1,translate:"0 0"}
      ],quick?155:265,decel);
      shieldMotion=motion(bar.querySelector("#trust-icon"),"identity",[
        {scale:".82"},{scale:"1.06",offset:.62},{scale:"1"}
      ],quick?165:290,standard);
      const box=bar.querySelector(".urlbar-input-container");
      if(!box)return;
      const line=html("span");
      line.className="vela-domain-accent";
      line.setAttribute("aria-hidden","true");
      box.append(line);
      accentMotion=motion(line,"domain-accent",[
        {transform:"translateY(2px) scaleX(.06)",opacity:0,easing:decel},
        {transform:"translateY(0) scaleX(.72)",opacity:.88,offset:.34,easing:standard},
        {transform:"translateY(0) scaleX(1)",opacity:0}
      ],quick?205:385,"linear");
      const remove=()=>{line.remove();if(accentMotion?.effect.target===line)accentMotion=null};
      if(accentMotion)accentMotion.finished.then(remove,remove);else remove();
    });
  }
  document.addEventListener("TabSelect",switchTab,true);
  document.addEventListener("TabSwitched",e=>{
    if(pending?.tab===e.detail?.tab)requestAnimationFrame(revealPage);
  },true);
  document.addEventListener("TabSwitchDone",revealPage,true);
  document.addEventListener("focusin",e=>{
    if(e.target.closest?.("#urlbar"))cancelAddress();
  },true);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)cancelSwitch()});

  function select(e){
    document.getElementById("urlbar")?.removeAttribute("vela-edit");
    if(!ready())return;
    const tab=e.target;
    if(!tab.closest("#vertical-tabs") || tab.closest("[movingtab]"))return;
    const icon=tab.querySelector(".tab-icon-stack");
    if(!tab.hasAttribute("busy"))
      motion(icon,"select",[{transform:"scale(.82)"},{transform:"scale(1.09)",offset:.55},{transform:"scale(1)"}],300,standard);
  }
  document.addEventListener("TabSelect",select,true);
  document.addEventListener("TabOpen",e=>{
    const tab=e.target;
    if(!ready()||!tab.closest("#vertical-tabs")||e.detail?.adoptedTab)return;
    requestAnimationFrame(()=>{
      if(!tab.isConnected||tab.closing)return;
      motion(tab.querySelector(".tab-stack"),"enter",[
        {opacity:.05,transform:"scale(.8)",transformOrigin:"center"},
        {opacity:1,transform:"scale(1)",transformOrigin:"center"}
      ],270,decel);
    });
  },true);
  document.addEventListener("TabClose",e=>{
    if(e.detail?.adoptedBy||!ready())return;
    const stack=e.target.querySelector(".tab-stack");
    slots.get(stack)?.get("enter")?.cancel();
    motion(stack,"exit",[{opacity:1,transform:"scale(1)"},{opacity:0,transform:"scale(.78)"}],115,"cubic-bezier(.3,0,.8,.15)");
  },true);
  for(const name of ["TabPinned","TabUnpinned","TabMove","TabGroupCollapse","TabGroupExpand"]){
    document.addEventListener(name,e=>{
      if(!ready()||e.target.closest("[movingtab]"))return;
      const el=e.target.querySelector(".tab-icon-stack,.tab-group-label");
      motion(el,"reorder",[{scale:".85"},{scale:"1.075",offset:.6},{scale:"1"}],280,standard);
    },true);
  }
  const panels=new Set(["appMenu-popup","widget-overflow","downloadsPanel","unified-extensions-panel",
    "editBookmarkPanel","customizationui-widget-panel","allTabsMenu-allTabsView"]);
  document.addEventListener("popupshowing",e=>{
    const panel=e.target;
    if(!ready()||panel.ownerDocument!==document||!panels.has(panel.id))return;
    const view=panel.querySelector("panelmultiview")||panel.querySelector(".panel-subview-body,#editBookmarkPanelContent");
    if(!view)return;
    motion(view,"panel",[
      {opacity:.12,transform:"translateY(-6px) scale(.975)",transformOrigin:"top right"},
      {opacity:1,transform:"translateY(0) scale(1)",transformOrigin:"top right"}
    ],250,decel);
  },true);
  document.addEventListener("popuphidden",e=>{
    if(!panels.has(e.target.id))return;
    const view=e.target.querySelector("panelmultiview,.panel-subview-body,#editBookmarkPanelContent");
    slots.get(view)?.get("panel")?.cancel();
  },true);
  window.addEventListener("load",()=>{
    if(!ready())return;
    const bar=document.querySelector("#urlbar .urlbar-background");
    motion(bar,"launch",[{scale:".86 1",opacity:.15},{scale:"1 1",opacity:1}],400,emphasized);
    const rail=document.getElementById("vertical-tabs");
    motion(rail,"rail",[{opacity:0,translate:"-6px 0"},{opacity:1,translate:"0 0"}],320,decel,50);
  },{once:true});
})();
