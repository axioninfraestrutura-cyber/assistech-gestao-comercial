// AssisPrint Agente: o app do computador (AssisPrint.exe). Abre sem administrador, para o técnico da empresa ver se o agente
// está rodando bem: última coleta, o que cada etapa fez e se enviou ao AssisPrint, histórico, configurações e diagnóstico.
// Lê C:\ProgramData\AssisPrint-Painel\status.json, gravado pelo agente a cada coleta (sem o token nem dados secretos).
// O que precisa de administrador (coletar agora, mudar opções, ver o registro completo) pede o UAC na hora.
//   AssisPrint.exe              abre o painel (uma janela só; se já estiver aberta, traz para a frente)
//   AssisPrint.exe /bandeja     ícone ao lado do relógio (iniciado com o Windows, se escolhido na instalação)
//   AssisPrint.exe /fotos <pasta> [/dados <pasta>]   grava imagens das telas (testes)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("AssisPrint Agente")]
[assembly: AssemblyProduct("AssisPrint Agente")]
[assembly: AssemblyCompany("Assistech")]

static class App
{
    public const string TITULO = "AssisPrint Agente";
    public const string TAREFA = "AssisPrint Agente";
    public const string PORTAL = "https://axioninfraestrutura-cyber.github.io/assistech-gestao-comercial/assisprint/";
    public const string URL_PADRAO = "https://oixkzrwjpxxlhuymethx.supabase.co";
    public static string PastaDados = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "AssisPrint-Painel");
    public static readonly string PastaAgente = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "AssisPrint");
    public static readonly string ExeAgente = Path.Combine(Environment.GetEnvironmentVariable("ProgramW6432") ?? Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"AssisPrint\AssisPrint-Agente.exe");
    public const string CHAVE_INICIAR = @"Software\Microsoft\Windows\CurrentVersion\Run";

    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string titulo);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    [STAThread]
    static int Main(string[] args)
    {
        ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;   // TLS 1.2
        string fotos = null; bool bandeja = false;
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i].TrimStart('/', '-').ToLowerInvariant();
            if (a == "bandeja") bandeja = true;
            else if (a == "fotos" && i + 1 < args.Length) fotos = args[++i];
            else if (a == "dados" && i + 1 < args.Length) PastaDados = args[++i];
        }
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        if (fotos != null) { var f = new Painel(); f.Fotografar(fotos); return 0; }
        if (bandeja)
        {
            bool novo; Trava = new Mutex(true, @"Local\AssisPrintBandeja", out novo);
            if (!novo) return 0;
            Application.Run(new Bandeja());
            return 0;
        }
        bool primeiro; Trava = new Mutex(true, @"Local\AssisPrintPainel", out primeiro);
        if (!primeiro)
        {
            IntPtr h = FindWindow(null, TITULO);
            if (h != IntPtr.Zero) { if (IsIconic(h)) ShowWindow(h, 9); SetForegroundWindow(h); }
            return 0;
        }
        IniciarBandejaSeLigada();
        Application.Run(new Painel());
        return 0;
    }

    // ícone ao lado do relógio: ligado na instalação (Run do Windows); se não estiver rodando, sobe junto com o painel
    public static bool BandejaLigada()
    {
        try { using (var k = Registry.LocalMachine.OpenSubKey(CHAVE_INICIAR)) return k != null && k.GetValue(TITULO) != null; } catch { return false; }
    }
    static void IniciarBandejaSeLigada()
    {
        if (!BandejaLigada()) return;
        bool livre; using (var m = new Mutex(false, @"Local\AssisPrintBandeja")) { livre = m.WaitOne(0); if (livre) m.ReleaseMutex(); }
        if (livre) try { Process.Start(Caminho, "/bandeja"); } catch { }
    }

    // ------------------------------------------------------------------ dados (status.json)
    static readonly JavaScriptSerializer Ser = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    public static Dictionary<string, object> LerStatus(out string erro)
    {
        erro = null;
        string arq = Path.Combine(PastaDados, "status.json");
        if (!File.Exists(arq)) { erro = Directory.Exists(PastaDados) ? "sem-arquivo" : "sem-pasta"; return null; }
        for (int i = 0; i < 3; i++)
        {
            try { return Ser.DeserializeObject(File.ReadAllText(arq, Encoding.UTF8)) as Dictionary<string, object>; }
            catch (IOException) { Thread.Sleep(300); }
            catch (Exception e) { erro = e.Message; return null; }
        }
        erro = "arquivo em uso"; return null;
    }
    public static DateTime ArquivoAlterado() { try { return File.GetLastWriteTimeUtc(Path.Combine(PastaDados, "status.json")); } catch { return DateTime.MinValue; } }

    public static object G(object o, params string[] cam)
    {
        foreach (string c in cam) { var d = o as Dictionary<string, object>; if (d == null || !d.TryGetValue(c, out o)) return null; }
        return o;
    }
    public static string S(object o, params string[] cam) { object v = G(o, cam); return v == null ? null : Convert.ToString(v, CultureInfo.InvariantCulture); }
    public static bool B(object o, params string[] cam) { object v = G(o, cam); return v is bool && (bool)v; }
    public static double N(object o, params string[] cam) { object v = G(o, cam); try { return v == null ? 0 : Convert.ToDouble(v, CultureInfo.InvariantCulture); } catch { return 0; } }
    public static object[] A(object o, params string[] cam) { return G(o, cam) as object[] ?? new object[0]; }
    public static DateTime? D(object o, params string[] cam)
    {
        string s = S(o, cam); DateTime d;
        if (string.IsNullOrEmpty(s)) return null;
        if (DateTime.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out d)) return d.Kind == DateTimeKind.Unspecified ? d : d.ToLocalTime();
        return null;
    }

    // ------------------------------------------------------------------ textos
    static readonly CultureInfo BR = new CultureInfo("pt-BR");
    public static string Quando(DateTime? d)
    {
        if (d == null) return "—";
        DateTime v = d.Value, hoje = DateTime.Today;
        if (v.Date == hoje) return "hoje às " + v.ToString("HH:mm");
        if (v.Date == hoje.AddDays(-1)) return "ontem às " + v.ToString("HH:mm");
        if (v.Date == hoje.AddDays(1)) return "amanhã às " + v.ToString("HH:mm");
        return v.ToString("dd/MM/yyyy HH:mm", BR);
    }
    public static string Ha(DateTime? d)
    {
        if (d == null) return "nunca";
        TimeSpan t = DateTime.Now - d.Value;
        if (t.TotalSeconds < 0) return "agora";
        if (t.TotalSeconds < 60) return "há menos de 1 min";
        if (t.TotalMinutes < 60) return "há " + (int)t.TotalMinutes + " min";
        if (t.TotalHours < 24) return "há " + (int)t.TotalHours + " h" + (t.Minutes >= 5 && t.TotalHours < 6 ? " " + t.Minutes + " min" : "");
        int dias = (int)t.TotalDays; return "há " + dias + (dias == 1 ? " dia" : " dias");
    }
    public static string Duracao(double s) { return s < 60 ? Math.Round(s) + " s" : (int)(s / 60) + " min " + (int)(s % 60) + " s"; }

    // situação geral: 0 sem dados, 1 ok, 2 aviso, 3 erro, 4 parado
    public static int Situacao(Dictionary<string, object> st, out string titulo, out string texto)
    {
        if (st == null) { titulo = "Sem informações"; texto = "O agente ainda não gravou nenhuma coleta neste computador. Se acabou de instalar, aguarde 1 minuto."; return 0; }
        DateTime? em = D(st, "gerado_em");
        if (em == null || (DateTime.Now - em.Value).TotalMinutes > 45)
        {
            titulo = "Agente parado"; texto = "A última coleta foi " + Ha(em) + ". O agente roda a cada 15 minutos: confira se o computador ficou desligado ou se a tarefa do Windows foi desativada."; return 4;
        }
        string r = S(st, "ultima", "resultado");
        if (r == "erro") { titulo = "Com erro"; texto = "A última coleta teve erro em alguma etapa. Veja abaixo qual e o motivo."; return 3; }
        if (r == "aviso") { titulo = "Funcionando, com aviso"; texto = "O agente está rodando, mas alguma etapa precisa de atenção."; return 2; }
        titulo = "Funcionando normalmente"; texto = "O agente está rodando e enviando as informações ao AssisPrint."; return 1;
    }

    // ------------------------------------------------------------------ ações com administrador
    // caminho do app guardado ao abrir: numa atualização o arquivo em uso é renomeado e o novo entra neste mesmo caminho
    public static string Caminho = Application.ExecutablePath;
    public static Mutex Trava;
    public static bool TemVersaoNova()
    {
        try { return new Version(FileVersionInfo.GetVersionInfo(Caminho).FileVersion) > Assembly.GetExecutingAssembly().GetName().Version; } catch { return false; }
    }
    public static void Reiniciar(string args)
    {
        try { if (Trava != null) { Trava.ReleaseMutex(); Trava.Close(); Trava = null; } } catch { }
        try { Process.Start(Caminho, args); } catch { }
        Application.Exit();
    }

    public static Process Admin(string exe, string args)
    {
        var p = new ProcessStartInfo(exe, args) { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden };
        try { return Process.Start(p); }
        catch (System.ComponentModel.Win32Exception e) { if (e.NativeErrorCode == 1223) return null; throw; }   // 1223: o usuário cancelou o UAC
    }
    // a pasta do programa só abre para administradores: o Windows nem deixa o usuário comum pedir o .exe com "runas"
    // (Acesso negado). O cmd elevado é quem abre o AssisPrint-Agente.exe, e o código de saída dele volta pelo cmd.
    public static Process AdminAgente(string args) { return Admin("cmd.exe", "/d /s /c \"\"" + ExeAgente + "\" " + args + "\""); }
    public static bool ColetarAgora(IWin32Window dono, bool atualizar)
    {
        // atualizar: o arquivo "atualizar-agora" faz o agente atualizar antes de coletar, gravando o progresso para a barra
        string cmd = (atualizar ? "del /q \"" + Path.Combine(PastaAgente, "atualizacao.json") + "\" & del /q \"" + Path.Combine(PastaDados, "atualizando.json") + "\" & type nul > \"" + Path.Combine(PastaAgente, "atualizar-agora") + "\" & " : "") + "schtasks /Run /TN \"" + TAREFA + "\"";
        try
        {
            Process p = Admin("cmd.exe", "/c " + cmd);
            if (p == null) return false;
            p.WaitForExit(15000);
            if (p.HasExited && p.ExitCode != 0) { MessageBox.Show(dono, "O Windows não iniciou a coleta (código " + p.ExitCode + "). Confira se o agente está instalado.", TITULO, MessageBoxButtons.OK, MessageBoxIcon.Warning); return false; }
            return true;
        }
        catch (Exception e) { MessageBox.Show(dono, "Não consegui iniciar a coleta: " + e.Message, TITULO, MessageBoxButtons.OK, MessageBoxIcon.Warning); return false; }
    }
    public static void Abrir(string alvo) { try { Process.Start(new ProcessStartInfo(alvo) { UseShellExecute = true }); } catch { } }

    // teste de conexão com o AssisPrint (sem token: só confere se o servidor responde)
    public static string TestarConexao(string url, out bool ok)
    {
        ok = false;
        var sw = Stopwatch.StartNew();
        try
        {
            var r = (HttpWebRequest)WebRequest.Create((url ?? URL_PADRAO).TrimEnd('/') + "/functions/v1/coleta");
            r.Method = "OPTIONS"; r.Timeout = 10000; r.ReadWriteTimeout = 10000; r.UserAgent = "AssisPrint-Painel";
            using (var resp = (HttpWebResponse)r.GetResponse()) { ok = (int)resp.StatusCode < 500; }
            return ok ? "Conectado (" + sw.ElapsedMilliseconds + " ms)" : "O AssisPrint respondeu com erro";
        }
        catch (WebException e)
        {
            var resp = e.Response as HttpWebResponse;
            if (resp != null && (int)resp.StatusCode < 500) { ok = true; return "Conectado (" + sw.ElapsedMilliseconds + " ms)"; }
            if (e.Status == WebExceptionStatus.NameResolutionFailure) return "Sem internet ou DNS bloqueado";
            if (e.Status == WebExceptionStatus.Timeout) return "Sem resposta (firewall ou internet lenta)";
            if (e.Status == WebExceptionStatus.TrustFailure || e.Status == WebExceptionStatus.SecureChannelFailure) return "Conexão segura bloqueada (proxy ou antivírus)";
            return "Sem conexão: " + e.Message;
        }
        catch (Exception e) { return "Sem conexão: " + e.Message; }
    }

    public static Image Logo()
    {
        try
        {
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("icone.png"))
            { var ms = new MemoryStream(); s.CopyTo(ms); return Image.FromStream(ms); }
        }
        catch { return null; }
    }
    public static Icon Icone() { try { return Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { return SystemIcons.Application; } }
}

