#!/usr/bin/env bash
# guard-hooks-atualizados.sh — the guard that
# runs cannot be a DELAYED version of the guard.
#
# ## The case, measured on this machine at 19/09/2026
#
#   core.hooksPath ............. /Users/…/DeskcommCRM/loop/hooks (ABSOLUTE)
#   loop/hooks/pre-commit:6 .... top="$(git rev-parse --show-toplevel)"
#   main checkout ......... branch 3026 commits ago, dirty tree
#   freeze-invariants.sh there ... 26 lines (does not handle merge)
#   in origin/main ............. 230 lines (does, since 20796abf7)
#
# `$top` makes each worktree run HER guards — which saves those who work
# on the updated branch and DOES NOT save those who commit from the main
# checkout, because there `$top` is the delayed checkout itself. The
# result is the worst type of failure: the commit passes, the guard
# "rodou", and the version that ran is weaker than the one in `main`. Nobody sees.
#
# ## The rule: LATE blocks, MODIFIED only warns
#
# They are two different states, and treating them the same
# would break every PR that touches the hook (including this one):
#
#   - **DELAYED** — the file here is IDENTICAL to the one in the common base with the
#     `origin/main`, and `origin/main` has since changed. The branch did
#     not touch the guard; he just got older. This BLOCKS: an old guard
#     is a weaker guard, and the fix is a line (`git merge origin/main`).
#   - **CHANGED** — the file differs from the common base: the branch changed it
#     purpose. This just WARNS; the change is under review like any code.
#
# ## What this guard DOES NOT do, declared
#
# Without `origin/main` in the clone (fetch never done, machine offline), he
# has nothing to compare it to and CONTINUES, saying he didn't measure it.
# Blocking commits due to lack of network would be trading a rare risk for a
# daily crash — and the warning leaves the unmeasured visible instead of silent.
set -uo pipefail

[ "${DESKCOMM_GOV_HOOKS_ATRASADOS_OK:-0}" = "1" ] && exit 0

top="$(git rev-parse --show-toplevel)"
base_remota="origin/main"

if ! git rev-parse --verify -q "${base_remota}^{commit}" >/dev/null 2>&1; then
  echo "guard-hooks-atualizados: NÃO MEDIDO — '${base_remota}' não existe neste clone (rode 'git fetch origin main')." >&2
  exit 0
fi

fusao="$(git merge-base HEAD "$base_remota" 2>/dev/null || true)"
if [ -z "$fusao" ]; then
  echo "guard-hooks-atualizados: NÃO MEDIDO — não há base comum com '${base_remota}'." >&2
  exit 0
fi

atrasados=""
for guard in loop/hooks/*.sh loop/hooks/pre-commit loop/hooks/pre-push; do
  [ -f "$top/$guard" ] || continue
  aqui="$(git hash-object "$top/$guard")"
  na_base="$(git rev-parse -q --verify "${fusao}:${guard}" 2>/dev/null || true)"
  no_remoto="$(git rev-parse -q --verify "${base_remota}:${guard}" 2>/dev/null || true)"

  # No remote version: new guard, born in this branch. Nothing to compare.
  [ -z "$no_remoto" ] && continue
  # Same as remote: up to date.
  [ "$aqui" = "$no_remoto" ] && continue

  if [ "$aqui" = "$na_base" ]; then
    atrasados="${atrasados}  ${guard}\n"
  else
    echo "guard-hooks-atualizados: ${guard} foi MODIFICADO nesta branch — ele roda assim, e a mudança vai para revisão." >&2
  fi
done

if [ -n "$atrasados" ]; then
  echo "pre-commit BLOQUEADO: os guards deste checkout estão ATRASADOS em relação à ${base_remota}:" >&2
  printf '%b' "$atrasados" >&2
  echo "Esta branch não os tocou — eles só envelheceram, e guard velho é guard mais fraco:" >&2
  echo "o freeze-invariants de antes de 20796abf7, por exemplo, não tratava merge e acusava resolução legítima." >&2
  echo "Conserto: git merge ${base_remota}   (ou 'git fetch origin main' antes, se a cópia local estiver velha)" >&2
  echo "Se você PRECISA commitar sem atualizar: DESKCOMM_GOV_HOOKS_ATRASADOS_OK=1, e diga no commit por quê." >&2
  exit 1
fi

exit 0
