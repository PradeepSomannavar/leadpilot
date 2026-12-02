#!/usr/bin/env bash
# avisar-identidade.sh — the credit for the commit goes to the person, not the machine.
#
# Commits made directly on a VPS are attributed to `root@vps-…`, which GitHub
# cannot associate with an account: the work is missing from the author's profile,
# and the repository's .mailmap only corrects attribution with evidence. A
# warning, not a blocker — the commit is valid; only credit is lost. Always exits with 0.
set -uo pipefail

nome="$(git config user.name 2>/dev/null || true)"
email="$(git config user.email 2>/dev/null || true)"

if [ -z "$email" ]; then
  echo "aviso: git config user.email está vazio — o commit sai sem e-mail e não aparece no seu perfil do GitHub." >&2
  echo "       git config --global user.email \"<e-mail da sua conta do GitHub>\"" >&2
  exit 0
fi
case "$email" in
  root@* | *@localhost | *@vps* | *@srv* | *@*.local)
    echo "aviso: o commit vai sair como '${nome:-?} <$email>' — assinatura de máquina, não de pessoa." >&2
    echo "       Para o trabalho aparecer no seu perfil: git config --global user.email \"<e-mail da sua conta do GitHub>\"" >&2
    ;;
esac
exit 0
