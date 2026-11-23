<#
  Daftarkan autopilot harian ke Windows Task Scheduler (folder \ReelsAutopilot\).
  Jam diambil dari reels.config.json -> schedule.times, atau override:
    powershell -ExecutionPolicy Bypass -File scripts\schedule-install.ps1 -Times 08:00,20:00
  Task berjalan sebagai user ini saat user sedang login (Claude Code & token ada di profil user).
  Kalau PC mati/tidur saat jadwal, task dijalankan begitu PC menyala lagi (StartWhenAvailable).
#>
param([string[]]$Times)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$taskPath = "\ReelsAutopilot\"

if (-not $Times -or $Times.Count -eq 0) {
  $config = Get-Content -LiteralPath (Join-Path $root "reels.config.json") -Raw | ConvertFrom-Json
  $Times = @($config.schedule.times)
}
if (-not $Times -or $Times.Count -eq 0) { throw "Tidak ada jam di reels.config.json -> schedule.times" }
foreach ($time in $Times) {
  if ($time -notmatch '^([01]\d|2[0-3]):[0-5]\d$') { throw "Format jam salah: '$time' (pakai HH:mm, mis. 19:00)" }
}
Get-Command npm.cmd -ErrorAction Stop | Out-Null

# Ganti seluruh jadwal lama supaya jam yang dihapus dari config ikut hilang.
Get-ScheduledTask -TaskPath $taskPath -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false

$runner = Join-Path $root "scripts\run-autopilot.ps1"
foreach ($time in $Times) {
  $name = "Autopilot-" + ($time -replace ":", "")
  $action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$runner`"" `
    -WorkingDirectory $root
  $trigger = New-ScheduledTaskTrigger -Daily -At $time
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $name -TaskPath $taskPath -Action $action -Trigger $trigger -Settings $settings `
    -Description "Reels Autopilot: ide -> video (Claude + Remotion) -> posting Instagram/YouTube/TikTok" | Out-Null
  Write-Host "Terjadwal setiap hari jam $time  (Task Scheduler > ReelsAutopilot > $name)"
}
Write-Host "Log jadwal: $root\logs\scheduler.log"
