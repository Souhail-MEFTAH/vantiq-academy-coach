# Turns walkthrough.pptx into walkthrough.mp4 with PowerPoint: fades between slides, a slow zoom on every
# screenshot, per-slide timings from timings.json. Also saves walkthrough-timed.pptx (record a voiceover there
# with Slide Show > Record, then File > Export > Create a Video).
param([int]$Height = 1080, [int]$Fps = 30, [int]$Quality = 90)

$dir = $PSScriptRoot
$src = Join-Path $dir 'walkthrough.pptx'
$timed = Join-Path $dir 'walkthrough-timed.pptx'
$mp4 = Join-Path $dir 'walkthrough.mp4'
$timings = Get-Content (Join-Path $dir 'timings.json') -Raw | ConvertFrom-Json

$ppt = New-Object -ComObject PowerPoint.Application
$before = $ppt.Presentations.Count
$pres = $ppt.Presentations.Open($src, $false, $false, $false)
try {
  $i = 0
  foreach ($slide in $pres.Slides) {
    $t = $timings[$i]; $i++
    $tr = $slide.SlideShowTransition
    $tr.EntryEffect = 3849          # ppEffectFadeSmoothly
    $tr.Duration = 0.6
    $tr.AdvanceOnClick = 0
    $tr.AdvanceOnTime = -1
    $tr.AdvanceTime = [double]$t.seconds
    if ($t.zoom) {
      $shape = $null
      foreach ($s in $slide.Shapes) { if ($s.Name -eq 'Frame') { $shape = $s } }
      if ($shape) {
        # Grow/Shrink to 103% over the whole slide, starting with the slide: a slow push-in.
        $fx = $slide.TimeLine.MainSequence.AddEffect($shape, 59, 0, 2)   # msoAnimEffectGrowShrink, trigger: with previous
        $fx.Timing.Duration = [double]$t.seconds
        $fx.Timing.SmoothStart = 0
        $fx.Timing.SmoothEnd = 0
        $fx.Behaviors.Item(1).ScaleEffect.ByX = 103
        $fx.Behaviors.Item(1).ScaleEffect.ByY = 103
        # Keep the caption above the zooming screenshot.
        $shape.ZOrder(1)           # msoSendToBack
      }
    }
  }
  if (Test-Path $timed) { Remove-Item $timed -Confirm:$false }
  $pres.SaveCopyAs($timed)
  if (Test-Path $mp4) { Remove-Item $mp4 -Confirm:$false }
  $pres.CreateVideo($mp4, $true, 5, $Height, $Fps, $Quality)
  $start = Get-Date
  while ($pres.CreateVideoStatus -eq 1 -or $pres.CreateVideoStatus -eq 2) {
    Start-Sleep -Seconds 2
    if (((Get-Date) - $start).TotalMinutes -gt 15) { throw 'Video export took longer than 15 minutes' }
  }
  $status = $pres.CreateVideoStatus
  "status $status (3 = done) after $([int]((Get-Date) - $start).TotalSeconds)s"
} finally {
  $pres.Close()
  if ($before -eq 0) { $ppt.Quit() }
}
if (Test-Path $mp4) { "{0:N1} MB  {1}" -f ((Get-Item $mp4).Length / 1MB), $mp4 }