#!/usr/bin/env bash
# guard-invariants.sh — guard of `tests/invariants/**`.
# MODIFYING is free; DELETE continues to ask for justification.
#
# ── the freeze was RETIRED, and why ───────────────────────────────────
#
# `tests/invariants/**` was born as the eval of the epic (G1-03): editing an invariant
# was editing the measurement criterion that measured the epic itself, so the
# directory was frozen — ADD passed, MODIFY/DELETE required `DESKCOMM_GOV_INVARIANTS_EDIT=1`.
#
# The epic is over. The directory became the general suite of project
# invariants (526 `*.test.ts`), behind the mandatory check `invariants` (`pnpm
# test:db`), and editing an invariant became normal test maintenance. Freezing
# charged a fee that no longer bought anything: whoever adjusted a legitimate
# assertion wore out the valve, and a valve worn out routinely is how a guard dies.
#
# This hook was `freeze-invariants.sh` and had 503 lines to judge PROCEDENCE
# of `M`/`T` within the merge (five references, six conditions). With `M`
# free, none of this has an object — what's left doesn't depend on any merge.
#
# ── what is left, and why only DELETION ──────────────────────────────────────
#
# Deleting an invariant is not maintenance: it is the only way for an uncomfortable
# test to LEAVE the gate without anyone deciding anything — the `it()` that fails
# becomes a missing file and the green returns. Whoever finds the invariant wrong
# writes it in inbox (`loop/INBOX.md`) or fixes the code; What cannot be done is for
# the file to disappear silently. `R` comes along: renaming is a disguised deletion —
# the old path disappears from the HEAD and the invariant that monitored it stops running.
#
# The rule is that of MAIN, not that of the index: deleting what `origin/main` NO LONGER
# HAS does not lose any guard — the invariant that this branch created (it was never in
# main) and the deletion that main made and the merge brought pass free. This is what
# prevents the false positive of #1161 from returning through this door: merging the main
# that deleted an invariant produces a `D` line in the index that is NOT authored by the merger.
#
# Deleting what main HAS is blocked, with an explicit override and a reason in the commit.
#
# ⚠️ CLOSED failure where it is impossible to know: without `origin/main` (fork
# without the remote, shallow clone) there is no way to prove that main did not
# already have the file → it blocks, and the message tells you what to do. The path
# that git CITA (quotes, newline in the name) also enters is closed, for the same reason
# as always: a name that cannot be read cannot be judged — and with `-c
# core.quotepath=false` the common accentuation (the default for this project) is already raw and read.
#
# Guard chain, measured (not assumed):
#   loop/hooks/pre-commit:14 calls this hook (last of four)
#   loop/hooks/pre-merge-commit:31 `exec bash .../pre-commit`
#                                   — the merge that auto-commits goes through the same guards
#   (#1225) loop/setup-hooks.sh:7 `git config core.hooksPath
#   loop/hooks` (weapon) loop/hooks/guard-protected-paths.sh:8
#                                   (PreToolUse, Claude Code) NO longer bar Edit/Write; test
#                                   bar `rm`, and it is the brother who blocks the agent's path.
set -euo pipefail

[ "${DESKCOMM_GOV_INVARIANTS_EDIT:-0}" = "1" ] && exit 0

# `D` (delete) and `R` (rename = delete in disguise) in tests/invariants/ ask
# for order. `-c core.quotepath=false`: without this, an accented name is cited
# in octal and the anchor regex does not match — it was an OPEN hole, measured
# in 18/09/2026. `-F'\t'`: with awk's default FS a path with space was broken
# into fields. `"?` keeps what git quotes in the list even with quotepath=false.
apagados=$(git -c core.quotepath=false diff --cached --name-status \
  | awk -F'\t' '$1 ~ /^(D|R)/ && $2 ~ /^"?tests\/invariants\// { print $0 }')

# The overwhelming majority of commits do not delete any invariants: they leave
# before any ref query, so the hook does not cost anything in the common path.
[ -n "$apagados" ] || exit 0

# Without the tip of the main there is no measurement criterion. Blocking is the
# safe side (blocking asks for a declared valve; releasing loses a silent invariant).
if ! git rev-parse --quiet --verify "origin/main^{commit}" >/dev/null 2>&1; then
  echo "pre-commit BLOQUEADO: este commit apaga invariante e não há 'origin/main' para dizer se ele já saiu da main." >&2
  echo "$apagados" >&2
  echo "Conserto: git fetch origin main  (a ponta da main é a régua da deleção)." >&2
  echo "Se você PRECISA commitar sem a ref: DESKCOMM_GOV_INVARIANTS_EDIT=1, e diga no commit por quê." >&2
  exit 1
fi

# 0 = the main HAS the path (deleting is a loss) · 1 = the main does not have it (passes).
main_tem() {
  case "$1" in
    '"'*) return 0 ;;
  esac
  git rev-parse --quiet --verify "origin/main:$1" >/dev/null 2>&1
}

violacoes=''
while IFS= read -r linha; do
  [ -n "$linha" ] || continue
  caminho=${linha#*$'\t'}
  caminho=${caminho%%$'\t'*}
  if main_tem "$caminho"; then
    violacoes="${violacoes}${linha}"$'\n'
  fi
done <<<"$apagados"

if [ -n "$violacoes" ]; then
  echo "pre-commit BLOQUEADO: invariante que a main tem não se apaga:" >&2
  printf '%s' "$violacoes" >&2
  echo "" >&2
  echo "MODIFICAR invariante é livre (o congelamento foi aposentado) — o que este hook barra é a" >&2
  echo "DELEÇÃO: apagar tira o teste do gate sem ninguém decidir nada. Renomear conta como apagar." >&2
  echo "Invariante incômodo = ou o código está errado, ou o invariante está mal-escrito — o segundo" >&2
  echo "caso vai pra inbox (loop/INBOX.md) ou se conserta no lugar, não no rm." >&2
  echo "Deleção deliberada (duplicata, invariante substituído): DESKCOMM_GOV_INVARIANTS_EDIT=1 e a" >&2
  echo "razão escrita no commit. Válvula usada fora de caso declarado vira válvula de rotina." >&2
  echo "RESOLVENDO CONFLITO DE MERGE e caiu aqui? A resolução escolheu APAGAR o lado que a main" >&2
  echo "mantém — resolva mantendo o arquivo e faça a remoção que você queria num commit próprio." >&2
  exit 1
fi

exit 0
