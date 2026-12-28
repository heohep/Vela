"""Vela for Windows. Run with Python 3.10+ and an extracted, signed Firefox core."""
import io, os, re, shutil, struct, subprocess, sys, tempfile, zipfile, json
from pathlib import Path
from PIL import Image
import resvg_py
SRC=Path(__file__).resolve().parent
OUT=SRC.parent
ENGINE=OUT/'engine'
BROWSER=ENGINE/'browser'
ICON=SRC/'Vela.ico'
CONTENT='chrome/browser/content/browser/'
BRANDING='chrome/browser/content/branding/'

def read_omni(path):
    # Mozilla's optimized archive stores the central directory at offset four.
    b=path.read_bytes()
    if b[:2]==b'PK': return zipfile.ZipFile(path)
    if b[4:8]!=b'PK\x01\x02' or b[-22:-18]!=b'PK\x05\x06':
        raise ValueError('Unexpected omni.ja format')
    n=struct.unpack_from('<I',b,len(b)-10)[0]
    return zipfile.ZipFile(io.BytesIO(b[:-22]+b[4:4+n]+b[-22:-6]+struct.pack('<I',len(b)-22)+b[-2:]))

def replace_once(text,before,after):
    if text.count(before)!=1: raise RuntimeError('Check Firefox source for '+before)
    return text.replace(before,after)

