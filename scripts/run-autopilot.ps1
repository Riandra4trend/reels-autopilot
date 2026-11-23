# Dipanggil oleh Windows Task Scheduler (lihat schedule-install.ps1). Jalankan 1 siklus autopilot.
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
New-Item -ItemType Directory -Force -Path (Join-Path $root "logs") | Out-Null
cmd.exe /d /c "npm run autopilot >> logs\scheduler.log 2>&1"
exit $LASTEXITCODE
