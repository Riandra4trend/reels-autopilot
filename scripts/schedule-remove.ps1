# Hapus semua jadwal autopilot dari Windows Task Scheduler.
$tasks = @(Get-ScheduledTask -TaskPath "\ReelsAutopilot\" -ErrorAction SilentlyContinue)
$tasks | Unregister-ScheduledTask -Confirm:$false
Write-Host "Jadwal ReelsAutopilot dihapus ($($tasks.Count) task)."