def generate(core):
    # Native window transitions run inside the Vela chrome UI thread.
    native=BROWSER/'VelaWindow.dll'
    if shutil.which('gcc'):
        subprocess.run(['gcc','-std=c11','-m64','-Os','-shared','-static','-s',
                        SRC/'WindowMotion.c','-o',native,'-luser32','-lgdi32','-lcomctl32'],check=True)
    elif shutil.which('cl'):
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(['cl','/nologo','/O2','/LD','/MT',SRC/'WindowMotion.c',
                            'user32.lib','gdi32.lib','comctl32.lib','/link','/OUT:VelaWindow.dll'],cwd=tmp,check=True)
            shutil.copyfile(Path(tmp)/'VelaWindow.dll',native)
    else:
        raise RuntimeError('Use MinGW-w64 gcc or an x64 Visual Studio developer shell')
    svg=(SRC/'home/mark.svg').read_text(encoding='utf8')
    def png(n):
        return resvg_py.svg_to_bytes(svg_string=svg,width=n,height=n,skip_system_fonts=True)
    im=Image.open(io.BytesIO(png(512)))
    im.save(ICON, sizes=[(i,i) for i in [16,20,24,32,40,48,64,128,256]])
    files={CONTENT+'vela/'+f.name:f.read_bytes() for f in (SRC/'home').iterdir() if f.is_file()}
    for symbol in (SRC/'symbols').iterdir():
        if symbol.suffix in ('.svg','.txt'):
            files[CONTENT+'vela/symbols/'+symbol.name]=symbol.read_bytes()
    for asset in ('frame.css','motion.css','motion.js','player.css','player.js','rooms.css','rooms-wire.js','rooms-relay.js','rooms.js',
                  'shell.js','update.js','verification.css','verification.js','scroll.js','scroll.css','thumb.css'):
        files[CONTENT+'vela/'+asset]=(SRC/asset).read_bytes()
    files['modules/VelaUpdate.sys.mjs']=(SRC/'VelaUpdate.sys.mjs').read_bytes()
    for actor in ('VelaScrollChild.sys.mjs','VelaScrollParent.sys.mjs',
                  'VelaSpectrumChild.sys.mjs','VelaSpectrumParent.sys.mjs',
                  'RoomAudio.sys.mjs','RoomAudioChild.sys.mjs'):
        files['actors/'+actor]=(SRC/actor).read_bytes()
    for n in (16,32,48,64,128): files[BRANDING+f'icon{n}.png']=png(n)
    files[BRANDING+'about-logo.svg']=svg.encode()
    for n,name in [(64,'about-logo.png'),(128,'about-logo@2x.png')]: files[BRANDING+name]=png(n)
    for name in ['about-wordmark.svg','firefox-wordmark.svg']:
        files[BRANDING+name]=b'<svg xmlns="http://www.w3.org/2000/svg" width="154" height="56" viewBox="0 0 154 56"><text x="0" y="46" font-family="Segoe UI" font-weight="600" font-size="54" letter-spacing="-2" fill="#eee7ff">Vela</text></svg>'
    with read_omni(core/'browser/omni.ja') as z:
        def read(k):return z.read(k).decode('utf8')
        for k in ['localization/ru/branding/brand.ftl','localization/en-US/branding/brand.ftl','chrome/ru/locale/branding/brand.properties']:
            files[k]=''.join(line if 'trademark' in line else line.replace('Mozilla Firefox','Vela').replace('Firefox','Vela').replace('= Mozilla','= Vela') for line in read(k).splitlines(True)).encode()
        key=CONTENT+'browser.xhtml'
        window=replace_once(read(key),'windowsmica="true"','windowsmica="false"')
        anchor='<toolbarbutton id="appMenu-new-tab-button2"'
        quit_button='<toolbarbutton id="appMenu-quit-button2"'
        window=replace_once(window,quit_button,
            '<toolbarbutton id="appMenu-vela-update" label="Проверить обновления" '
            'class="subviewbutton" hidden="true" closemenu="none"/>\n      '+quit_button)
        window=replace_once(window,anchor,
            '<toolbarbutton id="appMenu-vela-rooms" label="Слушать вместе" '
            'class="subviewbutton subviewbutton-nav" closemenu="none"/>\n      '+anchor)
        history='<panelview id="PanelUI-history">'
        window=replace_once(window,history,(SRC/'rooms.xhtml').read_text(encoding='utf8')+history)
        # Keep Gecko's pin layout and visibility rules, without a resize handle.
        window=replace_once(window,
            '<splitter orient="vertical" id="vertical-pinned-tabs-splitter" resizebefore="sibling" resizeafter="none" hidden="true"/>',
            '<box id="vertical-pinned-tabs-splitter" aria-hidden="true" hidden="true"/>')
        window=replace_once(window,'</head>',
            '<link rel="stylesheet" href="chrome://browser/content/vela/thumb.css" />\n'
            '<link rel="stylesheet" href="chrome://browser/content/vela/frame.css" />\n'
            '<link rel="stylesheet" href="chrome://browser/content/vela/player.css" />\n'
            '<link rel="stylesheet" href="chrome://browser/content/vela/rooms.css" />\n'
            '<link rel="stylesheet" href="chrome://browser/content/vela/motion.css" />\n</head>')
        files[key]=replace_once(window,'</html:body>',
            '<html:script src="chrome://browser/content/vela/shell.js"></html:script>\n'
            '<html:script src="chrome://browser/content/vela/update.js"></html:script>\n'
            '<html:script src="chrome://browser/content/vela/player.js"></html:script>\n'
            '<html:script src="chrome://browser/content/vela/rooms-wire.js"></html:script>\n'
            '<html:script src="chrome://browser/content/vela/rooms-relay.js"></html:script>\n'
            '<html:script src="chrome://browser/content/vela/rooms.js"></html:script>\n'
            '<html:script src="chrome://browser/content/vela/scroll.js"></html:script>\n'
            '<html:script src="chrome://browser/content/vela/verification.js"></html:script>\n'
            '<html:script src="chrome://browser/content/vela/motion.js"></html:script>\n</html:body>').encode()
        # Only the temporary loading screen uses this asset. Keep the
        # subsequent onboarding controls and the application's icons intact.
        key='chrome/browser/content/activity-stream/data/content/assets/splash-logo.svg'
        if key in z.namelist():
            files[key]=b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>'
        # Leave manual account sign-in enabled. Suppress the account callout,
        # toolbar badges and sign-in marketing before they reach the UI.
        key='modules/asrouter/ASRouter.sys.mjs'
        files[key]=replace_once(read(key),'  isUnblockedMessage(message) {','''  isUnblockedMessage(message) {
    if (message.id === "LOGIN_STATUS_ADVISORY" ||
        message.id === "FXA_ACCOUNTS_BADGE" ||
        message.id === "FXA_ACCOUNTS_BADGE_REVISED" ||
        message.content?.messageType === "fxa_cta") {
      return false;
    }''').encode()
        key=CONTENT+'browser-sync.js'
        files[key]=replace_once(read(key),'return "signin";','return null;').encode()
        key='modules/SyncedTabsController.sys.mjs'
        files[key]=replace_once(read(key),'buttonLabel = mappings.buttonLabel;',
            'buttonLabel = ["sign-in", "signed-out"].includes(action) ? undefined : mappings.buttonLabel;').encode()
        key=CONTENT+'aboutlogins/components/fxaccounts-button.mjs'
        files[key]=replace_once(read(key),'this.hidden = !state.fxAccountsEnabled;',
            'this.hidden = !state.fxAccountsEnabled || !state.loggedIn;').encode()
        key=CONTENT+'preferences/config/account-sync.mjs'
        settings=replace_once(read(key),'id: "noFxaSignIn",\n  onUserClick:',
            'id: "noFxaSignIn",\n  visible() { return false; },\n  onUserClick:')
        files[key]=replace_once(settings,
            'return SyncHelpers.uiStateStatus === window.UIState.STATUS_NOT_CONFIGURED;',
            'return false;').encode()
        key=CONTENT+'spotlight.html'
        dialog=replace_once(read(key),'</head>',
            '<link rel="stylesheet" href="chrome://browser/content/vela/thumb.css" />\n</head>')
        files[key]=replace_once(dialog,'</body>',
            '<script src="chrome://browser/content/vela/scroll.js"></script>\n</body>').encode()
        # A regular web popup has its own location bar. Let Gecko put native
        # window commands there, leaving special windows without a navbar alone.
        key=CONTENT+'tabbrowser/tab-bar-visibility.mjs'
        files[key]=replace_once(read(key),
            'CustomTitlebar.allowedBy("non-popup", !(isPopup && hasSingleTab));',
            '''const hasVelaBar = isPopup && !isTaskbarTab && !isMiniWindow &&
      !document.documentElement.matches("[web-extension-popup-window],[chromeless-window]");
    CustomTitlebar.allowedBy("non-popup", hasVelaBar || !(isPopup && hasSingleTab));''').encode()
        for key in ('chrome/browser/skin/classic/browser/preferences/preferences.css',CONTENT+'sidebar/sidebar.css'):
            files[key]=z.read(key)+b'\n'+(SRC/'surfaces.css').read_bytes()+b'\n'
        key=CONTENT+'sidebar/sidebar-main.css'
        files[key]=z.read(key)+b'\n'+(SRC/'rail.css').read_bytes()+b'\n'
        key=CONTENT+'sidebar/browser-sidebar.js'
        sidebar=replace_once(read(key),'this._state.initializeState();',
            'this._state.initializeState();\n    if (this.sidebarVerticalTabsEnabled) this._state.launcherExpanded = false;')
        # Tag both captures, before Firefox changes the pinned tabs' grid.
        sidebar=replace_once(sidebar,'await this._maybeAnimate(update);',
            'await this._maybeAnimate(update, expandOnToggle && this.sidebarVerticalTabsEnabled ? ["vela-rail"] : []);')
        files[key]=replace_once(sidebar,'this._activeViewTransition = transition;',
            'this._activeViewTransition = transition;\n    if (types.includes("vela-rail")) window.VelaResizePage?.(transition);').encode()
        key='modules/AboutNewTabRedirector.sys.mjs'
        doc=read(key)
        start=doc.index('  get defaultURL() {')
        end=doc.index('  newChannel() {',start)
        files[key]=(doc[:start]+'  get defaultURL() {\n    return "resource:///chrome/browser/content/browser/vela/index.html";\n  }\n\n'+doc[end:]).encode()
        key='defaults/preferences/firefox-branding.js'
        files[key]=z.read(key)+b'\n'+(SRC/'defaults.js').read_bytes()+b'\n'
        tmp=BROWSER/'omni.tmp'
        with zipfile.ZipFile(tmp,'w',compression=zipfile.ZIP_STORED) as out:
            for k in z.namelist():
                out.writestr(k,files.pop(k) if k in files else z.read(k))
            for k,data in files.items():out.writestr(k,data)
        with zipfile.ZipFile(tmp) as out:
            if out.testzip(): raise ValueError('Bad archive')
        tmp.replace(BROWSER/'omni.ja')
    ini=(core/'application.ini').read_text().split('[Crash Reporter]')[0]
    ini=ini[ini.index('[App]'):].replace('Name=Firefox','Name=Vela').replace('Vendor=Mozilla','Vendor=Vela').replace('RemotingName=firefox','RemotingName=vela').replace('EnableProfileMigrator=1','EnableProfileMigrator=0')
    (BROWSER/'application.ini').write_text(ini,encoding='utf8')
    icons=BROWSER/'chrome/icons/default'
    icons.mkdir(exist_ok=True,parents=True)
    shutil.copyfile(ICON,icons/'main-window.ico')
    dist=ENGINE/'distribution'
    dist.mkdir(exist_ok=True)
    (dist/'policies.json').write_text(json.dumps({'policies':{'DisableAppUpdate':True,'DontCheckDefaultBrowser':True,'OverrideFirstRunPage':'','OverridePostUpdatePage':''}}))
    csc=Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    version=next(line for line in (SRC/'Vela.cs').read_text(encoding='utf8').splitlines() if line.startswith('[assembly:AssemblyVersion('))
    with tempfile.TemporaryDirectory() as tmp:
        version_file=Path(tmp)/'Version.cs'
        version_file.write_text('using System.Reflection;\n'+version,encoding='ascii')
        refs=['/r:'+str(csc.parent/'WPF'/(lib+'.dll')) for lib in ('PresentationCore','PresentationFramework','WindowsBase')]
        subprocess.run([csc,'/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',
            '/out:'+str(OUT/'VelaUpdate.exe'),'/win32icon:'+str(ICON),'/win32manifest:'+str(SRC/'Setup.manifest'),
            '/r:System.Xaml.dll','/r:System.IO.Compression.dll',*refs,
            '/resource:'+str(SRC/'Update.xaml')+',Update.xaml','/resource:'+str(SRC/'UpdateKey.xml')+',UpdateKey.xml',
            SRC/'Update.cs',version_file],check=True)
    subprocess.run([str(csc),'/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+','/win32icon:'+str(ICON),'/out:'+str(OUT/'Vela.exe'),str(SRC/'Vela.cs'),str(SRC/'Edges.cs')],check=True)
    print('Vela:',OUT/'Vela.exe')

if __name__=='__main__':
    core=Path(sys.argv[1]).resolve()
    if not (core/'firefox.exe').exists() or core==ENGINE: raise ValueError('Use the original Firefox core directory')
    if not (ENGINE/'firefox.exe').exists():shutil.copytree(core,ENGINE,dirs_exist_ok=True)
    elif (ENGINE/'platform.ini').read_bytes()!=(core/'platform.ini').read_bytes():raise ValueError('Build a new version in a fresh directory')
    generate(core)
