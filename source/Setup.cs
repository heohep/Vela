using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using Microsoft.Win32;

[assembly: AssemblyTitle("Установка Vela")]
[assembly: AssemblyProduct("Vela")]
internal sealed class Setup {
    readonly Window win;
    readonly Button action;
    readonly string existing;
    readonly bool repair;
    string folder;
    bool busy,done,failed,closing,restart;
    volatile bool cancel;
    int progress;
    string log;

    [STAThread] static void Main(){
        var app=new Application();
        var setup=new Setup();
        app.Run(setup.win);
    }
    static Stream Asset(string name){return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);}
    T Find<T>(string name) where T:class{return (T)win.FindName(name);}
    TextBlock Text(string name){return Find<TextBlock>(name);}
    static BitmapImage ImageSource(string name){
        using(var s=Asset(name)){
            var img=new BitmapImage();
            img.BeginInit();img.CacheOption=BitmapCacheOption.OnLoad;img.StreamSource=s;img.EndInit();
            img.Freeze();return img;
        }
    }
    static string InstalledPath(){
        var path=Registry.GetValue(@"HKEY_CURRENT_USER\Software\Vela\Installer","InstallPath",null) as string;
        return !String.IsNullOrWhiteSpace(path) && Path.IsPathRooted(path) ? path.TrimEnd('\\') : null;
    }
    public Setup(){
        using(var stream=Asset("Setup.xaml"))win=(Window)XamlReader.Load(stream);
        Find<Image>("Mark").Source=ImageSource("Mark.png");
        Find<Image>("Sky").Source=ImageSource("Sky.png");
        action=Find<Button>("Action");
        existing=InstalledPath();
        repair=MsiQueryProductState(Package.Product)==5;
        folder=existing??Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Vela Browser");
        Text("Version").Text="Версия "+Package.Version+"     ·     Windows x64";
        Text("Size").Text=Package.Size+" МБ";
        if(existing!=null){
            Find<Button>("Browse").IsEnabled=false;
            Find<UIElement>("Chevron").Visibility=Visibility.Collapsed;
            Find<CheckBox>("Link").IsChecked=File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"Vela.lnk"));
        }
        Find<Button>("Browse").Click+=(s,e)=>Choose();
        Find<Button>("Mini").Click+=(s,e)=>win.WindowState=WindowState.Minimized;
        Find<Button>("Exit").Click+=(s,e)=>win.Close();
        Find<Grid>("Hero").MouseLeftButtonDown+=(s,e)=>{if(e.ButtonState==MouseButtonState.Pressed)win.DragMove();};
        win.PreviewKeyDown+=(s,e)=>{if(e.Key==Key.Escape){e.Handled=true;win.Close();}};
        win.Closing+=(s,e)=>{
            if(closing)return;
            e.Cancel=true;
            if(busy){Cancel();return;}
            closing=true;
            Transition(false);
        };
        win.Loaded+=(s,e)=>Transition(true);
        action.Click+=(s,e)=>{
            if(busy){Cancel();return;}
            if(restart){win.Close();return;}
            if(done){Launch();return;}
            if(failed){Options();return;}
            Install();
        };
        Options();
    }
    void Transition(bool enter){
        var card=Find<Grid>("Card");
        var scale=(ScaleTransform)card.RenderTransform;
        var ease=new CubicEase{EasingMode=enter?EasingMode.EaseOut:EasingMode.EaseIn};
        var duration=TimeSpan.FromMilliseconds(enter?300:150);
        var zoom=new DoubleAnimation(enter?.945:1,enter?1:.945,duration){EasingFunction=ease};
        var fade=new DoubleAnimation(enter?0:1,enter?1:0,duration){EasingFunction=ease};
        if(!enter)fade.Completed+=(s,e)=>win.Close();
        scale.BeginAnimation(ScaleTransform.ScaleXProperty,zoom);
        scale.BeginAnimation(ScaleTransform.ScaleYProperty,zoom);
        card.BeginAnimation(UIElement.OpacityProperty,fade);
    }
    void ShowState(bool options,string caption){
        Find<Grid>("Body").BeginAnimation(UIElement.OpacityProperty,new DoubleAnimation(.05,1,TimeSpan.FromMilliseconds(180)));
        Find<UIElement>("Options").Visibility=options?Visibility.Visible:Visibility.Collapsed;
        Find<UIElement>("Status").Visibility=options?Visibility.Collapsed:Visibility.Visible;
        Find<UIElement>("Track").Visibility=busy?Visibility.Visible:Visibility.Collapsed;
        Find<UIElement>("Arrow").Visibility=busy?Visibility.Collapsed:Visibility.Visible;
        action.IsEnabled=true;
        action.IsDefault=!busy;
        action.Background=new SolidColorBrush(busy?Color.FromRgb(46,43,54):Color.FromRgb(208,183,255));
        action.Foreground=new SolidColorBrush(busy?Color.FromRgb(241,237,251):Color.FromRgb(44,25,71));
        Text("Label").Text=caption;
        System.Windows.Automation.AutomationProperties.SetName(action,caption);
        Text("Percent").Text="";
    }
    void Options(){
        failed=false;
        Text("Folder").Text=folder;
        Find<Button>("Browse").ToolTip=folder;
        ShowState(true,repair?"Восстановить Vela":existing==null?"Установить Vela":"Обновить Vela");
    }
    void Choose(){
        using(var dlg=new System.Windows.Forms.FolderBrowserDialog()){
            dlg.Description="В выбранной папке будет создана папка Vela Browser";
            dlg.SelectedPath=Path.GetDirectoryName(folder);
            if(dlg.ShowDialog(new Owner(win))==System.Windows.Forms.DialogResult.OK){
                folder=String.Equals(Path.GetFileName(dlg.SelectedPath),"Vela Browser",StringComparison.OrdinalIgnoreCase)
                    ?dlg.SelectedPath:Path.Combine(dlg.SelectedPath,"Vela Browser");
                Options();
            }
        }
    }
    sealed class Owner:System.Windows.Forms.IWin32Window {
        public IntPtr Handle {get;private set;}
        public Owner(Window w){Handle=new WindowInteropHelper(w).Handle;}
    }
    static bool IsRunning(string path){
        foreach(var name in new[]{"Vela","firefox"}){
            foreach(var p in Process.GetProcessesByName(name)){
                using(p)try{
                    if(p.MainModule.FileName.StartsWith(path.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase))return true;
                }catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
            }
        }
        return false;
    }
    void Cancel(){
        if(cancel)return;
        cancel=true;action.IsEnabled=false;
        Text("Label").Text="Отмена…";
        Text("Heading").Text="Останавливаем установку";
    }
    void Fail(string message){
        busy=false;failed=true;
        ShowState(false,"Назад");
        Text("Heading").Text="Установка не завершена";
        Text("Detail").Text=message;
    }
    void Launch(){
        try{
            var path=Path.Combine(folder,"Vela.exe");
            Process.Start(new ProcessStartInfo(path){WorkingDirectory=folder,UseShellExecute=false});
            win.Close();
        }catch(Exception){Text("Detail").Text="Не удалось открыть Vela. Попробуйте запустить браузер из меню «Пуск».";}
    }
    void Report(int value){
        if(value<=progress || cancel)return;
        progress=value;
        win.Dispatcher.BeginInvoke(new Action(()=>{
            if(!busy||cancel)return;
            Text("Percent").Text=value+"%";
            var fill=Find<Border>("Fill");
            fill.BeginAnimation(FrameworkElement.WidthProperty,new DoubleAnimation(
                5.0*value,TimeSpan.FromMilliseconds(140)){DecelerationRatio=.8});
            Text("Detail").Text=value<12?"Подготавливаем файлы…":value<90?"Устанавливаем компоненты браузера…":"Завершаем установку…";
        }));
    }
    async void Install(){
        try{
            if(IsRunning(folder)){Fail("Закройте Vela через меню «⋮» → «Выход» и повторите установку.");return;}
            if(existing==null && Directory.Exists(folder) && Directory.GetFileSystemEntries(folder).Length!=0){
                Fail("В папке уже есть файлы. Выберите другую папку для установки Vela.");return;
            }
            busy=true;cancel=false;progress=0;
            bool shortcut=Find<CheckBox>("Link").IsChecked==true;
            ShowState(false,"Отменить");
            Text("Heading").Text=repair?"Восстанавливаем Vela":existing==null?"Устанавливаем Vela":"Обновляем Vela";
            Report(1);
            int result=await Task.Run(()=>RunPackage(shortcut));
            busy=false;
            if(result==1602){Options();return;}
            if(result==3010){
                ShowState(false,"Закрыть");
                Text("Heading").Text="Vela установлена";
                Text("Detail").Text="Перезагрузите Windows перед запуском браузера.";
                restart=true;
                return;
            }
            if(result!=0){
                Fail(result==1618?"Сейчас устанавливается другая программа. Повторите попытку позже.":
                    result==1638?"Уже установлена более новая версия Vela.":
                    "Код Windows Installer "+result+". Проверьте свободное место и доступ к папке. Журнал в %TEMP% — "+Path.GetFileName(log));return;
            }
            folder=InstalledPath()??folder;
            if(!File.Exists(Path.Combine(folder,"Vela.exe"))){Fail("Файлы браузера не найдены. Повторите установку.");return;}
            done=true;
            ShowState(false,"Открыть Vela");
            Text("Heading").Text="Всё готово";
            Text("Detail").Text="Vela "+Package.Version+" установлена. Браузер также можно открыть из меню «Пуск».";
        }catch(Exception ex){Fail(ex.Message);}
    }
    [DllImport("msi.dll",CharSet=CharSet.Unicode)] static extern int MsiInstallProduct(string file,string props);
    [DllImport("msi.dll",CharSet=CharSet.Unicode)] static extern int MsiQueryProductState(string product);
    [DllImport("msi.dll")] static extern int MsiSetInternalUI(int level,IntPtr parent);
    [DllImport("msi.dll")] static extern int MsiSetExternalUIRecord(Callback handler,int filter,IntPtr context,out IntPtr old);
    [DllImport("msi.dll")] static extern int MsiRecordGetInteger(uint record,int field);
    [DllImport("msi.dll",CharSet=CharSet.Unicode)] static extern int MsiEnableLog(int mode,string path,int attributes);
    delegate int Callback(IntPtr context,uint type,uint record);
    long total,completed;
    int perAction;
    bool script;
    int Message(IntPtr context,uint type,uint record){
        if(cancel)return 2; // IDCANCEL. Windows Installer owns rollback.
        switch(type>>24){
            case 10: // INSTALLMESSAGE_PROGRESS
                int op=MsiRecordGetInteger(record,1);
                int ticks=Math.Max(0,MsiRecordGetInteger(record,2));
                if(op==0){
                    total=ticks;completed=0;perAction=0;
                    script=MsiRecordGetInteger(record,4)==1;
                }else if(op==1)perAction=MsiRecordGetInteger(record,3)==1?ticks:0;
                else if(op==2)completed+=ticks;
                else if(op==3)total+=ticks;
                break;
            case 9:completed+=perAction;break;
            case 8:perAction=0;break;
            default:return 0;
        }
        if(total>0)Report((script?12:25)+(int)(Math.Min(total,completed)*(script?12:73)/total));
        return 1;
    }
    int RunPackage(bool shortcut){
        var tmp=Path.Combine(Path.GetTempPath(),"Vela-"+Guid.NewGuid().ToString("N"));
        var msi=Path.Combine(tmp,"Vela.msi");
        log=tmp+".log";
        Directory.CreateDirectory(tmp);
        try{
            using(var src=Asset("Vela.msi"))
            using(var dest=new FileStream(msi,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                var buf=new byte[1024*1024];
                int n;
                while((n=src.Read(buf,0,buf.Length))>0){
                    if(cancel)return 1602;
                    dest.Write(buf,0,n);Report(1+(int)(10*src.Position/src.Length));
                }
            }
            int prev=MsiSetInternalUI(2,IntPtr.Zero);
            Callback handler=Message;
            IntPtr old;
            try{
                MsiEnableLog(7,log,0);
                if(MsiSetExternalUIRecord(handler,0x700,IntPtr.Zero,out old)!=0)return 1603;
                string properties="REBOOT=ReallySuppress INSTALLFOLDER=\""+folder+"\" "+
                    (shortcut?"ADDLOCAL=Main,Links":"ADDLOCAL=Main REMOVE=Links")+
                    (repair?" REINSTALLMODE=vomus REINSTALL=Main":"");
                int result=MsiInstallProduct(msi,properties);
                if(result==0 || result==3010 || result==1602){
                    MsiEnableLog(0,null,0);
                    try{File.Delete(log);}catch(IOException){}catch(UnauthorizedAccessException){}
                }
                return result;
            }finally{
                MsiSetExternalUIRecord(null,0,IntPtr.Zero,out old);
                GC.KeepAlive(handler);
                MsiEnableLog(0,null,0);
                MsiSetInternalUI(prev,IntPtr.Zero);
            }
        }finally{
            try{File.Delete(msi);Directory.Delete(tmp);}catch(IOException){}catch(UnauthorizedAccessException){}
        }
    }
}
