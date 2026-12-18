# AssisPrint - Instalador do agente coletor para: {{CLIENTE}}
# Gerado pelo AssisPrint. Copie para um computador do cliente que fique ligado (Windows 8/10/11 ou Server)
# e execute:  botão direito > "Executar com o PowerShell"  (o Windows pede permissão de administrador).
#
# O que ele faz:
#   1. Copia o agente para C:\ProgramData\AssisPrint
#   2. Cria a tarefa agendada "AssisPrint Agente", que roda a cada 15 minutos mesmo sem ninguém logado
#   3. Faz a primeira coleta e mostra as impressoras encontradas
# Para remover:  powershell -ExecutionPolicy Bypass -File <este arquivo> -Remover
param([switch]$Remover, [string]$Faixas = '')

$ErrorActionPreference = 'Stop'
$PASTA = Join-Path $env:ProgramData 'AssisPrint'
$TAREFA = 'AssisPrint Agente'

# Pede permissão de administrador, se ainda não tiver
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  $args2 = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  if ($Remover) { $args2 += ' -Remover' }
  if ($Faixas) { $args2 += " -Faixas `"$Faixas`"" }
  Start-Process powershell.exe -Verb RunAs -ArgumentList $args2
  return
}

Write-Host ''
Write-Host '  AssisPrint - agente coletor de impressoras' -ForegroundColor Cyan
Write-Host '  Cliente: {{CLIENTE}}'
Write-Host ''

if ($Remover) {
  schtasks.exe /Delete /TN $TAREFA /F 2>$null | Out-Null
  if (Test-Path $PASTA) { Remove-Item $PASTA -Recurse -Force }
  Write-Host '  Agente removido deste computador.' -ForegroundColor Green
  Read-Host '  Pressione Enter para fechar' | Out-Null
  return
}

New-Item -ItemType Directory -Force $PASTA | Out-Null
$utf8 = New-Object Text.UTF8Encoding $true
[IO.File]::WriteAllBytes((Join-Path $PASTA 'agente.ps1'), [Convert]::FromBase64String('{{AGENTE_BASE64}}'))

# Configuração: mantém as faixas de rede de uma instalação anterior, se houver
$cfgArq = Join-Path $PASTA 'config.json'
$faixasAtuais = @()
if (Test-Path $cfgArq) { try { $faixasAtuais = @((Get-Content -Raw $cfgArq | ConvertFrom-Json).faixas) } catch { } }
if ($Faixas) { $faixasAtuais = @($Faixas.Split(',;') | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
$cfg = [ordered]@{
  url = '{{URL}}'
  token = '{{TOKEN}}'
  faixas = @($faixasAtuais | Where-Object { $_ })    # vazio = procura na rede deste computador (ex.: 192.168.0.1-254)
  ips = @()                                           # IPs fixos de impressoras em outras redes/VLANs
  comunidade = 'public'                               # comunidade SNMP (padrão das impressoras)
  contadores_extras = @()                             # contadores P&B/cor por fabricante: { fabricante, oid_pb, oid_cor }
}
[IO.File]::WriteAllText($cfgArq, ($cfg | ConvertTo-Json -Depth 4), $utf8)

# Tarefa agendada: a cada 15 minutos, como SYSTEM, sem janela.
# Roda também na bateria (notebook), 2 min depois de ligar o computador e logo que ele acorda se perdeu um horário;
# uma coleta travada é encerrada em 30 min para não bloquear as próximas.
$argsAgente = [Security.SecurityElement]::Escape("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PASTA\agente.ps1`"")
$inicio = (Get-Date).AddMinutes(1).ToString("yyyy-MM-dd'T'HH:mm:ss")
$xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Author>Assistech</Author><Description>AssisPrint: lê contadores e toner das impressoras da rede e envia ao AssisPrint a cada 15 minutos.</Description></RegistrationInfo>
  <Triggers>
    <TimeTrigger><Repetition><Interval>PT15M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition><StartBoundary>$inicio</StartBoundary><Enabled>true</Enabled></TimeTrigger>
    <BootTrigger><Delay>PT2M</Delay><Enabled>true</Enabled></BootTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>S-1-5-18</UserId><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT30M</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>powershell.exe</Command><Arguments>$argsAgente</Arguments></Exec></Actions>
</Task>
"@
$xmlArq = Join-Path $env:TEMP 'assisprint-tarefa.xml'
[IO.File]::WriteAllText($xmlArq, $xml, [Text.Encoding]::Unicode)
schtasks.exe /Create /TN $TAREFA /XML $xmlArq /F | Out-Null
$rc = $LASTEXITCODE; Remove-Item $xmlArq -Force -ErrorAction SilentlyContinue
if ($rc -ne 0) { throw 'Não consegui criar a tarefa agendada.' }
Write-Host '  Agente instalado em ' -NoNewline; Write-Host $PASTA -ForegroundColor Yellow
Write-Host '  Tarefa agendada "AssisPrint Agente" criada (a cada 15 minutos, também na bateria e ao ligar o computador).'
Write-Host ''
Write-Host '  Fazendo a primeira coleta (leva uns 30 segundos)...' -ForegroundColor Cyan
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PASTA\agente.ps1"
Write-Host ''
Get-Content (Join-Path $PASTA 'agente.log') -Encoding UTF8 -Tail 30 | ForEach-Object { Write-Host "  $_" }
Write-Host ''
Write-Host '  Pronto. As impressoras aparecem no AssisPrint em instantes.' -ForegroundColor Green
Write-Host '  Se alguma não apareceu: confira se o SNMP está ativado nela (comunidade "public").'
Read-Host '  Pressione Enter para fechar' | Out-Null
