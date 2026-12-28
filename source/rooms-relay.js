// Optional transport. The relay sees an opaque channel and fixed-size frames.
// Both public keys are exchanged out of band. Each room uses fresh keys.
(() => {
  const scheme = {name:"ECDH",namedCurve:"P-256"};
  const enc = new TextEncoder();
  const dec = new TextDecoder("utf-8",{fatal:true});
  const base64 = data => btoa(String.fromCharCode(...new Uint8Array(data)));
  const bytes = text => Uint8Array.from(atob(text),c => c.charCodeAt(0));
  const size = 1024;
  function nonce(host,seq) {
    const iv = new Uint8Array(12);
    iv[0] = host ? 1 : 0;
    new DataView(iv.buffer).setUint32(8,seq);
    return iv;
  }
  window.VelaRoomRelay = class {
    constructor(host,receive,status) {
      this.host = host;
      this.receive = receive;
      this.status = status;
      this.sent = this.seen = this.pending = 0;
      this.input = this.output = Promise.resolve();
    }
    async prepare() {
      if (this.pair) return;
      this.pair = await crypto.subtle.generateKey(scheme,false,["deriveKey"]);
      this.pub = base64(await crypto.subtle.exportKey("raw",this.pair.publicKey));
    }
    async invite() {
      await this.prepare();
      return (this.host ? "VELA-R1-" : "VELA-R2-")+this.pub;
    }
    async accept(code) {
      code = code.trim();
      if (/^VELA-[LW]/.test(code)) throw Error("mode");
      const prefix = this.host ? "VELA-R2-" : "VELA-R1-";
      if (this.ws || !code.startsWith(prefix) || code.length !== 96) throw Error("code");
      const other = code.slice(prefix.length);
      const raw = bytes(other);
      if (raw.length !== 65 || raw[0] !== 4 || base64(raw)!==other) throw Error("code");
      const peer = await crypto.subtle.importKey("raw",raw,scheme,false,[]);
      await this.prepare();
      if (other === this.pub) throw Error("code");
      const pair = this.host ? this.pub+other : other+this.pub;
      const hash = await crypto.subtle.digest("SHA-256",enc.encode("vela-duo-1:"+pair));
      const channel = base64(hash).slice(0,32).replaceAll("+","-").replaceAll("/","_");
      this.key = await crypto.subtle.deriveKey({name:"ECDH",public:peer},this.pair.privateKey,
        {name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
      if (this.closed || this.closing) return;
      const ws = this.ws = new WebSocket("wss://router.metapage.io/"+channel);
      ws.onopen = () => {
        if (this.closed || this.closing) return;
        this.last = performance.now();
        this.write(null);
        this.pulse = setInterval(() => {
          const silence = performance.now()-this.last;
          if (this.ready && silence>18000) return this.status("failed");
          if (this.ready && silence>8000 && !this.lost) {
            this.lost = true;
            this.status("lost");
          }
          if (!this.ready || silence>3000) this.write(null);
        },2000);
      };
      ws.onmessage = event => this.read(event.data);
      ws.onclose = () => {if (!this.closed) this.status("failed");};
    }
    write(message) {
      if (this.closed || this.ws?.readyState!==1 || this.ws.bufferedAmount>16384) return;
      if (this.sent>=0xffffffff) return this.status("failed");
      const seq = ++this.sent;
      const payload = enc.encode(JSON.stringify(message));
      if (payload.length>size-2) return;
      const plain = new Uint8Array(size);
      new DataView(plain.buffer).setUint16(0,payload.length);
      plain.set(payload,2);
      this.output = this.output.then(async () => {
        if (this.closed) return;
        const body = await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce(this.host,seq)},this.key,plain);
        if (!this.closed && this.ws.readyState===1)
          this.ws.send(seq.toString(16).padStart(8,"0")+base64(body));
      }).catch(() => this.status("failed"));
    }
    read(data) {
      if (this.closed || this.closing) return;
      const now = performance.now();
      if (!this.since || now-this.since>1000) {this.since=now;this.count=0;}
      if (++this.count>30 || this.pending>=12) return this.status("failed");
      if (typeof data!=="string" || data.length!==1396 || !/^[0-9a-f]{8}[a-z0-9+/]{1387}=$/i.test(data)) return;
      const seq = parseInt(data.slice(0,8),16);
      this.pending++;
      this.input = this.input.then(async () => {
        if (this.closed || this.closing || seq<=this.seen) return;
        const plain = await crypto.subtle.decrypt({name:"AES-GCM",iv:nonce(!this.host,seq)},this.key,bytes(data.slice(8)));
        if (this.closed || this.closing || plain.byteLength!==size) return;
        this.seen = seq;
        const length = new DataView(plain).getUint16(0);
        const m = JSON.parse(dec.decode(new Uint8Array(plain,2,length)));
        this.last = performance.now();
        if (m === "bye") return this.status("closed");
        if (!this.ready || this.lost) {
          this.ready = true;
          this.lost = false;
          this.write(null);
          this.status("open");
        }
        if (m !== null) this.receive(m);
      }).catch(() => {}).finally(() => this.pending--);
    }
    send(data) {if (this.ready) this.write(data);}
    close() {
      if (this.closed || this.closing) return;
      this.closing = true;
      clearInterval(this.pulse);
      if (this.ready) this.write("bye");
      this.output.finally(() => {
        this.closed = true;
        this.ws?.close();
        this.pair = this.key = null;
      });
      this.ready = false;
    }
  };
})();
