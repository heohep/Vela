// Register once per browser process. The user sheet scopes its own URLs and
// also applies inside a cross-origin frame. No content script runs on the site.
(() => {
  const sheets = Cc["@mozilla.org/content/style-sheet-service;1"]
    .getService(Ci.nsIStyleSheetService);
  const uri = Services.io.newURI("chrome://browser/content/vela/verification.css");
  if (!sheets.sheetRegistered(uri, sheets.USER_SHEET)) {
    sheets.loadAndRegisterSheet(uri, sheets.USER_SHEET);
  }
})();
