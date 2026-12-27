const sheet = "resource:///chrome/browser/content/browser/vela/scroll.css";

// Only report normalized scroll geometry. Figma's dashboard scrolls a pane
// inside a fixed shell, so window.scrollMaxY stays zero even for long lists.
export class VelaScrollChild extends JSWindowActorChild {
  isFiles() {
    const loc = this.document.location;
    return /^(www\.)?figma\.com$/.test(loc.hostname) && /^\/files(?:\/|$)/.test(loc.pathname);
  }
  findPane(w) {
    // Sample the right edge, avoiding the native scrollbar and the corner.
    // Walk only the hit-tested stack, never the entire file grid.
    const width = w.innerWidth, height = w.innerHeight;
    const stack = new Set();
    for (let el of this.document.elementsFromPoint(width - 24, height * .58)) {
      for (; el && !stack.has(el); el = el.parentElement) stack.add(el);
    }
    for (const el of stack) {
      if (el === this.document.scrollingElement || el.scrollHeight <= el.clientHeight ||
          el.clientHeight < height * .55 || el.clientWidth < width * .4) continue;
      const rect = el.getBoundingClientRect();
      if (Math.abs(rect.right - width) > 8 || Math.abs(rect.bottom - height) > 12) continue;
      const style = w.getComputedStyle(el);
      if (["auto","scroll"].includes(style.overflowY) && style.direction !== "rtl" &&
          style.scrollbarWidth !== "none" && el.scrollWidth <= el.clientWidth + 1) return el;
    }
    return null;
  }
  watchFiles(w, enabled) {
    if (enabled === !!this.observer) return;
    if (!enabled) {
      this.observer.disconnect();
      this.observer = null;
      w.clearTimeout(this.timer);
      this.timer = 0;
      return;
    }
    // React can mount or replace the list long after pageshow.
    this.observer = new w.MutationObserver(() => {
      if (this.timer || this.document.hidden) return;
      this.timer = w.setTimeout(() => {
        this.timer = 0;
        this.handleEvent({type:"resize"});
      }, 120);
    });
    this.observer.observe(this.document.documentElement, {subtree:true, childList:true});
  }
  handleEvent(e) {
    const w = this.contentWindow;
    if (!w || (e.type == "scroll" && e.target !== this.document && e.target !== this.pane &&
        (this.pane || !this.observer))) return;
    if (e.type == "pagehide") {
      if (this.frame) w.cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.watchFiles(w, false);
      this.setOverlay(false);
      this.pane = null;
      return;
    }
    if (this.frame || this.document.hidden) return;
    this.frame = w.requestAnimationFrame(() => {
      this.frame = 0;
      const root = this.document.documentElement;
      if (!root || !w.innerHeight) return;
      const style = w.getComputedStyle(root);
      const viewport = w.scrollMaxY > 0 && w.scrollMaxX == w.scrollMinX && style.scrollbarWidth != "none" &&
        !["hidden","clip"].includes(style.overflowY) && style.direction != "rtl";
      const files = this.isFiles();
      this.watchFiles(w, files);
      const pane = !viewport && files ?
        (e.type === "scroll" && this.pane?.isConnected && this.pane.scrollHeight > this.pane.clientHeight
          ? this.pane : this.findPane(w)) : null;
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
    const utils = this.contentWindow.windowUtils;
    const method = enable ? "loadSheetUsingURIString" : "removeSheetUsingURIString";
    utils[method](sheet, Ci.nsIDOMWindowUtils.AGENT_SHEET);
    this.pane?.toggleAttribute("data-vela-scrollpane", enable);
    this.applied = enable;
  }
  receiveMessage({ name, data }) {
    const w = this.contentWindow;
    if (!w) return;
    if (name == "Overlay") this.setOverlay(data === true);
    if (name == "Measure") this.handleEvent({type:"resize"});
    const target = this.pane || w;
    if (name == "Move" && this.applied && Number.isFinite(data)) {
      const max = this.pane ? target.scrollHeight - target.clientHeight : w.scrollMaxY;
      target.scrollTo({top:max * Math.min(1, Math.max(0,data)), behavior:"instant"});
    }
    if (name == "Wheel" && this.applied && Number.isFinite(data)) {
      const reduce = w.matchMedia("(prefers-reduced-motion:reduce)").matches;
      target.scrollBy({top:data, behavior:reduce?"instant":"smooth"});
    }
  }
}
