# Crops and scales the stills of scripts/personal/gallery-shots.mjs (.sandbox/gallery/site) into the PA Studio site's
# assets, as JPEG. Windows' own imaging; no extra tools. DEVELOPER TOOL.
#   powershell -File scripts/personal/site-crops.ps1
Add-Type -AssemblyName System.Drawing
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$src = Join-Path $root '.sandbox\gallery\site'
$dst = Join-Path $root 'pastudio-site\assets'
$jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$q = New-Object System.Drawing.Imaging.EncoderParameters 1
$q.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]88)

function Save-Crop($name, $out, $x, $y, $w, $h, $outW) {
  $img = [System.Drawing.Image]::FromFile((Join-Path $src "$name.png"))
  try {
    $outH = [int][math]::Round($h * $outW / $w)
    $bmp = New-Object System.Drawing.Bitmap $outW, $outH
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, $outW, $outH), (New-Object System.Drawing.Rectangle $x, $y, $w, $h), [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()
    $bmp.Save((Join-Path $dst $out), $jpeg, $q)
    $bmp.Dispose()
    "{0}  {1}x{2}  {3:N0} KB" -f $out, $outW, $outH, ((Get-Item (Join-Path $dst $out)).Length / 1KB)
  } finally { $img.Dispose() }
}

Save-Crop 'd-home' 'shot-home.jpg' 0 0 2880 1800 2000
Save-Crop 'p-u' 'shot-phone-apps.jpg' 0 0 1128 2440 564
foreach ($a in 'clients', 'stock', 'service', 'production') { Save-Crop "d-run-$a" "shot-app-$a.jpg" 0 16 2000 760 1600 }

# the story of the landing page (scripts/personal/story-shots.mjs)
$src = Join-Path $root '.sandbox\story'
if (Test-Path $src) {
  Save-Crop 'd-chat-lists' 'story-hero.jpg' 0 0 2880 1800 2000
  Save-Crop 'd-chat-lists' 'story-lists.jpg' 780 190 1560 975 1600
  Save-Crop 'd-app-change' 'story-app.jpg' 0 0 2880 1800 1600
  Save-Crop 'd-chat-owes' 'story-owes.jpg' 780 190 1560 975 1600
  Save-Crop 'd-today' 'story-today.jpg' 640 180 2176 1360 1600
  Save-Crop 'p-chat-bill' 'story-phone-bill.jpg' 0 0 1170 2532 564
  Save-Crop 'p-today' 'story-phone-today.jpg' 0 0 1170 2532 564
}
