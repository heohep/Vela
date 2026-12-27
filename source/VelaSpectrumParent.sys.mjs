let registered = false;
export function register() {
  if (registered) return;
  ChromeUtils.registerWindowActor("VelaSpectrum", {
    parent:{esModuleURI:"resource:///actors/VelaSpectrumParent.sys.mjs"},
    child:{
      esModuleURI:"resource:///actors/VelaSpectrumChild.sys.mjs",
      events:{DOMWindowCreated:{},playing:{capture:true},pagehide:{},pageshow:{}}
    },
    allFrames:true,
    matches:["https://*/*","http://*/*"],
    messageManagerGroups:["browsers"],
    safeForUntrustedWebProcess:true
  });
  registered = true;
}

export class VelaSpectrumParent extends JSWindowActorParent {}

// Poll from chrome so a background tab isn't limited by document animation
// throttling. Keep just one request in flight and release the old graph on
// pause, navigation, a change of tab, or window teardown.
export class Spectrum {
  constructor(win, draw) {
    this.win = win;
    this.draw = draw;
  }

  follow(browser) {
    if (browser === this.browser) return;
    this.browser = browser;
    this.index = 0;
    this.generation = (this.generation ?? 0) + 1;
    this.win.clearTimeout(this.timer);
    this.release();
    this.draw(null);
    if (browser) this.sample();
  }

  release() {
    try { this.actor?.sendAsyncMessage("Stop"); } catch {}
    this.actor = null;
  }

  async sample() {
    let values;
    const generation = this.generation;
    const root = this.browser?.browsingContext;
    if (!root) return;
    if (!this.actor) {
      // Include embedded players, without querying every iframe each tick.
      const contexts = [root];
      for (let i=0; i<contexts.length && contexts.length<32; i++) {
        contexts.push(...contexts[i].children.slice(0,32-contexts.length));
      }
      this.index = (this.index ?? 0) % contexts.length;
      try {
        this.actor = contexts[this.index].currentWindowGlobal?.getActor("VelaSpectrum");
      } catch {}
      this.index++;
      this.count = contexts.length;
    }
    const actor = this.actor;
    try { values = await actor?.sendQuery("Sample"); } catch {}
    if (generation !== this.generation) return;
    if (Array.isArray(values) && values.length === 5 &&
        values.every(x => Number.isFinite(x) && x >= 0 && x <= 1)) {
      this.draw(values);
      this.timer = this.win.setTimeout(() => this.sample(), 32);
    } else {
      this.release();
      this.draw(null);
      this.timer = this.win.setTimeout(() => this.sample(), this.index < this.count ? 80 : 950);
    }
  }
}
