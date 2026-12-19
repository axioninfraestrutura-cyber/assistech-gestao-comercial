# Publica uma versão nova do agente para TODOS os computadores se atualizarem sozinhos (em até 1 hora).
#  1) mude $VERSAO no agente.ps1 (ex.: '1.4.0' -> '1.4.1');
#  2) rode este script: ele ASSINA o agente.ps1 com a chave privada da Assistech e prepara a pasta atualizacao/;
#  3) faça o commit e publique o site (a pasta atualizacao/ vai junto).
# -Percentual 10  libera só para ~10% dos computadores (teste); depois rode de novo com 100.
# A chave privada fica FORA do repositório (pasta Documentos\assisprint). Sem ela não dá para publicar atualização,
# e sem a assinatura certa os agentes recusam o arquivo. Guarde uma cópia de segurança dela.
param([int]$Percentual = 100, [string]$Chave = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'assisprint\chave-atualizacao-agente.xml'))
$ErrorActionPreference = 'Stop'
$aqui = $PSScriptRoot
$ps1 = Join-Path $aqui 'agente.ps1'
$destino = Join-Path $aqui 'atualizacao'
if (-not (Test-Path $Chave)) { throw "Chave privada não encontrada: $Chave" }
$bytes = [IO.File]::ReadAllBytes($ps1)
if ([Text.Encoding]::UTF8.GetString($bytes) -notmatch "\`$VERSAO = '([\d.]+)'") { throw 'Não achei $VERSAO no agente.ps1' }
$versao = $Matches[1]
$e = $null; [void][Management.Automation.Language.Parser]::ParseFile($ps1, [ref]$null, [ref]$e)
if ($e.Count) { throw "O agente.ps1 tem erro de sintaxe: $($e[0].Message)" }
$anterior = Join-Path $destino 'versao.json'
if (Test-Path $anterior) {
  $v = (Get-Content $anterior -Raw | ConvertFrom-Json).versao
  if ([version]$versao -lt [version]$v) { throw "A versão $versao é menor que a publicada ($v). Aumente o `$VERSAO." }
}
$rsa = New-Object Security.Cryptography.RSACryptoServiceProvider; $rsa.FromXmlString((Get-Content $Chave -Raw))
$assinatura = $rsa.SignData($bytes, 'SHA256')
New-Item -ItemType Directory -Force $destino | Out-Null
[IO.File]::WriteAllBytes((Join-Path $destino 'agente.ps1'), $bytes)
[IO.File]::WriteAllText((Join-Path $destino 'agente.ps1.assinatura'), [Convert]::ToBase64String($assinatura))
$sha = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') })
$info = [ordered]@{ versao = $versao; percentual = [Math]::Max(0, [Math]::Min(100, $Percentual)); publicado_em = (Get-Date).ToString('o'); sha256 = $sha }
[IO.File]::WriteAllText($anterior, ($info | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
# o instalador (.exe) leva a mesma versão para os computadores novos
& (Join-Path $aqui 'instalador\compilar.ps1') | Out-Null
"Versão $versao assinada para $($info.percentual)% dos computadores. Agora faça o commit e publique o site."