// ====================================================================== janela
class Painel : Form
{
    static readonly Color Roxo = Color.FromArgb(0x4A, 0x1F, 0xE0), RoxoClaro = Color.FromArgb(0xF3, 0xF0, 0xFF), Fundo = Color.FromArgb(0xF6, 0xF5, 0xFB),
        Titulo = Color.FromArgb(0x1C, 0x16, 0x45), Cinza = Color.FromArgb(0x66, 0x62, 0x7D), Borda = Color.FromArgb(0xE2, 0xDE, 0xEE),
        Verde = Color.FromArgb(0x11, 0x84, 0x48), Vermelho = Color.FromArgb(0xC2, 0x26, 0x26), Amarelo = Color.FromArgb(0xB4, 0x6A, 0x00), Apagado = Color.FromArgb(0x9A, 0x96, 0xAE);
    const string FONTE = "Segoe UI";
    // tudo é desenhado em "pontos de 96 dpi" e multiplicado por K (zoom do Windows), sem passar do tamanho da tela
    const int LAT = 220, W = 1000, H = 640, M = 26;
    static float K = 1f;
    static Font F(float pt, FontStyle s = FontStyle.Regular) { return new Font(FONTE, pt * 4f / 3f * K, s, GraphicsUnit.Pixel); }
    static Font F1(float pt, FontStyle s = FontStyle.Regular) { return new Font(FONTE, pt * 4f / 3f, s, GraphicsUnit.Pixel); }   // dentro de ScaleTransform
    static Rectangle R(int x, int y, int w, int h) { return new Rectangle((int)(x * K), (int)(y * K), (int)(w * K), (int)(h * K)); }
    static readonly string[] NOMES = { "Visão geral", "Impressoras", "Histórico", "Configurações", "Diagnóstico" };
    static readonly string[] SUBS = { "Como o agente está neste computador agora.", "Instale as impressoras do servidor e escolha a padrão.", "Cada coleta do agente: quando rodou, quanto demorou e o que enviou.",
        "O que o agente coleta neste computador e o que está ligado no AssisPrint.", "Testes rápidos para descobrir por que algo não chegou ao AssisPrint." };

    Dictionary<string, object> st; string erroLeitura; DateTime lido = DateTime.MinValue;
    Panel lateral, topo, area; Label lbTitulo, lbSub; Button btAtualizar; int pagina; Image logo;
    readonly System.Windows.Forms.Timer relogio = new System.Windows.Forms.Timer { Interval = 5000 };
    string conexao = "Testando…"; int conexaoOk = 0;   // 0 testando, 1 ok, 2 falhou
    bool aguardandoColeta; DateTime coletaPedida;

    public Painel()
    {
        AutoScaleMode = AutoScaleMode.None;
        using (Graphics g0 = CreateGraphics()) K = g0.DpiX / 96f;
        Rectangle tela = Screen.FromPoint(Cursor.Position).WorkingArea;
        float caber = Math.Min((tela.Width - 24) / (float)W, (tela.Height - 48) / (float)(H + 34));
        if (K > caber) K = Math.Max(0.75f, caber);
        Font = F(9.75f); Text = App.TITULO; Icon = App.Icone();
        FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size((int)(W * K), (int)(H * K)); BackColor = Fundo; logo = App.Logo();
        DoubleBuffered = true;

        lateral = new Panel { Bounds = R(0, 0, LAT, H) };
        Duplo(lateral); lateral.Paint += PintarLateral; lateral.MouseClick += ClicarLateral;
        lateral.MouseMove += delegate(object o, MouseEventArgs e) { Point p = Logico(e.Location); lateral.Cursor = ItemEm(p) >= 0 || LinkPortal(p) ? Cursors.Hand : Cursors.Default; };
        topo = new Panel { Bounds = R(LAT, 0, W - LAT, 86), BackColor = Color.White };
        Duplo(topo); topo.Paint += PintarTopo;
        lbTitulo = new Label { Bounds = R(M, 12, 380, 32), Font = F(16f, FontStyle.Bold), ForeColor = Titulo, BackColor = Color.Transparent };
        lbSub = new Label { Bounds = R(M + 1, 46, 380, 36), Font = F(9f), ForeColor = Cinza, BackColor = Color.Transparent };
        btAtualizar = Botao("↻ Atualizar", false); btAtualizar.Bounds = R(W - LAT - M - 112, 25, 112, 36);
        btAtualizar.Click += delegate { Carregar(true); TestarConexao(); };
        topo.Controls.AddRange(new Control[] { lbTitulo, lbSub, btAtualizar });
        area = new Panel { Bounds = R(LAT, 86, W - LAT, H - 86), BackColor = Fundo, AutoScroll = true };
        Controls.Add(area); Controls.Add(topo); Controls.Add(lateral);

        relogio.Tick += delegate
        {
            if (!ocupadoImp && OwnedForms.Length == 0 && App.TemVersaoNova()) { relogio.Stop(); App.Reiniciar(""); return; }
            if (App.ArquivoAlterado() != lido) { Carregar(false); if (aguardandoColeta) { aguardandoColeta = false; Aviso("Coleta concluída: as informações foram atualizadas."); } }
            else if (aguardandoColeta && (DateTime.Now - coletaPedida).TotalMinutes > 4) aguardandoColeta = false;
            topo.Invalidate();
        };
        Shown += delegate { relogio.Start(); TestarConexao(); };
        Carregar(true);
    }

    static void Duplo(Control c) { typeof(Control).GetProperty("DoubleBuffered", BindingFlags.Instance | BindingFlags.NonPublic).SetValue(c, true, null); }

    void Carregar(bool forcar)
    {
        DateTime alt = App.ArquivoAlterado();
        if (!forcar && alt == lido) return;
        st = App.LerStatus(out erroLeitura); lido = alt;
        Mostrar(pagina);
    }

    void TestarConexao()
    {
        conexaoOk = 0; conexao = "Testando…"; if (pagina == 0 || pagina == 4) Mostrar(pagina);
        string url = App.S(st, "servidor");
        var t = new Thread(delegate()
        {
            bool ok; string r = App.TestarConexao(url, out ok);
            try { BeginInvoke((MethodInvoker)delegate { conexao = r; conexaoOk = ok ? 1 : 2; if (pagina == 0 || pagina == 4) Mostrar(pagina); }); } catch { }
        }) { IsBackground = true };
        t.Start();
    }

    void Mostrar(int p)
    {
        pagina = p; lbTitulo.Text = NOMES[p]; lbSub.Text = SUBS[p];
        int rolagem = area.VerticalScroll.Value;
        area.SuspendLayout();
        while (area.Controls.Count > 0) { Control c = area.Controls[0]; area.Controls.RemoveAt(0); c.Dispose(); }
        area.AutoScrollPosition = new Point(0, 0);
        if (p == 0) PaginaGeral(); else if (p == 1) PaginaImpressoras(); else if (p == 2) PaginaHistorico(); else if (p == 3) PaginaConfig(); else PaginaDiagnostico();
        // espaço no fim da rolagem; depois tudo vai para o zoom da tela
        area.Controls.Add(new Panel { Bounds = new Rectangle(0, AlturaUsada() + 8, 10, 20), BackColor = Fundo });
        foreach (Control c in area.Controls) c.Scale(new SizeF(K, K));
        area.ResumeLayout();
        lateral.Invalidate(); topo.Invalidate();
    }
    int AlturaUsada() { int y = 0; foreach (Control c in area.Controls) y = Math.Max(y, c.Bottom); return y; }
    int Largura { get { return W - LAT - 2 * M - (int)Math.Ceiling(SystemInformation.VerticalScrollBarWidth / K); } }
    static Point Logico(Point p) { return new Point((int)(p.X / K), (int)(p.Y / K)); }

