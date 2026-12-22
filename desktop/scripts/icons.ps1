# Menggambar ikon: dua perhentian pada satu jalur.
Add-Type -AssemblyName System.Drawing
$out = Join-Path $PSScriptRoot '..\assets'
function New-Icon([int]$n, [string]$name, [bool]$plate) {
  $b = New-Object Drawing.Bitmap $n, $n
  $g = [Drawing.Graphics]::FromImage($b); $g.SmoothingMode = 'AntiAlias'; $g.ScaleTransform($n / 100, $n / 100)
  $ink = [Drawing.Color]::FromArgb(23, 25, 28); $yellow = [Drawing.Color]::FromArgb(255, 198, 26)
  if ($plate) {
    $p = New-Object Drawing.Drawing2D.GraphicsPath
    foreach ($a in @(@(2, 2, 180), @(54, 2, 270), @(54, 54, 0), @(2, 54, 90))) { $p.AddArc($a[0], $a[1], 44, 44, $a[2], 90) }
    $p.CloseFigure(); $g.FillPath((New-Object Drawing.SolidBrush $ink), $p); $s = 1.0
  } else { $g.TranslateTransform(50, 50); $g.ScaleTransform(1.5, 1.5); $g.TranslateTransform(-50, -50) }
  $g.DrawLine((New-Object Drawing.Pen $yellow, 10), 32, 68, 68, 32)
  foreach ($c in @(@(32, 68), @(68, 32))) {
    $g.FillEllipse((New-Object Drawing.SolidBrush $yellow), $c[0] - 15, $c[1] - 15, 30, 30)
    $g.FillEllipse((New-Object Drawing.SolidBrush $ink), $c[0] - 6.5, $c[1] - 6.5, 13, 13)
  }
  $g.Dispose(); $b.Save((Join-Path $out $name), [Drawing.Imaging.ImageFormat]::Png); $b.Dispose()
}
New-Icon 512 'icon.png' $true; New-Icon 32 'tray.png' $false; New-Icon 64 'tray@2x.png' $false
