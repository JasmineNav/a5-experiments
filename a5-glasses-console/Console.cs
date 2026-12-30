using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Drawing;
using System.Diagnostics;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Linq;
using System.Drawing.Drawing2D;
using System.Net.NetworkInformation;

class Dashboard : Form {
    [DllImport("user32.dll")] static extern bool EnableWindow(IntPtr h,bool enabled);
    class SoftButton:Button {
        protected override void OnPaint(PaintEventArgs e){
            e.Graphics.SmoothingMode=SmoothingMode.AntiAlias;
            e.Graphics.Clear(Parent.BackColor);
            using(var p=new GraphicsPath()){
                int r=16;
                p.AddArc(1,1,r,r,180,90);p.AddArc(Width-r-2,1,r,r,270,90);
                p.AddArc(Width-r-2,Height-r-2,r,r,0,90);p.AddArc(1,Height-r-2,r,r,90,90);p.CloseFigure();
                using(var b=new SolidBrush(Enabled&&ClientRectangle.Contains(PointToClient(Cursor.Position))?ControlPaint.Light(BackColor,.12f):BackColor))e.Graphics.FillPath(b,p);
                using(var line=new Pen(Focused?Color.FromArgb(125,126,245):Color.FromArgb(28,55,59,90)))e.Graphics.DrawPath(line,p);
            }
            TextRenderer.DrawText(e.Graphics,Text,Font,ClientRectangle,Enabled?ForeColor:Color.FromArgb(133,137,150),TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter);
        }
    }
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr SetParent(IntPtr child,IntPtr parent);
    [DllImport("user32.dll")] static extern bool MoveWindow(IntPtr h,int x,int y,int w,int height,bool repaint);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int m,int w,int l);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int n);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h,int n,int value);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls,string title);
    static string adb, mirror;
    readonly Color ink=Color.FromArgb(28,29,36), muted=Color.FromArgb(89,94,111),
        accent=Color.FromArgb(85,83,210), card=Color.White;
    class FramePanel:Panel { public FramePanel(){DoubleBuffered=true;} }
    Panel video=new Panel(), viewport=new FramePanel();
    Button original;
    bool raw,reading,dualHosts;
    int generation;
    Bitmap full;
    Point down;
    int downAt;
    bool pressed,sending;
    Label status,info,feedback,hint,empty;
    readonly System.Collections.Generic.List<Button> keys=new System.Collections.Generic.List<Button>();
    Button[] eyes=new Button[3];
    Button mouse, pause;
    Button share, zoom;
    bool wide;
    Process tablet;
    static string tabletFile;
    string access="";
    string serial="",title="",error="";
    Process stream;
    IntPtr hwnd;
    bool control,paused,busy,closing;
    int eye,failures;
    DateTime started,ready;
    System.Windows.Forms.Timer tick=new System.Windows.Forms.Timer(), probe=new System.Windows.Forms.Timer();

    Label Caption(string s,int x,int y,int w,int h,float size,Color c,bool bold=false){
        var a=new Label{Text=s,Location=new Point(x,y),Size=new Size(w,h),ForeColor=c,
            Font=new Font("Microsoft YaHei UI",size,bold?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Pixel),
            TextAlign=ContentAlignment.MiddleLeft,UseMnemonic=false};
        Controls.Add(a);return a;
    }
    Button ActionButton(string s,int x,int y,int w,EventHandler click){
        var b=new SoftButton{Text=s,Location=new Point(x,y),Size=new Size(w,38),FlatStyle=FlatStyle.Flat,
            BackColor=card,ForeColor=ink,Cursor=Cursors.Hand};
        b.FlatAppearance.BorderSize=0;b.Click+=click;Controls.Add(b);return b;
    }
    Dashboard(){
        Text="A5  智能眼镜操控台"; StartPosition=FormStartPosition.CenterScreen;
        DoubleBuffered=true;ResizeRedraw=true;ShowIcon=true;
        Icon=new Icon(Path.Combine(Path.GetDirectoryName(tabletFile),"glasses.ico"));
        BackColor=Color.FromArgb(246,247,250);Font=new Font("Microsoft YaHei UI",14,GraphicsUnit.Pixel);
        AutoScaleMode=AutoScaleMode.None; ClientSize=new Size(1032,690);
        FormBorderStyle=FormBorderStyle.Sizable;MaximizeBox=true;MinimumSize=Size;
        Controls.Add(new PictureBox{Left=24,Top=16,Width=40,Height=40,SizeMode=PictureBoxSizeMode.Zoom,
            Image=Image.FromFile(Path.Combine(Path.GetDirectoryName(tabletFile),"glasses.png"))});
        Caption("眼镜操控台",80,14,218,44,22,ink,true);
        status=Caption("正在识别设备",310,14,439,44,15,accent);
        status.TextAlign=ContentAlignment.MiddleRight;
        for(int i=0;i<3;i++){
            int j=i;
            eyes[i]=ActionButton(new[]{"左眼","右眼","双目"}[i],24+i*83,77,80,delegate{eye=j;LayoutVideo();});
        }
        original=ActionButton("原图",276,77,68,delegate{raw=!raw;Restart();});
        mouse=ActionButton("",350,77,185,delegate{control=!control;UpdateMode();SendState();});
        pause=ActionButton("",545,77,119,delegate{paused=!paused;control=false;failures=0;Restart();});
        video.SetBounds(24,132,640,480);video.BackColor=Color.Black;Controls.Add(video);
        empty=Caption("",0,0,640,480,16,Color.LightGray);empty.Parent=video;empty.TextAlign=ContentAlignment.MiddleCenter;
        viewport.Parent=video;viewport.BackColor=Color.Black;viewport.Visible=false;
        viewport.MouseDown+=delegate(object o,MouseEventArgs e){
            if(!control||sending||!viewport.Visible||(e.Button!=MouseButtons.Left&&e.Button!=MouseButtons.Right))return;
            pressed=true;down=MapPoint(e.Location);downAt=Environment.TickCount;viewport.Capture=true;
        };
        viewport.MouseUp+=FinishGesture;
        viewport.Paint+=delegate(object o,PaintEventArgs e){
            if(raw&&full!=null)e.Graphics.DrawImage(full,viewport.ClientRectangle,
                new Rectangle(eye==1?640:0,0,eye==2?1280:640,480),GraphicsUnit.Pixel);
        };
        hint=Caption("",24,622,650,56,14,muted);
        Caption("眼镜遥控",692,76,140,38,17,ink,true);
        feedback=Caption("请先开启操控",834,76,174,38,13,accent);
        feedback.TextAlign=ContentAlignment.MiddleRight;
        var commands=File.ReadAllLines(Path.Combine(Path.GetDirectoryName(tabletFile),"controls.tsv"));
        foreach(string line in commands){
            if(String.IsNullOrWhiteSpace(line))continue;
            var row=line.Split('\t');
            int i=keys.Count;
            var key=ActionButton(row[1],692+i%3*107,127+i/3*46+(i>=12?10:0),101,delegate{Remote(row);});
            key.Name=row[0];key.Enabled=false;keys.Add(key);
        }
        Caption("设备概览",692,478,310,32,17,ink,true);
        info=Caption("",692,520,321,154,14,muted);info.TextAlign=ContentAlignment.TopLeft;
        foreach(Control c in Controls) {
            if(c.Left>=692 || c==status)c.Anchor=AnchorStyles.Right|AnchorStyles.Top;
        }
        zoom=ActionButton("放大画面",767,17,110,delegate{
            wide=!wide;
            if(wide)WindowState=FormWindowState.Maximized;
            LayoutVideo();
        });
        share=ActionButton("平板接入",887,17,120,delegate{ToggleTablet();});
        share.BackColor=ink;share.ForeColor=Color.White;
        zoom.Anchor=share.Anchor=AnchorStyles.Right|AnchorStyles.Top;
        video.Controls[0].Dock=DockStyle.Fill;
        Resize+=delegate{LayoutVideo();};
        probe.Interval=3000;probe.Tick+=delegate{RefreshDevices();};
        tick.Interval=200;tick.Tick+=delegate{Watch();};
        Shown+=delegate{Restart();RefreshDevices();probe.Start();tick.Start();};
        FormClosing+=delegate{closing=true;probe.Stop();tick.Stop();StopTablet();StopStream();};
    }
    protected override void OnPaint(PaintEventArgs e){
        base.OnPaint(e);
        using(var pen=new Pen(Color.FromArgb(224,226,234))){
            e.Graphics.DrawLine(pen,0,64,ClientSize.Width,64);
            if(!wide){
                int split=ClientSize.Width-354;
                e.Graphics.DrawLine(pen,split,83,split,ClientSize.Height-24);
                e.Graphics.DrawLine(pen,split+14,470,ClientSize.Width-24,470);
            }
        }
    }
    Point MapPoint(Point p){
        int width=eye==2?1280:640;
        return new Point((eye==1?640:0)+Math.Max(0,Math.Min(width-1,p.X*width/viewport.Width)),
            Math.Max(0,Math.Min(479,p.Y*480/viewport.Height)));
    }
    void FinishGesture(object sender,MouseEventArgs e){
        if(!pressed||!control||paused||sending||!viewport.Visible)return;
        pressed=false;viewport.Capture=false;
        Point end=MapPoint(e.Location);
        int ms=Math.Min(1500,Math.Max(120,Environment.TickCount-downAt));
        string pos=down.X+" "+down.Y;
        string cmd=e.Button==MouseButtons.Right?"keyevent 4":
            Math.Abs(end.X-down.X)+Math.Abs(end.Y-down.Y)<10&&ms<550?"tap "+pos:"swipe "+pos+" "+end.X+" "+end.Y+" "+ms;
        SendCommand("input "+cmd,"画面操作");
    }
    void LayoutVideo(){
        if(WindowState==FormWindowState.Minimized)return;
        pressed=false;Invalidate();
        for(int i=0;i<3;i++){eyes[i].BackColor=i==eye?accent:card;eyes[i].ForeColor=i==eye?Color.White:ink;}
        zoom.Text=wide?"显示侧栏":"放大画面";
        foreach(Control c in Controls)
            if(c.Top>=73 && c.Anchor.HasFlag(AnchorStyles.Right))c.Visible=!wide;
        int w=ClientSize.Width-(wide?48:392),h=ClientSize.Height-210;
        video.SetBounds(24,132,w,h);
        pause.Left=w+24-pause.Width; mouse.Left=pause.Left-10-mouse.Width;
        hint.SetBounds(24,ClientSize.Height-68,w,56);
        if(hwnd!=IntPtr.Zero||raw){
            double aspect=eye==2?8.0/3:4.0/3;
            int vw=Math.Min(w,(int)(h*aspect)),vh=(int)(vw/aspect);
            viewport.SetBounds((w-vw)/2,(h-vh)/2,vw,vh);
            if(raw)viewport.Invalidate();
            else MoveWindow(hwnd,eye==1?-vw:0,0,eye==2?vw:2*vw,vh,true);
        }
    }
    void StopTablet(){
        if(tablet!=null){
            try{
                tablet.StandardInput.Close();
                if(!tablet.WaitForExit(1200))tablet.Kill();
            }catch(InvalidOperationException){}
            tablet.Dispose();tablet=null;
        }
        access="";share.Text="平板接入";
    }
    void SendState(){
        if(tablet==null)return;
        try{
            if(tablet.HasExited){StopTablet();return;}
            string data=Convert.ToBase64String(Encoding.UTF8.GetBytes(status.Text+"\n"+info.Text));
            tablet.StandardInput.WriteLine((control && (hwnd!=IntPtr.Zero||full!=null)?"1":"0")+" "+data);
            tablet.StandardInput.Flush();
        }catch(IOException){StopTablet();}
    }
    async void ToggleTablet(){
        if(tablet!=null){
            if(MessageBox.Show(this,access+"\n\n是否关闭平板接入并作废配对码？","平板接入",MessageBoxButtons.YesNo)==DialogResult.Yes)StopTablet();
            return;
        }
        if(serial==""||paused){MessageBox.Show(this,"请先连接眼镜并恢复投屏。");return;}
        if(MessageBox.Show(this,"仅在可信局域网启用。画面通过 HTTP 传输，未加密。\n电脑开启操控后，已配对平板也可启用触控。是否继续？","启用平板接入",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
        share.Enabled=false;
        try{
            var psi=new ProcessStartInfo("node.exe","\""+tabletFile+"\" "+serial){
                UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,StandardOutputEncoding=Encoding.UTF8};
            psi.EnvironmentVariables["ADB"]=adb;
            var p=tablet=Process.Start(psi);
            var read=p.StandardOutput.ReadLineAsync();
            await Task.WhenAny(read,Task.Delay(5000));
            if(closing||tablet!=p)return;
            if(!read.IsCompleted||String.IsNullOrEmpty(read.Result)||!read.Result.StartsWith("http://"))
                throw new Exception("无法启动平板服务。请检查局域网和端口 5286。");
            access=read.Result.Replace("|","\n配对码    ");
            share.Text="平板已开启";SendState();
            MessageBox.Show(this,"平板连接相同 Wi-Fi，在浏览器打开\n"+access+"\n\n再次点击「平板已开启」可查看配对码或关闭接入。","平板接入");
        }catch(Exception ex){StopTablet();MessageBox.Show(this,ex.Message);}
        finally{if(!closing)share.Enabled=true;}
    }
    static string Run(string args){
        var psi=new ProcessStartInfo(adb,args){UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8};
        using(var p=Process.Start(psi)){
            var read=p.StandardOutput.ReadToEndAsync();p.StandardError.ReadToEndAsync();
            if(!p.WaitForExit(6000)){p.Kill();throw new Exception("设备查询超时");}
            if(p.ExitCode!=0 || !read.Wait(1000))throw new Exception("设备查询失败");
            return read.Result.Trim();
        }
    }
    static string Shell(string id,string cmd){return Run("-s "+id+" shell \""+cmd+"\"");}
    static string Field(string s,string pattern){
        var m=Regex.Match(s,pattern);return m.Success?m.Groups[1].Value:"未知";
    }
    static string Focus(string s){return Field(s,@"mCurrentFocus=.*?\su\d+\s+([\w.]+)");}
    async void Remote(string[] row){
        if(!control||paused||sending||serial=="")return;
        if((row[0]=="camera"||row[0]=="focus")&&MessageBox.Show(this,"将向眼镜发送相机按键，可能打开相机或拍照。是否继续？","相机操作",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
        if(!control||paused||serial=="")return;
        SendCommand(row[2],row[1]);
        await Task.Delay(650);
        if(!closing)RefreshDevices();
        if(row[0]=="home"){
            await Task.Delay(4500);
            if(!closing&&control&&info.Text.Contains("link.ironip.glasses.display"))
                hint.Text="A5 已回到前台。请检查实验工作台是否正在自动唤醒眼镜。";
        }
    }
    async void SendCommand(string cmd,string label){
        if(sending||!control||paused||serial=="")return;
        string id=serial;sending=true;
        feedback.Text="正在发送…";
        try{
            string result=await Task.Run(()=>Shell(id,cmd));
            if(control)feedback.Text=result.Contains("Error:")?"操作失败":label+"  ·  已发送";
        }catch{feedback.Text="输入失败，请检查连接";}
        finally{sending=false;}
    }
    async void RefreshDevices(){
        if(busy||closing)return;busy=true;
        try{
            string list=await Task.Run(()=>Run("devices -l"));
            var lines=Regex.Matches(list,@"(?m)^([a-zA-Z0-9_.:-]+)\s+device\s+([^\r\n]+)").Cast<Match>().ToArray();
            var glasses=lines.Where(m=>Regex.IsMatch(m.Value,"RayNeoX3|ARGF20|MercuryLiteXR",RegexOptions.IgnoreCase)).ToArray();
            string id=glasses.Length==1?glasses[0].Groups[1].Value:"";
            string detail="",state=glasses.Length>1?"请仅保留一条眼镜连接":"未检测到已授权的 X3 Pro";
            if(id!=""){
                string d=await Task.Run(()=>Shell(id,"dumpsys battery | grep -E 'level:|temperature:|USB powered'; dumpsys window | grep mCurrentFocus; dumpsys power | grep mWakefulness=; pidof link.ironip.glasses.display; true"));
                int t;string temp=int.TryParse(Field(d,@"temperature:\s*(\d+)"),out t)?(t/10.0).ToString("0.0")+" ℃":"未知";
                state="RayNeo X3 Pro     /     已连接     ·     "+DateTime.Now.ToString("HH:mm:ss");
                detail="电量    "+Field(d,@"level:\s*(\d+)")+" %          电池    "+temp+
                    "\n\nUSB 供电    "+(d.Contains("USB powered: true")?"是":"未检测到")+"       "+(d.Contains("=Awake")?"已唤醒":Field(d,@"mWakefulness=(\w+)"))+
                    "\n\n前台应用\n"+Focus(d)+"\n\nA5 显示端    "+(Regex.IsMatch(d,@"(?m)^\d+( \d+)*$")?"进程在运行":"未见进程");
            }
            if(closing)return;
            status.Text=state;info.Text=detail.Replace("前台应用\n","前台    ");
            try{
                var ports=IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners().Select(p=>p.Port).ToArray();
                dualHosts=ports.Contains(5193)&&ports.Contains(5195);
            }catch(NetworkInformationException){dualHosts=false;}
            ShowHint();
            if(serial!=id){StopTablet();serial=id;control=false;failures=0;Restart();}
            SendState();
        }catch(Exception ex){
            if(!closing){status.Text=ex.Message;info.Text="等待重新连接";serial="";control=false;Restart();}
        }finally{busy=false;}
    }
    void StopStream(){
        var previous=hwnd; hwnd=IntPtr.Zero;
        if(stream==null)return;
        try{
            if(!stream.HasExited){
                var window=previous;
                if(window==IntPtr.Zero)window=FindWindow(null,title);if(window!=IntPtr.Zero)PostMessage(window,16,0,0);
                if(!stream.WaitForExit(900)){stream.Kill();stream.WaitForExit(1000);}
            }
        }catch(InvalidOperationException){}
        stream.Dispose();stream=null;
    }
    void UpdateMode(){
        pressed=false;
        viewport.Cursor=control?Cursors.Hand:Cursors.Default;
        mouse.Enabled=!paused&&serial!="";
        feedback.Text=control?"已允许操控":"请先开启操控";
        foreach(var key in keys){
            key.Enabled=control;
            key.BackColor=control&&key.Name=="ok"?accent:card;
            key.ForeColor=control&&key.Name=="ok"?Color.White:ink;
        }
        mouse.Text=control?"操控中   ·   点击锁定":"仅监看   ·   开启操控";
        mouse.BackColor=control?accent:card;
        mouse.ForeColor=control?Color.White:ink;
        pause.Text=paused?"恢复投屏":"暂停投屏";
        ShowHint();
    }
    void ShowHint(){
        hint.ForeColor=dualHosts?Color.FromArgb(155,80,13):muted;
        hint.Text=dualHosts?"检测到两个实验端口同时开启（5193、5195）。若眼镜反复响或跳回 A5，请检查两个工作台的自动唤醒。":
            raw?"原图模式 · 直接读取眼镜截图，刷新较慢。点击「视频」恢复实时投屏。":
            control?"左键点击或拖动，右键返回。画面重叠时可切换「原图」核对。":"仅监看    /    电脑和平板均禁止输入。画面重叠时可切换「原图」核对。";
    }
    void Restart(){
        generation++;
        if(full!=null){full.Dispose();full=null;}
        original.Text=raw?"视频":"原图";
        original.BackColor=raw?accent:card;original.ForeColor=raw?Color.White:ink;
        if(paused||serial=="")StopTablet();else SendState();
        StopStream();viewport.Visible=false;LayoutVideo();UpdateMode();
        empty.Visible=true;empty.Text=paused?"投屏已暂停":serial==""?"等待眼镜连接":"正在接收画面…";
        if(paused||serial=="")return;
        if(raw){ReadFrame();return;}
        title="A5Video-"+Guid.NewGuid().ToString("N");error="";
        string args="--serial="+serial+" --window-title="+title+" --window-borderless --window-x=-3000 --window-y=0 --port=28260:28279 --no-audio --no-power-on --max-fps=30 --video-bit-rate=4M "+
            "--no-control";
        var psi=new ProcessStartInfo(mirror,args){UseShellExecute=false,CreateNoWindow=true,RedirectStandardError=true,RedirectStandardOutput=true};
        psi.EnvironmentVariables["ADB"]=adb;
        stream=new Process{StartInfo=psi};
        stream.ErrorDataReceived+=delegate(object o,DataReceivedEventArgs e){if(e.Data!=null&&e.Data.Contains("ERROR"))error=e.Data;};
        try{stream.Start();stream.BeginErrorReadLine();stream.BeginOutputReadLine();}
        catch(System.ComponentModel.Win32Exception ex){stream.Dispose();stream=null;control=false;paused=true;Restart();empty.Text=ex.Message;return;}started=DateTime.Now;
    }
    static Bitmap CaptureFrame(string id){
        var psi=new ProcessStartInfo(adb,"-s "+id+" exec-out screencap -p"){
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true};
        using(var p=Process.Start(psi))
        using(var data=new MemoryStream()){
            var copy=p.StandardOutput.BaseStream.CopyToAsync(data);
            if(!p.WaitForExit(5000)){p.Kill();throw new IOException();}
            if(!copy.Wait(800)||p.ExitCode!=0)throw new IOException();
            data.Position=0;
            using(var image=new Bitmap(data)){
                if(image.Width!=1280||image.Height!=480)throw new IOException();
                return new Bitmap(image);
            }
        }
    }
    async void ReadFrame(){
        if(reading||closing||paused||serial==""||!raw||WindowState==FormWindowState.Minimized)return;
        reading=true;int seq=generation;string id=serial;
        try{
            var next=await Task.Run(()=>CaptureFrame(id));
            if(closing||seq!=generation){next.Dispose();return;}
            var previous=full;full=next;
            if(previous!=null)previous.Dispose();
            empty.Visible=false;viewport.Visible=true;viewport.Invalidate();
            if(previous==null)SendState();
        }catch{
            if(seq==generation&&!closing){
                control=false;UpdateMode();SendState();viewport.Visible=false;
                empty.Text="原图读取失败，正在重试";empty.Visible=true;
            }
        }finally{reading=false;}
    }
    void Watch(){
        if(raw){ReadFrame();return;}
        if(stream==null)return;
        if(stream.HasExited||(hwnd==IntPtr.Zero&&(DateTime.Now-started).TotalSeconds>10)){
            control=false;
            if(++failures>=3){string why=error;paused=true;Restart();empty.Text="投屏中断，请检查连接后恢复投屏\n"+why;}
            else Restart();
            return;
        }
        if(hwnd==IntPtr.Zero){
            var h=FindWindow(null,title);if(h==IntPtr.Zero)return;
            SetWindowLong(h,-16,(GetWindowLong(h,-16) & 0x7fffffff) | 0x40000000);
            SetParent(h,viewport.Handle);
            if(GetParent(h)!=viewport.Handle)return;
            EnableWindow(h,false);
            hwnd=h;LayoutVideo();empty.Visible=false;viewport.Visible=true;ready=DateTime.Now;SendState();
        }
        if((DateTime.Now-ready).TotalSeconds<2)return;
        failures=0;
    }
    [STAThread] static void Main(string[] args){
        SetProcessDPIAware();Application.EnableVisualStyles();
        using(var mutex=new System.Threading.Mutex(false,@"Local\A5RayNeoDashboard")){
            if(!mutex.WaitOne(0)){MessageBox.Show("眼镜操控台已运行。");return;}
            try{
                var dir=Path.GetFullPath(Path.Combine(args[0],@".a5-local\scrcpy"));
                tabletFile=Path.GetFullPath(Path.Combine(args[0],@"a5-glasses-console\tablet.mjs"));
                mirror=Path.Combine(dir,"scrcpy.exe");
                adb=File.Exists(@"E:\Android\platform-tools\adb.exe")?@"E:\Android\platform-tools\adb.exe":Path.Combine(dir,"adb.exe");
                if(!File.Exists(mirror)||!File.Exists(adb)||!File.Exists(Path.Combine(dir,"scrcpy-server")))throw new Exception("缺少 .a5-local 下的投屏组件");
                Application.Run(new Dashboard());
            }catch(Exception ex){MessageBox.Show(ex.Message);}
            finally{mutex.ReleaseMutex();}
        }
    }
}

