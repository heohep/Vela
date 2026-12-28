// One isolated content frame per guest. Keep the widget and its third-party
// script in an ordinary web process with an opaque origin, outside chrome.
let registered = false;
export class VelaRoomAudioParent extends JSWindowActorParent {}

export function createRoomAudio(win) {
  if (!registered) {
    ChromeUtils.registerWindowActor("VelaRoomAudio", {
      parent:{esModuleURI:"resource:///actors/RoomAudio.sys.mjs"},
      child:{esModuleURI:"resource:///actors/RoomAudioChild.sys.mjs"},
      messageManagerGroups:["vela-room-audio"],
      safeForUntrustedWebProcess:true
    });
    registered = true;
  }
  const browser = win.document.createXULElement("browser");
  browser.setAttribute("type","content");
  browser.setAttribute("remote","true");
  browser.setAttribute("maychangeremoteness","true");
  browser.setAttribute("messagemanagergroup","vela-room-audio");
  browser.setAttribute("disablehistory","true");
  browser.setAttribute("disableglobalhistory","true");
  browser.setAttribute("tabindex","-1");
  browser.setAttribute("disablefullscreen","true");
  browser.setAttribute("aria-hidden","true");
  browser.style.cssText = "position:fixed;inset:0 auto auto 0;width:320px;height:166px;opacity:0;pointer-events:none";
  win.document.body.append(browser);
  try {
    // Neither track names nor any network-supplied values enter this document.
    const uri = Services.io.newURI("data:text/html;charset=utf-8,"+encodeURIComponent(shell));
    browser.loadURI(uri,{
      triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({}),
      loadFlags:Ci.nsIWebNavigation.LOAD_FLAGS_FORCE_ALLOW_DATA_URI
    });
  } catch (e) {
    browser.remove();
    throw e;
  }
  return {
    async sync(state) {
      const global = browser.browsingContext?.currentWindowGlobal;
      if (!global?.documentURI?.schemeIs("data")) return "loading";
      return global.getActor("VelaRoomAudio").sendQuery("Sync",state);
    },
    resume() { browser.resumeMedia?.(); },
    close() { browser.remove(); }
  };
}

// This function runs only in the unprivileged player document below.
function widgetController() {
  const root = document.documentElement;
  let widget, target, started, ready, attempted, reading;
  function report(status) { root.dataset.status = status; }
  function reset() {
    widget?.pause();
    document.querySelector("iframe")?.remove();
    widget = target = null;
    ready = reading = attempted = false;
    report("idle");
  }
  function load(state) {
    reset();
    target = state;
    started = performance.now();
    report("loading");
    const frame = document.createElement("iframe");
    frame.allow = "autoplay";
    frame.setAttribute("sandbox","allow-scripts allow-same-origin");
    frame.src = "https://w.soundcloud.com/player/?auto_play=true&single_active=false&url="+
      encodeURIComponent("https://soundcloud.com"+state.path);
    document.body.append(frame);
    const active = widget = SC.Widget(frame);
    active.bind(SC.Widget.Events.READY,()=>{
      if (active !== widget) return;
      ready = true;
      apply();
    });
    active.bind(SC.Widget.Events.ERROR,()=>{
      if (active === widget) report("error");
    });
  }
  function apply() {
    if (!ready || !widget || reading) return;
    const active = widget;
    reading = true;
    active.isPaused(paused=>{
      if (active !== widget) return;
      if (target.playing && paused) {
        if (!attempted) {
          attempted = true;
          active.play();
          report("loading");
        } else report("blocked");
      } else {
        if (!target.playing && !paused) active.pause();
        attempted = false;
        report("ok");
      }
      active.getPosition(ms=>{
        if (active !== widget) return;
        reading = false;
        if (Number.isFinite(ms) && Math.abs(ms-target.time*1000) > (target.playing ? 650 : 160))
          active.seekTo(Math.round(target.time*1000));
      });
    });
  }
  document.addEventListener("vela-sync",()=>{
    try {
      const state = JSON.parse(root.dataset.state);
      if (!state) return reset();
      if (!window.SC?.Widget) return report("error");
      if (target?.path !== state.path) {
        if (!state.playing) return reset();
        return load(state);
      }
      target = state;
      if (state.retry || !state.playing) attempted = false;
      if (!ready && performance.now()-started > 12000) report("error");
      else apply();
    } catch { report("error"); }
  });
  report("idle");
}

const shell = `<!doctype html><meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://w.soundcloud.com/player/api.js; frame-src https://w.soundcloud.com; base-uri 'none'; form-action 'none'">
<body><script src="https://w.soundcloud.com/player/api.js"></script>
<script>(${widgetController.toString()})();</script>`;
