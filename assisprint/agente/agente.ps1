# AssisPrint - Agente coletor: impressoras da rede e inventário deste computador (Windows PowerShell 5.1 ou mais novo)
# Procura impressoras na rede do cliente por SNMP (Printer-MIB, padrão de mercado), lê contador de páginas,
# número de série, modelo, status e nível de toner, e envia para o AssisPrint.
# Roda a cada 15 minutos pela tarefa agendada criada pelo instalador. Não precisa de nada instalado além do Windows.
#
# Uso manual:
#   powershell -ExecutionPolicy Bypass -File agente.ps1            -> coleta e envia
#   powershell -ExecutionPolicy Bypass -File agente.ps1 -Testar    -> só mostra o que encontrou, sem enviar
param([switch]$Testar, [string]$Config = "$PSScriptRoot\config.json")

$ErrorActionPreference = 'Stop'
$VERSAO = '1.20.0'
# programa em Program Files (o AssisPrint-Agente.exe roda o agente na memória e informa a pasta em $AP_PASTA);
# dados (config.json, log, estado) na pasta do config.json, em ProgramData. Até a 1.4 ficava tudo junto em ProgramData.
$PASTA = if ($PSScriptRoot) { $PSScriptRoot } elseif ($AP_PASTA) { $AP_PASTA } else { $env:TEMP }
$DADOS = Split-Path -Parent $Config; if (-not $DADOS) { $DADOS = $PASTA }
$LOG = Join-Path $DADOS 'agente.log'

function Escrever-Log([string]$msg) {
  $linha = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $msg
  if ($Testar) { Write-Host $linha }
  if ($script:etapa -and $script:etapa.linhas.Count -lt 200) { [void]$script:etapa.linhas.Add($msg) }
  try {
    if ((Test-Path $LOG) -and (Get-Item $LOG).Length -gt 1MB) { Move-Item $LOG "$LOG.1" -Force }
    Add-Content -Path $LOG -Value $linha -Encoding UTF8
  } catch { }
}

# ============================== SNMP v2c (BER) ==============================
function Codificar-Tamanho([int]$n) {
  if ($n -lt 128) { return [byte[]]@($n) }
  if ($n -lt 256) { return [byte[]]@(0x81, $n) }
  return [byte[]]@(0x82, [byte](($n -shr 8) -band 0xFF), [byte]($n -band 0xFF))
}
function TLV([byte]$tipo, [byte[]]$valor) {
  if ($null -eq $valor) { $valor = [byte[]]@() }
  return [byte[]](@($tipo) + (Codificar-Tamanho $valor.Length) + $valor)
}
function Codificar-Inteiro([long]$v) {
  $b = [System.Collections.Generic.List[byte]]::new()
  do { $b.Insert(0, [byte]($v -band 0xFF)); $v = $v -shr 8 } while ($v -ne 0 -and $v -ne -1)
  if ($v -eq 0 -and ($b[0] -band 0x80)) { $b.Insert(0, 0) }
  return TLV 0x02 $b.ToArray()
}
function Codificar-Oid([string]$oid) {
  $p = $oid.Trim('.').Split('.') | ForEach-Object { [long]$_ }
  $b = [System.Collections.Generic.List[byte]]::new()
  $b.Add([byte](40 * $p[0] + $p[1]))
  for ($i = 2; $i -lt $p.Count; $i++) {
    $v = $p[$i]; $tmp = [System.Collections.Generic.List[byte]]::new()
    $tmp.Insert(0, [byte]($v -band 0x7F)); $v = $v -shr 7
    while ($v -gt 0) { $tmp.Insert(0, [byte](($v -band 0x7F) -bor 0x80)); $v = $v -shr 7 }
    $b.AddRange($tmp)
  }
  return TLV 0x06 $b.ToArray()
}
function Montar-Pedido([string]$comunidade, [int]$id, [string[]]$oids, [byte]$pdu = 0xA0) {
  $vbs = [byte[]]@()
  foreach ($o in $oids) { $vbs += TLV 0x30 ([byte[]]((Codificar-Oid $o) + (TLV 0x05 $null))) }
  $corpoPdu = [byte[]]((Codificar-Inteiro $id) + (Codificar-Inteiro 0) + (Codificar-Inteiro 0) + (TLV 0x30 $vbs))
  $msg = [byte[]]((Codificar-Inteiro 1) + (TLV 0x04 ([Text.Encoding]::ASCII.GetBytes($comunidade))) + (TLV $pdu $corpoPdu))
  return TLV 0x30 $msg
}
# Lê um TLV a partir de $pos: devolve tipo, início do valor e tamanho
function Ler-TLV([byte[]]$d, [int]$pos) {
  $tipo = $d[$pos]; $pos++
  $len = [int]$d[$pos]; $pos++
  if ($len -band 0x80) { $n = $len -band 0x7F; $len = 0; for ($i = 0; $i -lt $n; $i++) { $len = ($len -shl 8) -bor $d[$pos]; $pos++ } }
  return @{ Tipo = $tipo; Ini = $pos; Tam = $len; Fim = $pos + $len }
}
function Decodificar-Oid([byte[]]$d, [int]$ini, [int]$tam) {
  $p = [System.Collections.Generic.List[string]]::new()
  $p.Add([string][math]::Floor($d[$ini] / 40)); $p.Add([string]($d[$ini] % 40))
  $v = [long]0
  for ($i = $ini + 1; $i -lt $ini + $tam; $i++) { $v = ($v -shl 7) -bor ($d[$i] -band 0x7F); if (-not ($d[$i] -band 0x80)) { $p.Add([string]$v); $v = 0 } }
  return ($p -join '.')
}
function Decodificar-Valor([byte[]]$d, $t) {
  switch ($t.Tipo) {
    0x02 { $v = [long]0; if ($t.Tam -gt 0 -and ($d[$t.Ini] -band 0x80)) { $v = -1 }; for ($i = $t.Ini; $i -lt $t.Fim; $i++) { $v = ($v -shl 8) -bor $d[$i] }; return $v }
    { $_ -in 0x41, 0x42, 0x43, 0x46 } { $v = [uint64]0; for ($i = $t.Ini; $i -lt $t.Fim; $i++) { $v = ($v -shl 8) -bor $d[$i] }; return [long]$v }
    0x04 { if ($t.Tam -eq 0) { return '' }; $bytes = [byte[]]$d[$t.Ini..($t.Fim - 1)]; return , $bytes }
    0x06 { return 'OID:' + (Decodificar-Oid $d $t.Ini $t.Tam) }
    0x40 { return ($d[$t.Ini..($t.Fim - 1)] -join '.') }
    default { return $null }   # NULL, noSuchObject (0x80), noSuchInstance (0x81), endOfMibView (0x82)
  }
}
# Devolve @{ id; vars = [ordered]@{ oid = valor } } ou $null
function Ler-Resposta([byte[]]$d) {
  try {
    $msg = Ler-TLV $d 0
    $ver = Ler-TLV $d $msg.Ini; $com = Ler-TLV $d $ver.Fim; $pdu = Ler-TLV $d $com.Fim
    if ($pdu.Tipo -ne 0xA2) { return $null }
    $rid = Ler-TLV $d $pdu.Ini; $est = Ler-TLV $d $rid.Fim; $idx = Ler-TLV $d $est.Fim; $lista = Ler-TLV $d $idx.Fim
    $vars = [ordered]@{}; $pos = $lista.Ini
    while ($pos -lt $lista.Fim) {
      $vb = Ler-TLV $d $pos; $o = Ler-TLV $d $vb.Ini; $v = Ler-TLV $d $o.Fim
      $vars[(Decodificar-Oid $d $o.Ini $o.Tam)] = Decodificar-Valor $d $v
      $pos = $vb.Fim
    }
    return @{ Id = [int](Decodificar-Valor $d $rid); Erro = [int](Decodificar-Valor $d $est); Vars = $vars }
  } catch { return $null }
}
function Texto($v) {
  if ($null -eq $v) { return $null }
  if ($v -is [byte[]]) { return ([Text.Encoding]::UTF8.GetString($v) -replace '[\x00-\x1F]', ' ').Trim() }
  return ([string]$v).Trim()
}

$script:proxId = Get-Random -Minimum 1000 -Maximum 100000
function Snmp-Get([string]$ip, [string[]]$oids, [byte]$pdu = 0xA0, [int]$timeout = 1500) {
  $udp = New-Object System.Net.Sockets.UdpClient
  try {
    $udp.Client.ReceiveTimeout = $timeout
    for ($tentativa = 0; $tentativa -lt 2; $tentativa++) {
      $script:proxId++; $id = $script:proxId
      $pedido = Montar-Pedido $script:cfg.comunidade $id $oids $pdu
      [void]$udp.Send($pedido, $pedido.Length, $ip, 161)
      try {
        $ep = New-Object System.Net.IPEndPoint ([Net.IPAddress]::Any), 0
        while ($true) { $r = Ler-Resposta ($udp.Receive([ref]$ep)); if ($r -and $r.Id -eq $id) { return $r.Vars } }
      } catch { }
    }
    return $null
  } finally { $udp.Close() }
}
# Percorre uma tabela (GetNext) e devolve @{ sufixo = valor }
function Snmp-Walk([string]$ip, [string]$raiz, [int]$max = 64) {
  $res = [ordered]@{}; $atual = $raiz
  for ($i = 0; $i -lt $max; $i++) {
    $r = Snmp-Get $ip @($atual) 0xA1
    if (-not $r) { break }
    $oid = @($r.Keys)[0]
    if (-not $oid.StartsWith($raiz + '.') -or $oid -eq $atual -or $null -eq $r[$oid]) { break }   # fim da tabela (endOfMibView)
    $res[$oid.Substring($raiz.Length + 1)] = $r[$oid]; $atual = $oid
  }
  return $res
}

# ============================== Descoberta ==============================
$OID = @{
  sysDescr      = '1.3.6.1.2.1.1.1.0'
  sysName       = '1.3.6.1.2.1.1.5.0'
  modelo        = '1.3.6.1.2.1.25.3.2.1.3.1'        # hrDeviceDescr
  devStatus     = '1.3.6.1.2.1.25.3.2.1.5.1'        # hrDeviceStatus: 2 ok, 3 aviso, 5 parada
  prtStatus     = '1.3.6.1.2.1.25.3.5.1.1.1'        # hrPrinterStatus: 3 ociosa, 4 imprimindo, 5 aquecendo
  erros         = '1.3.6.1.2.1.25.3.5.1.2.1'        # hrPrinterDetectedErrorState (bits)
  serie         = '1.3.6.1.2.1.43.5.1.1.17.1'       # prtGeneralSerialNumber
  contador      = '1.3.6.1.2.1.43.10.2.1.4.1.1'     # prtMarkerLifeCount (páginas totais)
  painel        = '1.3.6.1.2.1.43.16.5.1.2.1.1'     # mensagem do painel
  supDescr      = '1.3.6.1.2.1.43.11.1.1.6.1'
  supMax        = '1.3.6.1.2.1.43.11.1.1.8.1'
  supNivel      = '1.3.6.1.2.1.43.11.1.1.9.1'
  macs          = '1.3.6.1.2.1.2.2.1.6'
}

