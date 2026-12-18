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
  /out:"$saida" "$aqui\Instalador.cs" "$aqui\Assistente.cs" "$aqui\Termo.cs"
if ($LASTEXITCODE -ne 0) { throw "Falha ao compilar ($LASTEXITCODE)" }
Get-Item $saida | Select-Object Name, Length, LastWriteTime
