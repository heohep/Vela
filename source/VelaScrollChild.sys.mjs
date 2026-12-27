const sheet = "resource:///chrome/browser/content/browser/vela/scroll.css";

// Only report normalized scroll geometry. The scroll owner can be a list
// inside a fixed shell or SoundCloud's same-origin track document.
export class VelaScrollChild extends JSWindowActorChild {
  isFiles() {
    const loc = this.document.location;
    return /^(www\.)?figma\.com$/.test(loc.hostname) && /^\/files(?:\/|$)/.test(loc.pathname);
  }
  trackDocument(w) {
    for (const el of this.document.querySelectorAll("iframe.webiIframe,iframe.webiIframeV2Layout")) {
      if (el.classList.contains("sc-hidden")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height < w.innerHeight*.55 || rect.width < w.innerWidth*.75 ||
          Math.abs(rect.right-w.innerWidth)>12 || rect.top < -1 ||
          rect.bottom < w.innerHeight-110 || !el.checkVisibility()) continue;
      const doc = el.contentDocument;
      if (doc?.documentElement && this.document.nodePrincipal.equals(doc.nodePrincipal)) return doc;
    }
    return null;
  }
  useTrackDocument(doc) {
    if (doc === this.track) return;
    const enabled = !!this.applied;
    this.setOverlay(false);
    this.trackEvents?.abort();
    this.pane?.removeAttribute("data-vela-scrollpane");
    this.pane = null;
    this.track = doc;
    if (doc) {
      this.trackEvents = new AbortController();
      for (const type of ["scroll","resize","MozScrolledAreaChanged"]) {
        doc.defaultView.addEventListener(type,this,{capture:true,signal:this.trackEvents.signal});
      }
    }
    if (enabled) this.setOverlay(true);
  }
  findPane(w, soundCloud) {
    // Sample the right edge, avoiding the native scrollbar and the corner.
    // Walk only the hit-tested stack, never the entire file grid.
    const width = w.innerWidth, height = w.innerHeight;
    const stack = new Set();
    for (let el of w.document.elementsFromPoint(width - 24, height * .58)) {
      for (; el && !stack.has(el); el = el.parentElement) stack.add(el);
    }
    for (const el of stack) {
      if (el === w.document.scrollingElement || el.scrollHeight <= el.clientHeight ||
          el.clientHeight < height * .55 || el.clientWidth < width * .4) continue;
      const rect = el.getBoundingClientRect();
      if (Math.abs(rect.right - width) > 8 || Math.abs(rect.bottom - height) > (soundCloud ? 100 : 12)) continue;
      const style = w.getComputedStyle(el);
      if (["auto","scroll"].includes(style.overflowY) && style.direction !== "rtl" &&
          style.scrollbarWidth !== "none" && el.scrollWidth <= el.clientWidth + 1) return el;
    }
    return null;
  }
  watchLayout(w, enabled, soundCloud=false) {
    if (enabled === !!this.observer) return;
    if (!enabled) {
      this.observer.disconnect();
      this.observer = null;
      this.document.removeEventListener("load",this,true);
      w.clearTimeout(this.timer);
      this.timer = 0;
      return;
    }
    // React can mount or replace the list long after pageshow.
    this.observer = new w.MutationObserver(records => {
      if (soundCloud && !records.some(r => r.target.localName === "iframe" ||
          r.target === this.document.body || r.target === this.document.documentElement ||
          (!this.track && (r.addedNodes.length || r.removedNodes.length)))) return;
      if (this.timer || this.document.hidden) return;
      this.timer = w.setTimeout(() => {
        this.timer = 0;
        this.handleEvent({type:"resize"});
      }, 120);
    });
    const opts = {subtree:true, childList:true};
    if (soundCloud) {
      this.document.addEventListener("load",this,true);
      opts.attributeFilter=["class","hidden","style"];
    }
    this.observer.observe(this.document.documentElement, opts);
  }
  handleEvent(e) {
    const top = this.contentWindow;
    if (!top || (e.type === "load" && e.target?.localName !== "iframe")) return;
    if (e.type == "scroll" && e.target !== this.document && e.target !== this.track && e.target !== this.pane &&
        (this.pane || !this.observer)) return;
    if (e.type == "pagehide") {
      if (this.frame) top.cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.watchLayout(top, false);
      this.setOverlay(false);
      this.useTrackDocument(null);
      this.pane = null;
      return;
    }
    if (this.frame || this.document.hidden) return;
    this.frame = top.requestAnimationFrame(() => {
      this.frame = 0;
      const soundCloud = /^(www\.)?soundcloud\.com$/.test(this.document.location.hostname);
      const nested = soundCloud || this.isFiles();
      this.watchLayout(top,nested,soundCloud);
      if (e.type !== "scroll" || !this.track?.defaultView) {
        this.useTrackDocument(soundCloud ? this.trackDocument(top) : null);
      }
      const w = this.track?.defaultView || top;
      const root = w.document.documentElement;
      if (!root || !w.innerHeight) return;
      const style = w.getComputedStyle(root);
      const viewport = w.scrollMaxY > 0 && w.scrollMaxX - w.scrollMinX <= 1 && style.scrollbarWidth != "none" &&
        !["hidden","clip"].includes(style.overflowY) && style.direction != "rtl";
      const pane = !viewport && nested ?
        (e.type === "scroll" && this.pane?.isConnected && this.pane.scrollHeight > this.pane.clientHeight
          ? this.pane : this.findPane(w,soundCloud)) : null;
      if (pane !== this.pane) {
        this.pane?.removeAttribute("data-vela-scrollpane");
        this.pane = pane;
        if (this.applied) pane?.setAttribute("data-vela-scrollpane", "");
      }
      const max = pane ? pane.scrollHeight - pane.clientHeight : w.scrollMaxY;
      const height = pane ? pane.clientHeight : w.innerHeight;
      const offset = pane ? pane.scrollTop : w.scrollY;
      const show = viewport || !!pane;
      this.sendAsyncMessage("Geometry", {
        fraction:show ? height / (height + max) : 1,
        position:show ? Math.max(0, Math.min(1, offset / max)) : 0
      });
    });
  }
  setOverlay(enable) {
    if (!!this.applied == enable) return;
    const owner = this.track ? this.track.defaultView : this.contentWindow;
    // A reused iframe may already point at the next document by pagehide.
    const utils = owner && (!this.track || owner.document === this.track) ? owner.windowUtils : null;
    const method = enable ? "loadSheetUsingURIString" : "removeSheetUsingURIString";
    if (utils) utils[method](sheet, Ci.nsIDOMWindowUtils.AGENT_SHEET);
    this.pane?.toggleAttribute("data-vela-scrollpane", enable);
    this.applied = enable;
  }
  receiveMessage({ name, data }) {
    const w = this.contentWindow;
    if (!w) return;
    if (name == "Overlay") this.setOverlay(data === true);
    if (name == "Measure") this.handleEvent({type:"resize"});
    const target = this.pane || this.track?.defaultView || w;
    if (name == "Move" && this.applied && Number.isFinite(data)) {
      const max = this.pane ? target.scrollHeight - target.clientHeight : target.scrollMaxY;
      target.scrollTo({top:max * Math.min(1, Math.max(0,data)), behavior:"instant"});
    }
    if (name == "Wheel" && this.applied && Number.isFinite(data)) {
      const reduce = w.matchMedia("(prefers-reduced-motion:reduce)").matches;
      target.scrollBy({top:data, behavior:reduce?"instant":"smooth"});
    }
  }
}
