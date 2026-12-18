// AssisPrint - instalador do agente (.exe), o mesmo para todos os clientes.
// Para instalar e para desinstalar é preciso a CHAVE DE INSTALAÇÃO do cliente (ex.: AP-7Y44-Y9TX-DVGK),
// que o administrador vê no AssisPrint: Clientes > (cliente) > aba Agente coletor.
// O agente envia ao AssisPrint o inventário deste computador (e dos monitores ligados nele) e, no computador
// escolhido para isso, também as impressoras da rede.
//
// Opções:  /chave AP-XXXX-XXXX-XXXX   informa a chave sem perguntar (instalação remota em vários computadores)
//          /impressoras sim|nao      este computador procura as impressoras da rede?
//          /faixas 10.0.5.1-254,10.0.6.0/24   redes a procurar (padrão: a rede deste computador)
//          /remover                  desinstala (pede a chave)
//          /silencioso               não pergunta nada nem espera Enter (exige /chave)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Microsoft.Win32;

[assembly: AssemblyTitle("AssisPrint - Agente")]
[assembly: AssemblyDescription("Instala o agente do AssisPrint: inventário do computador, monitores e impressoras da rede")]
[assembly: AssemblyCompany("Assistech")]
[assembly: AssemblyProduct("AssisPrint")]
[assembly: AssemblyCopyright("Assistech")]
[assembly: AssemblyVersion("1.2.0.0")]
[assembly: AssemblyFileVersion("1.2.0.0")]

