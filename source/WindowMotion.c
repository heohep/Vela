// Vela chrome runs on Gecko's UI thread. Windows can minimize it without
// a toolbar command. Defer that request until the chrome has animated.
// No foreign processes or threads participate.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <commctrl.h>

static HHOOK listener;
static DWORD uiThread;
static unsigned windows;
static HWND committing;
static const WCHAR attached[] = L"Vela.Motion";
static const WCHAR pending[] = L"Vela.Minimize";

static BOOL ours(HWND h) {
    return uiThread == GetCurrentThreadId() &&
           GetWindowThreadProcessId(h, NULL) == uiThread && GetPropW(h, attached);
}

// DWM can move the previous surface to the new origin before Gecko
// submits a paint. Bridge just that handoff with the visible part of our
// own client. No desktop DC, input, activation or persistent backing file.
static const WCHAR held[] = L"Vela.Paint";
static void releasePaint(HWND h) {
    HWND cover=(HWND)RemovePropW(h,held);
    if (cover && GetWindow(cover,GW_OWNER)==h) DestroyWindow(cover);
}
static void CALLBACK paintTimeout(HWND cover,UINT msg,UINT_PTR id,DWORD tick) {
    KillTimer(cover,id);
    HWND owner=GetWindow(cover,GW_OWNER);
    if (owner && GetPropW(owner,held)==cover) releasePaint(owner);
}
__declspec(dllexport) void HoldPaint(HWND h) {
    RECT window,client,box;
    POINT origin={0};
    if (!ours(h) || !IsWindowVisible(h) || IsIconic(h) || GetPropW(h,held) ||
        !GetWindowRect(h,&window) || !GetClientRect(h,&client) ||
        !ClientToScreen(h,&origin) || GetWindowRgnBox(h,&box)!=COMPLEXREGION ||
        client.right<64 || client.bottom<64 || (LONGLONG)client.right*client.bottom>16777216) return;
    POINT start={window.left+box.left-origin.x,window.top+box.top-origin.y};
    SIZE size={box.right-box.left,box.bottom-box.top};
    if (start.x<0 || start.y<0 || start.x+size.cx>client.right || start.y+size.cy>client.bottom) return;
    HDC src=GetDC(h);
    if (!src) return;
    HDC dc=CreateCompatibleDC(src);
    HBITMAP image=CreateCompatibleBitmap(src,client.right,client.bottom);
    HGDIOBJ old=dc && image ? SelectObject(dc,image) : NULL;
    HRGN mask=CreateRectRgn(0,0,0,0);
    HWND cover=NULL;
    if (old && mask && GetWindowRgn(h,mask)==COMPLEXREGION &&
        OffsetRgn(mask,-box.left,-box.top)!=ERROR &&
        PrintWindow(h,dc,PW_CLIENTONLY|2 /* PW_RENDERFULLCONTENT */)) {
        POINT dest={window.left+box.left,window.top+box.top};
        cover=CreateWindowExW(WS_EX_LAYERED|WS_EX_TRANSPARENT|WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW,
            L"STATIC",L"",WS_POPUP,dest.x,dest.y,size.cx,size.cy,h,NULL,GetModuleHandleW(NULL),NULL);
        if (cover && SetWindowRgn(cover,mask,FALSE)) {
            mask=NULL;
            if (UpdateLayeredWindow(cover,NULL,&dest,&size,dc,&start,0,NULL,ULW_OPAQUE) &&
                SetTimer(cover,1,160,paintTimeout) && SetPropW(h,held,cover)) {
                ShowWindow(cover,SW_SHOWNOACTIVATE);
                cover=NULL;
            }
        }
    }
    if (cover) DestroyWindow(cover);
    if (mask) DeleteObject(mask);
    if (old) SelectObject(dc,old);
    if (image) DeleteObject(image);
    if (dc) DeleteDC(dc);
    ReleaseDC(h,src);
}
__declspec(dllexport) void ReleasePaint(HWND h) {
    if (ours(h)) releasePaint(h);
}
// The old region is relative to the HWND. When Windows changes the origin
// Gecko's sizemodechange and the launcher's location event arrive too late
// to keep the very first frame in place. Rebase the region synchronously.
static const WCHAR anchor[] = L"Vela.Anchor";
static const WCHAR restoring[] = L"Vela.Restore";
__declspec(dllexport) BOOL TakeRestore(HWND h) {
    if (!ours(h)) return FALSE;
    UINT_PTR timer=(UINT_PTR)RemovePropW(h,restoring);
    if (timer) KillTimer(h,timer);
    return timer!=0;
}
static void CALLBACK restoreDeadline(HWND h,UINT msg,UINT_PTR id,DWORD tick) {
    if ((UINT_PTR)GetPropW(h,restoring)==id && TakeRestore(h) && IsZoomed(h) && !IsIconic(h))
        ShowWindow(h,SW_RESTORE);
}
static LRESULT CALLBACK positionProc(HWND h,UINT msg,WPARAM w,LPARAM l,UINT_PTR id,DWORD_PTR ref) {
    if (msg==WM_NCDESTROY) {
        RemoveWindowSubclass(h,positionProc,id);
    } else if (msg==WM_SYSCOMMAND && (w&0xfff0)==SC_RESTORE && IsZoomed(h) &&
               !IsIconic(h) && !GetPropW(h,held) && GetPropW(h,L"Vela.ScreenMotion") &&
               (INT_PTR)GetPropW(h,L"Vela.ScreenMode")==1) {
        // A system restore must wait for the same reverse animation as
        // the caption button. Never intercept a restore from minimized.
        if (GetPropW(h,restoring)) return 0;
        UINT_PTR timer=SetTimer(h,(UINT_PTR)&restoreDeadline,450,restoreDeadline);
        if (timer && SetPropW(h,restoring,(HANDLE)timer)) return 0;
        if (timer) KillTimer(h,timer);
    } else if (msg==WM_WINDOWPOSCHANGING && IsZoomed(h) &&
               (INT_PTR)GetPropW(h,L"Vela.ScreenMode")==3) {
        // Fit Gecko's client to the work area on the first move. Otherwise
        // there is a second origin change while the first frame is painting.
        WINDOWPOS *pos=(WINDOWPOS *)l;
        LRESULT result=DefSubclassProc(h,msg,w,l);
        MONITORINFO m={0};
        m.cbSize=sizeof(m);
        if (!(pos->flags & (SWP_NOMOVE|SWP_NOSIZE)) &&
            GetMonitorInfoW(MonitorFromWindow(h,MONITOR_DEFAULTTONEAREST),&m)) {
            RECT target={pos->x,pos->y,pos->x+pos->cx,pos->y+pos->cy};
            RECT outer,client;
            if ((EqualRect(&target,&m.rcMonitor) || EqualRect(&target,&m.rcWork)) &&
                GetWindowRect(h,&outer) && GetClientRect(h,&client)) {
                int x=(outer.right-outer.left-client.right)/2;
                int y=outer.bottom-outer.top-client.bottom;
                if (x<0 || x>64 || y<0 || y>64) return result;
                pos->x=m.rcWork.left-x;
                pos->y=m.rcWork.top-y;
                pos->cx=m.rcWork.right-m.rcWork.left+2*x;
                pos->cy=m.rcWork.bottom-m.rcWork.top+2*y;
            }
        }
        return result;
    } else if (msg==WM_WINDOWPOSCHANGING && !IsZoomed(h) &&
               GetPropW(h,L"Vela.ScreenMotion") && !GetPropW(h,held)) {
        // F11 resizes the client before Gecko announces fullscreen.
        WINDOWPOS *pos=(WINDOWPOS *)l;
        if (!(pos->flags & (SWP_NOMOVE|SWP_NOSIZE))) {
            RECT target={pos->x,pos->y,pos->x+pos->cx,pos->y+pos->cy};
            MONITORINFO m={0};
            m.cbSize=sizeof(m);
            if (GetMonitorInfoW(MonitorFromWindow(h,MONITOR_DEFAULTTONEAREST),&m) &&
                EqualRect(&target,&m.rcMonitor)) HoldPaint(h);
        }
    } else if (msg==WM_NCCALCSIZE && w) {
        NCCALCSIZE_PARAMS *calc=(NCCALCSIZE_PARAMS *)l;
        RECT target=calc->rgrc[0], before=calc->rgrc[1], client=calc->rgrc[2];
        if (ref) SetWindowSubclass(h,positionProc,id,0);
        if (before.left!=-32000 && target.left!=-32000 &&
            (before.left!=target.left || before.top!=target.top) &&
            IsWindowVisible(h) && !IsIconic(h) && GetPropW(h,L"Vela.ScreenMotion")) {
            MONITORINFO m={0};
            m.cbSize=sizeof(m);
            if (IsZoomed(h) || (INT_PTR)GetPropW(h,L"Vela.ScreenMode")==1 ||
                (GetMonitorInfoW(MonitorFromWindow(h,MONITOR_DEFAULTTONEAREST),&m) &&
                 (EqualRect(&target,&m.rcMonitor) || EqualRect(&before,&m.rcMonitor)))) {
                RECT common;
                // Vela is x64. Keep signed monitor coordinates in the two
                // halves of the subclass data until the matching move.
                DWORD_PTR delta=((DWORD_PTR)(DWORD)(before.top-target.top)<<32) |
                                (DWORD)(before.left-target.left);
                SetWindowSubclass(h,positionProc,id,delta);
                LRESULT result=DefSubclassProc(h,msg,w,l);
                // The live content is already transformed to its final
                // screen position on restore. Keep it anchored both ways.
                if (IntersectRect(&common,&client,&calc->rgrc[0])) {
                    calc->rgrc[1]=calc->rgrc[2]=common;
                    return WVR_VALIDRECTS;
                }
                return result;
            }
        }
    } else if (msg==WM_WINDOWPOSCHANGED && ref) {
        SetWindowSubclass(h,positionProc,id,0);
        if (!(((WINDOWPOS *)l)->flags & SWP_NOMOVE)) {
            HRGN mask=CreateRectRgn(0,0,1,1);
            if (mask) {
                if (GetWindowRgn(h,mask)==COMPLEXREGION &&
                    OffsetRgn(mask,(LONG)(DWORD)ref,(LONG)(ref>>32))!=ERROR) {
                    if (SetWindowRgn(h,mask,FALSE)) mask=NULL;
                }
                if (mask) DeleteObject(mask);
            }
        }
    }
    return DefSubclassProc(h,msg,w,l);
}
static void minimize(HWND h) {
    RemovePropW(h, pending);
    committing=h;
    ShowWindow(h, SW_MINIMIZE);
    committing=NULL;
}

