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
  const ready = (preparing=false) => !reduced.matches && !contrast.matches &&
    (preparing || !document.hidden) && !document.documentElement.hasAttribute("customizing");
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
  function addressInset(rail){
    if(!address || !viewport || !rail?.hasAttribute("sidebar-launcher-expanded") ||
       rail.hasAttribute("sidebar-positionend"))return "0px";
    const side=rail.getBoxQuads({relativeTo:document.body})[0];
    const slot=address.getBoxQuads({relativeTo:document.body})[0];
    if(!side || !slot)return "0px";
    const page=getComputedStyle(viewport);
    const tangent=side.p2.x+parseFloat(page.marginLeft)+parseFloat(page.borderTopLeftRadius);
    return Math.max(0,Math.min(tangent,slot.p2.x-210)-slot.p1.x).toFixed(2)+"px";
  }
  if(nav && address && viewport && !document.documentElement.matches("[popup-window],[privatebrowsingmode]")){
    window.addEventListener("load",()=>{
      const rail=document.getElementById("sidebar-container");
      if(!rail)return;
      // Measure the slot outside the animated padding in unscaled body coordinates.
      // The rail's right edge already has its final position during a toggle.
      let alignFrame;
      function alignAddress(){
        alignFrame=0;
        if(document.body.hasAttribute("vela-window-sizing"))return;
        const value=addressInset(rail);
        if(address.style.getPropertyValue("--vela-url-start")!==value)
          address.style.setProperty("--vela-url-start",value);
      }
      const align=new ResizeObserver(()=>{
        // Padding can resize the observed address slot. Never change its
        // dimensions from inside the delivery of a resize notification.
        if(!alignFrame && !document.body.hasAttribute("vela-window-sizing"))
          alignFrame=requestAnimationFrame(alignAddress);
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
    if(!ready() || resizing || document.body.hasAttribute("vela-window-sizing") || window.windowState!==window.STATE_NORMAL ||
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
  // Give the launcher the same progress as the composited UI. Maximized
  // windows only need the frame bridge while their outline is changing.
  const windowInset=210; // 2.1% per edge, in ten-thousandths of the client size.
  const minimizeInset=380; // Match the launcher's 0..400 frame range.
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
  function frameBridge(prepare=false,screenTransition=false){
    if(Services.appinfo.OS!=="WINNT" || (!screenTransition && window.windowState!==window.STATE_NORMAL))return null;
    let lib;
    try {
      const handle=window.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow).nativeHandle;
      if(!Number(handle))return null;
      const {ctypes}=ChromeUtils.importESModule("resource://gre/modules/ctypes.sys.mjs");
      lib=ctypes.open("user32.dll");
      const notify=lib.declare("NotifyWinEvent",ctypes.winapi_abi,ctypes.void_t,
        ctypes.uint32_t,ctypes.uintptr_t,ctypes.int32_t,ctypes.int32_t);
      const hwnd=ctypes.uintptr_t(Number(handle));
      const publish=screenTransition && lib.declare("SetPropW",ctypes.winapi_abi,
        ctypes.int32_t,ctypes.uintptr_t,ctypes.char16_t.ptr,ctypes.uintptr_t);
      const clear=screenTransition && lib.declare("RemovePropW",ctypes.winapi_abi,
        ctypes.uintptr_t,ctypes.uintptr_t,ctypes.char16_t.ptr);
      let release;
      if(prepare){
        const prop="Vela.InitialInset";
        const put=lib.declare("SetPropW",ctypes.winapi_abi,ctypes.int32_t,
          ctypes.uintptr_t,ctypes.char16_t.ptr,ctypes.uintptr_t);
        const remove=lib.declare("RemovePropW",ctypes.winapi_abi,ctypes.uintptr_t,
          ctypes.uintptr_t,ctypes.char16_t.ptr);
        if(put(hwnd,prop,windowInset))release=()=>remove(hwnd,prop);
      }
      let previous=-1,restoreAlpha;
      return {
        fade(){
          // Limit the layered style to this window and this transition.
          // Leave windows with existing per-pixel transparency alone.
          const index=-20,layered=0x80000;
          const get=lib.declare("GetWindowLongW",ctypes.winapi_abi,
            ctypes.int32_t,ctypes.uintptr_t,ctypes.int32_t);
          const put=lib.declare("SetWindowLongW",ctypes.winapi_abi,
            ctypes.int32_t,ctypes.uintptr_t,ctypes.int32_t,ctypes.int32_t);
          const alpha=lib.declare("SetLayeredWindowAttributes",ctypes.winapi_abi,
            ctypes.int32_t,ctypes.uintptr_t,ctypes.uint32_t,ctypes.uint8_t,ctypes.uint32_t);
          const style=get(hwnd,index);
          if(style & layered)return null;
          put(hwnd,index,style|layered);
          if(!(get(hwnd,index)&layered))return null;
          restoreAlpha=()=>{
            alpha(hwnd,0,255,2);
            put(hwnd,index,get(hwnd,index)&~layered);
            restoreAlpha=null;
          };
          if(!alpha(hwnd,0,255,2)){restoreAlpha();return null;}
          return value=>alpha(hwnd,0,Math.round(255*value),2);
        },
        // The native frame keeps the old visible region in screen space
        // until playback starts. sizemodechange can precede WM_SIZE, so
        // measure against the target monitor even on that first frame.
        pose(previous){
          const rect=ctypes.int32_t.array(4);
          const read=(name,out)=>lib.declare(name,ctypes.winapi_abi,ctypes.int32_t,
            ctypes.uintptr_t,ctypes.int32_t.ptr)(hwnd,out.addressOfElement(0));
          if(!previous){
            const clip=rect(),outer=rect();
            if(!read("GetWindowRgnBox",clip) || !read("GetWindowRect",outer))return null;
            previous=[outer[0]+clip[0],outer[1]+clip[1],outer[0]+clip[2],outer[1]+clip[3]];
          }
          const monitor=lib.declare("MonitorFromWindow",ctypes.winapi_abi,ctypes.uintptr_t,
            ctypes.uintptr_t,ctypes.uint32_t)(hwnd,2);
          const info=ctypes.int32_t.array(10)();
          info[0]=40;
          if(!lib.declare("GetMonitorInfoW",ctypes.winapi_abi,ctypes.int32_t,
            ctypes.uintptr_t,ctypes.int32_t.ptr)(monitor,info.addressOfElement(0)))return null;
          const i=window.windowState===window.STATE_FULLSCREEN?1:5;
          // The native mask hides the first non-client row. The layout
          // itself still spans the entire client height.
          const left=Math.max(0,previous[0]-info[i]),top=Math.max(0,previous[1]-info[i+1]-1);
          const right=Math.max(0,info[i+2]-previous[2]),bottom=Math.max(0,info[i+3]-previous[3]);
          const width=info[i+2]-info[i]-left-right,height=info[i+3]-info[i+1]-top-bottom;
          if(width<64 || height<64)return null;
          return {x:left/(left+right||1),y:top/(top+bottom||1),
            width:width/devicePixelRatio,height:height/devicePixelRatio,previous};
        },
        release(){release?.();release=null;},
        set(value,force=false){
          if(force || value!==previous){
            // The launcher can fall behind if the window thread was busy.
            // One pending notification now carries the latest geometry.
            if(publish)publish(hwnd,"Vela.FrameSample",value+1);
            notify(0x01A7,hwnd,0,value);
          }
          previous=value;
        },
        dispose(){
          restoreAlpha?.();
          if(clear)clear(hwnd,"Vela.FrameSample");
          this.release();
          lib.close();
        }
      };
    }catch(error){
      lib?.close();
      console.warn("Vela frame motion",error);
      return null;
    }
  }
  function systemMinimize(){
    if(Services.appinfo.OS!=="WINNT" ||
       Cc["@mozilla.org/gfx/info;1"].getService(Ci.nsIGfxInfo).isHeadless)return null;
    let lib;
    try {
      const {ctypes:c}=ChromeUtils.importESModule("resource://gre/modules/ctypes.sys.mjs");
      const hwnd=c.uintptr_t(Number(window.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow).nativeHandle));
      const file=Services.dirsvc.get("XREExeF",Ci.nsIFile).parent;
      file.append("browser");
      file.append("VelaWindow.dll");
      lib=c.open(file.path);
      const declare=(name,type)=>lib.declare(name,c.winapi_abi,type,c.uintptr_t);
      const attach=declare("Attach",c.int32_t), requested=declare("Requested",c.int32_t);
      const commit=declare("Commit",c.void_t), detach=declare("Detach",c.void_t);
      const hold=declare("HoldPaint",c.void_t), release=declare("ReleasePaint",c.void_t);
      const takeRestore=declare("TakeRestore",c.int32_t);
      if(!attach(hwnd)){lib.close();return null;}
      let handoff;
      function afterPaint(){
        cancelAnimationFrame(handoff);
        handoff=requestAnimationFrame(()=>{
          handoff=requestAnimationFrame(()=>release(hwnd));
        });
      }
      return {
        afterPaint,
        takeRestore:()=>takeRestore(hwnd),
        handoff(action){
          release(hwnd);
          hold(hwnd);
          try{action();}
          finally{afterPaint();}
        },
        requested:()=>requested(hwnd),
        commit:()=>commit(hwnd),
        dispose(){cancelAnimationFrame(handoff);detach(hwnd);lib.close();}
      };
    }catch(error){
      lib?.close();
      console.warn("Vela system minimize",error);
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
    const system=systemMinimize();
    const changeBounds=action=>system?system.handoff(action):action();
    let minimized=window.windowState===window.STATE_MINIMIZED;
    let lastMode=window.windowState;
    let hasNormalBounds=lastMode===window.STATE_NORMAL;
    let normalPose,prepared,maximizeFrame,normalToolbar;
    // Gecko chooses button density and flexible spacers from the native
    // viewport. Remember their actual sizes before that breakpoint changes.
    function measureToolbar(){
      if(window.windowState!==window.STATE_NORMAL || !nav ||
         document.body.hasAttribute("vela-window-sizing"))return;
      const style=getComputedStyle(nav);
      normalToolbar={
        inner:style.getPropertyValue("--toolbarbutton-padding-inner"),
        outer:style.getPropertyValue("--toolbarbutton-padding-outer"),
        address:addressInset(rail),
        springs:Array.from(nav.querySelectorAll("toolbarspring:not(#vertical-spacer)"),
          node=>[node,node.clientWidth])
      };
    }
    if(nav){
      const observer=new ResizeObserver(measureToolbar);
      observer.observe(nav);
      if(address)observer.observe(address);
      window.addEventListener("unload",()=>observer.disconnect(),{once:true});
    }
    // Material 3 Expressive spatial tokens. Solve the unit-mass spring
    // analytically so its response is independent of the refresh rate.
    function spatialSpring(stiffness,damping){
      const omega=Math.sqrt(stiffness)/1000;
      const decay=damping*omega,frequency=omega*Math.sqrt(1-damping*damping);
      return {
        crossing:n=>(Math.acos(-damping)+n*Math.PI)/frequency,
        at:ms=>ms<=0?0:1-Math.exp(-decay*ms)*
          (Math.cos(frequency*ms)+decay/frequency*Math.sin(frequency*ms))
      };
    }
    // Reverse the close curve for the reveal. Its initial velocity is high,
    // so ramp the clock up from rest before letting the curve take over.
    const windowExit="cubic-bezier(.3,0,.8,.15)";
    const windowDuration=204;
    function revealProgress(ms){
      if(ms>=windowDuration)return 1;
      const ramp=44;
      const time=ms<ramp ? ms*ms/(2*ramp) : ms-ramp/2;
      const x=1-time/(windowDuration-ramp/2);
      // Sample windowExit backwards without asking Gecko for computed
      // timing after each seek. Invert x(t) with Newton's method.
      let t=x;
      for(let i=0;i<5;i++)
        t-=(t*(.9+t*(.6-.5*t))-x)/(.9+t*(1.2-1.5*t));
      return 1-t*t*(.45+.55*t);
    }
    function revealOpacity(ms,initial){
      const smooth=t=>t*t*(3-2*t);
      if(ms<14)return initial;
      if(ms<56)return initial*(1-smooth((ms-14)/42));
      if(ms<74)return 0;
      return smooth(Math.min(1,(ms-74)/(windowDuration-74)));
    }
    const chromeSpring=spatialSpring(800,.6);
    // The outer edge stops at the work area. Inset controls can travel
    // past their resting position once and settle as the frame arrives.
    const chromeDelay=14;
    const chromeRate=chromeSpring.crossing(1)/(windowDuration-chromeDelay);
    // Keep changing variables off the document root. Inheriting a new
    // value through all the tabs and menus every refresh is expensive.
    const rail=document.getElementById("sidebar-container");
    const deck=document.getElementById("tabbrowser-tabpanels");
    function pinPage(){
      if(!viewport || !deck)return;
      slots.get(deck)?.get("window-page")?.cancel();
      // Measure before insetting the chrome. Windows may still be about
      // to send WM_SIZE, so store the space occupied by the toolbars, not
      // the current pixel size of the document.
      const box=viewport.getBoundingClientRect();
      if(!box.width || !box.height)return;
      // Interpolate the two endpoints without measuring the moving
      // address slot or forcing Gecko to flush layout on every frame.
      if(address && normalToolbar){
        address.style.setProperty("--vela-url-full",addressInset(rail));
        address.style.setProperty("--vela-url-normal",normalToolbar.address);
      }
      deck.style.setProperty("--vela-page-width",(innerWidth-box.width)+"px");
      deck.style.setProperty("--vela-page-height",(innerHeight-box.height)+"px");
      deck.setAttribute("vela-fixed-page","");
    }
    function layoutProgress(t,shape){
      nav?.style.setProperty("--vela-normal",shape);
      viewport?.style.setProperty("--vela-normal",t);
      rail?.style.setProperty("--vela-bottom-gap",38*t+"px");
    }
    function screenKey(t){
      const {x=0,y=0,width=innerWidth,height=innerHeight}=normalPose ?? {};
      // Zero inset while the client is still small. Divide the new space
      // between the two sides according to the original screen position.
      const inset=(size,share)=>`max(0px, (100% - ${size}px) * ${share*t})`;
      return {left:inset(width,x),right:inset(width,1-x),
        top:inset(height,y),bottom:inset(height,1-y)};
    }
    function prepareLayout(t,shape,returning=false){
      const body=document.body;
      const width=normalPose?.width ?? innerWidth;
      body.style.setProperty("--vela-nav-delta",Math.min(46,Math.max(32,width*.038))-10+"px");
      layoutProgress(t,shape);
      body.style.setProperty("--vela-new-spring",returning?"16px":"0px");
      if(normalToolbar){
        body.style.setProperty("--vela-inner",normalToolbar.inner);
        body.style.setProperty("--vela-outer",normalToolbar.outer);
        for(const [node,width] of normalToolbar.springs)
          node.style.setProperty("--vela-spring",width+"px");
      }
      body.setAttribute("vela-window-sizing","");
    }
    function releaseLayout(){
      const body=document.body;
      if(address){
        const name=window.windowState===window.STATE_NORMAL?"--vela-url-normal":"--vela-url-full";
        const inset=address.style.getPropertyValue(name);
        if(inset)address.style.setProperty("--vela-url-start",inset);
        address.style.removeProperty("--vela-url-normal");
        address.style.removeProperty("--vela-url-full");
      }
      body.removeAttribute("vela-window-sizing");
      deck?.removeAttribute("vela-fixed-page");
      deck?.style.removeProperty("--vela-page-width");
      deck?.style.removeProperty("--vela-page-height");
      nav?.style.removeProperty("--vela-normal");
      viewport?.style.removeProperty("--vela-normal");
      rail?.style.removeProperty("--vela-bottom-gap");
      body.style.removeProperty("--vela-new-spring");
      body.style.removeProperty("--vela-nav-delta");
      body.style.removeProperty("--vela-inner");
      body.style.removeProperty("--vela-outer");
      for(const [node] of normalToolbar?.springs ?? [])node.style.removeProperty("--vela-spring");
    }
    const allowed=(preparing=false)=>ready(preparing) && !Services.startup.shuttingDown &&
      window.windowState!==window.STATE_MINIMIZED &&
      !document.documentElement.matches("[inDOMFullscreen],[inFullscreen],[window-modal-open]");
    function play(kind,complete,audio,visual=true){
      const fold=kind==="minimize" || kind==="restore";
      const expand=kind==="expand" || kind==="unmaximize";
      const screen=expand || kind==="fullscreen" || kind==="contract";
      const exit=kind==="close" || kind==="minimize" || kind==="unmaximize";
      const inset=expand ? 0 : screen ? -280 : fold?minimizeInset:windowInset;
      const from=current?.amount() ?? (exit?0:inset);
      const dim=expand ? 1 : screen ? .94 : .14;
      const fromOpacity=current?.opacity() ?? (exit?1:dim);
      const remaining=expand ? current?.remaining?.() ?? (exit?0:1) : 0;
      const oldShape=current?.shape?.() ?? remaining;
      current?.cancel(expand || (!screen && !current.screen));
      const duration=expand?windowDuration:screen?215:fold?(exit?165:260):(exit?180:300);
      const frame=visual ? initialFrame || frameBridge(false,expand) : null;
      initialFrame=null;
      const key=(value,opacity)=>({transform:"scale("+(1-2*value/10000)+")",opacity});
      const end=exit?inset:0, endOpacity=exit ? dim : 1;
      if(expand){
        if(!exit)normalPose=frame?.pose(prepared?.previous);
        prepared=null;
        resetViewport();
        pinPage();
        prepareLayout(remaining,oldShape,exit);
      }
      const screenFrames=()=>[screenKey(remaining),screenKey(exit?1:0)];
      const frames=expand?screenFrames():[key(from,fromOpacity),key(end,endOpacity)];
      const animation=document.body.animate(visual?frames:[],{
        duration,easing:expand?"linear":screen?standard:exit?windowExit:fold?decel:"cubic-bezier(.24,0,.2,1)",
        fill:"both",id:"vela-window-"+kind
      });
      active.add(animation);
      let raf,timeout,finished=false,lastTick,step,elapsed=0,position=0;
      const progress=()=>expand?position:animation.effect.getComputedTiming().progress??0;
      const amount=()=>from+(end-from)*progress();
      const fraction=()=>remaining+((exit?1:0)-remaining)*progress();
      const opacity=()=>expand && !exit?revealOpacity(elapsed,fromOpacity):fromOpacity+(endOpacity-fromOpacity)*progress();
      const fading=visual && expand && (!exit || fromOpacity<1);
      let fade;
      function applyOpacity(){
        if(!fading)return;
        const value=opacity();
        if(!fade || !fade(value))
          document.body.style.setProperty("--vela-reveal-opacity",value);
      }
      const shape=()=>oldShape+((exit?1:0)-oldShape)*
        chromeSpring.at((Math.min(duration,elapsed)-chromeDelay)*chromeRate);
      const signal=()=>{
        if(!expand)return Math.max(0,Math.round(amount()));
        const value=Math.round(10000*fraction());
        return value ? 1000+value : 0;
      };
      function sync(){
        if(expand){
          // On high-refresh displays Gecko may alternate between one and
          // two vblanks. Filter the actual interval rather than catching up
          // in one large step after a missed paint.
          const now=performance.now();
          if(lastTick!=null){
            const dt=Math.max(1,now-lastTick);
            // A cold first paint is a stall, not a slower refresh rate.
            if(step==null)step=Math.min(dt,8);
            else if(dt<48)step+=.2*(Math.min(dt,step*2,32)-step);
            elapsed+=step;
          }
          lastTick=now;
          position=revealProgress(elapsed);
          animation.currentTime=position*duration;
          layoutProgress(fraction(),shape());
          applyOpacity();
        }
        frame?.set(signal());
        if(expand && elapsed>=duration){finish();return;}
        // Use the Material exit curve in perceptual rather than linear gain.
        if(audio)audio((1-progress())**4);
        raf=requestAnimationFrame(sync);
      }
      function cancel(replaced=false){
        if(current?.cancel!==cancel)return;
        current=null;
        clearTimeout(timeout);
        cancelAnimationFrame(raf);
        if(!window.closed && !Services.startup.shuttingDown){
          if(!replaced)frame?.set(0);
          audio?.(null);
        }
        frame?.dispose();
        if(expand){
          document.body.style.removeProperty("--vela-reveal-opacity");
          releaseLayout();
        }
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
        if(kind==="unmaximize"){
          // Give the native clip its own frame before changing window
          // bounds. An in-flight region update can undo a synchronous restore.
          const restore=()=>{
            if(current?.cancel!==cancel)return;
            try{
              if(window.windowState===window.STATE_MAXIMIZED){
                changeBounds(()=>window.restore());
                // Continue from the opacity at the end of the clip while
                // the restored document presents its first narrow frame.
                motion(deck,"window-page",[{opacity:.82},{opacity:1}],90,decel);
              }
            }
            finally{cancel();}
          };
          raf=requestAnimationFrame(restore);
          timeout=setTimeout(restore,90);
          return;
        }
        frame?.set(inset);
        if(kind==="minimize"){
          // A minimized window stops painting. Release the animation and
          // mask immediately, without entering the shutdown or audio path.
          try{if(system)system.commit();else window.minimize();}finally{cancel();}
          return;
        }
        // A cancelled quit, unload prompt or policy must leave a usable window.
        timeout=setTimeout(()=>{if(!Services.startup.shuttingDown)cancel();},240);
        complete();
      }
      current={kind,screen,amount,opacity,cancel,remaining:expand?fraction:null,shape:expand?shape:null};
      if(expand){
        animation.pause();
        animation.currentTime=0;
        frame?.set(signal());
        // Occluded windows can stop receiving animation frames. Never
        // leave a hidden window waiting for another refresh to recover.
        timeout=setTimeout(finish,450);
        if(fading){
          fade=frame?.fade();
          applyOpacity();
        }
        raf=requestAnimationFrame(()=>{
          if(!exit){
            normalPose=frame?.pose(normalPose?.previous) ?? normalPose;
            prepareLayout(remaining,oldShape);
            animation.effect.setKeyframes(screenFrames());
          }
          sync();
        });
      }else if(exit){
        if(frame || audio)sync();
        timeout=setTimeout(finish,duration+120);
      }else{
        // A cold startup can occupy the main thread through the entire first
        // refresh. Hold the first pose until the window can present frames.
        animation.pause();
        animation.currentTime=0;
        frame?.set(signal());
        timeout=setTimeout(()=>cancel(),900);
        const start=()=>{
          frame?.set(signal(),true);
          frame?.release();
          animation.play();
          if(frame)sync();
        };
        raf=requestAnimationFrame(()=>{
          frame?.set(signal(),true);
          raf=requestAnimationFrame(start);
        });
      }
      animation.finished.then(finish,finish);
    }
    if(allowed())play("open");
    else {
      initialFrame?.dispose();
      initialFrame=null;
    }
    // Both Windows and Gecko announce a mode change. Handle each pair
    // once, including double-click, Win+Up and F11, without replaying on focus.
    function onWindowState(){
      const mode=window.windowState, previous=lastMode;
      if(mode===previous)return;
      lastMode=mode;
      if(mode===window.STATE_NORMAL){
        hasNormalBounds=true;
        // The last animated frame can already have the restored dimensions,
        // so ResizeObserver alone may never see the normal density again.
        requestAnimationFrame(measureToolbar);
      }
      if(mode===window.STATE_MINIMIZED){
        minimized=true;
        if(!closing)current?.cancel();
        return;
      }
      const restoring=minimized;
      minimized=false;
      if(closing || Services.startup.shuttingDown || !ready(true) ||
         document.documentElement.matches("[inDOMFullscreen],[window-modal-open]"))return;
      if(restoring){
        if(allowed(true))play("restore");
        return;
      }
      if(current?.kind==="unmaximize"){current.cancel();return;}
      if(previous===window.STATE_NORMAL)system?.afterPaint();
      if(mode===window.STATE_NORMAL)play("contract");
      else if(mode===window.STATE_MAXIMIZED || mode===window.STATE_FULLSCREEN)
        play(previous===window.STATE_NORMAL?"expand":"fullscreen");
    }
    window.addEventListener("sizemodechange",onWindowState);
    document.addEventListener("visibilitychange",onWindowState);
    // Do not call into JS from a Win32 callback. Consume pending requests
    // on the regular chrome event loop, including requests from the taskbar.
    const poll=system && setInterval(()=>{
      if(minimized || closing || current?.kind==="minimize")return;
      if(system.takeRestore() && window.windowState===window.STATE_MAXIMIZED){
        if(current?.kind==="unmaximize")return;
        if(!normalPose || !allowed()){window.restore();return;}
        try{play("unmaximize");}
        catch(error){current?.cancel();window.restore();}
        return;
      }
      if(!system.requested())return;
      if(!allowed()){system.commit();return;}
      try{play("minimize");}
      catch(error){current?.cancel();system.commit();}
    },32);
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
      try {play("close",commit,audio,visual);}
      catch(error){current?.cancel();closing=false;return false;}
      return true;
    }
    window.addEventListener("command",event=>{
      if(!event.isTrusted || event.defaultPrevented)return;
      const id=event.target.id;
      if(id==="cmd_maximizeWindow" && window.windowState===window.STATE_NORMAL && allowed()){
        // Move the HWND at the start of a paint cycle. A busy command
        // handler must not leave the old surface at the new origin.
        event.preventDefault();
        event.stopImmediatePropagation();
        if(!maximizeFrame)maximizeFrame=requestAnimationFrame(()=>{
          maximizeFrame=0;
          if(closing || window.windowState!==window.STATE_NORMAL)return;
          measureToolbar();
          const bridge=frameBridge();
          try{
            prepared=bridge?.pose();
            changeBounds(()=>window.maximize());
          }finally{
            prepared=null;
            bridge?.dispose();
          }
        });
        return;
      }
      if(id==="cmd_restoreWindow" && hasNormalBounds && window.windowState===window.STATE_MAXIMIZED && !closing && allowed()){
        if(current?.kind!=="unmaximize"){
          try{play("unmaximize");}
          catch(error){current?.cancel();return;}
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if(id==="cmd_minimizeWindow" && !closing && allowed()){
        if(current?.kind!=="minimize"){
          try{play("minimize");}
          catch(error){current?.cancel();return;}
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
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
      clearInterval(poll);
      system?.dispose();
      const frame=frameBridge();
      frame?.set(frameClosing);
      frame?.dispose();
      current?.cancel();
    },{once:true});
  },{once:true});
})();
