"""Build the Vela setup EXE and its per-user Windows x64 MSI from a clean core.

Run: python installer.py path/to/core path/to/wix314-binaries path/to/staging
Requires the build.py dependencies and WiX Toolset 3.14.1 binaries.
"""
import io
import math
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path
from xml.etree import ElementTree as ET
from PIL import Image
import resvg_py

SOURCE = Path(__file__).resolve().parent
VERSION = re.search(r'AssemblyVersion\("(\d+\.\d+\.\d+)\.0"\)', (SOURCE/'Vela.cs').read_text(encoding='utf-8'))[1]
UPGRADE = uuid.UUID("820fbc46-ccd2-491d-950c-ea3c6c54ea85")
PRODUCT = str(uuid.uuid5(UPGRADE, VERSION)).upper()
WIX = "http://schemas.microsoft.com/wix/2006/wi"
add = ET.SubElement

def setup_art(out):
    """Render the header at 3x so the linework stays sharp at high DPI."""
    rng=random.Random(137)
    scene=['''<svg xmlns="http://www.w3.org/2000/svg" width="1740" height="690" viewBox="0 0 580 230">
      <defs>
       <radialGradient id="sky" cx="48%" cy="35%" r="66%">
        <stop stop-color="#382951"/><stop offset="1" stop-color="#17161c"/>
       </radialGradient>
       <linearGradient id="silk" x2="1" y2="0">
        <stop stop-color="#9474ec"/><stop offset=".18" stop-color="#e3c2ff"/>
        <stop offset=".49" stop-color="#a680fe" stop-opacity=".38"/>
        <stop offset=".8" stop-color="#c5a1ff"/><stop offset="1" stop-color="#a282ff"/>
       </linearGradient>
       <linearGradient id="veil" x2="0" y2="1">
        <stop offset=".59" stop-color="#17161c" stop-opacity="0"/>
        <stop offset="1" stop-color="#17161c"/>
       </linearGradient>
      </defs>
      <rect width="580" height="230" fill="url(#sky)"/>''']
    for i in range(110):
        x,y=rng.uniform(0,580),rng.uniform(0,210)
        if 160<x<420 and 45<y<156:continue
        scene.append(f'<circle cx="{x}" cy="{y}" r="{rng.uniform(.35,1)}" fill="#eedfff" opacity="{rng.uniform(.2,.8)}"/>')
    for x,y,r in [(119,59,3),(441,92,3.8),(388,36,2),(77,126,2)]:
        scene.append(f'<path transform="translate({x} {y}) scale({r})" fill="#e2cdfb" d="M0 -1Q0 0 1 0Q0 0 0 1Q0 0 -1 0Q0 0 0 -1"/>')
    for i in range(62):
        t=i/61
        path=f'M-15 {76+110*t} C140 {94+132*t} 158 {290-73*t} 339 {202-18*t} S489 {75+158*t} 600 {62+80*t}'
        scene.append(f'<path d="{path}" stroke="url(#silk)" fill="none" stroke-width=".76" opacity="{.12+.6*(1-t)**4}"/>')
    for i in range(36):
        t=i/35
        path=f'M-10 {168-50*t} C77 {104+12*t} 166 {207+43*t} 280 {212+3*t} S470 {201-134*t} 596 {106+75*t}'
        scene.append(f'<path d="{path}" stroke="url(#silk)" fill="none" stroke-width=".65" opacity="{.11+.28*(1-t)**3}"/>')
    scene.append('<rect width="580" height="230" fill="url(#veil)"/></svg>')
    (out/'Sky.png').write_bytes(resvg_py.svg_to_bytes(svg_string=''.join(scene),skip_system_fonts=True))
    (out/'Mark.png').write_bytes(resvg_py.svg_to_bytes(svg_string=(SOURCE/'home/mark.svg').read_text(encoding='utf-8'),width=240,height=240,skip_system_fonts=True))

def bootstrap(out,stage):
    setup_art(out)
    net=Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319'
    size=math.ceil(sum(f.stat().st_size for f in stage.rglob('*') if f.is_file())/1048576)
    (out/'Package.cs').write_text('''[assembly:System.Reflection.AssemblyVersion("%s.0")]
internal static class Package {
    internal const string Version="%s", Product="{%s}";
    internal const int Size=%d;
}'''%(VERSION,VERSION,PRODUCT,size),encoding='utf-8')
    base=f'Vela-Setup-{VERSION}-x64'
    refs=['/r:'+str(net/'WPF'/(lib+'.dll')) for lib in ('PresentationCore','PresentationFramework','WindowsBase')]
    subprocess.run([net/'csc.exe','/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',
        '/out:'+base+'.exe','/win32icon:'+str(SOURCE/'Vela.ico'),'/win32manifest:'+str(SOURCE/'Setup.manifest'),
        '/r:System.Xaml.dll','/r:System.Windows.Forms.dll',*refs,
        '/resource:'+base+'.msi,Vela.msi','/resource:'+str(SOURCE/'Setup.xaml')+',Setup.xaml',
        '/resource:Sky.png,Sky.png','/resource:Mark.png,Mark.png',SOURCE/'Setup.cs','Package.cs'],cwd=out,check=True)

