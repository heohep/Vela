using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// Also handle snap, DPI changes and programmatic moves outside a sizing loop.
sealed class EdgePlacement {
    int left,top,right,bottom,radius;
    long since;
    public bool Ready(int x,int y,int x2,int y2,int r,long now,bool settled=false) {
        if(left!=x||top!=y||right!=x2||bottom!=y2||radius!=r) {
            left=x;top=y;right=x2;bottom=y2;radius=r;since=now;
        }
        if(settled)since=now-110;
        return now-since>=110;
    }
}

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
        int px=int.MinValue,py=int.MinValue;
        public Arc(IntPtr parent,int r,int corner,int x,int y) {
            var cp=new CreateParams {
                Parent=parent,ClassName=null,Caption="",
                Style=unchecked((int)0x88000000), // popup, disabled
                ExStyle=0x080800A0, // no activate, layered, tool window, click-through
                X=x,Y=y,Width=r,Height=r
            };
            CreateHandle(cp);
            var info=new int[11];
            info[0]=40;info[1]=r;info[2]=-r;info[3]=(32<<16)|1;
            var raw=new int[r*r];
            for(int j=0;j<r;j++)for(int i=0;i<r;i++){
                int a=Opacity(i,j,r);
                if(a==0)continue;
                int col=(corner&1)==0?i:r-1-i,row=(corner&2)==0?j:r-1-j;
                raw[row*r+col]=(a<<24)|(((20*a+127)/255)<<16)|(((19*a+127)/255)<<8)|((23*a+127)/255);
            }
            IntPtr dc=CreateCompatibleDC(IntPtr.Zero),bits;
            IntPtr bitmap=CreateDIBSection(dc,info,0,out bits,IntPtr.Zero,0);
            if(bitmap==IntPtr.Zero){DeleteDC(dc);Dispose();return;}
            IntPtr old=SelectObject(dc,bitmap);
            try {
                Marshal.Copy(raw,0,bits,raw.Length);
                var pos=new XY(x,y);var size=new XY(r,r);var origin=new XY(0,0);
                var blend=new Blend{alpha=255,format=1};
                if(!UpdateLayeredWindow(Handle,IntPtr.Zero,ref pos,ref size,dc,ref origin,0,ref blend,2)){
                    Dispose();return;
                }
                MoveTo(x,y);
            } finally {SelectObject(dc,old);DeleteObject(bitmap);DeleteDC(dc);}
        }
        public void MoveTo(int x,int y) {
            if(Handle==IntPtr.Zero || (px==x&&py==y))return;
            if(SetWindowPos(Handle,IntPtr.Zero,x,y,0,0,0x55)) {px=x;py=y;}
        }
        public void Dispose(){if(Handle!=IntPtr.Zero)DestroyHandle();}
    }
    // The rounded client mask cuts off the Windows sizing border. Only the
    // outer few pixels accept input here. Let the owner run its native sizing
    // loop, including capture, minimum size and Escape to cancel.
    sealed class ResizeBorder : NativeWindow, IDisposable {
        [DllImport("gdi32.dll")] static extern int CombineRgn(IntPtr dest,IntPtr outer,IntPtr inner,int mode);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
        [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr hwnd,IntPtr region,bool repaint);
        [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h,uint key,byte alpha,uint flags);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int command);
        [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h,int msg,IntPtr w,IntPtr l);
        [DllImport("user32.dll")] static extern int GetMessagePos();
        readonly IntPtr owner;
        readonly int left,top,width,height,corner;
        public ResizeBorder(IntPtr parent,int x,int y,int w,int h,int r,int dpi) {
            owner=parent;left=x;top=y;width=w;height=h;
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
        int HitTest(int pos) {
            int x=(short)pos-left,y=(pos>>16)-top;
            bool west=x<corner,east=x>=width-corner;
            if(y<corner)return west?13:east?14:12; // HTTOPLEFT, HTTOPRIGHT, HTTOP
            if(y>=height-corner)return west?16:east?17:15;
            return west?10:11;
        }
        protected override void WndProc(ref Message msg) {
            if(msg.Msg==0x20) { // WM_SETCURSOR
                int hit=HitTest(GetMessagePos());
                Cursor.Current=hit==10||hit==11?Cursors.SizeWE:hit==12||hit==15?Cursors.SizeNS:
                    hit==13||hit==17?Cursors.SizeNWSE:Cursors.SizeNESW;
                msg.Result=new IntPtr(1);
                return;
            }
            if(msg.Msg==0x201) { // WM_LBUTTONDOWN -> WM_NCLBUTTONDOWN
                int local=msg.LParam.ToInt32();
                int pos=((left+(short)local)&65535)|((top+(local>>16))<<16);
                PostMessageW(owner,0xA1,new IntPtr(HitTest(pos)),new IntPtr(pos));
                return;
            }
            base.WndProc(ref msg);
        }
        public void Dispose(){if(Handle!=IntPtr.Zero)DestroyHandle();}
    }
    ResizeBorder border;
    readonly Arc[] surfaces=new Arc[4];
    int radius;
    public void Sync(IntPtr h,int x,int y,int right,int bottom,int r,int dpi) {
        if(radius!=r)Dispose();
        radius=r;
        if(border==null||border.Handle==IntPtr.Zero)border=new ResizeBorder(h,x,y,right-x,bottom-y,r,dpi);
        for(int i=0;i<4;i++){
            int left=(i&1)==0?x:right-r,top=(i&2)==0?y:bottom-r;
            var arc=surfaces[i];
            if(arc==null || arc.Handle==IntPtr.Zero)surfaces[i]=new Arc(h,r,i,left,top);
            else arc.MoveTo(left,top);
        }
    }
    public void Dispose(){
        if(border!=null){border.Dispose();border=null;}
        for(int i=0;i<4;i++)if(surfaces[i]!=null){surfaces[i].Dispose();surfaces[i]=null;}
    }
}
