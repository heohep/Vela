// node --test tests/room-playback.mjs
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const script = readFileSync(new URL("../source/rooms.js",import.meta.url),"utf8");
const turn = () => new Promise(resolve=>setImmediate(resolve));
async function guest() {
  const nodes = new Map(), calls = [];
  function node(id) {
    if (!nodes.has(id)) nodes.set(id,{
      querySelector:node, children:[], append(child){this.children.push(child);},
      setAttribute(){},removeAttribute(){},getAttribute(){},addEventListener(){}
    });
    return nodes.get(id);
  }
  const state = {calls};
  const actor = {async sendQuery(name,cmd) {
    assert.equal(name,"RoomPlayer");
    if (!cmd) return state.local;
    calls.push({...cmd});
    return cmd.start ? state.inList : true;
  }};
  const tab = {selected:true,linkedBrowser:{
    currentURI:{spec:"https://soundcloud.com/you/likes"},
    browsingContext:{currentWindowGlobal:{getActor:()=>actor}},
    loadURI(){calls.push("navigate");}
  }};
  const gBrowser = {tabs:[tab],addTab(){calls.push("open");},set selectedTab(t){calls.push("focus");}};
  class Wire {
    constructor(host,receive,status) {
      state.receive=receive;
      state.connect=()=>{this.ready=true;status("open");};
    }
    send(){}
    close(){}
  }
  const createRoomAudio = () => {
    calls.push("widget");
    return {async sync(data){calls.push(data ? {...data} : "reset");return "ok";},
      close(){calls.push("close");}};
  };
  const window = {gBrowser,addEventListener(name,fn){if(name==="load")state.load=fn;}};
  runInNewContext(script,{
    window,gBrowser,VelaRoomChannel:Wire,performance,
    document:{documentElement:{hasAttribute:()=>false},createElementNS:()=>node("hint")},
    PanelMultiView:{getViewNode:()=>node("menu")},
    ChromeUtils:{importESModule:()=>({createRoomAudio})},
    setInterval(fn){state.tick=fn;return 1;},clearInterval(){},setTimeout(){},clearTimeout(){}
  });
  state.load();
  await node("#vr-join").onclick();
  state.connect();
  await turn();
  let revision=0;
  return Object.assign(state,{tab,gBrowser,leave:()=>node("#vr-leave").onclick(),
    async send(path,playing=true,time=12){
      state.receive({type:"state",revision:++revision,rights:{toggle:false,skip:false,scrub:false},
        track:{path,playing,time,duration:200}});
      await turn();
    }});
}

test("Guest starts a listed track once, follows the player and never changes the tab",async()=>{
  const g=await guest();
  g.inList=true;
  await g.send("/artist/song");
  await g.tick();
  assert.deepEqual(g.calls,[{path:"/artist/song",start:true,play:true}]);
  g.local={path:"/artist/song",time:0,playing:true};
  await g.send("/artist/song",false,32);
  assert.deepEqual(g.calls[1],{path:"/artist/song",play:false,time:32});
  g.leave();
  assert.deepEqual(g.calls[2],{path:"/artist/song",play:false});
  assert.equal(g.calls.length,3);
});

test("Off-list playback uses the same widget and releases it on tab close",async()=>{
  const g=await guest();
  await g.send("/a/one");
  await g.send("/a/one",false);
  await g.send("/b/two");
  assert.deepEqual(g.calls.filter(c=>typeof c==="string"),["widget","reset"]);
  assert.deepEqual(g.calls.filter(c=>"playing" in Object(c)).map(c=>[c.path,c.playing]),
    [["/a/one",true],["/a/one",false],["/b/two",true]]);
  g.tab.closing=true;
  await g.tick();
  assert.equal(g.calls.at(-1),"close");
  g.leave();
  assert.equal(g.calls.filter(c=>c==="close").length,1);
});

test("No page is opened when there is no SoundCloud tab or the host is paused",async()=>{
  const g=await guest();
  g.gBrowser.tabs=[];
  await g.send("/a/one");
  g.gBrowser.tabs=[g.tab];
  await g.send("/a/one",false);
  await g.send("/you/likes");
  await g.send("https://example.org/a/b");
  g.leave();
  assert.deepEqual(g.calls,[]);
});

test("Only a matching track's play button is clicked, never its link or the old footer",async()=>{
  const module = readFileSync(new URL("../source/VelaSpectrumChild.sys.mjs",import.meta.url),"utf8");
  const Actor = runInNewContext(module.replace("export class","class")+"\nVelaSpectrumChild;",
    {JSWindowActorChild:class {}});
  const actor = new Actor();
  const clicked = [];
  const origin="https://soundcloud.com";
  function card(pathname) {
    const play={closest:()=>null,classList:{contains:()=>false},click:()=>clicked.push(pathname)};
    return {origin,pathname,closest:()=>({querySelector:()=>play}),click:()=>assert.fail("navigation")};
  }
  const cards=[card("/wrong/song"),card("/right/song")];
  actor.browsingContext={};
  actor.document={location:{origin,pathname:"/you/likes"},
    querySelector:()=>null,querySelectorAll:s=>s==="audio"?[]:cards};
  const start=path=>actor.roomPlayer({path,start:true,play:true});
  assert.equal(start("/right/song"),true);
  assert.equal(start("/missing/song"),false);
  assert.equal(actor.roomPlayer({path:"/right/song",play:false}),false);
  assert.deepEqual(clicked,["/right/song"]);
});
