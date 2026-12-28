// Let sites recognize the Firefox engine while retaining Vela's product
// name. Gecko supplies the current Firefox version on each engine update.
pref("general.useragent.compatMode.firefox", true);
pref("sidebar.verticalTabs", true);
pref("sidebar.position_start", true);
pref("sidebar.visibility", "always-show");
pref("sidebar.expandOnHover", false);
pref("sidebar.animation.enabled", true);
// Explicit Gecko motion preference for this build only. Do not inherit
// the Windows "Animation effects" flag, even on a fresh profile.
pref("ui.prefersReducedMotion", 0);
// Use Gecko's damped spring for wheel and keyboard scrolling. Keep the
// first step soft and tighten the response on consecutive wheel ticks.
pref("general.smoothScroll.msdPhysics.enabled", true);
pref("general.smoothScroll.msdPhysics.motionBeginSpringConstant", 620);
pref("general.smoothScroll.msdPhysics.regularSpringConstant", 880);
pref("general.smoothScroll.msdPhysics.slowdownSpringConstant", 1100);
pref("sidebar.backupState", "{\"launcherExpanded\":false,\"expandedLauncherWidth\":200,\"userLauncherVisible\":true}");
pref("sidebar.verticalTabs.dragToPinPromo.dismissed", true);
pref("sidebar.main.tools", "history,bookmarks");
pref("browser.toolbars.bookmarks.visibility", "never");
// Use the native Extensions entry in the app menu. Gecko can still anchor
// an active extension popup or a permission request to its own button.
pref("extensions.unifiedExtensions.button.always_visible", false);
pref("browser.aboutwelcome.enabled", false);
pref("browser.startup.firstrunSkipsHomepage", false);
pref("startup.homepage_welcome_url", "");
pref("startup.homepage_welcome_url.additional", "");
pref("browser.shell.checkDefaultBrowser", false);
// The engine's generic shortcuts bypass Vela.exe and its profile.
pref("browser.privacySegmentation.createdShortcut", true);
pref("browser.shell.customIcon.perUserStartMenuShortcutCreated", true);
pref("browser.startup.blankWindow", false);
pref("browser.startup.preXulSkeletonUI", false);
pref("browser.startup.homepage.abouthome_cache.enabled", false);
pref("browser.newtabpage.activity-stream.remote-renderer.enabled", false);
pref("browser.newtabpage.activity-stream.selfLoading.enabled", true);
pref("browser.tabs.inTitlebar", 1);
pref("widget.windows.mica", false);
pref("widget.windows.mica.toplevel-backdrop", 1);
pref("browser.tabs.hoverPreview.enabled", false);
// Keep translation available from the address bar and menu on demand.
pref("browser.translations.automaticallyPopup", false);
// Skip article detection and keep the Reader View action and F9 disabled.
pref("reader.parse-on-load.enabled", false);
pref("browser.startup.homepage", "about:newtab");
// Restore the last regular session, including the selected tab.
pref("browser.startup.page", 3);
pref("ui.systemUsesDarkTheme", 1);
pref("browser.profiles.enabled", false);
// Use the compact account row even before the first menu open.
pref("identity.fxaccounts.toolbar.appMenuSignInPromo.dismissed", true);
pref("browser.messaging-system.whatsNewPanel.enabled", false);
pref("browser.startup.windowsLaunchOnLogin.enabled", false);
// Windows must not relaunch the underlying engine outside Vela.exe.
pref("browser.startup.windowsLaunchOnLogin.defaultEnabled", false);
pref("browser.startup.windowsLaunchOnLogin.alreadyApplied", true);
pref("toolkit.winRegisterApplicationRestart", false);
pref("browser.tabs.warnOnClose", false);