    // ------------------------------------------------------------------ Visão geral
    void PaginaGeral()
    {
        string tit, txt; int sit = App.Situacao(st, out tit, out txt);
        int y = 20;
        Color cor = CorSituacao(sit);
        var hero = Cartao(M, y, Largura, 124);
        hero.Paint += delegate(object o, PaintEventArgs e)
        {
            Graphics g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.ScaleTransform(K, K);
            using (var b = new SolidBrush(cor)) g.FillRectangle(b, 0, 0, 6, hero.Height / K);
            var c = new Rectangle(24, 32, 56, 56);
            using (var b = new SolidBrush(Color.FromArgb(34, cor))) g.FillEllipse(b, c);
            Simbolo(g, sit, cor, c);
        };
        int tw = Largura - 98 - 196;
        Rot(hero, tit, 98, 16, tw, 30, 15f, FontStyle.Bold, cor);
        Rot(hero, txt, 99, 48, tw, 42, 9.25f, FontStyle.Regular, Titulo);
        DateTime? ult = App.D(st, "ultima", "fim"), prox = App.D(st, "tarefas", "agente", "proxima");
        if (st != null)
            Rot(hero, "Última coleta " + App.Quando(ult) + " (" + App.Ha(ult) + ")" + (App.N(st, "ultima", "segundos") > 0 ? " · durou " + App.Duracao(App.N(st, "ultima", "segundos")) : "") +
                (prox != null ? " · próxima " + App.Quando(prox) : ""), 99, 94, Largura - 120, 22, 8.75f, FontStyle.Regular, Cinza).AutoEllipsis = true;
        var btCol = Botao(aguardandoColeta ? "Coletando…" : "Coletar agora", true); btCol.Bounds = new Rectangle(Largura - 24 - 156, 30, 156, 40); btCol.Enabled = !aguardandoColeta;
        btCol.Font = F(10f, FontStyle.Bold);
        btCol.Click += delegate { PedirColeta(false); };
        hero.Controls.Add(btCol);
        y += 124 + 14;

        // versão nova publicada (ou o programa e o app atrás do agente): atualizar com um clique
        string falta = Desatualizado();
        if (falta != null)
        {
            var av = Cartao(M, y, Largura, 62); av.BackColor = Color.FromArgb(0xFF, 0xF8, 0xE6);
            Rot(av, "Atualização disponível", 18, 10, Largura - 220, 22, 10f, FontStyle.Bold, Color.FromArgb(0x9A, 0x5B, 0x00));
            Rot(av, falta, 18, 33, Largura - 220, 20, 8.75f, FontStyle.Regular, Titulo).AutoEllipsis = true;
            var bt = Botao("Atualizar agora", true); bt.Bounds = new Rectangle(Largura - 18 - 160, 13, 160, 36); av.Controls.Add(bt);
            bt.Click += delegate { PedirColeta(true); };
            y += 62 + 14;
        }

        // cartões de informação (2 x 2)
        int cw = (Largura - 12) / 2;
        string[][] info = {
            new[] { "COMPUTADOR", App.S(st, "computador", "nome") ?? Environment.MachineName, Juntar(App.S(st, "computador", "usuario"), Juntar2(string.Join(", ", Textos(App.A(st, "computador", "ips"))), App.S(st, "computador", "windows"))) },
            new[] { "EMPRESA", App.S(st, "cliente") ?? "—", "Envia para o AssisPrint da Assistech" + (App.S(st, "servidor") != null ? "\n" + new Uri(App.S(st, "servidor")).Host : "") },
            new[] { "AGENTE", "Versão " + (App.S(st, "versao") ?? "—"), VersaoTexto() + (App.S(st, "instalado_em") != null ? "\nInstalado em " + DataCurta(App.S(st, "instalado_em")) : "") },
            new[] { "CONEXÃO COM O ASSISPRINT", conexao, conexaoOk == 1 ? "Internet e servidor respondendo" : conexaoOk == 2 ? "Libere https://*.supabase.co (porta 443)\nno firewall ou proxy" : "Testando agora…" },
        };
        for (int i = 0; i < 4; i++)
        {
            var c = Cartao(M + (i % 2) * (cw + 12), y + (i / 2) * 104, cw, 92);
            Rot(c, info[i][0], 16, 12, cw - 28, 18, 8f, FontStyle.Bold, Cinza);
            var v = Rot(c, info[i][1], 16, 30, cw - 28, 26, 11.5f, FontStyle.Bold, i == 3 ? (conexaoOk == 1 ? Verde : conexaoOk == 2 ? Vermelho : Titulo) : Titulo); v.AutoEllipsis = true;
            Rot(c, info[i][2], 16, 56, cw - 28, 34, 8.5f, FontStyle.Regular, Cinza).AutoEllipsis = true;
        }
        y += 2 * 104 + 12;

        Rot(area, "O que o agente fez na última coleta", M, y, 500, 24, 11.5f, FontStyle.Bold, Titulo);
        y += 30;
        object[] etapas = App.A(st, "ultima", "etapas");
        if (etapas.Length == 0) { Rot(area, st == null ? "Nenhuma coleta ainda." : "A última coleta não registrou etapas.", M, y, 500, 22, 9.5f, FontStyle.Regular, Cinza); return; }
        var lista = Cartao(M, y, Largura, etapas.Length * 64);
        int ly = 0;
        foreach (object e in etapas)
        {
            string est = App.S(e, "estado"), chave = App.S(e, "chave");
            Color ce = CorEstado(est);
            var linha = new Panel { Bounds = new Rectangle(0, ly, lista.Width, 64), BackColor = Color.Transparent };
            Duplo(linha);
            bool ultimaLinha = ly + 64 >= etapas.Length * 64;
            linha.Paint += delegate(object o, PaintEventArgs pe)
            {
                Graphics g = pe.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.ScaleTransform(K, K);
                var c = new Rectangle(20, 20, 24, 24);
                using (var b = new SolidBrush(Color.FromArgb(est == "desligado" ? 255 : 40, est == "desligado" ? Color.FromArgb(0xEE, 0xEC, 0xF4) : ce))) g.FillEllipse(b, c);
                Simbolo(g, est == "ok" ? 1 : est == "aviso" ? 2 : est == "erro" ? 3 : 5, ce, c);
                if (!ultimaLinha) using (var p = new Pen(Borda)) g.DrawLine(p, 16, 63, linha.Width / K - 16, 63);
            };
            Rot(linha, App.S(e, "nome"), 58, 10, 380, 22, 10f, FontStyle.Bold, est == "desligado" ? Apagado : Titulo);
            var r = Rot(linha, App.S(e, "resumo") ?? "", 58, 32, linha.Width - 58 - 210, 22, 9f, FontStyle.Regular, est == "erro" ? Vermelho : Cinza); r.AutoEllipsis = true;
            new ToolTip().SetToolTip(r, App.S(e, "resumo") ?? "");
            DateTime? ok = App.D(st, "ultimos_ok", chave ?? "");
            Rot(linha, EstadoTexto(est), linha.Width - 200, 10, 184, 22, 9f, FontStyle.Bold, ce).TextAlign = ContentAlignment.TopRight;
            if (est != "desligado") Rot(linha, "Último envio ok: " + App.Ha(ok), linha.Width - 220, 32, 204, 22, 8.5f, FontStyle.Regular, Cinza).TextAlign = ContentAlignment.TopRight;
            lista.Controls.Add(linha);
            ly += 64;
        }
    }

    // ------------------------------------------------------------------ atualização com barra de progresso
    // o agente (como sistema) grava em atualizando.json cada passo: perguntar, conferir a assinatura, instalar o agente,
    // trocar o programa e o app. Esta janela lê o arquivo e anda a barra.
    class JanelaAtualizacao : Form
    {
        readonly Label lbTit, lbTxt, lbPct; readonly Panel barra; readonly Button btFechar;
        readonly System.Windows.Forms.Timer tm = new System.Windows.Forms.Timer { Interval = 120 };
        readonly DateTime inicio = DateTime.Now;
        float mostrado, alvo; string estado = "esperando"; int marcha; DateTime fimEm = DateTime.MaxValue;
        public bool ReabrirApp;

        public JanelaAtualizacao(Image logo)
        {
            AutoScaleMode = AutoScaleMode.None; Text = App.TITULO; Icon = App.Icone(); BackColor = Color.White;
            FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = MinimizeBox = false; ShowInTaskbar = false; StartPosition = FormStartPosition.CenterParent;
            ClientSize = new Size((int)(480 * K), (int)(250 * K)); Font = F(9.75f);
            var pl = new Panel { Bounds = R(24, 24, 44, 44), BackColor = Color.Transparent };
            pl.Paint += delegate(object o, PaintEventArgs e) { e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic; if (logo != null) e.Graphics.DrawImage(logo, 0, 0, pl.Width, pl.Height); };
            lbTit = new Label { Bounds = R(80, 22, 380, 28), Font = F(13f, FontStyle.Bold), ForeColor = Titulo, Text = "Atualizando o AssisPrint Agente" };
            var lbSub = new Label { Bounds = R(81, 50, 380, 20), Font = F(8.75f), ForeColor = Cinza, Text = "Agente, programa e este app, direto da Assistech" };
            lbTxt = new Label { Bounds = R(24, 90, 432, 46), Font = F(9.75f), ForeColor = Titulo, Text = "Pedindo ao agente para começar…" };
            barra = new Panel { Bounds = R(24, 144, 432, 14), BackColor = Color.White };
            Duplo(barra); barra.Paint += PintarBarra;
            lbPct = new Label { Bounds = R(24, 164, 432, 20), Font = F(8.75f), ForeColor = Cinza, TextAlign = ContentAlignment.TopRight };
            btFechar = Botao("Fechar", false); btFechar.Bounds = R(336, 196, 120, 36); btFechar.Click += delegate { Close(); };
            Controls.AddRange(new Control[] { pl, lbTit, lbSub, lbTxt, barra, lbPct, btFechar });
            tm.Tick += delegate { Passo(); };
            Shown += delegate { tm.Start(); };
            FormClosed += delegate { tm.Stop(); };
        }

        void PintarBarra(object o, PaintEventArgs e)
        {
            Graphics g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
            var r = new Rectangle(0, 0, barra.Width - 1, barra.Height - 1); int raio = barra.Height / 2;
            using (var b = new SolidBrush(Color.FromArgb(0xEE, 0xEC, 0xF6))) using (var p = Arredondado(r, raio)) g.FillPath(b, p);
            Color cor = estado == "erro" ? Vermelho : estado == "ok" ? Verde : Roxo;
            if (estado == "esperando")
            {
                // ainda sem notícia do agente: um trecho correndo pela barra
                int w = r.Width / 4, x = (int)((marcha % 60) / 60f * (r.Width + w)) - w;
                g.SetClip(r); using (var b = new SolidBrush(Color.FromArgb(150, cor))) using (var p = Arredondado(new Rectangle(x, 0, w, r.Height), raio)) g.FillPath(b, p); g.ResetClip();
                return;
            }
            int largura = Math.Max(r.Height, (int)(r.Width * mostrado / 100f));
            using (var b = new LinearGradientBrush(new Rectangle(0, 0, Math.Max(1, largura), r.Height + 1), Color.FromArgb(0x6A, 0x3F, 0xF5), cor, 0f))
            using (var p = Arredondado(new Rectangle(0, 0, largura, r.Height), raio)) g.FillPath(estado == "andando" ? (Brush)b : new SolidBrush(cor), p);
        }

        public void Simular() { Passo(); }
        void Passo()
        {
            marcha++;
            if (estado == "andando" || estado == "esperando") Ler();
            mostrado += (alvo - mostrado) * 0.18f; if (Math.Abs(alvo - mostrado) < 0.3f) mostrado = alvo;
            if (estado != "esperando") lbPct.Text = (int)Math.Round(mostrado) + "%";
            barra.Invalidate();
            if (ReabrirApp && DateTime.Now >= fimEm) { tm.Stop(); Close(); }
        }