// If the browser thread is busy, never leave a minimize request pending.
static void CALLBACK deadline(HWND h, UINT message, UINT_PTR id, DWORD tick) {
    KillTimer(h,id);
    if (ours(h) && (UINT_PTR)GetPropW(h,pending)==id) minimize(h);
}
static LRESULT CALLBACK onSize(int code, WPARAM w, LPARAM l) {
    if (code==HCBT_MINMAX) {
        HWND h=(HWND)w;
        UINT action=LOWORD(l);
        // The system menu and Win+Up bypass the chrome command handler.
        if (action==SW_MAXIMIZE && ours(h) && GetPropW(h,L"Vela.ScreenMotion") &&
            (INT_PTR)GetPropW(h,L"Vela.ScreenMode")==3) HoldPaint(h);
        if (h!=committing && (action==SW_MINIMIZE || action==SW_SHOWMINIMIZED ||
             action==SW_SHOWMINNOACTIVE) && ours(h) && IsWindowVisible(h) &&
             !IsIconic(h) && IsWindowEnabled(h)) {
            if (GetPropW(h,pending)) return 1;
            UINT_PTR id=SetTimer(h,(UINT_PTR)&deadline,450,deadline);
            if (id && SetPropW(h,pending,(HANDLE)id)) return 1;
            if (id) KillTimer(h,id);
        }
    }
    return CallNextHookEx(listener,code,w,l);
}

