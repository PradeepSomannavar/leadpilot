#!/usr/bin/env bash
# It proves that the HostGator kit (`curl | bash`'s entry) and the WAHA
# runbook also send the operator to the port where the VPS's SSH actually listens.
#
#   bash tests/shell/kit-hostgator-porta-ssh-restante.test.sh
#
# The defect it has is the same as #2568 — HostGator's VPS listens to SSH on
# 22022, not on 22 —, in the three files that that PR didn't touch:
# `comecar.sh` (the first thing the installer sees), the kit's README and the
# WAHA runbook. Sending `ssh root@IP` leads to 22 and receives a closed door;
# releasing `ufw allow 22/tcp` and activating ufw locks the person out of the server.
#
# Measure the text, because it is what the person copies and pastes. Nothing here opens a network connection.
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMECAR="$RAIZ/hostgator-setup-kit/comecar.sh"
README_KIT="$RAIZ/hostgator-setup-kit/README.md"
RUNBOOK="$RAIZ/docs/runbooks/waha-hostgator.md"

FAILS=0
check() { if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi; }

# Every ssh command that points to a host (`ssh user@host`) — in a block or in
# backticks, because both ways are what the person copies. `-p 22022` has to be on the
# SAME line; the line that only contains the key (`.ssh/authorized_keys`) does not match `@`.
ssh_sem_porta() { grep -nE '(^|[[:space:]`])ssh[[:space:]]+[^[:space:]`]*@' "$1" | grep -vE '(^|[[:space:]])-p[[:space:]]*22022([[:space:]]|$)'; }
scp_sem_porta() { grep -nE '(^|[[:space:]`])scp[[:space:]]+[^[:space:]`]*@' "$1" | grep -vE '(^|[[:space:]])-P[[:space:]]*22022([[:space:]]|$)'; }

# Every occurrence of `ufw allow` that mentions the ssh port (22) must
# mention 22022. Segment by line so grep's `-` does not mask the entire occurrence.
ufw_ssh_sem_22022() {
  grep -oE 'ufw allow [^`|]*' "$1" \
    | grep -E '(^|[ ,])22([,/ ]|$)' \
    | grep -vE '(^|[ ,])22022([,/ ]|$)'
}

tem_ssh() { grep -qE '^[[:space:]]*ssh ' "$1"; }
tem_ufw() { grep -qE 'ufw allow ' "$1"; }

# ── comecar.sh: the kit's INPUT script (curl | bash) ────────────────────
check "o comecar.sh tem ao menos um comando ssh (senão o resto passaria vazio)" tem_ssh "$COMECAR"
check "todo ssh do comecar.sh leva -p 22022" test -z "$(ssh_sem_porta "$COMECAR")"
# The text of `ssh` lives in a heredoc WITHOUT quotation marks in the delimiter: there a
# backtick becomes a command substitution, and whoever runs `curl | bash` sees "-p: command
# not found" in place of the phrase. Executes the block as bash would and requires empty stderr.
mensagem_ssh_stderr() { awk '/cat <<SSH$/{p=1} p{print} p&&/^SSH$/{exit}' "$1" | bash 2>&1 >/dev/null; }
check "a mensagem de SSH do comecar.sh sai sem erro do bash (crase em heredoc vira comando)" test -z "$(mensagem_ssh_stderr "$COMECAR")"

# ── README of the kit: the firewall it teaches ────────────────────────────────
check "o README do kit tem ao menos um ufw allow (senão o resto passaria vazio)" tem_ufw "$README_KIT"
check "nenhum ufw allow do README do kit deixa a porta de ssh sem a 22022" test -z "$(ufw_ssh_sem_22022 "$README_KIT")"

# ── WAHA runbook: access to VPS and firewall in the same step ────────────────
check "o runbook tem ao menos um comando ssh (senão o resto passaria vazio)" tem_ssh "$RUNBOOK"
check "todo ssh do runbook leva -p 22022" test -z "$(ssh_sem_porta "$RUNBOOK")"
check "todo scp do runbook leva -P 22022 (maiúsculo: no scp, -p é outra coisa)" test -z "$(scp_sem_porta "$RUNBOOK")"
check "nenhum ufw allow do runbook deixa a porta de ssh sem a 22022" test -z "$(ufw_ssh_sem_22022 "$RUNBOOK")"

if [ "$FAILS" -gt 0 ]; then
  ssh_sem_porta "$COMECAR" | sed 's/^/    comecar.sh ssh sem porta: /'
  mensagem_ssh_stderr "$COMECAR" | sed 's/^/    comecar.sh mensagem de ssh: /'
  ssh_sem_porta "$RUNBOOK" | sed 's/^/    runbook ssh sem porta: /'
  scp_sem_porta "$RUNBOOK" | sed 's/^/    runbook scp sem porta: /'
  ufw_ssh_sem_22022 "$README_KIT" | sed 's/^/    README ufw sem a 22022: /'
  ufw_ssh_sem_22022 "$RUNBOOK" | sed 's/^/    runbook ufw sem a 22022: /'
  printf '\n%d falha(s)\n' "$FAILS"; exit 1
fi
printf '\ntudo verde\n'
