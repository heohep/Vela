using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Threading;

// Runs without elevation. All remote content is data, never a command or URL.
internal static class Update {
    const string Releases="https://github.com/heohep/Vela/releases/";
    const string Helper="VelaUpdate.exe";
    static readonly Version Installed=Assembly.GetExecutingAssembly().GetName().Version;
    static readonly string Here=AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    static readonly string Cache=Path.Combine(Environment.GetFolderPath(
        Environment.SpecialFolder.LocalApplicationData),"Vela","Updates",Installed.ToString(3));
    static readonly string Index=Path.Combine(Cache,"release.txt");
    static readonly string Package=Path.Combine(Cache,"release.zip");

    internal sealed class Release {
        internal Version Version;
        internal long Length;
        internal string Digest;
        internal static Release Parse(string text) {
            var fields=text.Split('\n');
            if(fields.Length!=2 || !Regex.IsMatch(fields[0],@"\AVela-x64 [0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5} [0-9]{1,9} [A-F0-9]{64}\z"))
                throw new InvalidDataException();
            using(var key=new RSACryptoServiceProvider(new CspParameters(24)))
            using(var reader=new StreamReader(Asset("UpdateKey.xml"))) {
                key.PersistKeyInCsp=false;
                key.FromXmlString(reader.ReadToEnd());
                if(!key.VerifyData(Encoding.ASCII.GetBytes(fields[0]),"SHA256",Convert.FromBase64String(fields[1])))
                    throw new InvalidDataException("Invalid update signature");
            }
            string[] parts=fields[0].Split(' ');
            return new Release {Version=new Version(parts[1]+".0"),Length=long.Parse(parts[2]),Digest=parts[3]};
        }
        internal bool Matches(Stream file) {
            if(file.Length!=Length)return false;
            file.Position=0;
            using(var hash=SHA256.Create()){
                string digest=BitConverter.ToString(hash.ComputeHash(file)).Replace("-","");
                file.Position=0;
                return digest==Digest;
            }
        }
        internal FileStream OpenVerified() {
            if(Version<=Installed)throw new InvalidDataException();
            FileStream file=File.OpenRead(Package);
            try {
                if(!Matches(file))throw new InvalidDataException();
                return file;
            } catch {file.Dispose();throw;}
        }
    }

