// One compact player per window. Gecko owns playback and media controls.
window.addEventListener("load", () => {
  const menu = document.getElementById("PanelUI-button");
  if (!menu || !window.gBrowser || document.documentElement.hasAttribute("popup-window")) return;
  const {register,Spectrum} = ChromeUtils.importESModule("resource:///actors/VelaSpectrumParent.sys.mjs");
  register();
  const element = (parent, tag, name) => {
    const node = document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    node.className = name;
    parent?.append(node);
    return node;
  };
  const player = element(null,"div","vela-player");
  player.id = "vela-player";
  player.hidden = true;
  player.setAttribute("role","group");
  player.setAttribute("aria-label","Медиаплеер");
  menu.before(player);
  const button = (parent, name, label, action) => {
    const node = element(parent,"button",name);
    node.type = "button";
    node.setAttribute("aria-label",label);
    node.title = label;
    node.addEventListener("click", () => {
      if (!current || current.tab.closing) return;
      try { action(current); } catch { schedule(); }
    });
    return node;
  };
  const glyph = (parent,d) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("aria-hidden","true");
    const path = document.createElementNS(svg.namespaceURI,"path");
    path.setAttribute("d",d);
    svg.append(path);
    parent.append(svg);
  };
  const source = button(player,"source","Открыть вкладку", item => {
    gBrowser.selectedTab = item.tab;
    item.tab.linkedBrowser.focus();
  });
  const cover = element(source,"span","cover");
  cover.setAttribute("aria-hidden","true");
  let art;
  const info = element(source,"span","info");
  const title = element(info,"span","track");
  const artist = element(info,"span","artist");
  title.dir = artist.dir = "auto";
  const prev = button(element(player,"div","skip"),"prev","Предыдущий трек", item => item.controller.prevTrack());
  glyph(prev,"M5 5h2.5v14H5zM19 5v14L8 12z");
  const toggle = button(player,"toggle","Пауза", ({controller}) => {
    if (controller.isPlaying) controller.pause("user");
    else controller.play();
  });
  const next = button(element(player,"div","skip"),"next","Следующий трек", item => item.controller.nextTrack());
  glyph(next,"M16.5 5H19v14h-2.5zM5 5l11 7-11 7z");
  const bars = element(toggle,"span","bars");
  bars.setAttribute("aria-hidden","true");
  const bands = Array.from({length:5}, () => element(bars,"i","bar"));
  glyph(toggle,"M7 4.8v14.4c0 .8.8 1.2 1.5.8l11-7.2a1 1 0 0 0 0-1.6L8.5 4c-.7-.4-1.5 0-1.5.8Z");
  glyph(toggle,"M6 5h4.5v14H6zm7.5 0H18v14h-4.5z");

  const {E10SUtils} = ChromeUtils.importESModule("resource://gre/modules/E10SUtils.sys.mjs");
  const items = new Map();
  let current, frame, lastCover, serial = 0;
  const motion = matchMedia("(prefers-reduced-motion:no-preference)");
  // The analyser runs at ~30 Hz. Interpolate at display refresh, using time
  // constants in milliseconds so fast attacks and slower releases feel the
  // same on 60 and 144 Hz screens. Stop drawing when all bands settle.
  const shown = bands.map(() => 0);
  let target, meterFrame, lastTick;
  function drawMeter(now) {
    const dt = Math.max(0, Math.min(64, now - lastTick));
    lastTick = now;
    let moving = false;
    for (let i=0;i<bands.length;i++) {
      const gap = target[i] - shown[i];
      if (Math.abs(gap) < .002) {
        shown[i] = target[i];
      } else {
        shown[i] += gap * (1 - Math.exp(-dt / (gap > 0 ? 44 : 120)));
        moving = true;
      }
      bands[i].style.transform = "scaleY("+((2 + 15*shown[i])/17).toFixed(4)+")";
    }
    meterFrame = moving ? requestAnimationFrame(drawMeter) : 0;
  }
  const spectrum = new Spectrum(window, levels => {
    if (!levels) {
      cancelAnimationFrame(meterFrame);
      meterFrame = 0;
      shown.fill(0);
      if (player.inert) return; // Freeze the last bars during the exit.
      for (const band of bands) band.style.removeProperty("transform");
      player.removeAttribute("spectrum");
      return;
    }
    if (!player.hasAttribute("spectrum") && levels.some(v => v > 0)) player.setAttribute("spectrum","");
    target = levels;
    if (!meterFrame && target.some((v,i) => v !== shown[i])) {
      lastTick = performance.now();
      meterFrame = requestAnimationFrame(drawMeter);
    }
  });
  function syncSpectrum() {
    spectrum.follow(current?.controller.isPlaying && motion.matches && !document.hidden &&
      player.getClientRects().length ? current.tab.linkedBrowser : null);
  }
  motion.addEventListener("change",syncSpectrum);
  document.addEventListener("visibilitychange",syncSpectrum);
  matchMedia("(max-width:600px)").addEventListener("change",syncSpectrum);
  window.addEventListener("fullscreen",syncSpectrum);
  const ruler = element(null,"canvas","").getContext("2d");
  function sizeLabel() {
    const measure = el => {
      const css = getComputedStyle(el);
      ruler.font = css.fontWeight+" "+css.fontSize+" "+css.fontFamily;
      return ruler.measureText(el.textContent).width;
    };
    const width = Math.max(measure(title), Math.min(86,measure(artist)));
    player.style.setProperty("--label-width",Math.ceil(width+2)+"px");
  }
  function artwork(tab, images) {
    const browser = tab?.linkedBrowser;
    const principal = browser?.contentPrincipal;
    let url = "";
    if (principal?.isContentPrincipal) {
      for (const image of images || []) {
        try {
          const uri = Services.io.newURI(image.src);
          if (uri.schemeIs("https") || (uri.schemeIs("http") && principal.isSameOrigin(uri))) {
            url = uri.spec;
            break;
          }
        } catch {}
      }
    }
    if (url === lastCover && (tab || null) === (current?.tab || null)) return;
    lastCover = url;
    // Each request owns its image. A late decode cannot replace a newer track.
    art?.removeAttribute("src");
    art = null;
    cover.replaceChildren();
    if (!url) return;
    const image = art = element(null,"img","art");
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.draggable = false;
    image.setAttribute("triggeringprincipal", E10SUtils.serializePrincipal(principal));
    image.src = url;
    image.decode().then(() => {
      if (art === image && !window.closed) cover.append(image);
    }, () => {
      if (art === image) art = null;
    });
  }
  let exit;
  function dismiss() {
    if (!current) return;
    current = null;
    player.inert = true;
    syncSpectrum();
    const finish = () => {
      if (exit !== finish) return;
      exit = null;
      player.hidden = true;
      player.inert = false;
      player.removeAttribute("spectrum");
      artwork(null);
      title.textContent = artist.textContent = "";
    };
    exit = finish;
    // Keep the content until the capsule has folded away. A new session
    // can reverse the CSS transitions from their current positions.
    const closing = player.getAnimations().filter(a =>
      a.transitionProperty === "width" || a.transitionProperty === "opacity");
    if (!closing.length) finish();
    else Promise.allSettled(closing.map(a => a.finished)).then(finish);
  }
  function update() {
    frame = 0;
    let candidate = null;
    for (const item of items.values()) {
      const {tab,controller:c} = item;
      if (tab.closing || !c.isActive || tab.muted || c.isMuted || !item.order) continue;
      if (!candidate || (c.isPlaying !== candidate.controller.isPlaying
          ? c.isPlaying : item.order > candidate.order)) candidate = item;
    }
    if (!candidate) return dismiss();
    if (exit) {
      exit = null;
      player.inert = false;
      player.removeAttribute("spectrum");
    }
    const {tab,controller:c} = candidate;
    let meta;
    try { meta = c.getMetadata(); } catch {}
    const text = (meta?.title || tab.label || "Воспроизведение").slice(0,300);
    const uri = tab.linkedBrowser.currentURI;
    const by = (meta?.artist || (uri?.schemeIs("https") || uri?.schemeIs("http") ? uri.displayHost : "")).slice(0,160);
    const changed = title.textContent !== text || artist.textContent !== by;
    if (changed) {
      title.textContent = text;
      artist.textContent = by;
      source.title = [text,by].filter(Boolean).join(" — ");
      source.setAttribute("aria-label","Открыть вкладку · "+source.title);
    }
    prev.hidden = !c.supportedKeys.includes("previoustrack");
    next.hidden = !c.supportedKeys.includes("nexttrack");
    const skipCount = Number(!prev.hidden) + Number(!next.hidden);
    player.style.setProperty("--skip-width",25*skipCount+"px");
    const label = c.isPlaying ? "Пауза" : "Продолжить";
    toggle.title = label;
    toggle.setAttribute("aria-label",label);
    player.toggleAttribute("playing",c.isPlaying);
    artwork(tab,meta?.artwork);
    current = candidate;
    player.hidden = false;
    if (changed) {
      sizeLabel();
      if (motion.matches && player.matches(":hover,:has(:focus-visible)")) {
        info.animate([{opacity:0,translate:"0 4px"},{opacity:1,translate:"0 0"}],
          {duration:280,easing:"cubic-bezier(.05,.7,.1,1)"});
      }
    }
    syncSpectrum();
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  function remove(tab) {
    const item = items.get(tab);
    if (!item) return;
    item.abort.abort();
    items.delete(tab);
    schedule();
  }
  function attach(tab) {
    if (tab.closing || !tab.linkedPanel) return;
    const c = tab.linkedBrowser?.browsingContext?.mediaController;
    if (items.get(tab)?.controller === c) return;
    remove(tab);
    if (!c) return;
    const item = {tab,controller:c,order:0,abort:new AbortController()};
    items.set(tab,item);
    const changed = e => {
      if (!c.isActive) item.order = 0;
      else if (c.isPlaying && (c.isAudible || item.order) &&
          (!item.order || e?.type === "playbackstatechange")) item.order = ++serial;
      if (item.order || current === item) schedule();
    };
    for (const type of ["activated","deactivated","audiblechange","playbackstatechange",
                         "metadatachange","supportedkeyschange"]) {
      c.addEventListener(type,changed,{signal:item.abort.signal});
    }
    changed();
  }
  for (const tab of gBrowser.tabs) attach(tab);
  for (const type of ["TabBrowserInserted","TabRemotenessChange","TabSelect"]) {
    gBrowser.tabContainer.addEventListener(type,e => attach(e.target));
  }
  for (const type of ["TabClose","TabBrowserDiscarded"]) {
    gBrowser.tabContainer.addEventListener(type,e => remove(e.target));
  }
  gBrowser.tabContainer.addEventListener("TabAttrModified", e => {
    if (e.detail.changed.some(k => k === "soundplaying" || k === "muted" || k === "label")) {
      attach(e.target);
      if (items.get(e.target)?.order || current?.tab === e.target) schedule();
    }
  });
  window.addEventListener("unload", () => {
    spectrum.follow(null);
    for (const item of items.values()) item.abort.abort();
    if (frame) cancelAnimationFrame(frame);
  },{once:true});
},{once:true});
