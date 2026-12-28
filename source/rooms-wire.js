// Manual signalling. Never pass a pasted SDP to Gecko. Construct a single
// data-only session from bounded fields. STUN only discovers mapped addresses.
(() => {
  function prefixFor(host,world) {
    return (world ? "VELA-W" : "VELA-L") + (host ? "1-" : "2-");
  }
  function address(ip,world) {
    if (typeof ip !== "string" || ip.length > 45) return false;
    if (ip.includes(":")) {
      if (!/^[a-f0-9:]+$/i.test(ip)) return false;
      try {
        const canonical = new URL("https://["+ip+"]/").hostname;
        return world ? /^\[[23][a-f0-9]{3}:/.test(canonical) : /^\[f[cd][a-f0-9]{2}:/.test(canonical);
      } catch {return false;}
    }
    const parts = ip.split(".");
    if (parts.length !== 4 || parts.some(p => !/^(?:0|[1-9]\d{0,2})$/.test(p) || +p>255)) return false;
    const [a,b] = parts.map(Number);
    if (!a || a===127 || a>=224 || (a===169 && b===254)) return false;
    const local = a===10 || (a===100 && b>=64 && b<=127) ||
      (a===172 && b>=16 && b<=31) || (a===192 && b===168);
    return world !== local;
  }
  function endpoints(sdp,world) {
    const found = [];
    for (const line of sdp.split("\r\n")) {
      const match = /^a=candidate:\S+ 1 UDP \d+ (\S+) (\d+) typ (host|srflx)\b/i.exec(line);
      if (!match || !address(match[1],world) || +match[2]<1024 || +match[2]>65535) continue;
      if (!world && match[3] !== "host") continue;
      if (!found.some(([ip,port]) => ip === match[1] && port === +match[2]))
        found.push([match[1],+match[2],match[3]]);
    }
    return found.slice(0,8);
  }
  function description(code,host,world,offerId) {
    const prefix = prefixFor(!host,world);
    if (code.startsWith(prefixFor(!host,!world)) || code.startsWith("VELA-R")) throw Error("mode");
    if (!code.startsWith(prefix) || code.length>2048) throw Error("code");
    const fields = JSON.parse(atob(code.slice(prefix.length)));
    if (!Array.isArray(fields) || fields.length !== 5) throw Error("code");
    const [id,fp,user,pwd,peers] = fields;
    if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id) || (host && id !== offerId) ||
        typeof fp !== "string" || !/^(?:[0-9a-f]{2}:){31}[0-9a-f]{2}$/i.test(fp) ||
        ![user,pwd].every(v => typeof v === "string" && /^[a-z0-9+/]{4,64}$/i.test(v)) ||
        pwd.length < 22 || !Array.isArray(peers) || !peers.length || peers.length>8) throw Error("code");
    const lines = ["v=0","o=- 1 0 IN IP4 0.0.0.0","s=-","t=0 0","a=fingerprint:sha-256 "+fp,
      "a=group:BUNDLE 0","m=application 9 UDP/DTLS/SCTP webrtc-datachannel","c=IN IP4 0.0.0.0",
      "a=ice-ufrag:"+user,"a=ice-pwd:"+pwd,"a=mid:0","a=setup:"+(host?"active":"actpass"),
      "a=sctp-port:5000","a=max-message-size:4096"];
    peers.forEach((entry,i) => {
      if (!Array.isArray(entry) || entry.length!==3) throw Error("code");
      const [ip,port,kind] = entry;
      if (!address(ip,world) || !Number.isInteger(port) || port<1024 || port>65535 ||
          !(kind==="host" || (world && kind==="srflx"))) throw Error("code");
      const related = kind === "srflx" ? " raddr 0.0.0.0 rport 0" : "";
      lines.push("a=candidate:"+(i+1)+" 1 UDP "+(1686052863-i)+" "+ip+" "+port+" typ "+kind+related);
    });
    lines.push("a=end-of-candidates","");
    return {id,remote:{type:host?"answer":"offer",sdp:lines.join("\r\n")}};
  }
  window.VelaRoomChannel = class {
    constructor(host, receive, status, world = false) {
      this.host = host;
      if (host) this.id = crypto.randomUUID().replaceAll("-","");
      this.world = world;
      this.receive = receive;
      this.status = status;
      const iceServers = world ? [{urls:"stun:stun.cloudflare.com:3478"}] : [];
      const pc = this.pc = new RTCPeerConnection({iceServers});
      pc.onconnectionstatechange = () => {
        if (this.closed) return;
        if (pc.connectionState === "failed") this.status("failed");
        if (pc.connectionState === "disconnected") this.status("lost");
        if (pc.connectionState === "connected" && this.ready) this.status("open");
      };
      pc.ondatachannel = e => {
        if (host || this.dc || e.channel.label !== "vela-duo") e.channel.close();
        else this.attach(e.channel);
      };
      if (host) this.attach(pc.createDataChannel("vela-duo"));
    }
    attach(dc) {
      this.dc = dc;
      dc.onopen = () => {
        this.ready = true;
        this.status("open");
      };
      dc.onclose = () => { if (!this.closed) this.status("closed"); };
      dc.onmessage = ({data}) => {
        if (this.closed) return;
        if (typeof data !== "string" || data.length > 2048) return this.status("failed");
        const now = performance.now();
        if (!this.since || now-this.since > 1000) { this.since = now; this.count = 0; }
        if (++this.count > 30) return this.status("failed");
        try {
          const m = JSON.parse(data);
          if (m && typeof m.type === "string") this.receive(m);
        } catch {}
      };
    }
    async accept(code) {
      const {id,remote} = description(code.trim(),this.host,this.world,this.id);
      await this.pc.setRemoteDescription(remote);
      this.id = id;
    }
    async invite() {
      const pc = this.pc;
      await pc.setLocalDescription(this.host ? await pc.createOffer() : await pc.createAnswer());
      if (pc.iceGatheringState !== "complete") {
        await new Promise(resolve => {
          const finish = () => {
            clearTimeout(timer);
            clearTimeout(grace);
            this.cancel = pc.onicecandidate = pc.onicegatheringstatechange = null;
            resolve();
          };
          const timer = setTimeout(finish,this.world ? 6000 : 2400);
          let grace;
          this.cancel = finish;
          pc.onicecandidate = pc.onicegatheringstatechange = () => {
            if (pc.iceGatheringState === "complete") return finish();
            if (this.world && !grace && endpoints(pc.localDescription.sdp,true).length)
              grace = setTimeout(finish,420);
          };
          pc.onicegatheringstatechange();
        });
      }
      if (this.closed) throw Error("closed");
      const sdp = pc.localDescription.sdp;
      const peers = endpoints(sdp,this.world);
      if (!peers.length) throw Error("network");
      const field = name => sdp.split("\r\n").find(l => l.startsWith(name))?.slice(name.length);
      const data = [this.id,field("a=fingerprint:sha-256 "),field("a=ice-ufrag:"),field("a=ice-pwd:"),peers];
      return prefixFor(this.host,this.world) + btoa(JSON.stringify(data));
    }
    send(data) {
      if (this.dc?.readyState === "open" && this.dc.bufferedAmount < 8192)
        this.dc.send(JSON.stringify(data));
    }
    close() {
      this.closed = true;
      this.cancel?.();
      this.ready = false;
      this.dc?.close();
      this.pc.close();
    }
  };
})();