    static Stream Asset(string name){return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);}
    static void Download(string suffix,Stream target,long limit) {
        var url=new Uri(Releases+suffix);
        for(int i=0;i<6;i++) {
            if(url.Scheme!="https" || !url.IsDefaultPort || (url.Host!="github.com" &&
               url.Host!="release-assets.githubusercontent.com" && url.Host!="objects.githubusercontent.com"))
                throw new InvalidDataException();
            var request=(HttpWebRequest)WebRequest.Create(url);
            request.UserAgent="Vela-Updater";
            request.AllowAutoRedirect=false;
            request.Timeout=30000;
            request.ReadWriteTimeout=30000;
            using(var response=(HttpWebResponse)request.GetResponse()) {
                if((int)response.StatusCode>=300 && (int)response.StatusCode<400) {
                    url=new Uri(url,response.Headers["Location"]);
                    continue;
                }
                if(response.StatusCode!=HttpStatusCode.OK || response.ContentLength>limit)throw new InvalidDataException();
                using(var stream=response.GetResponseStream()) {
                    byte[] buf=new byte[65536];
                    int n;
                    while((n=stream.Read(buf,0,buf.Length))>0) {
                        if((limit-=n)<0)throw new InvalidDataException();
                        target.Write(buf,0,n);
                    }
                }
                return;
            }
        }
        throw new InvalidDataException();
    }

    // Only 10 means "a complete verified update is ready".
    static int Check() {
        ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
        string text;
        using(var data=new MemoryStream()) {
            Download("latest/download/Vela-update.txt",data,4096);
            text=Encoding.ASCII.GetString(data.ToArray());
        }
        var release=Release.Parse(text);
        if(release.Version<=Installed)return 0;
        Directory.CreateDirectory(Cache);
        string version=release.Version.ToString(3);
        bool ready=false;
        if(File.Exists(Package))using(var file=File.OpenRead(Package))ready=release.Matches(file);
        if(!ready) {
            var part=Package+".part";
            try {
                using(var file=new FileStream(part,FileMode.Create,FileAccess.ReadWrite,FileShare.None)) {
                    Download("download/v"+version+"/Vela-"+version+"-x64.zip",file,release.Length);
                    if(!release.Matches(file))throw new InvalidDataException();
                }
                File.Delete(Package);
                File.Move(part,Package);
            } finally {File.Delete(part);}
        }
        File.WriteAllText(Index,text,Encoding.ASCII);
        return 10;
    }

    static void ValidateRoot(string root) {
        if(Directory.Exists(Path.Combine(root,".git")) || File.Exists(Path.Combine(root,".git")) ||
           !File.Exists(Path.Combine(root,"engine","browser","application.ini")) ||
           AssemblyName.GetAssemblyName(Path.Combine(root,"Vela.exe")).Version!=Installed)
            throw new InvalidDataException();
    }
    static void Prepare(string token) {
        ValidateRoot(Here);
        var release=Release.Parse(File.ReadAllText(Index));
        using(release.OpenVerified()){}
        if(new DriveInfo(Path.GetPathRoot(Here)).AvailableFreeSpace<600L*1024*1024)
            throw new IOException("Недостаточно места для обновления");
        var work=Path.Combine(Here,".vela-update-"+Guid.ParseExact(token,"N").ToString("N"));
        if(Directory.Exists(work))throw new IOException();
        Directory.CreateDirectory(work);
        File.Copy(Path.Combine(Here,Helper),Path.Combine(work,Helper));
    }

    internal static string Relative(string name) {
        if(!name.StartsWith("Vela/",StringComparison.Ordinal))throw new InvalidDataException();
        string path=name.Substring(5);
        if(!path.StartsWith("engine/",StringComparison.Ordinal) && !path.StartsWith("source/",StringComparison.Ordinal)
           && path!="Vela.exe" && path!=Helper && path!="Update.cmd" && path!="README.txt" && path!="NOTICE.txt")
            throw new InvalidDataException();
        foreach(var part in path.Split('/')) {
            if(part.Length==0 || part.EndsWith(".") || part.EndsWith(" ") ||
                part.IndexOfAny(Path.GetInvalidFileNameChars())!=-1)throw new InvalidDataException();
        }
        return path.Replace('/','\\');
    }
    static List<string> Extract(Stream file,string stage,Version version,Action<double> report) {
        var files=new List<string>();
        var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using(var archive=new ZipArchive(file,ZipArchiveMode.Read,true)) {
            long remaining=1024L*1024*1024;
            if(archive.Entries.Count>6000)throw new InvalidDataException();
            foreach(var entry in archive.Entries) {
                var name=Relative(entry.FullName);
                if(!names.Add(name) || (remaining-=entry.Length)<0)throw new InvalidDataException();
                var path=Path.Combine(stage,name);
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                using(var input=entry.Open())
                using(var output=File.Open(path,FileMode.CreateNew,FileAccess.Write)) {
                    input.CopyTo(output);
                    if(output.Length!=entry.Length)throw new InvalidDataException();
                }
                files.Add(name);
                report(10+60.0*file.Position/file.Length);
            }
        }
        foreach(string name in new[]{"Vela.exe",Helper,@"engine\firefox.exe",@"engine\browser\application.ini",@"engine\browser\omni.ja"})
            if(!names.Contains(name))throw new InvalidDataException();
        foreach(string name in new[]{"Vela.exe",Helper})
            if(AssemblyName.GetAssemblyName(Path.Combine(stage,name)).Version!=version)throw new InvalidDataException();
        files.Remove("Vela.exe");
        files.Add("Vela.exe");
        return files;
    }

    // Only replace files explicitly listed in the signed distribution. Move on the
    // same volume so that rollback doesn't require another full copy of the engine.
    internal static void ReplaceFiles(string root,string stage,string backup,List<string> files,Action<double> report) {
        var moved=new List<string>();
        try {
            foreach(var name in files) {
                var destination=Path.Combine(root,name);
                var dir=Path.GetDirectoryName(destination);
                while(dir!=root) {
                    if(dir==null || (Directory.Exists(dir) && (File.GetAttributes(dir)&FileAttributes.ReparsePoint)!=0))
                        throw new IOException("Unexpected installation path");
                    dir=Path.GetDirectoryName(dir);
                }
                Directory.CreateDirectory(Path.GetDirectoryName(destination));
                if(File.Exists(destination)) {
                    var previous=Path.Combine(backup,name);
                    Directory.CreateDirectory(Path.GetDirectoryName(previous));
                    File.Move(destination,previous);
                }
                moved.Add(name);
                File.Move(Path.Combine(stage,name),destination);
                report(70+29.0*moved.Count/files.Count);
            }
        } catch {
            moved.Reverse();
            foreach(var name in moved) {
                var destination=Path.Combine(root,name);
                var previous=Path.Combine(backup,name);
                if(!File.Exists(Path.Combine(stage,name)))File.Move(destination,Path.Combine(stage,name));
                if(File.Exists(previous))File.Move(previous,destination);
            }
            throw;
        }
    }

    static void WaitForExit(string root,int pid) {
        try {
            using(var owner=Process.GetProcessById(pid)) {
                if(!String.Equals(owner.MainModule.FileName,Path.Combine(root,"engine","firefox.exe"),StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                if(!owner.WaitForExit(90000))throw new TimeoutException();
            }
        } catch(ArgumentException) {} // Already exited.
          catch(InvalidOperationException) {}
        for(int i=0;i<450;i++) {
            bool busy=false;
            foreach(string name in new[]{"Vela","firefox"}) {
                foreach(var proc in Process.GetProcessesByName(name))using(proc) {
                    try {
                        var exe=Path.Combine(root,name=="Vela"?"Vela.exe":@"engine\firefox.exe");
                        if(String.Equals(proc.MainModule.FileName,exe,StringComparison.OrdinalIgnoreCase))
                            busy=true;
                    } catch(System.ComponentModel.Win32Exception){} catch(InvalidOperationException){}
                }
            }
            if(!busy)return;
            Thread.Sleep(100);
        }
        throw new TimeoutException();
    }

    static void TryCleanup(Action cleanup) {
        try {cleanup();} catch(IOException){} catch(UnauthorizedAccessException){}
    }
    static void Restart(string root,bool updated) {
        var info=new ProcessStartInfo(Path.Combine(root,"Vela.exe")){UseShellExecute=false,WorkingDirectory=root};
        if(updated)info.EnvironmentVariables["VELA_UPDATED"]="1";
        info.EnvironmentVariables["VELA_CLEANUP"]=Path.GetFileName(Here);
        Process.Start(info).Dispose();
    }
    static int Apply(int pid) {
        if(!Regex.IsMatch(Path.GetFileName(Here),@"^\.vela-update-[a-f0-9]{32}$") || pid<=0)return 1;
        string root=Directory.GetParent(Here).FullName;
        ValidateRoot(root);
        var stage=Path.Combine(Here,"next");
        var backup=Path.Combine(Here,"previous");
        if(Directory.Exists(stage)||Directory.Exists(backup))return 1;
        var app=new Application();
        Window win;
        using(var input=Asset("Update.xaml"))win=(Window)XamlReader.Load(input);
        var fill=(Border)win.FindName("Fill");
        ((TextBlock)win.FindName("Old")).Text=Installed.ToString(3);
        bool finished=false;
        int result=1;
        win.Closing+=(s,e)=>e.Cancel=!finished;
        var worker=new Thread(delegate() {
            bool stopped=false,updated=false;
            try {
                var release=Release.Parse(File.ReadAllText(Index));
                win.Dispatcher.Invoke(new Action(()=>((TextBlock)win.FindName("New")).Text=release.Version.ToString(3)));
                Action<double> report=value=>win.Dispatcher.BeginInvoke(new Action(()=>{
                    var animation=new System.Windows.Media.Animation.DoubleAnimation(value*1.6,TimeSpan.FromMilliseconds(130));
                    fill.BeginAnimation(FrameworkElement.WidthProperty,animation);
                }));
                using(var file=release.OpenVerified()) {
                    report(8);
                    var files=Extract(file,stage,release.Version,report);
                    WaitForExit(root,pid);
                    stopped=true;
                    ValidateRoot(root);
                    ReplaceFiles(root,stage,backup,files,report);
                    updated=true;
                }
                report(100);
                TryCleanup(()=>Directory.Delete(backup,true));
                TryCleanup(()=>File.Delete(Package));
                TryCleanup(()=>File.Delete(Index));
                Thread.Sleep(180);
                result=0;
            } catch(Exception error) {
                if(!stopped)try {WaitForExit(root,pid);stopped=true;}catch{}
                MessageBox.Show("Не удалось обновить Vela.\n"+error.Message,"Vela",MessageBoxButton.OK,MessageBoxImage.Warning);
            } finally {
                TryCleanup(()=>Directory.Delete(stage,true));
                if(stopped)try{Restart(root,updated);}catch(Exception ex){MessageBox.Show(ex.Message,"Vela");result=1;}
                win.Dispatcher.Invoke(new Action(()=>{finished=true;win.Close();}));
            }
        });
        win.ContentRendered+=(s,e)=>worker.Start();
        app.Run(win);
        return result;
    }

    [STAThread] static int Main(string[] args) {
        try {
            bool first;
            using(var guard=new Mutex(true,@"Local\Vela.ReleaseUpdater.v1",out first)) {
                if(!first)return 2;
                try {
                    if(args.Length==2 && args[0]=="--apply")return Apply(int.Parse(args[1]));
                    if(args.Length==2 && args[0]=="--prepare"){Prepare(args[1]);return 0;}
                    if(args.Length==1 && args[0]=="--check"){ValidateRoot(Here);return Check();}
                } finally {guard.ReleaseMutex();}
            }
        } catch(Exception ex){Debug.WriteLine(ex);}
        return 1;
    }
}