function Expandir-Faixa([string]$f) {
  # "192.168.0.1-254" | "192.168.0.0/24" | "192.168.0.50"
  if ($f -match '^(\d+\.\d+\.\d+)\.(\d+)-(\d+)$') { return ($Matches[2]..$Matches[3] | ForEach-Object { "$($Matches[1]).$_" }) }
  if ($f -match '^(\d+\.\d+\.\d+)\.\d+/24$') { return (1..254 | ForEach-Object { "$($Matches[1]).$_" }) }
  if ($f -match '^\d+\.\d+\.\d+\.\d+$') { return @($f) }
  Escrever-Log "Faixa ignorada (formato não reconhecido): $f"; return @()
}
function Redes-Locais {
  # Sem faixa configurada: varre a /24 de cada placa de rede ativa
  $ips = @()
  foreach ($nic in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($nic.OperationalStatus -ne 'Up' -or $nic.NetworkInterfaceType -eq 'Loopback') { continue }
    foreach ($a in $nic.GetIPProperties().UnicastAddresses) {
      $s = $a.Address.ToString()
      if ($a.Address.AddressFamily -eq 'InterNetwork' -and $s -notlike '169.254.*') { $ips += ($s -replace '\.\d+$', '.1-254') }
    }
  }
  return $ips | Select-Object -Unique
}
function Ler-Config-Painel([string[]]$locais) {
  # Pergunta ao AssisPrint as faixas configuradas para este computador e informa a rede dele (faixa principal)
  $arq = Join-Path $DADOS 'config-painel.json'
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $corpo = [ordered]@{ acao = 'config'; maquina_id = (Id-Maquina); versao = $VERSAO; redes = @($locais) } | ConvertTo-Json -Compress
    $r = Invoke-RestMethod -Method Post -Uri ($script:cfg.url.TrimEnd('/') + '/functions/v1/coleta') -TimeoutSec 30 `
      -Headers @{ 'x-agente-token' = $script:cfg.token } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpo))
    if ($r.ok) { [IO.File]::WriteAllText($arq, ($r | ConvertTo-Json -Compress)); return $r }
  } catch { Escrever-Log "Configuração do painel indisponível ($($_.Exception.Message)); usando a última recebida" }
  if (Test-Path $arq) { try { return Get-Content -Raw $arq | ConvertFrom-Json } catch { } }
  return $null
}
# Manda um GET para todos os IPs de uma vez e espera as respostas: acha as impressoras em poucos segundos
function Descobrir([string[]]$ips) {
  $achados = @{}
  $udp = New-Object System.Net.Sockets.UdpClient
  try {
    $udp.Client.ReceiveTimeout = 400
    $porId = @{}
    foreach ($ip in $ips) {
      $script:proxId++; $porId[$script:proxId] = $ip
      $p = Montar-Pedido $script:cfg.comunidade $script:proxId @($OID.contador, $OID.sysDescr)
      try { [void]$udp.Send($p, $p.Length, $ip, 161) } catch { }
    }
    $fim = (Get-Date).AddSeconds(4)
    while ((Get-Date) -lt $fim) {
      try {
        $ep = New-Object System.Net.IPEndPoint ([Net.IPAddress]::Any), 0
        $r = Ler-Resposta ($udp.Receive([ref]$ep))
        if ($r -and $porId.ContainsKey($r.Id)) {
          $cont = $r.Vars[$OID.contador]
          if ($cont -is [long] -and $cont -ge 0) { $achados[$porId[$r.Id]] = $true }   # só quem tem contador de páginas é impressora
        }
      } catch { }
    }
  } finally { $udp.Close() }
  return @($achados.Keys)
}

function Cor-Do-Suprimento([string]$n) {
  $t = $n.ToLower()
  if ($t -match 'cyan|ciano') { return 'ciano' }
  if ($t -match 'magenta') { return 'magenta' }
  if ($t -match 'yellow|amarel') { return 'amarelo' }
  if ($t -match 'black|preto|negro|\bbk\b|\bk\b') { return 'preto' }
  return $null
}
$FABRICANTES = 'HP|Hewlett|Brother|Ricoh|Kyocera|Samsung|Lexmark|Xerox|Canon|Epson|OKI|Konica|Sharp|Toshiba|Pantum|Elgin'

# Página de suprimentos das HP (LEDM): http://IP/DevMgmt/ConsumableConfigDyn.xml -> % restante de cada cartucho
function Ler-Toner-HP([string]$ip) {
  $res = @()
  try {
    $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 8 -Uri "http://$ip/DevMgmt/ConsumableConfigDyn.xml"
    $txt = if ($r.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($r.Content) } else { [string]$r.Content }
    [xml]$x = $txt.Trim()
    $ns = New-Object Xml.XmlNamespaceManager $x.NameTable
    $ns.AddNamespace('dd', 'http://www.hp.com/schemas/imaging/con/dictionaries/1.0/')
    foreach ($c in $x.SelectNodes("//*[local-name()='ConsumableInfo']")) {
      $p = $c.SelectSingleNode('dd:ConsumablePercentageLevelRemaining', $ns); if (-not $p) { continue }
      $rot = "$($c.SelectSingleNode('dd:ConsumableLabelCode', $ns).InnerText)".Trim().ToUpper()
      $tipo = "$($c.SelectSingleNode('dd:ConsumableTypeEnum', $ns).InnerText)".Trim()
      $prod = "$($c.SelectSingleNode('dd:ProductNumber', $ns).InnerText)".Trim()
      $cor = $null; if ($tipo -match 'toner|ink') { $cor = @{ K = 'preto'; C = 'ciano'; M = 'magenta'; Y = 'amarelo' }[$rot] }
      $nome = "$($c.SelectSingleNode('dd:ConsumableFamilyName', $ns).InnerText)".Trim(); if (-not $nome) { $nome = "Suprimento $rot" }
      if ($prod) { $nome += " ($prod)" }
      $res += @{ cor = $cor; pct = [int]$p.InnerText; nome = $nome }
    }
  } catch { Escrever-Log "  $ip página de suprimentos da HP indisponível: $($_.Exception.Message)" }
  return $res
}

# A3: a impressora informa o maior papel que aceita (Printer-MIB). A3 = 297 x 420 mm.
# Caminhos de papel (prtMediaPath) e, se não vier, as bandejas (prtInput: tamanho máximo e nome do papel).
function Detectar-A3([string]$ip) {
  $mm = {
    param($valor, $unidade)
    if (-not ($valor -is [long]) -or $valor -le 0) { return $null }
    switch ([int]$unidade) { 3 { return $valor * 25.4 / 10000 } 4 { return $valor / 1000 } default { return $null } }
  }
  foreach ($t in @(@('1.3.6.1.2.1.43.13.4.1.2', '1.3.6.1.2.1.43.13.4.1.4', '1.3.6.1.2.1.43.13.4.1.5'), @('1.3.6.1.2.1.43.8.2.1.3', '1.3.6.1.2.1.43.8.2.1.6', '1.3.6.1.2.1.43.8.2.1.7'))) {
    $un = Snmp-Walk $ip $t[0] 12
    if (-not $un.Count) { continue }
    $a = Snmp-Walk $ip $t[1] 12; $b = Snmp-Walk $ip $t[2] 12
    foreach ($k in $un.Keys) {
      $x = & $mm $a[$k] $un[$k]; $y = & $mm $b[$k] $un[$k]
      if ($null -ne $x -and $null -ne $y) {
        $maior = [math]::Max($x, $y); $menor = [math]::Min($x, $y)
        if ($maior -ge 400 -and $menor -ge 270) { return $true }
      }
    }
  }
  foreach ($n in (Snmp-Walk $ip '1.3.6.1.2.1.43.8.2.1.12' 12).Values) { if ((Texto $n) -match '\bA3\b|11 ?x ?17|ledger|tabloid') { return $true } }
  return $false
}

function Ler-Impressora([string]$ip) {
  $v = Snmp-Get $ip @($OID.sysDescr, $OID.modelo, $OID.serie, $OID.contador, $OID.devStatus, $OID.prtStatus, $OID.erros, $OID.painel)
  if (-not $v) { return $null }
  $descr = Texto $v[$OID.sysDescr]; $modelo = Texto $v[$OID.modelo]
  if (-not $modelo) { $modelo = $descr }
  $fab = $null; if ("$modelo $descr" -match "($FABRICANTES)") { $fab = $Matches[1] -replace 'Hewlett', 'HP' }

  # Status e erros do painel
  $status = 'ok'; $textos = @()
  $dev = $v[$OID.devStatus]
  if ($dev -eq 3) { $status = 'aviso' } elseif ($dev -eq 5) { $status = 'erro' }
  $bits = $v[$OID.erros]
  if ($bits -is [byte[]] -and $bits.Length -gt 0) {
    $b0 = $bits[0]
    $mapa = @{ 0x80 = 'Pouco papel'; 0x40 = 'Sem papel'; 0x20 = 'Toner baixo'; 0x10 = 'Sem toner'; 0x08 = 'Porta aberta'; 0x04 = 'Papel atolado'; 0x02 = 'Desligada/offline'; 0x01 = 'Precisa de manutenção' }
    foreach ($k in $mapa.Keys) { if ($b0 -band $k) { $textos += $mapa[$k] } }
    if (($b0 -band 0x5E) -ne 0) { $status = 'erro' } elseif ((($b0 -band 0xA1) -ne 0) -and $status -eq 'ok') { $status = 'aviso' }
  }
  $painel = Texto $v[$OID.painel]
  if (-not $textos -and $painel) { $textos += $painel }
  if (-not $textos) { $textos += @{ 3 = 'Pronta'; 4 = 'Imprimindo'; 5 = 'Aquecendo' }[[int]$v[$OID.prtStatus]] }

  # Suprimentos
  $nomes = Snmp-Walk $ip $OID.supDescr; $maxs = Snmp-Walk $ip $OID.supMax; $niveis = Snmp-Walk $ip $OID.supNivel
  $sups = @()
  foreach ($k in $nomes.Keys) {
    $n = Texto $nomes[$k]; if (-not $n) { continue }
    $sups += @{ nome = $n; cor = (Cor-Do-Suprimento $n); nivel = $niveis[$k]; capacidade = $maxs[$k] }
  }
  # HP: quando o SNMP não informa o % (comum com cartucho compatível ou recondicionado), lê a página interna da impressora
  if ($fab -eq 'HP' -and (-not $sups -or ($sups | Where-Object { $_.cor -and ($null -eq $_.nivel -or $_.nivel -lt 0) }))) {
    foreach ($h in (Ler-Toner-HP $ip)) {
      $alvo = $sups | Where-Object { $h.cor -and $_.cor -eq $h.cor } | Select-Object -First 1
      if ($alvo) { if ($null -eq $alvo.nivel -or $alvo.nivel -lt 0) { $alvo.nivel = $h.pct; $alvo.capacidade = 100 } }
      else { $sups += @{ nome = $h.nome; cor = $h.cor; nivel = $h.pct; capacidade = 100 } }
    }
  }

  # MAC: primeira interface com endereço físico de 6 bytes
  $mac = $null
  foreach ($x in (Snmp-Walk $ip $OID.macs 8).Values) {
    if ($x -is [byte[]] -and $x.Length -eq 6 -and ($x | Where-Object { $_ -ne 0 })) { $mac = ($x | ForEach-Object { $_.ToString('X2') }) -join ':'; break }
  }

  $total = $v[$OID.contador]; if (-not ($total -is [long]) -or $total -lt 0) { $total = $null }
  $temCor = [bool]($sups | Where-Object { $_.cor -in 'ciano', 'magenta', 'amarelo' })
  $imp = [ordered]@{
    ip = $ip; mac = $mac; fabricante = $fab; modelo = $modelo; serie = (Texto $v[$OID.serie])
    total = $total; status = $status; status_texto = (($textos | Where-Object { $_ }) -join ', '); suprimentos = $sups
  }
  # P&B e cor: em impressora monocromática, tudo é P&B. Em colorida, use contadores do fabricante (config.json -> contadores_extras).
  if (-not $temCor -and $null -ne $total) { $imp.pb = $total }
  foreach ($extra in @($script:cfg.contadores_extras)) {
    if (-not $extra -or -not $extra.fabricante -or "$fab $modelo" -notmatch $extra.fabricante -or -not ($extra.oid_pb -or $extra.oid_cor)) { continue }
    $e = Snmp-Get $ip @($extra.oid_pb, $extra.oid_cor | Where-Object { $_ })
    if ($e) { if ($extra.oid_pb -and $e[$extra.oid_pb] -is [long]) { $imp.pb = $e[$extra.oid_pb] }; if ($extra.oid_cor -and $e[$extra.oid_cor] -is [long]) { $imp.cor = $e[$extra.oid_cor] } }
  }
  # A3: detecta pelo tamanho máximo de papel; contadores A3 quando o fabricante informa (contadores_extras: oid_a3_pb / oid_a3_cor)
  if (Detectar-A3 $ip) { $imp.a3 = $true }
  foreach ($extra in @($script:cfg.contadores_extras)) {
    if (-not $extra -or -not $extra.fabricante -or "$fab $modelo" -notmatch $extra.fabricante -or -not ($extra.oid_a3_pb -or $extra.oid_a3_cor)) { continue }
    $e = Snmp-Get $ip @($extra.oid_a3_pb, $extra.oid_a3_cor | Where-Object { $_ })
    if ($e) { if ($extra.oid_a3_pb -and $e[$extra.oid_a3_pb] -is [long]) { $imp.a3_pb = $e[$extra.oid_a3_pb]; $imp.a3 = $true }; if ($extra.oid_a3_cor -and $e[$extra.oid_a3_cor] -is [long]) { $imp.a3_cor = $e[$extra.oid_a3_cor]; $imp.a3 = $true } }
  }
  return $imp
}

# ============================== Inventário deste computador ==============================
# Enviado a cada coleta: quem está usando, há quanto tempo sem mexer, rede, navegadores e uso agora (CPU, memória, disco).
# A cada 6 horas (ou quando algo muda): hardware completo, sistema, segurança, programas e monitores ligados.
$ARQ_ESTADO = Join-Path $DADOS 'inventario-estado.json'
$HORAS_COMPLETO = 6

function Cim([string]$classe, [string]$ns = 'root\cimv2', [string]$filtro) {
  try {
    if ($filtro) { return @(Get-CimInstance -Namespace $ns -ClassName $classe -Filter $filtro -OperationTimeoutSec 20 -ErrorAction Stop) }
    return @(Get-CimInstance -Namespace $ns -ClassName $classe -OperationTimeoutSec 20 -ErrorAction Stop)
  } catch { return @() }
}
function Limpo($s) {
  if ($null -eq $s) { return $null }
  $t = ("$s" -replace '\s+', ' ').Trim()
  if (-not $t -or $t -match '^(To be filled by O\.?E\.?M\.?|Default string|System (Serial Number|Product Name|manufacturer)|None|0+|Not Applicable|N/?A|Invalid|Chassis Serial Number|123456789|16843009|0x0*1010101)$') { return $null }
  return $t
}
function Iso($d) { if ($d) { try { return ([datetime]$d).ToUniversalTime().ToString('o') } catch { } }; return $null }
function GB($b) { if ($b) { return [math]::Round([double]$b / 1GB, 1) }; return $null }
function Texto-Edid($a) { if (-not $a) { return $null }; return Limpo (-join ($a | Where-Object { $_ -gt 0 } | ForEach-Object { [char][int]$_ })) }

function Id-Maquina {
  try { $g = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Cryptography' -Name MachineGuid -ErrorAction Stop).MachineGuid; if ($g) { return "win:$g" } } catch { }
  $u = (Cim Win32_ComputerSystemProduct | Select-Object -First 1).UUID
  if ($u) { return "uuid:$u" }
  return "nome:$env:COMPUTERNAME"
}

# Tipo pelo gabinete (SMBIOS): notebook, desktop, all-in-one, servidor, tablet
function Tipo-Equipamento($cs, $os) {
  if ($os.ProductType -in 2, 3) { return 'servidor' }
  $ch = @((Cim Win32_SystemEnclosure | Select-Object -First 1).ChassisTypes)
  foreach ($c in $ch) {
    if ($c -in 8, 9, 10, 11, 12, 14, 18, 21, 31, 32) { return 'notebook' }
    if ($c -eq 13) { return 'all_in_one' }
    if ($c -eq 30) { return 'tablet' }
    if ($c -in 17, 23, 25, 28, 29) { return 'servidor' }
    if ($c -in 3, 4, 5, 6, 7, 15, 16, 24, 34, 35, 36) { return 'desktop' }
  }
  if ($cs.PCSystemType -eq 2) { return 'notebook' }
  return 'desktop'
}

# Sessão do usuário: quem está logado, se está ativo ou bloqueado/desconectado e há quanto tempo sem mexer (quser)
function Ler-Sessao {
  $r = @{ usuario = $null; estado = $null; ocioso_seg = $null; logon = $null }
  $r.usuario = Limpo (Cim Win32_ComputerSystem | Select-Object -First 1).UserName
  $quser = Join-Path $env:WINDIR 'System32\quser.exe'
  if (-not (Test-Path $quser)) { if ($r.usuario) { $r.estado = 'ativo' }; return $r }
  try {
    $linhas = @(& $quser 2>$null)
    $melhor = $null
    foreach ($l in ($linhas | Select-Object -Skip 1)) {
      $p = @(($l.Substring(1).Trim()) -split '\s{2,}')
      if ($p.Count -ge 6) { $s = @{ u = $p[0]; est = $p[3]; oc = $p[4]; lg = $p[5] } }
      elseif ($p.Count -eq 5) { $s = @{ u = $p[0]; est = $p[2]; oc = $p[3]; lg = $p[4] } }
      else { continue }
      $s.ativo = $s.est -match '^(Ativo|Active|Activo)'
      if (-not $melhor -or ($s.ativo -and -not $melhor.ativo)) { $melhor = $s }
    }
    if ($melhor) {
      if (-not $r.usuario) { $r.usuario = $melhor.u }
      $r.estado = if ($melhor.ativo) { 'ativo' } else { 'desconectado' }
      # tempo ocioso: "." / "none" = nenhum; "5" min; "1:05" h:min; "2+03:04" dias+h:min
      $oc = "$($melhor.oc)".Trim(); $seg = 0
      if ($oc -match '^(\d+)\+(\d+):(\d+)$') { $seg = ([int]$Matches[1] * 1440 + [int]$Matches[2] * 60 + [int]$Matches[3]) * 60 }
      elseif ($oc -match '^(\d+):(\d+)$') { $seg = ([int]$Matches[1] * 60 + [int]$Matches[2]) * 60 }
      elseif ($oc -match '^\d+$') { $seg = [int]$oc * 60 }
      $r.ocioso_seg = $seg
      try { $r.logon = Iso ([datetime]::Parse($melhor.lg, [Globalization.CultureInfo]::CurrentCulture)) } catch { }
    }
  } catch { }
  # tela bloqueada: o LogonUI roda na sessão do usuário enquanto o Windows está bloqueado
  if ($r.estado -eq 'ativo' -and (Get-Process LogonUI -ErrorAction SilentlyContinue)) { $r.estado = 'bloqueado' }
  return $r
}

# Pasta do perfil do usuário logado (DOMINIO\usuario ou usuario)
function Pasta-Perfil([string]$usuario) {
  if (-not $usuario) { return $null }
  $nome = ($usuario -split '\\')[-1]
  try {
    $sid = (New-Object Security.Principal.NTAccount($usuario)).Translate([Security.Principal.SecurityIdentifier]).Value
    $p = (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid" -ErrorAction Stop).ProfileImagePath
    if ($p -and (Test-Path $p)) { return $p }
  } catch { }
  $p = Join-Path (Split-Path $env:PUBLIC -Parent) $nome
  if (Test-Path $p) { return $p }
  return $null
}

# Navegadores: versão instalada, se está aberto e quando foi usado pela última vez (horário do histórico do usuário)
function Ler-Navegadores([string]$perfil) {
  $pf = $env:ProgramFiles; $pf86 = ${env:ProgramFiles(x86)}
  $lista = @(
    @{ nome = 'Google Chrome'; proc = 'chrome'; exe = @("$pf\Google\Chrome\Application\chrome.exe", "$pf86\Google\Chrome\Application\chrome.exe", "$perfil\AppData\Local\Google\Chrome\Application\chrome.exe"); hist = "$perfil\AppData\Local\Google\Chrome\User Data\*\History" }
    @{ nome = 'Microsoft Edge'; proc = 'msedge'; exe = @("$pf86\Microsoft\Edge\Application\msedge.exe", "$pf\Microsoft\Edge\Application\msedge.exe"); hist = "$perfil\AppData\Local\Microsoft\Edge\User Data\*\History" }
    @{ nome = 'Mozilla Firefox'; proc = 'firefox'; exe = @("$pf\Mozilla Firefox\firefox.exe", "$pf86\Mozilla Firefox\firefox.exe"); hist = "$perfil\AppData\Roaming\Mozilla\Firefox\Profiles\*\places.sqlite" }
    @{ nome = 'Brave'; proc = 'brave'; exe = @("$pf\BraveSoftware\Brave-Browser\Application\brave.exe", "$perfil\AppData\Local\BraveSoftware\Brave-Browser\Application\brave.exe"); hist = "$perfil\AppData\Local\BraveSoftware\Brave-Browser\User Data\*\History" }
    @{ nome = 'Opera'; proc = 'opera'; exe = @("$perfil\AppData\Local\Programs\Opera\opera.exe", "$pf\Opera\opera.exe"); hist = "$perfil\AppData\Roaming\Opera Software\Opera Stable\History" }
  )
  $saida = @(); $ultimo = $null; $ultimoNome = $null
  foreach ($n in $lista) {
    $exe = $n.exe | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
    $uso = $null
    if ($perfil) { $h = Get-ChildItem $n.hist -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1; if ($h) { $uso = $h.LastWriteTime } }
    $aberto = [bool](Get-Process $n.proc -ErrorAction SilentlyContinue)
    if (-not $exe -and -not $uso -and -not $aberto) { continue }
    if ($aberto) { $uso = Get-Date }
    $v = $null; if ($exe) { try { $v = (Get-Item $exe).VersionInfo.ProductVersion } catch { } }
    $saida += [ordered]@{ nome = $n.nome; versao = $v; aberto = $aberto; ultimo_uso = (Iso $uso) }
    if ($uso -and (-not $ultimo -or $uso -gt $ultimo)) { $ultimo = $uso; $ultimoNome = $n.nome }
  }
  return [ordered]@{ lista = $saida; ultimo_uso = (Iso $ultimo); ultimo_navegador = $ultimoNome }
}

# Programas abertos na sessão do usuário (só nomes dos aplicativos; nada do que está na tela)
function Programas-Abertos {
  $ignorar = 'svchost|RuntimeBroker|conhost|dllhost|sihost|ctfmon|explorer|SearchHost|StartMenuExperienceHost|ShellExperienceHost|TextInputHost|smartscreen|SecurityHealth|backgroundTaskHost|taskhostw|ApplicationFrameHost|SystemSettings|Widgets|WidgetService|LockApp|LogonUI|dwm|fontdrvhost|winlogon|csrss|powershell|PhoneExperienceHost|CrossDeviceResume|msedgewebview2|GameBar|OneDrive.Sync|crashpad|Update'
  try {
    $ps = Get-Process -IncludeUserName -ErrorAction Stop | Where-Object { $_.SessionId -gt 0 -and $_.UserName -and $_.UserName -notmatch '^(NT |AUTORIDADE|Window Manager|Font Driver)' -and $_.ProcessName -notmatch "^($ignorar)" }
    return @($ps | Group-Object ProcessName | ForEach-Object {
      $p = $_.Group | Sort-Object WorkingSet64 -Descending | Select-Object -First 1
      $nome = $null; try { $nome = Limpo $p.MainModule.FileVersionInfo.FileDescription } catch { }
      [pscustomobject]@{ nome = $(if ($nome) { $nome } else { $p.ProcessName }); mb = [math]::Round((($_.Group | Measure-Object WorkingSet64 -Sum).Sum) / 1MB) }
    } | Sort-Object mb -Descending | Select-Object -First 15 | ForEach-Object { [ordered]@{ nome = $_.nome; memoria_mb = $_.mb } })
  } catch { return @() }
}

# Rede: placa com gateway, IP, MAC, Wi-Fi (nome da rede e sinal)
function Ler-Rede {
  $r = [ordered]@{}
  $cfgs = Cim Win32_NetworkAdapterConfiguration -filtro 'IPEnabled = TRUE' | Where-Object { $_.DefaultIPGateway }
  $a = $cfgs | Sort-Object { $_.IPConnectionMetric } | Select-Object -First 1
  if ($a) {
    $r.ip = @($a.IPAddress | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' })[0]
    $r.mac = $a.MACAddress; $r.gateway = @($a.DefaultIPGateway)[0]; $r.dns = @($a.DNSServerSearchOrder) -join ', '
    $r.dhcp = [bool]$a.DHCPEnabled; $r.placa = $a.Description
    $r.conexao = if ($a.Description -match 'Wi-?Fi|Wireless|WLAN|802\.11') { 'Wi-Fi' } else { 'Cabo' }
    $r.dominio_dns = $a.DNSDomain
  }
  try {
    $w = @(netsh.exe wlan show interfaces 2>$null)
    $ssid = ($w | Where-Object { $_ -match '^\s*SSID\s*:' } | Select-Object -First 1) -replace '^\s*SSID\s*:\s*', ''
    $sinal = ($w | Where-Object { $_ -match '^\s*(Sinal|Signal)\s*:' } | Select-Object -First 1) -replace '^\s*(Sinal|Signal)\s*:\s*', ''
    if ($ssid) { $r.wifi = $ssid.Trim(); $r.wifi_sinal = $sinal.Trim(); if ($r.conexao -ne 'Cabo' -or -not $a) { $r.conexao = 'Wi-Fi' } }
  } catch { }
  return $r
}

# Posição pelo serviço de localização do Windows (se estiver ligado); senão o AssisPrint estima pelo IP da internet
function Ler-Localizacao {
  try {
    Add-Type -AssemblyName System.Device -ErrorAction Stop
    $w = New-Object System.Device.Location.GeoCoordinateWatcher([System.Device.Location.GeoPositionAccuracy]::High)
    [void]$w.TryStart($true, [TimeSpan]::FromSeconds(5))
    $fim = (Get-Date).AddSeconds(8)
    while ((Get-Date) -lt $fim -and $w.Status -ne 'Ready') { Start-Sleep -Milliseconds 300 }
    $l = $w.Position.Location; $w.Stop()
    if ($l -and -not $l.IsUnknown) { return [ordered]@{ lat = $l.Latitude; lon = $l.Longitude; precisao_m = [math]::Round($l.HorizontalAccuracy) } }
  } catch { }
  return $null
}

# Uso agora: processador, memória, disco do sistema e bateria
function Uso-Agora($os) {
  $r = [ordered]@{}
  try { $r.cpu_pct = [math]::Round(((Cim Win32_Processor) | Measure-Object LoadPercentage -Average).Average) } catch { }
  if ($os.TotalVisibleMemorySize) { $r.ram_pct = [math]::Round(100 * (1 - $os.FreePhysicalMemory / $os.TotalVisibleMemorySize)) }
  $c = Cim Win32_LogicalDisk -filtro "DeviceID = '$($env:SystemDrive)'" | Select-Object -First 1
  if ($c.Size) { $r.disco_livre_gb = GB $c.FreeSpace; $r.disco_total_gb = GB $c.Size; $r.disco_pct = [math]::Round(100 * (1 - $c.FreeSpace / $c.Size)) }
  $b = Cim Win32_Battery | Select-Object -First 1
  if ($b) { $r.bateria_pct = $b.EstimatedChargeRemaining; $r.na_tomada = $b.BatteryStatus -in 2, 6, 7, 8, 9 }
  return $r
}

# Monitores ligados (EDID): marca, modelo, série, tamanho, ano, conexão e resolução nativa. A tela do notebook fica de fora.
$MARCAS_PNP = @{ SAM = 'Samsung'; DEL = 'Dell'; LEN = 'Lenovo'; HWP = 'HP'; HPN = 'HP'; HPQ = 'HP'; ACI = 'ASUS'; AUS = 'ASUS'; AOC = 'AOC'; GSM = 'LG'; LGD = 'LG'; PHL = 'Philips'
  BNQ = 'BenQ'; ACR = 'Acer'; VSC = 'ViewSonic'; SNY = 'Sony'; MSI = 'MSI'; GBT = 'Gigabyte'; PST = 'Positivo'; HKC = 'HKC'; IVM = 'Iiyama'; NEC = 'NEC'; FUS = 'Fujitsu'; MEI = 'Panasonic'; TCL = 'TCL'; XMI = 'Xiaomi'; HSD = 'Hannspree'; PNR = 'Pioneer'; MAX = 'Belinea'; CMN = 'Chimei'; AUO = 'AU Optronics'; BOE = 'BOE' }
function Ler-Monitores {
  $ids = Cim WmiMonitorID 'root\wmi'; $bas = Cim WmiMonitorBasicDisplayParams 'root\wmi'
  $con = Cim WmiMonitorConnectionParams 'root\wmi'; $modos = Cim WmiMonitorListedSupportedSourceModes 'root\wmi'
  $saida = @()
  foreach ($m in $ids) {
    if ($m.Active -eq $false) { continue }   # desligado do computador
    $inst = $m.InstanceName
    $c = $con | Where-Object InstanceName -eq $inst | Select-Object -First 1
    $tec = if ($c) { [long]$c.VideoOutputTechnology } else { -1 }
    if ($tec -eq 2147483648 -or $tec -eq 11 -or $tec -eq 16) { continue }   # tela embutida (notebook / all-in-one)
    $cod = Texto-Edid $m.ManufacturerName; $modelo = Texto-Edid $m.UserFriendlyName; $serie = Texto-Edid $m.SerialNumberID; $prod = Texto-Edid $m.ProductCodeID
    $b = $bas | Where-Object InstanceName -eq $inst | Select-Object -First 1
    $pol = $null; if ($b -and $b.MaxHorizontalImageSize -gt 0) { $pol = [math]::Round([math]::Sqrt([math]::Pow($b.MaxHorizontalImageSize, 2) + [math]::Pow($b.MaxVerticalImageSize, 2)) / 2.54, 1) }
    $res = $null; $md = $modos | Where-Object InstanceName -eq $inst | Select-Object -First 1
    if ($md -and $md.MonitorSourceModes) { $pm = $md.MonitorSourceModes[[int]$md.PreferredMonitorSourceModeIndex]; if ($pm) { $res = "$($pm.HorizontalActivePixels) x $($pm.VerticalActivePixels)" } }
    $conexao = @{ 0 = 'VGA'; 1 = 'S-Video'; 2 = 'Vídeo composto'; 4 = 'DVI'; 5 = 'HDMI'; 6 = 'LVDS'; 10 = 'DisplayPort'; 14 = 'SDI' }[[int]$tec]
    $chave = if ($serie) { "$cod-$prod-$serie" } else { "$cod-$prod-" + ($inst -replace '^DISPLAY\\', '' -replace '_\d+$', '') }
    $saida += [ordered]@{ chave = $chave; marca = $(if ($MARCAS_PNP[$cod]) { $MARCAS_PNP[$cod] } else { $cod }); modelo = $(if ($modelo) { $modelo } else { $prod }); serie = $serie
      polegadas = $pol; conexao = $conexao; resolucao = $res; ano = $m.YearOfManufacture; semana = $m.WeekOfManufacture; codigo_fabricante = $cod; codigo_produto = $prod }
  }
  return $saida
}

function Ler-Programas {
  $chaves = @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
  Get-ChildItem 'Registry::HKEY_USERS' -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^S-1-5-21-[\d-]+$' } | ForEach-Object { $chaves += "Registry::HKEY_USERS\$($_.PSChildName)\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" }
  $vistos = @{}
  $lista = foreach ($k in $chaves) {
    foreach ($p in (Get-ItemProperty $k -ErrorAction SilentlyContinue)) {
      $n = Limpo $p.DisplayName
      if (-not $n -or $p.SystemComponent -eq 1 -or $p.ParentKeyName -or $p.ReleaseType -match 'Update|Hotfix' -or $n -match '^(Security Update|Update for|Hotfix)' -or $vistos[$n]) { continue }
      $vistos[$n] = 1
      $dt = $null; if ("$($p.InstallDate)" -match '^(\d{4})(\d{2})(\d{2})$') { $dt = "$($Matches[1])-$($Matches[2])-$($Matches[3])" }
      [ordered]@{ nome = $n; versao = (Limpo $p.DisplayVersion); editora = (Limpo $p.Publisher); instalado = $dt }
    }
  }
  return @($lista | Sort-Object { $_.nome } | Select-Object -First 600)
}

function Ler-Seguranca {
  $s = [ordered]@{}
  $av = @(Cim AntiVirusProduct 'root\SecurityCenter2')
  $s.antivirus = @($av | ForEach-Object {
    $st = [int]$_.productState
    [ordered]@{ nome = $_.displayName; ligado = ((($st -shr 12) -band 0xF) -eq 1); atualizado = ((($st -shr 4) -band 0xF) -eq 0) }
  })
  try { $mp = Get-MpComputerStatus -ErrorAction Stop; $s.defender = [ordered]@{ ligado = $mp.AntivirusEnabled; tempo_real = $mp.RealTimeProtectionEnabled; assinatura = (Iso $mp.AntivirusSignatureLastUpdated); ultima_verificacao = (Iso $mp.QuickScanEndTime) } } catch { }
  try { $s.firewall = @(Get-NetFirewallProfile -ErrorAction Stop | ForEach-Object { [ordered]@{ perfil = "$($_.Name)"; ligado = [bool]$_.Enabled } }) } catch { }
  $bl = Cim Win32_EncryptableVolume 'root\cimv2\Security\MicrosoftVolumeEncryption' -filtro "DriveLetter = '$($env:SystemDrive)'" | Select-Object -First 1
  if ($bl) { $s.bitlocker = @{ 0 = 'Desligado'; 1 = 'Ligado'; 2 = 'Desconhecido' }[[int]$bl.ProtectionStatus] } else { $s.bitlocker = 'Não disponível' }
  $tpm = Cim Win32_Tpm 'root\cimv2\Security\MicrosoftTpm' | Select-Object -First 1
  if ($tpm) { $s.tpm = [ordered]@{ ligado = [bool]$tpm.IsEnabled_InitialValue; versao = (("$($tpm.SpecVersion)" -split ',')[0]).Trim() } }
  try { $s.secure_boot = [bool](Confirm-SecureBootUEFI -ErrorAction Stop) } catch { $s.secure_boot = $null }
  try {
    $hf = Get-HotFix -ErrorAction Stop | Where-Object InstalledOn | Sort-Object InstalledOn -Descending | Select-Object -First 1
    if ($hf) { $s.ultima_atualizacao = Iso $hf.InstalledOn; $s.ultima_atualizacao_kb = $hf.HotFixID }
  } catch { }
  $s.reinicio_pendente = (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') -or (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired')
  $lic = Cim SoftwareLicensingProduct -filtro "ApplicationID = '55c92734-d682-4d71-983e-d6ec3f16059f' AND PartialProductKey IS NOT NULL" | Select-Object -First 1
  if ($lic) { $s.windows_ativado = $lic.LicenseStatus -eq 1; $s.licenca = $lic.Description }
  return $s
}

function Ler-Inventario-Completo($cs, $os, $bios) {
  $sp = [ordered]@{}
  $cv = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction SilentlyContinue
  $sp.sistema = [ordered]@{ nome = $os.Caption; versao = $cv.DisplayVersion; build = "$($os.BuildNumber).$($cv.UBR)"; arquitetura = $os.OSArchitecture
    instalado_em = (Iso $os.InstallDate); idioma = (Get-Culture).Name; dominio = $cs.Domain; em_dominio = [bool]$cs.PartOfDomain; fuso = (Get-TimeZone).DisplayName }
  $bb = Cim Win32_BaseBoard | Select-Object -First 1
  $sp.bios = [ordered]@{ fabricante = (Limpo $bios.Manufacturer); versao = (Limpo $bios.SMBIOSBIOSVersion); data = (Iso $bios.ReleaseDate); uefi = (Test-Path 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State') }
  $sp.placa_mae = [ordered]@{ fabricante = (Limpo $bb.Manufacturer); modelo = (Limpo $bb.Product); serie = (Limpo $bb.SerialNumber) }
  $sp.processador = @(Cim Win32_Processor | ForEach-Object { [ordered]@{ nome = (Limpo $_.Name); nucleos = $_.NumberOfCores; threads = $_.NumberOfLogicalProcessors; mhz = $_.MaxClockSpeed; soquete = $_.SocketDesignation } })
  $tiposRam = @{ 20 = 'DDR'; 21 = 'DDR2'; 24 = 'DDR3'; 26 = 'DDR4'; 29 = 'LPDDR3'; 30 = 'LPDDR4'; 34 = 'DDR5'; 35 = 'LPDDR5' }
  $pentes = @(Cim Win32_PhysicalMemory | ForEach-Object { [ordered]@{ slot = $_.DeviceLocator; gb = (GB $_.Capacity); tipo = $tiposRam[[int]$_.SMBIOSMemoryType]; mhz = $(if ($_.ConfiguredClockSpeed) { $_.ConfiguredClockSpeed } else { $_.Speed }); fabricante = (Limpo $_.Manufacturer); peca = (Limpo $_.PartNumber); serie = (Limpo $_.SerialNumber) } })
  $slots = (Cim Win32_PhysicalMemoryArray | Measure-Object MemoryDevices -Sum).Sum
  $sp.memoria = [ordered]@{ total_gb = (GB $cs.TotalPhysicalMemory); slots = $slots; slots_livres = $(if ($slots) { [math]::Max(0, $slots - $pentes.Count) } else { $null }); pentes = $pentes }
  $midia = @{ 3 = 'HD'; 4 = 'SSD'; 5 = 'SCM' }; $barra = @{ 7 = 'USB'; 8 = 'RAID'; 11 = 'SATA'; 17 = 'NVMe'; 10 = 'SAS'; 3 = 'ATA' }; $saude = @{ 0 = 'Boa'; 1 = 'Atenção'; 2 = 'Ruim'; 5 = 'Desconhecida' }
  $fis = Cim MSFT_PhysicalDisk 'root\Microsoft\Windows\Storage'
  if ($fis) { $sp.discos = @($fis | ForEach-Object { [ordered]@{ modelo = (Limpo $_.FriendlyName); gb = (GB $_.Size); tipo = $midia[[int]$_.MediaType]; interface = $barra[[int]$_.BusType]; saude = $saude[[int]$_.HealthStatus]; serie = (Limpo $_.SerialNumber) } }) }
  else { $sp.discos = @(Cim Win32_DiskDrive | ForEach-Object { [ordered]@{ modelo = (Limpo $_.Model); gb = (GB $_.Size); interface = $_.InterfaceType; saude = $_.Status; serie = (Limpo $_.SerialNumber) } }) }
  $sp.volumes = @(Cim Win32_LogicalDisk -filtro 'DriveType = 3' | ForEach-Object { [ordered]@{ letra = $_.DeviceID; nome = $_.VolumeName; gb = (GB $_.Size); livre_gb = (GB $_.FreeSpace); sistema_arquivos = $_.FileSystem } })
  $sp.video = @(Cim Win32_VideoController | Where-Object { $_.Name -notmatch 'Remote|Basic Display|Mirage|Virtual' } | ForEach-Object { [ordered]@{ nome = (Limpo $_.Name); driver = $_.DriverVersion; resolucao = $(if ($_.CurrentHorizontalResolution) { "$($_.CurrentHorizontalResolution) x $($_.CurrentVerticalResolution)" } else { $null }) } })
  $bat = Cim Win32_Battery | Select-Object -First 1
  if ($bat) {
    $proj = (Cim BatteryStaticData 'root\wmi' | Select-Object -First 1).DesignedCapacity; $atual = (Cim BatteryFullChargedCapacity 'root\wmi' | Select-Object -First 1).FullChargedCapacity
    $sp.bateria = [ordered]@{ nome = (Limpo $bat.Name); saude_pct = $(if ($proj -gt 0 -and $atual -gt 0) { [math]::Min(100, [math]::Round(100 * $atual / $proj)) } else { $null }); ciclos = (Cim BatteryCycleCount 'root\wmi' | Select-Object -First 1).CycleCount; capacidade_projetada_mwh = $proj; capacidade_atual_mwh = $atual }
  }
  $sp.placas_rede = @(Cim Win32_NetworkAdapter -filtro 'PhysicalAdapter = TRUE' | Where-Object { $_.PNPDeviceID -notmatch '^(ROOT|SWD)\\' } | ForEach-Object { [ordered]@{ nome = (Limpo $_.Name); mac = $_.MACAddress; conectada = $_.NetConnectionStatus -eq 2; velocidade_mbps = $(if ($_.Speed -and $_.Speed -lt 1e12) { [math]::Round($_.Speed / 1e6) } else { $null }) } })
  $sp.impressoras = @(Cim Win32_Printer | Where-Object { $_.Name -notmatch 'PDF|XPS|OneNote|Fax|Send To' } | ForEach-Object { [ordered]@{ nome = $_.Name; porta = $_.PortName; padrao = [bool]$_.Default; rede = [bool]$_.Network } })
  $sp.seguranca = Ler-Seguranca
  $sp.programas = Ler-Programas
  $sp.usuarios_locais = @(Get-ChildItem (Split-Path $env:PUBLIC -Parent) -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -notin 'Public', 'Default', 'Default User', 'All Users', 'Todos os Usuários', 'defaultuser0' } | Sort-Object LastWriteTime -Descending | ForEach-Object { [ordered]@{ nome = $_.Name; ultimo_uso = (Iso $_.LastWriteTime) } })
  return $sp
}

function Enviar-Inventario {
  $estado = @{}; if (Test-Path $ARQ_ESTADO) { try { $estado = Get-Content -Raw $ARQ_ESTADO | ConvertFrom-Json } catch { } }
  $cs = Cim Win32_ComputerSystem | Select-Object -First 1; $os = Cim Win32_OperatingSystem | Select-Object -First 1; $bios = Cim Win32_BIOS | Select-Object -First 1
  $csp = Cim Win32_ComputerSystemProduct | Select-Object -First 1
  $marca = Limpo $cs.Manufacturer; $modelo = Limpo $cs.Model
  if ($marca -match 'LENOVO' -and (Limpo $csp.Version)) { $modelo = "$(Limpo $csp.Version) ($modelo)" }
  $marca = $marca -replace '^(Hewlett-Packard|HP Inc\.?)$', 'HP' -replace '^Dell Inc\.?$', 'Dell' -replace '^LENOVO$', 'Lenovo' -replace '^ASUSTeK.*', 'ASUS' -replace '^Acer$', 'Acer'
  if ($marca -and $modelo) { $modelo = $modelo -replace ('^' + [regex]::Escape($marca) + '\s+'), '' }
  $cpu = Cim Win32_Processor | Select-Object -First 1
  $sessao = Ler-Sessao
  $perfil = Pasta-Perfil $sessao.usuario
  $rede = Ler-Rede
  $disco = (Cim Win32_DiskDrive | Measure-Object Size -Sum).Sum

  $pc = [ordered]@{
    hostname = $env:COMPUTERNAME; tipo = (Tipo-Equipamento $cs $os); marca = $marca; modelo = $modelo; serie = (Limpo $bios.SerialNumber)
    so = (("$($os.Caption) " + (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction SilentlyContinue).DisplayVersion).Trim() -replace '^Microsoft ', '')
    cpu = (Limpo $cpu.Name); ram_gb = (GB $cs.TotalPhysicalMemory); disco_gb = (GB $disco)
    usuario = $sessao.usuario; sessao_estado = $sessao.estado; ocioso_seg = $sessao.ocioso_seg
    ultima_atividade = $(if ($null -ne $sessao.ocioso_seg -and $sessao.estado -eq 'ativo') { Iso ((Get-Date).AddSeconds(-$sessao.ocioso_seg)) } else { $null })
    ligado_desde = (Iso $os.LastBootUpTime); ip_local = $rede.ip; mac = $rede.mac
    navegador = (Ler-Navegadores $perfil)
    agora = [ordered]@{ uso = (Uso-Agora $os); rede = $rede; logon = $sessao.logon; programas_abertos = @(Programas-Abertos) }
  }
  $loc = Ler-Localizacao; if ($loc) { $pc.localizacao = $loc }

  $ultimo = $null; if ($estado.completo_em) { try { $ultimo = [datetime]$estado.completo_em } catch { } }
  $completo = $Testar -or -not $ultimo -or ((Get-Date) - $ultimo).TotalHours -ge $HORAS_COMPLETO -or $estado.ram_gb -ne $pc.ram_gb -or $estado.hostname -ne $pc.hostname
  $corpo = [ordered]@{ maquina_id = (Id-Maquina); versao = $VERSAO; intervalo_min = 15; computador = $pc }
  # monitores: lidos a cada coleta; enviados no inventário completo ou assim que ligar/desligar algum
  $mons = @(); try { $mons = @(Ler-Monitores) } catch { }
  $chavesMon = (@($mons | ForEach-Object { $_.chave }) | Sort-Object) -join '|'
  $monMudou = ($null -eq $estado.monitores) -or ($chavesMon -ne [string]$estado.monitores)   # versÃ£o antiga nÃ£o guardava: envia uma vez
  if ($completo) {
    $pc.specs = Ler-Inventario-Completo $cs $os $bios
    $pc.specs.monitores = $mons.Count
  }
  if ($completo -or $monMudou) { $corpo.monitores = $mons }
  if ($Testar) {
    $arq = Join-Path $env:TEMP 'assisprint-inventario-teste.json'
    [IO.File]::WriteAllText($arq, ($corpo | ConvertTo-Json -Depth 8), (New-Object Text.UTF8Encoding $false))
    Write-Host ''; Write-Host '--- Este computador ---'
    Write-Host ("{0} {1} ({2})  série {3}" -f $pc.marca, $pc.modelo, $pc.tipo, $pc.serie)
    Write-Host ("{0} · {1} · {2} GB RAM · {3} GB disco" -f $pc.so, $pc.cpu, $pc.ram_gb, $pc.disco_gb)
    Write-Host ("Usuário: {0} ({1}, sem mexer há {2} s) · IP {3} · {4}" -f $pc.usuario, $pc.sessao_estado, $pc.ocioso_seg, $pc.ip_local, $rede.conexao)
    Write-Host ("Navegador mais recente: {0} em {1}" -f $pc.navegador.ultimo_navegador, $pc.navegador.ultimo_uso)
    foreach ($m in @($corpo.monitores)) { if ($m) { Write-Host ("Monitor: {0} {1} {2}`" série {3} via {4}" -f $m.marca, $m.modelo, $m.polegadas, $m.serie, $m.conexao) } }
    Write-Host ("{0} programas instalados. Tudo o que seria enviado: {1}" -f @($pc.specs.programas).Count, $arq)
    return
  }
  $json = $corpo | ConvertTo-Json -Depth 8 -Compress
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $r = Invoke-RestMethod -Method Post -Uri ($script:cfg.url.TrimEnd('/') + '/functions/v1/inventario') -TimeoutSec 60 `
    -Headers @{ 'x-agente-token' = $script:cfg.token } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json))
  Escrever-Log ("Inventário enviado: {0} {1}{2}" -f $pc.hostname, $(if ($completo) { 'completo' } else { 'resumo' }), $(if ($corpo.Contains('monitores')) { ", $($r.monitores) monitor(es)" } else { $null }))
  try { Atualizar-Aviso-Toner $r.toner } catch { Escrever-Log "Aviso de toner na tela: $($_.Exception.Message)" }
  $novo = @{ completo_em = $estado.completo_em; ram_gb = $estado.ram_gb; hostname = $estado.hostname; monitores = $chavesMon }
  if ($completo) { $novo.completo_em = (Get-Date).ToString('o'); $novo.ram_gb = $pc.ram_gb; $novo.hostname = $pc.hostname }
  if ($completo -or $monMudou) { [IO.File]::WriteAllText($ARQ_ESTADO, ($novo | ConvertTo-Json)) }
}

# ============================== Aviso de toner na tela ==============================
# Nos computadores com "Aviso de toner na tela" ligado no AssisPrint, o servidor devolve no inventário as impressoras
# da empresa abaixo do limite. O agente (conta do sistema) grava a lista e a janela numa pasta que os usuários só leem
# e cria a tarefa "AssisPrint Aviso de toner", que abre a janela na sessão de quem está usando o computador às 10h e às 16h.
# "Avisar toner baixo agora" no AssisPrint abre a janela na próxima coleta. Chave desligada: tarefa e pasta são removidas.
$AVISO_PASTA = Join-Path $env:ProgramData 'AssisPrint-Aviso'
$AVISO_TAREFA = 'AssisPrint Aviso de toner'
$AVISO_URL = 'https://axioninfraestrutura-cyber.github.io/assistech-gestao-comercial/assisprint/#/inicio?pedir=toner'
function Atualizar-Aviso-Toner($t) {
  # schtasks escreve no stderr quando a tarefa não existe: com 'Stop' (padrão do agente) o PowerShell 5.1 trataria isso como erro
  $ErrorActionPreference = 'Continue'
  $arqEst = Join-Path $DADOS 'aviso-toner.json'
  $existe = (& schtasks.exe /Query /TN $AVISO_TAREFA 2>$null) -and $LASTEXITCODE -eq 0
  if (-not $t -or -not $t.ligado) {
    if ($existe) { & schtasks.exe /Delete /TN $AVISO_TAREFA /F 2>$null | Out-Null; Escrever-Log 'Aviso de toner na tela: desligado neste computador' }
    if (Test-Path $AVISO_PASTA) { Remove-Item $AVISO_PASTA -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path $arqEst) { Remove-Item $arqEst -Force -ErrorAction SilentlyContinue }
    return
  }
  # pasta: sistema e administradores alteram; usuários só leem e executam
  if (-not (Test-Path $AVISO_PASTA)) { New-Item -ItemType Directory -Path $AVISO_PASTA -Force | Out-Null }
  & icacls.exe $AVISO_PASTA /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' 2>$null | Out-Null
  $script = Join-Path $AVISO_PASTA 'aviso-toner.ps1'
  if (-not (Test-Path $script) -or [IO.File]::ReadAllText($script) -ne $AVISO_JANELA) { [IO.File]::WriteAllText($script, $AVISO_JANELA, (New-Object Text.UTF8Encoding $true)) }
  $logo = Join-Path $AVISO_PASTA 'logo-branco.png'
  if (-not (Test-Path $logo)) { [IO.File]::WriteAllBytes($logo, [Convert]::FromBase64String($AVISO_LOGO)) }
  $imps = @($t.impressoras | Where-Object { $_ })
  $dados = [ordered]@{ gerado_em = (Get-Date).ToString('o'); url = $AVISO_URL; impressoras = $imps }
  [IO.File]::WriteAllText((Join-Path $AVISO_PASTA 'aviso.json'), ($dados | ConvertTo-Json -Depth 6 -Compress))

  # tarefa para o grupo Usuários (roda na sessão de quem estiver usando o computador), às 10h e às 16h
  if (-not $existe) {
    $acao = "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
    $xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>AssisPrint: aviso de toner baixo na tela (10h e 16h). Criado pelo agente coletor da Assistech.</Description></RegistrationInfo>
  <Triggers>
    <CalendarTrigger><StartBoundary>2026-01-01T10:00:00</StartBoundary><Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>
    <CalendarTrigger><StartBoundary>2026-01-01T16:00:00</StartBoundary><Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>
  </Triggers>
  <Principals><Principal id="Author"><GroupId>S-1-5-32-545</GroupId><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>false</StartWhenAvailable><ExecutionTimeLimit>PT8H</ExecutionTimeLimit><Enabled>true</Enabled><Hidden>false</Hidden>
  </Settings>
  <Actions Context="Author"><Exec><Command>conhost.exe</Command><Arguments>$([Security.SecurityElement]::Escape($acao))</Arguments></Exec></Actions>
</Task>
"@
    $arqXml = Join-Path $env:TEMP 'assisprint-aviso-toner.xml'
    [IO.File]::WriteAllText($arqXml, $xml, [Text.Encoding]::Unicode)
    & schtasks.exe /Create /TN $AVISO_TAREFA /XML $arqXml /F 2>$null | Out-Null
    $rc = $LASTEXITCODE; Remove-Item $arqXml -Force -ErrorAction SilentlyContinue
    Escrever-Log $(if ($rc -eq 0) { 'Aviso de toner na tela: ligado neste computador (10h e 16h)' } else { "Aviso de toner na tela: não consegui criar a tarefa (código $rc)" })
  }

  # "Avisar toner baixo agora": abre a janela uma vez por disparo (só disparos das últimas 2 horas)
  $est = @{}; if (Test-Path $arqEst) { try { $est = Get-Content -Raw $arqEst | ConvertFrom-Json } catch { } }
  if ($t.disparo -and "$($t.disparo)" -ne "$($est.disparo)") {
    $recente = $false; try { $recente = ((Get-Date).ToUniversalTime() - ([datetime]$t.disparo).ToUniversalTime()).TotalHours -lt 2 } catch { }
    if ($recente -and $imps.Count) { & schtasks.exe /Run /TN $AVISO_TAREFA 2>$null | Out-Null; Escrever-Log "Aviso de toner na tela: aberto agora ($($imps.Count) impressora(s) abaixo do limite)" }
    [IO.File]::WriteAllText($arqEst, (@{ disparo = "$($t.disparo)" } | ConvertTo-Json -Compress))
  }
}
# janela (gravada em AssisPrint-Aviso\aviso-toner.ps1) e logo da Assistech
$AVISO_JANELA = @'
# AssisPrint - janela "Toner baixo" (roda na sessão de quem está usando o computador)
# Criada pelo agente nos computadores com "Aviso de toner na tela" ligado no AssisPrint.
# Lê aviso.json (impressoras da empresa abaixo do limite, gravado pelo agente a cada coleta) e mostra a janela no canto da tela.
param([int]$AdiarMinutos = 30, [string]$Captura)

$PASTA = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path $MyInvocation.MyCommand.Path }
$ARQ = Join-Path $PASTA 'aviso.json'
function Ler-Aviso {
  try { $a = Get-Content -Raw -Encoding UTF8 $ARQ | ConvertFrom-Json } catch { return $null }
  if (-not $a -or -not @($a.impressoras).Count) { return $null }
  if (((Get-Date) - [datetime]$a.gerado_em).TotalHours -gt 48) { return $null }   # agente parado: dados velhos não viram aviso
  return $a
}
$aviso = Ler-Aviso
if (-not $aviso) { return }

# uma janela por sessão
$novo = $false; $trava = New-Object Threading.Mutex($true, 'Local\AssisPrintAvisoToner', [ref]$novo)
if (-not $novo -and -not $Captura) { return }

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
$esc = { param($t) [Security.SecurityElement]::Escape([string]$t) }

$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Width="410" SizeToContent="Height" WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="False" ResizeMode="NoResize" ShowActivated="True" FontFamily="Montserrat, Segoe UI">
  <Border Margin="14" CornerRadius="18" Padding="0">
    <Border.Background>
      <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
        <GradientStop Color="#4A1FE0" Offset="0"/><GradientStop Color="#2A1A9A" Offset="0.55"/><GradientStop Color="#14125A" Offset="1"/>
      </LinearGradientBrush>
    </Border.Background>
    <Border.Effect><DropShadowEffect BlurRadius="24" ShadowDepth="6" Opacity="0.45" Color="#14125A"/></Border.Effect>
    <Grid x:Name="Corpo">
      <Rectangle RadiusX="18" RadiusY="18" IsHitTestVisible="False">
        <Rectangle.Fill><RadialGradientBrush Center="1,0" GradientOrigin="1,0" RadiusX="0.65" RadiusY="0.75">
          <GradientStop Color="#5500AEEF" Offset="0"/><GradientStop Color="#0000AEEF" Offset="1"/>
        </RadialGradientBrush></Rectangle.Fill>
      </Rectangle>
      <StackPanel Margin="20,16,20,18">
        <Grid>
          <Image x:Name="Logo" Height="22" HorizontalAlignment="Left" RenderOptions.BitmapScalingMode="HighQuality"/>
          <StackPanel Orientation="Horizontal" HorizontalAlignment="Right" VerticalAlignment="Center">
            <Border CornerRadius="8" Background="#26FFFFFF" Padding="8,2" Margin="0,0,8,0"><TextBlock Text="AssisPrint" Foreground="#9FE4FF" FontSize="11" FontWeight="Bold"/></Border>
            <Button x:Name="Fechar" Content="&#x2715;" Width="24" Height="24" Cursor="Hand" ToolTip="Dispensar">
              <Button.Template><ControlTemplate TargetType="Button">
                <Border x:Name="b" CornerRadius="12" Background="Transparent"><TextBlock Text="{TemplateBinding Content}" Foreground="#CCFFFFFF" FontSize="12" HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
                <ControlTemplate.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Background" Value="#33FFFFFF"/></Trigger></ControlTemplate.Triggers>
              </ControlTemplate></Button.Template>
            </Button>
          </StackPanel>
        </Grid>
        <StackPanel Orientation="Horizontal" Margin="0,16,0,0">
          <Border Width="44" Height="44" CornerRadius="12" Background="#26FFFFFF">
            <TextBlock Text="&#xE749;" FontFamily="Segoe Fluent Icons, Segoe MDL2 Assets" Foreground="White" FontSize="21" HorizontalAlignment="Center" VerticalAlignment="Center"/>
          </Border>
          <StackPanel Margin="12,0,0,0" VerticalAlignment="Center">
            <TextBlock x:Name="Titulo" Foreground="White" FontSize="19" FontWeight="Bold"/>
            <TextBlock x:Name="Subtitulo" Foreground="#D9FFFFFF" FontSize="12.5"/>
          </StackPanel>
        </StackPanel>
        <StackPanel x:Name="Lista" Margin="0,8,0,0"/>
        <TextBlock x:Name="Mais" Foreground="#D9FFFFFF" FontSize="11.5" Margin="2,8,0,0" Visibility="Collapsed"/>
        <Grid Margin="0,16,0,0">
          <Grid.ColumnDefinitions><ColumnDefinition/><ColumnDefinition Width="10"/><ColumnDefinition/></Grid.ColumnDefinitions>
          <Button x:Name="Solicitar" Grid.Column="0" Content="Solicitar toner" Height="38" Cursor="Hand">
            <Button.Template><ControlTemplate TargetType="Button">
              <Border x:Name="b" CornerRadius="10" Background="White"><TextBlock Text="{TemplateBinding Content}" Foreground="#4A1FE0" FontWeight="Bold" FontSize="13" HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
              <ControlTemplate.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Background" Value="#E6F7FF"/></Trigger></ControlTemplate.Triggers>
            </ControlTemplate></Button.Template>
          </Button>
          <Button x:Name="Adiar" Grid.Column="2" Height="38" Cursor="Hand">
            <Button.Template><ControlTemplate TargetType="Button">
              <Border x:Name="b" CornerRadius="10" Background="Transparent" BorderBrush="#80FFFFFF" BorderThickness="1"><TextBlock Text="{TemplateBinding Content}" Foreground="White" FontWeight="SemiBold" FontSize="12.5" HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
              <ControlTemplate.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Background" Value="#26FFFFFF"/></Trigger></ControlTemplate.Triggers>
            </ControlTemplate></Button.Template>
          </Button>
        </Grid>
        <TextBlock x:Name="Rodape" Foreground="#99FFFFFF" FontSize="10.5" Margin="0,12,0,0" HorizontalAlignment="Center"/>
      </StackPanel>
    </Grid>
  </Border>
</Window>
"@

$j = [Windows.Markup.XamlReader]::Parse($xaml)
$el = @{}; foreach ($n in 'Corpo', 'Logo', 'Fechar', 'Titulo', 'Subtitulo', 'Lista', 'Mais', 'Solicitar', 'Adiar', 'Rodape') { $el[$n] = $j.FindName($n) }
$logo = Join-Path $PASTA 'logo-branco.png'
if (Test-Path $logo) { $el.Logo.Source = New-Object Windows.Media.Imaging.BitmapImage ([Uri]$logo) }
$el.Adiar.Content = "Lembrar em $AdiarMinutos min"
$MAX = 3

# cartão de uma impressora: nome e setor, menor nível, barra e os toners abaixo do limite
function Cartao($i) {
  $pct = [int]$i.menor
  $nome = & $esc $i.nome; $setor = if ($i.setor) { & $esc (' · ' + $i.setor) } else { '' }
  $toners = (@($i.toners) | ForEach-Object { "$($_.nome) $([int]$_.pct)%" }) -join ' · '
  $largura = [Math]::Max(10, 296 * [Math]::Min(100, $pct) / 100)
  $x = @"
<Border xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" CornerRadius="12" Background="#1FFFFFFF" BorderBrush="#33FFFFFF" BorderThickness="1" Padding="14,11" Margin="0,8,0,0">
  <StackPanel>
    <Grid>
      <TextBlock Margin="0,0,46,0" TextTrimming="CharacterEllipsis" Foreground="White" FontSize="12.5"><Run FontWeight="SemiBold" Text="$nome"/><Run Foreground="#B3FFFFFF" Text="$setor"/></TextBlock>
      <TextBlock HorizontalAlignment="Right" Foreground="White" FontSize="12.5" FontWeight="Bold" Text="$pct%"/>
    </Grid>
    <Border CornerRadius="5" Height="10" Background="#33FFFFFF" Margin="0,8,0,6">
      <Border CornerRadius="5" HorizontalAlignment="Left" Width="$largura">
        <Border.Background><LinearGradientBrush StartPoint="0,0" EndPoint="1,0"><GradientStop Color="#FF5A7A" Offset="0"/><GradientStop Color="#FF2E63" Offset="1"/></LinearGradientBrush></Border.Background>
      </Border>
    </Border>
    <TextBlock Foreground="#CCFFFFFF" FontSize="11.5" TextTrimming="CharacterEllipsis" Text="$(& $esc $toners)"/>
  </StackPanel>
</Border>
"@
  return [Windows.Markup.XamlReader]::Parse($x)
}

function Preencher {
  $a = Ler-Aviso; if ($a) { $script:aviso = $a }
  $imps = @($script:aviso.impressoras)
  $el.Titulo.Text = if (@($imps | Where-Object { [int]$_.menor -le 0 }).Count) { 'Toner acabando' } else { 'Toner baixo' }
  $el.Subtitulo.Text = if ($imps.Count -eq 1) { 'Hora de solicitar um toner novo' } else { "$($imps.Count) impressoras precisam de toner" }
  $el.Lista.Children.Clear()
  $imps | Select-Object -First $MAX | ForEach-Object { [void]$el.Lista.Children.Add((Cartao $_)) }
  if ($imps.Count -gt $MAX) { $r = $imps.Count - $MAX; $el.Mais.Text = "+ $r outra$(if ($r -gt 1) { 's' }) impressora$(if ($r -gt 1) { 's' }) com toner baixo no AssisPrint"; $el.Mais.Visibility = 'Visible' }
  else { $el.Mais.Visibility = 'Collapsed' }
  $el.Rodape.Text = "Lembrete das $(Get-Date -Format 'HH:mm') · Assistech Outsourcing de Impressão"
}
function Recortar { $el.Corpo.Clip = New-Object Windows.Media.RectangleGeometry ((New-Object Windows.Rect 0, 0, $el.Corpo.ActualWidth, $el.Corpo.ActualHeight)), 18, 18 }

function Mostrar {
  Preencher
  $j.Opacity = 0; $j.Show(); $j.UpdateLayout(); Recortar
  $area = [Windows.SystemParameters]::WorkArea
  $j.Left = $area.Right - $j.ActualWidth
  $fim = $area.Bottom - $j.ActualHeight
  $j.Top = $fim + 40
  $dur = New-Object Windows.Duration ([TimeSpan]::FromMilliseconds(420))
  $ease = New-Object Windows.Media.Animation.CubicEase; $ease.EasingMode = 'EaseOut'
  $sobe = New-Object Windows.Media.Animation.DoubleAnimation ($fim + 40), $fim, $dur; $sobe.EasingFunction = $ease
  $j.BeginAnimation([Windows.Window]::TopProperty, $sobe)
  $j.BeginAnimation([Windows.Window]::OpacityProperty, (New-Object Windows.Media.Animation.DoubleAnimation 0, 1, $dur))
  $som = Join-Path $env:WINDIR 'Media\Windows Notify Calendar.wav'
  if (Test-Path $som) { try { (New-Object Media.SoundPlayer $som).Play() } catch { } }
}

if ($Captura) {   # gera uma imagem da janela (para conferir o visual) e sai
  Preencher; $j.Left = -3000; $j.Show(); $j.UpdateLayout(); Recortar
  $bmp = New-Object Windows.Media.Imaging.RenderTargetBitmap ([int]($j.ActualWidth * 2)), ([int]($j.ActualHeight * 2)), 192, 192, ([Windows.Media.PixelFormats]::Pbgra32)
  $bmp.Render($j.Content); $enc = New-Object Windows.Media.Imaging.PngBitmapEncoder; $enc.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bmp))
  $fs = [IO.File]::Create($Captura); $enc.Save($fs); $fs.Close(); $j.Close(); return
}

$app = New-Object Windows.Application
$app.ShutdownMode = 'OnExplicitShutdown'
$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMinutes($AdiarMinutos)
$timer.Add_Tick({ $timer.Stop(); if (Ler-Aviso) { Mostrar } else { $app.Shutdown() } })
$el.Fechar.Add_Click({ $app.Shutdown() })
$el.Solicitar.Add_Click({ Start-Process ([string]$script:aviso.url); $app.Shutdown() })
$el.Adiar.Add_Click({ $j.Hide(); $timer.Start() })
$j.Add_Closing({ param($s, $e) $app.Shutdown() })
Mostrar
[void]$app.Run()
'@
$AVISO_LOGO = 'iVBORw0KGgoAAAANSUhEUgAAAUoAAAA2CAYAAAChvtALAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAutSURBVHhe7Z176IbJFMdXNpfNH65J65ayIpG0bIgQSdjIutRuseUP2nb9J7QlhESUP/iHpZWUSyHk+g8J2V0rsblEuRQtyV0uR9+aw3m/c+b23H7v+/zOqU+/fmdmzpmZd97zzvM8M/NcICIXBEEQBGUyRRAEQXBIpgiCIAgOyRRBEATBIZkiCIIgOCRTBEFwLnikiFwtIm8TkU+JyE0i8lMR+YOIvNrJf67JFEEQ7JK7ichVIvJJEfmd/F9+LyLfEJEPisjrReRyp+y5J1MEQbArLhGRD4jIn1Ng/IeIfE5ErkmzSs4/l5eIyJs7eaOIPNyxcXRkiiAIdsG9ReQGEflXCpC/SJfU93LyLsXDzEy1V77p2Dk6MkUQBCfPU0Tk1ykQ4TL7lSJyRyff0txXRP5DgbBHLnZsHRWZIgiCk+YF6fIa8vUzCEKYIY7Kqxw7R0WmCILgZHmMiPw1BZ/PisidnDxrcz0FwR75vGPnqMgUQRCcJHcQke+lwPN9EbnIybMFj6Ig2CN/S0/l2dbRkCk6wZMtFiwzeLyTtxeU/SobHZBe/1v5YR/oM87D3DM9oZwjrcuYZ3GBidJqjzdGRqRlX0F7b+bCHYLPEf3N9mpt4PQaKvCDPuf0pbF17Rmfa4L1mKPyQsfO0ZApOsDgwofvyc+c/L2g7FzBOjC2y2zlhwNlT5m5QRICv2zXgnosIWv72aK/WgGM28DpNaz0tGUuuHyFfNFJ25r3UPt75EbHztGQKTrgwcPSmtF4LDXLaQ3IrfyAKYFyCVk7gKms7afVX3PtQ/YUKHWd5CuctK15OrW/R25Ptw/Y1lGQKRo81JlNIjBa6bmkYXhAviPpRhkd+Gv5AaOBEpdLVj7h+O2h9UOFunMZhWdo+J/z9PpBHivwOwLGGttUkMYypb9qPrw2cHoNK7DD6UuCNZMquEfI6VuDpUgcJ3rkyY6toyBTNOAvkg4ADFJP38ucATnCVn7AaKBEcLDSE4yXZsk6rNnXbLvVt1NhPyP3/qysVT/lAcbXPZz0s+Cjpk698k7HzlGQKSrwjMfOHPkXHmmtX2sLD0jcnEegYbyb9tAjgPf428oPGA2U3L+4l8r1UlhQX/xYzQlsYM1Aif9rtGaoNducvhTsB+OaP4sSVlqf/VzuanxtvW6yxEtNnXrlNsfOUZApKrQ+fFzGWkFQYRslOEhMkZ5L/q38gFZ/eUy5XGGZE9zWDJQtQX+xjRJsm9OXgv1MlZ7Pfi4/T76e6aSdBXcXkX9SP/QItkGyrTMnUxTgL5D3dNt7Gj5yqcKX9VOkZ0Bu5WdKoOT7vVMEM0u22wt/zhEol5Gez34uH0q+XuuknRVfoX7okdc4dqawaMDNFAV4SQ0GNT58hi9ZRwY/QKCAHXzZ+VLGg/31Dsgt/KDcaBmA4IS8COhcjxJW8D/b7GXNQMljhZlz6d0zw58C+5kqvZ/9HDCThHzLSVuLtyafpaU9OIRjVL7m2JkCjo1D/RZ5kp4pHObOcuZ82VrwF3utATnFDwewnjJTsXKsgZLT58BjcuQ2zwhT28Dl1vzsFQQEndCscXwaA3+/Sf7+XthZ82DTB73y74VOOHpuuvT/zBK7lDIF4V1Oj4p3mc5g4PMsqYfRmd5WfgDKjZTRHUNTsIL/2XYvawZK2Bqh9tDMG5elB3M1WreGuA2cXgL1s9L67Jfi5ckfnjhz2tI8idp4hZMH6LbKEXmZY2cKWM/5RxH5tojcx0nvJlMQPFAwuKBrwYGldVnFfqZKa0Bu5QdwAGuV4SA1VU71HiVLq7/m2oe02sc+OL2GlVZblkL3e+Oos8c66UuCpTxWPuzkAW+hfD2CU9jZzlSekF5v8YM5wTJTGLzF5bVfeQt/4VpPinlATpGWjy39gNFAucQTeUjry1+DP7c5tub2dau/AK+0GJVW+7gNnF7DSk9bluLSdFjvLSJyoZO+FD+mNuLcS+/My8soX4/8SUTu7NiayqNT/RAssTif05tkCoN9Oozg0JoVMjyIa4MFgYdnob2CumEW1bqM2tIP4AMVau1X5jyRR2DuPUiiBPrHPrhrBZIaKMs/tL2Ccr39DD+84aFHMA7YFoP+tG3g9BoqKN87wVgKPeoMDzM4bQlwD9QTHBjMeYEeIjwiz3bszAF1wzmdeD/Q8PFzmSIIgpMHMzs8xMCDERzky+lzKZ05+S4nL3g/Z+yQ9zl25oJ7n5Dhe7iZIgiCXYCn0N8Vkb+ky3FOn8N3KKip/MTJC57HGTvkl46dJXhvsn+tk1YkUwRBsBuwBxxnQ+L+HO7TcfoU7k8BjcV7q+JdzOlGI7LGAyksFfpROgneq6tLpgiCYFcsHSwxE6vJ65wy4NOcsUPe5NhZgqcl+3inEKe5ZIogCHYHZoG3pmBZeuDSy5cpmLHgYQmXATgnc1Tw5J7tLAXebQ653EnLyBRBEOwS3LPE6efYRXOlk95Dz0EXeIDkrVeEDmmjghkx21oC/GBAelY/RKAMgnMEnoa/Oy1Iv8RJb3EVBbGSlE5Zx2xzVIYeugyCh08QvL2S0w7IFEEQ7J4Xi8jVjr7FxymIlQT3I7kswP3LUfmCY2cpdK13aVnT/8gU5wAsqsbieYu3IBg6b5E9FiFzfiyOZpsl26W83gJrrYPF2xWEOnF5lPUWoEPHNksLy72+Atwm2PR8ee3C/17eXl8eXp96PoDX/l4/XKbkS+vD5Y+J0VN1sFMGO2Z6BEuScJgw23gEZ+wQLBL3DtxYAt0UcpOTdkCm2Dn4MvCRcRDsnuBgob82/AVCeT6tprbbx35hvG2hKnx4SGlnC/LZOukBEVwn+IV49feE94iX+grCQQD5eGsnykOgt7uSUE9ua80XPgeb16O0o4nbBEp+uE0M77Sywu3R+nAAPWVwGs+IlB6S6OXuiLzIsbMEuOSGILBz2gGZYufo3l2dFQL8+iPQ8U1dHexeoOGghAChtiD6ygguq8EL6aiLhfNiS6Ju5VNbGjxt8NCAxHWqBUpbP6D70m1er6+8NqlNLq/10jQNll6gtL7QRtsv/APmoTZtHa1Nmxf5+HAXr00ealvHhn42PMvX9FbwPSVKP0YlucGxAXCZOyqlAzfmghexqXDaAZli55SCn/flLeX1AqWiwaGWXprR4MvLfrhOqrf2Sz5rgRLBVu3r/zwjLLXfoxYoUQ8NWpjhtfqav5DcLg/PpvVv9V7/97TR0uqbvQVKe/ZkryA/2wG6hnFESgduzOUZyT6exnPaAZli59gZnd5fwpcYQYIDlV56I6/Fu8xVSkHLpvNMEnhBUX0h3dYVgr+aTy+9MSO29fRmiYADpQZJnrmpL9tXimeTfXGg0n5W37a8/Vy0TzTYlPrSgjywaeuoB2Vwu5CPZ5Rem2po3UplNH0vgfJxqT2jgnJsCwEPgW9U+F73EuiedSzI57QDMsU5wDtpBkGGBz3+9+49ekFFKd0vVGr3uWzwq/n37rtpEGLx8iJQ2PppQPTyen0F4QCg9awFSqC3DjhQ1nxxv3jwSVUQ/ZHhvN6MEsJtqlG6f83pIzaPmaeafhoRlGNbgM+ybAkC6/0cO3PBInwI3jfEaQdkinMCBriF02t5+X4Ug/RaHrbXqkNvPr1P2srr1a+Wn216+dQ36z2d59/mZzhPCS5X8uH104gfpVWmlX5qPCjtve4Fr4FgGxbsFnpIJ9grzuXn8nwTiJu7lTJFEATBzsEuoV+lIPklJz0jUwRBEOwYbMPUY+JwSf9AJ09GpgiCINgpWPCO10FA8B4dvE+H87hkiiAIgp2BnT1vSGdQQm4bfaVvpgiCINgJeACFAKnLkbAD5+2F7ZVVMkUQBMGJgjWaT0zLwnBSEU5JgtyelmxNegMjyBRBEARHDF5/+5y0Jvm69KbJj6X3meulNQTrZW9MeWe/tjdTBEEQHCF4xax9myPeXf5bEflheqXDR9JOmyvWOOw3UwRBEASHZIogCILgkEwRBEEQHJIpgiAIgkP+CxbMib9a8VLbAAAAAElFTkSuQmCC'

# ============================== Atualização automática ==============================
# Uma vez por hora o agente pergunta ao AssisPrint (função agente-pacote, só com o token deste computador) se há
# versão nova. O pacote vem criptografado (AES-256) e assinado com a chave privada da Assistech, que não fica em
# lugar nenhum da internet: assinatura errada, versão mais antiga ou código com erro = recusado.
# A liberação aos poucos (percentual) é decidida no servidor. Só o agente que roda pelo AssisPrint-Agente.exe
# (que entrega a chave do pacote em $AP_CHAVE) se atualiza; as instalações antigas precisam do .exe novo.
$CHAVE_PUBLICA = '<RSAKeyValue><Modulus>6FdcxOvOOx2Fx1akHIrQUslC8Fy9mbpeCt5CxY5MyJ6gfmfz6YCEOhKMFGmD8bT5PNExNg3BDNZoGMysQ3We99lcwqzlXBZ2K96ZirSl2dYovkpUkv6KuJWDqEDWowMBZXsluU8hlyjXGuzRH5kwyJhNAeHawjkdOF3N74eLqjyISo71Jc8r80p07j00SnUSYwNtPBc7lmYF3K1i9Tcrsh9FrvIaeoL0aVw7iOEoV1BehkSSm4FZMilANBtDY6++1pRqtSdkI+lM7tc4FCiKBr29wKA9GxCGjaliT1LuJmBMoCnr3sLoO9pdqxgSsMNCRv5HOLguYe5ytUyyi0YrlbdYHCSgZux9To+A30abRGu2uHICiOh+PgVfS07pdt+aNAFtWRtVQH4DVWc+rxdCkMgNKUgAqJOcbtDJHXr3ARdRg6MmNogUjvStDemrwD51xPv6s1j/FZd0KiycBlx6DoYpNc6HvNuKVHgEPh74Sp9g7rBukGA+PYYmDOVCgnUR</Modulus><Exponent>AQAB</Exponent></RSAKeyValue>'
function Abrir-Pacote([byte[]]$cifra) {
  $aes = [Security.Cryptography.Aes]::Create(); $aes.Key = [Convert]::FromBase64String($AP_CHAVE)
  $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'; $iv = New-Object byte[] 16; [Array]::Copy($cifra, 0, $iv, 0, 16); $aes.IV = $iv
  $claro = $aes.CreateDecryptor().TransformFinalBlock($cifra, 16, $cifra.Length - 16)
  return [Text.Encoding]::UTF8.GetString($claro).TrimStart([char]0xFEFF)
}
# ---- progresso da atualização (o app mostra numa barra quando o técnico clica em "Atualizar agora") ----
$script:mostrarProgresso = $false; $script:versaoNova = $null
function Progresso([int]$pct, [string]$texto, [string]$estado = 'andando') {
  if (-not $script:mostrarProgresso) { return }
  if ($script:progressoErro) { return }   # o erro fica na tela até o fim
  if ($estado -eq 'erro') { $script:progressoErro = $true }
  try {
    $pp = Join-Path $env:ProgramData 'AssisPrint-Painel'
    if (-not (Test-Path $pp)) { New-Item -ItemType Directory -Path $pp -Force | Out-Null }
    $o = [ordered]@{ pct = $pct; texto = $texto; estado = $estado; de = $VERSAO; versao = $script:versaoNova; em = (Get-Date).ToString('o') }
    [IO.File]::WriteAllText((Join-Path $pp 'atualizando.json'), ($o | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
  } catch { }
}

# ---- o app (AssisPrint.exe) e o programa (AssisPrint-Agente.exe) vêm dentro do pacote assinado ----
# O publicar-atualizacao.ps1 junta os dois ao fim do código, num comentário "<# AP-ARQUIVOS nome|sha256|base64 #>".
# Arquivo em uso: o Windows deixa renomear, então o antigo vira "*.antigo-N" (apagado na coleta seguinte) e o novo
# entra no lugar. O app aberto percebe a versão nova e se reabre sozinho.
function Arquivos-Do-Pacote([string]$codigo) {
  $l = @{}
  # LastIndexOf: o bloco fica no fim do pacote (o texto do agente também cita a marca, nos comentários)
  $i = $codigo.LastIndexOf("`n<# AP-ARQUIVOS"); if ($i -lt 0) { return $l }
  $f = $codigo.IndexOf('#>', $i); if ($f -lt 0) { return $l }
  foreach ($linha in ($codigo.Substring($i, $f - $i) -split "`n")) {
    $p = $linha.Trim().Split('|'); if ($p.Count -eq 3 -and $p[0] -match '^[\w.-]+\.exe$') { $l[$p[0]] = @{ sha = $p[1]; dados = $p[2] } }
  }
  return $l
}
function Codigo-Instalado {
  $p = Get-Content -Raw -Encoding UTF8 (Join-Path $PASTA 'agente.dat') | ConvertFrom-Json
  return Abrir-Pacote ([Convert]::FromBase64String([string]$p.dados))
}
function Versao-Arquivo([string]$p) { try { return [version](Get-Item $p -ErrorAction Stop).VersionInfo.FileVersion } catch { return $null } }
function Atualizar-Programas([string]$codigo, [string]$versao) {
  if (-not $AP_CHAVE -or -not (Test-Path (Join-Path $PASTA 'AssisPrint-Agente.exe'))) { return }
  foreach ($velho in @(Get-ChildItem $PASTA -Recurse -Filter '*.antigo-*' -ErrorAction SilentlyContinue)) { Remove-Item $velho.FullName -Force -ErrorAction SilentlyContinue }
  $alvo = [version]"$versao.0"
  $lista = @(
    @{ nome = 'AssisPrint-Agente.exe'; destino = (Join-Path $PASTA 'AssisPrint-Agente.exe'); texto = 'o programa do agente' },
    @{ nome = 'AssisPrint.exe'; destino = (Join-Path $PASTA 'Painel\AssisPrint.exe'); texto = 'o app AssisPrint Agente' })
  $faltam = @($lista | Where-Object { $v = Versao-Arquivo $_.destino; -not $v -or $v -lt $alvo })
  if (-not $faltam.Count) { return }
  if (-not $codigo) { $codigo = Codigo-Instalado }
  $arqs = Arquivos-Do-Pacote $codigo
  if (-not $arqs.Count) { Escrever-Log "Atualização: o pacote $versao não traz o app e o programa; ficam os atuais"; return }
  $feitos = 0
  foreach ($p in $faltam) {
    $a = $arqs[$p.nome]; if (-not $a) { continue }   # pacote sem os programas (até a 1.15.1)
    Progresso (60 + 15 * $feitos) "Atualizando $($p.texto)"
    $b = [Convert]::FromBase64String($a.dados)
    $sha = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($b) | ForEach-Object { $_.ToString('x2') })
    if ($sha -ne $a.sha) { Escrever-Log "Atualização: $($p.nome) não confere no pacote; mantido o atual"; continue }
    $dir = Split-Path $p.destino -Parent; $novoApp = -not (Test-Path $p.destino)
    if (-not (Test-Path $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
      # a pasta do programa é só de administradores; a do app abre para todos (ele só lê o resumo das coletas)
      $ErrorActionPreference = 'Continue'; try { & icacls.exe $dir /grant '*S-1-5-32-545:(OI)(CI)RX' 2>$null | Out-Null } catch { } finally { $ErrorActionPreference = 'Stop' }
    }
    $tmp = "$($p.destino).novo"
    [IO.File]::WriteAllBytes($tmp, $b)
    $antigo = $null
    if (Test-Path $p.destino) { $antigo = "$(Split-Path $p.destino -Leaf).antigo-$((Get-Date).Ticks)"; Rename-Item $p.destino $antigo -Force }
    try { Move-Item $tmp $p.destino -Force }
    catch { if ($antigo) { Rename-Item (Join-Path $dir $antigo) (Split-Path $p.destino -Leaf) -Force }; throw }
    $feitos++
    Escrever-Log "Atualização: $($p.nome) passou para a versão $versao"
    if ($novoApp -and $p.nome -eq 'AssisPrint.exe') {
      # instalação antiga, sem o app: cria o atalho no menu Iniciar (aparece na pesquisa do Windows)
      try {
        $sh = New-Object -ComObject WScript.Shell
        $lnk = $sh.CreateShortcut((Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'AssisPrint Agente.lnk'))
        $lnk.TargetPath = $p.destino; $lnk.WorkingDirectory = $dir; $lnk.IconLocation = "$($p.destino),0"; $lnk.Description = 'Veja se o agente do AssisPrint está rodando e enviando'; $lnk.Save()
      } catch { }
    }
  }
  if ($feitos) { try { Set-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AssisPrintAgente' -Name DisplayVersion -Value $versao -ErrorAction Stop } catch { } }
}

function Verificar-Atualizacao([switch]$Agora) {
  # devolve $true quando instalou uma versão nova
  if (-not $AP_CHAVE) { Progresso 100 'Esta instalação não se atualiza sozinha: rode o instalador novo do agente.' 'erro'; return $false }
  $arqEst = Join-Path $DADOS 'atualizacao.json'
  $est = $null; if (Test-Path $arqEst) { try { $est = Get-Content -Raw $arqEst | ConvertFrom-Json } catch { } }
  if (-not $Agora -and $est -and $est.conferido_em) { try { if (((Get-Date) - [datetime]$est.conferido_em).TotalMinutes -lt 55) { return $false } } catch { } }
  Progresso 10 'Perguntando ao AssisPrint se há versão nova'
  [IO.File]::WriteAllText($arqEst, (@{ conferido_em = (Get-Date).ToString('o') } | ConvertTo-Json))
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $corpo = @{ acao = 'consultar'; versao = $VERSAO; maquina_id = (Id-Maquina) } | ConvertTo-Json -Compress
  $r = Invoke-RestMethod -Method Post -Uri ($script:cfg.url.TrimEnd('/') + '/functions/v1/agente-pacote') -TimeoutSec 60 `
    -Headers @{ 'x-agente-token' = $script:cfg.token } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpo))
  [IO.File]::WriteAllText($arqEst, (@{ conferido_em = (Get-Date).ToString('o'); versao_publicada = $(if ($r.versao) { [string]$r.versao } else { $VERSAO }) } | ConvertTo-Json))
  if ($r.nada -or -not $r.versao -or [version]$r.versao -le [version]$VERSAO) { return $false }
  $script:versaoNova = [string]$r.versao
  Progresso 30 "Versão $($r.versao) recebida: conferindo a assinatura da Assistech"
  $dados = [Convert]::FromBase64String($r.dados)
  $sha = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($dados) | ForEach-Object { $_.ToString('x2') })
  if ($sha -ne $r.sha256) { Escrever-Log "Atualização $($r.versao) recusada: pacote corrompido"; Progresso 100 'O pacote veio corrompido. Tente de novo.' 'erro'; return $false }
  $rsa = New-Object Security.Cryptography.RSACryptoServiceProvider; $rsa.FromXmlString($CHAVE_PUBLICA)
  $manifesto = [Text.Encoding]::UTF8.GetBytes("AssisPrint-Agente|$($r.versao)|$($r.percentual)|$($r.sha256)")
  if (-not $rsa.VerifyData($manifesto, 'SHA256', [Convert]::FromBase64String($r.assinatura))) { Escrever-Log "Atualização $($r.versao) recusada: assinatura inválida"; Progresso 100 'A versão recebida não tem a assinatura da Assistech: recusada.' 'erro'; return $false }
  $codigo = Abrir-Pacote $dados
  # a versão escrita dentro do pacote assinado tem que ser a anunciada (impede voltar para uma versão antiga)
  if ($codigo -notmatch ("\`$VERSAO = '" + [regex]::Escape([string]$r.versao) + "'")) { Escrever-Log "Atualização $($r.versao) recusada: versão não confere"; Progresso 100 'A versão recebida não confere: recusada.' 'erro'; return $false }
  $erros = $null; [void][Management.Automation.Language.Parser]::ParseInput($codigo, [ref]$null, [ref]$erros)
  if ($erros.Count) { Escrever-Log "Atualização $($r.versao) recusada: código com erro"; Progresso 100 'A versão recebida tem erro: recusada.' 'erro'; return $false }
  Progresso 45 "Instalando o agente $($r.versao)"
  $atual = Join-Path $PASTA 'agente.dat'; $novo = Join-Path $PASTA 'agente.novo.dat'
  # guarda o pacote com a assinatura: o AssisPrint-Agente.exe confere tudo de novo a cada execução
  $pacote = [ordered]@{ versao = [string]$r.versao; percentual = [int]$r.percentual; sha256 = [string]$r.sha256; dados = [string]$r.dados; assinatura = [string]$r.assinatura }
  [IO.File]::WriteAllText($novo, ($pacote | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
  if (Test-Path $atual) { Copy-Item $atual (Join-Path $PASTA 'agente.anterior.dat') -Force }
  Move-Item $novo $atual -Force
  Escrever-Log "Agente atualizado de $VERSAO para $($r.versao). A nova versão roda na próxima coleta."
  # o app e o programa vêm no mesmo pacote: trocados agora
  try { Atualizar-Programas $codigo ([string]$r.versao) } catch { Escrever-Log "Atualização: não consegui trocar o app ou o programa ($($_.Exception.Message)); tento na próxima coleta" }
  return $true
}

# ============================== Auditech (auditoria de impressões) ==============================
# Só no computador marcado no instalador ("auditech": true no config.json), normalmente o servidor de impressão.
# Lê o registro de impressão do Windows (PrintService/Operational): evento 307 = documento impresso (usuário, computador,
# impressora, porta, páginas) e 805 = cópias e cor do trabalho. NÃO lê nem copia o conteúdo dos documentos.
$LOG_IMPRESSAO = 'Microsoft-Windows-PrintService/Operational'
function Numero-Ou-Nulo($v) { $n = 0L; if ([long]::TryParse([string]$v, [ref]$n)) { return $n }; return $null }
function Ligar-Log-Impressao {
  # o Windows vem com este registro desligado; 50 MB guardam semanas de impressões de um servidor movimentado
  $l = Get-WinEvent -ListLog $LOG_IMPRESSAO -ErrorAction Stop
  if (-not $l.IsEnabled -or $l.MaximumSizeInBytes -lt 50MB) {
    $l.IsEnabled = $true; if ($l.MaximumSizeInBytes -lt 50MB) { $l.MaximumSizeInBytes = 50MB }; $l.SaveChanges()
    Escrever-Log 'Auditech: registro de impressão do Windows ligado (as impressões passam a ser registradas a partir de agora)'
  }
}
function Campos-Evento($e) {
  # campos do evento pelo nome (UserData/DocumentPrinted: Param1..Param8; UserData/RenderJobDiag: JobId, Copies...)
  $x = [xml]$e.ToXml(); $d = @{}
  $no = $x.Event.UserData
  if ($no -and $no.FirstChild) { foreach ($c in $no.FirstChild.ChildNodes) { $d[$c.LocalName] = $c.InnerText } }
  return $d
}
function Postar-Auditech($lista) {
  $corpo = [ordered]@{ acao = 'auditech'; maquina = $env:COMPUTERNAME; maquina_id = (Id-Maquina); versao = $VERSAO; trabalhos = @($lista) } | ConvertTo-Json -Depth 5 -Compress
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  return Invoke-RestMethod -Method Post -Uri ($script:cfg.url.TrimEnd('/') + '/functions/v1/coleta') -TimeoutSec 120 `
    -Headers @{ 'x-agente-token' = $script:cfg.token } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpo))
}
function Enviar-Auditech {
  # nome da conta "sistema" no idioma do Windows (SISTEMA, SYSTEM...)
  $script:contaSistema = @('SYSTEM', 'SISTEMA'); try { $script:contaSistema += (New-Object Security.Principal.SecurityIdentifier 'S-1-5-18').Translate([Security.Principal.NTAccount]).Value.Split('\')[-1] } catch { }
  Ligar-Log-Impressao
  $arq = Join-Path $DADOS 'auditech.json'
  $ultimo = 0L
  if (Test-Path $arq) { try { $ultimo = [long](Get-Content -Raw $arq | ConvertFrom-Json).ultimo } catch { $ultimo = 0L } }
  $recente = Get-WinEvent -LogName $LOG_IMPRESSAO -MaxEvents 1 -ErrorAction SilentlyContinue
  if (-not $recente) { [void](Postar-Auditech @()); return }   # nada impresso ainda: só avisa que o Auditech está ativo
  if ($recente.RecordId -lt $ultimo) { $ultimo = 0L; Escrever-Log 'Auditech: o registro de impressão foi apagado; lendo de novo desde o início' }
  $evs = @(Get-WinEvent -LogName $LOG_IMPRESSAO -FilterXPath "*[System[(EventID=307 or EventID=805) and EventRecordID>$ultimo]]" -ErrorAction SilentlyContinue | Sort-Object RecordId)
  $lista = New-Object System.Collections.ArrayList; $copias = @{}; $cores = @{}; $ate = $ultimo; $contado = $null
  foreach ($e in $evs) {
    $d = Campos-Evento $e
    if ($e.Id -eq 805) {
      # cópias: o 805 (preparo do trabalho) vem antes do 307 (impresso) do mesmo trabalho
      $c = Numero-Ou-Nulo $d['Copies']; if ($d['JobId'] -and $c) { $copias[[string]$d['JobId']] = $c }
      # Color (DEVMODE): 1 = preto e branco, 2 = colorido
      if ($d['JobId'] -and $d['Color']) { $cores[[string]$d['JobId']] = ([string]$d['Color'] -eq '2') }
      $ate = $e.RecordId; continue
    }
    if ($lista.Count -ge 2000) { break }   # o resto vai na próxima coleta
    # conversão da cópia dos documentos em PDF (feita pelo próprio agente, como sistema): não é impressão de ninguém
    if ([string]$d['Param5'] -eq 'Microsoft Print to PDF' -and $script:contaSistema -contains ([string]$d['Param3']).Split('\')[-1]) { $ate = $e.RecordId; continue }
    $job = [string]$d['Param1']; $cop = 1
    if ($copias.ContainsKey($job)) { $cop = $copias[$job]; $copias.Remove($job) }
    $cor = $null; if ($cores.ContainsKey($job)) { $cor = $cores[$job]; $cores.Remove($job) }
    [void]$lista.Add([ordered]@{
      registro = $e.RecordId; trabalho = (Numero-Ou-Nulo $job); em = $e.TimeCreated.ToUniversalTime().ToString('o')
      documento = $d['Param2']; usuario = $d['Param3']; computador = $d['Param4']; impressora = $d['Param5']; porta = $d['Param6']
      bytes = (Numero-Ou-Nulo $d['Param7']); paginas = (Numero-Ou-Nulo $d['Param8']); copias = $cop; cor = $cor })
    $ate = $e.RecordId; $contado = $e.TimeCreated.ToUniversalTime().ToString('o')
  }
  $r = Postar-Auditech $lista.ToArray()
  if (-not $r.ok) { throw "o AssisPrint recusou as impressões: $($r.erro)" }
  # contado_ate: última impressão já enviada (as cotas descontam no servidor só o que veio depois)
  if (-not $contado -and (Test-Path $arq)) { try { $contado = (Get-Content -Raw $arq | ConvertFrom-Json).contado_ate } catch { } }
  [IO.File]::WriteAllText($arq, (@{ ultimo = $ate; em = (Get-Date).ToString('o'); contado_ate = $contado } | ConvertTo-Json -Compress))
  if ($lista.Count) { Escrever-Log "Auditech: $($lista.Count) impressão(ões) enviada(s), $($r.gravadas) nova(s)" }
}


# ============================== Fila central (computadores sem Auditech) ==============================
# Ligada no AssisPrint, o computador passa a imprimir pela fila do servidor de impressão (onde ficam a auditoria, as cotas e as
# cópias): liga na fila do servidor para todos os usuários, tira a impressora direta do mesmo IP (guardando como era) e passa a
# impressora padrão de quem usava a direta. Desligada (ou fora da lista), desfaz: volta a impressora direta e tira a ligação.
$CONEXOES_REG = 'HKLM:\SYSTEM\CurrentControlSet\Control\Print\Connections'
function Conexao-Existe([string]$srv, [string]$share) { return Test-Path (Join-Path $CONEXOES_REG ",,$srv,$share") }
function Padrao-Dos-Usuarios([string[]]$de, [string]$para) {
  # impressora padrão de cada usuário com sessão aberta (a dos demais é trocada quando entrarem, na próxima coleta)
  foreach ($h in @(Get-ChildItem 'Registry::HKEY_USERS' -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^S-1-5-21-[\d-]+$' })) {
    $k = "Registry::HKEY_USERS\$($h.PSChildName)\Software\Microsoft\Windows NT\CurrentVersion\Windows"
    try { $atual = (Get-ItemProperty $k -Name Device -ErrorAction Stop).Device } catch { continue }
    $nome = ($atual -split ',')[0]
    if ($de -contains $nome) { Set-ItemProperty $k -Name Device -Value "$para,winspool,Ne00:"; Set-ItemProperty $k -Name LegacyDefaultPrinterMode -Value 1 -Type DWord
      Escrever-Log "Fila central: impressora padrão de um usuário passou de $nome para $para" }
  }
}
function Sincronizar-Fila {
  $arq = Join-Path $DADOS 'fila-central.json'
  $est = $null; if (Test-Path $arq) { try { $est = Get-Content -Raw $arq -ErrorAction Stop | ConvertFrom-Json } catch { } }
  if (-not $est) { $est = [pscustomobject]@{ servidor = $null; conexoes = @(); removidas = @(); rpc_antes = $null; firewall = @(); erro = $null } }
  $relatorio = { [ordered]@{ ligado = [bool](@($est.conexoes).Count); servidor = $est.servidor; conexoes = @($est.conexoes); removidas = @(@($est.removidas) | ForEach-Object { $_.nome })
    erro = $est.erro; aviso = $null -ne $est.rpc_antes } }
  $chamar = { param($estado) [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $c = [ordered]@{ acao = 'fila'; maquina = $env:COMPUTERNAME; maquina_id = (Id-Maquina); versao = $VERSAO; estado = $estado } | ConvertTo-Json -Depth 5 -Compress
    Invoke-RestMethod -Method Post -Uri ($script:cfg.url.TrimEnd('/') + '/functions/v1/coleta') -TimeoutSec 30 -Headers @{ 'x-agente-token' = $script:cfg.token } `
      -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($c)) }
  $r = & $chamar (& $relatorio)
  if (-not $r.ok) { throw "o AssisPrint recusou: $($r.erro)" }
  if (-not $Testar) { Sincronizar-Avisos $r.recusas }
  # impressoras do servidor que o técnico pode instalar pelo app (tela Impressoras)
  try { [IO.File]::WriteAllText((Join-Path $DADOS 'fila-disponiveis.json'), (@{ em = (Get-Date).ToString('o'); servidor = $r.disponiveis.servidor; filas = @($r.disponiveis.filas) } | ConvertTo-Json -Depth 4 -Compress)) } catch { }
  # instaladas pelo app: a fila central automática nunca tira
  $doApp = @(); $app = Ler-JsonSeguro (Join-Path $DADOS 'impressoras-app.json'); if ($app) { $doApp = @(@($app.conexoes) | ForEach-Object { $_.cx }) }
  $antes = ($est | ConvertTo-Json -Depth 5 -Compress)
  $aplicar = [bool]$r.aplicar -and $script:cfg.auditech -ne $true   # o próprio servidor nunca imprime "por ele mesmo"
  $querer = @(if ($aplicar) { foreach ($f in @($r.filas)) { "\\$($r.servidor)\$($f.share)" } })
  $erros = @()
  $conexoesAntes = @($est.conexoes)

  # 1) ligações que não valem mais (desligado, outro servidor, fila que sumiu): tira
  foreach ($cx in @($est.conexoes)) {
    if ($querer -contains $cx) { continue }
    if ($doApp -contains $cx) { $est.conexoes = @(@($est.conexoes) | Where-Object { $_ -ne $cx }); continue }
    & rundll32.exe printui.dll,PrintUIEntry /gd /n"$cx" /q | Out-Null; Start-Sleep -Seconds 2
    $est.conexoes = @(@($est.conexoes) | Where-Object { $_ -ne $cx }); Escrever-Log "Fila central: ligação $cx retirada"
  }
  # 2) impressoras diretas tiradas antes e que voltam (desligado ou o IP saiu da fila central)
  $ipsQuerer = @(if ($aplicar) { @($r.filas) | ForEach-Object { $_.ip } })
  foreach ($p in @($est.removidas)) {
    if ($ipsQuerer -contains $p.ip) { continue }
    try {
      # porta WSD não se cria por comando: volta numa porta TCP/IP padrão com o mesmo IP
      $porta = if ($p.porta -like 'WSD-*') { "IP_$($p.ip)" } else { $p.porta }
      if (-not (Get-PrinterPort -Name $porta -ErrorAction SilentlyContinue)) { Add-PrinterPort -Name $porta -PrinterHostAddress $p.ip }
      if (-not (Get-Printer -Name $p.nome -ErrorAction SilentlyContinue)) { Add-Printer -Name $p.nome -DriverName $p.driver -PortName $porta }
      if ($p.share) { try { Set-Printer -Name $p.nome -Shared $true -ShareName $p.share } catch { } }
      $volta = @(@($r.filas) | Where-Object { $_.ip -eq $p.ip } | ForEach-Object { "\\$($r.servidor)\$($_.share)" }) + @($conexoesAntes | Where-Object { $_ })
      Padrao-Dos-Usuarios @($volta) $p.nome
      $est.removidas = @(@($est.removidas) | Where-Object { $_.nome -ne $p.nome }); Escrever-Log "Fila central: impressora direta $($p.nome) ($($p.ip)) devolvida"
    } catch { $erros += "não consegui devolver $($p.nome): $($_.Exception.Message)" }
  }

  if ($aplicar) {
    # 3) liga na fila do servidor para todos os usuários deste computador
    $novas = 0
    foreach ($f in @($r.filas)) {
      $cx = "\\$($r.servidor)\$($f.share)"
      if (-not (Conexao-Existe $r.servidor $f.share)) {
        # instala o driver pela fila (funciona com domínio; sem domínio, o Windows instala quando o usuário entrar)
        try { Add-Printer -ConnectionName $cx -ErrorAction Stop } catch { }
        & rundll32.exe printui.dll,PrintUIEntry /ga /n"$cx" /q | Out-Null
        for ($i = 0; $i -lt 10 -and -not (Conexao-Existe $r.servidor $f.share); $i++) { Start-Sleep -Seconds 1 }
        if (Conexao-Existe $r.servidor $f.share) { $novas++; Escrever-Log "Fila central: ligado na fila $cx para todos os usuários" }
        else { $erros += "não consegui ligar na fila $cx"; continue }
      }
      if (@($est.conexoes) -notcontains $cx) { $est.conexoes = @(@($est.conexoes) + $cx) }
      # 4) tira a impressora direta do mesmo IP (só depois da ligação feita), guardando como era para poder devolver
      foreach ($p in @(Get-Printer -ErrorAction SilentlyContinue | Where-Object { $_.Type -eq 'Local' -and $_.Name -notmatch 'fax' -and $_.DriverName -notmatch 'fax' })) {
        $ip = Ip-Da-Porta $p.PortName
        if ($ip -ne $f.ip) { continue }
        try {
          $guardar = [ordered]@{ nome = $p.Name; driver = $p.DriverName; porta = $p.PortName; ip = $ip; share = $(if ($p.Shared) { $p.ShareName } else { $null }) }
          Remove-Printer -Name $p.Name -ErrorAction Stop
          $est.removidas = @(@($est.removidas) | Where-Object { $_.nome -ne $p.Name }) + @([pscustomobject]$guardar)
          Escrever-Log "Fila central: impressora direta $($p.Name) ($ip) retirada; agora imprime por $cx"
        } catch { $erros += "não consegui tirar $($p.Name): $($_.Exception.Message)" }
      }
      # 5) quem usava a direta como padrão passa a usar a fila do servidor
      Padrao-Dos-Usuarios @(@($est.removidas) | Where-Object { $_.ip -eq $f.ip } | ForEach-Object { $_.nome }) $cx
    }
    # a ligação "para todos" aparece para quem já está com a sessão aberta depois de reiniciar o spooler (sem trabalhos na fila)
    if ($novas -and -not @(Get-CimInstance Win32_PrintJob -ErrorAction SilentlyContinue).Count) { try { Restart-Service Spooler -Force -ErrorAction Stop } catch { } }
    # 6) aviso de cota na tela: o servidor manda a mensagem para este computador (msg.exe)
    if ($r.aviso -and $null -eq $est.rpc_antes) {
      $k = 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server'
      $v = $null; try { $v = (Get-ItemProperty $k -Name AllowRemoteRPC -ErrorAction Stop).AllowRemoteRPC } catch { }
      $est.rpc_antes = $(if ($null -eq $v) { -1 } else { [int]$v })
      Set-ItemProperty $k -Name AllowRemoteRPC -Value 1 -Type DWord
      try { $fw = @(Get-NetFirewallRule -Group '@FirewallAPI.dll,-28502' -ErrorAction Stop | Where-Object { -not $_.Enabled -and "$($_.Profile)" -notmatch 'Public|Any' })
        foreach ($x in $fw) { Enable-NetFirewallRule -Name $x.Name }; $est.firewall = @($fw | ForEach-Object { $_.Name }) } catch { }
      Escrever-Log 'Fila central: aviso de cota na tela liberado (AllowRemoteRPC e firewall da rede particular)'
    }
  }
  # aviso desligado (ou fila central desligada): volta como estava
  if ((-not $aplicar -or -not $r.aviso) -and $null -ne $est.rpc_antes) {
    $k = 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server'
    if ($est.rpc_antes -eq -1) { Remove-ItemProperty $k -Name AllowRemoteRPC -ErrorAction SilentlyContinue } else { Set-ItemProperty $k -Name AllowRemoteRPC -Value $est.rpc_antes -Type DWord }
    foreach ($n in @($est.firewall)) { try { Disable-NetFirewallRule -Name $n } catch { } }
    $est.rpc_antes = $null; $est.firewall = @(); Escrever-Log 'Fila central: aviso de cota na tela voltou como era'
  }
  $est.servidor = $(if ($aplicar) { $r.servidor } else { $null })
  $est.erro = $(if ($erros) { $erros -join '; ' } elseif (-not $aplicar -and $r.motivo) { $r.motivo } else { $null })
  foreach ($e in $erros) { Escrever-Log "Fila central: $e" }
  $json = $est | ConvertTo-Json -Depth 5 -Compress
  if ($json -ne $antes) { [IO.File]::WriteAllText($arq, $json); try { [void](& $chamar (& $relatorio)) } catch { } }
}

# ============================== Cotas por setor (Auditech) ==============================
# Ligadas no AssisPrint para a empresa: o agente do servidor de impressão grava o saldo de cada setor em cotas\cotas.json
# a cada coleta e mantém o vigia (cotas\vigia.ps1, tarefa "AssisPrint Cotas", como SISTEMA) segurando os trabalhos da fila.
# O vigia grava cada recusa (ou liberação sem internet) em cotas\eventos; a coleta seguinte envia ao AssisPrint.
$COTAS_TAREFA = 'AssisPrint Cotas'
# ouvinte dos avisos de documento recusado, gravado em avisos\avisos.ps1 (computadores que imprimem pelo servidor de impressão)
$AVISOS_TAREFA = 'AssisPrint Avisos'
$AVISOS_RECUSA = @'
# AssisPrint - avisos na tela deste computador
# Criado pelo agente coletor quando as cotas do Auditech estão ligadas para a empresa. Roda como SISTEMA o tempo todo.
# Fica ouvindo o canal de avisos da empresa (Supabase Realtime). Quando o servidor de impressão recusa um documento
# deste computador (cota esgotada), o banco dá um sinal com o nome do computador; este ouvinte busca o texto pela função
# coleta, com o token do agente, e mostra a mensagem na tela de quem está usando o computador.
param([string]$Pasta = $PSScriptRoot, [int]$MaxSegundos = 0)
$ErrorActionPreference = 'Stop'
$DADOS_AG = Split-Path $Pasta -Parent
$LOG = Join-Path $Pasta 'avisos.log'
$ARQ_CANAL = Join-Path $Pasta 'canal.json'
$EU_PC = $env:COMPUTERNAME.ToUpperInvariant()
function Log([string]$m) {
  try { if ((Test-Path $LOG) -and (Get-Item $LOG).Length -gt 256KB) { Remove-Item $LOG -Force }
    [IO.File]::AppendAllText($LOG, ('{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) + "`r`n", (New-Object Text.UTF8Encoding $false)) } catch { }
}
function Ler-Json($arq) { if (Test-Path $arq) { try { return Get-Content -Raw -Encoding UTF8 $arq | ConvertFrom-Json } catch { } }; return $null }
function Mostrar([string]$texto) {
  # msg.exe para todas as sessões deste computador: daqui (SISTEMA, no próprio computador) o Windows sempre entrega
  try { $p = Start-Process -FilePath "$env:SystemRoot\System32\msg.exe" -ArgumentList @('*', '/time:300', $texto) -WindowStyle Hidden -PassThru
    if (-not $p.WaitForExit(8000)) { try { $p.Kill() } catch { } } } catch { Log "Não consegui mostrar o aviso: $($_.Exception.Message)" }
}
function Buscar-Avisos {
  $cf = Ler-Json (Join-Path $DADOS_AG 'config.json'); if (-not $cf -or -not $cf.url -or -not $cf.token) { return }
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $corpo = [ordered]@{ acao = 'avisos'; maquina = $env:COMPUTERNAME } | ConvertTo-Json -Compress
    $r = Invoke-RestMethod -Method Post -Uri ($cf.url.TrimEnd('/') + '/functions/v1/coleta') -TimeoutSec 20 -Headers @{ 'x-agente-token' = $cf.token } `
      -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpo))
    foreach ($a in @($r.avisos)) { if ($a -and $a.texto) { Mostrar ([string]$a.texto); Log "Aviso mostrado: $($a.texto)" } }
  } catch { Log "Não consegui buscar os avisos: $($_.Exception.Message)" }
}

$inicio = Get-Date
$eu = $MyInvocation.MyCommand.Path; $euData = if ($eu) { (Get-Item $eu).LastWriteTimeUtc } else { $null }
$canalData = if (Test-Path $ARQ_CANAL) { (Get-Item $ARQ_CANAL).LastWriteTimeUtc } else { $null }
$canal = Ler-Json $ARQ_CANAL
$cf = Ler-Json (Join-Path $DADOS_AG 'config.json')
if (-not $canal -or -not $canal.topico -or -not $canal.chave -or -not $cf -or -not $cf.url) { exit 0 }
Log 'Ouvinte dos avisos iniciado'
# encerra quando o agente grava uma versão nova ou muda/tira o canal (a tarefa agendada abre de novo em até 5 minutos)
$mudou = { ($euData -and (Test-Path $eu) -and (Get-Item $eu).LastWriteTimeUtc -ne $euData) -or -not (Test-Path $ARQ_CANAL) -or (Get-Item $ARQ_CANAL).LastWriteTimeUtc -ne $canalData -or
  ($MaxSegundos -and ((Get-Date) - $inicio).TotalSeconds -gt $MaxSegundos) }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$espera = 5; $sair = $false
while (-not $sair) {
  $ws = $null
  try {
    $ws = New-Object Net.WebSockets.ClientWebSocket
    $ws.Options.KeepAliveInterval = [TimeSpan]::FromSeconds(20)
    $u = [Uri](([string]$cf.url -replace '^https', 'wss').TrimEnd('/') + '/realtime/v1/websocket?apikey=' + [Uri]::EscapeDataString([string]$canal.chave) + '&vsn=1.0.0')
    if (-not $ws.ConnectAsync($u, [Threading.CancellationToken]::None).Wait(15000)) { throw 'sem resposta do AssisPrint' }
    $mandar = { param($o) $b = [Text.Encoding]::UTF8.GetBytes(($o | ConvertTo-Json -Depth 6 -Compress))
      if (-not $ws.SendAsync((New-Object ArraySegment[byte] (, $b)), [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).Wait(10000)) { throw 'envio parado' } }
    & $mandar @{ topic = "realtime:$($canal.topico)"; event = 'phx_join'; payload = @{ config = @{ broadcast = @{ self = $false }; presence = @{ key = '' }; private = $false } }; ref = '1' }
    $buf = New-Object byte[] 16384; $ms = New-Object IO.MemoryStream; $batida = Get-Date; $t = $null; $ref = 1; $conferido = Get-Date
    while ($ws.State -eq [Net.WebSockets.WebSocketState]::Open) {
      if (-not $t) { $t = $ws.ReceiveAsync((New-Object ArraySegment[byte] (, $buf)), [Threading.CancellationToken]::None) }
      if ($t.Wait(1000)) {
        $r = $t.Result; $t = $null
        if ($r.MessageType -eq [Net.WebSockets.WebSocketMessageType]::Close) { throw 'o AssisPrint fechou o canal' }
        $ms.Write($buf, 0, $r.Count)
        if ($r.EndOfMessage) {
          $m = [Text.Encoding]::UTF8.GetString($ms.ToArray()); $ms.SetLength(0)
          if ($m -match '"event":"broadcast"' -and $m -match '"event":"recusa"' -and $m -match ('"pc":\s*"' + [regex]::Escape($EU_PC) + '"')) { Buscar-Avisos }
          elseif ($m -match '"event":"phx_reply"' -and $m -match '"ref":"1"') {
            if ($m -match '"status":"ok"') { Log 'Canal de avisos ligado'; $espera = 5; Buscar-Avisos }   # (re)ligou: pode ter perdido um sinal
            else { throw "canal recusado: $($m.Substring(0, [Math]::Min(200, $m.Length)))" } }
          elseif ($m -match '"event":"(phx_error|phx_close)"') { throw 'o AssisPrint encerrou o canal' }
        }
      }
      if (((Get-Date) - $batida).TotalSeconds -ge 25) { $ref++; & $mandar @{ topic = 'phoenix'; event = 'heartbeat'; payload = @{}; ref = "$ref" }; $batida = Get-Date }
      if (((Get-Date) - $conferido).TotalSeconds -ge 30) { $conferido = Get-Date; if (& $mudou) { $sair = $true; break } }
    }
  } catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; Log "Canal de avisos fora do ar ($($e.Message))" }
  finally { if ($ws) { try { $ws.Dispose() } catch { } } }
  if ($sair -or (& $mudou)) { break }
  Buscar-Avisos   # canal fora do ar: confere direto antes de tentar de novo
  $ate = (Get-Date).AddSeconds($espera); $espera = [Math]::Min(120, $espera * 2)
  while ((Get-Date) -lt $ate) { Start-Sleep -Milliseconds 500 }
}
Log 'Ouvinte dos avisos encerrado'
'@
function Sincronizar-Avisos($canal) {
  $ErrorActionPreference = 'Continue'   # schtasks escreve no stderr quando a tarefa não existe
  try {
    $pasta = Join-Path $DADOS 'avisos'; $arqCanal = Join-Path $pasta 'canal.json'; $script = Join-Path $pasta 'avisos.ps1'
    $existe = (& schtasks.exe /Query /TN $AVISOS_TAREFA 2>$null) -and $LASTEXITCODE -eq 0
    # o servidor de impressão mostra os próprios avisos (o vigia); os outros computadores precisam do ouvinte
    if (-not ($canal -and $canal.topico -and $canal.chave) -or $script:cfg.auditech -eq $true) {
      if (Test-Path $arqCanal) { Remove-Item $arqCanal -Force -ErrorAction SilentlyContinue }   # o ouvinte vê e encerra
      if ($existe) { & schtasks.exe /Delete /TN $AVISOS_TAREFA /F 2>$null | Out-Null; Escrever-Log 'Avisos de documento recusado: desligados neste computador' }
      return
    }
    if (-not (Test-Path $pasta)) { New-Item -ItemType Directory -Path $pasta -Force | Out-Null }
    $novo = [ordered]@{ topico = [string]$canal.topico; chave = [string]$canal.chave } | ConvertTo-Json -Compress
    if (-not (Test-Path $arqCanal) -or [IO.File]::ReadAllText($arqCanal) -ne $novo) { [IO.File]::WriteAllText($arqCanal, $novo, (New-Object Text.UTF8Encoding $false)) }
    if (-not (Test-Path $script) -or [IO.File]::ReadAllText($script) -ne $AVISOS_RECUSA) { [IO.File]::WriteAllText($script, $AVISOS_RECUSA, (New-Object Text.UTF8Encoding $true)) }
    if (-not $existe) {
      $acao = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
      $xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>AssisPrint: mostra na tela os documentos recusados pelo servidor de impressão (cota esgotada). Criado pelo agente coletor da Assistech.</Description></RegistrationInfo>
  <Triggers>
    <BootTrigger><Enabled>true</Enabled></BootTrigger>
    <TimeTrigger><StartBoundary>2026-01-01T00:00:00</StartBoundary><Enabled>true</Enabled><Repetition><Interval>PT5M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition></TimeTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>S-1-5-18</UserId><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Priority>7</Priority><Enabled>true</Enabled><Hidden>false</Hidden>
  </Settings>
  <Actions Context="Author"><Exec><Command>powershell.exe</Command><Arguments>$([Security.SecurityElement]::Escape($acao))</Arguments></Exec></Actions>
</Task>
"@
      $arqXml = Join-Path $env:TEMP 'assisprint-avisos.xml'
      [IO.File]::WriteAllText($arqXml, $xml, [Text.Encoding]::Unicode)
      & schtasks.exe /Create /TN $AVISOS_TAREFA /XML $arqXml /F 2>$null | Out-Null
      $rc = $LASTEXITCODE; Remove-Item $arqXml -Force -ErrorAction SilentlyContinue
      Escrever-Log $(if ($rc -eq 0) { 'Avisos de documento recusado: ligados neste computador' } else { "Avisos de documento recusado: não consegui criar a tarefa (código $rc)" })
    }
    & schtasks.exe /Run /TN $AVISOS_TAREFA 2>$null | Out-Null   # já rodando: o Windows ignora
  } catch { Escrever-Log "Avisos de documento recusado: $($_.Exception.Message)" } finally { $ErrorActionPreference = 'Stop' }
}
# ---- cópia dos documentos: pasta só neste servidor, aberta só pelo usuário do Windows do gestor ----
$PASTA_COPIAS = Join-Path $env:SystemDrive 'AssisPrint-Copias'
function Preparar-Copias($cfg) {
  # devolve a pasta pronta (ou $null) e o erro, se houver
  $erro = $null
  if (-not (Test-Path $PASTA_COPIAS)) { New-Item -ItemType Directory -Path $PASTA_COPIAS -Force | Out-Null }
  try {
    # só SISTEMA (o agente) e o gestor: sem herança, sem Administradores, sem Usuários
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $her = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'; $pro = [Security.AccessControl.PropagationFlags]::None
    $sis = New-Object Security.Principal.SecurityIdentifier 'S-1-5-18'
    $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sis, 'FullControl', $her, $pro, 'Allow')))
    if ($cfg.usuario) {
      try { $sid = (New-Object Security.Principal.NTAccount($cfg.usuario)).Translate([Security.Principal.SecurityIdentifier])
        $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sid, 'ReadAndExecute', $her, $pro, 'Allow'))) }
      catch { $erro = "o usuário do Windows `"$($cfg.usuario)`" não existe neste servidor: ninguém consegue abrir a pasta" }
    } else { $erro = 'falta informar o usuário do Windows do gestor: ninguém consegue abrir a pasta' }
    (Get-Item $PASTA_COPIAS).SetAccessControl($acl)   # só as permissões (o dono continua quem criou: o SISTEMA)
  } catch { $erro = "não consegui proteger a pasta ($($_.Exception.Message))" }
  return @{ erro = $erro }
}
function Limpar-Copias([int]$dias) {
  # apaga os dias mais antigos que o prazo (as pastas têm o nome da data: 2026-12-23)
  if (-not (Test-Path $PASTA_COPIAS)) { return }
  $limite = (Get-Date).Date.AddDays(-[Math]::Max(1, $dias))
  foreach ($d in @(Get-ChildItem $PASTA_COPIAS -Directory -ErrorAction SilentlyContinue)) {
    $data = [datetime]::MinValue
    if ([datetime]::TryParseExact($d.Name, 'yyyy-MM-dd', $null, 'None', [ref]$data) -and $data -lt $limite) {
      try { Remove-Item $d.FullName -Recurse -Force; Escrever-Log "Cópias: apagada a pasta $($d.Name) (mais de $dias dias)" } catch { } }
  }
}
function Resumo-Copias($erro) {
  $arqs = @(Get-ChildItem $PASTA_COPIAS -File -Recurse -ErrorAction SilentlyContinue)
  $est = $null; try { $est = Get-Content -Raw (Join-Path (Join-Path $DADOS 'cotas') 'copias-estado.json') | ConvertFrom-Json } catch { }
  if (-not $erro -and $est -and $est.erro) { $erro = "última cópia falhou: $($est.erro)" }
  return [ordered]@{ pasta = $PASTA_COPIAS; arquivos = $arqs.Count; bytes = [long](($arqs | Measure-Object Length -Sum).Sum)
    pdf = @($arqs | Where-Object { $_.Extension -eq '.pdf' }).Count; outros = @($arqs | Where-Object { $_.Extension -ne '.pdf' }).Count
    ultima = $(if ($est) { $est.ultima } else { $null }); erro = $erro }
}

# ---- fila central: o servidor compartilha as impressoras de rede e informa as filas ao AssisPrint ----
# IP da impressora pela porta: TCP/IP padrão (endereço na porta) ou WSD (o Windows guarda o UUID da impressora; o endereço
# está no dispositivo WSD com esse UUID, ex.: http://192.168.0.46:3911/)
$script:wsdIps = $null
# IPv4 de um endereço físico (MAC) pela tabela de vizinhos da rede; ignora 169.254 (sem DHCP)
function Ipv4-Do-Mac([string]$mac) {
  if (-not $mac -or $mac -match '^(00-){5}00$') { return $null }
  $v = @(Get-NetNeighbor -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.LinkLayerAddress -eq $mac -and $_.IPAddress -notlike '169.254.*' } |
    Sort-Object { if ($_.State -eq 'Reachable') { 0 } else { 1 } })
  if ($v.Count) { return $v[0].IPAddress } else { return $null }
}
# impressora WSD que o Windows achou só pelo IPv6 (fe80::...): MAC pela tabela de vizinhos ou pelo próprio endereço (EUI-64), depois o IPv4 desse MAC
function Ipv4-Do-Ipv6([string]$v6) {
  $macs = @(Get-NetNeighbor -IPAddress $v6 -ErrorAction SilentlyContinue | ForEach-Object { $_.LinkLayerAddress } | Where-Object { $_ -and $_ -notmatch '^(00-){5}00$' })
  $g = @(($v6 -replace '%.*$', '') -split ':' | Where-Object { $_ -ne '' })
  if ($g.Count -ge 4) {
    $h = (@($g[-4..-1] | ForEach-Object { $_.PadLeft(4, '0') }) -join '')
    if ($h.Length -eq 16 -and $h.Substring(6, 4) -eq 'fffe') {
      $b0 = [Convert]::ToInt32($h.Substring(0, 2), 16) -bxor 2
      $macs += (('{0:X2}' -f $b0) + '-' + (@($h.Substring(2, 4), $h.Substring(10, 6)) -join '' -replace '(..)(?!$)', '$1-')).ToUpperInvariant()
    }
  }
  foreach ($m in $macs) { $ip = Ipv4-Do-Mac $m; if ($ip) { return $ip } }
  return $null
}
function Ip-Da-Porta([string]$porta) {
  $ip = $null; try { $ip = (Get-PrinterPort -Name $porta -ErrorAction Stop).PrinterHostAddress } catch { }
  if ($ip -match '^\d{1,3}(\.\d{1,3}){3}$') { return $ip }
  if ($porta -notlike 'WSD-*') { return $null }
  try { $uuid = (Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\Print\Monitors\WSD Port\Ports\$porta" -ErrorAction Stop).'Printer UUID' } catch { return $null }
  if (-not $uuid) { return $null }
  $uuid = $uuid.ToLowerInvariant()
  if ($null -eq $script:wsdIps) {
    $script:wsdIps = @{}
    foreach ($d in @(Get-PnpDevice -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -like 'SWD\DAFWSDPROVIDER\URN:UUID:*' })) {
      if ($d.InstanceId -notmatch 'URN:UUID:([0-9A-F-]{36})') { continue }
      $u = $matches[1].ToLowerInvariant(); if ($script:wsdIps[$u]) { continue }
      $l = $null; try { $l = (Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_LocationInfo' -ErrorAction Stop).Data } catch { }
      if ($l -match '//(\d{1,3}(\.\d{1,3}){3})[:/]') { $script:wsdIps[$u] = $matches[1] }
      elseif ($l -match '//\[([0-9a-fA-F:]+(%\d+)?)\]') { $v4 = Ipv4-Do-Ipv6 $matches[1]; if ($v4) { $script:wsdIps[$u] = $v4 } }
    }
  }
  # último IP achado de cada impressora WSD: vale quando a tabela de vizinhos ainda não tem o IPv4 dela
  $arq = Join-Path $DADOS 'wsd-ips.json'; $memo = @{}
  try { $j = Get-Content $arq -Raw -ErrorAction Stop | ConvertFrom-Json; foreach ($k in $j.PSObject.Properties) { $memo[$k.Name] = [string]$k.Value } } catch { }
  $ip = $script:wsdIps[$uuid]
  if ($ip) { if ($memo[$uuid] -ne $ip) { $memo[$uuid] = $ip; try { [IO.File]::WriteAllText($arq, ($memo | ConvertTo-Json -Compress)) } catch { } }; return $ip }
  return $memo[$uuid]
}
function Filas-Do-Servidor {
  # impressoras deste computador ligadas a um IP (porta TCP/IP padrão); as virtuais (PDF, OneNote, fax...) ficam de fora
  $r = @()
  foreach ($p in @(Get-Printer -ErrorAction SilentlyContinue | Where-Object { $_.Type -eq 'Local' })) {
    $ip = Ip-Da-Porta $p.PortName
    if (-not $ip) { continue }
    $r += [ordered]@{ nome = $p.Name; share = $(if ($p.Shared) { $p.ShareName } else { $null }); ip = $ip; driver = $p.DriverName }
  }
  return $r
}
function Compartilhar-Filas {
  $usados = @(Get-Printer -ErrorAction SilentlyContinue | Where-Object { $_.Shared } | ForEach-Object { $_.ShareName.ToUpperInvariant() })
  foreach ($p in @(Get-Printer -ErrorAction SilentlyContinue | Where-Object { $_.Type -eq 'Local' -and -not $_.Shared })) {
    $ip = Ip-Da-Porta $p.PortName
    if (-not $ip) { continue }
    # nome curto e sem acento para o compartilhamento: "HP LaserJet Pro M428f (Rede)" -> "HP-LaserJet-Pro-M428f-Rede"
    $base = ($p.Name.Normalize([Text.NormalizationForm]::FormD) -replace '\p{Mn}', '' -replace '[^A-Za-z0-9]+', '-').Trim('-')
    if ($base.Length -gt 40) { $base = $base.Substring(0, 40).Trim('-') }; if (-not $base) { $base = 'Impressora' }
    $nome = $base; $n = 2; while ($usados -contains $nome.ToUpperInvariant()) { $nome = "$base-$n"; $n++ }
    try { Set-Printer -Name $p.Name -Shared $true -ShareName $nome; $usados += $nome.ToUpperInvariant(); Escrever-Log "Fila central: impressora $($p.Name) compartilhada como $nome" }
    catch { Escrever-Log "Fila central: não consegui compartilhar $($p.Name) ($($_.Exception.Message))" }
  }
  # "Compartilhamento de Arquivos e Impressoras" no firewall, só nas redes de domínio e particular (nunca na pública)
  try { Get-NetFirewallRule -Group '@FirewallAPI.dll,-28502' -ErrorAction Stop | Where-Object { -not $_.Enabled -and "$($_.Profile)" -notmatch 'Public|Any' } |
      ForEach-Object { Enable-NetFirewallRule -Name $_.Name; Escrever-Log "Fila central: firewall liberado ($($_.DisplayName), rede $($_.Profile))" } } catch { }
}

function Sincronizar-Cotas {
  $ErrorActionPreference = 'Continue'   # schtasks escreve no stderr quando a tarefa não existe
  $pastaC = Join-Path $DADOS 'cotas'; $pastaEv = Join-Path $pastaC 'eventos'; $arqC = Join-Path $pastaC 'cotas.json'
  $arqs = @(Get-ChildItem $pastaEv -Filter *.json -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -First 2000)
  $evs = @(foreach ($a in $arqs) { try { Get-Content -Raw -Encoding UTF8 $a.FullName | ConvertFrom-Json } catch { } })
  $arqPrep = Join-Path $pastaC 'copias-preparo.json'
  $copInfo = $null; if (Test-Path $PASTA_COPIAS) { $e0 = $null; try { $e0 = (Get-Content -Raw $arqPrep | ConvertFrom-Json).erro } catch { }; $copInfo = Resumo-Copias $e0 }
  $corpo = [ordered]@{ acao = 'cotas'; maquina = $env:COMPUTERNAME; maquina_id = (Id-Maquina); versao = $VERSAO; eventos = @($evs); copias = $copInfo; filas = @(Filas-Do-Servidor) } | ConvertTo-Json -Depth 5 -Compress
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $r = Invoke-RestMethod -Method Post -Uri ($script:cfg.url.TrimEnd('/') + '/functions/v1/coleta') -TimeoutSec 60 `
    -Headers @{ 'x-agente-token' = $script:cfg.token } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpo))
  if (-not $r.ok) { throw "o AssisPrint recusou o histórico das cotas: $($r.erro)" }
  foreach ($a in $arqs) { Remove-Item $a.FullName -Force -ErrorAction SilentlyContinue }
  if ($evs.Count) { Escrever-Log "Cotas: $($evs.Count) registro(s) do histórico enviado(s)" }
  $existe = (& schtasks.exe /Query /TN $COTAS_TAREFA 2>$null) -and $LASTEXITCODE -eq 0
  if ($r.fila -and $r.fila.compartilhar) { Compartilhar-Filas }

  # cópia dos documentos (pode estar ligada mesmo com as cotas desligadas: o vigia é o mesmo)
  $cop = $r.copias; $copiasOn = [bool]($cop -and $cop.ligadas)
  if ($copiasOn) {
    if (-not (Test-Path $PASTA_COPIAS)) { Escrever-Log "Cópias: ligadas para a empresa (pasta $PASTA_COPIAS, $($cop.dias) dias)" }
    $prep = Preparar-Copias $cop
    if (-not (Test-Path $pastaC)) { New-Item -ItemType Directory -Path $pastaC -Force | Out-Null }
    [IO.File]::WriteAllText($arqPrep, (@{ erro = $prep.erro } | ConvertTo-Json -Compress))
    if ($prep.erro) { Escrever-Log "Cópias: $($prep.erro)" }
  }
  if (Test-Path $PASTA_COPIAS) { Limpar-Copias $(if ($cop -and $cop.dias) { [int]$cop.dias } else { 15 }) }

  if (-not $r.ligadas -and -not $copiasOn) {
    if ($existe -or (Test-Path $arqC)) {
      # o vigia lê "ligadas: false", libera o que estiver segurando e encerra
      if (Test-Path $pastaC) { [IO.File]::WriteAllText($arqC, '{"ligadas":false}') }
      if ($existe) { & schtasks.exe /Delete /TN $COTAS_TAREFA /F 2>$null | Out-Null }
      Escrever-Log 'Cotas e cópias: desligadas para a empresa (vigia da fila encerrado)'
    }
    return
  }

  if (-not (Test-Path $pastaC)) { New-Item -ItemType Directory -Path $pastaC -Force | Out-Null }
  # contado_ate: impressões até este momento já estão no saldo do AssisPrint (o vigia desconta só as liberadas depois)
  $contado = $null; try { $contado = (Get-Content -Raw (Join-Path $DADOS 'auditech.json') | ConvertFrom-Json).contado_ate } catch { }
  $saldo = [ordered]@{ ligadas = [bool]$r.ligadas; aviso = $r.aviso; copias = [ordered]@{ ligadas = $copiasOn; pasta = $PASTA_COPIAS; dias = $(if ($cop) { $cop.dias } else { 15 }) }; gerado_local = (Get-Date).ToUniversalTime().ToString('o'); contado_ate = $(if ($contado) { $contado } else { (Get-Date).ToUniversalTime().ToString('o') })
    periodo_de = $r.periodo_de; setores = @($r.setores); maquinas = @($r.maquinas | Where-Object { $_ }); computadores = $r.computadores; excecoes = @($r.excecoes)
    desconhecidos = $r.desconhecidos; conhecidos = $(if (@($r.conhecidos | Where-Object { $_ }).Count) { @($r.conhecidos | Where-Object { $_ }) } else { $null }) }
  [IO.File]::WriteAllText($arqC, ($saldo | ConvertTo-Json -Depth 6 -Compress), (New-Object Text.UTF8Encoding $false))
  $script = Join-Path $pastaC 'vigia.ps1'
  if (-not (Test-Path $script) -or [IO.File]::ReadAllText($script) -ne $VIGIA_COTAS) { [IO.File]::WriteAllText($script, $VIGIA_COTAS, (New-Object Text.UTF8Encoding $true)) }

  if (-not $existe) {
    $acao = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
    $xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>AssisPrint: vigia das cotas de impressão por setor (Auditech). Criado pelo agente coletor da Assistech.</Description></RegistrationInfo>
  <Triggers>
    <BootTrigger><Enabled>true</Enabled></BootTrigger>
    <TimeTrigger><StartBoundary>2026-01-01T00:00:00</StartBoundary><Enabled>true</Enabled><Repetition><Interval>PT5M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition></TimeTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>S-1-5-18</UserId><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Priority>4</Priority><Enabled>true</Enabled><Hidden>false</Hidden>
  </Settings>
  <Actions Context="Author"><Exec><Command>powershell.exe</Command><Arguments>$([Security.SecurityElement]::Escape($acao))</Arguments></Exec></Actions>
</Task>
"@
    $arqXml = Join-Path $env:TEMP 'assisprint-cotas.xml'
    [IO.File]::WriteAllText($arqXml, $xml, [Text.Encoding]::Unicode)
    & schtasks.exe /Create /TN $COTAS_TAREFA /XML $arqXml /F 2>$null | Out-Null
    $rc = $LASTEXITCODE; Remove-Item $arqXml -Force -ErrorAction SilentlyContinue
    Escrever-Log $(if ($rc -eq 0) { 'Cotas: vigia da fila ligado neste servidor de impressão' } else { "Cotas: não consegui criar a tarefa do vigia (código $rc)" })
  }
  & schtasks.exe /Run /TN $COTAS_TAREFA 2>$null | Out-Null   # já rodando: o Windows ignora
}
# vigia gravado em cotas\vigia.ps1 (só SISTEMA e administradores acessam a pasta de dados do agente)
$VIGIA_COTAS = @'
# AssisPrint - vigia das cotas (servidor de impressão)
# Criado pelo agente coletor quando as cotas do Auditech estão ligadas para a empresa. Roda como SISTEMA o tempo todo.
# Segura cada trabalho que chega na fila, confere a cota do setor do computador que imprimiu e libera ou recusa o trabalho inteiro.
# Saldo: cotas.json (gravado pelo agente a cada 15 minutos e conferido por este vigia no AssisPrint a cada minuto e na hora, quando o canal de avisos diz que algo mudou) menos o que
# este vigia liberou depois da última impressão já contada lá.
# Sem saldo atualizado há mais de 2 horas (sem internet): libera tudo e registra no histórico.
param([string]$Pasta = $PSScriptRoot, [int]$MaxSegundos = 0, [switch]$Teste)
$ErrorActionPreference = 'Stop'
$ARQ_COTAS = Join-Path $Pasta 'cotas.json'
$ARQ_LIB = Join-Path $Pasta 'liberados.json'
$PASTA_EV = Join-Path $Pasta 'eventos'
$LOG = Join-Path $Pasta 'vigia.log'
function Log([string]$m) {
  try { if ((Test-Path $LOG) -and (Get-Item $LOG).Length -gt 1MB) { Move-Item $LOG "$LOG.1" -Force }
    Add-Content -Path $LOG -Value ('{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $m) -Encoding UTF8 } catch { }
}
# um vigia por computador
$novo = $false; $trava = New-Object Threading.Mutex($true, 'Global\AssisPrintVigiaCotas', [ref]$novo)
if (-not $novo) { return }

if (-not ('AssisFila' -as [type])) {
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class AssisTrabalho {
  public string Impressora, Usuario, Maquina, Documento; public uint Id, Status, Tamanho; public int Paginas, Copias; public bool Cor; public DateTime Enviado;
}
public static class AssisFila {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct PRINTER_INFO_4 { public string pPrinterName, pServerName; public uint Attributes; }
  [StructLayout(LayoutKind.Sequential)] struct SYSTEMTIME { public ushort Y, M, DOW, D, h, m, s, ms; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct JOB_INFO_2 {
    public uint JobId; public string pPrinterName, pMachineName, pUserName, pDocument, pNotifyName, pDatatype, pPrintProcessor, pParameters, pDriverName;
    public IntPtr pDevMode; public string pStatus; public IntPtr pSecurityDescriptor; public uint Status, Priority, Position, StartTime, UntilTime, TotalPages, Size;
    public SYSTEMTIME Submitted; public uint Time, PagesPrinted; }
  [StructLayout(LayoutKind.Sequential)] struct PRINTER_DEFAULTS { public IntPtr pDatatype, pDevMode; public uint DesiredAccess; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinter(string n, out IntPtr h, ref PRINTER_DEFAULTS d);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool EnumPrinters(uint f, string n, uint lvl, IntPtr buf, uint cb, out uint need, out uint ret);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool EnumJobs(IntPtr h, uint first, uint n, uint lvl, IntPtr buf, uint cb, out uint need, out uint ret);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool SetJob(IntPtr h, uint id, uint lvl, IntPtr job, uint cmd);
  [DllImport("winspool.drv", SetLastError = true)] static extern IntPtr FindFirstPrinterChangeNotification(IntPtr h, uint filtro, uint opc, IntPtr info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool FindNextPrinterChangeNotification(IntPtr h, out uint mudou, IntPtr opc, IntPtr info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool FindClosePrinterChangeNotification(IntPtr h);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct DOC_INFO_1 { public string pDocName, pOutputFile, pDatatype; }
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ReadPrinter(IntPtr h, byte[] buf, uint cb, out uint lidos);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern uint StartDocPrinter(IntPtr h, uint lvl, ref DOC_INFO_1 di);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] buf, uint cb, out uint escritos);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  static IntPtr servidor = IntPtr.Zero, aviso = IntPtr.Zero;
  const uint ADD_JOB = 0x100, ADMINISTER = 0x4, USE = 0x8;

  // avisa quando um trabalho novo entra em qualquer fila deste computador
  public static bool Esperar(int ms) {
    if (aviso == IntPtr.Zero || aviso == new IntPtr(-1)) {
      if (servidor == IntPtr.Zero && !OpenPrinter(null, out servidor, IntPtr.Zero)) { System.Threading.Thread.Sleep(ms); return false; }
      aviso = FindFirstPrinterChangeNotification(servidor, ADD_JOB, 0, IntPtr.Zero);
      if (aviso == new IntPtr(-1)) { System.Threading.Thread.Sleep(ms); return false; }
    }
    if (WaitForSingleObject(aviso, (uint)ms) != 0) return false;
    uint m; FindNextPrinterChangeNotification(aviso, out m, IntPtr.Zero, IntPtr.Zero); return true;
  }
  public static void Fechar() { if (aviso != IntPtr.Zero && aviso != new IntPtr(-1)) FindClosePrinterChangeNotification(aviso); if (servidor != IntPtr.Zero) ClosePrinter(servidor); aviso = servidor = IntPtr.Zero; }

  public static List<string> Impressoras() {
    var r = new List<string>(); uint need, ret; EnumPrinters(2, null, 4, IntPtr.Zero, 0, out need, out ret);   // 2 = PRINTER_ENUM_LOCAL
    if (need == 0) return r; IntPtr buf = Marshal.AllocHGlobal((int)need);
    try { if (EnumPrinters(2, null, 4, buf, need, out need, out ret)) { int t = Marshal.SizeOf(typeof(PRINTER_INFO_4));
      for (int i = 0; i < ret; i++) r.Add(((PRINTER_INFO_4)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + i * t), typeof(PRINTER_INFO_4))).pPrinterName); } }
    finally { Marshal.FreeHGlobal(buf); } return r;
  }
  public static List<AssisTrabalho> Trabalhos() {
    var r = new List<AssisTrabalho>();
    foreach (string imp in Impressoras()) {
      IntPtr h; if (!OpenPrinter(imp, out h, IntPtr.Zero)) continue;
      try {
        uint need, ret; EnumJobs(h, 0, 999, 2, IntPtr.Zero, 0, out need, out ret); if (need == 0) continue;
        IntPtr buf = Marshal.AllocHGlobal((int)need);
        try { if (!EnumJobs(h, 0, 999, 2, buf, need, out need, out ret)) continue; int t = Marshal.SizeOf(typeof(JOB_INFO_2));
          for (int i = 0; i < ret; i++) {
            var j = (JOB_INFO_2)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + i * t), typeof(JOB_INFO_2));
            var a = new AssisTrabalho { Impressora = imp, Id = j.JobId, Usuario = j.pUserName, Maquina = j.pMachineName, Documento = j.pDocument, Status = j.Status, Tamanho = j.Size, Paginas = (int)j.TotalPages, Copias = 1 };
            try { a.Enviado = new DateTime(j.Submitted.Y, j.Submitted.M, j.Submitted.D, j.Submitted.h, j.Submitted.m, j.Submitted.s, DateTimeKind.Utc); } catch { a.Enviado = DateTime.UtcNow; }
            // DEVMODEW: dmDeviceName (64 bytes), 4 campos de 2 bytes, dmFields (4), 5 campos de 2 bytes -> dmCopies em 86 e dmColor em 92
            if (j.pDevMode != IntPtr.Zero) { short cop = Marshal.ReadInt16(j.pDevMode, 86); short cor = Marshal.ReadInt16(j.pDevMode, 92);
              a.Copias = cop > 0 ? cop : 1; a.Cor = cor == 2; }
            r.Add(a);
          } }
        finally { Marshal.FreeHGlobal(buf); }
      } finally { ClosePrinter(h); }
    }
    return r;
  }
  // cópia do documento: o conteúdo do trabalho na fila, lido pelo próprio spooler ("Impressora,Job 12")
  public static byte[] Ler(string impressora, uint id) {
    IntPtr h; if (!OpenPrinter(impressora + ",Job " + id, out h, IntPtr.Zero)) throw new Exception("não abri o trabalho (erro " + Marshal.GetLastWin32Error() + ")");
    try { var ms = new System.IO.MemoryStream(); var buf = new byte[65536]; uint n;
      while (ReadPrinter(h, buf, (uint)buf.Length, out n) && n > 0) ms.Write(buf, 0, (int)n);
      return ms.ToArray(); } finally { ClosePrinter(h); }
  }
  // o spool dos drivers novos vem em OpenXPS; a impressora de PDF do Windows quer o XPS da Microsoft (mesma estrutura, outro namespace)
  public static byte[] ParaMsXps(byte[] oxps) {
    var saida = new System.IO.MemoryStream();
    using (var ent = new System.IO.Compression.ZipArchive(new System.IO.MemoryStream(oxps), System.IO.Compression.ZipArchiveMode.Read))
    using (var sai = new System.IO.Compression.ZipArchive(saida, System.IO.Compression.ZipArchiveMode.Create, true)) {
      foreach (var e in ent.Entries) {
        var ms = new System.IO.MemoryStream(); using (var s = e.Open()) s.CopyTo(ms); var b = ms.ToArray();
        string n = e.FullName.ToLowerInvariant();
        if (n.EndsWith(".fpage") || n.EndsWith(".fdoc") || n.EndsWith(".fdseq") || n.EndsWith(".rels") || n.EndsWith(".dict"))
          b = System.Text.Encoding.UTF8.GetBytes(System.Text.Encoding.UTF8.GetString(b).Replace("http://schemas.openxps.org/oxps/v1.0", "http://schemas.microsoft.com/xps/2005/06"));
        var novo = sai.CreateEntry(e.FullName, System.IO.Compression.CompressionLevel.Fastest); using (var s = novo.Open()) s.Write(b, 0, b.Length);
      }
    }
    return saida.ToArray();
  }
  // XPS -> PDF pela impressora "Microsoft Print to PDF" do próprio Windows, gravando direto no arquivo (sem janela)
  public static void Pdf(byte[] oxps, string saida, string nome) {
    byte[] xps = ParaMsXps(oxps);
    IntPtr h; if (!OpenPrinter("Microsoft Print to PDF", out h, IntPtr.Zero)) throw new Exception("impressora Microsoft Print to PDF não encontrada");
    try { var di = new DOC_INFO_1 { pDocName = nome, pOutputFile = saida, pDatatype = "RAW" };
      if (StartDocPrinter(h, 1, ref di) == 0) throw new Exception("não comecei o PDF (erro " + Marshal.GetLastWin32Error() + ")");
      uint e; bool ok = WritePrinter(h, xps, (uint)xps.Length, out e); EndDocPrinter(h);
      if (!ok) throw new Exception("não gravei o PDF (erro " + Marshal.GetLastWin32Error() + ")"); } finally { ClosePrinter(h); }
  }
  // 1 = pausar, 2 = retomar, 5 = apagar
  public static bool Controlar(string impressora, uint id, uint cmd) {
    var d = new PRINTER_DEFAULTS { DesiredAccess = ADMINISTER | USE }; IntPtr h;
    if (!OpenPrinter(impressora, out h, ref d) && !OpenPrinter(impressora, out h, IntPtr.Zero)) return false;
    try { return SetJob(h, id, 0, IntPtr.Zero, cmd); } finally { ClosePrinter(h); }
  }
}
"@ -ReferencedAssemblies System.IO.Compression
}