        void Ler()
        {
            Dictionary<string, object> d = null;
            try
            {
                string arq = Path.Combine(App.PastaDados, "atualizando.json");
                if (File.Exists(arq)) d = new JavaScriptSerializer().DeserializeObject(File.ReadAllText(arq, Encoding.UTF8)) as Dictionary<string, object>;
            }
            catch { }
            DateTime? em = App.D(d, "em");
            if (d == null || em == null || em.Value < inicio.AddSeconds(-10))
            {
                double s = (DateTime.Now - inicio).TotalSeconds;
                lbTxt.Text = s < 60 ? "Pedindo ao agente para começar…" : "O agente está terminando uma coleta. A atualização começa logo depois (alguns minutos). Pode fechar esta janela: ela continua sozinha.";
                return;
            }
            estado = App.S(d, "estado") ?? "andando";
            alvo = (float)Math.Max(alvo, Math.Min(100, App.N(d, "pct")));
            lbTxt.Text = App.S(d, "texto") ?? "";
            if (estado == "ok")
            {
                lbTit.Text = "Atualização concluída"; lbTit.ForeColor = Verde;
                if (App.TemVersaoNova()) { lbTxt.Text += "\nEste app foi atualizado e vai abrir de novo agora."; ReabrirApp = true; fimEm = DateTime.Now.AddSeconds(3); }
            }
            else if (estado == "erro") { lbTit.Text = "A atualização não deu certo"; lbTit.ForeColor = Vermelho; }
        }
    }

    // o agente, o programa ou este app estão atrás da versão publicada?
    static Version V3(string s) { Version v; if (s == null || !Version.TryParse(s, out v)) return null; return new Version(v.Major, v.Minor, Math.Max(0, v.Build)); }
    string Desatualizado()
    {
        if (st == null) return null;
        Version ag = V3(App.S(st, "versao")), pub = V3(App.S(st, "versao_publicada")), prog = V3(App.S(st, "programa_versao")), eu = V3(Application.ProductVersion);
        if (ag == null) return null;
        if (pub != null && pub > ag) return "Versão " + pub + " disponível (este computador está na " + ag + ").";
        Version alvo = pub != null && pub > ag ? pub : ag;
        if (prog != null && prog < alvo) return "O programa do agente está na versão " + prog + ": falta atualizar para a " + alvo + ".";
        if (eu != null && eu < alvo) return "Este app está na versão " + eu + ": falta atualizar para a " + alvo + ".";
        return null;
    }

    string VersaoTexto()
    {
        string v = App.S(st, "versao"), pub = App.S(st, "versao_publicada");
        if (st == null) return "";
        if (App.B(st, "opcoes", "atualizacao") == false) return "Atualização automática desligada";
        Version a, b;
        if (pub != null && Version.TryParse(pub, out b) && Version.TryParse(v, out a) && b > a) return "Versão " + pub + " disponível (instala sozinha)";
        return "Atualizada (confere a cada hora)";
    }

    // ------------------------------------------------------------------ Histórico
    void PaginaHistorico()
    {
        object[] hist = App.A(st, "historico");
        int y = 20;
        int n24 = 0, ok24 = 0, er24 = 0, av24 = 0;
        foreach (object h in hist)
        {
            DateTime? d = App.D(h, "inicio"); if (d == null || (DateTime.Now - d.Value).TotalHours > 24) continue;
            n24++; string r = App.S(h, "resultado"); if (r == "ok") ok24++; else if (r == "erro") er24++; else av24++;
        }
        string[][] nums = { new[] { n24.ToString(), "coletas em 24 horas" }, new[] { ok24.ToString(), "sem nenhum problema" }, new[] { av24.ToString(), "com aviso" }, new[] { er24.ToString(), "com erro" } };
        Color[] cores = { Titulo, Verde, Amarelo, Vermelho };
        int cw = (Largura - 3 * 12) / 4;
        for (int i = 0; i < 4; i++)
        {
            var c = Cartao(M + i * (cw + 12), y, cw, 78);
            Rot(c, nums[i][0], 16, 10, cw - 28, 34, 18f, FontStyle.Bold, cores[i]);
            Rot(c, nums[i][1], 17, 46, cw - 28, 22, 9f, FontStyle.Regular, Cinza);
        }
        y += 78 + 18;
        if (hist.Length == 0) { Rot(area, "Nenhuma coleta registrada ainda.", M, y, 500, 22, 9.5f, FontStyle.Regular, Cinza); return; }

        var lv = new ListView { Bounds = new Rectangle(M, y, Largura, 250), View = View.Details, FullRowSelect = true, HideSelection = false, MultiSelect = false, BorderStyle = BorderStyle.FixedSingle, Font = F(9.25f), HeaderStyle = ColumnHeaderStyle.Nonclickable };
        lv.Columns.Add("Data e hora", (int)(140 * K)); lv.Columns.Add("Duração", (int)(76 * K)); lv.Columns.Add("Resultado", (int)(104 * K)); lv.Columns.Add("Versão", (int)(62 * K)); lv.Columns.Add("Resumo", (int)((Largura - 140 - 76 - 104 - 62 - 24) * K));
        foreach (object h in hist)
        {
            string r = App.S(h, "resultado");
            int qOk = 0, qAv = 0, qEr = 0;
            foreach (object e in App.A(h, "etapas")) { string es = App.S(e, "estado"); if (es == "ok") qOk++; else if (es == "aviso") qAv++; else if (es == "erro") qEr++; }
            string resumo = (string.IsNullOrEmpty(App.S(h, "erro")) ? null : App.S(h, "erro")) ?? (qOk + " etapa(s) ok" + (qAv > 0 ? ", " + qAv + " com aviso" : "") + (qEr > 0 ? ", " + qEr + " com erro" : ""));
            var it = new ListViewItem(new[] { App.Quando(App.D(h, "inicio")), App.Duracao(App.N(h, "segundos")), r == "ok" ? "✔ Tudo certo" : r == "aviso" ? "! Com aviso" : "✖ Com erro", App.S(h, "versao") ?? "", resumo });
            it.ForeColor = r == "ok" ? Titulo : r == "aviso" ? Amarelo : Vermelho; it.Tag = h;
            lv.Items.Add(it);
        }
        area.Controls.Add(lv);
        y += 250 + 14;
        Rot(area, "Detalhe da coleta selecionada", M, y, 400, 22, 10.5f, FontStyle.Bold, Titulo);
        y += 26;
        var tx = new TextBox { Bounds = new Rectangle(M, y, Largura, 230), Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Font = new Font("Consolas", 9f * 4f / 3f * K, GraphicsUnit.Pixel), BackColor = Color.White, ForeColor = Color.FromArgb(0x33, 0x30, 0x48), BorderStyle = BorderStyle.FixedSingle };
        area.Controls.Add(tx);
        lv.SelectedIndexChanged += delegate { if (lv.SelectedItems.Count == 1) tx.Text = DetalheColeta(lv.SelectedItems[0].Tag); };
        lv.Items[0].Selected = true;
    }

    static string DetalheColeta(object h)
    {
        var sb = new StringBuilder();
        sb.AppendLine("Coleta de " + App.Quando(App.D(h, "inicio")) + " · durou " + App.Duracao(App.N(h, "segundos")) + " · agente " + App.S(h, "versao"));
        if (!string.IsNullOrEmpty(App.S(h, "erro"))) sb.AppendLine("ERRO: " + App.S(h, "erro"));
        sb.AppendLine();
        foreach (object e in App.A(h, "etapas"))
        {
            string est = App.S(e, "estado");
            sb.AppendLine((est == "ok" ? "[ OK ] " : est == "aviso" ? "[AVISO] " : est == "erro" ? "[ERRO] " : "[ -- ] ") + App.S(e, "nome") + (App.N(e, "segundos") > 0 ? "  (" + App.Duracao(App.N(e, "segundos")) + ")" : ""));
            if (App.S(e, "resumo") != null) sb.AppendLine("       " + App.S(e, "resumo"));
            foreach (object l in App.A(e, "linhas")) sb.AppendLine("         · " + Convert.ToString(l).Trim());
            sb.AppendLine();
        }
        if (App.A(h, "etapas").Length > 0 && App.A(App.A(h, "etapas")[0], "linhas").Length == 0) sb.AppendLine("(O detalhe linha a linha fica guardado só nas 30 coletas mais recentes.)");
        return sb.ToString().Replace("\n", "\r\n").Replace("\r\r\n", "\r\n");
    }

    // ------------------------------------------------------------------ Configurações
    CheckBox ckInv, ckImp, ckAud;
    void PaginaConfig()
    {
        int y = 20;
        var c1 = Cartao(M, y, Largura, 262);
        Rot(c1, "Coletas deste computador", 20, 16, 500, 24, 11.5f, FontStyle.Bold, Titulo);
        Rot(c1, "Escolhidas na instalação. Mudar pede a senha de administrador do Windows.", 20, 42, 640, 20, 9f, FontStyle.Regular, Cinza);
        ckInv = Opcao(c1, 74, "Informações deste computador", "Hardware, programas, usuário e monitores (Meus equipamentos no AssisPrint).", App.B(st, "opcoes", "inventario"));
        ckImp = Opcao(c1, 128, "Impressoras da rede", "Contadores e toner. Basta um computador por rede (de preferência o servidor).", App.B(st, "opcoes", "impressoras"));
        ckAud = Opcao(c1, 182, "Auditar impressões (Auditech)", "Só no servidor de impressão: quem imprimiu, cotas e cópias. Nunca em dois computadores da mesma fila.", App.B(st, "opcoes", "auditech"));
        Version pv; bool podeMudar = Version.TryParse(App.S(st, "programa_versao") ?? "", out pv) && pv >= new Version(1, 14);
        var bt = Botao("Salvar alterações", true); bt.Bounds = new Rectangle(c1.Width - 20 - 180, 16, 180, 38); c1.Controls.Add(bt);
        if (!podeMudar) { bt.Enabled = false; Rot(c1, "Para mudar por aqui, instale o agente de novo com o instalador mais novo (a configuração é mantida).", 20, 232, 700, 20, 8.75f, FontStyle.Italic, Amarelo); }
        bt.Click += delegate { SalvarOpcoes(); };
        y += 262 + 16;

        int cw = (Largura - 12) / 2;
        var c2 = Cartao(M, y, cw, 190);
        Rot(c2, "Ligado no AssisPrint para a empresa", 20, 16, cw - 40, 24, 11f, FontStyle.Bold, Titulo);
        bool cot = App.B(st, "recursos", "cotas"), cop = App.B(st, "recursos", "copias", "ligadas");
        object fila = App.G(st, "recursos", "fila");
        int ry = 50;
        ry = Item(c2, ry, "Cotas de impressão", App.B(st, "opcoes", "auditech") ? (cot ? "Ligadas: o vigia confere cada documento" : "Desligadas") : "Só no servidor de impressão", cot);
        ry = Item(c2, ry, "Cópia dos documentos", App.B(st, "opcoes", "auditech") ? (cop ? "Ligada: " + App.S(st, "recursos", "copias", "pasta") + " (" + App.S(st, "recursos", "copias", "dias") + " dias)" : "Desligada") : "Só no servidor de impressão", cop);
        string fl = fila == null ? "Desligada para este computador" : App.A(fila, "conexoes").Length > 0 ? "Imprime por " + string.Join(", ", Textos(App.A(fila, "conexoes"))) : (App.S(fila, "erro") ?? "Aguardando");
        Item(c2, ry, "Fila central de impressão", fl, fila != null && App.A(fila, "conexoes").Length > 0);

        var c3 = Cartao(M + cw + 12, y, cw, 190);
        Rot(c3, "Onde procura impressoras", 20, 16, cw - 40, 24, 11f, FontStyle.Bold, Titulo);
        string[] fx = Textos(App.A(st, "opcoes", "faixas")), ipsFixos = Textos(App.A(st, "opcoes", "ips"));
        string redes = !App.B(st, "opcoes", "impressoras") ? "Este computador não procura impressoras." :
            "Rede deste computador" + (fx.Length > 0 ? " e as faixas: " + string.Join(", ", fx) : "") + (ipsFixos.Length > 0 ? "\nIPs fixos: " + string.Join(", ", ipsFixos) : "") +
            "\n\nAs faixas extras são definidas no portal AssisPrint (cliente → Agente coletor).";
        Rot(c3, redes, 20, 50, cw - 40, 130, 9.25f, FontStyle.Regular, Titulo);
        y += 190 + 16;

        var c4 = Cartao(M, y, Largura, 170);
        Rot(c4, "Tarefas do Windows", 20, 16, 500, 24, 11f, FontStyle.Bold, Titulo);
        int ty = 50;
        ty = Tarefa(c4, ty, "Coleta do agente (a cada 15 minutos)", App.G(st, "tarefas", "agente"), true);
        ty = Tarefa(c4, ty, "Vigia das cotas e cópias", App.G(st, "tarefas", "cotas"), false);
        Tarefa(c4, ty, "Aviso de toner baixo na tela", App.G(st, "tarefas", "aviso_toner"), false);
    }

