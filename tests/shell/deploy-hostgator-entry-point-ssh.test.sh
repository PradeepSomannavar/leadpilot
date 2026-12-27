#!/usr/bin/env bash
# It proves that the installation guide at HostGator teaches how to
# enter the server through the port on which SSH actually listens.
#
#   bash tests/shell/deploy-hostgator-entry-point-ssh.test.sh
#
# The regression guarded here: HostGator VPS instances listen for SSH on
# 22022, not 22. The guide (docs/deploy-hostgator/README.md) instructed users
# to run `ssh root@SEU-IP-AQUI`, which connects to port 22 and fails — beginners
# get stuck at Step 2, before installing anything. The same step's firewall
# only allowed 22: enabling `ufw` as instructed would lock users out of the server.
#
# It measures the text of the code blocks, because that is what the person copies and pastes.
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GUIA="$RAIZ/docs/deploy-hostgator/README.md"

FAILS=0
check() { if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi; }

# Only the lines WITHIN the block ```...``` — that's what goes to the terminal.
codigo() { awk '/^```/{dentro=!dentro; next} dentro' "$GUIA"; }

# Positive control: without any ssh commands in
# the guide, the checks below would pass by void.
tem_ssh() { codigo | grep -qE '^[[:space:]]*ssh '; }
check "o guia tem ao menos um comando ssh (senão o resto passaria vazio)" tem_ssh

ssh_sem_porta() { codigo | grep -E '^[[:space:]]*ssh ' | grep -vE '(^|[[:space:]])-p[[:space:]]*22022([[:space:]]|$)'; }
todo_ssh_na_22022() { [ -z "$(ssh_sem_porta)" ]; }
check "todo comando ssh do guia leva -p 22022" todo_ssh_na_22022

scp_sem_porta() { codigo | grep -E '^[[:space:]]*scp ' | grep -vE '(^|[[:space:]])-P[[:space:]]*22022([[:space:]]|$)'; }
todo_scp_na_22022() { [ -z "$(scp_sem_porta)" ]; }
check "todo comando scp do guia leva -P 22022 (maiúsculo: no scp, -p é outra coisa)" todo_scp_na_22022

# The same step firewall: releasing 22 and not 22022 locks the person out.
ufw_libera_22022() { codigo | grep -E '^[[:space:]]*ufw allow ' | grep -qE '(^|[ ,])22022([,/ ]|$)'; }
check "o ufw do guia libera a 22022 antes de ser ativado" ufw_libera_22022

# Every `ufw allow` in the guide, not just those in the blocks: the problem table tells you to run one between
# backticks, and whoever follows it with the ufw turned off and then activates it is locked out the same way.
ufw_sem_22022() { grep -oE 'ufw allow [^`|]*' "$GUIA" | grep -vE '(^|[ ,])22022([,/ ]|$)'; }
todo_ufw_com_22022() { [ -z "$(ufw_sem_22022)" ]; }
check "todo ufw allow do guia (em bloco ou entre crases) libera a 22022" todo_ufw_com_22022

if [ "$FAILS" -gt 0 ]; then
  ssh_sem_porta | sed 's/^/    sem porta: /'
  scp_sem_porta | sed 's/^/    sem porta: /'
  ufw_sem_22022 | sed 's/^/    ufw sem a 22022: /'
  printf '\n%d falha(s)\n' "$FAILS"; exit 1
fi
printf '\ntudo verde\n'
