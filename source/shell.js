// Match the AppUserModelID on Vela's launcher and Windows shortcuts.
(() => {
  // Tabs saved before Reader View was disabled may still point to about:reader.
  // Let Gecko return to the original page using its own history handling.
  document.addEventListener("SSTabRestored", event => {
    const global = event.target.linkedBrowser?.browsingContext?.currentWindowGlobal;
    if (global?.documentURI.spec.startsWith("about:reader?url=") &&
        !Services.prefs.getBoolPref("reader.parse-on-load.enabled", true)) {
      global.getActor("AboutReader").leaveReaderMode();
    }
  });
  if (Services.appinfo.OS !== "WINNT" ||
      Cc["@mozilla.org/gfx/info;1"].getService(Ci.nsIGfxInfo).isHeadless) return;
  const launcher = Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.parent;
  launcher.append("Vela.exe");
  if (!launcher.exists()) return;

  // The engine can also be started by Windows without passing through
  // Vela.exe. Check the actual window before requesting just the frame.
  function frameAttached() {
    const handle = Number(window.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow).nativeHandle);
    if (!handle) return false;
    const {ctypes} = ChromeUtils.importESModule("resource://gre/modules/ctypes.sys.mjs");
    const user = ctypes.open("user32.dll");
    try {
      const get = user.declare("GetPropW", ctypes.winapi_abi, ctypes.uintptr_t,
        ctypes.uintptr_t, ctypes.char16_t.ptr);
      const set = user.declare("SetPropW", ctypes.winapi_abi, ctypes.int32_t,
        ctypes.uintptr_t, ctypes.char16_t.ptr, ctypes.uintptr_t);
      const hwnd = ctypes.uintptr_t(handle);
      set(hwnd, "Vela.ScreenMode", window.windowState);
      set(hwnd, "Vela.ScreenMotion",
        window.matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)").matches ? 0 : 1);
      if (!document.documentElement.matches("[chromehidden],[web-extension-popup-window],[chromeless-window]"))
        set(hwnd, "Vela.BrowserWindow", 1);
      return get(hwnd, "Vela.FrameOwner").toString() !== "0";
    } finally { user.close(); }
  }
  function startFrame() {
    const frame = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
    frame.init(launcher);
    frame.noShell = true;
    frame.run(false, ["--frame-only"], 1);
  }
  const env = Cc["@mozilla.org/process/environment;1"].getService(Ci.nsIEnvironment);
  const engine = Services.dirsvc.get("XREExeF", Ci.nsIFile).path;
  if (env.get("VELA_LAUNCHER") !== engine) {
    startFrame();
    env.set("VELA_LAUNCHER", engine);
  }
  window.addEventListener("MozBeforeInitialXULLayout", frameAttached, {once:true});
  window.addEventListener("sizemodechange", frameAttached);
  window.addEventListener("load", () => {
    setTimeout(() => {
      if (window.closed || Services.startup.shuttingDown || frameAttached()) return;
      startFrame();
    }, 350);
  }, {once:true});
  function applyGroup() {
    const privateWindow = window.docShell.QueryInterface(Ci.nsILoadContext).usePrivateBrowsing;
    const id = privateWindow ? "Vela.Browser.Desktop.Private" : "Vela.Browser.Desktop";
    try {
      Cc["@mozilla.org/windows-taskbar;1"].getService(Ci.nsIWinTaskbar)
        .setGroupIdForWindow(window, id);
    } catch (error) { console.error("Vela taskbar group", error); }
  }
  applyGroup();
  window.addEventListener("load", async () => {
    applyGroup();
    try {
      const tools = Cc["@mozilla.org/image/tools;1"].getService(Ci.imgITools);
      const file = await fetch("resource:///chrome/browser/content/branding/icon64.png");
      const icon = tools.decodeImageFromArrayBuffer(await file.arrayBuffer(), "image/png");
      if (!window.closed) Cc["@mozilla.org/windows-ui-utils;1"].getService(Ci.nsIWindowsUIUtils)
        .setWindowIcon(window, icon, icon);
    } catch (error) { console.error("Vela window icon", error); }
  }, {once:true});
})();