__declspec(dllexport) BOOL Attach(HWND h) {
    DWORD tid=GetCurrentThreadId();
    if (GetWindowThreadProcessId(h,NULL)!=tid || (listener && uiThread!=tid)) return FALSE;
    if (ours(h)) return TRUE;
    if (!listener) {
        // A WM_TIMER already queued when the last window closes can still
        // reference deadline. Keep the module mapped for this process.
        HMODULE module;
        if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS |
                               GET_MODULE_HANDLE_EX_FLAG_PIN,(LPCWSTR)&deadline,&module)) return FALSE;
        uiThread=tid;
        listener=SetWindowsHookExW(WH_CBT,onSize,NULL,tid);
        if (!listener) return FALSE;
    }
    if (!SetPropW(h,attached,(HANDLE)1)) {
        if (!windows) {UnhookWindowsHookEx(listener);listener=NULL;}
        return FALSE;
    }
    ++windows;
    if (SetWindowSubclass(h,positionProc,1,0)) SetPropW(h,anchor,(HANDLE)1);
    return TRUE;
}
__declspec(dllexport) BOOL Requested(HWND h) {
    return ours(h) && GetPropW(h,pending)!=NULL;
}
__declspec(dllexport) void Commit(HWND h) {
    if (!ours(h)) return;
    UINT_PTR id=(UINT_PTR)GetPropW(h,pending);
    if (id) KillTimer(h,id);
    RemovePropW(h,pending);
    if (!IsIconic(h)) minimize(h);
}
__declspec(dllexport) void Detach(HWND h) {
    if (!ours(h)) return;
    TakeRestore(h);
    releasePaint(h);
    RemoveWindowSubclass(h,positionProc,1);
    RemovePropW(h,anchor);
    UINT_PTR id=(UINT_PTR)RemovePropW(h,pending);
    if (id) KillTimer(h,id);
    RemovePropW(h,attached);
    if (--windows==0) {UnhookWindowsHookEx(listener);listener=NULL;}
}
