# Gera icone.ico (o ícone do AssisPrint-Agente.exe): quadrado roxo arredondado com o símbolo da Assistech em branco.
# Rode de novo só se quiser mudar o ícone; depois rode compilar.ps1.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$aqui = $PSScriptRoot

function Desenhar([int]$t) {
  $bmp = New-Object Drawing.Bitmap $t, $t, ([Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'; $g.PixelOffsetMode = 'HighQuality'; $g.Clear([Drawing.Color]::Transparent)
  # fundo: roxo em degradê, cantos arredondados
  $r = [Math]::Max(2, [int]($t * 0.22)); $m = [Math]::Max(0, [int]($t * 0.02)); $w = $t - 2 * $m
  $fundo = New-Object Drawing.Drawing2D.GraphicsPath
  $fundo.AddArc($m, $m, 2 * $r, 2 * $r, 180, 90); $fundo.AddArc($m + $w - 2 * $r, $m, 2 * $r, 2 * $r, 270, 90)
  $fundo.AddArc($m + $w - 2 * $r, $m + $w - 2 * $r, 2 * $r, 2 * $r, 0, 90); $fundo.AddArc($m, $m + $w - 2 * $r, 2 * $r, 2 * $r, 90, 90); $fundo.CloseFigure()
  $grad = New-Object Drawing.Drawing2D.LinearGradientBrush ([Drawing.Point]::new(0, 0)), ([Drawing.Point]::new($t, $t)), ([Drawing.Color]::FromArgb(0x6A, 0x45, 0xFF)), ([Drawing.Color]::FromArgb(0x2A, 0x10, 0x9A))
  $g.FillPath($grad, $fundo)
  # símbolo (desenho de 120 x 80 do simbolo.svg), centralizado
  $esc = $t * 0.74 / 120; $dx = ($t - 120 * $esc) / 2; $dy = ($t - 80 * $esc) / 2
  $P = { param($x, $y) [Drawing.PointF]::new($dx + $x * $esc, $dy + $y * $esc) }
  $branco = [Drawing.Color]::White
  $caneta = New-Object Drawing.Pen $branco, ([float][Math]::Max(1.2, 5 * $esc * ($(if ($t -le 24) { 1.4 } else { 1 }))))
  $caneta.StartCap = 'Round'; $caneta.EndCap = 'Round'
  $g.DrawBezier($caneta, (& $P 30 14), (& $P 14 18), (& $P 4 28), (& $P 8 38))
  $g.DrawBezier($caneta, (& $P 90 66), (& $P 106 62), (& $P 116 52), (& $P 112 42))
  $a = [Drawing.PointF[]]@((& $P 52 10), (& $P 70 10), (& $P 86 66), (& $P 70 66), (& $P 61 30), (& $P 50 66), (& $P 36 66))
  $g.FillPolygon((New-Object Drawing.SolidBrush $branco), $a)
  $g.Dispose(); return $bmp
}

$tamanhos = 16, 20, 24, 32, 40, 48, 64, 128, 256
$pngs = foreach ($t in $tamanhos) { $b = Desenhar $t; $ms = New-Object IO.MemoryStream; $b.Save($ms, [Drawing.Imaging.ImageFormat]::Png); $b.Dispose(); , $ms.ToArray() }

# arquivo .ico com as imagens em PNG (aceito pelo Windows Vista em diante)
$saida = New-Object IO.MemoryStream; $bw = New-Object IO.BinaryWriter $saida
$bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]$tamanhos.Count)
$pos = 6 + 16 * $tamanhos.Count
for ($i = 0; $i -lt $tamanhos.Count; $i++) {
  $t = $tamanhos[$i]; $d = $pngs[$i]
  $bw.Write([byte]($t % 256)); $bw.Write([byte]($t % 256)); $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([UInt16]1); $bw.Write([UInt16]32); $bw.Write([UInt32]$d.Length); $bw.Write([UInt32]$pos); $pos += $d.Length
}
foreach ($d in $pngs) { $bw.Write($d) }
[IO.File]::WriteAllBytes((Join-Path $aqui 'icone.ico'), $saida.ToArray())
[IO.File]::WriteAllBytes((Join-Path $aqui 'icone-256.png'), $pngs[-1])
"icone.ico gerado ($($saida.Length) bytes)"
