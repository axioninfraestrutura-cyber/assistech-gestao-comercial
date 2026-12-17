# Gera assisprint/agente/AssisPrint-Agente.exe com o compilador C# que já vem no Windows (.NET Framework 4).
# Rode de novo sempre que mudar agente.ps1 ou Instalador.cs.
$ErrorActionPreference = 'Stop'
$aqui = $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
$saida = Join-Path (Split-Path $aqui -Parent) 'AssisPrint-Agente.exe'
& $csc /nologo /target:exe /platform:anycpu /optimize+ /codepage:65001 `
  /win32manifest:"$aqui\app.manifest" `
  /reference:System.Web.Extensions.dll `
  /resource:"$(Split-Path $aqui -Parent)\agente.ps1,agente.ps1" `
  /out:"$saida" "$aqui\Instalador.cs"
if ($LASTEXITCODE -ne 0) { throw "Falha ao compilar ($LASTEXITCODE)" }
Get-Item $saida | Select-Object Name, Length, LastWriteTime
