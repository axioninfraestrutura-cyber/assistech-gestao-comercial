// AssisPrint - instalador do agente (.exe), o mesmo para todos os clientes.
// Abre um assistente com telas (Boas-vindas > Termo de uso e privacidade > Chave > Opções > Instalação > Concluído).
// Para instalar e para desinstalar é preciso a CHAVE DE INSTALAÇÃO do cliente (ex.: AP-7Y44-Y9TX-DVGK),
// que o administrador vê no AssisPrint: Clientes > (cliente) > aba Agente coletor.
// O agente envia ao AssisPrint o inventário deste computador (e dos monitores ligados nele) e, no computador
// escolhido para isso, também as impressoras da rede.
//
// Opções (instalação remota em vários computadores, sem telas):
//   /silencioso /aceitar /chave AP-XXXX-XXXX-XXXX   instala sem perguntar; /aceitar = aceita o termo de uso e privacidade
//   /impressoras sim|nao                            este computador procura as impressoras da rede?
//   /computador sim|nao                             envia o inventário deste computador e dos monitores? (padrão: sim)
//   /faixas 10.0.5.1-254,10.0.6.0/24                redes a procurar (padrão: a rede deste computador)
//   /atalho sim|nao  /bandeja sim|nao              app do agente na área de trabalho (padrão sim) e ao lado do relógio (padrão não)
//   /remover                                        desinstala (pede a chave; com /silencioso use /chave)
//   /termo                                          salva o termo de uso e privacidade na Área de Trabalho
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("AssisPrint Agente")]
[assembly: AssemblyDescription("Instalador do AssisPrint Agente - inventário de computadores, monitores e impressoras")]
[assembly: AssemblyCompany("Assistech")]
[assembly: AssemblyProduct("AssisPrint")]
[assembly: AssemblyCopyright("Assistech")]
// AssemblyVersion e a versão vêm de Versao.cs, gerado pelo compilar.ps1 a partir do $VERSAO do agente.ps1

// texto, tipo: 0 normal, 1 deu certo, 2 aviso, 3 erro, 4 etapa (vira o título da tela de progresso)
delegate void Relato(string texto, int tipo);

static class Instalador
{
    public const string VERSAO = VersaoAgente.V;
    const string MARCA = "##ASSISPRINT-CONFIG##";
    const string TAREFA = "AssisPrint Agente";
    const string CHAVE_REG = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\AssisPrintAgente";
    const string URL_PADRAO = "https://oixkzrwjpxxlhuymethx.supabase.co";
    // dados (configuração, log, estado): C:\ProgramData\AssisPrint, só administradores e o sistema
    public static readonly string Pasta = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "AssisPrint");
    // programa (agente, instalador, termo): C:\Program Files\AssisPrint, como qualquer programa instalado
    public static readonly string PastaProg = Path.Combine(Environment.GetEnvironmentVariable("ProgramW6432") ?? Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "AssisPrint");
    static readonly string[] ArquivosAntigos = { "agente.ps1", "agente.anterior.ps1", "agente.novo.ps1", "AssisPrint-Agente.exe", "Termo de uso e privacidade.txt" };
    public static string Log { get { return Path.Combine(Pasta, "agente.log"); } }
    static readonly JavaScriptSerializer Ser = new JavaScriptSerializer();
    static bool limparPastaAoSair;
    // /auditech sim|nao: auditoria de impressões (Auditech) neste computador, normalmente o servidor de impressão
    public static string AuditechArg;

    [DllImport("kernel32.dll")] static extern bool AttachConsole(int pid);

    [STAThread]
    static int Main(string[] args)
    {
        ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;   // TLS 1.2
        // coleta agendada: abre o agente na memória e roda, sem telas
        if (args.Length > 0 && args[0].TrimStart('/', '-').ToLowerInvariant() == "executar")
        {
            try { return Pacote.Executar(); } catch { return 1; }
        }
        if (args.Length > 0 && args[0].TrimStart('/', '-').ToLowerInvariant() == "configurar") return Configurar(args);
        if (args.Length > 0 && args[0].TrimStart('/', '-').ToLowerInvariant() == "impressora") return Impressora(args);
        bool remover = false, silencioso = false, aceitar = false, termo = false; string faixas = null, chave = null, impressoras = null, computador = null;
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i].TrimStart('/', '-').ToLowerInvariant();
            if (a == "remover" || a == "desinstalar") remover = true;
            else if (a == "silencioso") silencioso = true;
            else if (a == "aceitar") aceitar = true;
            else if (a == "termo") termo = true;
            else if (a == "faixas" && i + 1 < args.Length) faixas = args[++i];
            else if (a == "chave" && i + 1 < args.Length) chave = args[++i];
            else if (a == "impressoras" && i + 1 < args.Length) impressoras = args[++i].ToLowerInvariant();
            else if (a == "computador" && i + 1 < args.Length) computador = args[++i].ToLowerInvariant();
            else if (a == "auditech" && i + 1 < args.Length) AuditechArg = args[++i].ToLowerInvariant();
            else if (a == "atalho" && i + 1 < args.Length) AtalhoArg = args[++i].ToLowerInvariant();
            else if (a == "bandeja" && i + 1 < args.Length) BandejaArg = args[++i].ToLowerInvariant();
        }
        int r;
#if DEMO
        if (args.Length > 1 && args[0] == "/fotos")
        {
            Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
            new Assistente(remover, null, null, null, null).Fotografar(args[1]);
            return 0;
        }
