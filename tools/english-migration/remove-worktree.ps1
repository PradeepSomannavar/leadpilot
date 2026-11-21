# Remove a ticket worktree safely AFTER its PR is merged (used by Claude/the owner, not by workers).
#   powershell -ExecutionPolicy Bypass -File C:\Users\Asus\DeskcommCRM\tools\english-migration\remove-worktree.ps1 -Ticket W1-C07 [-DeleteBranch]
# The node_modules junctions are unlinked FIRST: a recursive delete through a junction would empty the real node_modules.
param([Parameter(Mandatory = $true)][string]$Ticket, [switch]$DeleteBranch)
$root = "C:\Users\Asus\DeskcommCRM"
$wt = Join-Path "C:\Users\Asus\lp-wt" $Ticket
foreach ($rel in @("tools\english-migration\node_modules", "node_modules")) {
  $link = Join-Path $wt $rel
  if (Test-Path $link) {
    $item = Get-Item $link -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { cmd /c rmdir "$link" | Out-Null }
    else { Write-Error "$link is a real folder, not a link: refusing to continue"; exit 1 }
  }
}
git -C $root worktree remove --force $wt
if ($DeleteBranch) { git -C $root branch -D "en/$Ticket" }
git -C $root worktree prune
Write-Output "removed $wt"
