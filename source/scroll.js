// One chrome overlay for the selected tab. No elements are added to pages.
(() => {
  const dialog = document.documentURI == "chrome://browser/content/spotlight.html";
  if (!dialog) ChromeUtils.importESModule("resource:///actors/VelaScrollParent.sys.mjs").register();
  const box = dialog ? document.documentElement : document.getElementById("tabbrowser-tabbox");
  const root = dialog ? window.docShell.chromeEventHandler.documentGlobal.document.documentElement : document.documentElement;
  const contrast = matchMedia("(forced-colors:active)");
  const reduced = matchMedia("(prefers-reduced-motion:reduce)");
  // Follow the same radius as the page, stopping before each horizontal edge.
  const sweep = Math.PI/3;
  const svg = tag => document.createElementNS("http://www.w3.org/2000/svg",tag);
  const rail = svg("svg"), thumb = svg("path");
  rail.id = "vela-scroll";
  rail.setAttribute("aria-hidden","true");
  rail.append(thumb);
  // Spotlight's React renderer owns the entire body. Keep its overlay as a sibling.
  if (dialog) rail.style.position="fixed";
  box.append(rail);
  let actor, last, geometry, drag;
  let settleTimer;
  function settle() {
    clearTimeout(settleTimer);
    rail.removeAttribute("moving");
  }
  function showMotion() {
    if (reduced.matches || drag) return;
    if (!rail.hasAttribute("moving")) rail.setAttribute("moving","");
    clearTimeout(settleTimer);
    settleTimer=setTimeout(settle,100);
  }
  reduced.addEventListener("change",settle);
  function send(name,value) {
    try {actor?.sendAsyncMessage(name,value)} catch {} // document was discarded
  }
  function reset() {
    settle();
    rail.removeAttribute("dragging");
    if (actor) send("Overlay",false);
    actor = last = geometry = drag = null;
    rail.style.display = "none";
  }
  reset();
  function layout() {
    const height = box.clientHeight;
    const style = getComputedStyle(box);
    const inset = 4;
    // A window-wide Spotlight surface touches the native region in Vela.cs.
    const outer= Math.min(68,(innerWidth+16)/9,(height+8)/6);
    if (dialog && root.getAttribute("sizemode")!="normal") return null;
    const top = dialog ? outer : parseFloat(style.borderTopRightRadius) || 0;
    const bottom = dialog ? outer : parseFloat(style.borderBottomRightRadius) || 0;
    if (contrast.matches || root.matches("[inFullscreen],[inDOMFullscreen],[customizing]") ||
        height < top+bottom+20 || Math.min(top,bottom) <= inset) return null;
    const width = Math.ceil(Math.max(top,bottom));
    const a=top-inset, b=bottom-inset;
    const straight=height-top-bottom;
    const length=(a+b)*sweep + straight;
    const startX=width-top+a*Math.cos(sweep), startY=top-a*Math.sin(sweep);
    const endX=width-bottom+b*Math.cos(sweep), endY=height-bottom+b*Math.sin(sweep);
    rail.style.width=width+"px";
    thumb.setAttribute("d",`M ${startX} ${startY} A ${a} ${a} 0 0 1 ${width-inset} ${top} V ${height-bottom} A ${b} ${b} 0 0 1 ${endX} ${endY}`);
    return {length,top,bottom,height,a,b,straight};
  }
  // Project distance along the curve into the vertical SVG mask. The fades
  // stay the same length along the stroke, even when a tip enters a bend.
  function yAt(distance) {
    const {a,b,top,bottom,height,length}=geometry;
    if (distance < a*sweep) return top-a*Math.sin(sweep-distance/a);
    if (length-distance < b*sweep) return height-bottom+b*Math.sin(sweep-(length-distance)/b);
    return top+distance-a*sweep;
  }
  function paint() {
    if (!last || !geometry) return;
    const {length}=geometry;
    const size = Math.min(length,Math.max(32,length*last.fraction));
    geometry.travel=length-size;
    const start=last.position*geometry.travel, end=start+size;
    const fade=Math.min(18,size*.34);
    thumb.setAttribute("stroke-dasharray",size+" "+(length+1));
    thumb.setAttribute("stroke-dashoffset",-start);
    rail.style.maskImage=`linear-gradient(to bottom, transparent ${yAt(start)}px, black ${yAt(start+fade)}px, black ${yAt(end-fade)}px, transparent ${yAt(end)}px)`;
  }
  window.VelaScroll = {
    update(source,fraction,position) {
      if (source !== actor && actor) reset();
      if (fraction >= 1) {reset();return}
      if (!geometry) geometry=layout();
      if (!geometry) return;
      if (!actor) {
        actor=source;
        rail.style.display="block";
        send("Overlay",true);
      }
      // The offset is always tied to the page. Only the thumb's appearance
      // gets its own timing, so there is no second glide after scrolling.
      if (last && position!==last.position) showMotion();
      last={fraction,position};
      paint();
    }
  };
  function measure() {
    if (dialog) {syncDialog();return}
    const browser=window.gBrowser?.selectedBrowser;
    if (!browser?.currentURI?.schemeIs("https") && !browser?.currentURI?.schemeIs("http")) return;
    try {browser.browsingContext.currentWindowGlobal.getActor("VelaScroll").sendAsyncMessage("Measure")} catch {}
  }
  function resize() {
    geometry=null;
    if (last) {
      geometry=layout();
      if (!geometry) reset();
      else paint();
    } else measure();
  }
  const rootObserver=new MutationObserver(resize);
  rootObserver.observe(root,{attributes:true,attributeFilter:["sizemode","inFullscreen","inDOMFullscreen","customizing"]});
  contrast.addEventListener("change",resize);
  let pane;
  const local={
    sendAsyncMessage(name,value) {
      if (!pane) return;
      if (name=="Overlay") pane.toggleAttribute("vela-scrollable",value);
      if (name=="Move") pane.scrollTo({top:value*(pane.scrollHeight-pane.clientHeight),behavior:"instant"});
      if (name=="Wheel") pane.scrollBy({top:value,behavior:reduced.matches?"instant":"smooth"});
    }
  };
  function syncDialog() {
    const next=Array.from(document.querySelectorAll(".main-content")).find(el=>{
      if (el.scrollHeight<=el.clientHeight || el.clientHeight<innerHeight-2) return false;
      return Math.abs(el.getBoundingClientRect().right-innerWidth)<2;
    });
    if (next!==pane) {reset();pane=next}
    if (pane) window.VelaScroll.update(local,pane.clientHeight/pane.scrollHeight,
      pane.scrollTop/(pane.scrollHeight-pane.clientHeight));
  }
  if (dialog) {
    let frame;
    const schedule=()=>{
      if (!frame) frame=requestAnimationFrame(()=>{frame=0;syncDialog()});
    };
    const contentSize=new ResizeObserver(schedule);
    const observer=new MutationObserver(()=>{
      contentSize.disconnect();
      for (const el of document.querySelectorAll(".main-content,.main-content > *")) contentSize.observe(el);
      schedule();
    });
    observer.observe(document.body,{subtree:true,childList:true});
    document.addEventListener("scroll",syncDialog,true);
    window.addEventListener("MozScrolledAreaChanged",schedule,true);
    window.addEventListener("load",schedule,true);
    document.fonts.ready.then(schedule);
    window.addEventListener("resize",()=>{geometry=null;syncDialog()});
    window.addEventListener("unload",()=>rootObserver.disconnect(),{once:true});
    syncDialog();
  } else {
    // The arc depends on height and corner radii. The content actor already
    // reports changes to scroll range as the tab rail changes page width.
    let lastHeight;
    new ResizeObserver(([entry]) => {
      const height = entry.contentRect.height;
      if (height === lastHeight) return;
      lastHeight = height;
      resize();
    }).observe(box);
    window.addEventListener("load",()=>{
      gBrowser.tabContainer.addEventListener("TabSelect",()=>{reset();measure()});
      gBrowser.addProgressListener({
        onLocationChange(webProgress,request,uri,flags) {
          if (!webProgress?.isTopLevel) return;
          if (!(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT)) reset();
          measure();
        }
      });
      measure();
    },{once:true});
  }
  // Map pointer movement around each bend to distance along the shorter arc.
  function distance(e) {
    const r=rail.getBoundingClientRect();
    const x=r.right-e.clientX, y=e.clientY-r.top;
    const {a,b,top,bottom,height,straight,length}=geometry;
    if (y<top) return a*Math.max(0,sweep-Math.atan2(top-y,Math.max(0,top-x)));
    if (y>height-bottom) return length-b*Math.max(0,sweep-Math.atan2(y-height+bottom,Math.max(0,bottom-x)));
    return a*sweep + Math.min(straight,y-top);
  }
  thumb.addEventListener("pointerdown",e=>{
    if (e.button || !geometry?.travel) return;
    e.preventDefault();
    drag={id:e.pointerId,offset:distance(e)-last.position*geometry.travel};
    settle();
    rail.setAttribute("dragging","");
    thumb.setPointerCapture(e.pointerId);
  });
  thumb.addEventListener("pointermove",e=>{
    if (drag?.id===e.pointerId && geometry?.travel) send("Move",(distance(e)-drag.offset)/geometry.travel);
  });
  thumb.addEventListener("lostpointercapture",()=>{
    drag=null;
    rail.removeAttribute("dragging");
  });
  thumb.addEventListener("wheel",e=>{
    if (!actor || e.ctrlKey || !e.deltaY) return;
    e.preventDefault();
    send("Wheel",e.deltaY*(e.deltaMode===1 ? 36 : e.deltaMode===2 ? box.clientHeight : 1));
  },{passive:false});
})();