#endif
        if (termo)
        {
            string arq = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Termo de uso e privacidade - AssisPrint Agente.txt");
            File.WriteAllText(arq, Termo.TextoSimples(), new UTF8Encoding(true));
            r = 0;
        }
        else if (silencioso)
        {
            AttachConsole(-1);
            try { Console.OutputEncoding = Encoding.UTF8; } catch { }
            r = Silencioso(remover, chave, faixas, impressoras, computador, aceitar);
        }
        else
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            var f = new Assistente(remover, chave, faixas, impressoras, computador);
            Application.Run(f);
            r = f.Codigo;
        }
        if (limparPastaAoSair) ApagarPastaDepois();
        return r;
    }

    public static bool Sim(string v) { return v.StartsWith("s") || v == "1" || v.StartsWith("y"); }

    // ------------------------------------------------------------------ sem telas (/silencioso)
    static int Silencioso(bool remover, string chave, string faixas, string impressoras, string computador, bool aceitar)
    {
        Relato rel = delegate(string t, int tipo) { Console.WriteLine((tipo == 3 ? "  ERRO: " : tipo == 2 ? "  AVISO: " : "  ") + t); };
        try
        {
            string n = Normalizar(chave);
            if (n == null) { rel("Informe a chave com /chave AP-XXXX-XXXX-XXXX.", 3); return 1; }
            if (remover)
            {
                if (!Instalado()) { rel("O agente não está instalado neste computador.", 0); LimparRegistro(); return 0; }
                string msg;
                if (!ConferirRemocao(n, out msg)) { rel(msg, 3); return 1; }
                return RemoverCom(rel);
            }
            if (!aceitar) { rel("Na instalação silenciosa use /aceitar para aceitar o termo de uso e privacidade (veja o texto com /termo).", 3); return 1; }
            int st;
            Dictionary<string, object> resp = ConferirChave(n, DadosTermo(true, "instalação silenciosa"), out st);
            if (st != 200) { rel(st == 0 ? "Sem conexão com o AssisPrint." : (Texto(resp, "erro") ?? "Chave recusada."), 3); return 1; }
            bool buscar = impressoras != null ? (impressoras.StartsWith("s") || impressoras == "1" || impressoras.StartsWith("y")) : Texto(resp, "coletor_impressoras") == null;
            bool inventario = computador == null || Sim(computador);
            int ri = InstalarCom(resp, n, buscar, inventario, AuditechArg != null && Sim(AuditechArg), faixas, rel);
            if (ri != 1) OpcoesPainel(AtalhoArg == null || Sim(AtalhoArg), BandejaArg != null && Sim(BandejaArg));
            return ri;
        }
        catch (Exception e) { rel(e.Message, 3); return 1; }
    }

    public static Dictionary<string, object> DadosTermo(bool autorizado, string obs)
    {
        return new Dictionary<string, object> {
            { "versao", Termo.VERSAO },
            { "usuario", Environment.UserDomainName + "\\" + Environment.UserName + (obs != null ? " (" + obs + ")" : "") },
            { "aceito_em", DateTime.Now.ToString("dd/MM/yyyy HH:mm") },
            { "autorizado", autorizado } };
    }

    // ------------------------------------------------------------------ chave
    // Confere a chave no AssisPrint para instalar (status 200 = ok; 0 = sem conexão). Registra o aceite do termo.
    public static Dictionary<string, object> ConferirChave(string chave, Dictionary<string, object> termo, out int status)
    {
        string url = Texto(LerConfigEmbutida(), "url") ?? URL_PADRAO;
        var corpo = new Dictionary<string, object> { { "acao", "instalar" }, { "chave", chave }, { "maquina", Environment.MachineName }, { "maquina_id", IdMaquina() } };
        if (termo != null) corpo["termo"] = termo;
        Dictionary<string, object> resp = Postar(url + "/functions/v1/agente-chave", corpo, null, out status);
        // token deste computador: 64 caracteres hexadecimais (a partir da 1.5)
        if (status == 200 && !System.Text.RegularExpressions.Regex.IsMatch(Texto(resp, "token") ?? "", "^[0-9a-fA-F]{64}$")) { status = 500; resp["erro"] = "O AssisPrint não devolveu a configuração do cliente."; }
        return resp;
    }

    // Confere a chave para desinstalar. Sem internet, aceita se for a mesma chave usada na instalação.
    public static bool ConferirRemocao(string chave, out string mensagem)
    {
        Dictionary<string, object> cfg = LerJson(Path.Combine(Pasta, "config.json"));
        string url = Texto(cfg, "url") ?? URL_PADRAO, token = Texto(cfg, "token"), hash = Texto(cfg, "chave_hash");
        int status; Dictionary<string, object> resp = Postar(url + "/functions/v1/agente-chave", new Dictionary<string, object> {
            { "acao", "remover" }, { "chave", chave }, { "maquina", Environment.MachineName }, { "maquina_id", IdMaquina() } }, token, out status);
        mensagem = null;
        if (status == 200) return true;
        if (status == 0 && hash != null && hash == Sha256(chave)) { mensagem = "Sem internet: chave conferida neste computador."; return true; }
        mensagem = status == 0 ? "Sem conexão com o AssisPrint para conferir a chave. Confira a internet e tente de novo." : (Texto(resp, "erro") ?? "Chave recusada.");
        return false;
    }

    public static bool Instalado()
    {
        return File.Exists(Path.Combine(Pasta, "config.json")) || Rodar("schtasks.exe", "/Query /TN \"" + TAREFA + "\"", true) == 0;
    }
    public static string ClienteInstalado() { return Texto(LerJson(Path.Combine(Pasta, "config.json")), "cliente"); }
    public static bool AuditechInstalado() { object v; return LerJson(Path.Combine(Pasta, "config.json")).TryGetValue("auditech", out v) && v is bool && (bool)v; }

    // ------------------------------------------------------------------ instalar (depois da chave aceita)
    public static int InstalarCom(Dictionary<string, object> resp, string chaveOk, bool buscar, bool inventario, bool auditech, string faixas, Relato rel)
    {
        if (!buscar && !inventario && !auditech) throw new Exception("Escolha ao menos uma coleta: as impressoras da rede, este computador ou a auditoria de impressões.");
        string url = Texto(LerConfigEmbutida(), "url") ?? URL_PADRAO;
        string cliente = Texto(resp, "cliente"), token = Texto(resp, "token");
        string cfgArq = Path.Combine(Pasta, "config.json");
        Dictionary<string, object> cfg = LerJson(cfgArq);   // reinstalação: mantém redes e IPs configurados

        rel("Copiando arquivos", 4);
        rel("Programa: " + PastaProg, 0);
        rel("Dados: " + Pasta, 0);
        Directory.CreateDirectory(Pasta);
        Directory.CreateDirectory(PastaProg);
        // o agente vem do AssisPrint, criptografado e assinado, só para este computador (token recebido agora)
        int stP;
        Dictionary<string, object> pac = Postar(url.TrimEnd('/') + "/functions/v1/agente-pacote",
            new Dictionary<string, object> { { "acao", "instalar" }, { "maquina_id", IdMaquina() } }, token, out stP);
        if (stP != 200) throw new Exception("Não consegui baixar o agente do AssisPrint (" + (Texto(pac, "erro") ?? (stP == 0 ? "sem conexão" : "código " + stP)) + ").");
        string versaoAgente;
        Pacote.Gravar(pac, out versaoAgente);
        rel("Agente " + versaoAgente + " recebido e conferido (assinatura da Assistech).", 0);
        foreach (string antigo in new[] { "agente.ps1", "agente.anterior.ps1", "agente.novo.ps1" }) { try { File.Delete(Path.Combine(PastaProg, antigo)); } catch { } }
        string exeDestino = Path.Combine(PastaProg, "AssisPrint-Agente.exe");
        string exeAtual = Process.GetCurrentProcess().MainModule.FileName;
        Rodar("schtasks.exe", "/End /TN \"" + TAREFA + "\"", true);   // reinstalação: a coleta em andamento solta o .exe
        if (!string.Equals(Path.GetFullPath(exeAtual), Path.GetFullPath(exeDestino), StringComparison.OrdinalIgnoreCase))
            File.Copy(exeAtual, exeDestino, true);
        // versões até a 1.4 guardavam o programa junto com os dados: sai de lá, a configuração fica
        foreach (string antigo in ArquivosAntigos)
        {
            string a = Path.Combine(Pasta, antigo);
            if (File.Exists(a) && !string.Equals(Path.GetFullPath(a), Path.GetFullPath(exeAtual), StringComparison.OrdinalIgnoreCase)) { try { File.Delete(a); } catch { } }
        }

        cfg["url"] = url;
        cfg["token"] = token;
        cfg["cliente"] = cliente;
        cfg["chave_hash"] = Sha256(chaveOk);
        cfg["impressoras"] = buscar;
        cfg["inventario"] = inventario;
        cfg["auditech"] = auditech;
        cfg["termo_versao"] = Termo.VERSAO;
        if (faixas != null) cfg["faixas"] = faixas.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries);
        if (!cfg.ContainsKey("faixas")) cfg["faixas"] = new string[0];
        if (!cfg.ContainsKey("ips")) cfg["ips"] = new string[0];
        if (!cfg.ContainsKey("comunidade")) cfg["comunidade"] = "public";
        if (!cfg.ContainsKey("contadores_extras")) cfg["contadores_extras"] = new object[0];
        File.WriteAllText(cfgArq, Ser.Serialize(cfg), new UTF8Encoding(false));
        File.WriteAllText(Path.Combine(PastaProg, "Termo de uso e privacidade.txt"), Termo.TextoSimples(), new UTF8Encoding(true));
        // pasta só para administradores e o sistema (a configuração tem o código do cliente)
        Rodar("icacls.exe", "\"" + Pasta + "\" /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F", true);
        // o programa também: os usuários do computador não abrem nem copiam o agente
        Rodar("icacls.exe", "\"" + PastaProg + "\" /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F", true);
        rel("Arquivos e configuração gravados.", 1);
        InstalarPainel(rel);

        // "Aplicativos instalados" do Windows: desinstalar por lá também pede a chave
        rel("Registrando no Windows", 4);
        using (RegistryKey baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
        using (RegistryKey k = baseKey.CreateSubKey(CHAVE_REG))
        {
            k.SetValue("DisplayName", "AssisPrint Agente");
            k.SetValue("DisplayVersion", versaoAgente);
            k.SetValue("Publisher", "Assistech");
            k.SetValue("DisplayIcon", exeDestino + ",0");
            k.SetValue("InstallLocation", PastaProg);
            // a pasta do programa só abre para administradores: "Desinstalar" do Windows roda sem elevação, então pede o UAC antes
            k.SetValue("UninstallString", "\"" + Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), @"System32\WindowsPowerShell\v1.0\powershell.exe") + "\" -NoProfile -WindowStyle Hidden -Command \"Start-Process -Verb RunAs -FilePath '" + exeDestino + "' -ArgumentList '/remover'\"");
            k.SetValue("InstallDate", DateTime.Now.ToString("yyyyMMdd"));
            k.SetValue("Comments", "Cliente: " + cliente + ". Para desinstalar é preciso a chave de instalação.");
            k.SetValue("URLInfoAbout", "https://axioninfraestrutura-cyber.github.io/assistech-gestao-comercial/assisprint/");
            long kb = 0; foreach (string f in Directory.GetFiles(PastaProg)) kb += new FileInfo(f).Length / 1024;
            k.SetValue("EstimatedSize", (int)Math.Max(1, kb), RegistryValueKind.DWord);
            k.SetValue("NoModify", 1, RegistryValueKind.DWord);
            k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }

        // tarefa agendada: a cada 15 minutos, como SYSTEM, sem janela, mesmo sem ninguém logado
        string xmlArq = Path.Combine(Path.GetTempPath(), "assisprint-tarefa.xml");
        File.WriteAllText(xmlArq, XmlTarefa(exeDestino), Encoding.Unicode);
        int rc;
        try { rc = Rodar("schtasks.exe", "/Create /TN \"" + TAREFA + "\" /XML \"" + xmlArq + "\" /F", true); }
        finally { try { File.Delete(xmlArq); } catch { } }
        if (rc != 0) throw new Exception("Não consegui criar a tarefa agendada (código " + rc + ").");
        rel("Tarefa agendada criada: envia a cada 15 minutos, também na bateria, ao ligar o computador e quando ele acorda.", 1);

        // primeira coleta, já enviando ao AssisPrint
        rel(buscar && inventario ? "Lendo este computador e procurando impressoras" : buscar ? "Procurando as impressoras da rede" : "Lendo este computador e enviando ao AssisPrint", 4);
        rel(buscar ? "Isso leva cerca de 1 minuto." : "Isso leva cerca de 40 segundos.", 0);
        int antes = File.Exists(Log) ? File.ReadAllLines(Log).Length : 0;
        int r = Rodar(exeDestino, "/executar", true);
        bool enviou = false;
        if (File.Exists(Log))
        {
            string[] linhas = File.ReadAllLines(Log, Encoding.UTF8);
            for (int i = Math.Min(antes, linhas.Length); i < linhas.Length; i++)
            {
                string l = linhas[i];
                if (l.Contains("Inventário enviado") || l.Contains("Enviado ao AssisPrint")) enviou = true;
                rel(l, l.Contains("ERRO") ? 3 : 0);
            }
        }
        if (enviou && r == 0) { rel("Agente instalado e conectado ao AssisPrint.", 1); return 0; }
        rel("O agente foi instalado, mas a primeira coleta não chegou ao AssisPrint.", 2);
        return 2;
    }

    // ------------------------------------------------------------------ app "AssisPrint Agente" (AssisPrint.exe, sem administrador)
    // Fica em Program Files\AssisPrint\Painel (os usuários podem abrir), com atalho no menu Iniciar: aparece na pesquisa do
    // Windows como qualquer aplicativo. Área de trabalho e ícone ao lado do relógio são opções do fim da instalação.
    public static readonly string PastaPainel = Path.Combine(PastaProg, "Painel");
    public static string ExePainel { get { return Path.Combine(PastaPainel, "AssisPrint.exe"); } }
    static string AtalhoMenu { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms), "AssisPrint Agente.lnk"); } }
    static string AtalhoArea { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory), "AssisPrint Agente.lnk"); } }
    const string INICIAR = @"Software\Microsoft\Windows\CurrentVersion\Run", NOME_APP = "AssisPrint Agente";
    // /atalho sim|nao (área de trabalho, padrão sim) e /bandeja sim|nao (ícone ao lado do relógio, padrão não) na instalação silenciosa
    public static string AtalhoArg, BandejaArg;

    public static void InstalarPainel(Relato rel)
    {
        try
        {
            FecharPainel();
            Directory.CreateDirectory(PastaPainel);
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("painel.exe"))
            {
                if (s == null) { rel("Este instalador não traz o app do agente.", 2); return; }
                using (FileStream f = File.Create(ExePainel)) s.CopyTo(f);
            }
            // a pasta do programa é só de administradores; o app abre para todos (só lê o resumo das coletas)
            Rodar("icacls.exe", "\"" + PastaPainel + "\" /grant *S-1-5-32-545:(OI)(CI)RX", true);
            CriarAtalho(AtalhoMenu, ExePainel, "", "Veja se o agente do AssisPrint está rodando e enviando");
            rel("App \"AssisPrint Agente\" instalado: abra pelo menu Iniciar ou pela pesquisa do Windows.", 1);
        }
        catch (Exception e) { rel("Não consegui instalar o app do agente: " + e.Message, 2); }
    }
    public static void OpcoesPainel(bool area, bool bandeja)
    {
        if (!File.Exists(ExePainel)) return;
        try { if (area) CriarAtalho(AtalhoArea, ExePainel, "", "Veja se o agente do AssisPrint está rodando e enviando"); else if (File.Exists(AtalhoArea)) File.Delete(AtalhoArea); } catch { }
        try
        {
            using (RegistryKey b = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
            using (RegistryKey k = b.CreateSubKey(INICIAR))
            { if (bandeja) k.SetValue(NOME_APP, "\"" + ExePainel + "\" /bandeja"); else k.DeleteValue(NOME_APP, false); }
        }
        catch { }
    }
    // o instalador roda como administrador: abre o app pelo Explorer, como o usuário comum (e o ícone do relógio, se ligado, sobe junto)
    public static void AbrirPainel() { try { if (File.Exists(ExePainel)) Process.Start("explorer.exe", "\"" + ExePainel + "\""); } catch { } }
    static void FecharPainel()
    {
        foreach (Process p in Process.GetProcessesByName("AssisPrint")) { try { p.Kill(); p.WaitForExit(3000); } catch { } }
    }
    public static void RemoverPainel()
    {
        FecharPainel();
        foreach (string a in new[] { AtalhoMenu, AtalhoArea }) { try { if (File.Exists(a)) File.Delete(a); } catch { } }
        OpcoesPainelRemover();
        try { string d = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "AssisPrint-Painel"); if (Directory.Exists(d)) Directory.Delete(d, true); } catch { }
    }
    static void OpcoesPainelRemover()
    {
        try { using (RegistryKey b = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)) using (RegistryKey k = b.OpenSubKey(INICIAR, true)) if (k != null) k.DeleteValue(NOME_APP, false); } catch { }
    }
    static void CriarAtalho(string lnk, string alvo, string argumentos, string descricao)
    {
        Type t = Type.GetTypeFromProgID("WScript.Shell");
        object sh = Activator.CreateInstance(t);
        try
        {
            object sc = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, sh, new object[] { lnk });
            Type ts = sc.GetType();
            ts.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { alvo });
            ts.InvokeMember("Arguments", BindingFlags.SetProperty, null, sc, new object[] { argumentos });
            ts.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { Path.GetDirectoryName(alvo) });
            ts.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { descricao });
            ts.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { alvo + ",0" });
            ts.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
            Marshal.ReleaseComObject(sc);
        }
        finally { Marshal.ReleaseComObject(sh); }
    }

    // ------------------------------------------------------------------ /impressora (aberto pelo app, com administrador)
    // AssisPrint-Agente.exe /impressora instalar \\SERVIDOR\fila [/ip 192.168.0.46] [/trocar]   liga na fila do servidor para todos os
    //   usuários (com o driver) e, com /trocar, tira a impressora direta do mesmo IP (guardada para voltar se a fila for removida)
    // AssisPrint-Agente.exe /impressora remover \\SERVIDOR\fila                                  tira a ligação e devolve a direta
    static readonly Regex FILA_OK = new Regex(@"^\\\\([A-Za-z0-9._-]{1,63})\\([A-Za-z0-9._ -]{1,80})$");
    static readonly Regex IP_OK = new Regex(@"^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$");
    static readonly Regex NOME_OK = new Regex(@"^[^\\,""]{1,200}$");
    static string ArqApp { get { return Path.Combine(Pasta, "impressoras-app.json"); } }

    static int Impressora(string[] args)
    {
        string acao = args.Length > 1 ? args[1].ToLowerInvariant() : "", cx = args.Length > 2 ? args[2] : "", ip = null; bool trocar = false, usuarioOk = false; string nomeImp = null;
        for (int i = 3; i < args.Length; i++)
        {
            string a = args[i].TrimStart('/', '-').ToLowerInvariant();
            if (a == "ip" && i + 1 < args.Length) ip = args[++i]; else if (a == "trocar") trocar = true; else if (a == "usuario-ok") usuarioOk = true; else if (a == "nome" && i + 1 < args.Length) nomeImp = args[++i];
        }
        try
        {
            Match m = FILA_OK.Match(cx);
            if (!m.Success || (acao != "instalar" && acao != "remover") || (ip != null && !IP_OK.IsMatch(ip)) || (nomeImp != null && !NOME_OK.IsMatch(nomeImp))) throw new Exception("Pedido inválido.");
            string conexao = Path.Combine(@"SYSTEM\CurrentControlSet\Control\Print\Connections", ",," + m.Groups[1].Value + "," + m.Groups[2].Value);
            var app = File.Exists(ArqApp) ? LerJson(ArqApp) : new Dictionary<string, object>();
            var lista = new List<object>(); object x;
            if (app.TryGetValue("conexoes", out x) && x is object[]) lista.AddRange((object[])x);
            Dictionary<string, object> meu = null;
            foreach (object o in lista) { var d = o as Dictionary<string, object>; if (d != null && string.Equals(Texto(d, "cx"), cx, StringComparison.OrdinalIgnoreCase)) meu = d; }

            if (acao == "instalar")
            {
                // /in instala o driver (como administrador, o Windows deixa) e /ga liga a fila para todos os usuários
                // (com /usuario-ok o app já ligou na conta do usuário, que tem o login do servidor: aqui o /in só daria erro de credencial)
                if (!usuarioOk) Rodar("rundll32.exe", "printui.dll,PrintUIEntry /in /q /n\"" + cx + "\"", true);
                Rodar("rundll32.exe", "printui.dll,PrintUIEntry /ga /q /n\"" + cx + "\"", true);
                // servidor que pede usuário e senha (grupo de trabalho): a ligação "para todos" é recusada, porque é feita pelo
                // Windows sem a conta do servidor; a do usuário (com a conta guardada no Windows dele) funciona e basta
                string doUsuario = Path.Combine(@"Printers\Connections", ",," + m.Groups[1].Value + "," + m.Groups[2].Value);
                // o Windows guarda a ligação pelo nome da impressora no servidor, não pelo compartilhamento
                string conexaoNome = nomeImp == null ? conexao : Path.Combine(@"SYSTEM\CurrentControlSet\Control\Print\Connections", ",," + m.Groups[1].Value + "," + nomeImp);
                string doUsuarioNome = nomeImp == null ? doUsuario : Path.Combine(@"Printers\Connections", ",," + m.Groups[1].Value + "," + nomeImp);
                for (int i = 0; i < 15 && !ExisteConexao(conexao) && !ExisteConexao(conexaoNome) && !usuarioOk && !ExisteDoUsuario(doUsuario) && !ExisteDoUsuario(doUsuarioNome); i++) System.Threading.Thread.Sleep(1000);
                bool paraTodos = ExisteConexao(conexao) || ExisteConexao(conexaoNome);
                if (!paraTodos && !usuarioOk && !ExisteDoUsuario(doUsuario) && !ExisteDoUsuario(doUsuarioNome))
                    throw new Exception("O Windows não conseguiu ligar na fila " + cx + ".\n\nSe o servidor pede usuário e senha: aperte Win + R, digite \\\\" + m.Groups[1].Value +
                        ", entre com a conta do servidor (" + m.Groups[1].Value + "\\usuário) marcando \"Lembrar minhas credenciais\" e clique em Instalar de novo.\n\nConfira também se o servidor está ligado e se a impressora está compartilhada nele.");
                var removidas = new List<object>();
                if (meu != null && meu.TryGetValue("removidas", out x) && x is object[]) removidas.AddRange((object[])x);
                if (trocar && ip != null)
                    foreach (Dictionary<string, object> d in Diretas())
                    {
                        if (Texto(d, "ip") != ip) continue;
                        Rodar("rundll32.exe", "printui.dll,PrintUIEntry /dl /q /n\"" + Texto(d, "nome") + "\"", true);
                        removidas.Add(new Dictionary<string, object> { { "nome", Texto(d, "nome") }, { "driver", Texto(d, "driver") }, { "porta", Texto(d, "porta") }, { "ip", ip }, { "share", Texto(d, "share") } });
                        Registrar("Impressora direta " + Texto(d, "nome") + " (" + ip + ") retirada pelo app; agora imprime por " + cx);
                    }
                if (meu == null) { meu = new Dictionary<string, object>(); lista.Add(meu); }
                meu["cx"] = cx; meu["ip"] = ip; meu["em"] = DateTime.Now.ToString("o"); meu["removidas"] = removidas.ToArray(); meu["para_todos"] = paraTodos;
                Registrar("Impressora " + cx + " instalada pelo app " + (paraTodos ? "para todos os usuários" : "para o usuário " + Environment.UserName + " (o servidor pede senha: cada usuário precisa da conta do servidor guardada no Windows)"));
            }
            else
            {
                Rodar("rundll32.exe", "printui.dll,PrintUIEntry /gd /q /n\"" + cx + "\"", true);
                Rodar("rundll32.exe", "printui.dll,PrintUIEntry /dn /q /n\"" + cx + "\"", true);
                if (nomeImp != null) { string porNome = "\\\\" + m.Groups[1].Value + "\\" + nomeImp; Rodar("rundll32.exe", "printui.dll,PrintUIEntry /gd /q /n\"" + porNome + "\"", true); Rodar("rundll32.exe", "printui.dll,PrintUIEntry /dn /q /n\"" + porNome + "\"", true); }
                if (meu != null && meu.TryGetValue("removidas", out x) && x is object[])
                    foreach (object o in (object[])x) { var d = o as Dictionary<string, object>; if (d != null) DevolverDireta(d); }
                if (meu != null) lista.Remove(meu);
                Registrar("Impressora " + cx + " removida pelo app");
            }
            app["conexoes"] = lista.ToArray();
            File.WriteAllText(ArqApp, Ser.Serialize(app), new UTF8Encoding(false));
            // a ligação "para todos" aparece para quem já está com a sessão aberta depois de reiniciar o spooler (sem trabalhos na fila)
            Rodar("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -Command \"if (-not @(Get-CimInstance Win32_PrintJob -ErrorAction SilentlyContinue).Count) { Restart-Service Spooler -Force }\"", true);
            Rodar("schtasks.exe", "/Run /TN \"" + TAREFA + "\"", true);
            return 0;
        }
        catch (Exception e) { MessageBox.Show(e.Message, "AssisPrint Agente", MessageBoxButtons.OK, MessageBoxIcon.Warning); return 1; }
    }
    static bool ExisteDoUsuario(string chave)
    {
        try { using (RegistryKey k = Registry.CurrentUser.OpenSubKey(chave)) return k != null; } catch { return false; }
    }
    static bool ExisteConexao(string chave)
    {
        using (RegistryKey b = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)) using (RegistryKey k = b.OpenSubKey(chave)) return k != null;
    }
    static void Registrar(string t) { try { File.AppendAllText(Log, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + t + Environment.NewLine, Encoding.UTF8); } catch { } }
    // impressoras diretas (com IP) que o agente listou na última coleta
    static List<Dictionary<string, object>> Diretas()
    {
        var r = new List<Dictionary<string, object>>(); object x;
        try
        {
            var st = LerJson(Path.Combine(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "AssisPrint-Painel"), "status.json"));
            var rec = st.TryGetValue("recursos", out x) ? x as Dictionary<string, object> : null;
            var imp = rec != null && rec.TryGetValue("impressoras", out x) ? x as Dictionary<string, object> : null;
            if (imp != null && imp.TryGetValue("diretas", out x) && x is object[]) foreach (object o in (object[])x) { var d = o as Dictionary<string, object>; if (d != null) r.Add(d); }
        }
        catch { }
        return r;
    }
    static string Ps(string s) { return "'" + (s ?? "").Replace("'", "''") + "'"; }
    static void DevolverDireta(Dictionary<string, object> d)
    {
        string nome = Texto(d, "nome"), driver = Texto(d, "driver"), porta = Texto(d, "porta"), ip = Texto(d, "ip"), share = Texto(d, "share");
        if (nome == null || driver == null || ip == null || !IP_OK.IsMatch(ip)) return;
        // porta WSD não se cria por comando: volta numa porta TCP/IP padrão com o mesmo IP
        if (porta == null || porta.StartsWith("WSD-", StringComparison.OrdinalIgnoreCase)) porta = "IP_" + ip;
        string cmd = "$ErrorActionPreference='Stop'; if (-not (Get-PrinterPort -Name " + Ps(porta) + " -ErrorAction SilentlyContinue)) { Add-PrinterPort -Name " + Ps(porta) + " -PrinterHostAddress " + Ps(ip) + " }; " +
            "if (-not (Get-Printer -Name " + Ps(nome) + " -ErrorAction SilentlyContinue)) { Add-Printer -Name " + Ps(nome) + " -DriverName " + Ps(driver) + " -PortName " + Ps(porta) + " }" +
            (share != null ? "; Set-Printer -Name " + Ps(nome) + " -Shared $true -ShareName " + Ps(share) : "");
        int rc = Rodar("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -EncodedCommand " + Convert.ToBase64String(Encoding.Unicode.GetBytes(cmd)), true);
        Registrar(rc == 0 ? "Impressora direta " + nome + " (" + ip + ") devolvida pelo app" : "Não consegui devolver a impressora direta " + nome + " (código " + rc + ")");
    }

    // ------------------------------------------------------------------ /configurar (aberto pelo app, com administrador)
    // AssisPrint-Agente.exe /configurar /computador sim /impressoras nao /auditech nao: muda as coletas e roda o agente na hora
    static string SimNao(Dictionary<string, object> d, string k) { object v; return d.TryGetValue(k, out v) && v is bool && (bool)v ? "sim" : "não"; }
    static int Configurar(string[] args)
    {
        string cfgArq = Path.Combine(Pasta, "config.json");
        try
        {
            if (!File.Exists(cfgArq)) throw new Exception("O agente não está instalado neste computador.");
            Dictionary<string, object> cfg = LerJson(cfgArq);
            for (int i = 1; i + 1 < args.Length; i++)
            {
                string a = args[i].TrimStart('/', '-').ToLowerInvariant(), v = args[i + 1].ToLowerInvariant();
                if (a == "computador") { cfg["inventario"] = Sim(v); i++; }
                else if (a == "impressoras") { cfg["impressoras"] = Sim(v); i++; }
                else if (a == "auditech") { cfg["auditech"] = Sim(v); i++; }
            }
            object x; bool algum = false;
            foreach (string c in new[] { "inventario", "impressoras", "auditech" }) if (cfg.TryGetValue(c, out x) && x is bool && (bool)x) algum = true;
            if (!algum) throw new Exception("Deixe pelo menos uma coleta marcada.");
            File.WriteAllText(cfgArq, Ser.Serialize(cfg), new UTF8Encoding(false));
            try { File.AppendAllText(Log, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  Opções mudadas pelo app: inventário " + SimNao(cfg, "inventario") + ", impressoras " + SimNao(cfg, "impressoras") + ", Auditech " + SimNao(cfg, "auditech") + Environment.NewLine, Encoding.UTF8); } catch { }
            Rodar("schtasks.exe", "/Run /TN \"" + TAREFA + "\"", true);
            return 0;
        }
        catch (Exception e) { MessageBox.Show(e.Message, "AssisPrint Agente", MessageBoxButtons.OK, MessageBoxIcon.Warning); return 1; }
    }

    // ------------------------------------------------------------------ remover (depois da chave conferida)
    public static int RemoverCom(Relato rel)
    {
        RemoverPainel();
        rel("Removendo a tarefa agendada", 4);
        Rodar("schtasks.exe", "/Delete /TN \"" + TAREFA + "\" /F", true);
        LimparRegistro();
        rel("Tarefa e registro do Windows removidos.", 1);
        rel("Apagando os arquivos", 4);
        // o próprio .exe pode estar rodando de dentro da pasta: apaga o resto agora e a pasta ao fechar
        string exeAtual = Process.GetCurrentProcess().MainModule.FileName;
        foreach (string pasta in new[] { PastaProg, Pasta })
        {
            if (!Directory.Exists(pasta)) continue;
            if (exeAtual.StartsWith(pasta + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            {
                foreach (string f in Directory.GetFiles(pasta)) { try { if (!string.Equals(f, exeAtual, StringComparison.OrdinalIgnoreCase)) File.Delete(f); } catch { } }
                limparPastaAoSair = true;
            }
            else { try { Directory.Delete(pasta, true); } catch { limparPastaAoSair = true; } }
        }
        rel("Agente removido deste computador.", 1);
        return 0;
    }

    static void ApagarPastaDepois()
    {
        try
        {
            var p = new ProcessStartInfo("cmd.exe", "/c ping 127.0.0.1 -n 3 >nul & rmdir /s /q \"" + PastaProg + "\" & rmdir /s /q \"" + Pasta + "\"") { CreateNoWindow = true, UseShellExecute = false, WindowStyle = ProcessWindowStyle.Hidden };
            Process.Start(p);
        }
        catch { }
    }

    public static void LimparRegistro()
    {
        try { using (RegistryKey b = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)) b.DeleteSubKeyTree(CHAVE_REG, false); } catch { }
    }

    // ------------------------------------------------------------------ apoio
    // aceita com ou sem traços e em minúsculas: ap7y44y9txdvgk -> AP-7Y44-Y9TX-DVGK
    public static string Normalizar(string s)
    {
        if (s == null) return null;
        string t = Regex.Replace(s.ToUpperInvariant(), "[^0-9A-Z]", "");
        if (t.StartsWith("AP")) t = t.Substring(2);
        return t.Length == 12 ? "AP-" + t.Substring(0, 4) + "-" + t.Substring(4, 4) + "-" + t.Substring(8) : null;
    }

    static string IdMaquina()
    {
        try
        {
            using (RegistryKey b = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
            using (RegistryKey k = b.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography"))
            {
                object g = k == null ? null : k.GetValue("MachineGuid");
                if (g != null) return "win:" + g;
            }
        }
        catch { }
        return "nome:" + Environment.MachineName;
    }

    static string Sha256(string s)
    {
        using (var h = SHA256.Create())
        {
            byte[] b = h.ComputeHash(Encoding.UTF8.GetBytes("assisprint:" + s));
            var sb = new StringBuilder(); foreach (byte x in b) sb.Append(x.ToString("x2")); return sb.ToString();
        }
    }

    // POST JSON; status 0 = sem conexão
    static Dictionary<string, object> Postar(string url, Dictionary<string, object> corpo, string token, out int status)
    {
        try
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "POST"; req.ContentType = "application/json; charset=utf-8"; req.Timeout = 30000;
            req.UserAgent = "AssisPrint-Agente/" + VERSAO;
            if (token != null) req.Headers["x-agente-token"] = token;
            byte[] b = Encoding.UTF8.GetBytes(Ser.Serialize(corpo));
            using (Stream s = req.GetRequestStream()) s.Write(b, 0, b.Length);
            using (var r = (HttpWebResponse)req.GetResponse()) { status = (int)r.StatusCode; return LerResposta(r); }
        }
        catch (WebException e)
        {
            var r = e.Response as HttpWebResponse;
            if (r == null) { status = 0; return new Dictionary<string, object>(); }
            status = (int)r.StatusCode; return LerResposta(r);
        }
    }
    static Dictionary<string, object> LerResposta(HttpWebResponse r)
    {
        using (var sr = new StreamReader(r.GetResponseStream(), Encoding.UTF8))
        {
            try { return Ser.Deserialize<Dictionary<string, object>>(sr.ReadToEnd()) ?? new Dictionary<string, object>(); }
            catch { return new Dictionary<string, object>(); }
        }
    }

    static Dictionary<string, object> LerJson(string arq)
    {
        if (File.Exists(arq)) { try { return Ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(arq, Encoding.UTF8)) ?? new Dictionary<string, object>(); } catch { } }
        return new Dictionary<string, object>();
    }

    // Definição completa da tarefa. Pelo schtasks "simples" o Windows deixa "só executar ligado na tomada",
    // e num notebook na bateria a coleta parava. Aqui:
    //  - roda na bateria e não é interrompida ao tirar da tomada;
    //  - StartWhenAvailable: se o computador estava desligado/suspenso na hora, roda assim que der;
    //  - também roda 2 minutos depois de ligar o computador;
    //  - limite de 30 minutos: uma coleta travada não bloqueia as próximas (IgnoreNew).
    // a tarefa chama o próprio .exe (/executar), que abre o agente na memória: sem PowerShell visível, sem .ps1 no disco
    static string XmlTarefa(string exe)
    {
        string inicio = DateTime.Now.AddMinutes(1).ToString("yyyy-MM-dd'T'HH:mm:ss");
        string comando = System.Security.SecurityElement.Escape(exe);
        return "<?xml version=\"1.0\" encoding=\"UTF-16\"?>\r\n" +
"<Task version=\"1.2\" xmlns=\"http://schemas.microsoft.com/windows/2004/02/mit/task\">\r\n" +
"  <RegistrationInfo><Author>Assistech</Author><Description>AssisPrint: envia ao AssisPrint o inventário deste computador e, se configurado, as impressoras da rede, a cada 15 minutos.</Description></RegistrationInfo>\r\n" +
"  <Triggers>\r\n" +
"    <TimeTrigger><Repetition><Interval>PT15M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition><StartBoundary>" + inicio + "</StartBoundary><Enabled>true</Enabled></TimeTrigger>\r\n" +
"    <BootTrigger><Delay>PT2M</Delay><Enabled>true</Enabled></BootTrigger>\r\n" +
"  </Triggers>\r\n" +
"  <Principals><Principal id=\"Author\"><UserId>S-1-5-18</UserId><RunLevel>HighestAvailable</RunLevel></Principal></Principals>\r\n" +
"  <Settings>\r\n" +
"    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>\r\n" +
"    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>\r\n" +
"    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>\r\n" +
"    <AllowHardTerminate>true</AllowHardTerminate>\r\n" +
"    <StartWhenAvailable>true</StartWhenAvailable>\r\n" +
"    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>\r\n" +
"    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>\r\n" +
"    <AllowStartOnDemand>true</AllowStartOnDemand>\r\n" +
"    <Enabled>true</Enabled>\r\n" +
"    <Hidden>false</Hidden>\r\n" +
"    <RunOnlyIfIdle>false</RunOnlyIfIdle>\r\n" +
"    <WakeToRun>false</WakeToRun>\r\n" +
"    <ExecutionTimeLimit>PT30M</ExecutionTimeLimit>\r\n" +
"    <Priority>7</Priority>\r\n" +
"  </Settings>\r\n" +
"  <Actions Context=\"Author\"><Exec><Command>" + comando + "</Command><Arguments>/executar</Arguments></Exec></Actions>\r\n" +
"</Task>\r\n";
    }

    // Endereço do AssisPrint gravado no final do .exe (opcional): ##ASSISPRINT-CONFIG##{"url":...}
    static Dictionary<string, object> LerConfigEmbutida()
    {
        try
        {
            byte[] b = File.ReadAllBytes(Process.GetCurrentProcess().MainModule.FileName);
            byte[] m = Encoding.ASCII.GetBytes(MARCA);
            int inicio = Math.Max(0, b.Length - 64 * 1024);
            for (int i = b.Length - m.Length; i >= inicio; i--)
            {
                bool ok = true;
                for (int j = 0; j < m.Length && ok; j++) ok = b[i + j] == m[j];
                if (!ok) continue;
                string json = Encoding.UTF8.GetString(b, i + m.Length, b.Length - i - m.Length).Trim('\0', ' ', '\r', '\n');
                return Ser.Deserialize<Dictionary<string, object>>(json) ?? new Dictionary<string, object>();
            }
        }
        catch { }
        return new Dictionary<string, object>();
    }

    public static string Texto(Dictionary<string, object> d, string k)
    {
        object v; return d != null && d.TryGetValue(k, out v) && v is string && ((string)v).Trim().Length > 0 ? ((string)v).Trim() : null;
    }

    static int Rodar(string exe, string argumentos, bool esconder)
    {
        var p = new ProcessStartInfo(exe, argumentos) { UseShellExecute = false, CreateNoWindow = esconder, RedirectStandardOutput = esconder, RedirectStandardError = esconder };
        using (Process pr = Process.Start(p))
        {
            if (esconder) { pr.StandardOutput.ReadToEnd(); pr.StandardError.ReadToEnd(); }
            pr.WaitForExit();
            return pr.ExitCode;
        }
    }
}
