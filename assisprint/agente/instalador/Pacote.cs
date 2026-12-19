// AssisPrint - o agente em pacote: criptografado (AES-256) e assinado (RSA) pela Assistech.
// O .exe público NÃO traz o agente: na instalação ele baixa o pacote da função agente-pacote, que só entrega
// a um computador com token válido. O pacote fica em Program Files\AssisPrint\agente.dat (só administradores
// e o sistema leem) e é aberto só na memória, na hora de rodar (/executar). Nenhum arquivo .ps1 fica no disco.
// A chave do AES não está no código-fonte: o compilar.ps1 a lê de Documentos\assisprint e a embaralha no .exe.
using System;
using System.Collections.Generic;
using System.IO;
using System.Management.Automation;
using System.Management.Automation.Runspaces;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

static class Pacote
{
    // chave PÚBLICA de atualização (a privada fica só no computador da Assistech)
    const string CHAVE_PUBLICA = "<RSAKeyValue><Modulus>6FdcxOvOOx2Fx1akHIrQUslC8Fy9mbpeCt5CxY5MyJ6gfmfz6YCEOhKMFGmD8bT5PNExNg3BDNZoGMysQ3We99lcwqzlXBZ2K96ZirSl2dYovkpUkv6KuJWDqEDWowMBZXsluU8hlyjXGuzRH5kwyJhNAeHawjkdOF3N74eLqjyISo71Jc8r80p07j00SnUSYwNtPBc7lmYF3K1i9Tcrsh9FrvIaeoL0aVw7iOEoV1BehkSSm4FZMilANBtDY6++1pRqtSdkI+lM7tc4FCiKBr29wKA9GxCGjaliT1LuJmBMoCnr3sLoO9pdqxgSsMNCRv5HOLguYe5ytUyyi0YrlbdYHCSgZux9To+A30abRGu2uHICiOh+PgVfS07pdt+aNAFtWRtVQH4DVWc+rxdCkMgNKUgAqJOcbtDJHXr3ARdRg6MmNogUjvStDemrwD51xPv6s1j/FZd0KiycBlx6DoYpNc6HvNuKVHgEPh74Sp9g7rBukGA+PYYmDOVCgnUR</Modulus><Exponent>AQAB</Exponent></RSAKeyValue>";

    public static string Arquivo { get { return Path.Combine(Instalador.PastaProg, "agente.dat"); } }

    static string Hex(byte[] b) { var sb = new StringBuilder(); foreach (byte x in b) sb.Append(x.ToString("x2")); return sb.ToString(); }

    // confere o pacote vindo do servidor e devolve os bytes criptografados (ou lança erro)
    public static byte[] Conferir(Dictionary<string, object> p, out string versao)
    {
        versao = Instalador.Texto(p, "versao");
        string sha = Instalador.Texto(p, "sha256"), dados = Instalador.Texto(p, "dados"), ass = Instalador.Texto(p, "assinatura");
        object pct = p.ContainsKey("percentual") ? p["percentual"] : null;
        if (versao == null || sha == null || dados == null || ass == null || pct == null) throw new Exception("O AssisPrint não entregou o agente.");
        byte[] bytes = Convert.FromBase64String(dados);
        using (var h = SHA256.Create()) if (Hex(h.ComputeHash(bytes)) != sha) throw new Exception("O agente recebido está corrompido.");
        using (var rsa = new RSACryptoServiceProvider())
        {
            rsa.FromXmlString(CHAVE_PUBLICA);
            byte[] manifesto = Encoding.UTF8.GetBytes("AssisPrint-Agente|" + versao + "|" + Convert.ToString(pct) + "|" + sha);
            if (!rsa.VerifyData(manifesto, "SHA256", Convert.FromBase64String(ass))) throw new Exception("O agente recebido não tem a assinatura da Assistech.");
        }
        Abrir(bytes);   // tem que abrir com a chave deste .exe
        return bytes;
    }

    // grava o pacote conferido junto com a assinatura: a cada execução tudo é conferido de novo
    public static void Gravar(Dictionary<string, object> p, out string versao)
    {
        Conferir(p, out versao);
        var d = new Dictionary<string, object>();
        foreach (string k in new[] { "versao", "percentual", "sha256", "dados", "assinatura" }) d[k] = p[k];
        File.WriteAllText(Arquivo, new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(d), new UTF8Encoding(false));
    }

    // AES-256-CBC: os 16 primeiros bytes são o IV
    public static string Abrir(byte[] cifra)
    {
        using (var aes = Aes.Create())
        {
            aes.Key = Segredo.Chave(); aes.Mode = CipherMode.CBC; aes.Padding = PaddingMode.PKCS7;
            byte[] iv = new byte[16]; Buffer.BlockCopy(cifra, 0, iv, 0, 16); aes.IV = iv;
            using (var d = aes.CreateDecryptor())
            {
                byte[] claro = d.TransformFinalBlock(cifra, 16, cifra.Length - 16);
                return Encoding.UTF8.GetString(claro).TrimStart('﻿');
            }
        }
    }

    static void Registrar(string msg)
    {
        try { File.AppendAllText(Path.Combine(Instalador.Pasta, "agente.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + msg + Environment.NewLine, Encoding.UTF8); } catch { }
    }

    // roda o agente na memória (a tarefa agendada chama o .exe com /executar)
    public static int Executar()
    {
        if (!File.Exists(Arquivo)) return 3;
        string versao, codigo;
        try
        {
            var p = (Dictionary<string, object>)new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.DeserializeObject(File.ReadAllText(Arquivo, Encoding.UTF8));
            codigo = Abrir(Conferir(p, out versao));
        }
        catch (Exception e) { Registrar("ERRO: o agente instalado não confere (" + e.Message + "). Instale o agente de novo."); return 2; }
        InitialSessionState iss = InitialSessionState.CreateDefault();
        iss.ExecutionPolicy = Microsoft.PowerShell.ExecutionPolicy.Bypass;
        using (Runspace rs = RunspaceFactory.CreateRunspace(iss))
        {
            rs.Open();
            rs.SessionStateProxy.SetVariable("AP_PASTA", Instalador.PastaProg);
            rs.SessionStateProxy.SetVariable("AP_CHAVE", Convert.ToBase64String(Segredo.Chave()));
            using (PowerShell ps = PowerShell.Create())
            {
                ps.Runspace = rs;
                ps.AddScript(codigo).AddParameter("Config", Path.Combine(Instalador.Pasta, "config.json"));
                try { ps.Invoke(); }
                catch (RuntimeException e) { Registrar("ERRO ao rodar o agente: " + e.Message); return 1; }
                // o agente grava o próprio log; aqui só o que escapou dele
                foreach (ErrorRecord er in ps.Streams.Error) Registrar("ERRO: " + er.ToString());
                object falhou = rs.SessionStateProxy.GetVariable("falhou");
                return (falhou is bool && (bool)falhou) ? 1 : 0;
            }
        }
    }
}
