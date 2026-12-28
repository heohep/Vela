using System;
using System.IO;
using System.Windows.Forms;
using System.Reflection;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Text;
using System.Threading;
[assembly:AssemblyTitle("Vela")]
[assembly:AssemblyProduct("Vela Browser")]
[assembly:AssemblyVersion("0.1.7.0")]
static class Vela {
    // Each frame controller observes only its own engine path. Two installs
    // must not prevent one another from acquiring the controller.
    static string FrameLock(string exe) {
        using(var sha=System.Security.Cryptography.SHA256.Create()) {
            byte[] path=Encoding.UTF8.GetBytes(Path.GetFullPath(exe).ToUpperInvariant());
            return @"Local\Vela.WindowFrame."+BitConverter.ToString(sha.ComputeHash(path));
        }
    }

    static bool AcquireFrame(Mutex guard,bool recovery) {
        try {
            // Gecko's bootstrap process may exit before the window appears.
            // Only a window missing its frame requests the longer handoff.
            return guard.WaitOne(recovery?4000:0);
        } catch(AbandonedMutexException) {return true;}
    }
    static void CleanupUpdater(string root) {
        string folder=Environment.GetEnvironmentVariable("VELA_CLEANUP");
        Environment.SetEnvironmentVariable("VELA_CLEANUP",null);
        if(folder==null || !System.Text.RegularExpressions.Regex.IsMatch(folder,@"\A\.vela-update-[a-f0-9]{32}\z"))return;
        ThreadPool.QueueUserWorkItem(delegate {
            string path=Path.Combine(root,folder);
            for(int i=0;i<10;i++) {
                Thread.Sleep(500);
                try {
                    if(!Directory.Exists(path)||(File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)return;
                    File.Delete(Path.Combine(path,"VelaUpdate.exe"));
                    Directory.Delete(path,false);
                    return;
                } catch(IOException){} catch(UnauthorizedAccessException){}
            }
        });
    }
    [STAThread]
    static void Main(string[] args) {
        try {
            SetCurrentProcessExplicitAppUserModelID(args.Length==1 && args[0]=="--private-window"
                ? "Vela.Browser.Desktop.Private" : "Vela.Browser.Desktop");
            try {
                if(!SetProcessDpiAwarenessContext(new IntPtr(-4)))SetProcessDpiAwarenessContext(new IntPtr(-3));
            } catch(EntryPointNotFoundException) {SetProcessDPIAware();}
            string root=AppDomain.CurrentDomain.BaseDirectory;
            CleanupUpdater(root);
            string engine=Path.Combine(root,"engine");
            string ini=Path.Combine(engine,"browser","application.ini");
            string exe=Path.Combine(engine,"firefox.exe");
            if(!File.Exists(ini)||!File.Exists(exe)) throw new FileNotFoundException("Нет файлов движка в папке engine.");
            string data=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Vela","Profile");
            Directory.CreateDirectory(data);
            string options="-app \""+ini+"\" -profile \""+data+"\"";
            string stamp=Path.Combine(data,"vela-ui-version");
            string revision=File.GetLastWriteTimeUtc(Path.Combine(engine,"browser","omni.ja")).Ticks.ToString();
            bool refresh=!File.Exists(stamp)||File.ReadAllText(stamp)!=revision;
            if(refresh)options+=" -purgecaches";
            if(args.Length==1 && args[0]=="--private-window")options+=" -private-window";
            else if(args.Length>0) {
                Uri page;
                if(Uri.TryCreate(args[0],UriKind.Absolute,out page) && (page.Scheme=="http"||page.Scheme=="https"))
                    options+=" -url \""+page.AbsoluteUri.Replace("\"","%22")+"\"";
            }
            bool frameOnly=args.Length==1 && args[0]=="--frame-only";
            var start=new ProcessStartInfo(exe,options){WorkingDirectory=engine,UseShellExecute=false};
            start.EnvironmentVariables["VELA_LAUNCHER"]=exe;
            using (Process child = frameOnly?null:Process.Start(start)) {
                if(child!=null && refresh)File.WriteAllText(stamp,revision);
                using(var guard=new Mutex(false,FrameLock(exe))) {
                    if(!AcquireFrame(guard,frameOnly))return;
                    try { new WindowFrame(exe).Run(); }
                    finally { guard.ReleaseMutex(); }
                }
            }
        } catch(Exception error) {MessageBox.Show(error.Message,"Vela", MessageBoxButtons.OK,MessageBoxIcon.Error);}
    }
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
}

// Keep the window region in sync with Vela's own top-level Gecko windows.
// The signed Gecko executables are left intact. No changes to the desktop theme.
sealed class WindowFrame {
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int left,top,right,bottom; }
    delegate bool Visit(IntPtr hwnd,IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit,IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern IntPtr GetPropW(IntPtr hwnd,string property);
    [DllImport("user32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern bool SetPropW(IntPtr hwnd,string property,IntPtr data);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int width,int height,uint flags);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out int processId);
    [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr hwnd,int index);
    [DllImport("user32.dll")] static extern int SetWindowLongW(IntPtr hwnd,int index,int value);
    const int GWL_STYLE=-16, WS_CAPTION=0x00C00000, WS_THICKFRAME=0x00040000;
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd,StringBuilder name,int length);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr handle);
    [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr hwnd,IntPtr region,bool repaint);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h,int attribute,ref int value,int length);
    [DllImport("user32.dll")] static extern int GetWindowRgn(IntPtr hwnd,IntPtr region);
    [DllImport("user32.dll")] static extern int GetWindowRgnBox(IntPtr hwnd,out Rect box);
    [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int x1,int y1,int x2,int y2);
    [DllImport("gdi32.dll")] static extern bool PtInRegion(IntPtr region,int x,int y);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd,out Rect rect);
    [StructLayout(LayoutKind.Sequential)] struct Point {public int x,y;}
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd,ref Point point);
    static void SetFrameValue(IntPtr h,int attribute,int value) {
        DwmSetWindowAttribute(h,attribute,ref value,4);
    }
    static void RemoveSystemFrame(IntPtr h) {
        // The system shadow is rectangular even with a rounded window region.
        // Disable the non-client pass before installing the first mask, while
        // the window is still hidden. The client remains composited by DWM.
        SetFrameValue(h,38,1);   // DWMSBT_NONE
        SetFrameValue(h,34,-2);  // DWMWA_COLOR_NONE
        SetFrameValue(h,33,1);   // DWMWCP_DONOTROUND
        SetFrameValue(h,2,1);    // DWMNCRP_DISABLED
        SetFrameValue(h,3,1);    // Vela owns the transition, not DWM.
    }
    static bool HasCurve(IntPtr h,int w,int height,int radius) {
        IntPtr mask=CreateRectRgn(0,0,1,1);
        if(mask==IntPtr.Zero)return true;
        try {
            int kind=GetWindowRgn(h,mask);
            int d=radius/5;
            return kind==3 && !PtInRegion(mask,d,d) && !PtInRegion(mask,w-1-d,d)
                && !PtInRegion(mask,d,height-1-d) && !PtInRegion(mask,w-1-d,height-1-d)
                && PtInRegion(mask,w/2,height/2);
        } finally {DeleteObject(mask);}
    }
    readonly string engine;
    readonly Dictionary<IntPtr,string> sizes=new Dictionary<IntPtr,string>();
    // Keep ownership across hide/show and fullscreen, but never inherit it
    // when the OS recycles an HWND for a different dialog.
    const string CustomFrame="Vela.CustomFrame";
    const string FrameOwner="Vela.FrameOwner";
    readonly IntPtr controller;
    readonly Dictionary<IntPtr,Edges> edges=new Dictionary<IntPtr,Edges>();
    // The mask moves with Gecko. Translate the four fractional edges by
    // the same delta without rebuilding the region during a native move.
    readonly Dictionary<IntPtr,Rect> moving=new Dictionary<IntPtr,Rect>();
    readonly Stopwatch clock=Stopwatch.StartNew();
    // The browser reports the inset in ten-thousandths on its own animation
    // frames. Only change the clip, never resize the browser's viewport.
    const uint FrameEvent=0x01A7;
    const int FrameClosing=401;
    // 1001..11000 carries the remaining fraction of a normal-to-screen
    // transition. The final zero releases the temporary window region.
    const int ExpandBase=1000;
    readonly Dictionary<IntPtr,Rect> normalBounds=new Dictionary<IntPtr,Rect>();
    readonly HashSet<IntPtr> closing=new HashSet<IntPtr>();
    sealed class Reveal {
        public int inset;
        public int remaining;
        public long expires;
    }
    readonly Dictionary<IntPtr,Reveal> reveals=new Dictionary<IntPtr,Reveal>();
    void ClearEdges(IntPtr h){
        Edges e;
        if(edges.TryGetValue(h,out e)){edges.Remove(h);e.Dispose();}
    }
    void AlignEdges(IntPtr h,int x,int y,int right,int bottom,int radius,int dpi,bool animating) {
        if(closing.Contains(h) || !IsWindowVisible(h))return;
        Edges e;
        if(!edges.TryGetValue(h,out e))edges[h]=e=new Edges(delegate {
            if(updating)return;
            updating=true;
            try {UpdateFrame(h);} finally {updating=false;}
        });
        e.Sync(h,x,y,right,bottom,radius,dpi,animating || moving.ContainsKey(h));
    }
    readonly HashSet<IntPtr> current=new HashSet<IntPtr>();
    readonly StringBuilder name=new StringBuilder(128);
    // One launcher can serve more than one top-level Vela process. Scope both
    // frame ownership and location events to the exact engine executable.
    readonly Dictionary<int,Process> owners=new Dictionary<int,Process>();
    readonly HashSet<int> visiblePids=new HashSet<int>();
    bool OwnsProcess(int pid) {
        Process owner;
        try {
            if(owners.TryGetValue(pid,out owner)) {
                if(!owner.HasExited)return true;
                ReleaseProcess(pid);
            }
            owner=Process.GetProcessById(pid);
            try {
                if(!String.Equals(owner.MainModule.FileName,engine,StringComparison.OrdinalIgnoreCase))return false;
                owners.Add(pid,owner);
                owner=null;
                return true;
            } finally {if(owner!=null)owner.Dispose();}
        } catch(ArgumentException) {return false;}
          catch(InvalidOperationException) {return false;}
          catch(System.ComponentModel.Win32Exception) {return false;}
    }
    public WindowFrame(string enginePath){
        engine=enginePath;
        using(var self=Process.GetCurrentProcess())controller=new IntPtr(self.Id);
    }
    bool VisitWindow(IntPtr h,IntPtr data) {return UpdateFrame(h);}
    // Gecko reserves its own resize margins even after the system frame is
    // removed. Align the actual client area with the correct monitor rectangle.
    void FitScreen(IntPtr h,Rect outer,bool fullscreen) {
        if(outer.left==-32000 && outer.top==-32000)return;
        Rect client;
        Point origin=new Point();
        if(!GetClientRect(h,out client) || !ClientToScreen(h,ref origin))return;
        int w=outer.right-outer.left,height=outer.bottom-outer.top;
        int dx=origin.x-outer.left,dy=origin.y-outer.top;
        if(dx<0 || dy<0 || client.right<=0 || client.bottom<=0 ||
           w-client.right<dx || height-client.bottom<dy ||
           w-client.right>128 || height-client.bottom>128)return;
        var monitor=Screen.FromHandle(h);
        var area=fullscreen?monitor.Bounds:monitor.WorkingArea;
        // The zoom flag can precede the move. A smaller outer rectangle
        // still has the restored window's margins, not the zoomed ones.
        if(!fullscreen && (w<area.Width || height<area.Height))return;
        if(origin.x==area.Left && origin.y==area.Top &&
           client.right==area.Width && client.bottom==area.Height)return;
        // F11 keeps WS_MAXIMIZE set. A location notification can precede
        // the new ScreenMode, while the client already fits the other mode.
        // Never send that client back to its previous size.
        var other=fullscreen?monitor.WorkingArea:monitor.Bounds;
        if(origin.x==other.Left && origin.y==other.Top &&
           client.right==other.Width && client.bottom==other.Height &&
           (fullscreen ? dx>0 || dy>0 : dx==0 && dy==0))return;
        int x=area.Left-dx,y=area.Top-dy;
        int width=area.Width+w-client.right, size=area.Height+height-client.bottom;
        // A restore can start between the bounds query and this async request.
        // Never enqueue a screen-sized resize against a normal window.
        Rect now;
        if(!IsZoomed(h) || IsIconic(h) || !GetWindowRect(h,out now) ||
           now.left!=outer.left || now.top!=outer.top || now.right!=outer.right || now.bottom!=outer.bottom ||
           GetPropW(h,"Vela.ScreenMode").ToInt64()!=(fullscreen?4:1))return;
        const uint noZOrder=4,noActivate=16,noOwnerZOrder=512,asyncPos=0x4000;
        SetWindowPos(h,IntPtr.Zero,x,y,width,size,noZOrder|noActivate|noOwnerZOrder|asyncPos);
    }
    // Keep the native region aligned with the live chrome layout.
    bool ExpandFrame(IntPtr h,Rect outer) {
        Reveal reveal;
        Rect from,client;
        Point origin=new Point();
        if(!reveals.TryGetValue(h,out reveal) || reveal.remaining==0 ||
           clock.ElapsedMilliseconds>=reveal.expires || !normalBounds.TryGetValue(h,out from) ||
           !GetClientRect(h,out client) || !ClientToScreen(h,ref origin))return false;
        int w=client.right,height=client.bottom;
        if(w<100 || height<100 || origin.x==-32000 || origin.y==-32000)return true;
        // The browser thread has already anchored the old region. Do not
        // rewrite it while Windows and Gecko are still negotiating the size.
        if(reveal.remaining==10000 && GetPropW(h,"Vela.Anchor")!=IntPtr.Zero &&
           GetWindowRgnBox(h,out client)==3 &&
           Math.Abs(outer.left+client.left-from.left)<=1 && Math.Abs(outer.top+client.top-from.top)<=1 &&
           Math.Abs(outer.left+client.right-from.right)<=1 && Math.Abs(outer.top+client.bottom-from.bottom)<=1)return true;
        Rect now;
        if(!GetWindowRect(h,out now) || now.left!=outer.left || now.top!=outer.top ||
           now.right!=outer.right || now.bottom!=outer.bottom)return true;
        double t=reveal.remaining/10000.0;
        int x=origin.x-outer.left,y=origin.y-outer.top;
        int left=x+(int)Math.Round(t*Math.Max(0,from.left-origin.x));
        int top=y+(int)Math.Round(t*Math.Max(0,from.top-origin.y));
        int right=x+w-(int)Math.Round(t*Math.Max(0,origin.x+w-from.right));
        int bottom=y+height-(int)Math.Round(t*Math.Max(0,origin.y+height-from.bottom));
        if(right-left<64 || bottom-top<64)return false;
        int dpi=96;
        try {dpi=Math.Max(1,(int)GetDpiForWindow(h));}catch(EntryPointNotFoundException){}
        // Same contour as --vela-edge in frame.css. Keep the corners
        // rounded through the fast part of the spring, then flatten them.
        double edge=t*(2-t);
        int radius=(int)Math.Round(edge*Math.Min(68*dpi/96,Math.Min((from.right-from.left)/9,(from.bottom-from.top)/6)));
        radius=Math.Min(radius,Math.Min(right-left,bottom-top)/2-1);
        string key="expand:"+left+","+top+","+right+","+bottom+","+radius;
        string previous;
        if(sizes.TryGetValue(h,out previous) && previous==key && GetWindowRgnBox(h,out client)!=0 &&
           client.left==left && client.top==top && client.right==right && client.bottom==bottom)return true;
        IntPtr shape=radius>0 ? Edges.Solid(left,top,right,bottom,radius) : CreateRectRgn(left,top,right,bottom);
        if(shape==IntPtr.Zero)return false;
        if(SetWindowRgn(h,shape,false)==0){DeleteObject(shape);return false;}
        sizes[h]=key;
        if(radius>1)AlignEdges(h,outer.left+left,outer.top+top,outer.left+right,outer.top+bottom,radius,dpi,true);
        else ClearEdges(h);
        return true;
    }
    bool UpdateFrame(IntPtr h,bool motionTick=false) {
        int pid; GetWindowThreadProcessId(h,out pid);
        if(GetClassName(h,name,128)==0 || name.ToString()!="MozillaWindowClass")return true;
        // Gecko publishes the starting inset before showing a browser window.
        // Never touch other hidden Mozilla windows or the engine's helpers.
        long startInset=GetPropW(h,"Vela.InitialInset").ToInt64();
        bool preparing=startInset>0 && startInset<=400;
        if(!preparing && !IsWindowVisible(h))return true;
        if(pid==0 || !OwnsProcess(pid))return true;
        visiblePids.Add(pid);
        if(current.Add(h) && GetPropW(h,FrameOwner)!=controller)
            SetPropW(h,FrameOwner,controller);
        if(closing.Contains(h) || IsIconic(h)){ClearEdges(h);return true;}
        Edges live;
        if(edges.TryGetValue(h,out live) && live.Sizing)return true;
        Rect r;
        if(!GetWindowRect(h,out r))return true;
        int w=r.right-r.left, height=r.bottom-r.top;
        if(w<=0||height<=0)return true;
        // A position-only change already carries the mask with it. Avoid
        // querying DWM, the client and the GDI region on every mouse sample.
        Rect previous;
        if(live!=null && moving.TryGetValue(h,out previous) &&
           previous.right-previous.left==w && previous.bottom-previous.top==height && !IsZoomed(h)) {
            live.Translate(h,r.left-previous.left,r.top-previous.top);
            moving[h]=r;
            return true;
        }
        int style=GetWindowLongW(h,GWL_STYLE);
        // A restored chrome window can start out borderless. The explicit
        // marker distinguishes it from tooltips and native Gecko dialogs.
        bool framed=(style&WS_THICKFRAME)!=0 || GetPropW(h,CustomFrame)!=IntPtr.Zero ||
                    GetPropW(h,"Vela.BrowserWindow")!=IntPtr.Zero;
        var screen=Screen.FromHandle(h).Bounds;
        bool full=r.left<=screen.Left && r.top<=screen.Top && r.right>=screen.Right && r.bottom>=screen.Bottom;
        const long maximizedMode=1,fullscreenMode=4; // Gecko windowState
        long mode=GetPropW(h,"Vela.ScreenMode").ToInt64();
        bool zoomed=IsZoomed(h);
        // WS_MAXIMIZE switches before the corresponding position change.
        // Do not queue a mask for the old origin during that interval.
        if((zoomed && mode==3 && !full) || (!zoomed && mode==maximizedMode && !full))return true;
        if(full||zoomed||mode==fullscreenMode||!framed) {
            // F11 from a normal window is already borderless. Never issue an
            // async resize there: it could overwrite Gecko's restored bounds.
            if(!motionTick && framed && zoomed && (mode==maximizedMode || mode==fullscreenMode))
                FitScreen(h,r,mode==fullscreenMode);
            // Windows can resize before Gecko dispatches sizemodechange.
            // Preserve the last visible rectangle until the first animation
            // sample arrives, instead of briefly revealing the whole screen.
            string prior;
            if(!motionTick && (zoomed || full) && framed && normalBounds.ContainsKey(h) &&
               sizes.TryGetValue(h,out prior) && !prior.StartsWith("expand:") &&
               !reveals.ContainsKey(h) && GetPropW(h,"Vela.ScreenMotion")!=IntPtr.Zero)
                reveals[h]=new Reveal {remaining=10000,expires=clock.ElapsedMilliseconds+1800};
            if(framed && (zoomed || full || mode==fullscreenMode) && ExpandFrame(h,r))return true;
            ClearEdges(h);
            if(sizes.Remove(h)) SetWindowRgn(h,IntPtr.Zero,true);
            return true;
        }
        int dpi=96;
        try {dpi=Math.Max(1,(int)GetDpiForWindow(h));}catch(EntryPointNotFoundException) {}
        int radius=Math.Min(68*dpi/96,Math.Min(w/9,height/6));
        Rect client;
        Point start=new Point();
        int x=0,y=0,right=w,bottom=height;
        if(GetClientRect(h,out client) && ClientToScreen(h,ref start)) {
            Rect now;
            if(!GetWindowRect(h,out now)||now.left!=r.left||now.top!=r.top||now.right!=r.right||now.bottom!=r.bottom)return true;
            int maxFrame=16*dpi/96;
            // A real OS title bar must stay intact on dialogs without Gecko
            // window controls. Do not cut halfway through its caption.
            if(start.y-r.top>maxFrame) {
                ClearEdges(h);
                if(sizes.Remove(h)) SetWindowRgn(h,IntPtr.Zero,true);
                return true;
            }
            x=Math.Min(maxFrame,Math.Max(0,start.x-r.left));
            y=Math.Max(0,start.y-r.top);
            right=Math.Min(w,Math.Max(w-maxFrame,start.x-r.left+client.right));
            bottom=Math.Min(height,Math.Max(height-maxFrame,start.y-r.top+client.bottom));
        }
        // Clip any non-client pixels outside the real Gecko client area.
        y=Math.Max(1,y);
        if(mode==3 && !full && w>100 && height>100)
            normalBounds[h]=new Rect {left=r.left+x,top=r.top+y,right=r.left+right,bottom=r.top+bottom};
        Reveal reveal;
        bool animating=reveals.TryGetValue(h,out reveal) && reveal.remaining==0;
        if(preparing && !animating && !moving.ContainsKey(h)){
            reveal=new Reveal{inset=(int)startInset,expires=clock.ElapsedMilliseconds+350};
            animating=true;
        }
        if(animating) {
            if(clock.ElapsedMilliseconds<reveal.expires && !moving.ContainsKey(h)) {
                int dx=((right-x)*reveal.inset+5000)/10000;
                int dy=((bottom-y)*reveal.inset+5000)/10000;
                x+=dx;right-=dx;y+=dy;bottom-=dy;
            } else {
                reveals.Remove(h);
                animating=false;
            }
        }
        string key=w+"x"+height+"@"+radius+" ("+x+","+y+","+right+","+bottom+")";
        string last;
        if(radius<2||right-x<radius*2+1||bottom-y<radius*2+1)return true;
        // The input ring owns resizing. Remove both sources of non-client
        // painting, including the native sizing border beneath the mask.
        int systemFrame=style & (WS_CAPTION|WS_THICKFRAME);
        if(sizes.TryGetValue(h,out last)&&last==key&&systemFrame==0&&HasCurve(h,w,height,radius)){
            if(moving.ContainsKey(h))moving[h]=r;
            AlignEdges(h,r.left+x,r.top+y,r.left+right,r.top+bottom,radius,dpi,animating);
            return true;
        }
        // A normal resize only changes the region, not the DWM policy.
        if(last==null)RemoveSystemFrame(h);
        if(systemFrame!=0 && SetPropW(h,CustomFrame,new IntPtr(1)))
            SetWindowLongW(h,GWL_STYLE,style & ~systemFrame);
        IntPtr shape=Edges.Solid(x,y,right,bottom,radius);
        if(shape!=IntPtr.Zero) {
            // Gecko already paints every reveal frame. A synchronous extra
            // repaint here would delay the four corner overlays by a frame.
            if(SetWindowRgn(h,shape,!animating)==0)DeleteObject(shape);
            else {
                sizes[h]=key;
                if(moving.ContainsKey(h))moving[h]=r;
                AlignEdges(h,r.left+x,r.top+y,r.left+right,r.top+bottom,radius,dpi,animating);
            }
        }
        return true;
    }
    delegate void LocationCallback(IntPtr hook,uint type,IntPtr h,int obj,int child,uint tid,uint time);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint first,uint last,IntPtr module,LocationCallback callback,int pid,int thread,uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    readonly Stopwatch empty=Stopwatch.StartNew();
    bool opened,updating;
    sealed class Hooks {
        public IntPtr location,movement,frame,lifecycle;
    }
    readonly Dictionary<int,Hooks> listeners=new Dictionary<int,Hooks>();
    LocationCallback callback;
    void OnLocation(IntPtr hook,uint type,IntPtr h,int obj,int child,uint thread,uint time){
        if(!current.Contains(h))return;
        // Also cover non-animated closes, popups and shutdown from another window.
        if(type>=0x8001 && type<=0x8003) {
            if(obj!=0 || child!=0 || type==0x8002)return; // Ignore SHOW.
            if(type==0x8001){current.Remove(h);sizes.Remove(h);normalBounds.Remove(h);} // DESTROY
            closing.Remove(h);
            reveals.Remove(h);
            moving.Remove(h);
            ClearEdges(h);
            return;
        }
        if(type==FrameEvent) {
            if(obj==0 && child==FrameClosing){
                closing.Add(h);
                reveals.Remove(h);
                moving.Remove(h);
                ClearEdges(h);
                return;
            }
            if(obj==0 && child==0)closing.Remove(h); // Close cancelled.
            bool expand=child>ExpandBase && child<=ExpandBase+10000;
            if(updating || obj!=0 || child<0 || (child>400 && !expand))return;
            // A close can start before Windows has sent MOVESIZEEND.
            if(child>0)moving.Remove(h);
            if(child==0)reveals.Remove(h);
            else if(expand){
                // Multiple WinEvents can queue during one paint. Sample the
                // latest position once instead of presenting stale frames.
                long latest=GetPropW(h,"Vela.FrameSample").ToInt64()-1;
                if(latest>ExpandBase && latest<=ExpandBase+10000)child=(int)latest;
                Reveal last;
                if(reveals.TryGetValue(h,out last) && last.remaining==child-ExpandBase &&
                   last.expires>clock.ElapsedMilliseconds)return;
                reveals[h]=new Reveal {remaining=child-ExpandBase,expires=clock.ElapsedMilliseconds+2000};
            }
            else reveals[h]=new Reveal {inset=child,expires=clock.ElapsedMilliseconds+350};
            updating=true;
            try{UpdateFrame(h,true);}finally{updating=false;}
            return;
        }
        if(type==0x000A) { // EVENT_SYSTEM_MOVESIZESTART
            reveals.Remove(h);
            moving[h]=new Rect();
        }
        bool settled=type==0x000B; // EVENT_SYSTEM_MOVESIZEEND
        if(settled)moving.Remove(h);
        if(updating || (!settled && (obj!=0||child!=0)))return;
        updating=true;
        try{UpdateFrame(h);}finally{updating=false;}
    }
    void ReleaseProcess(int pid) {
        Hooks hooks;
        if(listeners.TryGetValue(pid,out hooks)) {
            if(hooks.location!=IntPtr.Zero)UnhookWinEvent(hooks.location);
            if(hooks.movement!=IntPtr.Zero)UnhookWinEvent(hooks.movement);
            if(hooks.frame!=IntPtr.Zero)UnhookWinEvent(hooks.frame);
            if(hooks.lifecycle!=IntPtr.Zero)UnhookWinEvent(hooks.lifecycle);
            listeners.Remove(pid);
        }
        owners[pid].Dispose();
        owners.Remove(pid);
    }
    void Listen(int pid) {
        Hooks hooks;
        if(!listeners.TryGetValue(pid,out hooks))listeners[pid]=hooks=new Hooks();
        if(hooks.location==IntPtr.Zero)
            hooks.location=SetWinEventHook(0x800B,0x800B,IntPtr.Zero,callback,pid,0,0);
        if(hooks.movement==IntPtr.Zero)
            hooks.movement=SetWinEventHook(0x000A,0x000B,IntPtr.Zero,callback,pid,0,0);
        if(hooks.frame==IntPtr.Zero)
            hooks.frame=SetWinEventHook(FrameEvent,FrameEvent,IntPtr.Zero,callback,pid,0,0);
        if(hooks.lifecycle==IntPtr.Zero)
            hooks.lifecycle=SetWinEventHook(0x8001,0x8003,IntPtr.Zero,callback,pid,0,0);
    }
    void RefreshFrames() {
        if(updating)return;
        updating=true;
        try {
            current.Clear();
            visiblePids.Clear();
            EnumWindows(VisitWindow,IntPtr.Zero);
            foreach(int pid in new List<int>(owners.Keys))if(!visiblePids.Contains(pid))ReleaseProcess(pid);
            foreach(int pid in visiblePids)Listen(pid);
            closing.IntersectWith(current);
            foreach(var h in new List<IntPtr>(normalBounds.Keys))if(!current.Contains(h))normalBounds.Remove(h);
            foreach(var h in new List<IntPtr>(sizes.Keys))if(!current.Contains(h)){ClearEdges(h);sizes.Remove(h);}
            foreach(var h in new List<IntPtr>(moving.Keys))if(!current.Contains(h))moving.Remove(h);
            foreach(var h in new List<IntPtr>(reveals.Keys))if(!current.Contains(h))reveals.Remove(h);
            if(current.Count>0) {
                empty.Restart();opened=true;
            } else {
                sizes.Clear();
                if(empty.ElapsedMilliseconds>(opened?2600:35000))Application.ExitThread();
            }
        } finally {updating=false;}
    }
    public void Run() {
        callback=OnLocation;
        using(var timer=new System.Windows.Forms.Timer{Interval=16}) {
            timer.Tick+=delegate{
                RefreshFrames();
                timer.Interval=current.Count>0?140:16;
            };
            timer.Start();
            try {Application.Run();}
            finally {
                foreach(int pid in new List<int>(owners.Keys))ReleaseProcess(pid);
                foreach(var e in edges.Values)e.Dispose();
            }
        }
    }
}
