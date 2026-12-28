// The menu can close without ending a room. Only this browser window owns it.
window.addEventListener("load", () => {
  if (!window.gBrowser || document.documentElement.hasAttribute("popup-window")) return;
  const main = PanelMultiView.getViewNode(document,"appMenu-mainView");
  const button = main?.querySelector("#appMenu-vela-rooms");
  const view = PanelMultiView.getViewNode(document,"PanelUI-vela-rooms");
  if (!button || !view) return;
  button.addEventListener("command", () => PanelUI.showSubView(view.id,button));
  const el = key => view.querySelector("#vr-"+key);
  const text = (key,value) => {
    if (el(key).textContent !== value) el(key).textContent = value;
  };
  const clean = (s,max) => typeof s === "string" ?
    s.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,"").trim().slice(0,max) : "";
  const keys = ["toggle","scrub","skip"];
  const permissions = {play:"toggle",seek:"scrub",prev:"skip",next:"skip"};
  let room, copyTimer;
  const modes = {
    world:"Через интернет. Cloudflare STUN определяет внешний IP. Передавай код с IP только другу.",
    relay:"Metapage видит IP и объём обмена. Команды зашифрованы. Сверьте коды в личном чате.",
    local:"В одной сети или общем VPN, без внешнего сервера. Коды содержат локальные адреса."
  };
  // Stack the hints in one grid cell so the panel keeps its height during a switch.
  for (const [id,label] of Object.entries(modes)) {
    const hint = document.createElementNS("http://www.w3.org/1999/xhtml","span");
    hint.textContent = label;
    hint.setAttribute("aria-hidden",String(el(id).getAttribute("aria-pressed") !== "true"));
    el("privacy").append(hint);
    el(id).onclick = () => {
      for (const [i,key] of Object.keys(modes).entries()) {
        el(key).setAttribute("aria-pressed",String(key===id));
        el("privacy").children[i].setAttribute("aria-hidden",String(key!==id));
      }
      text("error","");
    };
  }
  function show(page) {
    for (const id of ["home","pair","live"]) el(id).hidden = id !== page;
    text("error","");
  }
  function may(r,action) {
    return Object.hasOwn(permissions,action) && (r.host || r.rights[permissions[action]]);
  }
  function update(r) {
    if (room !== r) return;
    const s = r.track;
    text("status",r.lost ? "Связь прервалась…" : (r.relay ? "Сервер" : "Напрямую")+" · 2 из 2");
    text("title",s?.title || (r.host ? "SoundCloud" : "Ждём трек"));
    text("detail",r.note || (s ? (s.playing ? "Сейчас играет" : "На паузе") :
      r.host ? "Включи публичный трек в SoundCloud" : "Музыку выбирает создатель"));
    el("source").disabled = !r.retryable;
    for (const id of ["play","prev","next"]) el(id).disabled = !s || !may(r,id) || r.lost;
    el("play").setAttribute("aria-label",s?.playing ? "Пауза" : "Воспроизвести");
    el("play").querySelector("path").setAttribute("d",s?.playing ?
      "M6 4h4v16H6zm8 0h4v16h-4z" : "M7 4v16l13-8z");
    const slider = el("seek");
    slider.disabled = !s || !may(r,"seek") || r.lost;
    if (!r.sliding) {
      slider.max = s?.duration || 1;
      slider.value = s?.time || 0;
    }
    text("other",r.host ? "Гость" : "Создатель");
    text("role",r.host ? (el("rights").hidden ? "Права  ›" : "Права  ⌄") : "");
    el("peer").disabled = !r.host;
    for (const key of keys) el(key).checked = r.rights[key];
  }
  function leave(reason = "") {
    const r = room;
    room = null;
    clearTimeout(copyTimer);
    if (r) {
      clearTimeout(r.expiry);
      clearInterval(r.timer);
      r.wire?.close();
      stopAudio(r);
    }
    el("code").value = "";
    el("rights").hidden = true;
    el("peer").setAttribute("aria-expanded","false");
    button.removeAttribute("connected");
    show("home");
    text("error",reason);
  }
  function pairing(r,step,help,copy,input) {
    show("pair");
    text("step",step);
    text("help",help);
    el("copy").hidden = !copy;
    text("copy",r.host ? "Скопировать приглашение" : "Скопировать ответ");
    el("code").hidden = el("accept").hidden = !input;
    el("code").value = "";
    el("code").placeholder = r.host ? "Ответ друга" : "Приглашение";
    text("accept",r.host ? "Подключиться" : "Получить ответ");
  }
  function timeout(r,ms) {
    clearTimeout(r.expiry);
    r.expiry = setTimeout(() => {
      if (r === room) leave(ms === 300000 ? "Время приглашения истекло. Создайте комнату заново." : connectionError(r));
    },ms);
  }
  function connectionError(r) {
    if (r.relay) return "Сервер недоступен или участник вышел. Создайте комнату заново.";
    return r.world ? "Нет прямой связи. Попробуйте режим «Сервер» у обоих участников." :
      "Проверьте общую сеть или выберите «Напрямую» у обоих участников.";
  }
  function status(r,state) {
    if (r !== room) return;
    if (state === "closed") return leave("Собеседник вышел из комнаты.");
    if (state === "failed") return leave(connectionError(r));
    if (state === "lost") {
      r.lost = true;
      stopAudio(r);
      timeout(r,15000);
      return update(r);
    }
    clearTimeout(r.expiry);
    r.lost = false;
    r.code = "";
    el("code").value = "";
    button.setAttribute("connected","");
    if (!r.timer) {
      show("live");
      text("self",r.host ? "Создатель" : "Гость");
      text("leave",r.host ? "Закрыть комнату" : "Выйти из комнаты");
      r.wire.send({type:"hello"});
      r.timer = setInterval(() => tick(r),350);
      tick(r);
    }
    update(r);
  }
  async function begin(host) {
    if (room) return;
    const r = room = {host,tab:host ? hostTab() : null,
      rights:{toggle:false,scrub:false,skip:false},lag:0,lost:false,revision:0,issued:new Map()};
    try {
      r.world = el("world").getAttribute("aria-pressed") === "true";
      r.relay = el("relay").getAttribute("aria-pressed") === "true";
      const Transport = r.relay ? VelaRoomRelay : VelaRoomChannel;
      r.wire = new Transport(host,m => receive(r,m),state => status(r,state),r.world);
      timeout(r,300000);
      if (!host) return pairing(r,"Вход в комнату","Оставь SoundCloud открытым и вставь приглашение. Музыка включится сама.",false,true);
      pairing(r,"Создаём комнату…",r.world ? "Ищем доступный маршрут…" : "Готовим приглашение.",false,false);
      r.code = await r.wire.invite();
      if (room === r) pairing(r,"Пригласи друга","Отправь приглашение, затем вставь ответ друга в течение 5 минут. Друг услышит треки из твоей вкладки SoundCloud.",true,true);
    } catch (error) {
      if (room === r) leave(error.message === "network" ? noAddress(r) : "Не удалось создать комнату. Проверь подключение к сети.");
    }
  }
  function noAddress(r) {
    return r.world ? "Внешний адрес недоступен. Попробуй режим «Сервер»." :
      "Локальный адрес недоступен. Проверь подключение или выбери «Напрямую».";
  }
  async function accept() {
    const r = room;
    if (!r || r.busy) return;
    r.busy = true;
    const code = el("code").value.trim();
    try {
      await r.wire.accept(code);
      if (r !== room || r.wire.ready) return;
      if (r.host) {
        pairing(r,"Подключение…","Ждём подтверждения связи.",false,false);
        timeout(r,30000);
      } else {
        pairing(r,"Готовим ответ…","Оставь окно Vela открытым.",false,false);
        r.code = await r.wire.invite();
        if (room === r && !r.wire.ready)
          pairing(r,"Отправь ответ","Друг вставит его в своей Vela, и вы подключитесь. Меню можно свернуть.",true,false);
      }
    } catch (error) {
      if (r !== room) return;
      if (error.message === "mode") text("error","У вас разные режимы. Выберите один и тот же способ подключения.");
      else if (error.message === "network") leave(noAddress(r));
      else if (r.wire.pc?.remoteDescription || r.wire.ws) leave("Не удалось подключиться. Попробуй ещё раз.");
      else text("error",r.host ? "Вставь полный ответ друга." : "Вставь полное приглашение.");
    } finally { r.busy = false; }
  }

  el("create").onclick = () => begin(true);
  el("join").onclick = () => begin(false);
  el("accept").onclick = accept;
  el("code").onkeydown = event => {
    if (event.key === "Enter") {event.preventDefault();accept();}
  };
  el("copy").onclick = () => {
    if (!room?.code) return;
    Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(room.code);
    const label = room.host ? "Скопировать приглашение" : "Скопировать ответ";
    text("copy","Скопировано");
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => text("copy",label),1600);
  };
  el("leave").onclick = el("cancel").onclick = () => leave();
  el("peer").onclick = () => {
    if (!room?.host) return;
    el("rights").hidden = !el("rights").hidden;
    el("peer").setAttribute("aria-expanded",String(!el("rights").hidden));
    update(room);
  };
  for (const key of keys) el(key).onchange = () => {
    if (!room?.host) return;
    room.rights[key] = el(key).checked;
    room.issued.clear();
    broadcast(room);
  };
  window.addEventListener("unload", () => {if (room) leave();},{once:true});

  const {createRoomAudio} = ChromeUtils.importESModule("resource:///actors/RoomAudio.sys.mjs");
  function soundcloud(tab) {
    return tab && !tab.closing && /^https:\/\/(www\.)?soundcloud\.com\//.test(tab.linkedBrowser?.currentURI?.spec);
  }
  function hostTab() {
    const list = [...gBrowser.tabs].filter(soundcloud);
    return list.find(t => t.soundPlaying || t.linkedBrowser.browsingContext?.mediaController?.isPlaying) ||
      list.find(t => t.selected) || list[0];
  }
  function player(tab,command = null) {
    if (!soundcloud(tab)) return null;
    return tab.linkedBrowser.browsingContext.currentWindowGlobal?.getActor("VelaSpectrum").sendQuery("RoomPlayer",command);
  }
  function track(s) {
    if (!s || typeof s.path !== "string" || !/^\/[a-z0-9_-]{1,120}\/[a-z0-9_-]{1,200}$/i.test(s.path) ||
        /^\/(you|search|discover|settings|connect|logout|login|upload|oauth2|payments|stations|charts|stream|messages|notifications)\//i.test(s.path) ||
        !Number.isFinite(s.time) || !Number.isFinite(s.duration) || s.time < 0 ||
        s.duration <= 0 || s.duration > 86400 || typeof s.playing !== "boolean") return null;
    return {path:s.path,title:clean(s.title,120) || s.path.split("/")[2].replaceAll("-"," "),
      playing:s.playing,time:Math.min(s.time,s.duration),duration:s.duration};
  }
  function stopAudio(r,keepPlayer=false) {
    if (r.controlled) {
      try { player(r.tab,{path:r.controlled,play:false})?.catch(()=>{}); } catch {}
    }
    r.controlled = r.path = r.widgetPath = null;
    r.pending = r.attempt = r.waiting = 0;
    if (keepPlayer && r.audio && !r.failed) {
      r.audio.sync(null).catch(()=>{});
      r.retryable = r.retry = false;
      r.started = performance.now();
    } else closeWidget(r);
    r.note = "";
  }
  function closeWidget(r) {
    r.audio?.close();
    r.audio = r.widgetPath = null;
    r.retryable = r.retry = r.failed = false;
  }
  el("source").onclick = () => {
    if (!room?.retryable) return;
    if (room.failed) closeWidget(room);
    else room.audio?.resume();
    room.retry = true;
    tick(room);
  };
  function broadcast(r) {
    r.sent = performance.now();
    for (const [id,when] of r.issued) if (r.sent-when>5000) r.issued.delete(id);
    r.issued.set(++r.revision,r.sent);
    r.wire.send({type:"state",revision:r.revision,rights:r.rights,track:r.track ?? null});
  }
  function command(r,action,time) {
    if (!r.track || r.lost || !may(r,action)) return;
    if (!r.host) {
      r.wire.send({type:"command",action,time,path:r.track.path,revision:r.revision});
      return;
    }
    if (!soundcloud(r.tab)) return;
    const c = r.tab.linkedBrowser.browsingContext.mediaController;
    if (action === "prev" || action === "next") {
      const key = action === "prev" ? "previoustrack" : "nexttrack";
      if (!c?.supportedKeys.includes(key)) {
        r.note = "Смени трек в SoundCloud";
        update(r);
        return;
      }
      if (action === "prev") c.prevTrack(); else c.nextTrack();
    } else {
      const data = {path:r.track.path};
      if (action === "play") data.play = !r.track.playing;
      else if (Number.isFinite(time) && time >= 0 && time <= r.track.duration) data.time = time;
      else return;
      player(r.tab,data)?.catch(() => {});
    }
    r.sent = 0;
  }
  for (const action of ["play","prev","next"]) el(action).onclick = () => {
    if (room) command(room,action);
  };
  el("seek").oninput = () => {if (room) room.sliding = true;};
  el("seek").onchange = () => {
    if (!room) return;
    room.sliding = false;
    command(room,"seek",el("seek").valueAsNumber);
  };
  function receive(r,m) {
    if (room !== r || !r.wire.ready || !m || typeof m !== "object" || Array.isArray(m)) return;
    const only = (...keys) => Object.keys(m).every(k => k === "type" || keys.includes(k));
    if (m.type === "hello") {
      if (r.greeted || !only()) return;
      r.greeted = true;
      if (r.host) broadcast(r);
    } else if (r.host && m.type === "command") {
      // The creator is authoritative, even if an old guest UI is still open.
      if (!only("action","time","path","revision") || !r.issued.has(m.revision) ||
          performance.now()-r.issued.get(m.revision)>5000 ||
          typeof m.action !== "string" || !Object.hasOwn(permissions,m.action) || !r.rights[permissions[m.action]] ||
          (m.action === "seek" ? !Number.isFinite(m.time) || m.time<0 || m.time>r.track?.duration : "time" in m) ||
          !r.track || m.path !== r.track.path || performance.now()-r.lastCommand < 220) return;
      r.issued.clear();
      r.lastCommand = performance.now();
      command(r,m.action,m.time);
      broadcast(r);
    } else if (!r.host && m.type === "state") {
      if (!only("revision","track","rights") || !Number.isSafeInteger(m.revision) || m.revision<=r.revision) return;
      const state = track(m.track);
      if ((!state && m.track !== null) || !keys.every(k => typeof m.rights?.[k] === "boolean")) return;
      r.revision = m.revision;
      for (const k of keys) r.rights[k] = m.rights[k];
      r.track = state;
      r.received = performance.now();
      tick(r);
    } else if (r.host && m.type === "ping" && only("stamp") && Number.isFinite(m.stamp)) {
      r.wire.send({type:"pong",stamp:m.stamp});
    } else if (!r.host && m.type === "pong" && only("stamp") && Number.isFinite(m.stamp) && r.ping === m.stamp) {
      r.lag = Math.min(.8,(performance.now()-r.ping)/2000);
    } else return;
    update(r);
  }

  async function follow(r,now) {
    if (!r.ping || now-r.ping > 5000) {
      r.ping = now;
      r.wire.send({type:"ping",stamp:now});
    }
    const s = r.track;
    if (!s) return stopAudio(r);
    if (!soundcloud(r.tab)) {
      stopAudio(r);
      r.tab = [...gBrowser.tabs].find(t=>t.selected && soundcloud(t)) || hostTab();
      if (!r.tab) {
        r.note = "Открой SoundCloud, музыка включится сама";
        return;
      }
    }
    if (r.path !== s.path) {
      stopAudio(r,true);
      r.path = s.path;
    }
    const local = await player(r.tab);
    if (room !== r || r.lost || r.track !== s || !soundcloud(r.tab)) return;
    const expected = Math.min(s.duration,s.time+(s.playing ? (performance.now()-r.received)/1000+r.lag : 0));
    const sameTrack = local?.path === s.path;
    if (sameTrack && (!s.playing || local.playing)) r.waiting = r.attempt = 0;
    if (sameTrack && (!r.widgetPath || local.playing) &&
        (!r.waiting || now-r.waiting<3500)) {
      closeWidget(r);
      r.controlled = s.path;
      r.note = "";
      const data = {path:s.path};
      if (Math.abs(local.time-expected) > (s.playing ? .65 : .16)) data.time = expected;
      if (s.playing !== local.playing && (!s.playing || !r.attempt || now-r.attempt>1700)) {
        data.play = s.playing;
        r.attempt = now;
        if (s.playing && !r.waiting) r.waiting = now;
      }
      if ("play" in data || "time" in data) await player(r.tab,data);
      return;
    }
    if (r.widgetPath !== s.path) {
      if (!s.playing) { r.note = ""; return; }
      if (!sameTrack && !r.pending) {
        const started = await player(r.tab,{path:s.path,start:true,play:true});
        if (room !== r || r.lost || r.track?.path !== s.path || !soundcloud(r.tab)) return;
        if (started) {
          r.controlled = s.path;
          r.pending = now + 3500;
          r.note = "Загружаем трек…";
        }
      }
      if (now < r.pending || r.track !== s) return;
    }
    // A track outside the loaded list can still play in the SoundCloud
    // widget. Never navigate the guest's tab, even on a widget failure.
    if (!r.audio) {
      r.audio = createRoomAudio(window);
      r.started = now;
    }
    if (!r.widgetPath && local?.playing && !sameTrack) {
      // Avoid two songs at once. The actor also checks that the same
      // track is still active before applying the pause.
      await player(r.tab,{path:local.path,play:false});
      if (room !== r || r.lost || r.track !== s || !soundcloud(r.tab)) return;
    }
    const audio = r.audio;
    r.widgetPath = s.path;
    const retry = !!r.retry;
    r.retry = false;
    const result = await audio.sync({path:s.path,playing:s.playing,time:expected,retry});
    if (room !== r || r.audio !== audio || r.track !== s) return;
    if (result !== "loading" && result !== "error") r.started = now;
    r.failed = result === "error" || now-r.started > 15000;
    r.retryable = r.failed || result === "blocked";
    r.note = r.failed ? "Не удалось включить · Повторить" :
      result === "blocked" ? "Нажми, чтобы включить звук" :
      result === "loading" ? "Загружаем трек…" : "";
  }
  async function tick(r) {
    if (r !== room || r.polling || r.lost) return;
    r.polling = true;
    try {
      const now = performance.now();
      if (r.host) {
        if (!soundcloud(r.tab)) r.tab = hostTab();
        const s = track(await player(r.tab));
        if (room !== r) return;
        const old = r.track;
        r.track = s;
        const changed = old?.path !== s?.path || old?.playing !== s?.playing ||
          (s && old && Math.abs(s.time-old.time-(old.playing ? (now-r.sample)/1000 : 0)) > .45);
        if (changed) {
          r.note = "";
          r.issued.clear();
        }
        r.sample = now;
        if (changed || !r.sent || now-r.sent > 1200) broadcast(r);
      } else await follow(r,now);
    } catch {
      if (r.host) r.note = "Проверь вкладку SoundCloud";
      else {
        r.failed = r.retryable = true;
        r.note = "Не удалось включить · Повторить";
      }
    }
    finally { r.polling = false; update(r); }
  }
},{once:true});
