# Create (or reuse) an isolated worktree for one ticket, so parallel sessions never share a folder.
#   powershell -ExecutionPolicy Bypass -File C:\Users\Asus\DeskcommCRM\tools\english-migration\new-worktree.ps1 -Ticket W1-C07
# Result: C:\Users\Asus\lp-wt\W1-C07 on branch en/W1-C07 (from origin/feat/english-code), node_modules linked (no install).
param([Parameter(Mandatory = $true)][string]$Ticket)
$ErrorActionPreference = "Stop"
$root = "C:\Users\Asus\DeskcommCRM"
$base = "C:\Users\Asus\lp-wt"
$wt = Join-Path $base $Ticket
$branch = "en/$Ticket"
New-Item -ItemType Directory -Force $base | Out-Null

git -C $root fetch -q origin
if (-not (Test-Path $wt)) {
  $exists = git -C $root branch --list $branch
  if ($exists) { git -C $root worktree add -q $wt $branch }
  else { git -C $root worktree add -q -b $branch $wt origin/feat/english-code }
}
# link the big dependency folders instead of installing them again
foreach ($rel in @("node_modules", "tools\english-migration\node_modules")) {
  $link = Join-Path $wt $rel
  $target = Join-Path $root $rel
  if (-not (Test-Path $link) -and (Test-Path $target)) { New-Item -ItemType Junction -Path $link -Target $target | Out-Null }
}
Write-Output "WORKTREE=$wt"
Write-Output "BRANCH=$branch"
Write-Output "Work ONLY inside $wt"
