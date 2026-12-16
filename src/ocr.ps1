param(
  [Parameter(Mandatory)] [string]$Path,
  # Regions to read, "x,y,w,h,scale[,mode];..." in image pixels. Empty = the whole image at 1x.
  # mode "inv<c>" (e.g. inv2): grayscale, inverted, contrast c around mid-gray.
  [string]$Passes = ''
)
# Reads text from an image with the OCR built into Windows (Windows.Media.Ocr): nothing to install.
# Each pass crops a region and scales it up first, because the game's small font reads better big.
# Prints JSON: { width, height, passes: [{ crop, scale, words: [{ t, x, y, w, h, line }] }] },
# with word boxes in the original image's pixels.
$ErrorActionPreference = 'Stop'
# The console code page would turn characters like the OCR's "•" into control bytes.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
function Await($op, [type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(); $task.Result }

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$img = [System.Drawing.Bitmap]::FromFile((Resolve-Path $Path))
$specs = if ($Passes) { $Passes.Split(';') } else { @("0,0,$($img.Width),$($img.Height),1") }
$tmp = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), "poemarket-ocr-$PID.png")
$out = @()
try {
  foreach ($spec in $specs) {
    $parts = $spec.Split(',')
    $x, $y, $w, $h, $s = $parts[0..4] | ForEach-Object { [double]$_ }
    $mode = if ($parts.Count -gt 5) { $parts[5] } else { '' }
    $rect = New-Object System.Drawing.Rectangle ([int]$x), ([int]$y), ([int]$w), ([int]$h)
    $rect.Intersect((New-Object System.Drawing.Rectangle 0, 0, $img.Width, $img.Height))
    $bmp = New-Object System.Drawing.Bitmap ([int]($rect.Width * $s)), ([int]($rect.Height * $s))
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = 'HighQualityBicubic'
    $dest = New-Object System.Drawing.Rectangle 0, 0, $bmp.Width, $bmp.Height
    if ($mode -match '^inv([\d.]+)$') {
      # The game's light text on dark brown becomes black on white: Windows OCR then reads short
      # ratios ("1 : 8", "7 : 1") it skips otherwise. Measured 15/12: 3x and more wash the text out.
      $c = [double]$Matches[1]
      $r = -0.299 * $c; $gn = -0.587 * $c; $b = -0.114 * $c; $o = 0.5 + 0.5 * $c
      $cm = New-Object System.Drawing.Imaging.ColorMatrix (, [single[][]]@(
        [single[]]@($r, $r, $r, 0, 0), [single[]]@($gn, $gn, $gn, 0, 0), [single[]]@($b, $b, $b, 0, 0),
        [single[]]@(0, 0, 0, 1, 0), [single[]]@($o, $o, $o, 0, 1)))
      $attrs = New-Object System.Drawing.Imaging.ImageAttributes
      $attrs.SetColorMatrix($cm)
      $g.DrawImage($img, $dest, $rect.X, $rect.Y, $rect.Width, $rect.Height, 'Pixel', $attrs)
      $attrs.Dispose()
    } else {
      $g.DrawImage($img, $dest, $rect, 'Pixel')
    }
    $g.Dispose()
    $bmp.Save($tmp, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()

    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($tmp)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $stream.Dispose()

    $words = @()
    $line = 0
    foreach ($l in $result.Lines) {
      foreach ($word in $l.Words) {
        $r = $word.BoundingRect
        $words += [ordered]@{
          t = $word.Text; line = $line
          x = [math]::Round($r.X / $s + $rect.X); y = [math]::Round($r.Y / $s + $rect.Y)
          w = [math]::Round($r.Width / $s); h = [math]::Round($r.Height / $s)
        }
      }
      $line++
    }
    $out += [ordered]@{ crop = @($rect.X, $rect.Y, $rect.Width, $rect.Height); scale = $s; words = $words }
  }
} finally {
  $img.Dispose()
  if (Test-Path $tmp) { Remove-Item $tmp }
}
[ordered]@{ width = $img.Width; height = $img.Height; passes = $out } | ConvertTo-Json -Depth 6 -Compress
