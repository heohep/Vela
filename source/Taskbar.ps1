param([switch]$LoadOnly)
$ErrorActionPreference = 'Stop'
if (-not ('VelaShell' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
public static class VelaShell {
    [StructLayout(LayoutKind.Sequential, Pack=4)]
    struct Key { public Guid fmt; public uint id; }
    [StructLayout(LayoutKind.Explicit,Size=24)]
    struct Value { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr ptr; }
    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Store {
        void GetCount(out uint count);
        void GetAt(uint index,out Key key);
        void GetValue(ref Key key,out Value value);
        void SetValue(ref Key key,ref Value value);
        void Commit();
    }
    static Key id = new Key {fmt=new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),id=5};
    [DllImport("ole32.dll")] static extern int PropVariantClear(ref Value value);
    [DllImport("shell32.dll",PreserveSig=false)] static extern void SHGetPropertyStoreForWindow(IntPtr hwnd,ref Guid iid,out Store store);
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern void SHChangeNotify(int change,uint flags,string path,IntPtr other);
    public static string ReadWindow(IntPtr hwnd) {
        Guid iid=typeof(Store).GUID;
        Store store;
        SHGetPropertyStoreForWindow(hwnd,ref iid,out store);
        try {
            Value value;
            store.GetValue(ref id,out value);
            try {return value.vt==31 ? Marshal.PtrToStringUni(value.ptr) : "";}
            finally {PropVariantClear(ref value);}
        } finally {Marshal.FinalReleaseComObject(store);}
    }
    public static void SetShortcut(string path,string appId) {
        var link=(IPersistFile)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("00021401-0000-0000-C000-000000000046")));
        try {
            link.Load(path,2);
            var value=new Value {vt=31,ptr=Marshal.StringToCoTaskMemUni(appId)};
            try { ((Store)link).SetValue(ref id,ref value); }
            finally {PropVariantClear(ref value);}
            link.Save(path,true);
        } finally {Marshal.FinalReleaseComObject(link);}
        SHChangeNotify(0x2000,0x1005,path,IntPtr.Zero);
    }
}
'@
}
if ($LoadOnly) { return }
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..").Path
$exe = (Resolve-Path -LiteralPath "$root\Vela.exe").Path
$shell = New-Object -ComObject WScript.Shell
$programs = [Environment]::GetFolderPath('Programs')
$pins = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
function Set-VelaShortcut([string]$Path, [bool]$Private) {
    $link = $shell.CreateShortcut($Path)
    if ((Test-Path -LiteralPath $Path) -and $link.TargetPath -notin @($exe,"$root\engine\firefox.exe","$root\engine\private_browsing.exe")) { return }
    $link.TargetPath = $exe
    $link.WorkingDirectory = $root
    $link.IconLocation = "$exe,0"
    $link.Description = 'Vela'
    $link.Arguments = if ($Private) { '--private-window' } else { '' }
    $link.Save()
    $id = if ($Private) { 'Vela.Browser.Desktop.Private' } else { 'Vela.Browser.Desktop' }
    [VelaShell]::SetShortcut($Path,$id)
}
Set-VelaShortcut (Join-Path $programs 'Vela.lnk') $false
foreach ($dir in @($programs,$pins,[Environment]::GetFolderPath('Desktop'))) {
    foreach ($item in (Get-ChildItem -LiteralPath $dir -Filter '*.lnk' -File -ErrorAction SilentlyContinue)) {
        $link=$shell.CreateShortcut($item.FullName)
        if ($link.TargetPath -eq $exe -and $link.Arguments -in @('','--private-window')) {
            Set-VelaShortcut $item.FullName ($link.Arguments -eq '--private-window')
        }
    }
}
