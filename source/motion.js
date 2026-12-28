/* Vela motion for browser chrome only. */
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
  // Use the address slot, not the floating suggestions panel, as the
  // boundary. This also covers the drag space and gaps between buttons.
  const nav=document.getElementById("nav-bar");
  const address=document.getElementById("urlbar-container");
  if(nav && address && !document.documentElement.matches("[popup-window],[privatebrowsingmode]")){
    function clearZone(){nav.removeAttribute("vela-zone");}
    function trackZone(event){
      if(event.pointerType==="touch")return;
      const {left,right}=address.getBoundingClientRect();
      if(right<=left)return clearZone();
      const start=left+parseFloat(getComputedStyle(address).paddingLeft);
      const zone=event.clientX<start?"left":event.clientX>right?"right":"center";
      if(nav.getAttribute("vela-zone")!==zone)nav.setAttribute("vela-zone",zone);
    }
    nav.addEventListener("pointerenter",trackZone);
    nav.addEventListener("pointermove",trackZone,true);
    nav.addEventListener("pointerleave",clearZone);
    nav.addEventListener("pointercancel",clearZone);
    window.addEventListener("blur",clearZone);
  }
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
    cancelReload();
    resetViewport();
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

  // Keep the tab grid at its final layout while the space it occupies changes
  // with the launcher snapshot. The web viewport receives real resize events.
  let resizeMotion, resizing;
  // Ease the live page's width and height independently. Only the outer
  // window drives this, so changing the tabbox can't feed back into itself.
  const viewport=document.getElementById("tabbrowser-tabbox");
  if(nav && address && viewport && !document.documentElement.matches("[popup-window],[privatebrowsingmode]")){
    window.addEventListener("load",()=>{
      const rail=document.getElementById("sidebar-container");
      if(!rail)return;
      // Measure the slot outside the animated padding in unscaled body coordinates.
      // The rail's right edge already has its final position during a toggle.
      const align=new ResizeObserver(()=>{
        if(!rail.hasAttribute("sidebar-launcher-expanded") || rail.hasAttribute("sidebar-positionend"))return;
        const side=rail.getBoxQuads({relativeTo:document.body})[0];
        const slot=address.getBoxQuads({relativeTo:document.body})[0];
        if(!side || !slot)return;
        const page=getComputedStyle(viewport);
        const tangent=side.p2.x+parseFloat(page.marginLeft)+parseFloat(page.borderTopLeftRadius);
        const inset=Math.max(0,Math.min(tangent,slot.p2.x-210)-slot.p1.x);
        address.style.setProperty("--vela-url-start",inset.toFixed(2)+"px");
      });
      for(const node of [rail,nav,address])align.observe(node,{box:"border-box"});
    },{once:true});
  }
  let followFrame=0, lastSample=0, shownWidth=0, shownHeight=0;
  let previousX,previousY,fixedRightUntil=0,fixedBottomUntil=0;
  function resetViewport(){
    cancelAnimationFrame(followFrame);
    followFrame=lastSample=0;
    shownWidth=innerWidth;
    shownHeight=innerHeight;
    viewport?.style.removeProperty("--vela-follow-x");
    viewport?.style.removeProperty("--vela-follow-y");
    viewport?.removeAttribute("vela-follow-clip");
  }
  function followViewport(now){
    followFrame=0;
    if(!ready() || resizing || window.windowState!==window.STATE_NORMAL ||
       document.documentElement.matches("[inFullscreen],[inDOMFullscreen],[chromehidden],[popup-window]")){
      resetViewport();
      return;
    }
    const dt=Math.max(0,now-lastSample);
    lastSample=now;
    const w=innerWidth,h=innerHeight;
    // Keep at least 6px of frame even on a fast inward drag. Never scale
    // page pixels or restart a fixed-length transition on each mouse event.
    const follow=gap=>Math.max(-20,Math.min(20,gap*Math.exp(-dt/32)));
    // A resize from the left/top already moves the page with the native
    // window. Adding a second spring to its fixed right/bottom makes it jump.
    // Gecko sometimes reports the new origin before the matching dimensions.
    // Keep the anchor through those split notifications and the settling tail.
    if(window.screenX!==previousX)fixedRightUntil=now+120;
    if(window.screenY!==previousY)fixedBottomUntil=now+120;
    previousX=window.screenX;
    previousY=window.screenY;
    const x=now<fixedRightUntil ? 0 : follow(w-shownWidth);
    const y=now<fixedBottomUntil ? 0 : follow(h-shownHeight);
    if(Math.max(Math.abs(x),Math.abs(y))<.5){
      resetViewport();
      return;
    }
    shownWidth=w-x;
    shownHeight=h-y;
    viewport.style.setProperty("--vela-follow-x",Math.round(x)+"px");
    viewport.style.setProperty("--vela-follow-y",Math.round(y)+"px");
    viewport.toggleAttribute("vela-follow-clip",x < -6 || y < -6);
    followFrame=requestAnimationFrame(followViewport);
  }
  if(viewport)window.addEventListener("load",()=>{
    resetViewport();
    previousX=window.screenX;
    previousY=window.screenY;
    window.addEventListener("resize",()=>{
      if(followFrame)return;
      lastSample=performance.now();
      followViewport(lastSample);
    });
    window.addEventListener("sizemodechange",resetViewport);
    document.addEventListener("visibilitychange",resetViewport);
  },{once:true});
  window.VelaResizePage = transition => {
    const root = document.documentElement;
    const rail = document.getElementById("sidebar-container");
    if (!rail || !ready() || root.hasAttribute("sidebar-expand-on-hover")) return;
    resetViewport();
    const edge = root.hasAttribute("sidebar-positionend") ? "marginInlineStart" : "marginInlineEnd";
    // A second click skips the previous view transition. Hold the current
    // width until the replacement takes over to avoid a full-width flash.
    resizing = transition;
    if (resizeMotion) {
      // pause() alone can advance another frame before taking effect.
      const position = resizeMotion.currentTime;
      resizeMotion.pause();
      resizeMotion.currentTime = position;
    }
    const footprint = () => rail.getBoundingClientRect().width + (parseFloat(getComputedStyle(rail)[edge]) || 0);
    const start = footprint();
    const cleanup = () => {
      if (resizing !== transition) return;
      resizeMotion?.cancel();
      resizeMotion = resizing = null;
    };
    transition.finished.then(cleanup,cleanup);
    transition.updateCallbackDone.then(() => {
      if (resizing !== transition || !ready()) return;
      resizeMotion?.cancel();
      const width = rail.getBoundingClientRect().width;
      if (!width || Math.abs(start - footprint()) < 1) return;
      const style = getComputedStyle(root);
      const duration = parseFloat(style.getPropertyValue("--vela-rail-duration"));
      const easing = style.getPropertyValue("--vela-rail-ease").trim();
      if (!duration || !easing) return;
      const animation = rail.animate([{[edge]:start-width+"px"},{}],
        {duration,easing,fill:"backwards",id:"vela-page-resize"});
      resizeMotion = animation;
      animation.pause();
      transition.ready.then(() => animation.play(), () => animation.cancel());
    },cleanup);
  };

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
    cancelReload();
    pageMotion?.cancel();
    cancelAddress();
    clearTyping();
  }
  function pulseAddress(bar,duration){
    const box=bar?.querySelector(".urlbar-input-container");
    if(!box)return;
    accentMotion?.cancel();
    const line=html("span");
    line.className="vela-domain-accent";
    line.setAttribute("aria-hidden","true");
    box.append(line);
    accentMotion=motion(line,"domain-accent",[
      {transform:"translateY(2px) scaleX(.06)",opacity:0,easing:decel},
      {transform:"translateY(0) scaleX(.72)",opacity:.88,offset:.34,easing:standard},
      {transform:"translateY(0) scaleX(1)",opacity:0}
    ],duration,"linear");
    const remove=()=>{line.remove();if(accentMotion?.effect.target===line)accentMotion=null};
    if(accentMotion)accentMotion.finished.then(remove,remove);else remove();
  }
  const pageShape={transformOrigin:"50% 50%",clipPath:"inset(0 round var(--vela-page-corners, 0px))"};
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
    pageMotion=motion(panel,"page",[
      {...pageShape,opacity:quick ? .7 : .32,transform:quick ? "scale(.986)" : "scale(.958)"},
      {...pageShape,opacity:1,transform:"scale(1)"}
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
      pulseAddress(bar,quick?205:385);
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

  // Hold the compressed frame until both the press and the network load
  // finish. Give the return its own Material emphasized curve.
  const pressedPage={...pageShape,transform:"scale(.985)"};
  let reloadMotion,loading=false;
  function cancelReload(){
    reloadMotion?.cancel();
    reloadMotion=null;
    loading=false;
  }
  function settleReload(){
    if(loading || reloadMotion?.playState!=="finished")return;
    const panel=reloadMotion.effect.target;
    const easing=getComputedStyle(panel).getPropertyValue("--v-emphasized").trim();
    cancelReload();
    pageMotion=motion(panel,"reload-release",[
      pressedPage,{...pageShape,transform:"scale(1)"}
    ],200,easing || standard);
  }
  function startReload(browser){
    if(!ready() || pending || document.documentElement.matches("[popup-window],[inDOMFullscreen]") ||
       gBrowser.selectedTab.closest("tab-split-view-wrapper"))return;
    const panel=gBrowser.getPanel(browser);
    if(!panel || panel!==gBrowser.tabpanels.selectedPanel)return;
    if(reloadMotion && reloadMotion.effect.target!==panel)cancelReload();
    loading=true;
    if(reloadMotion)return;
    pulseAddress(document.getElementById("urlbar"),350);
    // Continue from the visible scale if F5 interrupts a return.
    const from=pageMotion?.id==="vela-reload-release" && pageMotion.playState==="running"
      ? getComputedStyle(panel).transform : "scale(1)";
    pageMotion?.cancel();
    reloadMotion=panel.animate([
      {...pageShape,transform:from},pressedPage
    ],{id:"vela-reload",duration:150,easing:standard,fill:"both"});
    reloadMotion.onfinish=settleReload;
  }
  document.addEventListener("fullscreenchange",cancelReload);
  window.addEventListener("load",()=>{
    const progress=Ci.nsIWebProgressListener;
    const listener={
      onStateChange(browser,webProgress,request,flags){
        if(!(flags & progress.STATE_IS_NETWORK) || !webProgress?.isTopLevel ||
           browser!==gBrowser.selectedBrowser)return;
        if(flags & progress.STATE_START){
          if(webProgress.loadType & Ci.nsIDocShell.LOAD_CMD_RELOAD)startReload(browser);
          else cancelReload();
        }else if(flags & progress.STATE_STOP){
          loading=false;
          settleReload();
        }
      }
    };
    gBrowser.addTabsProgressListener(listener);
    window.addEventListener("unload",()=>gBrowser.removeTabsProgressListener(listener),{once:true});
  },{once:true});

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
  // Gecko empties the palette synchronously in exit(). Reverse the entrance
  // before Done or Escape, leaving tab changes and shutdown synchronous.
  const toolbox=document.getElementById("navigator-toolbox");
  toolbox.addEventListener("customizationready",()=>{
    const editor=document.getElementById("customization-container");
    if(!editor || reduced.matches || contrast.matches || document.hidden)return;
    const session=new AbortController();
    const {signal}=session;
    let closing=false;
    const reveal=editor.animate([
      {opacity:0,transform:"scale(.974)"},
      {opacity:1,transform:"scale(1)"}
    ],{duration:210,easing:"cubic-bezier(.25,0,.2,1)",fill:"backwards",id:"vela-editor"});
    active.add(reveal);
    function close(event){
      if(event.defaultPrevented || editor.hidden || document.hidden || reduced.matches || contrast.matches)return;
      if(event.type==="click"){
        if(event.target.id!=="customization-done-button" || event.button!==0)return;
      }else if(event.key!=="Escape" || document.querySelector("menupopup[open],panel[panelopen]"))return;
      event.preventDefault();
      event.stopPropagation();
      if(closing)return;
      closing=true;
      reveal.reverse();
      const finish=()=>{
        if(!signal.aborted && !editor.hidden)window.gCustomizeMode.exit();
      };
      reveal.finished.then(finish,finish);
    }
    editor.addEventListener("click",close,{capture:true,signal});
    document.addEventListener("keypress",close,{capture:true,signal});
    toolbox.addEventListener("aftercustomization",()=>{
      session.abort();
      active.delete(reveal);
      reveal.cancel();
    },{once:true});
  });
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
  // Give the launcher the same progress as the composited UI. No frame
  // bridge is needed for maximized windows or the headless test runner.
  const windowInset=210; // 2.1% per edge, in ten-thousandths of the client size.
  const frameClosing=401; // Outside the 0..400 inset range, see WindowFrame.
  const auxiliary="[popup-window],[chromehidden],[web-extension-popup-window]";
  function exitAudio(quit){
    const actors=new Set();
    const windows=quit?Services.wm.getEnumerator("navigator:browser"):[window];
    for(const win of windows){
      for(const tab of win.gBrowser?.tabs ?? []){
        const root=tab.linkedBrowser?.browsingContext;
        if(!root || tab.muted || !(tab.soundPlaying || root.mediaController?.isPlaying))continue;
        const frames=[root];
        for(const context of frames){
          frames.push(...context.children);
          try{
            const actor=context.currentWindowGlobal?.getActor("VelaSpectrum");
            if(actor)actors.add(actor);
          }catch{} // A subframe may already be navigating away.
        }
      }
    }
    if(!actors.size)return null;
    return gain=>{
      for(const actor of actors){
        try{actor.sendAsyncMessage(gain==null?"RestoreVolume":"FadeVolume",gain);}
        catch{actors.delete(actor);}
      }
    };
  }
  function frameBridge(prepare=false){
    if(Services.appinfo.OS!=="WINNT" || window.windowState!==window.STATE_NORMAL)return null;
    let lib;
    try {
      const handle=window.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow).nativeHandle;
      if(!Number(handle))return null;
      const {ctypes}=ChromeUtils.importESModule("resource://gre/modules/ctypes.sys.mjs");
      lib=ctypes.open("user32.dll");
      const notify=lib.declare("NotifyWinEvent",ctypes.winapi_abi,ctypes.void_t,
        ctypes.uint32_t,ctypes.uintptr_t,ctypes.int32_t,ctypes.int32_t);
      const hwnd=ctypes.uintptr_t(Number(handle));
      let release;
      if(prepare){
        const prop="Vela.InitialInset";
        const put=lib.declare("SetPropW",ctypes.winapi_abi,ctypes.int32_t,
          ctypes.uintptr_t,ctypes.char16_t.ptr,ctypes.uintptr_t);
        const remove=lib.declare("RemovePropW",ctypes.winapi_abi,ctypes.uintptr_t,
          ctypes.uintptr_t,ctypes.char16_t.ptr);
        if(put(hwnd,prop,windowInset))release=()=>remove(hwnd,prop);
      }
      let previous=-1;
      return {
        release(){release?.();release=null;},
        set(value,force=false){
          if(force || value!==previous)notify(0x01A7,hwnd,0,value);
          previous=value;
        },
        dispose(){this.release();lib.close();}
      };
    }catch(error){
      lib?.close();
      console.warn("Vela frame motion",error);
      return null;
    }
  }
  // The HWND exists before the first layout. Give the launcher time to
  // install the initial mask before Windows presents a full-size frame.
  let initialFrame;
  window.addEventListener("MozBeforeInitialXULLayout",()=>{
    if(!reduced.matches && !contrast.matches && !document.documentElement.matches(auxiliary)){
      initialFrame=frameBridge(true);
    }
  },{once:true});
  // Script-closed windows can bypass the animated command. Notify the launcher
  // before unload, while the native owner is still visible.
  window.addEventListener("DOMWindowClose",event=>{
    if(event.target!==window || !event.isTrusted || event.defaultPrevented)return;
    const frame=frameBridge();
    if(!frame)return;
    frame.set(frameClosing);
    frame.dispose();
    setTimeout(()=>{
      if(window.closed || Services.startup.shuttingDown)return;
      const restore=frameBridge();
      restore?.set(0);
      restore?.dispose();
    },240);
  },true);
  window.addEventListener("unload",()=>initialFrame?.dispose(),{once:true});
  window.addEventListener("load",()=>{
    if(document.documentElement.matches(auxiliary)){
      initialFrame?.dispose();
      initialFrame=null;
      return;
    }
    let current,closing=false;
    const allowed=()=>ready() && !Services.startup.shuttingDown &&
      window.windowState!==window.STATE_MINIMIZED &&
      !document.documentElement.matches("[inDOMFullscreen],[inFullscreen],[window-modal-open]");
    function play(exit,complete,audio,visual=true){
      const from=current?.amount() ?? (exit?0:1);
      current?.cancel();
      const duration=exit?180:300;
      const frame=visual ? initialFrame || frameBridge() : null;
      initialFrame=null;
      const key=value=>({transform:"scale("+(1-2*windowInset/10000*value)+")",opacity:1-.86*value});
      const end=exit?1:0;
      const animation=document.body.animate(visual?[key(from),key(end)]:[],{
        duration,easing:exit?"cubic-bezier(.3,0,.8,.15)":"cubic-bezier(.24,0,.2,1)",
        fill:"both",id:exit?"vela-window-close":"vela-window-open"
      });
      active.add(animation);
      let raf,timeout,finished=false;
      const amount=()=>from+(end-from)*(animation.effect.getComputedTiming().progress??0);
      function sync(){
        frame?.set(Math.round(windowInset*amount()));
        // Use the Material exit curve in perceptual rather than linear gain.
        if(audio)audio((1-(animation.effect.getComputedTiming().progress??0))**4);
        raf=requestAnimationFrame(sync);
      }
      function cancel(){
        if(current?.cancel!==cancel)return;
        current=null;
        clearTimeout(timeout);
        cancelAnimationFrame(raf);
        if(!window.closed && !Services.startup.shuttingDown){
          frame?.set(0);
          audio?.(null);
        }
        frame?.dispose();
        active.delete(animation);
        animation.cancel();
      }
      function finish(){
        if(finished || current?.cancel!==cancel)return;
        finished=true;
        clearTimeout(timeout);
        if(!exit){cancel();return;}
        // Gecko can keep painting the last pose while it saves the session.
        // Keep the outline on that pose until the window actually goes away.
        cancelAnimationFrame(raf);
        audio?.(0);
        frame?.set(windowInset);
        // A cancelled quit, unload prompt or policy must leave a usable window.
        timeout=setTimeout(()=>{if(!Services.startup.shuttingDown)cancel();},240);
        complete();
      }
      current={amount,cancel};
      if(exit){
        if(frame || audio)sync();
        timeout=setTimeout(finish,duration+120);
      }else{
        // A cold startup can occupy the main thread through the entire first
        // refresh. Hold the first pose until the window can present frames.
        animation.pause();
        animation.currentTime=0;
        frame?.set(windowInset);
        timeout=setTimeout(cancel,900);
        raf=requestAnimationFrame(()=>{
          frame?.set(windowInset,true);
          raf=requestAnimationFrame(()=>{
            frame?.set(windowInset,true);
            frame?.release();
            animation.play();
            if(frame)sync();
          });
        });
      }
      animation.finished.then(finish,finish);
    }
    if(allowed())play(false);
    else {
      initialFrame?.dispose();
      initialFrame=null;
    }
    function close(event,quit){
      if(closing)return true;
      if(Services.startup.shuttingDown)return false;
      const visual=allowed();
      const audio=exitAudio(quit);
      if(!visual && !audio)return false;
      closing=true;
      const commit=()=>{
        if(window.closed)return;
        try {
          if(quit)goQuitApplication(event);
          else BrowserCommands.tryToCloseWindow(event);
        }finally{
          closing=false;
          if(!window.closed && !Services.startup.shuttingDown)current?.cancel();
        }
      };
      try {play(true,commit,audio,visual);}
      catch(error){current?.cancel();closing=false;return false;}
      return true;
    }
    window.addEventListener("command",event=>{
      if(!event.isTrusted || event.defaultPrevented)return;
      const id=event.target.id;
      if(id!=="cmd_closeWindow" && id!=="cmd_quitApplication")return;
      if(close(event,id==="cmd_quitApplication")){
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },true);
    const nativeClose=window.onclose;
    if(nativeClose===window.WindowIsClosing){
      window.onclose=event=>close(event,false)?false:nativeClose.call(window,event);
    }
    window.addEventListener("DOMWillOpenModalDialog",()=>current?.cancel(),true);
    window.addEventListener("unload",()=>{
      const frame=frameBridge();
      frame?.set(frameClosing);
      frame?.dispose();
      current?.cancel();
    },{once:true});
  },{once:true});
})();
