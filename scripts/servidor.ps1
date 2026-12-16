# Servidor local simples para abrir o sistema em http://localhost:8080
# Uso: clique com o botão direito > "Executar com o PowerShell" ou rode:
#   powershell -ExecutionPolicy Bypass -File scripts\servidor.ps1
param([int]$Porta = 8080)
$raiz = Split-Path -Parent $PSScriptRoot
$tipos = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript; charset=utf-8'; '.css'='text/css; charset=utf-8';
  '.svg'='image/svg+xml'; '.png'='image/png'; '.jpg'='image/jpeg'; '.json'='application/json'; '.ico'='image/x-icon' }
$http = New-Object System.Net.HttpListener
$http.Prefixes.Add("http://localhost:$Porta/")
$http.Start()
Write-Host "Assistech Gestão Comercial rodando em http://localhost:$Porta  (Ctrl+C para parar)"
try {
  while ($http.IsListening) {
    $ctx = $http.GetContext()
    try {
    $caminho = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart('/'))
    if (-not $caminho) { $caminho = 'index.html' }
    $arq = [IO.Path]::GetFullPath((Join-Path $raiz $caminho))
    if ($arq.StartsWith($raiz) -and (Test-Path $arq -PathType Leaf)) {
      $bytes = [IO.File]::ReadAllBytes($arq)
      $ext = [IO.Path]::GetExtension($arq).ToLower()
      $ctx.Response.ContentType = $(if ($tipos[$ext]) { $tipos[$ext] } else { 'application/octet-stream' })
      $ctx.Response.Headers.Add('Cache-Control', 'no-cache')
      $ctx.Response.ContentLength64 = $bytes.Length
      if ($ctx.Request.HttpMethod -ne 'HEAD') { $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length) }
    } else { $ctx.Response.StatusCode = 404 }
    } catch { Write-Host "Aviso: $($_.Exception.Message)" }
    try { $ctx.Response.Close() } catch {}
  }
} finally { $http.Stop() }
