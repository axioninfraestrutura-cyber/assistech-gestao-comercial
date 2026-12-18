// AssisPrint - instalador do agente coletor (.exe)
// O AssisPrint gera, para cada cliente, uma cópia deste .exe com a configuração (endereço + chave do cliente)
// gravada no final do arquivo, depois da marca ##ASSISPRINT-CONFIG##. Basta executar no computador do cliente.
// Sem configuração gravada, o instalador pede a chave do agente.
//
// Opções:  /remover          tira o agente deste computador
//          /faixas 10.0.5.1-254,10.0.6.0/24   redes a procurar (padrão: a rede deste computador)
//          /silencioso       não espera Enter no final (para instalação remota)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;

[assembly: AssemblyTitle("AssisPrint - Agente coletor de impressoras")]
[assembly: AssemblyDescription("Instala o agente que envia contadores e toner das impressoras ao AssisPrint")]
[assembly: AssemblyCompany("Assistech")]
[assembly: AssemblyProduct("AssisPrint")]
[assembly: AssemblyCopyright("Assistech")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: AssemblyFileVersion("1.1.0.0")]

class Instalador
{
    const string MARCA = "##ASSISPRINT-CONFIG##";
    const string TAREFA = "AssisPrint Agente";
    const string URL_PADRAO = "https://oixkzrwjpxxlhuymethx.supabase.co";
    static readonly string Pasta = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "AssisPrint");
    static bool silencioso;

    static int Main(string[] args)
    {
        try { Console.OutputEncoding = Encoding.UTF8; } catch { }
        Console.Title = "AssisPrint - Agente coletor";
        bool remover = false; string faixas = null;
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i].TrimStart('/', '-').ToLowerInvariant();
            if (a == "remover") remover = true;
            else if (a == "silencioso") silencioso = true;
            else if (a == "faixas" && i + 1 < args.Length) faixas = args[++i];
        }
        try
        {
            Titulo();
            int r = remover ? Remover() : Instalar(faixas);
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

    static int Instalar(string faixas)
    {
        var ser = new JavaScriptSerializer();
        Dictionary<string, object> embutida = LerConfigEmbutida(ser);
        string cliente = Texto(embutida, "cliente"), url = Texto(embutida, "url") ?? URL_PADRAO, token = Texto(embutida, "token");

        // Instalação anterior: mantém redes e IPs configurados
        string cfgArq = Path.Combine(Pasta, "config.json");
        Dictionary<string, object> cfg = null;
        if (File.Exists(cfgArq)) { try { cfg = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(cfgArq, Encoding.UTF8)); } catch { } }
        if (cfg == null) cfg = new Dictionary<string, object>();

        if (token == null)
        {
            string atual = Texto(cfg, "token");
            Console.WriteLine("  Este instalador não veio com a chave de um cliente.");
            Console.WriteLine("  No AssisPrint: Clientes > (cliente) > aba Agente coletor > \"Copiar chave\".");
            Console.WriteLine();
            Console.Write("  Cole a chave do agente" + (atual != null ? " (Enter = manter a atual)" : "") + ": ");
            string lida = (Console.ReadLine() ?? "").Trim();
            token = lida.Length == 0 ? atual : lida;
        }
        Guid g;
        if (token == null || !Guid.TryParse(token, out g)) throw new Exception("Chave do agente inválida. Baixe o instalador de novo no AssisPrint.");

        if (cliente != null) Console.WriteLine("  Cliente: " + cliente);
        Console.WriteLine("  Instalando em " + Pasta);
        Directory.CreateDirectory(Pasta);

        // Agente (vai embutido neste .exe)
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("agente.ps1"))
        using (FileStream f = File.Create(Path.Combine(Pasta, "agente.ps1"))) s.CopyTo(f);

        cfg["url"] = url;
        cfg["token"] = token;
        if (faixas != null) cfg["faixas"] = faixas.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries);
        if (!cfg.ContainsKey("faixas")) cfg["faixas"] = new string[0];
        if (!cfg.ContainsKey("ips")) cfg["ips"] = new string[0];
        if (!cfg.ContainsKey("comunidade")) cfg["comunidade"] = "public";
        if (!cfg.ContainsKey("contadores_extras")) cfg["contadores_extras"] = new object[0];
        File.WriteAllText(cfgArq, ser.Serialize(cfg), new UTF8Encoding(false));

        // Tarefa agendada: a cada 15 minutos, como SYSTEM, sem janela, mesmo sem ninguém logado
        string ps1 = Path.Combine(Pasta, "agente.ps1");
        string xmlArq = Path.Combine(Path.GetTempPath(), "assisprint-tarefa.xml");
        File.WriteAllText(xmlArq, XmlTarefa(ps1), Encoding.Unicode);
        int rc;
        try { rc = Rodar("schtasks.exe", "/Create /TN \"" + TAREFA + "\" /XML \"" + xmlArq + "\" /F", true); }
        finally { try { File.Delete(xmlArq); } catch { } }
        if (rc != 0) throw new Exception("Não consegui criar a tarefa agendada (código " + rc + ").");
        Cor(ConsoleColor.Green, "  Tarefa agendada \"" + TAREFA + "\" criada: coleta a cada 15 minutos,");
        Cor(ConsoleColor.Green, "  também na bateria, ao ligar o computador e logo depois que ele acorda.");
        Console.WriteLine();

        // Primeira coleta, já enviando ao AssisPrint
        Cor(ConsoleColor.Cyan, "  Procurando impressoras e enviando ao AssisPrint (uns 30 segundos)...");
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
                if (l.Contains("Enviado ao AssisPrint")) enviou = true;
                Cor(l.Contains("ERRO") ? ConsoleColor.Red : ConsoleColor.Gray, "  " + l);
            }
        }
        Console.WriteLine();
        if (enviou && r == 0)
        {
            Cor(ConsoleColor.Green, "  Pronto! Agente instalado e conectado ao AssisPrint.");
            Console.WriteLine("  As impressoras já aparecem no AssisPrint. Este computador precisa ficar ligado.");
            Console.WriteLine("  Impressora faltando? Ative o SNMP nela (comunidade \"public\").");
            return 0;
        }
        Cor(ConsoleColor.Yellow, "  O agente foi instalado, mas a primeira coleta não chegou ao AssisPrint.");
        Console.WriteLine("  Confira a internet deste computador e o registro em " + log);
        return 2;
    }

    static int Remover()
    {
        Rodar("schtasks.exe", "/Delete /TN \"" + TAREFA + "\" /F", true);
        if (Directory.Exists(Pasta)) Directory.Delete(Pasta, true);
        Cor(ConsoleColor.Green, "  Agente removido deste computador.");
        return 0;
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
"  <RegistrationInfo><Author>Assistech</Author><Description>AssisPrint: lê contadores e toner das impressoras da rede e envia ao AssisPrint a cada 15 minutos.</Description></RegistrationInfo>\r\n" +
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

    // Configuração gravada no final deste .exe pelo AssisPrint: ##ASSISPRINT-CONFIG##{"url":...,"token":...,"cliente":...}
    static Dictionary<string, object> LerConfigEmbutida(JavaScriptSerializer ser)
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
            try { return ser.Deserialize<Dictionary<string, object>>(json); } catch { return new Dictionary<string, object>(); }
        }
        return new Dictionary<string, object>();
    }

    static string Texto(Dictionary<string, object> d, string k)
    {
        object v; return d.TryGetValue(k, out v) && v is string && ((string)v).Trim().Length > 0 ? ((string)v).Trim() : null;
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

    static void Titulo()
    {
        Console.WriteLine();
        Cor(ConsoleColor.Cyan, "  AssisPrint - agente coletor de impressoras");
        Console.WriteLine("  Assistech Outsourcing de Impressão");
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
