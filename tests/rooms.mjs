// Run with node --test tests/rooms.mjs. No network, clipboard or user profile.
import {test} from "node:test";
import assert from "node:assert/strict";
globalThis.window = globalThis;
globalThis.WebSocket = class {
  constructor(url) {
    this.url = url;
    this.readyState = 1;
    this.bufferedAmount = 0;
    this.frames = [];
  }
  send(data) { this.frames.push(data); }
  close() { this.readyState = 3; }
};
await import("../source/rooms-relay.js");
await import("../source/rooms-wire.js");

test("Only authenticated messages for the right direction and room are delivered once",async () => {
  const events = [];
  const host = new VelaRoomRelay(true,()=>assert.fail(),()=>{});
  const guest = new VelaRoomRelay(false,m=>events.push(m),()=>{});
  const offer = await host.invite();
  await guest.accept(offer);
  const reply = await guest.invite();
  await host.accept(reply);
  assert.equal(host.ws.url,guest.ws.url);
  assert.match(host.ws.url,/^wss:\/\/router\.metapage\.io\/[\w-]{32}$/);
  assert.equal(host.ws.url.includes(offer.slice(8)),false);
  const deliver = async (target,data) => {
    target.read(data);
    await target.input;
  };
  host.write({type:"hello",name:"sample-name"});
  await host.output;
  const [first] = host.ws.frames;
  assert.ok(!first.includes("sample-name"));
  await deliver(guest,first);
  await deliver(guest,first);
  await deliver(guest,"000000ff"+first.slice(8));
  await deliver(host,first);
  assert.equal(host.seen,0);
  assert.equal(guest.seen,1);
  host.write({type:"state"});
  await host.output;
  const second=host.ws.frames[1];
  assert.equal(first.length,second.length);
  await deliver(guest,second.slice(0,12)+(second[12]==="A"?"B":"A")+second.slice(13));
  assert.equal(guest.seen,1);
  await deliver(guest,second);
  await deliver(guest,first);
  assert.deepEqual(events,[{type:"hello",name:"sample-name"},{type:"state"}]);
  guest.close();
  host.close();
});

test("Reject unrelated invitation types and invalid fields before WebRTC",async () => {
  globalThis.RTCPeerConnection = class {
    async setRemoteDescription() {this.called=true;}
    close() {}
  };
  const direct = new VelaRoomChannel(false,()=>{},()=>{},true);
  const relay = new VelaRoomRelay(false,()=>{},()=>{});
  for (const data of ["", "VELA-L1-AAAA", "VELA-W1-"+btoa("[]"),"VELA-W1-"+"x".repeat(2050)]) {
    await assert.rejects(direct.accept(data));
    await assert.rejects(relay.accept(data));
  }
  assert.ok(!direct.pc.called && !relay.ws);
  direct.close();
  relay.close();
});