def artwork(out):
    svg = (SOURCE / "home/mark.svg").read_text(encoding="utf-8")
    mark = svg.split(">", 1)[1].rsplit("</svg>", 1)[0]
    def bitmap(name, width, height, body):
        drawing = f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}">' + body + '</svg>'
        buf = resvg_py.svg_to_bytes(svg_string=drawing, skip_system_fonts=True)
        Image.open(io.BytesIO(buf)).convert("RGB").save(out / (name + ".bmp"))
    lines = ''.join(f'<path d="M-20 {338+i*7} C90 {292+i*10} 205 {580-i*3} 344 {427+i*4}" stroke="#c6a9ff" opacity=".14" fill="none"/>' for i in range(26))
    bitmap('dialog',986,624,'<rect width="986" height="624" fill="white"/>'
        '<rect width="328" height="624" fill="#17151d"/>'+lines+
        '<rect x="328" width="658" height="624" fill="white"/>'
        '<g transform="translate(92 122) scale(2.25)">'+mark+'</g>')
    bitmap('banner',986,116,'<rect width="986" height="116" fill="white"/>'
        '<g transform="translate(878 18) scale(1.25)">'+mark+'</g>')

def prepare(core, stage):
    # Never package an installed tree. Only copy source assets and Mozilla core.
    dest=stage/'source'
    dest.mkdir(parents=True)
    for file in SOURCE.iterdir():
        if file.is_file() and (file.name=='UpdateKey.xml' or file.suffix in {'.py','.c','.cs','.css','.js','.mjs','.ps1','.ico','.xaml','.xhtml','.manifest'}):
            shutil.copyfile(file,dest/file.name)
    for folder in ('home','symbols'):
        (dest/folder).mkdir()
        for file in (SOURCE/folder).iterdir():
            if file.suffix in {'.css','.html','.svg','.txt'}:
                shutil.copyfile(file,dest/folder/file.name)
    for file in ('Update.cmd','README.txt'):
        shutil.copyfile(SOURCE.parent/file,stage/file)
    subprocess.run([sys.executable,dest/'build.py',core],check=True)
    ini=(stage/'engine/browser/application.ini').read_text(encoding='utf-8')
    version=re.search(r'^Version=(.+)$',ini,re.M)[1]
    revision=re.search(r'^SourceStamp=(.+)$',ini,re.M)[1]
    repo=re.search(r'^SourceRepository=(.+)$',ini,re.M)[1]
    (stage/'NOTICE.txt').write_text(f"""Vela {VERSION} for Windows x64
Independent browser based on Mozilla Firefox {version}. Not a Mozilla release.
Mozilla source at the revision used by this build: {repo}/rev/{revision}
Release source archive: https://archive.mozilla.org/pub/firefox/releases/{version}/source/
Mozilla Public License 2.0: https://www.mozilla.org/MPL/2.0/
Open about:license for component notices and license texts.
Modifications to Mozilla files are available under MPL 2.0. See source/build.py
and the accompanying source files for the changes and build instructions.
Material Symbols by Google: see source/symbols/LICENSE.txt (Apache 2.0).
""",encoding="utf-8")
    for f in stage.rglob('*'):
        if f.is_symlink() or f.name.lower() in {'profile','profiles','storage','__pycache__','logins.json','prefs.js','key4.db'} or f.suffix in {'.sqlite','.jsonlz4','.lnk','.pyc'}:
            raise RuntimeError(f'Unexpected payload: {f.relative_to(stage)}')