class Instalador
{
    const string VERSAO = "1.2.0";
    const string MARCA = "##ASSISPRINT-CONFIG##";
    const string TAREFA = "AssisPrint Agente";
    const string CHAVE_REG = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\AssisPrintAgente";
    const string URL_PADRAO = "https://oixkzrwjpxxlhuymethx.supabase.co";
    static readonly string Pasta = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "AssisPrint");
    static readonly JavaScriptSerializer Ser = new JavaScriptSerializer();
    static bool silencioso;

    static int Main(string[] args)
    {
        try { Console.OutputEncoding = Encoding.UTF8; } catch { }
        try { Console.Title = "AssisPrint - Agente"; } catch { }
        ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;   // TLS 1.2
        bool remover = false; string faixas = null, chave = null, impressoras = null;
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i].TrimStart('/', '-').ToLowerInvariant();
            if (a == "remover" || a == "desinstalar") remover = true;
            else if (a == "silencioso") silencioso = true;
            else if (a == "faixas" && i + 1 < args.Length) faixas = args[++i];
            else if (a == "chave" && i + 1 < args.Length) chave = args[++i];
            else if (a == "impressoras" && i + 1 < args.Length) impressoras = args[++i].ToLowerInvariant();
        }
        try
        {
            Titulo(remover);
            int r = remover ? Remover(chave) : Instalar(chave, faixas, impressoras);
            Pausa();
            return r;
        }
        catch (Exception e)
        {
            Cor(ConsoleColor.Red, "  ERRO: " + e.Message);
            Pausa();
            return 1;
        }
    }

    // ------------------------------------------------------------------ instalar
    static int Instalar(string chave, string faixas, string impressoras)
    {
        string url = Texto(LerConfigEmbutida(), "url") ?? URL_PADRAO;
        string cfgArq = Path.Combine(Pasta, "config.json");
        Dictionary<string, object> cfg = LerJson(cfgArq);   // reinstalação: mantém redes e IPs configurados

        // 1) chave do cliente, conferida no AssisPrint
        Dictionary<string, object> resp = null; string chaveOk = null;
        for (int tentativa = 1; resp == null; tentativa++)
        {
            string k = chave != null && tentativa == 1 ? chave : PedirChave("Chave de instalação do cliente");
            string n = Normalizar(k);
            if (n == null) { Cor(ConsoleColor.Yellow, "  A chave tem o formato AP-XXXX-XXXX-XXXX."); }
            else
            {
                Console.WriteLine("  Conferindo a chave no AssisPrint...");
                int status; resp = Postar(url + "/functions/v1/agente-chave", new Dictionary<string, object> {
                    { "acao", "instalar" }, { "chave", n }, { "maquina", Environment.MachineName }, { "maquina_id", IdMaquina() } }, null, out status);
                if (status == 0) throw new Exception("Sem conexão com o AssisPrint. Confira a internet deste computador e tente de novo.");
                if (status != 200) { Cor(ConsoleColor.Red, "  " + (Texto(resp, "erro") ?? "Chave recusada.")); resp = null; }
                else chaveOk = n;
            }
            if (resp == null && (silencioso || tentativa >= 3)) throw new Exception("Instalação cancelada: chave de instalação incorreta.");
        }
        string cliente = Texto(resp, "cliente"), token = Texto(resp, "token");
        Guid g;
        if (token == null || !Guid.TryParse(token, out g)) throw new Exception("O AssisPrint não devolveu a configuração do cliente.");
        Cor(ConsoleColor.Green, "  Chave aceita. Cliente: " + cliente);
        Console.WriteLine();

        // 2) este computador procura as impressoras da rede?
        string outro = Texto(resp, "coletor_impressoras");
        bool buscar;
        if (impressoras != null) buscar = impressoras.StartsWith("s") || impressoras == "1" || impressoras.StartsWith("y");
        else if (silencioso) buscar = outro == null;
        else
        {
            if (outro != null) Console.WriteLine("  O computador " + outro + " já procura as impressoras deste cliente.");
            Console.Write("  Este computador também deve procurar as impressoras da rede? " + (outro == null ? "(S/n): " : "(s/N): "));
            string l = (Console.ReadLine() ?? "").Trim().ToLowerInvariant();
            buscar = l.Length == 0 ? outro == null : l.StartsWith("s") || l.StartsWith("y");
        }

        // 3) arquivos, configuração e permissões da pasta (só administradores e o sistema)
        Console.WriteLine("  Instalando em " + Pasta);
        Directory.CreateDirectory(Pasta);
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("agente.ps1"))
        using (FileStream f = File.Create(Path.Combine(Pasta, "agente.ps1"))) s.CopyTo(f);
        string exeDestino = Path.Combine(Pasta, "AssisPrint-Agente.exe");
        string exeAtual = Process.GetCurrentProcess().MainModule.FileName;
        if (!string.Equals(Path.GetFullPath(exeAtual), Path.GetFullPath(exeDestino), StringComparison.OrdinalIgnoreCase))
            File.Copy(exeAtual, exeDestino, true);

        cfg["url"] = url;
        cfg["token"] = token;
        cfg["cliente"] = cliente;
        cfg["chave_hash"] = Sha256(chaveOk);
        cfg["impressoras"] = buscar;
        cfg["inventario"] = true;
        if (faixas != null) cfg["faixas"] = faixas.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries);
        if (!cfg.ContainsKey("faixas")) cfg["faixas"] = new string[0];
        if (!cfg.ContainsKey("ips")) cfg["ips"] = new string[0];
        if (!cfg.ContainsKey("comunidade")) cfg["comunidade"] = "public";
        if (!cfg.ContainsKey("contadores_extras")) cfg["contadores_extras"] = new object[0];
        File.WriteAllText(cfgArq, Ser.Serialize(cfg), new UTF8Encoding(false));
        Rodar("icacls.exe", "\"" + Pasta + "\" /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F", true);

        // 4) "Aplicativos instalados" do Windows: desinstalar por lá também pede a chave
        using (RegistryKey baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
        using (RegistryKey k = baseKey.CreateSubKey(CHAVE_REG))
        {
            k.SetValue("DisplayName", "AssisPrint Agente");
            k.SetValue("DisplayVersion", VERSAO);
            k.SetValue("Publisher", "Assistech");
            k.SetValue("DisplayIcon", exeDestino);
            k.SetValue("InstallLocation", Pasta);
            k.SetValue("UninstallString", "\"" + exeDestino + "\" /remover");
            k.SetValue("InstallDate", DateTime.Now.ToString("yyyyMMdd"));
            k.SetValue("Comments", "Cliente: " + cliente + ". Para desinstalar é preciso a chave de instalação.");
            k.SetValue("NoModify", 1, RegistryValueKind.DWord);
            k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }

        // 5) tarefa agendada: a cada 15 minutos, como SYSTEM, sem janela, mesmo sem ninguém logado
        string ps1 = Path.Combine(Pasta, "agente.ps1");
        string xmlArq = Path.Combine(Path.GetTempPath(), "assisprint-tarefa.xml");
        File.WriteAllText(xmlArq, XmlTarefa(ps1), Encoding.Unicode);
        int rc;
        try { rc = Rodar("schtasks.exe", "/Create /TN \"" + TAREFA + "\" /XML \"" + xmlArq + "\" /F", true); }
        finally { try { File.Delete(xmlArq); } catch { } }
        if (rc != 0) throw new Exception("Não consegui criar a tarefa agendada (código " + rc + ").");
        Cor(ConsoleColor.Green, "  Tarefa agendada criada: envia a cada 15 minutos, também na bateria,");
        Cor(ConsoleColor.Green, "  ao ligar o computador e logo depois que ele acorda.");
        Console.WriteLine();

        // 6) primeira coleta, já enviando ao AssisPrint
        Cor(ConsoleColor.Cyan, buscar ? "  Lendo este computador e procurando impressoras (cerca de 1 minuto)..." : "  Lendo este computador e enviando ao AssisPrint (cerca de 40 segundos)...");
        string log = Path.Combine(Pasta, "agente.log");
        int antes = File.Exists(log) ? File.ReadAllLines(log).Length : 0;
        int r = Rodar("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + ps1 + "\"", true);
        Console.WriteLine();
        bool enviou = false;
        if (File.Exists(log))
        {
            string[] linhas = File.ReadAllLines(log, Encoding.UTF8);
            for (int i = Math.Min(antes, linhas.Length); i < linhas.Length; i++)
            {
                string l = linhas[i];
                if (l.Contains("Inventário enviado") || l.Contains("Enviado ao AssisPrint")) enviou = true;
                Cor(l.Contains("ERRO") ? ConsoleColor.Red : ConsoleColor.Gray, "  " + l);
            }
        }
        Console.WriteLine();
        if (enviou && r == 0)
        {
            Cor(ConsoleColor.Green, "  Pronto! Agente instalado e conectado ao AssisPrint.");
            Console.WriteLine("  Este computador já aparece em \"Meus equipamentos\" do cliente.");
            if (buscar) Console.WriteLine("  Impressora faltando? Ative o SNMP nela (comunidade \"public\").");
            return 0;
        }
        Cor(ConsoleColor.Yellow, "  O agente foi instalado, mas a primeira coleta não chegou ao AssisPrint.");
        Console.WriteLine("  Confira a internet deste computador e o registro em " + log);
        return 2;
    }

    // ------------------------------------------------------------------ remover
    static int Remover(string chave)
    {
        Dictionary<string, object> cfg = LerJson(Path.Combine(Pasta, "config.json"));
        string url = Texto(cfg, "url") ?? URL_PADRAO, token = Texto(cfg, "token"), hash = Texto(cfg, "chave_hash");
        if (cfg.Count > 0 && Texto(cfg, "cliente") != null) Console.WriteLine("  Cliente: " + Texto(cfg, "cliente"));
        bool instalado = cfg.Count > 0 || Rodar("schtasks.exe", "/Query /TN \"" + TAREFA + "\"", true) == 0;
        if (!instalado) { Console.WriteLine("  O agente não está instalado neste computador."); LimparRegistro(); return 0; }

        bool liberado = false;
        for (int tentativa = 1; !liberado; tentativa++)
        {
            string k = chave != null && tentativa == 1 ? chave : PedirChave("Chave de instalação para desinstalar");
            string n = Normalizar(k);
            if (n == null) Cor(ConsoleColor.Yellow, "  A chave tem o formato AP-XXXX-XXXX-XXXX.");
            else
            {
                int status; Dictionary<string, object> resp = Postar(url + "/functions/v1/agente-chave", new Dictionary<string, object> {
                    { "acao", "remover" }, { "chave", n }, { "maquina", Environment.MachineName }, { "maquina_id", IdMaquina() } }, token, out status);
                if (status == 200) liberado = true;
                else if (status == 0 && hash != null && hash == Sha256(n)) { liberado = true; Cor(ConsoleColor.Yellow, "  Sem internet: chave conferida neste computador."); }
                else if (status == 0) Cor(ConsoleColor.Red, "  Sem conexão com o AssisPrint para conferir a chave.");
                else Cor(ConsoleColor.Red, "  " + (Texto(resp, "erro") ?? "Chave recusada."));
            }
            if (!liberado && (silencioso || tentativa >= 3)) throw new Exception("Desinstalação cancelada: chave de instalação incorreta.");
        }

        Rodar("schtasks.exe", "/Delete /TN \"" + TAREFA + "\" /F", true);
        LimparRegistro();
        // o próprio .exe pode estar rodando de dentro da pasta: apaga logo depois de fechar
        string exeAtual = Process.GetCurrentProcess().MainModule.FileName;
        if (exeAtual.StartsWith(Pasta, StringComparison.OrdinalIgnoreCase))
        {
            foreach (string f in Directory.GetFiles(Pasta)) { try { if (!string.Equals(f, exeAtual, StringComparison.OrdinalIgnoreCase)) File.Delete(f); } catch { } }
            var p = new ProcessStartInfo("cmd.exe", "/c ping 127.0.0.1 -n 4 >nul & rmdir /s /q \"" + Pasta + "\"") { CreateNoWindow = true, UseShellExecute = false, WindowStyle = ProcessWindowStyle.Hidden };
            Process.Start(p);
        }
        else if (Directory.Exists(Pasta)) Directory.Delete(Pasta, true);
        Cor(ConsoleColor.Green, "  Agente removido deste computador.");
        return 0;
    }

    static void LimparRegistro()
    {
        try { using (RegistryKey b = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)) b.DeleteSubKeyTree(CHAVE_REG, false); } catch { }
    }

    // ------------------------------------------------------------------ apoio
    // aceita com ou sem traços e em minúsculas: ap7y44y9txdvgk -> AP-7Y44-Y9TX-DVGK
    static string Normalizar(string s)
    {
        if (s == null) return null;
        string t = Regex.Replace(s.ToUpperInvariant(), "[^0-9A-Z]", "");
        if (t.StartsWith("AP")) t = t.Substring(2);
        return t.Length == 12 ? "AP-" + t.Substring(0, 4) + "-" + t.Substring(4, 4) + "-" + t.Substring(8) : null;
    }

    static string PedirChave(string rotulo)
    {
        if (silencioso) throw new Exception("Informe a chave com /chave AP-XXXX-XXXX-XXXX.");
        Console.Write("  " + rotulo + ": ");
        var sb = new StringBuilder();
        while (true)
        {
            ConsoleKeyInfo k;
            try { k = Console.ReadKey(true); } catch { return (Console.ReadLine() ?? "").Trim(); }
            if (k.Key == ConsoleKey.Enter) break;
            if (k.Key == ConsoleKey.Backspace) { if (sb.Length > 0) { sb.Length--; Console.Write("\b \b"); } continue; }
            if (char.IsLetterOrDigit(k.KeyChar) || k.KeyChar == '-') { sb.Append(k.KeyChar); Console.Write(k.KeyChar == '-' ? '-' : '•'); }
        }
        Console.WriteLine();
        return sb.ToString();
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
    static string XmlTarefa(string ps1)
    {
        string inicio = DateTime.Now.AddMinutes(1).ToString("yyyy-MM-dd'T'HH:mm:ss");
        string args = System.Security.SecurityElement.Escape("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + ps1 + "\"");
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
"  <Actions Context=\"Author\"><Exec><Command>powershell.exe</Command><Arguments>" + args + "</Arguments></Exec></Actions>\r\n" +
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

    static string Texto(Dictionary<string, object> d, string k)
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

    static void Titulo(bool remover)
    {
        Console.WriteLine();
        Cor(ConsoleColor.Cyan, remover ? "  AssisPrint - desinstalar o agente" : "  AssisPrint - instalação do agente");
        Console.WriteLine("  Assistech · inventário de computadores e impressoras");
        Console.WriteLine();
    }
    static void Cor(ConsoleColor c, string t) { var a = Console.ForegroundColor; Console.ForegroundColor = c; Console.WriteLine(t); Console.ForegroundColor = a; }
    static void Pausa()
    {
        if (silencioso) return;
        Console.WriteLine();
        Console.Write("  Pressione Enter para fechar");
        try { Console.ReadLine(); } catch { }
    }
}
