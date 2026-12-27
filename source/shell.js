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
