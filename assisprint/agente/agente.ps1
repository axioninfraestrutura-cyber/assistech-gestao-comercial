# AssisPrint - Agente coletor de impressoras (Windows PowerShell 5.1 ou mais novo)
# Procura impressoras na rede do cliente por SNMP (Printer-MIB, padrão de mercado), lê contador de páginas,
# número de série, modelo, status e nível de toner, e envia para o AssisPrint.
# Roda a cada 15 minutos pela tarefa agendada criada pelo instalador. Não precisa de nada instalado além do Windows.
#
# Uso manual:
#   powershell -ExecutionPolicy Bypass -File agente.ps1            -> coleta e envia
#   powershell -ExecutionPolicy Bypass -File agente.ps1 -Testar    -> só mostra o que encontrou, sem enviar
param([switch]$Testar, [string]$Config = "$PSScriptRoot\config.json")

$ErrorActionPreference = 'Stop'
$VERSAO = '1.1.0'
$PASTA = if ($PSScriptRoot) { $PSScriptRoot } else { $env:TEMP }
$LOG = Join-Path $PASTA 'agente.log'

function Escrever-Log([string]$msg) {
  $linha = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $msg
  if ($Testar) { Write-Host $linha }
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
    if (-not $extra -or -not $extra.fabricante -or "$fab $modelo" -notmatch $extra.fabricante) { continue }
    $e = Snmp-Get $ip @($extra.oid_pb, $extra.oid_cor | Where-Object { $_ })
    if ($e) { if ($extra.oid_pb -and $e[$extra.oid_pb] -is [long]) { $imp.pb = $e[$extra.oid_pb] }; if ($extra.oid_cor -and $e[$extra.oid_cor] -is [long]) { $imp.cor = $e[$extra.oid_cor] } }
  }
  return $imp
}

# ============================== Execução ==============================
try {
  if (-not (Test-Path $Config)) { throw "Arquivo de configuração não encontrado: $Config" }
  $script:cfg = Get-Content -Raw -Encoding UTF8 $Config | ConvertFrom-Json
  if (-not $script:cfg.comunidade) { $script:cfg | Add-Member comunidade 'public' -Force }

  $faixas = @($script:cfg.faixas | Where-Object { $_ })
  if (-not $faixas) { $faixas = Redes-Locais }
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

  if ($Testar) { Write-Host ''; Write-Host 'Modo teste: nada foi enviado.'; $impressoras | ForEach-Object { [pscustomobject]$_ } | Format-Table ip, modelo, serie, total, status_texto -AutoSize; return }

  $corpo = [ordered]@{ maquina = $env:COMPUTERNAME; versao = $VERSAO; impressoras = $impressoras } | ConvertTo-Json -Depth 6 -Compress
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $r = Invoke-RestMethod -Method Post -Uri ($script:cfg.url.TrimEnd('/') + '/functions/v1/coleta') -TimeoutSec 60 `
    -Headers @{ 'x-agente-token' = $script:cfg.token } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpo))
  Escrever-Log "Enviado ao AssisPrint: $($r.recebidas) recebida(s), $($r.novas) nova(s), $($r.leituras) leitura(s) gravada(s)"
} catch {
  Escrever-Log "ERRO: $($_.Exception.Message)"
  if ($Testar) { throw }
  exit 1
}
