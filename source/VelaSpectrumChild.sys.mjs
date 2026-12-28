// The meter sends only five levels. Never redirect playback through Web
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
      this.restoreVolume();
      this.unwatchAudio();
      this.last = null;
      this.stop();
    } else if (event.target instanceof this.contentWindow.HTMLMediaElement) {
      this.last = new WeakRef(event.target);
    }
  }

  didDestroy() { this.restoreVolume(); this.unwatchAudio(); this.stop(); }
  // Keep the original gain independent of the analyser. The mini-player
  // may release it as soon as the tab goes silent.
  fadeVolume(gain) {
    if (!this.volumes) {
      this.volumes = new Map();
      const media = [this.media, this.last?.deref(), ...this.document.querySelectorAll("audio,video")];
      for (const ref of this.detached ?? []) media.push(ref.deref());
      for (const el of media) {
        if (!el || el.ownerDocument !== this.document || el.paused || el.ended || el.muted || !el.volume) continue;
        const state = {original:el.volume, current:el.volume};
        // Keep transient gain changes out of the site's saved player settings.
        state.filter = event => {
          if (el.volume === state.current) event.stopImmediatePropagation();
        };
        el.addEventListener("volumechange",state.filter,true);
        this.volumes.set(el,state);
      }
    }
    for (const [el,state] of this.volumes) {
      if (el.volume !== state.current) {
        el.removeEventListener("volumechange",state.filter,true);
        this.volumes.delete(el);
        continue;
      }
      el.volume = state.current = state.original * gain;
    }
  }
  restoreVolume() {
    if (!this.volumes) return;
    for (const [el,state] of this.volumes) {
      el.removeEventListener("volumechange",state.filter,true);
      if (el.volume === state.current) el.volume = state.original;
    }
    this.volumes = null;
  }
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

  // Use only the actual play button belonging to a matching track.
  // Never click the title, a row, a playlist or a link.
  startTrack(path) {
    const doc = this.document;
    for (const link of doc.querySelectorAll(
      "a.soundTitle__title[href],a.trackItem__trackTitle[href],a.playableTile__mainHeading[href],a.soundList__itemTitle[href]")) {
      if (link.pathname !== path || link.origin !== doc.location.origin) continue;
      const row = link.closest(".trackItem,.sound,.playableTile,.soundList__item");
      const play = row?.querySelector("button.playButton,button.sc-button-play,button.trackItem__playButton");
      if (!play || play.disabled || play.form || play.closest("a") || play.classList.contains("playing")) continue;
      play.click();
      return true;
    }
    return false;
  }

  // Only a top-level SoundCloud tab selected for a room can be queried.
  // Never send media URLs, query strings, account data or audio samples.
  roomPlayer(command) {
    const doc = this.document;
    if (this.browsingContext.parent || !/^https:\/\/(www\.)?soundcloud\.com$/.test(doc.location.origin)) return null;
    const link = doc.querySelector(".playbackSoundBadge__titleLink, .playbackSoundBadge__title a[href]");
    // The address bar describes the viewed page, not necessarily the song
    // playing in the persistent footer (likes, search and playlists).
    const path = link?.pathname;
    const candidates = [this.last?.deref(),this.media,
      ...(this.detached || []).map(ref => ref.deref()),...doc.querySelectorAll("audio")];
    const available = candidates.filter(el => el?.ownerDocument === doc && !el.mediaKeys &&
      !el.srcObject && el.readyState >= 1 && Number.isFinite(el.duration) && el.duration > 0);
    const player = available.find(el => !el.paused && !el.ended) ??
      (available.includes(this.roomAudio?.deref()) ? this.roomAudio.deref() : available[0]);
    if (player) this.roomAudio = new WeakRef(player);
    if (command) {
      if (command.start && (!player || path !== command.path))
        return command.play === true && this.startTrack(command.path);
      if (!player || command.path !== path) return false;
      if (Number.isFinite(command.time) && command.time >= 0 && command.time <= player.duration)
        player.currentTime = command.time;
      if (typeof command.play === "boolean" && player.paused === command.play) {
        const control = doc.querySelector("button.playControl");
        if (control && control.classList.contains("playing") !== command.play) control.click();
        else if (command.play) player.play().catch(() => {});
        else player.pause();
      }
      return true;
    }
    if (!player || !path) return null;
    return {path,title:(link?.title || link?.textContent || "").trim().slice(0,120),
      time:player.currentTime,duration:player.duration,playing:!player.paused && !player.ended};
  }

  receiveMessage({name,data}) {
    if (name === "RoomPlayer") return this.roomPlayer(data);
    if (name === "RestoreVolume") return this.restoreVolume();
    if (name === "FadeVolume" && Number.isFinite(data) && data >= 0 && data <= 1) return this.fadeVolume(data);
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
