let registered = false;
export function register() {
  if (registered) return;
  ChromeUtils.registerWindowActor("VelaScroll", {
    parent:{esModuleURI:"resource:///actors/VelaScrollParent.sys.mjs"},
    child:{
      esModuleURI:"resource:///actors/VelaScrollChild.sys.mjs",
      events:{pageshow:{}, pagehide:{}, scroll:{capture:true}, resize:{},
        MozScrolledAreaChanged:{}, visibilitychange:{capture:true}}
    },
    allFrames:false,
    safeForUntrustedWebProcess:true,
    matches:["https://*/*","http://*/*"],
    messageManagerGroups:["browsers"]
  });
  registered = true;
}

export class VelaScrollParent extends JSWindowActorParent {
  receiveMessage({name,data}) {
    const context = this.manager.browsingContext;
    if (name != "Geometry" || context.currentWindowGlobal != this.manager) return;
    const browser = context.embedderElement;
    const win = browser?.ownerDocument?.defaultView;
    if (!browser || win?.gBrowser?.selectedBrowser?.browsingContext !== context) return;
    if (!Number.isFinite(data?.fraction) || !Number.isFinite(data?.position) ||
        !(data.fraction > 0 && data.fraction <= 1 && data.position >= 0 && data.position <= 1)) return;
    win?.VelaScroll?.update(this, data.fraction, data.position);
  }
}
