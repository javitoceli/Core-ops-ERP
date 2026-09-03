# ── scripts/brand/gen-pwa-icons.ps1 ─────────────────────────────────────────
# Genera los íconos de la app instalable (manifest + favicon + apple-icon) a
# partir del isotipo "IEC" del wordmark public/brand/iec-logo.png, sin
# dependencias npm (System.Drawing de .NET, disponible en Windows PowerShell).
#
#   powershell -ExecutionPolicy Bypass -File scripts/brand/gen-pwa-icons.ps1
#
# Salida:
#   public/icons/icon-192.png      · purpose "any"      (esquinas redondeadas)
#   public/icons/icon-512.png      · purpose "any"
#   public/icons/maskable-512.png  · purpose "maskable" (fondo a sangre, zona segura)
#   app/icon.png                   · favicon (64 px)
#   app/apple-icon.png             · apple-touch-icon (180 px)
#
# Fondo = --bg del tema por defecto (oscuro, app/globals.css). El isotipo es el
# recorte blanco del wordmark (x 0..107 de 300, alto completo).

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$logoPath = Join-Path $root 'public\brand\iec-logo.png'
$iconsDir = Join-Path $root 'public\icons'
if (-not (Test-Path $iconsDir)) { New-Item -ItemType Directory -Path $iconsDir | Out-Null }

# --bg del tema oscuro (globals.css :root).
$bg = [System.Drawing.Color]::FromArgb(255, 13, 15, 14)

$logo = New-Object System.Drawing.Bitmap $logoPath
# Isotipo "IEC" = columnas 0..107 del wordmark (el resto es la barra + el texto).
$markRect = New-Object System.Drawing.Rectangle 0, 0, 107, $logo.Height
$mark = $logo.Clone($markRect, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)

function New-Icon {
  param(
    [int]$Size,
    [double]$MarkWidthRatio,   # ancho del isotipo relativo al ícono
    [double]$CornerRatio,      # radio de esquina relativo al ícono (0 = a sangre)
    [string]$OutPath
  )
  $bmp = New-Object System.Drawing.Bitmap $Size, $Size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $brush = New-Object System.Drawing.SolidBrush $bg
  if ($CornerRatio -le 0) {
    $g.FillRectangle($brush, 0, 0, $Size, $Size)
  } else {
    $r = [int][Math]::Round($Size * $CornerRatio)
    $d = $r * 2
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddArc(0, 0, $d, $d, 180, 90)
    $path.AddArc($Size - $d, 0, $d, $d, 270, 90)
    $path.AddArc($Size - $d, $Size - $d, $d, $d, 0, 90)
    $path.AddArc(0, $Size - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    $g.FillPath($brush, $path)
    $path.Dispose()
  }
  $brush.Dispose()

  $w = [int][Math]::Round($Size * $MarkWidthRatio)
  $h = [int][Math]::Round($w * $mark.Height / $mark.Width)
  $x = [int](($Size - $w) / 2)
  $y = [int](($Size - $h) / 2)
  $g.DrawImage($mark, $x, $y, $w, $h)

  $g.Dispose()
  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output ("{0} ({1}x{1})" -f $OutPath, $Size)
}

New-Icon -Size 192 -MarkWidthRatio 0.62 -CornerRatio 0.2 -OutPath (Join-Path $iconsDir 'icon-192.png')
New-Icon -Size 512 -MarkWidthRatio 0.62 -CornerRatio 0.2 -OutPath (Join-Path $iconsDir 'icon-512.png')
New-Icon -Size 512 -MarkWidthRatio 0.5  -CornerRatio 0   -OutPath (Join-Path $iconsDir 'maskable-512.png')
New-Icon -Size 64  -MarkWidthRatio 0.7  -CornerRatio 0.2 -OutPath (Join-Path $root 'app\icon.png')
New-Icon -Size 180 -MarkWidthRatio 0.62 -CornerRatio 0   -OutPath (Join-Path $root 'app\apple-icon.png')

$mark.Dispose()
$logo.Dispose()