function Ler-Json($arq) { if (Test-Path $arq) { try { return Get-Content -Raw -Encoding UTF8 $arq | ConvertFrom-Json } catch { } }; return $null }
function Curto([string]$u) { if (-not $u) { return '' }; return ($u -split '\\')[-1].Trim().ToLowerInvariant() }
function Host-De([string]$m) { if (-not $m) { return $env:COMPUTERNAME.ToUpperInvariant() }; return ($m.TrimStart('\') -split '\.')[0].ToUpperInvariant() }
function Gravar-Evento($ev) {
  if (-not (Test-Path $PASTA_EV)) { New-Item -ItemType Directory -Path $PASTA_EV -Force | Out-Null }
  [IO.File]::WriteAllText((Join-Path $PASTA_EV ([guid]::NewGuid().ToString('N') + '.json')), ($ev | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
}
# mensagem na tela de quem imprimiu (no próprio servidor sempre funciona; nos computadores da rede o TI precisa liberar o "msg")
function Avisar([string]$maquina, [string]$usuario, [string]$texto) {
  try {
    $alvo = Host-De $maquina; $argumentos = @((Curto $usuario))
    if ($alvo -ne $env:COMPUTERNAME.ToUpperInvariant()) { $argumentos += "/server:$alvo" }
    $argumentos += @('/time:120', $texto)
    $p = Start-Process -FilePath "$env:SystemRoot\System32\msg.exe" -ArgumentList $argumentos -WindowStyle Hidden -PassThru
    if (-not $p.WaitForExit(8000)) { try { $p.Kill() } catch { }; return $false }
    return $p.ExitCode -eq 0
  } catch { return $false }
}

# ---- cópia dos documentos (ligada no AssisPrint para a empresa): fica SÓ neste servidor, na pasta das cópias ----
# Cada documento liberado vira PDF (driver de nova geração, XPS) ou fica no formato original da impressora.
$PREFIXO_COPIA = 'AssisPrint-Copia '          # trabalhos da própria conversão: não são segurados, contados nem auditados
$ARQ_EST_COP = Join-Path $Pasta 'copias-estado.json'
$pendentes = New-Object System.Collections.ArrayList   # PDFs em conversão: { pdf, xps, em }
function Nome-Arquivo([string]$t) { $t = ($t -replace '[\\/:*?"<>|\x00-\x1f]', '_').Trim(' ', '.'); if ($t.Length -gt 110) { $t = $t.Substring(0, 110) }; if (-not $t) { $t = 'documento' }; return $t }
function Estado-Copia([string]$erro) {
  try { [IO.File]::WriteAllText($ARQ_EST_COP, (@{ ultima = (Get-Date).ToUniversalTime().ToString('o'); erro = $erro } | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false)) } catch { }
}
function Copiar($j, $cfg) {
  try {
    if ($j.Tamanho -gt 300MB) { Log "Cópia: $($j.Documento) tem mais de 300 MB, não copiado"; return }
    $dados = [AssisFila]::Ler($j.Impressora, $j.Id)
    if (-not $dados -or $dados.Length -lt 4) { Log "Cópia: trabalho $($j.Id) vazio"; return }
    $dia = Join-Path $cfg.pasta (Get-Date -Format 'yyyy-MM-dd')
    if (-not (Test-Path $dia)) { New-Item -ItemType Directory -Path $dia -Force | Out-Null }
    $base = Join-Path $dia ('{0:HH}h{0:mm}-{0:ss} {1} - {2}' -f (Get-Date), (Nome-Arquivo (Curto $j.Usuario)), (Nome-Arquivo $j.Documento))
    if ($dados[0] -eq 0x50 -and $dados[1] -eq 0x4B) {
      # XPS (zip): guarda o .xps e pede o PDF; quando o PDF fica pronto, o .xps sai
      [IO.File]::WriteAllBytes("$base.xps", $dados)
      try { [AssisFila]::Pdf($dados, "$base.pdf", $PREFIXO_COPIA + [IO.Path]::GetFileName($base)); [void]$pendentes.Add(@{ pdf = "$base.pdf"; xps = "$base.xps"; em = Get-Date }) }
      catch { Log "Cópia: PDF não gerado ($($_.Exception.Message)); ficou o .xps" }
    } else { [IO.File]::WriteAllBytes("$base.prn", $dados) }   # linguagem da impressora (PCL/PostScript), driver antigo
    Estado-Copia $null
  } catch { Log "Cópia: falhou em $($j.Documento) ($($_.Exception.Message))"; Estado-Copia $_.Exception.Message }
}
function Conferir-Pdfs {
  foreach ($p in @($pendentes)) {
    $ok = (Test-Path $p.pdf) -and (Get-Item $p.pdf).Length -gt 0
    if ($ok) { try { Remove-Item $p.xps -Force } catch { }; $pendentes.Remove($p) }
    elseif (((Get-Date) - $p.em).TotalMinutes -gt 3) { Log "Cópia: o PDF de $([IO.Path]::GetFileName($p.pdf)) não ficou pronto; ficou o .xps"; $pendentes.Remove($p) }
  }
}

# saldo direto do AssisPrint a cada minuto (em segundo plano): mudanças do portal (cota, extras, "nunca bloquear", setor) valem
# em até 1 minuto, sem esperar a coleta de 15 minutos. As impressões só entram no saldo do AssisPrint quando a coleta as envia
# (contado_ate, do auditech.json): o que o vigia liberou depois disso continua descontado aqui.
$DADOS_AG = Split-Path $Pasta -Parent
$busca = $null; $proxBusca = (Get-Date).AddSeconds(20); $limitesAntes = $null
function Contado-Ate { try { return [string](Get-Content -Raw (Join-Path $DADOS_AG 'auditech.json') | ConvertFrom-Json).contado_ate } catch { return $null } }
function Iniciar-Busca {
  $cf = Ler-Json (Join-Path $DADOS_AG 'config.json'); if (-not $cf -or -not $cf.url -or -not $cf.token) { return $null }
  # recusas que não chegaram à tela de quem imprimiu vão junto (o agente daquele computador mostra); mais de 10 minutos: perdeu a graça
  $velho = (Get-Date).AddMinutes(-10); foreach ($a in @($avisosFila.ToArray())) { if ($a.quando -lt $velho) { $avisosFila.Remove($a) } }
  $junto = @($avisosFila.ToArray())
  $corpo = [ordered]@{ acao = 'cotas'; maquina = $env:COMPUTERNAME; eventos = @(); avisos = @($junto | ForEach-Object { [ordered]@{ computador = $_.computador; texto = $_.texto } }) } | ConvertTo-Json -Depth 4 -Compress
  $ps = [PowerShell]::Create()
  [void]$ps.AddScript({ param($url, $token, $corpo)
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-RestMethod -Method Post -Uri ($url.TrimEnd('/') + '/functions/v1/coleta') -TimeoutSec 20 -Headers @{ 'x-agente-token' = $token } `
      -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpo)) | ConvertTo-Json -Depth 6 -Compress
  }).AddArgument([string]$cf.url).AddArgument([string]$cf.token).AddArgument($corpo)
  return @{ ps = $ps; h = $ps.BeginInvoke(); antes = (Contado-Ate); em = Get-Date; avisos = $junto }
}
function Concluir-Busca($b) {
  try {
    $txt = $b.ps.EndInvoke($b.h)
    if ($b.ps.HadErrors -or -not $txt) { return }
    $r = [string]$txt[0] | ConvertFrom-Json
    if ($r.ok) { foreach ($a in @($b.avisos)) { $avisosFila.Remove($a) } }   # recusas entregues ao AssisPrint
    if (-not $r.ok -or $r.ligadas -ne $true -or -not $cotas -or $cotas.ligadas -ne $true) { return }   # ligar/desligar: fica com o agente
    # a coleta mandou impressões no meio da busca: o saldo pode já ter descontado algo que ainda está na conta local; tenta de novo
    $depois = Contado-Ate; if ($depois -ne $b.antes) { $script:proxBusca = (Get-Date).AddSeconds(2); return }
    $novo = [ordered]@{ ligadas = $true; copias = $cotas.copias; aviso = $r.aviso; gerado_local = (Get-Date).ToUniversalTime().ToString('o')
      contado_ate = $(if ($b.antes) { $b.antes } else { $cotas.contado_ate }); periodo_de = $r.periodo_de
      setores = @($r.setores); maquinas = @($r.maquinas | Where-Object { $_ }); computadores = $r.computadores; excecoes = @($r.excecoes)
      desconhecidos = $r.desconhecidos; conhecidos = $(if (@($r.conhecidos | Where-Object { $_ }).Count) { @($r.conhecidos | Where-Object { $_ }) } else { $null }) }
    $lim = ConvertTo-Json @($novo.setores, $novo.maquinas, $novo.computadores, $novo.excecoes, $novo.desconhecidos, $novo.conhecidos) -Depth 6 -Compress
    if ($null -ne $limitesAntes -and $lim -ne $limitesAntes) { Log 'Saldo das cotas atualizado pelo AssisPrint (mudança no portal)' }
    $script:limitesAntes = $lim
    $tmp = "$ARQ_COTAS.tmp"
    [IO.File]::WriteAllText($tmp, ($novo | ConvertTo-Json -Depth 6 -Compress), (New-Object Text.UTF8Encoding $false))
    Move-Item $tmp $ARQ_COTAS -Force
  } catch { } finally { try { $b.ps.Dispose() } catch { } }
}


# canal de avisos (Supabase Realtime): o banco manda "mudou" quando uma regra muda no portal e o vigia busca na hora.
# Roda em segundo plano; cai a conexão, tenta de novo (5 s, 10 s... até 2 minutos). A busca de 1 em 1 minuto continua.
$sinal = [hashtable]::Synchronized(@{ pedir = $false; parar = $false; estado = ''; erro = ''; avisos = 0 })
$ouvinte = $null; $estadoAntes = ''
# o msg.exe não chegou ao outro computador (o Windows dele recusa sem uma liberação do TI): o agente de lá mostra
$avisosFila = New-Object System.Collections.ArrayList   # { computador, texto, quando }
function Avisar-Pelo-Agente([string]$maquina, [bool]$entregue, [string]$texto) {
  $pc = Host-De $maquina
  if ($entregue -or $pc -eq $env:COMPUTERNAME.ToUpperInvariant() -or $pc -notmatch '^[A-Z0-9_-]{1,63}$') { return }
  [void]$avisosFila.Add(@{ computador = $pc; texto = $texto; quando = Get-Date })
  while ($avisosFila.Count -gt 50) { $avisosFila.RemoveAt(0) }
  $sinal.pedir = $true   # manda já, sem esperar a busca de 1 em 1 minuto
}
$OUVIR = {
  param($sinal, $url, $chave, $topico)
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $espera = 5
  while (-not $sinal.parar) {
    $ws = $null
    try {
      $ws = New-Object Net.WebSockets.ClientWebSocket
      $ws.Options.KeepAliveInterval = [TimeSpan]::FromSeconds(20)
      $u = [Uri](($url -replace '^https', 'wss').TrimEnd('/') + '/realtime/v1/websocket?apikey=' + [Uri]::EscapeDataString($chave) + '&vsn=1.0.0')
      if (-not $ws.ConnectAsync($u, [Threading.CancellationToken]::None).Wait(15000)) { throw 'sem resposta do AssisPrint' }
      $ref = 1
      $mandar = { param($o) $b = [Text.Encoding]::UTF8.GetBytes(($o | ConvertTo-Json -Depth 6 -Compress))
        if (-not $ws.SendAsync((New-Object ArraySegment[byte] (, $b)), [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).Wait(10000)) { throw 'envio parado' } }
      & $mandar @{ topic = "realtime:$topico"; event = 'phx_join'; payload = @{ config = @{ broadcast = @{ self = $false }; presence = @{ key = '' }; private = $false } }; ref = '1' }
      $buf = New-Object byte[] 16384; $ms = New-Object IO.MemoryStream; $batida = Get-Date; $t = $null
      while (-not $sinal.parar -and $ws.State -eq [Net.WebSockets.WebSocketState]::Open) {
        if (-not $t) { $t = $ws.ReceiveAsync((New-Object ArraySegment[byte] (, $buf)), [Threading.CancellationToken]::None) }
        if ($t.Wait(1000)) {
          $r = $t.Result; $t = $null
          if ($r.MessageType -eq [Net.WebSockets.WebSocketMessageType]::Close) { throw 'o AssisPrint fechou o canal' }
          $ms.Write($buf, 0, $r.Count)
          if ($r.EndOfMessage) {
            $m = [Text.Encoding]::UTF8.GetString($ms.ToArray()); $ms.SetLength(0)
            if ($m -match '"event":"broadcast"') { $sinal.pedir = $true; $sinal.avisos++ }
            elseif ($m -match '"event":"phx_reply"' -and $m -match '"ref":"1"') {
              if ($m -match '"status":"ok"') { $sinal.estado = 'ligado'; $sinal.erro = ''; $sinal.pedir = $true; $espera = 5 }   # (re)ligou: busca, pode ter perdido um aviso
              else { throw "canal recusado: $($m.Substring(0, [Math]::Min(200, $m.Length)))" } }
            elseif ($m -match '"event":"(phx_error|phx_close)"') { throw 'o AssisPrint encerrou o canal' }
          }
        }
        if (((Get-Date) - $batida).TotalSeconds -ge 25) { $ref++; & $mandar @{ topic = 'phoenix'; event = 'heartbeat'; payload = @{}; ref = "$ref" }; $batida = Get-Date }
      }
    } catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; $sinal.erro = $e.Message }
    finally { $sinal.estado = 'desligado'; if ($ws) { try { $ws.Dispose() } catch { } } }
    $ate = (Get-Date).AddSeconds($espera); $espera = [Math]::Min(120, $espera * 2)
    while (-not $sinal.parar -and (Get-Date) -lt $ate) { Start-Sleep -Milliseconds 500 }
  }
}
function Conferir-Ouvinte {
  $av = $null; if ($cotas -and $cotas.ligadas -eq $true) { $av = $cotas.aviso }
  $topico = if ($av -and $av.topico -and $av.chave) { [string]$av.topico } else { $null }
  if ($script:ouvinte -and $script:ouvinte.topico -ne $topico) { Parar-Ouvinte }
  if ($topico -and -not $script:ouvinte) {
    $cf = Ler-Json (Join-Path $DADOS_AG 'config.json'); if (-not $cf -or -not $cf.url) { return }
    $sinal.parar = $false; $sinal.estado = ''
    $ps = [PowerShell]::Create(); [void]$ps.AddScript($OUVIR).AddArgument($sinal).AddArgument([string]$cf.url).AddArgument([string]$av.chave).AddArgument($topico)
    $script:ouvinte = @{ ps = $ps; h = $ps.BeginInvoke(); topico = $topico }
  }
  if ($sinal.estado -and $sinal.estado -ne $script:estadoAntes) {
    if ($sinal.estado -eq 'ligado') { Log 'Canal de avisos ligado: mudanças do portal valem na hora' }
    elseif ($script:estadoAntes -eq 'ligado' -or -not $script:estadoAntes) { Log "Canal de avisos fora do ar ($($sinal.erro)): vale a busca de 1 em 1 minuto enquanto isso" }
    $script:estadoAntes = $sinal.estado
  }
}
function Parar-Ouvinte {
  if (-not $script:ouvinte) { return }
  $sinal.parar = $true; try { [void]$script:ouvinte.h.AsyncWaitHandle.WaitOne(3000); $script:ouvinte.ps.Stop(); $script:ouvinte.ps.Dispose() } catch { }
  $script:ouvinte = $null; $script:estadoAntes = ''
}


$cotas = $null; $cotasData = [datetime]::MinValue
$liberados = New-Object System.Collections.ArrayList   # { setor, cor, folhas, em } liberados depois do último saldo
$l = Ler-Json $ARQ_LIB; if ($l) { foreach ($x in @($l)) { [void]$liberados.Add($x) } }
$segurados = @{}; $decididos = @{}
$inicio = Get-Date
$eu = $MyInvocation.MyCommand.Path; $euData = if ($eu) { (Get-Item $eu).LastWriteTimeUtc } else { $null }
Log 'Vigia das cotas iniciado'
# "Começar a imprimir depois do spool da última página": o trabalho só sai inteiro, depois da decisão
if (-not $Teste) { try { Get-CimInstance Win32_Printer -Filter 'Local = TRUE' | Where-Object { -not $_.Queued } | ForEach-Object { try { Set-CimInstance -InputObject $_ -Property @{ Queued = $true }; Log "Fila $($_.Name): imprimir só depois do spool completo" } catch { } } } catch { } }

try {
  while ($true) {
    if ($MaxSegundos -and ((Get-Date) - $inicio).TotalSeconds -gt $MaxSegundos) { break }
    [void][AssisFila]::Esperar(1000)
    if (-not $Teste) {
      if (-not $busca) { if ($sinal.pedir -or (Get-Date) -ge $proxBusca) { $sinal.pedir = $false; $busca = Iniciar-Busca; $proxBusca = (Get-Date).AddSeconds(60) } }
      elseif ($busca.h.IsCompleted) { Concluir-Busca $busca; $busca = $null }
      elseif (((Get-Date) - $busca.em).TotalSeconds -gt 40) { try { $busca.ps.Stop(); $busca.ps.Dispose() } catch { }; $busca = $null }
    }
    # versão nova gravada pelo agente: encerra (a tarefa agendada abre a nova em até 5 minutos)
    if ($euData -and (Test-Path $eu) -and (Get-Item $eu).LastWriteTimeUtc -ne $euData) { Log 'Vigia atualizado: reiniciando'; break }
    # saldo novo do agente?
    if (Test-Path $ARQ_COTAS) { $d = (Get-Item $ARQ_COTAS).LastWriteTimeUtc; if ($d -ne $cotasData) { $c = Ler-Json $ARQ_COTAS; if ($c) { $cotas = $c; $cotasData = $d
      # o que já entrou na conta do AssisPrint sai da conta local
      $ate = [datetime]::MinValue; try { $ate = ([datetime]$cotas.contado_ate).ToUniversalTime() } catch { }
      foreach ($x in @($liberados)) { try { if (([datetime]$x.em).ToUniversalTime() -le $ate) { $liberados.Remove($x) } } catch { $liberados.Remove($x) } }
      [IO.File]::WriteAllText($ARQ_LIB, (ConvertTo-Json @($liberados.ToArray()) -Compress)) } } }
    if (-not $Teste) { Conferir-Ouvinte }
    if ($cotas -and $cotas.ligadas -eq $false -and -not ($cotas.copias -and $cotas.copias.ligadas)) {
      foreach ($k in @($segurados.Keys)) { $s = $segurados[$k]; [void][AssisFila]::Controlar($s.Impressora, $s.Id, 2) }
      Log 'Cotas e cópias desligadas para a empresa: vigia encerrado (trabalhos segurados foram liberados)'; break
    }
    $agora = (Get-Date).ToUniversalTime()
    $offline = -not $cotas -or -not $cotas.gerado_local -or ($agora - ([datetime]$cotas.gerado_local).ToUniversalTime()).TotalHours -gt 2
    $vistos = @{}
    foreach ($j in [AssisFila]::Trabalhos()) {
      $k = "$($j.Impressora)|$($j.Id)"; $vistos[$k] = $true
      if ($decididos.ContainsKey($k)) { continue }
      if ($j.Documento -and $j.Documento.StartsWith($PREFIXO_COPIA)) { $decididos[$k] = $true; continue }   # conversão da própria cópia
      if (-not $segurados.ContainsKey($k)) {
        if (($j.Status -band 0x10) -or ($j.Status -band 0x80)) { $decididos[$k] = $true; continue }   # já imprimindo/impresso antes do vigia
        [void][AssisFila]::Controlar($j.Impressora, $j.Id, 1); $segurados[$k] = $j
      }
      # computador sem o agente (ex.: notebook de visitante), com a opção ligada no portal: recusado na hora, sem esperar o spool
      $pcJ = Host-De $j.Maquina
      if ($cotas -and $cotas.ligadas -and $cotas.desconhecidos -eq 'bloquear' -and @($cotas.conhecidos | Where-Object { $_ }).Count -and
          @($cotas.conhecidos) -notcontains $pcJ -and $cotas.excecoes -notcontains (Curto $j.Usuario)) {
        $txt = "AssisPrint: este computador ($pcJ) não está cadastrado na empresa e não pode imprimir por aqui. O documento `"$($j.Documento)`" não foi impresso. Fale com o responsável pela TI."
        $ev = [ordered]@{ em = $agora.ToString('o'); usuario = $j.Usuario; computador = $pcJ; setor = $null; impressora = $j.Impressora; documento = $j.Documento
          paginas = $j.Paginas; copias = $j.Copias; cor = $j.Cor; tipo = 'bloqueio'; saldo = $null; limite = 'desconhecido' }
        $ev.aviso_entregue = (Avisar $j.Maquina $j.Usuario $txt); Gravar-Evento $ev; Avisar-Pelo-Agente $j.Maquina $ev.aviso_entregue $txt
        Log "RECUSADO: $($j.Documento) de $(Curto $j.Usuario) ($pcJ, computador sem o agente AssisPrint)"
        if (-not [AssisFila]::Controlar($j.Impressora, $j.Id, 5)) { Log "Não consegui apagar o trabalho $($j.Id) em $($j.Impressora)" }
        $segurados.Remove($k); $decididos[$k] = $true; continue
      }
      # espera o spool terminar (as páginas só aparecem no fim), no máximo 10 minutos
      if (($j.Status -band 0x8) -and ($agora - $j.Enviado).TotalMinutes -lt 10) { continue }

      $pc = Host-De $j.Maquina
      $setor = $null; if ($cotas -and $cotas.computadores) { $setor = $cotas.computadores.$pc }
      $usuario = Curto $j.Usuario
      $folhas = [Math]::Max(0, $j.Paginas) * [Math]::Max(1, $j.Copias)
      $tipo = if ($j.Cor) { 'cor' } else { 'pb' }
      # duas cotas podem valer ao mesmo tempo: a do setor e a do computador (a cota do setor dividida entre as máquinas)
      $cota = $null; if ($cotas.ligadas -and $setor -and $cotas.setores) { $cota = @($cotas.setores | Where-Object { $_.setor -eq $setor })[0] }
      $cotaPc = $null; if ($cotas -and $cotas.ligadas -and $cotas.maquinas) { $cotaPc = @($cotas.maquinas | Where-Object { $_.computador -eq $pc })[0] }
      $limSetor = $cota -and $null -ne $cota.$tipo
      $limPc = $cotaPc -and $null -ne $cotaPc.$tipo
      $ev = [ordered]@{ em = $agora.ToString('o'); usuario = $j.Usuario; computador = $pc; setor = $setor; impressora = $j.Impressora
        documento = $j.Documento; paginas = $j.Paginas; copias = $j.Copias; cor = $j.Cor }
      $acao = 2
      if (-not ($limSetor -or $limPc) -or ($cotas.excecoes -contains $usuario)) { }
      elseif ($offline) { $ev.tipo = 'offline'; Gravar-Evento $ev; Log "Sem saldo atualizado (sem internet?): liberado $($j.Documento) de $usuario ($pc)" }
      elseif ($j.Paginas -le 0) { $ev.tipo = 'sem_paginas'; Gravar-Evento $ev; Log "Páginas desconhecidas: liberado $($j.Documento) de $usuario ($pc)" }
      else {
        $saldo = [int]::MaxValue; $qual = ''
        if ($limSetor) {
          $usado = 0; foreach ($x in $liberados) { if ($x.setor -eq $setor -and [bool]$x.cor -eq $j.Cor) { $usado += [int]$x.folhas } }
          $s = [int]$cota.$tipo - $usado; if ($s -lt $saldo) { $saldo = $s; $qual = "do setor $setor" } }
        if ($limPc) {
          $usado = 0; foreach ($x in $liberados) { if ($x.computador -eq $pc -and [bool]$x.cor -eq $j.Cor) { $usado += [int]$x.folhas } }
          $s = [int]$cotaPc.$tipo - $usado; if ($s -lt $saldo) { $saldo = $s; $qual = "deste computador ($pc)" } }
        if ($folhas -le $saldo) { [void]$liberados.Add([ordered]@{ setor = $setor; computador = $pc; cor = $j.Cor; folhas = $folhas; em = $agora.ToString('o') })
          [IO.File]::WriteAllText($ARQ_LIB, (ConvertTo-Json @($liberados.ToArray()) -Compress)) }
        else {
          $acao = 5
          $txt = "AssisPrint: a cota de impressão $(if ($j.Cor) { 'colorida' } else { 'preto e branco' }) $qual acabou neste mês. " +
            "O documento `"$($j.Documento)`" ($folhas folha$(if ($folhas -ne 1) { 's' })) não foi impresso. Restam $([Math]::Max(0, $saldo)). Peça liberação ao gestor do setor."
          $ev.tipo = 'bloqueio'; $ev.saldo = $saldo; $ev.limite = if ($qual -like 'deste*') { 'computador' } else { 'setor' }
          $ev.aviso_entregue = (Avisar $j.Maquina $j.Usuario $txt); Gravar-Evento $ev; Avisar-Pelo-Agente $j.Maquina $ev.aviso_entregue $txt
          Log "RECUSADO: $($j.Documento) de $usuario ($pc, cota $qual, $folhas folhas $tipo, saldo $saldo)"
        }
      }
      if ($acao -eq 2 -and $cotas -and $cotas.copias -and $cotas.copias.ligadas -and $cotas.copias.pasta) { Copiar $j $cotas.copias }
      if (-not [AssisFila]::Controlar($j.Impressora, $j.Id, $acao)) { Log "Não consegui $(if ($acao -eq 5) { 'apagar' } else { 'liberar' }) o trabalho $($j.Id) em $($j.Impressora)" }
      $segurados.Remove($k); $decididos[$k] = $true
    }
    foreach ($k in @($decididos.Keys)) { if (-not $vistos.ContainsKey($k)) { $decididos.Remove($k) } }
    foreach ($k in @($segurados.Keys)) { if (-not $vistos.ContainsKey($k)) { $segurados.Remove($k) } }
    if ($pendentes.Count) { Conferir-Pdfs }
  }
} catch { Log "ERRO: $($_.Exception.Message)" }
finally {
  # nunca deixa trabalho preso: o que ficou segurado volta para a fila
  foreach ($k in @($segurados.Keys)) { $s = $segurados[$k]; [void][AssisFila]::Controlar($s.Impressora, $s.Id, 2) }
  Parar-Ouvinte
  [AssisFila]::Fechar(); $trava.ReleaseMutex()
}

'@


# ============================== Painel do agente (app AssisPrint no computador) ==============================
# Cada coleta vira um registro: cada etapa (impressoras, inventário, Auditech, cotas, fila central, atualização) com o que fez,
# se enviou ao AssisPrint e o erro, se houve. O app "AssisPrint Agente" (AssisPrint.exe, sem administrador) lê
# C:\ProgramData\AssisPrint-Painel\status.json: lá NÃO vão o token nem a configuração secreta, só o que o técnico precisa ver.
$PAINEL_PASTA = Join-Path $env:ProgramData 'AssisPrint-Painel'
$script:diario = New-Object Collections.ArrayList
$script:etapa = $null
$script:inicioColeta = Get-Date
function Iniciar-Etapa([string]$chave, [string]$nome) {
  $script:etapa = [ordered]@{ chave = $chave; nome = $nome; estado = 'ok'; resumo = $null; linhas = (New-Object Collections.ArrayList); inicio = (Get-Date); segundos = 0 }
  [void]$script:diario.Add($script:etapa)
}
function Fechar-Etapa([string]$estado, [string]$resumo) {
  $e = $script:etapa; if (-not $e) { return }
  if ($estado) { $e.estado = $estado }
  if ($resumo) { $e.resumo = $resumo } elseif (-not $e.resumo -and $e.linhas.Count) { $e.resumo = ($e.linhas[$e.linhas.Count - 1] -replace '^\s+', '') }
  $e.segundos = [math]::Round(((Get-Date) - $e.inicio).TotalSeconds, 1)
  $script:etapa = $null
}
function Etapa-Desligada([string]$chave, [string]$nome, [string]$motivo) {
  [void]$script:diario.Add([ordered]@{ chave = $chave; nome = $nome; estado = 'desligado'; resumo = $motivo; linhas = @(); inicio = (Get-Date); segundos = 0 })
}
function Ler-JsonSeguro([string]$arq) { if (Test-Path $arq) { try { return (Get-Content -Raw -Encoding UTF8 $arq | ConvertFrom-Json) } catch { } }; return $null }
function Info-Tarefa([string]$nome, [switch]$Propria) {
  try {
    $t = Get-ScheduledTask -TaskName $nome -ErrorAction Stop; $i = $t | Get-ScheduledTaskInfo
    # a coleta grava o resumo de dentro da própria tarefa: "rodando" aqui é ela mesma
    $e = "$($t.State)"; if ($Propria -and $e -eq 'Running') { $e = 'Ready' }
    return [ordered]@{ existe = $true; estado = $e; ultima = (Iso $i.LastRunTime); resultado = $i.LastTaskResult; proxima = (Iso $i.NextRunTime) }
  } catch { return [ordered]@{ existe = $false } }
}
# tela Impressoras do app: filas do servidor da empresa, impressoras diretas (sem controle) e as instaladas pelo app
function Impressoras-Do-Painel {
  $d = Ler-JsonSeguro (Join-Path $DADOS 'fila-disponiveis.json')
  $app = Ler-JsonSeguro (Join-Path $DADOS 'impressoras-app.json')
  $diretas = @()
  foreach ($p in @(Get-Printer -ErrorAction SilentlyContinue | Where-Object { $_.Type -eq 'Local' })) {
    $ip = $null; try { $ip = Ip-Da-Porta $p.PortName } catch { }
    if ($ip) { $diretas += [ordered]@{ nome = $p.Name; ip = $ip; porta = $p.PortName; driver = $p.DriverName; share = $(if ($p.Shared) { $p.ShareName } else { $null }) } }
  }
  return [ordered]@{ servidor = $(if ($d) { $d.servidor } else { $null }); filas = @(if ($d) { @($d.filas) }); atualizado_em = $(if ($d) { $d.em } else { $null })
    diretas = $diretas; do_app = @(if ($app) { @($app.conexoes) }) }
}
function Gravar-Painel([string]$erroGeral) {
  $ErrorActionPreference = 'Continue'   # programas do Windows (icacls) escrevem avisos no stderr
  try {
    if (-not (Test-Path $PAINEL_PASTA)) { New-Item -ItemType Directory -Path $PAINEL_PASTA -Force | Out-Null }
    # sistema e administradores alteram; os usuários do computador só leem (o técnico abre o app sem senha)
    try { & icacls.exe $PAINEL_PASTA /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' 2>$null | Out-Null } catch { }
    $fim = Get-Date
    $erros = @($script:diario | Where-Object { $_.estado -eq 'erro' }).Count
    $avisos = @($script:diario | Where-Object { $_.estado -eq 'aviso' }).Count
    $resultado = if ($erroGeral -or $erros) { 'erro' } elseif ($avisos) { 'aviso' } else { 'ok' }
    $etapas = @($script:diario | ForEach-Object { [ordered]@{ chave = $_.chave; nome = $_.nome; estado = $_.estado; resumo = $_.resumo; segundos = $_.segundos
      linhas = @($_.linhas | Select-Object -Last 40) } })
    $coleta = [ordered]@{ inicio = (Iso $script:inicioColeta); fim = (Iso $fim); segundos = [math]::Round(($fim - $script:inicioColeta).TotalSeconds, 1)
      resultado = $resultado; erro = $(if ($erroGeral) { $erroGeral } else { $null }); versao = $VERSAO; etapas = $etapas }

    # histórico: as últimas 300 coletas (as 30 mais novas com o detalhe de cada etapa)
    $arqH = Join-Path $DADOS 'historico.json'
    $hist = @(); $h = Ler-JsonSeguro $arqH; if ($h) { $hist = @($h) }
    $hist = @(@($coleta) + $hist | Select-Object -First 300)
    for ($i = 30; $i -lt $hist.Count; $i++) { foreach ($e in @($hist[$i].etapas)) { if ($e.linhas) { $e.linhas = @() } } }
    [IO.File]::WriteAllText($arqH, (ConvertTo-Json -InputObject @($hist) -Depth 6 -Compress), (New-Object Text.UTF8Encoding $false))

    # último envio bem-sucedido de cada etapa (para "há quanto tempo enviou")
    $arqU = Join-Path $DADOS 'painel-ultimos.json'
    $ult = @{}; $u = Ler-JsonSeguro $arqU; if ($u) { foreach ($p in $u.PSObject.Properties) { $ult[$p.Name] = $p.Value } }
    foreach ($e in $script:diario) { if ($e.estado -eq 'ok') { $ult[$e.chave] = (Iso $fim) } }
    [IO.File]::WriteAllText($arqU, ($ult | ConvertTo-Json -Compress))

    $cfg = $script:cfg
    $os = Cim Win32_OperatingSystem | Select-Object -First 1
    $atu = Ler-JsonSeguro (Join-Path $DADOS 'atualizacao.json')
    $cot = Ler-JsonSeguro (Join-Path $DADOS 'cotas\cotas.json')
    $fila = Ler-JsonSeguro (Join-Path $DADOS 'fila-central.json')
    $ips = @(); try { $ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } | ForEach-Object { $_.IPAddress }) } catch { }
    $reg = $null; try { $reg = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AssisPrintAgente' -ErrorAction Stop } catch { }
    $usuario = $null; try { $usuario = (Cim Win32_ComputerSystem | Select-Object -First 1).UserName } catch { }
    $status = [ordered]@{
      formato = 1; gerado_em = (Iso $fim); versao = $VERSAO
      versao_publicada = $(if ($atu) { $atu.versao_publicada } else { $null }); atualizacao_conferida = $(if ($atu) { $atu.conferido_em } else { $null })
      programa_versao = $(try { (Get-Item (Join-Path $(if ($env:ProgramW6432) { $env:ProgramW6432 } else { $env:ProgramFiles }) 'AssisPrint\AssisPrint-Agente.exe') -ErrorAction Stop).VersionInfo.FileVersion } catch { $null })
      painel_versao = $($pv = Versao-Arquivo (Join-Path $PASTA 'Painel\AssisPrint.exe'); if ($pv) { [string]$pv } else { $null })
      instalado_em = $(if ($reg -and $reg.InstallDate -match '^\d{8}$') { "$($reg.InstallDate.Substring(0,4))-$($reg.InstallDate.Substring(4,2))-$($reg.InstallDate.Substring(6,2))" } else { $null })
      cliente = $(if ($cfg) { $cfg.cliente } else { $null }); servidor = $(if ($cfg -and $cfg.url) { $cfg.url.TrimEnd('/') } else { $null })
      computador = [ordered]@{ nome = $env:COMPUTERNAME; usuario = $usuario; ips = $ips; windows = $(if ($os) { (("$($os.Caption) " + (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction SilentlyContinue).DisplayVersion).Trim() -replace '^Microsoft ', '') } else { $null })
        ligado_desde = $(if ($os) { Iso $os.LastBootUpTime } else { $null }); id = (Id-Maquina) }
      opcoes = [ordered]@{ impressoras = ($cfg -and $cfg.impressoras -ne $false); inventario = ($cfg -and $cfg.inventario -ne $false); auditech = ($cfg -and $cfg.auditech -eq $true)
        atualizacao = ($cfg -and $cfg.atualizacao -ne $false); faixas = @($(if ($cfg) { $cfg.faixas | Where-Object { $_ } })); ips = @($(if ($cfg) { $cfg.ips | Where-Object { $_ } })) }
      tarefas = [ordered]@{ agente = (Info-Tarefa 'AssisPrint Agente' -Propria); cotas = (Info-Tarefa $COTAS_TAREFA); aviso_toner = (Info-Tarefa $AVISO_TAREFA) }
      recursos = [ordered]@{
        cotas = $(if ($cot) { [bool]$cot.ligadas } else { $false })
        copias = $(if ($cot -and $cot.copias) { [ordered]@{ ligadas = [bool]$cot.copias.ligadas; pasta = $cot.copias.pasta; dias = $cot.copias.dias } } else { $null })
        fila = $(if ($fila -and @($fila.conexoes).Count) { [ordered]@{ servidor = $fila.servidor; conexoes = @($fila.conexoes); erro = $fila.erro } } elseif ($fila -and $fila.erro) { [ordered]@{ servidor = $null; conexoes = @(); erro = $fila.erro } } else { $null })
        impressoras = (Impressoras-Do-Painel)
      }
      ultimos_ok = $ult
      ultima = $coleta
      historico = @($hist | Select-Object -First 200)
    }
    $tmp = Join-Path $PAINEL_PASTA 'status.tmp'
    [IO.File]::WriteAllText($tmp, (ConvertTo-Json -InputObject $status -Depth 8 -Compress), (New-Object Text.UTF8Encoding $false))
    Move-Item $tmp (Join-Path $PAINEL_PASTA 'status.json') -Force
  } catch { try { Add-Content -Path $LOG -Value ('{0:yyyy-MM-dd HH:mm:ss}  Painel: não consegui gravar o resumo ({1})' -f (Get-Date), $_.Exception.Message) -Encoding UTF8 } catch { } }
}

# ============================== Execução ==============================
try {
  if (-not (Test-Path $Config)) { throw "Arquivo de configuração não encontrado: $Config" }
  $script:cfg = Get-Content -Raw -Encoding UTF8 $Config | ConvertFrom-Json
  if (-not $script:cfg.comunidade) { $script:cfg | Add-Member comunidade 'public' -Force }
} catch { Escrever-Log "ERRO: $($_.Exception.Message)"; if ($Testar) { throw }; Gravar-Painel $_.Exception.Message; exit 1 }
$falhou = $false

# 0) "Atualizar agora" pedido pelo app (com administrador): atualiza antes de coletar e mostra o progresso numa barra
$PEDIDO = Join-Path $DADOS 'atualizar-agora'; $pedidoFeito = $false
if (-not $Testar -and (Test-Path $PEDIDO)) {
  Remove-Item $PEDIDO -Force -ErrorAction SilentlyContinue
  $script:mostrarProgresso = $true; $pedidoFeito = $true
  Iniciar-Etapa 'atualizacao' 'Atualização do agente'
  try {
    Progresso 5 'Começando a atualização'
    $novo = Verificar-Atualizacao -Agora
    if (-not $novo) { Progresso 60 'Conferindo o app e o programa'; Atualizar-Programas $null $VERSAO }
    $msg = if ($novo) { "Versão $($script:versaoNova) instalada. Ela passa a coletar na próxima rodada (até 15 minutos)." } else { "Tudo em dia: versão $VERSAO, a mais nova." }
    Progresso 100 $msg 'ok'
    Fechar-Etapa $(if ($script:progressoErro) { 'aviso' } else { 'ok' }) $msg
  } catch { Escrever-Log "Atualização: $($_.Exception.Message)"; Progresso 100 "Não deu certo: $($_.Exception.Message)" 'erro'; Fechar-Etapa 'aviso' "Não atualizou: $($_.Exception.Message)" }
}

# 1) Impressoras da rede (só no computador escolhido para isso; nos demais, "impressoras": false no config.json)
if ($script:cfg.impressoras -ne $false) {
  Iniciar-Etapa 'impressoras' 'Impressoras da rede'
  try {
    # Onde procurar: definido no painel do AssisPrint (faixa principal = rede deste computador + faixas extras,
    # ex.: lojas ligadas ao servidor). Sem resposta do painel, usa a última configuração recebida ou o config.json.
    $locais = @(Redes-Locais)
    $remota = Ler-Config-Painel $locais
    $faixas = @($script:cfg.faixas | Where-Object { $_ })
    if ($remota) {
      # @() em cada parte: com uma rede só, $locais vira texto e "texto + lista" grudava as faixas (até a 1.8.2)
      $principal = @(if ($remota.usar_principal -ne $false) { $locais })
      $faixas = @(@($principal) + @($remota.faixas | Where-Object { $_ }) + @($faixas) | Where-Object { $_ } | Select-Object -Unique)
    } elseif (-not $faixas) { $faixas = $locais }
    $alvos = @($faixas | ForEach-Object { Expandir-Faixa $_ }) + @($script:cfg.ips | Where-Object { $_ }) | Select-Object -Unique
    Escrever-Log "Procurando impressoras em $($alvos.Count) endereços ($($faixas -join ', '))"
    $encontradas = Descobrir $alvos
    # IPs fixos do config entram mesmo se não responderam à varredura rápida
    $encontradas = @($encontradas + @($script:cfg.ips | Where-Object { $_ })) | Select-Object -Unique
    $impressoras = @()
    foreach ($ip in $encontradas) {
      try {
        $i = Ler-Impressora $ip
        if ($i) { $impressoras += $i; Escrever-Log ("  {0}  {1}  série {2}  contador {3}  {4}" -f $ip, $i.modelo, $i.serie, $i.total, $i.status_texto) }
        else { Escrever-Log "  $ip não respondeu ao SNMP" }
      } catch { Escrever-Log "  $ip erro na leitura: $($_.Exception.Message)" }
    }
    Escrever-Log "$($impressoras.Count) impressora(s) lida(s)"
    if ($Testar) { Write-Host ''; Write-Host 'Modo teste: nada foi enviado.'; $impressoras | ForEach-Object { [pscustomobject]$_ } | Format-Table ip, modelo, serie, total, status_texto -AutoSize }
    else {
      $corpo = [ordered]@{ maquina = $env:COMPUTERNAME; maquina_id = (Id-Maquina); versao = $VERSAO; impressoras = $impressoras } | ConvertTo-Json -Depth 6 -Compress
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      $r = Invoke-RestMethod -Method Post -Uri ($script:cfg.url.TrimEnd('/') + '/functions/v1/coleta') -TimeoutSec 60 `
        -Headers @{ 'x-agente-token' = $script:cfg.token } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpo))
      Escrever-Log "Enviado ao AssisPrint: $($r.recebidas) recebida(s), $($r.novas) nova(s), $($r.leituras) leitura(s) gravada(s)"
      Fechar-Etapa $(if ($impressoras.Count) { 'ok' } else { 'aviso' }) $(if ($impressoras.Count) { "$($impressoras.Count) impressora(s) lida(s) em $($alvos.Count) endereços e enviada(s) ao AssisPrint" } else { "Nenhuma impressora respondeu em $($alvos.Count) endereços ($($faixas -join ', ')). Confira a rede e o SNMP." })
    }
  } catch { Escrever-Log "ERRO (impressoras): $($_.Exception.Message)"; if ($Testar) { throw }; $falhou = $true; Fechar-Etapa 'erro' "Não enviou: $($_.Exception.Message)" }
  Fechar-Etapa
} else { Etapa-Desligada 'impressoras' 'Impressoras da rede' 'Desligado na instalação (outro computador da empresa procura as impressoras)' }

# 2) Este computador e os monitores ligados nele (Meus equipamentos)
if ($script:cfg.inventario -ne $false) {
  Iniciar-Etapa 'inventario' 'Inventário deste computador'
  try { Enviar-Inventario; Fechar-Etapa 'ok' } catch { Escrever-Log "ERRO (inventário): $($_.Exception.Message)"; if ($Testar) { throw }; $falhou = $true; Fechar-Etapa 'erro' "Não enviou: $($_.Exception.Message)" }
} else { Etapa-Desligada 'inventario' 'Inventário deste computador' 'Desligado na instalação' }
# versão mostrada em "Aplicativos instalados" acompanha a do agente (também depois de se atualizar sozinho)
if (-not $Testar) { try { $reg = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AssisPrintAgente'; if ((Test-Path $reg) -and (Get-ItemProperty $reg).DisplayVersion -ne $VERSAO) { Set-ItemProperty $reg DisplayVersion $VERSAO }
  # "Desinstalar" nas Configurações roda sem elevação e a pasta do programa só abre para administradores: passa pelo UAC antes (instalações até a 1.8.0)
  $exe = Join-Path $(if ($env:ProgramW6432) { $env:ProgramW6432 } else { $env:ProgramFiles }) 'AssisPrint\AssisPrint-Agente.exe'; $desinst = "`"$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe`" -NoProfile -WindowStyle Hidden -Command `"Start-Process -Verb RunAs -FilePath '$exe' -ArgumentList '/remover'`""
  if ((Test-Path $reg) -and (Test-Path $exe) -and (Get-ItemProperty $reg).UninstallString -ne $desinst) { Set-ItemProperty $reg UninstallString $desinst } } catch { } }

# 3) Auditech: impressões feitas por este computador (servidor de impressão), se marcado na instalação
if (-not $Testar -and $script:cfg.auditech -eq $true) {
  Iniciar-Etapa 'auditech' 'Auditech (impressões deste servidor)'
  try { Enviar-Auditech; Fechar-Etapa 'ok' $(if (-not $script:etapa.linhas.Count) { 'Nenhuma impressão nova desde a última coleta' }) } catch { Escrever-Log "ERRO (Auditech): $($_.Exception.Message)"; $falhou = $true; Fechar-Etapa 'erro' "Não enviou: $($_.Exception.Message)" }
  # cotas por setor: saldo para o vigia da fila e histórico de bloqueios
  Iniciar-Etapa 'cotas' 'Cotas e cópias'
  try {
    Sincronizar-Cotas
    $c = Ler-JsonSeguro (Join-Path $DADOS 'cotas\cotas.json')
    $txt = @(); if ($c -and $c.ligadas) { $txt += 'cotas ligadas' } else { $txt += 'cotas desligadas' }
    if ($c -and $c.copias -and $c.copias.ligadas) { $txt += "cópias ligadas ($($c.copias.dias) dias)" }
    Fechar-Etapa 'ok' ("Saldo conferido com o AssisPrint: " + ($txt -join ', '))
  } catch { Escrever-Log "ERRO (cotas): $($_.Exception.Message)"; $falhou = $true; Fechar-Etapa 'erro' "Não conferiu: $($_.Exception.Message)" }
} elseif (-not $Testar) {
  Etapa-Desligada 'auditech' 'Auditech (impressões deste servidor)' 'Desligado: este computador não é o servidor de impressão'
  # Auditech desmarcado depois (painel do agente): o vigia das cotas solta a fila e sai
  try { $ErrorActionPreference = 'Continue'; $pc = Join-Path $DADOS 'cotas'
    if ((& schtasks.exe /Query /TN $COTAS_TAREFA 2>$null) -and $LASTEXITCODE -eq 0) { if (Test-Path $pc) { [IO.File]::WriteAllText((Join-Path $pc 'cotas.json'), '{"ligadas":false}') }; & schtasks.exe /Delete /TN $COTAS_TAREFA /F 2>$null | Out-Null; Escrever-Log 'Cotas: vigia da fila encerrado (Auditech desligado neste computador)' }
  } catch { } finally { $ErrorActionPreference = 'Stop' } }

# 3b) Fila central: imprimir pela fila do servidor de impressão (ligada no AssisPrint para a empresa)
if (-not $Testar) {
  Iniciar-Etapa 'fila' 'Fila central de impressão'
  try {
    Sincronizar-Fila
    $f = Ler-JsonSeguro (Join-Path $DADOS 'fila-central.json')
    if ($f -and $f.erro) { Fechar-Etapa 'aviso' $f.erro }
    elseif ($f -and @($f.conexoes).Count) { Fechar-Etapa 'ok' ("Imprime pelo servidor: " + (@($f.conexoes) -join ', ')) }
    else { Fechar-Etapa 'desligado' $(if ($script:cfg.auditech -eq $true) { 'Este computador é o servidor de impressão' } else { 'Desligada para este computador (imprime direto na impressora)' }) }
  } catch { Escrever-Log "ERRO (fila central): $($_.Exception.Message)"; Fechar-Etapa 'aviso' "Não conferiu: $($_.Exception.Message)" }
}

# 4) Versão nova publicada pela Assistech? (no máximo uma vez por hora)
if (-not $Testar -and -not $pedidoFeito -and $script:cfg.atualizacao -ne $false) {
  Iniciar-Etapa 'atualizacao' 'Atualização do agente'
  try {
    if (-not (Verificar-Atualizacao)) { try { Atualizar-Programas $null $VERSAO } catch { Escrever-Log "Atualização: não consegui trocar o app ou o programa ($($_.Exception.Message))" } }
    $a = Ler-JsonSeguro (Join-Path $DADOS 'atualizacao.json')
    $pub = if ($a) { [string]$a.versao_publicada } else { '' }
    Fechar-Etapa 'ok' $(if (-not $script:etapa.linhas.Count) { if ($pub -and [version]$pub -gt [version]$VERSAO) { "Versão $pub disponível: instala na próxima conferência" } else { "Versão $VERSAO em dia (confere a cada hora)" } })
  } catch { Escrever-Log "Atualização: não consegui conferir ($($_.Exception.Message))"; Fechar-Etapa 'aviso' "Não conferiu: $($_.Exception.Message)" }
} elseif (-not $Testar -and -not $pedidoFeito) { Etapa-Desligada 'atualizacao' 'Atualização do agente' 'Atualização automática desligada' }
if (-not $Testar) { Gravar-Painel $null }
if ($falhou) { exit 1 }
