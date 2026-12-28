using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// A Win32 window region has no alpha. Keep fully covered pixels in Gecko
// and composite only fractional coverage in four small click-through DIBs.
sealed class Edges : IDisposable {
    [DllImport("gdi32.dll")] static extern IntPtr ExtCreateRegion(IntPtr transform,int size,[In] int[] data);
    public static IntPtr Solid(int left,int top,int right,int bottom,int r) {
        int n=r*2+1;
        var a=new int[8+n*4];
        a[0]=32;a[1]=1;a[2]=n;a[3]=16*n;
        a[4]=left;a[5]=top;a[6]=right;a[7]=bottom;
        int p=8;
        for(int i=0;i<n;i++) {
            int y=i<=r?top+i:bottom-(2*r+1-i);
            int d=Math.Abs(i-r);
            int cut=r-(int)Math.Floor(Math.Sqrt(r*r-d*d));
            a[p++]=left+cut;a[p++]=y;a[p++]=right-cut;a[p++]=i==r?bottom-r:y+1;
        }
        return ExtCreateRegion(IntPtr.Zero,a.Length*4,a);
    }
    public static int Opacity(int x,int y,int r) {
        int u=r-x,v=r-y;
        if(u*u+v*v<=r*r || (u-1)*(u-1)+(v-1)*(v-1)>=r*r)return 0;
        // Integrate the circle across the pixel with 32 subpixel samples.
        double area=0;
        for(int i=0;i<32;i++){
            double dy=v-(i+.5)/32;
            area+=Math.Min(1,Math.Max(0,Math.Sqrt(r*r-dy*dy)-(u-1)));
        }
        return (int)Math.Round(255*area/32);
    }
    sealed class Arc : NativeWindow, IDisposable {
        [StructLayout(LayoutKind.Sequential)] struct XY {
            public int x,y;
            public XY(int a,int b){x=a;y=b;}
        }
        [StructLayout(LayoutKind.Sequential,Pack=1)] struct Blend {public byte op,flags,alpha,format;}
        [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr source);
        [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
        [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc,IntPtr obj);
        [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc,int[] info,uint usage,out IntPtr pixels,IntPtr section,uint offset);
        [DllImport("user32.dll",SetLastError=true)] static extern bool UpdateLayeredWindow(IntPtr h,IntPtr dest,ref XY pos,ref XY size,IntPtr src,ref XY origin,uint color,ref Blend blend,uint flags);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr order,int x,int y,int width,int height,uint flags);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
        [StructLayout(LayoutKind.Sequential)] struct Bounds {public int left,top,right,bottom;}
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Bounds rect);
        [DllImport("user32.dll")] static extern IntPtr BeginDeferWindowPos(int count);
        [DllImport("user32.dll")] static extern IntPtr DeferWindowPos(IntPtr batch,IntPtr h,IntPtr order,int x,int y,int w,int height,uint flags);
        [DllImport("user32.dll")] static extern bool EndDeferWindowPos(IntPtr batch);
        int px=int.MinValue,py=int.MinValue,radius;
        byte opacity;
        // An owned popup can be hidden or moved independently of Gecko.
        // Check the actual surface before reusing its cached coordinates.
        public bool IsAligned() {
            Bounds bounds;
            return Handle!=IntPtr.Zero && IsWindowVisible(Handle) && GetWindowRect(Handle,out bounds)
                && bounds.left==px && bounds.top==py
                && bounds.right-px==radius && bounds.bottom-py==radius;
        }
        public Arc(IntPtr parent,int r,int corner,int x,int y,byte alpha) {
            var cp=new CreateParams {
                Parent=parent,ClassName=null,Caption="",
                Style=unchecked((int)0x88000000), // popup, disabled
                ExStyle=0x080800A0, // no activate, layered, tool window, click-through
                X=x,Y=y,Width=r,Height=r
            };
            CreateHandle(cp);
            Draw(r,corner,x,y,alpha);
        }
        public void Draw(int r,int corner,int x,int y,byte alpha) {
            if(radius==r && opacity==alpha){MoveTo(x,y);return;}
            var info=new int[11];
            info[0]=40;info[1]=r;info[2]=-r;info[3]=(32<<16)|1;
            var raw=CornerPixels(r,corner);
            IntPtr dc=CreateCompatibleDC(IntPtr.Zero),bits;
            IntPtr bitmap=CreateDIBSection(dc,info,0,out bits,IntPtr.Zero,0);
            if(bitmap==IntPtr.Zero){DeleteDC(dc);Dispose();return;}
            IntPtr old=SelectObject(dc,bitmap);
            try {
                Marshal.Copy(raw,0,bits,r*r);
                var pos=new XY(x,y);var size=new XY(r,r);var origin=new XY(0,0);
                var blend=new Blend{alpha=alpha,format=1};
                if(!UpdateLayeredWindow(Handle,IntPtr.Zero,ref pos,ref size,dc,ref origin,0,ref blend,2)){
                    Dispose();return;
                }
                // UpdateLayeredWindow already applied the new position. Only
                // the first frame needs SWP_SHOWWINDOW.
                if(radius==0)MoveTo(x,y);
                else {px=x;py=y;}
                radius=r;
                opacity=alpha;
            } finally {SelectObject(dc,old);DeleteObject(bitmap);DeleteDC(dc);}
        }
        // All four arcs have the same coverage. Rasterize the shared edge
        // once per radius and reuse the buffers across animation frames.
        [ThreadStatic] static int[][] pixels;
        [ThreadStatic] static int pixelRadius;
        static int[] CornerPixels(int r,int corner) {
            if(pixelRadius==r)return pixels[corner];
            int count=r*r;
            if(pixels==null || pixels[0].Length<count)
                pixels=new[]{new int[count],new int[count],new int[count],new int[count]};
            else foreach(var image in pixels)Array.Clear(image,0,count);
            for(int j=0;j<r;j++)for(int i=0;i<r;i++){
                int a=Opacity(i,j,r);
                if(a==0)continue;
                int color=(a<<24)|(((20*a+127)/255)<<16)|(((19*a+127)/255)<<8)|((23*a+127)/255);
                int index=j*r+i,mirror=j*r+r-1-i;
                pixels[0][index]=pixels[1][mirror]=pixels[2][count-1-mirror]=pixels[3][count-1-index]=color;
            }
            pixelRadius=r;
            return pixels[corner];
        }
        public void MoveTo(int x,int y) {
            if(Handle==IntPtr.Zero || (px==x&&py==y))return;
            if(SetWindowPos(Handle,IntPtr.Zero,x,y,0,0,0x55)) {px=x;py=y;}
        }
        // Move all four alpha surfaces in one transaction. Repaint their
        // bitmaps only when the radius changes, e.g. on very small windows.
        public static bool MoveTogether(Arc[] arcs,int x,int y,int right,int bottom,int r,byte alpha) {
            int count=0;
            for(int i=0;i<4;i++) {
                var a=arcs[i];
                if(a==null || a.Handle==IntPtr.Zero || a.radius!=r || a.opacity!=alpha)return false;
                if(a.px!=((i&1)==0?x:right-r) || a.py!=((i&2)==0?y:bottom-r))count++;
            }
            if(count==0)return true;
            IntPtr batch=BeginDeferWindowPos(count);
            if(batch==IntPtr.Zero)return false;
            for(int i=0;i<4;i++) {
                int left=(i&1)==0?x:right-r,top=(i&2)==0?y:bottom-r;
                var a=arcs[i];
                if(a.px==left && a.py==top)continue;
                batch=DeferWindowPos(batch,a.Handle,IntPtr.Zero,left,top,0,0,0x215);
                if(batch==IntPtr.Zero)return false;
            }
            if(!EndDeferWindowPos(batch))return false;
            for(int i=0;i<4;i++) {
                arcs[i].px=(i&1)==0?x:right-r;
                arcs[i].py=(i&2)==0?y:bottom-r;
            }
            return true;
        }
        public static void HideTogether(Arc[] arcs) {
            // Retire the entire outline before destroying any individual HWND.
            const uint hide=0x297; // HIDEWINDOW, no move/size/z-order/activate
            IntPtr batch=BeginDeferWindowPos(arcs.Length);
            foreach(var arc in arcs) {
                if(batch==IntPtr.Zero)break;
                if(arc!=null && arc.Handle!=IntPtr.Zero)
                    batch=DeferWindowPos(batch,arc.Handle,IntPtr.Zero,0,0,0,0,hide);
            }
            if(batch!=IntPtr.Zero && EndDeferWindowPos(batch))return;
            foreach(var arc in arcs)if(arc!=null && arc.Handle!=IntPtr.Zero)
                SetWindowPos(arc.Handle,IntPtr.Zero,0,0,0,0,hide);
        }
        public void Dispose(){if(Handle!=IntPtr.Zero)DestroyHandle();}
    }
    // The rounded client mask cuts off the Windows sizing border. Only the
    // outer few pixels accept input here. The grip stays at its original
    // position while captured, so mouse deltas never depend on repaint timing.
    sealed class ResizeBorder : NativeWindow, IDisposable {
        [DllImport("gdi32.dll")] static extern int CombineRgn(IntPtr dest,IntPtr outer,IntPtr inner,int mode);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
        [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr hwnd,IntPtr region,bool repaint);
        [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h,uint key,byte alpha,uint flags);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int command);
        [StructLayout(LayoutKind.Sequential)] struct Rect { public int left,top,right,bottom; }
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect r);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
        [DllImport("user32.dll")] static extern bool RedrawWindow(IntPtr h,IntPtr rect,IntPtr region,uint flags);
        [DllImport("user32.dll")] static extern IntPtr SetCapture(IntPtr h);
        [DllImport("user32.dll")] static extern IntPtr GetCapture();
        [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] static extern bool ReleaseCapture();
        [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
        [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr h,int msg,IntPtr w,ref Limits limits,uint flags,uint timeout,out IntPtr result);
        [StructLayout(LayoutKind.Sequential)] struct Limits {
            public int reservedX,reservedY,maxX,maxY,posX,posY,minW,minH,maxW,maxH;
        }
        [DllImport("user32.dll")] static extern int GetMessagePos();
        [DllImport("dwmapi.dll")] static extern int DwmFlush();
        [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr hwnd,int message,IntPtr wp,IntPtr lp);
        const int ResizeFrame=0x8000+0x372;
        readonly Stopwatch clock=new Stopwatch();
        bool framePending,settling;
        Axis sizeX,sizeY;
        // Ease each pointer delta once. The edge can keep moving at constant
        // speed during a drag and finish the same curve after button-up.
        sealed class Axis {
            const double Duration=125; // ms
            struct Delta {public double time;public int pixels;}
            readonly Queue<Delta> pending=new Queue<Delta>();
            int position;
            public int target {get;private set;}
            public Axis(int initial){position=target=initial;}
            public void Aim(int value,double now) {
                if(value==target)return;
                if(Math.Sign(value-position)!=Math.Sign(target-position)) {
                    pending.Clear();
                    target=position;
                }
                if(value!=target)pending.Enqueue(new Delta {time=now,pixels=value-target});
                target=value;
            }
            // Material 3 standard, matching --v-standard in motion.css.
            static double Ease(double time) {
                double lo=0,hi=1;
                for(int i=0;i<16;i++) {
                    double t=(lo+hi)*.5;
                    double x=.6*t*(1-t)*(1-t)+t*t*t;
                    if(x<time)lo=t;else hi=t;
                }
                double u=(lo+hi)*.5;
                return u*u*(3-2*u);
            }
            public int Step(double now) {
                while(pending.Count>0 && now-pending.Peek().time>=Duration)pending.Dequeue();
                double next=target;
                foreach(var d in pending)next-=d.pixels*(1-Ease((now-d.time)/Duration));
                // A reversal must never take the edge past the pointer.
                int pixel=(int)Math.Round(next);
                position=target>position?Math.Min(target,Math.Max(position,pixel))
                                        :Math.Max(target,Math.Min(position,pixel));
                if(position==target)pending.Clear();
                return position;
            }
        }
        readonly IntPtr owner;
        int left,top;
        readonly int width,height,corner,maxRadius;
        readonly Edges edges;
        readonly Action finish;
        public bool Sizing {get;private set;}
        Rect start;
        int lastWidth,lastHeight,dragHit;
        Limits limits;
        int downX,downY;
        Timer watch;
        public ResizeBorder(IntPtr parent,int x,int y,int w,int h,int r,int dpi,Edges edges,Action done) {
            owner=parent;left=x;top=y;width=w;height=h;
            this.edges=edges;finish=done;maxRadius=68*dpi/96;
            int grip=Math.Min(r/2,Math.Max(1,(7*dpi+48)/96));
            corner=Math.Max(grip*2,3*r/4);
            IntPtr outer=Solid(0,0,w,h,r);
            IntPtr inner=Solid(grip,grip,w-grip,h-grip,r-grip);
            try {
                if(outer==IntPtr.Zero || inner==IntPtr.Zero || CombineRgn(outer,outer,inner,4)==0)return;
                CreateHandle(new CreateParams {
                    Parent=parent,Caption="",Style=unchecked((int)0x80000000),
                    ExStyle=0x08080080, // no activate, layered, tool window
                    X=x,Y=y,Width=w,Height=h
                });
                if(SetWindowRgn(Handle,outer,false)==0){Dispose();return;}
                outer=IntPtr.Zero; // Windows owns the region.
                // Alpha zero would make even the thin region click-through.
                if(!SetLayeredWindowAttributes(Handle,0,1,2)){Dispose();return;}
                ShowWindow(Handle,4); // SW_SHOWNOACTIVATE
            } finally {
                if(outer!=IntPtr.Zero)DeleteObject(outer);
                if(inner!=IntPtr.Zero)DeleteObject(inner);
            }
        }
        public bool Place(int x,int y,int w,int h) {
            if(Handle==IntPtr.Zero || w!=width || h!=height)return false;
            if(x==left && y==top)return true;
            if(!SetWindowPos(Handle,IntPtr.Zero,x,y,0,0,0x215))return false;
            left=x;top=y;
            return true;
        }
        int HitTest(int pos) {
            int x=(short)pos-left,y=(pos>>16)-top;
            bool west=x<corner,east=x>=width-corner;
            if(y<corner)return west?13:east?14:12; // HTTOPLEFT, HTTOPRIGHT, HTTOP
            if(y>=height-corner)return west?16:east?17:15;
            return west?10:11;
        }
        int ExtraWidth {get{return start.right-start.left-width;}}
        int ExtraHeight {get{return start.bottom-start.top-height;}}
        // SetWindowRgn and SetWindowPos are separate calls into Gecko. While
        // its origin moves, cover the common interior in screen coordinates.
        // This surface stays behind Gecko and never contains any page pixels.
        sealed class Backing : NativeWindow, IDisposable {
            [DllImport("user32.dll")] static extern int FillRect(IntPtr dc,ref Rect rect,IntPtr brush);
            [DllImport("gdi32.dll")] static extern IntPtr CreateSolidBrush(uint color);
            readonly IntPtr brush;
            int left,top,right,bottom;
            bool shown;
            public Backing() {
                CreateHandle(new CreateParams {
                    Caption="",Style=unchecked((int)0x88000000),ExStyle=0x080800A0,
                    Width=1,Height=1
                });
                brush=CreateSolidBrush(0x171314); // COLORREF for #141317
                SetLayeredWindowAttributes(Handle,0,255,2);
            }
            protected override void WndProc(ref Message msg) {
                if(msg.Msg==0x14 && brush!=IntPtr.Zero) { // WM_ERASEBKGND
                    var bounds=new Rect {right=right-left,bottom=bottom-top};
                    FillRect(msg.WParam,ref bounds,brush);
                    msg.Result=new IntPtr(1);
                    return;
                }
                base.WndProc(ref msg);
            }
            public void Cover(IntPtr owner,int x,int y,int w,int h,int radius,bool west,bool north) {
                // Grow in blocks so most frames only change one local region.
                if(!shown || x<left || y<top || x+w>right || y+h>bottom) {
                    int bw=(w+255)&~255,bh=(h+255)&~255;
                    left=west?x+w-bw:x;top=north?y+h-bh:y;
                    right=left+bw;bottom=top+bh;
                    shown=false;
                    if(!SetWindowPos(Handle,owner,left,top,bw,bh,0x290))return;
                }
                IntPtr region=Solid(x-left,y-top,x-left+w,y-top+h,radius);
                if(region==IntPtr.Zero)return;
                if(SetWindowRgn(Handle,region,shown)==0){DeleteObject(region);return;}
                if(!shown) {
                    shown=SetWindowPos(Handle,owner,0,0,0,0,0x253);
                    RedrawWindow(Handle,IntPtr.Zero,IntPtr.Zero,0x105);
                }
            }
            public void Dispose(){
                if(Handle!=IntPtr.Zero)DestroyHandle();
                if(brush!=IntPtr.Zero)DeleteObject(brush);
            }
        }
        Backing backing;
        void ClearBacking() {
            if(backing!=null){backing.Dispose();backing=null;}
        }
        bool changed;
        void BeginResize(int local) {
            if(Sizing || !GetWindowRect(owner,out start))return;
            downX=(short)local;downY=local>>16;
            dragHit=HitTest(((left+downX)&65535)|((top+downY)<<16));
            lastWidth=width;lastHeight=height;
            sizeX=new Axis(width);sizeY=new Axis(height);
            clock.Restart();
            settling=false;
            changed=false;
            Sizing=true;
            SetCapture(Handle);
            if(GetCapture()!=Handle){Sizing=false;return;}
            // Ask Gecko once, before the first movement. Keep the opposite
            // edge stationary even at the minimum tracking size.
            limits=new Limits {minW=2*corner+1,minH=2*corner+1,maxW=32767,maxH=32767};
            IntPtr result;
            SendMessageTimeoutW(owner,0x24,IntPtr.Zero,ref limits,2,100,out result);
            if(!Sizing)return;
            limits.minW=Math.Min(width,Math.Max(2*corner+1,limits.minW-ExtraWidth));
            limits.minH=Math.Min(height,Math.Max(2*corner+1,limits.minH-ExtraHeight));
            limits.maxW=Math.Max(width,limits.maxW-ExtraWidth);
            limits.maxH=Math.Max(height,limits.maxH-ExtraHeight);
            // The no-activate grip doesn't get keyboard focus. Only check
            // cancellation and missed button-up events during a physical drag.
            if(ButtonDown()) {
                watch=new Timer {Interval=16};
                watch.Tick+=CheckDrag;
                watch.Start();
            }
        }
        static bool ButtonDown() {
            return GetAsyncKeyState(SystemInformation.MouseButtonsSwapped?2:1)<0;
        }
        void CheckDrag(object sender,EventArgs args) {
            if(!Sizing || settling)return;
            if(GetAsyncKeyState(27)<0){EndResize(true);return;}
            var p=Cursor.Position;
            DragTo(p.X-left,p.Y-top);
            if(!ButtonDown())EndResize(false);
        }
        void StopCapture() {
            if(watch!=null){watch.Dispose();watch=null;}
            if(Handle!=IntPtr.Zero && GetCapture()==Handle)ReleaseCapture();
        }
        void CompleteResize() {
            Sizing=false;
            clock.Stop();
            ClearBacking();
            if(!changed)return;
            Dispose();
            finish();
        }
        void EndResize(bool cancel) {
            if(!Sizing || settling)return;
            settling=true;
            StopCapture();
            if(cancel)ApplySize(width,height);
            else if(lastWidth!=sizeX.target || lastHeight!=sizeY.target) {
                RequestFrame();
                return;
            }
            CompleteResize();
        }
        void RequestFrame() {
            if(framePending || !Sizing)return;
            framePending=true;
            IntPtr hwnd=Handle;
            // Wait off the UI thread. A burst of mouse messages updates just
            // the target while a single compositor frame is outstanding.
            System.Threading.ThreadPool.QueueUserWorkItem(delegate {
                if(DwmFlush()!=0)System.Threading.Thread.Sleep(8);
                PostMessageW(hwnd,ResizeFrame,IntPtr.Zero,IntPtr.Zero);
            });
        }
        void AnimateResize() {
            framePending=false;
            if(!Sizing)return;
            if(IsZoomed(owner) || IsIconic(owner)) {
                Sizing=false;
                StopCapture();
                CompleteResize();
                return;
            }
            double now=clock.Elapsed.TotalMilliseconds;
            int w=sizeX.Step(now),h=sizeY.Step(now);
            // Let the compositor wait overlap Gecko layout and region updates.
            if(w!=sizeX.target || h!=sizeY.target)RequestFrame();
            ApplySize(w,h);
            if(!Sizing)return;
            if(!framePending && settling)CompleteResize();
        }
        int CornerRadius(int w,int h) {
            return Math.Min(maxRadius,Math.Min((w+ExtraWidth)/9,(h+ExtraHeight)/6));
        }
        void Clip(int w,int h,bool repaint) {
            int x=left-start.left,y=top-start.top;
            int r=CornerRadius(w,h);
            if(r<2 || w<=2*r || h<=2*r)return;
            IntPtr mask=Solid(x,y,x+w,y+h,r);
            if(mask!=IntPtr.Zero && SetWindowRgn(owner,mask,repaint)==0)DeleteObject(mask);
        }
        void DragTo(int mouseX,int mouseY) {
            bool west=dragHit==10 || dragHit==13 || dragHit==16;
            bool north=dragHit>=12 && dragHit<=14;
            int dx=mouseX-downX,dy=mouseY-downY;
            bool east=dragHit==11 || dragHit==14 || dragHit==17;
            bool south=dragHit>=15;
            int w=width+(west?-dx:east?dx:0);
            int h=height+(north?-dy:south?dy:0);
            double now=clock.Elapsed.TotalMilliseconds;
            sizeX.Aim(Math.Max(limits.minW,Math.Min(limits.maxW,w)),now);
            sizeY.Aim(Math.Max(limits.minH,Math.Min(limits.maxH,h)),now);
            if(framePending || (lastWidth==sizeX.target && lastHeight==sizeY.target))return;
            RequestFrame();
        }
        void ApplySize(int w,int h) {
            if(w==lastWidth && h==lastHeight)return;
            bool west=dragHit==10 || dragHit==13 || dragHit==16;
            bool north=dragHit>=12 && dragHit<=14;
            int dx=west?width-w:0,dy=north?height-h:0;
            // Never expose the native frame, even between the two calls.
            int clipW=Math.Min(lastWidth,w),clipH=Math.Min(lastHeight,h);
            bool movingOrigin=west || north;
            if(movingOrigin) {
                if(backing==null)backing=new Backing();
                backing.Cover(owner,left+(west?width-clipW:0),top+(north?height-clipH:0),
                    clipW,clipH,Math.Max(CornerRadius(w,h),CornerRadius(lastWidth,lastHeight)),west,north);
            }
            if(clipW!=lastWidth || clipH!=lastHeight)Clip(clipW,clipH,false);
            // Defer repaint until the mask and the moving origin agree.
            const uint noRedraw=0x8;
            if(!SetWindowPos(owner,IntPtr.Zero,start.left+dx,start.top+dy,
                             w+ExtraWidth,h+ExtraHeight,0x314u | (movingOrigin?noRedraw:0u))) {
                Clip(lastWidth,lastHeight,true);
                return;
            }
            if(clipW!=w || clipH!=h)Clip(w,h,!movingOrigin);
            changed=true;
            lastWidth=w;lastHeight=h;
            // The captured input ring stays put.
            if(Handle!=IntPtr.Zero)
                edges.SyncArcs(owner,left+dx,top+dy,left+dx+w,top+dy+h,CornerRadius(w,h));
            if(movingOrigin)RedrawWindow(owner,IntPtr.Zero,IntPtr.Zero,0x81); // INVALIDATE | ALLCHILDREN
        }
        protected override void WndProc(ref Message msg) {
            if(msg.Msg==ResizeFrame){AnimateResize();return;}
            if(msg.Msg==0x84){msg.Result=new IntPtr(1);return;} // HTCLIENT
            if(msg.Msg==0x20) { // WM_SETCURSOR
                int hit=Sizing?dragHit:HitTest(GetMessagePos());
                Cursor.Current=hit==10||hit==11?Cursors.SizeWE:hit==12||hit==15?Cursors.SizeNS:
                    hit==13||hit==17?Cursors.SizeNWSE:Cursors.SizeNESW;
                msg.Result=new IntPtr(1);
                return;
            }
            if(msg.Msg==0x201){BeginResize(unchecked((int)msg.LParam.ToInt64()));return;}
            if(Sizing && !settling) {
                // Skip stale positions queued while Gecko was painting.
                if(msg.Msg==0x200 && watch!=null){CheckDrag(null,EventArgs.Empty);return;}
                if(msg.Msg==0x200 || msg.Msg==0x202) {
                    int local=unchecked((int)msg.LParam.ToInt64());
                    DragTo((short)local,local>>16);
                    if(msg.Msg==0x202)EndResize(false);
                    return;
                }
                if(msg.Msg==0x215){EndResize(false);return;} // WM_CAPTURECHANGED
                if(msg.Msg==0x1F || (msg.Msg==0x100 && msg.WParam.ToInt32()==27)){EndResize(true);return;}
            }
            base.WndProc(ref msg);
        }
        public void Dispose(){Sizing=false;StopCapture();ClearBacking();if(Handle!=IntPtr.Zero)DestroyHandle();}
    }
    ResizeBorder border;
    readonly Action finish;
    public Edges(Action done){finish=done;}
    public bool Sizing {get{return border!=null && border.Sizing;}}
    readonly Arc[] surfaces=new Arc[4];
    int gripRadius,gripDpi;
    int arcLeft,arcTop,arcRight,arcBottom,arcRadius;
    public void Translate(IntPtr h,int dx,int dy) {
        if(dx==0 && dy==0)return;
        SyncArcs(h,arcLeft+dx,arcTop+dy,arcRight+dx,arcBottom+dy,arcRadius);
    }
    public void Sync(IntPtr h,int x,int y,int right,int bottom,int r,int dpi,bool animating) {
        // The stationary corner can keep the same coordinates through a
        // resize. Repair just that layer on the regular settled frame pass.
        if(!animating) {
            for(int i=0;i<surfaces.Length;i++){
                var arc=surfaces[i];
                if(arc==null || arc.IsAligned())continue;
                arc.Dispose();
                surfaces[i]=null;
            }
        }
        if(border!=null && (animating || gripRadius!=r || gripDpi!=dpi || !border.Place(x,y,right-x,bottom-y))){
            border.Dispose();border=null;
        }
        if(!animating && (border==null||border.Handle==IntPtr.Zero)) {
            gripRadius=r;gripDpi=dpi;
            border=new ResizeBorder(h,x,y,right-x,bottom-y,r,dpi,this,finish);
        }
        // The anti-aliased contour lives in four owned windows. Windows
        // does not propagate the owner's fade to those surfaces.
        byte alpha;
        uint flags;
        if(!animating || !GetLayeredWindowAttributes(h,IntPtr.Zero,out alpha,out flags) || (flags&2)==0)
            alpha=255;
        SyncArcs(h,x,y,right,bottom,r,alpha);
    }
    [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr h,IntPtr key,out byte alpha,out uint flags);
    void SyncArcs(IntPtr h,int x,int y,int right,int bottom,int r,byte alpha=255) {
        arcLeft=x;arcTop=y;arcRight=right;arcBottom=bottom;arcRadius=r;
        if(Arc.MoveTogether(surfaces,x,y,right,bottom,r,alpha))return;
        for(int i=0;i<4;i++){
            int left=(i&1)==0?x:right-r,top=(i&2)==0?y:bottom-r;
            var arc=surfaces[i];
            if(arc==null || arc.Handle==IntPtr.Zero)surfaces[i]=new Arc(h,r,i,left,top,alpha);
            else arc.Draw(r,i,left,top,alpha);
        }
    }
    public void Dispose(){
        Arc.HideTogether(surfaces);
        ClearArcs();
        if(border!=null){border.Dispose();border=null;}
    }
    void ClearArcs(){
        for(int i=0;i<4;i++)if(surfaces[i]!=null){surfaces[i].Dispose();surfaces[i]=null;}
    }
}
