# Publica uma versão nova do agente: todos os computadores liberados se atualizam sozinhos em até 1 hora.
#  1) mude $VERSAO no agente.ps1 (ex.: '1.5.0' -> '1.5.1');
#  2) rode este script: ele CRIPTOGRAFA o agente (AES-256), ASSINA com a chave privada da Assistech e envia ao
#     AssisPrint (função agente-pacote). O pacote não fica no site nem no GitHub: só é entregue a computadores com
#     token válido. Também recompila o instalador (.exe), que não leva o agente dentro.
#  3) faça o commit e publique o site (para o instalador novo ir junto).
# -Percentual 10  libera só para ~10% dos computadores (teste); depois rode de novo com 100.
# As duas chaves ficam FORA do repositório (Documentos\assisprint). Guarde cópias de segurança delas:
#   chave-atualizacao-agente.xml  assina as versões (sem ela, nenhuma versão é aceita)
#   chave-pacote-agente.bin       criptografa o agente (o .exe leva esta chave embaralhada)
param(
  [int]$Percentual = 100,
  [string]$Chave = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'assisprint\chave-atualizacao-agente.xml'),
  [string]$ChavePacote = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'assisprint\chave-pacote-agente.bin'),
  [string]$Url = 'https://oixkzrwjpxxlhuymethx.supabase.co'
)
$ErrorActionPreference = 'Stop'
$aqui = $PSScriptRoot
$ps1 = Join-Path $aqui 'agente.ps1'
foreach ($k in @($Chave, $ChavePacote)) { if (-not (Test-Path $k)) { throw "Chave não encontrada: $k" } }
$bytes = [IO.File]::ReadAllBytes($ps1)
if ([Text.Encoding]::UTF8.GetString($bytes) -notmatch "\`$VERSAO = '(\d+\.\d+\.\d+)'") { throw 'Não achei $VERSAO no agente.ps1' }
$versao = $Matches[1]
$e = $null; [void][Management.Automation.Language.Parser]::ParseFile($ps1, [ref]$null, [ref]$e)
if ($e.Count) { throw "O agente.ps1 tem erro de sintaxe: $($e[0].Message)" }
$Percentual = [Math]::Max(0, [Math]::Min(100, $Percentual))

# criptografa: IV (16 bytes) + AES-256-CBC
$aes = [Security.Cryptography.Aes]::Create(); $aes.Key = [IO.File]::ReadAllBytes($ChavePacote); $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'; $aes.GenerateIV()
$cifra = $aes.CreateEncryptor().TransformFinalBlock($bytes, 0, $bytes.Length)
$pacote = New-Object byte[] (16 + $cifra.Length); [Array]::Copy($aes.IV, 0, $pacote, 0, 16); [Array]::Copy($cifra, 0, $pacote, 16, $cifra.Length)
$sha = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($pacote) | ForEach-Object { $_.ToString('x2') })

# assina "AssisPrint-Agente|versao|percentual|sha256"
$rsa = New-Object Security.Cryptography.RSACryptoServiceProvider; $rsa.FromXmlString((Get-Content $Chave -Raw))
$assinatura = [Convert]::ToBase64String($rsa.SignData([Text.Encoding]::UTF8.GetBytes("AssisPrint-Agente|$versao|$Percentual|$sha"), 'SHA256'))

$corpo = @{ acao = 'publicar'; versao = $versao; percentual = $Percentual; sha256 = $sha; dados = [Convert]::ToBase64String($pacote); assinatura = $assinatura } | ConvertTo-Json -Compress
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try {
  $r = Invoke-RestMethod -Method Post -Uri ($Url.TrimEnd('/') + '/functions/v1/agente-pacote') -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpo)) -TimeoutSec 60
} catch {
  $msg = $_.ErrorDetails.Message; if (-not $msg) { $msg = $_.Exception.Message }
  throw "O AssisPrint recusou a publicação: $msg"
}
# o instalador (.exe) é recompilado junto (ele não leva o agente, só a versão e a chave do pacote)
& (Join-Path $aqui 'instalador\compilar.ps1') | Out-Null
"Versão $($r.versao) publicada para $($r.percentual)% dos computadores. Instalador recompilado: faça o commit e publique o site."
