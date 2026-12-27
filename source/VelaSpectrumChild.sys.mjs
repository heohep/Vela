// Only five levels leave the document. Never redirect playback through Web
// Audio or attach to a live input (e.g. the microphone in a conference).
export class VelaSpectrumChild extends JSWindowActorChild {
  // SoundCloud can play with new Audio() outside the document. Such elements
  // never bubble playing events to the window. Keep weak references when
  // the site attaches its controls, without changing its playback methods.
  watchAudio() {
    if (this.onChanges || !/^(?:www\.)?soundcloud\.com$/.test(this.document.location.hostname)) return;
    const win = this.contentWindow;
    this.detached ??= [];
    this.onChanges = changes => {
      for (const {target} of changes.enumerate(Ci.nsIEventListenerChange)) {
        if (!(target instanceof win.HTMLAudioElement) || target.ownerDocument !== this.document) continue;
        this.detached = this.detached.filter(ref => ref.deref() && ref.deref() !== target).slice(-7);
        this.detached.push(new WeakRef(target));
      }
    };
    this.listeners = Cc["@mozilla.org/eventlistenerservice;1"].getService(Ci.nsIEventListenerService);
    this.listeners.addListenerChangeListener(this.onChanges);
  }
  unwatchAudio() {
    if (this.onChanges) this.listeners.removeListenerChangeListener(this.onChanges);
    this.onChanges = this.listeners = null;
  }

  handleEvent(event) {
    if (event.type === "DOMWindowCreated" || event.type === "pageshow") {
      this.watchAudio();
    } else if (event.type === "pagehide") {
      this.unwatchAudio();
      this.last = null;
      this.stop();
    } else if (event.target instanceof this.contentWindow.HTMLMediaElement) {
      this.last = new WeakRef(event.target);
    }
  }

  didDestroy() { this.unwatchAudio(); this.stop(); }
  stop() {
    this.source?.disconnect();
    this.context?.close().catch(() => {});
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.source = this.stream = this.track = this.context = this.media = this.analyser = null;
  }

  start(media) {
    this.media = media;
    this.stream = media.captureStream ? media.captureStream() : media.mozCaptureStreamUntilEnded();
    for (const track of this.stream.getVideoTracks()) track.stop();
    this.track = this.stream.getAudioTracks()[0];
    this.context = new this.contentWindow.AudioContext();
    this.source = this.context.createMediaStreamSource(this.stream);
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.42;
    this.source.connect(this.analyser);
    this.data = new Float32Array(this.analyser.frequencyBinCount);
    this.edges = [35,160,420,1200,3500,14000].map(hz =>
      Math.min(this.data.length, Math.round(hz * this.analyser.fftSize / this.context.sampleRate)));
  }

  receiveMessage({name}) {
    if (name === "Stop") return this.stop();
    if (name !== "Sample") return null;
    const playable = el => el && el.ownerDocument === this.document &&
      !el.paused && !el.ended && !el.muted && el.volume > 0 &&
      !el.mediaKeys && !el.srcObject && el.readyState >= 2 && el.mozHasAudio !== false;
    try {
      let media = this.last?.deref();
      if (!playable(media)) media = playable(this.media) ? this.media :
        this.detached?.map(ref => ref.deref()).find(playable) ??
        Array.from(this.document.querySelectorAll("audio,video")).find(playable);
      if (media !== this.media || !this.stream?.active || this.track?.readyState === "ended") {
        this.stop();
        if (!media) return null;
        this.start(media);
      }
      this.analyser.getFloatFrequencyData(this.data);
      const levels = [];
      for (let band = 0; band < 5; band++) {
        let peak = -90;
        for (let i = this.edges[band]; i < this.edges[band+1]; i++) {
          if (this.data[i] > peak) peak = this.data[i];
        }
        // More resolution near musical peaks, with a small treble lift.
        levels.push(Math.min(1, ((peak + 90) / (83 - band * 3)) ** 1.65));
      }
      return levels;
    } catch {
      this.stop();
      return null;
    }
  }
}
