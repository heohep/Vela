// Match the AppUserModelID on Vela's launcher and Windows shortcuts.
(() => {
  // The main menu is instantiated lazily. Listen on the chrome document
  // so keyboard activation and pointer clicks use the same command.
  document.addEventListener("command", event => {
    if (event.target.id === "vela-sidebar-settings") {
      SidebarController.toggle("viewCustomizeSidebar");
    }
  }, true);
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
