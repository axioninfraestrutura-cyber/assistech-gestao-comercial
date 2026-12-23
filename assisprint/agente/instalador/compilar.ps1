# Gera assisprint/agente/AssisPrint-Agente.exe com o compilador C# que já vem no Windows (.NET Framework 4).
# Rode de novo sempre que mudar os arquivos .cs. O ícone vem de icone.ico (gerar-icone.ps1).
#   -Demo <arquivo.exe>   gera uma versão de TESTE (não pede administrador e grava imagens das telas com /fotos <pasta>)
# O .exe NÃO leva o agente: ele é baixado, criptografado, na instalação (veja Pacote.cs). Leva só a chave que abre o
# pacote, lida de Documentos\assisprint\chave-pacote-agente.bin (fora do Git) e embaralhada a cada compilação.
# Assinatura digital: se houver no Windows um certificado de assinatura de código (token USB, eSigner/CKA ou .pfx
# importado), o .exe sai assinado com ele e com carimbo de tempo. Sem certificado, compila e só avisa.
#   -Certificado <impressão digital>   escolhe o certificado quando houver mais de um
#   -SemAssinar                        não assina (testes)
#   -PainelSaida <arquivo.exe>         guarda também uma cópia do app (AssisPrint.exe)
param([string]$Demo, [string]$ChavePacote = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'assisprint\chave-pacote-agente.bin'),
  [string]$Certificado, [switch]$SemAssinar, [string]$PainelSaida, [string]$CarimboTempo = 'http://timestamp.digicert.com')
$ErrorActionPreference = 'Stop'
$aqui = $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
$sma = Join-Path $env:WINDIR 'Microsoft.NET\assembly\GAC_MSIL\System.Management.Automation\v4.0_3.0.0.0__31bf3856ad364e35\System.Management.Automation.dll'
if (-not (Test-Path $sma)) { throw "Não achei o System.Management.Automation.dll (PowerShell 5.1): $sma" }
if (-not (Test-Path $ChavePacote)) { throw "Chave do pacote não encontrada: $ChavePacote" }
$saida = if ($Demo) { $Demo } else { Join-Path (Split-Path $aqui -Parent) 'AssisPrint-Agente.exe' }
$opc = @()

# versão do instalador = $VERSAO do agente.ps1
$ps1 = Join-Path (Split-Path $aqui -Parent) 'agente.ps1'
if ([IO.File]::ReadAllText($ps1) -notmatch "\`$VERSAO = '(\d+\.\d+\.\d+)'") { throw 'Não achei $VERSAO no agente.ps1' }
$v = $Matches[1]