    CheckBox Opcao(Control pai, int y, string t, string d, bool marcado)
    {
        var ck = new CheckBox { Text = t, Bounds = new Rectangle(20, y, 600, 24), Font = F(10f, FontStyle.Bold), ForeColor = Titulo, Checked = marcado, BackColor = Color.Transparent };
        pai.Controls.Add(ck);
        Rot(pai, d, 38, y + 24, 700, 20, 8.75f, FontStyle.Regular, Cinza);
        return ck;
    }
    int Item(Control pai, int y, string t, string d, bool ligado)
    {
        var bol = new Panel { Bounds = new Rectangle(20, y + 5, 10, 10), BackColor = Color.Transparent };
        bol.Paint += delegate(object o, PaintEventArgs e) { e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; e.Graphics.ScaleTransform(K, K); using (var b = new SolidBrush(ligado ? Verde : Apagado)) e.Graphics.FillEllipse(b, 0, 0, 9, 9); };
        pai.Controls.Add(bol);
        Rot(pai, t, 38, y, pai.Width - 60, 20, 9.5f, FontStyle.Bold, Titulo);
        Rot(pai, d, 38, y + 19, pai.Width - 60, 20, 8.75f, FontStyle.Regular, Cinza).AutoEllipsis = true;
        return y + 44;
    }
    int Tarefa(Control pai, int y, string nome, object t, bool principal)
    {
        bool existe = App.B(t, "existe");
        string est = App.S(t, "estado");
        string txt = !existe ? (principal ? "NÃO ENCONTRADA: instale o agente de novo" : "Não usada neste computador") :
            (est == "Disabled" ? "DESATIVADA no Agendador de Tarefas" : est == "Running" ? "Rodando agora" : "Pronta") +
            (App.D(t, "ultima") != null ? " · última: " + App.Quando(App.D(t, "ultima")) + " (" + ResultadoTarefa(App.N(t, "resultado")) + ")" : "") +
            (App.D(t, "proxima") != null ? " · próxima: " + App.Quando(App.D(t, "proxima")) : "");
        Color cor = !existe ? (principal ? Vermelho : Apagado) : est == "Disabled" ? Vermelho : Verde;
        var bol = new Panel { Bounds = new Rectangle(20, y + 6, 10, 10), BackColor = Color.Transparent };
        bol.Paint += delegate(object o, PaintEventArgs e) { e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; e.Graphics.ScaleTransform(K, K); using (var b = new SolidBrush(cor)) e.Graphics.FillEllipse(b, 0, 0, 9, 9); };
        pai.Controls.Add(bol);
        Rot(pai, nome, 38, y, 300, 22, 9.5f, FontStyle.Bold, Titulo);
        Rot(pai, txt, 340, y + 1, pai.Width - 360, 22, 9f, FontStyle.Regular, cor == Verde ? Cinza : cor).AutoEllipsis = true;
        return y + 36;
    }
    static string ResultadoTarefa(double r)
    {
        long c = (long)r;
        if (c == 0) return "ok"; if (c == 0x41301) return "rodando"; if (c == 0x41303) return "ainda não rodou"; if (c == 0x41306) return "interrompida";
        if (c == 1) return "terminou com erro"; return "código 0x" + c.ToString("X");
    }