def manifest(stage, out):
    wx=ET.Element('Wix',xmlns=WIX)
    product=add(wx,'Product',Id=PRODUCT,Name="Vela",Language="1049",Codepage="1251",
                Version=VERSION,Manufacturer="Vela",UpgradeCode=str(UPGRADE).upper())
    add(product,'Package',InstallerVersion='500',Compressed='yes',InstallScope='perUser',
        InstallPrivileges='limited',SummaryCodepage='1251',Description='Vela для Windows x64')
    add(product,'MajorUpgrade',Schedule='afterInstallInitialize',
        DowngradeErrorMessage='Уже установлена более новая версия Vela.')
    add(product,'MediaTemplate',EmbedCab='yes',CompressionLevel='mszip')
    add(product,'Icon',Id='Vela.exe',SourceFile=str(stage/'source/Vela.ico'))
    add(product,'Property',Id='ARPPRODUCTICON',Value='Vela.exe')
    add(product,'Property',Id='WIXUI_INSTALLDIR',Value='INSTALLFOLDER')
    destination=add(product,'Property',Id='INSTALLFOLDER',Secure='yes')
    add(destination,'RegistrySearch',Id='VelaInstallPath',Root='HKCU',Win64='yes',
        Key=r'Software\Vela\Installer',Name='InstallPath',Type='raw')
    add(product,'Property',Id='MSIRESTARTMANAGERCONTROL',Value='DisableShutdown')
    # Windows Installer can report build 9600 on Windows 10/11.
    osver=add(product,'Property',Id='VELA_WINDOWS_MAJOR')
    add(osver,'RegistrySearch',Id='WindowsMajorVersion',Root='HKLM',Win64='yes',
        Key=r'SOFTWARE\Microsoft\Windows NT\CurrentVersion',Name='CurrentMajorVersionNumber',Type='raw')
    add(product,'Condition',Message='Для Vela требуется 64-разрядная Windows 10 или новее.').text=(
        'Installed OR (VersionNT64 AND (VELA_WINDOWS_MAJOR = "#10" OR WindowsBuild >= 10240))')
    root=add(product,'Directory',Id='TARGETDIR',Name='SourceDir')
    local=add(root,'Directory',Id='LocalAppDataFolder')
    folder=add(local,'Directory',Id='INSTALLFOLDER',Name='Vela Browser')
    feature=add(product,'Feature',Id='Main',Title='Vela',Level='1',Absent='disallow')
    links=add(product,'Feature',Id='Links',Title='Ярлыки Vela',Level='1')
    def component(parent, feature, key):
        guid=uuid.uuid5(UPGRADE,key)
        cid='C'+guid.hex
        comp=add(parent,'Component',Id=cid,Guid=str(guid).upper(),Win64='yes')
        add(comp,'RegistryValue',Root='HKCU',Key=r'Software\Vela\Installer',Name=cid,
            Type='integer',Value='1',KeyPath='yes')
        add(feature,'ComponentRef',Id=cid)
        return comp
    files=[]
    def walk(path, node):
        comp=component(node,feature,path.relative_to(stage).as_posix())
        if path==stage:
            add(comp,'RegistryValue',Root='HKCU',Key=r'Software\Vela\Installer',
                Name='InstallPath',Type='string',Value='[INSTALLFOLDER]')
        add(comp,'RemoveFolder',Id='R'+node.get('Id'),On='uninstall')
        for entry in sorted(path.iterdir()):
            key=entry.relative_to(stage).as_posix()
            uid=uuid.uuid5(UPGRADE,key).hex
            if entry.is_dir():
                walk(entry,add(node,'Directory',Id='D'+uid,Name=entry.name))
            else:
                add(comp,'File',Id='Launcher' if key=='Vela.exe' else 'F'+uid,
                    Source=str(entry),Name=entry.name)
                files.append(key)
    walk(stage,folder)
    for loc in ('DesktopFolder','ProgramMenuFolder'):
        comp=component(add(root,'Directory',Id=loc),links if loc=='DesktopFolder' else feature,loc)
        link=add(comp,'Shortcut',Id='Vela'+loc,Name='Vela',Target='[INSTALLFOLDER]Vela.exe',
                 WorkingDirectory='INSTALLFOLDER',Icon='Vela.exe',IconIndex='0',Description='Vela')
        add(link,'ShortcutProperty',Key='System.AppUserModel.ID',Value='Vela.Browser.Desktop')
    ui=add(product,'UI')
    add(ui,'UIRef',Id='WixUI_InstallDir')
    for dlg,button,target in [('WelcomeDlg','Next','InstallDirDlg'),('InstallDirDlg','Back','WelcomeDlg')]:
        add(ui,'Publish',Dialog=dlg,Control=button,Event='NewDialog',Value=target,Order='10').text='NOT Installed'
    for name,file in [('WixUIDialogBmp','dialog.bmp'),('WixUIBannerBmp','banner.bmp')]:
        add(product,'WixVariable',Id=name,Value=str(out/file))
    ET.ElementTree(wx).write(out/'Vela.wxs',encoding='utf-8',xml_declaration=True)
    (out/'files.txt').write_text('\n'.join(files),encoding='utf-8')

def main():
    core,wix,out=[Path(s).resolve() for s in sys.argv[1:]]
    out.mkdir(parents=True,exist_ok=True)
    stage=Path(tempfile.mkdtemp(prefix='release-',dir=out))
    print(stage,flush=True)
    prepare(core, stage)
    artwork(out)
    manifest(stage,out)
    subprocess.run([wix/'candle.exe','-nologo','-arch','x64','Vela.wxs'],cwd=out,check=True)
    subprocess.run([wix/'light.exe','-nologo','-ext','WixUIExtension','-cultures:ru-ru',
        '-spdb','-out',f'Vela-Setup-{VERSION}-x64.msi','Vela.wixobj'],cwd=out,check=True)
    bootstrap(out,stage)
    print('ProductCode: {'+PRODUCT+'}')

if __name__=='__main__':main()