# chave do pacote: guardada como duas sequências que só juntas (XOR) dão a chave
$chave = [IO.File]::ReadAllBytes($ChavePacote); if ($chave.Length -ne 32) { throw 'A chave do pacote deve ter 32 bytes.' }
$mascara = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($mascara)
$a = ($mascara | ForEach-Object { '0x{0:x2}' -f $_ }) -join ','
$b = (0..31 | ForEach-Object { '0x{0:x2}' -f ($chave[$_] -bxor $mascara[31 - $_]) }) -join ','
$gerado = Join-Path $env:TEMP ('assisprint-' + [guid]::NewGuid().ToString('N') + '.cs')
[IO.File]::WriteAllText($gerado, @"
[assembly: System.Reflection.AssemblyVersion("$v.0")]
[assembly: System.Reflection.AssemblyFileVersion("$v.0")]
static class VersaoAgente { public const string V = "$v"; }
static class Segredo {
  static readonly byte[] a = { $a };
  static readonly byte[] b = { $b };
  public static byte[] Chave() { var k = new byte[32]; for (int i = 0; i < 32; i++) k[i] = (byte)(b[i] ^ a[31 - i]); return k; }
}
"@)
# app do agente (AssisPrint.exe): abre sem administrador; vai dentro do instalador e é gravado em Program Files\AssisPrint\Painel
$painelExe = Join-Path $env:TEMP ('assisprint-painel-' + [guid]::NewGuid().ToString('N') + '.exe')
$painelMan = Join-Path $env:TEMP 'assisprint-painel.manifest'
(Get-Content "$aqui\app.manifest" -Raw) -replace 'requireAdministrator', 'asInvoker' -replace 'AssisPrint\.Agente', 'AssisPrint.Painel' | Set-Content $painelMan -Encoding UTF8
$painelVer = Join-Path $env:TEMP ('assisprint-painel-' + [guid]::NewGuid().ToString('N') + '.cs')
[IO.File]::WriteAllText($painelVer, "[assembly: System.Reflection.AssemblyVersion(`"$v.0`")]`n[assembly: System.Reflection.AssemblyFileVersion(`"$v.0`")]")
try {
  if ($Demo) {
    $man = Join-Path $env:TEMP 'assisprint-demo.manifest'
    (Get-Content "$aqui\app.manifest" -Raw) -replace 'requireAdministrator', 'asInvoker' | Set-Content $man -Encoding UTF8
    $opc += '/define:DEMO', "/win32manifest:$man"
  } else { $opc += "/win32manifest:$aqui\app.manifest" }
  & $csc /nologo /target:winexe /platform:anycpu /optimize+ /codepage:65001 "/win32manifest:$painelMan" "/win32icon:$aqui\icone.ico" `
    /reference:System.Web.Extensions.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
    /resource:"$aqui\icone-256.png,icone.png" /out:"$painelExe" "$aqui\Painel.cs" "$painelVer"
  if ($LASTEXITCODE -ne 0) { throw "Falha ao compilar o app do agente ($LASTEXITCODE)" }
  if ($PainelSaida) { Copy-Item $painelExe $PainelSaida -Force }   # o publicar-atualizacao.ps1 põe o app no pacote
  & $csc /nologo /target:winexe /platform:anycpu /optimize+ /codepage:65001 @opc `
    /win32icon:"$aqui\icone.ico" `
    /reference:System.Web.Extensions.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:"$sma" `
    /resource:"$aqui\icone-256.png,icone.png" `
    /resource:"$painelExe,painel.exe" `
    /out:"$saida" "$aqui\Instalador.cs" "$aqui\Assistente.cs" "$aqui\Termo.cs" "$aqui\Pacote.cs" "$gerado"
  if ($LASTEXITCODE -ne 0) { throw "Falha ao compilar ($LASTEXITCODE)" }
} finally { Remove-Item $gerado -Force -ErrorAction SilentlyContinue; Remove-Item $painelExe, $painelVer, $painelMan -Force -ErrorAction SilentlyContinue }

# assinatura digital (sem ela o Windows Defender e o SmartScreen tendem a bloquear o instalador)
if (-not $SemAssinar -and -not $Demo) {
  $agora = Get-Date
  $certs = @(Get-ChildItem Cert:\CurrentUser\My, Cert:\LocalMachine\My -CodeSigningCert -ErrorAction SilentlyContinue |
    Where-Object { $_.HasPrivateKey -and $_.NotAfter -gt $agora -and $_.NotBefore -le $agora } | Sort-Object NotAfter -Descending)
  if ($Certificado) { $certs = @($certs | Where-Object { $_.Thumbprint -eq ($Certificado -replace '\s', '').ToUpper() }) }
  if ($certs.Count -eq 0) {
    Write-Warning 'Nenhum certificado de assinatura de código válido no Windows: o instalador saiu SEM assinatura e pode ser bloqueado pelo antivírus.'
  } else {
    $c = $certs[0]
    $r = Set-AuthenticodeSignature -FilePath $saida -Certificate $c -HashAlgorithm SHA256 -TimestampServer $CarimboTempo -IncludeChain NotRoot
    if ($r.Status -ne 'Valid') { throw "Falha ao assinar ($($r.Status)): $($r.StatusMessage)" }
    Write-Host "Assinado por: $($c.Subject)  (válido até $($c.NotAfter.ToString('dd/MM/yyyy')))"
  }
}
Get-Item $saida | Select-Object Name, Length, LastWriteTime
