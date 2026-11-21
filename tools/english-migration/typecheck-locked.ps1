# Run `pnpm typecheck` in the current worktree, but only ONE at a time across all sessions:
# this PC has 16 GB RAM and two typechecks at once run out of memory.
#   powershell -ExecutionPolicy Bypass -File C:\Users\Asus\DeskcommCRM\tools\english-migration\typecheck-locked.ps1
# Run it from inside your worktree. Exit code = typecheck's exit code.
$lock = "C:\Users\Asus\lp-wt\.typecheck.lock"
New-Item -ItemType Directory -Force "C:\Users\Asus\lp-wt" | Out-Null
$waited = 0
while ($true) {
  try { New-Item -ItemType Directory -Path $lock -ErrorAction Stop | Out-Null; break }
  catch {
    # a lock older than 20 minutes is left over from a crashed session
    $age = (Get-Date) - (Get-Item $lock).CreationTime
    if ($age.TotalMinutes -gt 20) { Remove-Item $lock -Force -Recurse -ErrorAction SilentlyContinue; continue }
    if ($waited % 60 -eq 0) { Write-Output "waiting for another session's typecheck ($waited s)..." }
    Start-Sleep -Seconds 15; $waited += 15
  }
}
try {
  $env:NODE_OPTIONS = "--max-old-space-size=6144"
  pnpm -s typecheck
  $code = $LASTEXITCODE
} finally {
  Remove-Item $lock -Force -Recurse -ErrorAction SilentlyContinue
}
Write-Output "typecheck exit=$code"
exit $code