    void SalvarOpcoes()
    {
        if (!ckInv.Checked && !ckImp.Checked && !ckAud.Checked) { MessageBox.Show(this, "Deixe pelo menos uma coleta marcada.", App.TITULO, MessageBoxButtons.OK, MessageBoxIcon.Information); return; }
        if (ckAud.Checked && !App.B(st, "opcoes", "auditech") &&
            MessageBox.Show(this, "Marcar o Auditech neste computador?\n\nSó faça isso no servidor de impressão. Em dois computadores da mesma fila, as impressões contam em dobro.", App.TITULO, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        string args = "/configurar /computador " + (ckInv.Checked ? "sim" : "nao") + " /impressoras " + (ckImp.Checked ? "sim" : "nao") + " /auditech " + (ckAud.Checked ? "sim" : "nao");
        try
        {
            Process p = App.AdminAgente(args);
            if (p == null) return;
            UseWaitCursor = true; p.WaitForExit(30000); UseWaitCursor = false;
            if (p.HasExited && p.ExitCode == 0) { aguardandoColeta = true; coletaPedida = DateTime.Now; Aviso("Opções salvas. O agente está coletando de novo com as novas opções (cerca de 1 minuto)."); }
            else Aviso("Não consegui salvar as opções" + (p.HasExited ? " (código " + p.ExitCode + ")." : "."));
        }
        catch (Exception e) { UseWaitCursor = false; MessageBox.Show(this, "Não consegui salvar: " + e.Message, App.TITULO, MessageBoxButtons.OK, MessageBoxIcon.Warning); }
    }

    // ------------------------------------------------------------------ Impressoras
    // filas do servidor de impressão da empresa (instalar com um clique) e as impressoras que este usuário vê no Windows
    static string Padrao() { try { return new System.Drawing.Printing.PrinterSettings().PrinterName; } catch { return null; } }
    static List<string> Instaladas()
    {
        var l = new List<string>();
        try { foreach (string n in System.Drawing.Printing.PrinterSettings.InstalledPrinters) l.Add(n); } catch { }
        return l;
    }
    static bool Igual(string a, string b) { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }
    // a fila ligada aparece no Windows como \\SERVIDOR\nome-da-impressora (não pelo nome do compartilhamento): procura pelos dois
    static string AchaFila(List<string> inst, string srv, object f)
    {
        string a = "\\\\" + srv + "\\" + App.S(f, "share"), b = App.S(f, "nome") != null ? "\\\\" + srv + "\\" + App.S(f, "nome") : null;
        foreach (string n in inst) if (Igual(n, a) || (b != null && Igual(n, b))) return n;
        return null;
    }
    bool PodeImpressora()
    {
        Version pv; return Version.TryParse(App.S(st, "programa_versao") ?? "", out pv) && pv >= new Version(1, 15);
    }
    bool ocupadoImp;

    void PaginaImpressoras()
    {
        int y = 20;
        object imp = App.G(st, "recursos", "impressoras");
        string srv = App.S(imp, "servidor");
        object[] filas = App.A(imp, "filas"), diretas = App.A(imp, "diretas"), doApp = App.A(imp, "do_app");
        List<string> inst = Instaladas(); string padrao = Padrao();
        bool pode = PodeImpressora();

        // servidor de impressão da empresa
        int linhas = Math.Max(1, filas.Length);
        int alt = 74 + (srv != null && filas.Length > 0 ? linhas * 58 : 62) + (pode ? 0 : 26);
        var c1 = Cartao(M, y, Largura, alt);
        Rot(c1, "Impressoras do servidor da empresa", 20, 16, Largura - 40, 24, 11.5f, FontStyle.Bold, Titulo);
        Rot(c1, srv != null ? "Servidor " + srv.ToUpperInvariant() + ": imprimindo por ele, cada impressão passa pelo Auditech (cotas e registro)."
            : "As impressoras do servidor aparecem aqui quando a fila central estiver ligada no portal AssisPrint.", 20, 42, Largura - 40, 20, 9f, FontStyle.Regular, Cinza).AutoEllipsis = true;
        int ry = 74;
        if (srv == null || filas.Length == 0)
        {
            string t = App.B(st, "opcoes", "auditech") ? "Este computador é o servidor de impressão: as impressoras dele são compartilhadas com os outros computadores."
                : srv == null ? "Fila central desligada para esta empresa. Peça à Assistech (ou ligue em Auditech › Fila central no portal)."
                : "O servidor " + srv.ToUpperInvariant() + " ainda não informou as impressoras compartilhadas (ele informa a cada 15 minutos).";
            Rot(c1, t, 20, ry, Largura - 40, 44, 9.5f, FontStyle.Regular, Titulo);
            ry += 62;
        }
        else
            foreach (object f in filas)
            {
                string share = App.S(f, "share"), ip = App.S(f, "ip"), cx = "\\\\" + srv + "\\" + share;
                string achada = AchaFila(inst, srv, f); bool tem = achada != null, ehPadrao = tem && Igual(padrao, achada);
                bool meu = false; foreach (object d in doApp) if (Igual(App.S(d, "cx"), cx)) meu = true;
                if (ry > 74) { var sep = new Panel { Bounds = new Rectangle(20, ry - 8, Largura - 40, 1), BackColor = Borda }; c1.Controls.Add(sep); }
                Rot(c1, App.S(f, "nome") ?? share, 20, ry, Largura - 360, 22, 10f, FontStyle.Bold, Titulo).AutoEllipsis = true;
                Rot(c1, cx + "   ·   IP " + ip, 20, ry + 22, Largura - 360, 20, 8.75f, FontStyle.Regular, Cinza).AutoEllipsis = true;
                int bx = Largura - 20;
                if (!tem)
                {
                    var b = Botao("Instalar", true); b.Bounds = new Rectangle(bx - 120, ry + 2, 120, 36); b.Enabled = pode && !ocupadoImp; c1.Controls.Add(b);
                    object ff = f; b.Click += delegate { InstalarFila(srv, ff); };
                }
                else
                {
                    if (meu)
                    {
                        var b = Botao("Remover", false); b.Bounds = new Rectangle(bx - 100, ry + 2, 100, 36); b.Enabled = pode && !ocupadoImp; c1.Controls.Add(b);
                        b.Click += delegate { RemoverFila(cx, achada); }; bx -= 110;
                    }
                    if (!ehPadrao) { var b = Botao("Tornar padrão", false); b.Bounds = new Rectangle(bx - 130, ry + 2, 130, 36); c1.Controls.Add(b); b.Click += delegate { TornarPadrao(achada); }; bx -= 140; }
                    Rot(c1, ehPadrao ? "✔ Instalada · padrão" : "✔ Instalada", bx - 150, ry + 10, 150, 20, 9.25f, FontStyle.Bold, Verde).TextAlign = ContentAlignment.TopRight;
                }
                ry += 58;
            }
        if (!pode) Rot(c1, "Para instalar por aqui, rode de novo o instalador mais novo do agente (a configuração é mantida).", 20, ry - 4, Largura - 40, 20, 8.75f, FontStyle.Italic, Amarelo);
        y += alt + 16;

        // o que este usuário tem instalado
        var lista = new List<string>(inst);
        lista.Sort(delegate(string a, string b) { return (Igual(a, padrao) ? 0 : 1).CompareTo(Igual(b, padrao) ? 0 : 1) != 0 ? (Igual(a, padrao) ? 0 : 1).CompareTo(Igual(b, padrao) ? 0 : 1) : string.Compare(a, b, StringComparison.OrdinalIgnoreCase); });
        int alt2 = 74 + Math.Max(1, lista.Count) * 52;
        var c2 = Cartao(M, y, Largura, alt2);
        Rot(c2, "Instaladas neste computador", 20, 16, Largura - 40, 24, 11.5f, FontStyle.Bold, Titulo);
        Rot(c2, "As impressoras que aparecem para " + Environment.UserName + " ao imprimir.", 20, 42, Largura - 40, 20, 9f, FontStyle.Regular, Cinza);
        ry = 74;
        if (lista.Count == 0) Rot(c2, "Nenhuma impressora instalada.", 20, ry, 400, 22, 9.5f, FontStyle.Regular, Titulo);
        foreach (string n in lista)
        {
            string tipo; Color cor;
            string ipDireta = null; foreach (object d in diretas) if (Igual(App.S(d, "nome"), n)) ipDireta = App.S(d, "ip");
            if (n.StartsWith("\\\\") && srv != null && n.StartsWith("\\\\" + srv + "\\", StringComparison.OrdinalIgnoreCase)) { tipo = "Pelo servidor de impressão · com controle do Auditech"; cor = Verde; }
            else if (n.StartsWith("\\\\")) { tipo = "Compartilhada por outro computador (" + n.Substring(2).Split('\\')[0] + ")"; cor = Cinza; }
            else if (ipDireta != null) { tipo = "Direto na impressora (IP " + ipDireta + ")" + (srv != null ? " · sem controle do Auditech" : ""); cor = srv != null ? Amarelo : Cinza; }
            else { tipo = "Neste computador (PDF, arquivo ou USB)"; cor = Cinza; }
            bool ehPadrao = Igual(n, padrao);
            if (ry > 74) { var sep = new Panel { Bounds = new Rectangle(20, ry - 7, Largura - 40, 1), BackColor = Borda }; c2.Controls.Add(sep); }
            Rot(c2, n, 20, ry, Largura - 220, 22, 9.75f, FontStyle.Bold, Titulo).AutoEllipsis = true;
            Rot(c2, tipo, 20, ry + 21, Largura - 220, 20, 8.75f, FontStyle.Regular, cor).AutoEllipsis = true;
            if (ehPadrao) Rot(c2, "★ Padrão", Largura - 20 - 130, ry + 10, 130, 20, 9.25f, FontStyle.Bold, Roxo).TextAlign = ContentAlignment.TopRight;
            else { var b = Botao("Tornar padrão", false); b.Bounds = new Rectangle(Largura - 20 - 130, ry + 4, 130, 34); c2.Controls.Add(b); string nn = n; b.Click += delegate { TornarPadrao(nn); }; }
            ry += 52;
        }
    }

    void TornarPadrao(string nome)
    {
        try
        {
            // o Windows não troca sozinho a padrão depois disso
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows NT\CurrentVersion\Windows")) k.SetValue("LegacyDefaultPrinterMode", 1, RegistryValueKind.DWord);
            using (Process p = Process.Start(new ProcessStartInfo("rundll32.exe", "printui.dll,PrintUIEntry /y /q /n\"" + nome + "\"") { UseShellExecute = false, CreateNoWindow = true })) p.WaitForExit(15000);
            Aviso(Igual(Padrao(), nome) ? nome + " agora é a impressora padrão." : "O Windows não aceitou trocar a impressora padrão.");
        }
        catch (Exception e) { Aviso("Não consegui trocar a impressora padrão: " + e.Message); }
        Mostrar(pagina);
    }

    void InstalarFila(string srv, object f)
    {
        string share = App.S(f, "share"), ip = App.S(f, "ip"), cx = "\\\\" + srv + "\\" + share;
        var dir = new List<string>();
        foreach (object d in App.A(st, "recursos", "impressoras", "diretas")) if (App.S(d, "ip") == ip) dir.Add(App.S(d, "nome"));
        bool trocar = false;
        if (dir.Count > 0)
        {
            DialogResult r = MessageBox.Show(this, "Este computador também imprime direto nessa impressora (" + string.Join(", ", dir.ToArray()) + "), sem passar pelo servidor: sem cota e sem registro no Auditech.\n\n" +
                "Tirar a impressora direta e deixar só a do servidor? (recomendado)\n\nSim: troca pela do servidor   ·   Não: instala e mantém as duas", App.TITULO, MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
            if (r == DialogResult.Cancel) return;
            trocar = r == DialogResult.Yes;
        }
        // 1º liga na fila com a conta deste usuário, como o Explorer faz: vale o login do servidor que ele já guardou no Windows
        // (e o Windows pede usuário e senha se faltar). A janela de administrador não enxerga esse login e o Windows recusa.
        ocupadoImp = true; UseWaitCursor = true; Aviso("Ligando em " + cx + "… (se o Windows pedir, entre com a conta do servidor: " + srv.ToUpperInvariant() + "\\usuário)"); Mostrar(pagina);
        new Thread(delegate()
        {
            bool doUsuario = false;
            try
            {
                using (Process p = Process.Start(new ProcessStartInfo("rundll32.exe", "printui.dll,PrintUIEntry /in /n\"" + cx + "\"") { UseShellExecute = false })) p.WaitForExit(180000);
                for (int i = 0; i < 10 && !(doUsuario = AchaFila(Instaladas(), srv, f) != null); i++) Thread.Sleep(1000);
            }
            catch { }
            try { BeginInvoke((MethodInvoker)delegate { ocupadoImp = false; UseWaitCursor = false; InstalarFilaAdmin(srv, f, cx, ip, trocar, doUsuario); }); } catch { }
        }) { IsBackground = true }.Start();
    }

    // 2º com administrador: driver (se faltar), ligação para todos os usuários e a troca da impressora direta
    void InstalarFilaAdmin(string srv, object f, string cx, string ip, bool trocar, bool doUsuario)
    {
        PedidoImpressora("/impressora instalar \"" + cx + "\" /ip " + ip + (trocar ? " /trocar" : "") + (doUsuario ? " /usuario-ok" : "") + (App.S(f, "nome") != null ? " /nome \"" + App.S(f, "nome").Replace("\"", "") + "\"" : ""), "Instalando " + cx + "… (pode levar até 1 minuto)", delegate(bool ok)
        {
            if (!ok) return;
            // espera a impressora aparecer para este usuário (a ligação "para todos" chega depois de reiniciar o spooler)
            for (int i = 0; i < 20 && AchaFila(Instaladas(), srv, f) == null; i++) Thread.Sleep(1000);
            BeginInvoke((MethodInvoker)delegate
            {
                string nova = AchaFila(Instaladas(), srv, f);
                if (nova == null) { Aviso("Instalada. Ela aparece para os usuários depois de sair e entrar de novo no Windows."); Mostrar(pagina); return; }
                Mostrar(pagina);
                if (MessageBox.Show(this, cx + " foi instalada para todos os usuários deste computador.\n\nUsar como impressora padrão?", App.TITULO, MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes) TornarPadrao(nova);
                else Aviso(cx + " instalada.");
            });
        });
    }

    void RemoverFila(string cx, string achada)
    {
        if (MessageBox.Show(this, "Remover " + cx + " deste computador, para todos os usuários?\n\nSe uma impressora direta foi tirada ao instalar, ela volta.", App.TITULO, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        PedidoImpressora("/impressora remover \"" + cx + "\"" + (achada != null && !Igual(achada, cx) ? " /nome \"" + achada.Substring(achada.LastIndexOf('\\') + 1) + "\"" : ""), "Removendo " + cx + "…", delegate(bool ok) { if (ok) BeginInvoke((MethodInvoker)delegate { Aviso(cx + " removida."); Mostrar(pagina); }); });
    }

    // roda o AssisPrint-Agente.exe com administrador sem travar a tela; depois chama "fim" (fora da tela)
    void PedidoImpressora(string args, string msg, Action<bool> fim)
    {
        Process p;
        try { p = App.AdminAgente(args); }
        catch (Exception e) { MessageBox.Show(this, "Não consegui pedir a instalação: " + e.Message, App.TITULO, MessageBoxButtons.OK, MessageBoxIcon.Warning); return; }
        if (p == null) return;
        ocupadoImp = true; UseWaitCursor = true; Aviso(msg); Mostrar(pagina);
        new Thread(delegate()
        {
            bool ok = p.WaitForExit(120000) && p.ExitCode == 0;
            try { BeginInvoke((MethodInvoker)delegate { ocupadoImp = false; UseWaitCursor = false; if (!ok) { Aviso("Não deu certo. Veja a mensagem do Windows ou o registro do agente (Diagnóstico)."); Mostrar(pagina); } }); } catch { }
            fim(ok);
        }) { IsBackground = true }.Start();
    }

    // ------------------------------------------------------------------ Diagnóstico
    void PaginaDiagnostico()
    {
        int y = 20;
        string t, x; int sit = App.Situacao(st, out t, out x);
        DateTime? em = App.D(st, "gerado_em");
        object tarefa = App.G(st, "tarefas", "agente");
        var testes = new List<object[]>();   // { estado 1 ok 2 aviso 3 erro 0 testando, título, explicação }
        testes.Add(new object[] { st != null ? 1 : 3, "Agente instalado e gravando as coletas", st != null ? "O resumo das coletas está em " + App.PastaDados : "Não há resumo das coletas. Instale o agente (ou aguarde a primeira coleta, cerca de 1 minuto)." });
        if (st != null)
        {
            bool tExiste = App.B(tarefa, "existe"); string tEst = App.S(tarefa, "estado");
            testes.Add(new object[] { !tExiste ? 3 : tEst == "Disabled" ? 3 : 1, "Tarefa agendada \"" + App.TAREFA + "\"", !tExiste ? "A tarefa não existe: instale o agente de novo." : tEst == "Disabled" ? "Está desativada. Abra o Agendador de Tarefas e ative, ou instale o agente de novo." : "Ativa, roda a cada 15 minutos como sistema, mesmo sem ninguém logado." });
            double min = em == null ? 9999 : (DateTime.Now - em.Value).TotalMinutes;
            testes.Add(new object[] { min <= 35 ? 1 : min <= 90 ? 2 : 3, "Coleta recente", "Última coleta " + App.Ha(em) + (min > 35 ? ". O normal é a cada 15 minutos: o computador pode ter ficado desligado ou sem rodar a tarefa." : ".") });
            string r = App.S(st, "ultima", "resultado");
            var falhas = new List<string>();
            foreach (object e in App.A(st, "ultima", "etapas")) { string es = App.S(e, "estado"); if (es == "erro" || es == "aviso") falhas.Add(App.S(e, "nome") + ": " + App.S(e, "resumo")); }
            testes.Add(new object[] { r == "ok" ? 1 : r == "aviso" ? 2 : 3, "Etapas da última coleta", falhas.Count == 0 ? "Todas as etapas ligadas terminaram sem erro." : string.Join("\n", falhas.ToArray()) });
        }
        testes.Add(new object[] { conexaoOk == 0 ? 0 : conexaoOk == 1 ? 1 : 3, "Conexão com o AssisPrint", conexao + (conexaoOk == 2 ? ". O agente precisa de acesso a https://*.supabase.co (porta 443)." : "") });
        if (st != null)
        {
            Version a, b; string v = App.S(st, "versao"), pub = App.S(st, "versao_publicada");
            string falta = Desatualizado(); bool velha = falta != null;
            testes.Add(new object[] { App.B(st, "opcoes", "atualizacao") == false ? 2 : velha ? 2 : 1, "Versão do agente", velha ? falta + " Clique em Atualizar agora (abaixo) ou espere: instala sozinha em até 1 hora." : "Instalada: " + v + (pub != null ? " · publicada: " + pub : "") + " · em dia." });
        }
        var c = Cartao(M, y, Largura, testes.Count * 66 + 8);
        int cy = 4;
        foreach (object[] te in testes)
        {
            int es = (int)te[0]; Color cor = es == 0 ? Cinza : es == 1 ? Verde : es == 2 ? Amarelo : Vermelho;
            var ic = new Panel { Bounds = new Rectangle(18, cy + 14, 26, 26), BackColor = Color.Transparent };
            ic.Paint += delegate(object o, PaintEventArgs e) { e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; e.Graphics.ScaleTransform(K, K); var r0 = new Rectangle(0, 0, 25, 25); using (var br = new SolidBrush(Color.FromArgb(40, cor))) e.Graphics.FillEllipse(br, r0); Simbolo(e.Graphics, es == 0 ? 5 : es, cor, r0); };
            c.Controls.Add(ic);
            Rot(c, (string)te[1], 58, cy + 10, c.Width - 80, 22, 10f, FontStyle.Bold, Titulo);
            var d = Rot(c, (string)te[2], 58, cy + 32, c.Width - 80, 32, 8.75f, FontStyle.Regular, es == 3 ? Vermelho : Cinza); d.AutoEllipsis = true;
            new ToolTip().SetToolTip(d, (string)te[2]);
            cy += 66;
        }
        y += c.Height + 18;

        Rot(area, "Ações", M, y, 400, 24, 11.5f, FontStyle.Bold, Titulo);
        y += 30;
        var acoes = new[] {
            new { T = "Coletar agora", D = "Roda o agente agora (pede administrador)" },
            new { T = Desatualizado() != null ? "Atualizar agora" : "Procurar atualização", D = Desatualizado() != null ? "Instala a versão nova com barra de progresso" : "Instala a versão nova, se houver" },
            new { T = "Testar conexão de novo", D = "Testa o acesso ao AssisPrint" },
            new { T = "Copiar diagnóstico", D = "Para colar no chamado da Assistech" },
            new { T = "Ver registro completo", D = "Registro do agente (pede administrador)" },
            new { T = "Abrir o portal AssisPrint", D = "Abre o AssisPrint no navegador" },
        };
        int bw = (Largura - 2 * 12) / 3;
        for (int i = 0; i < acoes.Length; i++)
        {
            int col = i % 3, lin = i / 3;
            var cc = Cartao(M + col * (bw + 12), y + lin * 92, bw, 80);
            var b = Botao(acoes[i].T, i == 0 || (i == 1 && Desatualizado() != null)); b.Bounds = new Rectangle(14, 12, bw - 28, 34); cc.Controls.Add(b);
            Rot(cc, acoes[i].D, 14, 50, bw - 28, 22, 8.5f, FontStyle.Regular, Cinza).AutoEllipsis = true;
            int k = i;
            b.Click += delegate { Acao(k); };
        }
        y += 2 * 92 + 6;
        string pasta = App.S(st, "recursos", "copias", "pasta");
        if (App.B(st, "recursos", "copias", "ligadas") && pasta != null)
        {
            var lk = new LinkLabel { Text = "Abrir a pasta das cópias dos documentos (" + pasta + ")", Bounds = new Rectangle(M, y, 600, 22), LinkColor = Roxo, ActiveLinkColor = Roxo, BackColor = Color.Transparent };
            lk.LinkClicked += delegate { App.Abrir(pasta); };
            area.Controls.Add(lk); y += 28;
        }
        Rot(area, "Suporte Assistech: abra um chamado pelo portal AssisPrint e cole o diagnóstico.", M, y, 700, 22, 9f, FontStyle.Regular, Cinza);
    }

    void Acao(int i)
    {
        if (i == 0) PedirColeta(false);
        else if (i == 1) PedirColeta(true);
        else if (i == 2) TestarConexao();
        else if (i == 3) { try { Clipboard.SetText(Diagnostico()); Aviso("Diagnóstico copiado. Cole (Ctrl+V) no chamado ou na conversa com a Assistech."); } catch (Exception e) { Aviso("Não consegui copiar: " + e.Message); } }
        else if (i == 4) { try { if (App.Admin("notepad.exe", "\"" + Path.Combine(App.PastaAgente, "agente.log") + "\"") == null) return; } catch (Exception e) { Aviso("Não consegui abrir: " + e.Message); } }
        else App.Abrir(App.PORTAL);
    }

    void PedirColeta(bool atualizar)
    {
        if (atualizar)
        {
            if (!App.ColetarAgora(this, true)) return;
            using (var j = new JanelaAtualizacao(logo)) { j.ShowDialog(this); if (j.ReabrirApp) { App.Reiniciar(""); return; } }
            Carregar(true); return;
        }
        if (App.ColetarAgora(this, atualizar))
        {
            aguardandoColeta = true; coletaPedida = DateTime.Now;
            Aviso(atualizar ? "Conferindo se há versão nova. A tela atualiza sozinha em cerca de 1 minuto." : "Coleta iniciada. A tela atualiza sozinha quando terminar (cerca de 1 minuto).");
            if (pagina == 0) Mostrar(0);
        }
    }

    string Diagnostico()
    {
        var sb = new StringBuilder();
        string t, x; App.Situacao(st, out t, out x);
        sb.AppendLine("AssisPrint Agente - diagnóstico de " + DateTime.Now.ToString("dd/MM/yyyy HH:mm"));
        sb.AppendLine("Situação: " + t);
        sb.AppendLine("Computador: " + (App.S(st, "computador", "nome") ?? Environment.MachineName) + " · " + App.S(st, "computador", "windows") + " · IP " + string.Join(", ", Textos(App.A(st, "computador", "ips"))));
        sb.AppendLine("Empresa: " + App.S(st, "cliente"));
        sb.AppendLine("Agente: " + App.S(st, "versao") + " (publicada " + App.S(st, "versao_publicada") + ", instalador " + App.S(st, "programa_versao") + ")");
        sb.AppendLine("Opções: inventário " + SimNao(App.B(st, "opcoes", "inventario")) + ", impressoras " + SimNao(App.B(st, "opcoes", "impressoras")) + ", Auditech " + SimNao(App.B(st, "opcoes", "auditech")));
        sb.AppendLine("Tarefa: " + App.S(st, "tarefas", "agente", "estado") + ", última " + App.Quando(App.D(st, "tarefas", "agente", "ultima")) + " (" + ResultadoTarefa(App.N(st, "tarefas", "agente", "resultado")) + ")");
        sb.AppendLine("Conexão: " + conexao);
        sb.AppendLine();
        if (st != null) sb.Append(DetalheColeta(App.G(st, "ultima")));
        return sb.ToString();
    }
    static string SimNao(bool b) { return b ? "sim" : "não"; }

    // ------------------------------------------------------------------ peças
    Panel Cartao(int x, int y, int w, int h)
    {
        var c = new Panel { Bounds = new Rectangle(x, y, w, h), BackColor = Color.White };
        Duplo(c);
        c.Paint += delegate(object o, PaintEventArgs e) { using (var p = new Pen(Borda)) e.Graphics.DrawRectangle(p, 0, 0, c.Width - 1, c.Height - 1); };
        area.Controls.Add(c); return c;
    }
    static Label Rot(Control pai, string t, int x, int y, int w, int h, float tam, FontStyle s, Color cor)
    {
        var l = new Label { Text = t ?? "", Bounds = new Rectangle(x, y, w, h), Font = F(tam, s), ForeColor = cor, BackColor = Color.Transparent, UseMnemonic = false };
        pai.Controls.Add(l); return l;
    }
    static Button Botao(string t, bool principal)
    {
        var b = new Button { Text = t, Size = new Size(140, 36), FlatStyle = FlatStyle.Flat, Font = F(9.75f, principal ? FontStyle.Bold : FontStyle.Regular), Cursor = Cursors.Hand, UseVisualStyleBackColor = false };
        b.FlatAppearance.BorderColor = principal ? Roxo : Color.FromArgb(0xCF, 0xCA, 0xE0);
        b.BackColor = principal ? Roxo : Color.White; b.ForeColor = principal ? Color.White : Titulo;
        b.EnabledChanged += delegate { if (principal) { b.BackColor = b.Enabled ? Roxo : Color.FromArgb(0xB9, 0xAE, 0xF2); b.FlatAppearance.BorderColor = b.BackColor; } };
        return b;
    }
    static string Juntar(params string[] p) { var l = new List<string>(); foreach (string s in p) if (!string.IsNullOrEmpty(s)) l.Add(s); return string.Join("\n", l.ToArray()); }
    static string Juntar2(string a, string b) { return string.IsNullOrEmpty(a) ? b : string.IsNullOrEmpty(b) ? a : a + " · " + b; }
    static string[] Textos(object[] a) { var l = new List<string>(); foreach (object o in a) if (o != null) l.Add(Convert.ToString(o)); return l.ToArray(); }
    static string DataCurta(string iso) { DateTime d; return DateTime.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.None, out d) ? d.ToString("dd/MM/yyyy") : iso; }
    static Color CorSituacao(int s) { return s == 1 ? Verde : s == 2 ? Amarelo : s == 0 ? Cinza : Vermelho; }
    static Color CorEstado(string e) { return e == "ok" ? Verde : e == "aviso" ? Amarelo : e == "erro" ? Vermelho : Apagado; }
    static string EstadoTexto(string e) { return e == "ok" ? "✔ Enviado" : e == "aviso" ? "! Atenção" : e == "erro" ? "✖ Erro" : "Desligado"; }

    // ✔ ! ✖ desenhados (não dependem de fonte)
    static void Simbolo(Graphics g, int tipo, Color cor, Rectangle c)
    {
        float s = c.Width / 24f;
        using (var p = new Pen(cor, Math.Max(2f, 2.4f * s)) { StartCap = LineCap.Round, EndCap = LineCap.Round })
        {
            float cx = c.X + c.Width / 2f, cy = c.Y + c.Height / 2f;
            if (tipo == 1) g.DrawLines(p, new[] { new PointF(cx - 5 * s, cy), new PointF(cx - 1.5f * s, cy + 3.5f * s), new PointF(cx + 5.5f * s, cy - 4 * s) });
            else if (tipo == 2 || tipo == 4 || tipo == 0) { g.DrawLine(p, cx, cy - 5 * s, cx, cy + 1 * s); using (var b = new SolidBrush(cor)) g.FillEllipse(b, cx - 1.5f * s, cy + 3.5f * s, 3 * s, 3 * s); }
            else if (tipo == 3) { g.DrawLine(p, cx - 4 * s, cy - 4 * s, cx + 4 * s, cy + 4 * s); g.DrawLine(p, cx + 4 * s, cy - 4 * s, cx - 4 * s, cy + 4 * s); }
            else g.DrawLine(p, cx - 4 * s, cy, cx + 4 * s, cy);
        }
    }

    // faixa de aviso no topo da área (some sozinha)
    void Aviso(string t)
    {
        var l = new Label { Text = "   " + t, Bounds = R(LAT + M, 92, W - LAT - 2 * M, 34), BackColor = Titulo, ForeColor = Color.White, Font = F(9.5f, FontStyle.Bold), TextAlign = ContentAlignment.MiddleLeft };
        Controls.Add(l); l.BringToFront();
        var tm = new System.Windows.Forms.Timer { Interval = 6000 };
        tm.Tick += delegate { tm.Stop(); tm.Dispose(); Controls.Remove(l); l.Dispose(); };
        tm.Start();
    }

    // ------------------------------------------------------------------ lateral e topo
    Rectangle ItemRet(int i) { return new Rectangle(14, 128 + i * 48, LAT - 28, 40); }
    int ItemEm(Point p) { for (int i = 0; i < NOMES.Length; i++) if (ItemRet(i).Contains(p)) return i; return -1; }
    Rectangle PortalRet() { return new Rectangle(24, H - 92, LAT - 48, 22); }
    bool LinkPortal(Point p) { return PortalRet().Contains(p); }
    void ClicarLateral(object o, MouseEventArgs e)
    {
        Point lp = Logico(e.Location); int i = ItemEm(lp);
        if (i >= 0 && i != pagina) { Mostrar(i);  }
        else if (LinkPortal(lp)) App.Abrir(App.PORTAL);
    }
    void PintarLateral(object o, PaintEventArgs e)
    {
        Graphics g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
        Rectangle r = lateral.ClientRectangle;
        using (var b = new LinearGradientBrush(r, Color.FromArgb(0x3A, 0x16, 0xC8), Color.FromArgb(0x16, 0x0B, 0x52), 70f)) g.FillRectangle(b, r);
        g.ScaleTransform(K, K);
        using (var b = new SolidBrush(Color.FromArgb(18, 255, 255, 255))) { g.FillEllipse(b, -60, H - 170, 230, 230); g.FillEllipse(b, 150, -70, 160, 160); }
        if (logo != null) g.DrawImage(logo, 24, 30, 44, 44);
        using (var f = F1(14f, FontStyle.Bold)) g.DrawString("AssisPrint", f, Brushes.White, 76, 29);
        using (var f = F1(8.75f)) using (var b = new SolidBrush(Color.FromArgb(200, 255, 255, 255))) g.DrawString("Agente · Assistech", f, b, 78, 55);
        string[] icones = { "◉", "▤", "☰", "⚙", "✚" };
        for (int i = 0; i < NOMES.Length; i++)
        {
            Rectangle it = ItemRet(i);
            if (i == pagina) using (var b = new SolidBrush(Color.FromArgb(46, 255, 255, 255))) using (var p = Arredondado(it, 10)) g.FillPath(b, p);
            using (var f = F1(10.5f, i == pagina ? FontStyle.Bold : FontStyle.Regular)) using (var b = new SolidBrush(Color.FromArgb(i == pagina ? 255 : 215, 255, 255, 255)))
            {
                g.DrawString(icones[i], f, b, it.X + 12, it.Y + 9);
                g.DrawString(NOMES[i], f, b, it.X + 40, it.Y + 9);
            }
        }
        // estado resumido no pé da lateral
        string t, x; int sit = App.Situacao(st, out t, out x);
        Color cor = sit == 1 ? Color.FromArgb(0x5E, 0xE0, 0x9A) : sit == 2 ? Color.FromArgb(0xFF, 0xC8, 0x57) : sit == 0 ? Color.FromArgb(0xC8, 0xC4, 0xE0) : Color.FromArgb(0xFF, 0x8A, 0x8A);
        using (var b = new SolidBrush(cor)) g.FillEllipse(b, 26, H - 128, 10, 10);
        using (var f = F1(9f, FontStyle.Bold)) g.DrawString(t, f, Brushes.White, 42, H - 133);
        using (var f = F1(9f, FontStyle.Underline)) using (var b = new SolidBrush(Color.FromArgb(225, 255, 255, 255))) g.DrawString("Abrir o portal AssisPrint", f, b, PortalRet().X, PortalRet().Y);
        using (var f = F1(8f)) using (var b = new SolidBrush(Color.FromArgb(140, 255, 255, 255)))
            g.DrawString("Assistech · painel " + Application.ProductVersion.Substring(0, Math.Max(0, Application.ProductVersion.LastIndexOf('.'))), f, b, 24, H - 56);
    }
    void PintarTopo(object o, PaintEventArgs e)
    {
        Graphics g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
        using (var p = new Pen(Borda)) g.DrawLine(p, 0, topo.Height - 1, topo.Width, topo.Height - 1);
        string t, x; int sit = App.Situacao(st, out t, out x);
        if (aguardandoColeta) { t = "Coletando agora…"; sit = 0; }
        g.ScaleTransform(K, K);
        Color cor = CorSituacao(sit);
        using (var f = F1(9.5f, FontStyle.Bold))
        {
            SizeF sz = g.MeasureString(t, f);
            var pill = new RectangleF(btAtualizar.Left / K - 16 - sz.Width - 36, 29, sz.Width + 36, 28);
            using (var b = new SolidBrush(Color.FromArgb(30, cor))) using (var pth = Arredondado(Rectangle.Round(pill), 14)) g.FillPath(b, pth);
            using (var b = new SolidBrush(cor)) { g.FillEllipse(b, pill.X + 12, pill.Y + 10, 8, 8); g.DrawString(t, f, b, pill.X + 25, pill.Y + 5); }
        }
    }
    static GraphicsPath Arredondado(Rectangle r, int raio)
    {
        var p = new GraphicsPath(); int d = raio * 2;
        p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90); p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure(); return p;
    }

    // imagens das telas (testes): /fotos <pasta> [/dados <pasta>]
    public void Fotografar(string pasta)
    {
        Directory.CreateDirectory(pasta);
        conexao = "Conectado (180 ms)"; conexaoOk = 1;
        Show(); Application.DoEvents();
        for (int i = 0; i < NOMES.Length; i++)
        {
            Mostrar(i); Application.DoEvents();
            using (var bmp = new Bitmap(Width, Height)) { DrawToBitmap(bmp, new Rectangle(0, 0, Width, Height)); bmp.Save(Path.Combine(pasta, (i + 1) + "-" + NOMES[i].Replace(" ", "-").ToLowerInvariant() + ".png")); }
        }
        // janela da atualização, se houver um atualizando.json de teste na pasta dos dados
        if (File.Exists(Path.Combine(App.PastaDados, "atualizando.json")))
            using (var j = new JanelaAtualizacao(logo)) { j.StartPosition = FormStartPosition.Manual; j.Location = new Point(-4000, 0); j.Show(); for (int n = 0; n < 60; n++) j.Simular(); Application.DoEvents(); using (var bmp = new Bitmap(j.Width, j.Height)) { j.DrawToBitmap(bmp, new Rectangle(0, 0, j.Width, j.Height)); bmp.Save(Path.Combine(pasta, "9-atualizacao.png")); } j.Close(); }
        Close();
    }
}

// ====================================================================== ícone ao lado do relógio
class Bandeja : ApplicationContext
{
    readonly NotifyIcon ni; readonly System.Windows.Forms.Timer tm = new System.Windows.Forms.Timer { Interval = 60000 };
    int ultimaSit = -1;
    public Bandeja()
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("Abrir o AssisPrint Agente", null, delegate { AbrirPainel(); }).Font = new Font(SystemFonts.MenuFont, FontStyle.Bold);
        menu.Items.Add("Coletar agora", null, delegate { App.ColetarAgora(null, false); });
        menu.Items.Add("Abrir o portal AssisPrint", null, delegate { App.Abrir(App.PORTAL); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Fechar este ícone", null, delegate { ni.Visible = false; ExitThread(); });
        ni = new NotifyIcon { Icon = App.Icone(), ContextMenuStrip = menu, Visible = true, Text = App.TITULO };
        ni.DoubleClick += delegate { AbrirPainel(); };
        ni.BalloonTipClicked += delegate { AbrirPainel(); };
        tm.Tick += delegate { if (App.TemVersaoNova()) { ni.Visible = false; App.Reiniciar("/bandeja"); return; } Atualizar(); };
        Atualizar(); tm.Start();
    }
    void AbrirPainel() { try { Process.Start(App.Caminho); } catch { } }
    void Atualizar()
    {
        string erro, t, x; var st = App.LerStatus(out erro);
        int sit = App.Situacao(st, out t, out x);
        string txt = "AssisPrint Agente: " + t + (st != null ? " (última coleta " + App.Ha(App.D(st, "gerado_em")) + ")" : "");
        ni.Text = txt.Length > 63 ? txt.Substring(0, 63) : txt;
        // avisa uma vez quando o agente para ou passa a dar erro
        if (ultimaSit >= 0 && sit != ultimaSit && (sit == 3 || sit == 4)) ni.ShowBalloonTip(10000, "AssisPrint Agente: " + t, x, ToolTipIcon.Warning);
        ultimaSit = sit;
    }
}
