# Gera assisprint/agente/AssisPrint-Agente.exe com o compilador C# que já vem no Windows (.NET Framework 4).
# Rode de novo sempre que mudar agente.ps1 ou os arquivos .cs. O ícone vem de icone.ico (gerar-icone.ps1).
#   -Demo <arquivo.exe>   gera uma versão de TESTE (não pede administrador e grava imagens das telas com /fotos <pasta>)
param([string]$Demo)
$ErrorActionPreference = 'Stop'
$aqui = $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
$saida = if ($Demo) { $Demo } else { Join-Path (Split-Path $aqui -Parent) 'AssisPrint-Agente.exe' }
$opc = @()
# versão do instalador = $VERSAO do agente.ps1 (aparece no assistente e em "Aplicativos instalados")
$ps1 = Join-Path (Split-Path $aqui -Parent) 'agente.ps1'
if ([IO.File]::ReadAllText($ps1) -notmatch "\`$VERSAO = '(\d+\.\d+\.\d+)'") { throw 'Não achei $VERSAO no agente.ps1' }
$v = $Matches[1]
$versaoCs = Join-Path $env:TEMP 'assisprint-versao.cs'
[IO.File]::WriteAllText($versaoCs, "[assembly: System.Reflection.AssemblyVersion(`"$v.0`")]`r`n[assembly: System.Reflection.AssemblyFileVersion(`"$v.0`")]`r`nstatic class VersaoAgente { public const string V = `"$v`"; }`r`n")
if ($Demo) {
  $man = Join-Path $env:TEMP 'assisprint-demo.manifest'
  (Get-Content "$aqui\app.manifest" -Raw) -replace 'requireAdministrator', 'asInvoker' | Set-Content $man -Encoding UTF8
  $opc += '/define:DEMO', "/win32manifest:$man"
} else { $opc += "/win32manifest:$aqui\app.manifest" }
& $csc /nologo /target:winexe /platform:anycpu /optimize+ /codepage:65001 @opc `
  /win32icon:"$aqui\icone.ico" `
  /reference:System.Web.Extensions.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
  /resource:"$(Split-Path $aqui -Parent)\agente.ps1,agente.ps1" `
  /resource:"$aqui\icone-256.png,icone.png" `
  /out:"$saida" "$aqui\Instalador.cs" "$aqui\Assistente.cs" "$aqui\Termo.cs" "$versaoCs"
if ($LASTEXITCODE -ne 0) { throw "Falha ao compilar ($LASTEXITCODE)" }
Get-Item $saida | Select-Object Name, Length, LastWriteTime
