window.addEventListener("load", () => {
  const rail = document.getElementById("sidebar-container");
  if (!rail || window.docShell.QueryInterface(Ci.nsILoadContext).usePrivateBrowsing ||
      document.documentElement.matches("[popup-window],[chromehidden],[web-extension-popup-window]")) return;

  const updates = ChromeUtils.importESModule("resource:///modules/VelaUpdate.sys.mjs");
  const menu = PanelMultiView.getViewNode(document, "appMenu-mainView")?.querySelector("#appMenu-vela-update");
  if (menu) {
    menu.hidden = false;
    const title = menu.getAttribute("label");
    const status = {ready:"Обновление готово", latest:"Установлена последняя версия",
      busy:"Обновление началось", error:"Не удалось проверить"};
    menu.addEventListener("command", async () => {
      if (menu.hasAttribute("disabled")) return;
      menu.setAttribute("disabled", "true");
      menu.setAttribute("label", "Проверяем обновления…");
      const result = await updates.check();
      if (window.closed) return;
      menu.setAttribute("label", status[result]);
      setTimeout(() => { menu.setAttribute("label", title); menu.removeAttribute("disabled"); }, 3500);
    });
  }
  const button = document.createElementNS("http://www.w3.org/1999/xhtml", "button");
  button.id = "vela-update";
  button.hidden = true;
  const label = document.createElementNS(button.namespaceURI, "span");
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const glyph = document.createElementNS(icon.namespaceURI, "path");
  icon.append(glyph);
  button.append(icon, label);
  const symbols = {
    ready: "M20 9a8.6 8.6 0 1 0 .1 5 M20 4v5h-5 M12 8v8m-3-3 3 3 3-3",
    busy: "M20 9a8.6 8.6 0 1 0 .1 5 M20 4v5h-5",
    done: "M5 12l5 5L20 7",
    failed: "M12 5v9m0 4v1"
  };
  button.addEventListener("click", event => {
    if (event.isTrusted && !button.disabled) updates.install(window);
  });
  document.body.append(button);
  function align() {
    const wide = rail.hasAttribute("sidebar-launcher-expanded") && !rail.hasAttribute("sidebar-positionend");
    const {left, width} = rail.getBoundingClientRect();
    const compact = !wide || width < 165;
    button.toggleAttribute("compact", compact);
    const center = rail.hasAttribute("sidebar-positionend") || !width ? 30 : left + width / 2;
    button.style.left = (compact ? Math.max(29, center) : center + 5) + "px";
  }
  const resize = new ResizeObserver(align);
  let fade;
  const labels = {ready:"Обновить Vela", busy:"Подготовка…", done:"Vela обновлена", failed:"Ошибка обновления"};
  const detach = updates.listen(state => {
    fade?.cancel();
    if (state === "idle") {
      if (!button.hidden) {
        fade = button.animate([{opacity:1}, {opacity:0,translate:"0 4px"}], {
          duration:180, easing:"cubic-bezier(.3,0,.8,.15)"
        });
        fade.onfinish = () => {
          button.hidden = true;
          rail.removeAttribute("vela-update-visible");
          resize.disconnect();
        };
      }
      return;
    }
    rail.setAttribute("vela-update-visible", "true");
    if (button.hidden) {
      align();
      resize.observe(rail);
      button.hidden = false;
      button.animate([{opacity:0,scale:".9"},{opacity:1,scale:"1"}],
        {duration:300,easing:"cubic-bezier(.2,0,0,1)"});
    }
    button.dataset.state = state;
    glyph.setAttribute("d", symbols[state]);
    label.textContent = labels[state];
    button.setAttribute("aria-label", labels[state]);
    button.disabled = state !== "ready";
    button.title = state === "ready" ? "Обновить и перезапустить Vela" : labels[state];
  });
  window.addEventListener("unload", () => { resize.disconnect(); detach(); }, {once:true});
}, {once:true});
