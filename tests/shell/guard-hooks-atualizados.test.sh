#!/usr/bin/env bash
# Test of `loop/hooks/guard-hooks-atualizados.sh` in DISPOSABLE git
# repositories: each case mounts the state (up to date, late, modified,
# without remote) and runs the guard. Nothing here touches the clone of the rider.
#
#   bash tests/shell/guard-hooks-atualizados.test.sh
#
# The distinction that this file exists to capture is DELAYED × MODIFIED:
# treating them the same would either block every PR that touches the hook
# (including the one that created this guard), or let the old checkout pass —
# which is the real case measured in 19/09/2026: the main checkout of this
# machine, 3026 commits ago, ran a freeze-invariants of 26 lines against 230 in `main`.
set -uo pipefail

RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
GUARD="$RAIZ/loop/hooks/guard-hooks-atualizados.sh"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
casos=0
falhas=0

# ── git isolation: nothing here writes outside of "$TMP" ───────────────────────
# A `git -C "$dir" config user.*` writes where git RESOLVES the repository, not
# necessarily in "$dir": an inherited GIT_DIR (run from within a hook, from a
# `rebase --exec`) sends over -C; "$dir", which is not a repository, goes up to the parent.
# This is how "Pessoa <alguem@fork.dev>" ended up in the .git/config of the checkout of
# whoever was running the suite and signed 829 commits from main from 10/09/2026. Three locks:
#   1. resets the legacy git local environment — the canonical language of git itself;
#   2. repository discovery never rises outside of "$TMP";
#   3. identity by environment, not by `git config` (NO case here measures author).
unset $(git rev-parse --local-env-vars)
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_CEILING_DIRECTORIES="$TMP"
export GIT_AUTHOR_NAME="Teste" GIT_AUTHOR_EMAIL="teste@exemplo.invalid"
export GIT_COMMITTER_NAME="Teste" GIT_COMMITTER_EMAIL="teste@exemplo.invalid"

checa() { # name, expected, obtained
  casos=$((casos + 1))
  if [ "$2" = "$3" ]; then
    echo "  ok   $1"
  else
    echo "  FALHA $1 — esperado exit $2, obtido $3" >&2
    falhas=$((falhas + 1))
  fi
}

# A local "remoto" plays the role of origin; no network.
cenario() { # returns the path of a clone with origin/main set
  local remoto clone
  remoto="$(mktemp -d "$TMP/remoto.XXXXXX")"
  clone="$(mktemp -d "$TMP/clone.XXXXXX")"
  (
    cd "$remoto" || exit 1
    git init -q --bare
  )
  (
    cd "$clone" || exit 1
    git init -q
    mkdir -p loop/hooks
    printf '#!/usr/bin/env bash\nexit 0\n' > loop/hooks/freeze-invariants.sh
    cp "$GUARD" loop/hooks/guard-hooks-atualizados.sh
    git add -A
    git commit -qm base
    git remote add origin "$remoto"
    git push -q origin HEAD:main
    git fetch -q origin main
  )
  printf '%s' "$clone"
}

# ── 1. in day: pass ───────────────────────────── ─────────────────────────────
c="$(cenario)"
( cd "$c" && bash loop/hooks/guard-hooks-atualizados.sh >/dev/null 2>&1 )
checa "checkout em dia PASSA" 0 $?
rm -rf "$c"

# ── 2. LATE: main changed the guard, this branch did not touch → BLOCKS ───────
c="$(cenario)"
(
  cd "$c" || exit 1
  # `main` gets a new version of freeze…
  git checkout -qb tmp-main
  printf '#!/usr/bin/env bash\n# versão nova, mais forte\nexit 0\n' > loop/hooks/freeze-invariants.sh
  git commit -qam "freeze mais forte"
  git push -q origin HEAD:main
  git fetch -q origin main
  # …and the working branch remains in the old version
  git checkout -q -
)
( cd "$c" && bash loop/hooks/guard-hooks-atualizados.sh >/dev/null 2>&1 )
checa "guard ATRASADO em relação à origin/main BLOQUEIA" 1 $?
rm -rf "$c"

# ── 3. MODIFIED on purpose: warns, but PASSES ──────────────────────────────
# Without this, the PR that fixes a hook would be blocked by the hook itself.
c="$(cenario)"
(
  cd "$c" || exit 1
  printf '#!/usr/bin/env bash\n# mudança DESTA branch, sob revisão\nexit 0\n' > loop/hooks/freeze-invariants.sh
  git commit -qam "mexe no guard de propósito"
)
saida="$( cd "$c" && bash loop/hooks/guard-hooks-atualizados.sh 2>&1 )"
codigo=$?
checa "guard MODIFICADO pela branch PASSA" 0 $codigo
casos=$((casos + 1))
if printf '%s' "$saida" | grep -q "MODIFICADO"; then
  echo "  ok   e o aviso diz que foi modificado"
else
  echo "  FALHA o aviso de MODIFICADO não apareceu — saída: $saida" >&2
  falhas=$((falhas + 1))
fi
rm -rf "$c"

# ── 4. without origin/main: NOT MEASURED, and follows ───────────────────────────────────
# Blocking commits due to lack of network trades a rare risk for daily crashes.
c="$(mktemp -d "$TMP/sem-origin.XXXXXX")"
(
  cd "$c" || exit 1
  git init -q
  mkdir -p loop/hooks
  cp "$GUARD" loop/hooks/guard-hooks-atualizados.sh
  git add -A
  git commit -qm base
)
saida="$( cd "$c" && bash loop/hooks/guard-hooks-atualizados.sh 2>&1 )"
codigo=$?
checa "sem origin/main SEGUE (não medido)" 0 $codigo
casos=$((casos + 1))
if printf '%s' "$saida" | grep -q "NÃO MEDIDO"; then
  echo "  ok   e declara o não medido em vez de calar"
else
  echo "  FALHA não declarou o NÃO MEDIDO — saída: $saida" >&2
  falhas=$((falhas + 1))
fi
rm -rf "$c"

# ── 5. the valve exists and works ────────────────────── ──────────────────────
c="$(cenario)"
(
  cd "$c" || exit 1
  git checkout -qb tmp-main
  printf '#!/usr/bin/env bash\n# versão nova\nexit 0\n' > loop/hooks/freeze-invariants.sh
  git commit -qam "nova"
  git push -q origin HEAD:main
  git fetch -q origin main
  git checkout -q -
)
( cd "$c" && DESKCOMM_GOV_HOOKS_ATRASADOS_OK=1 bash loop/hooks/guard-hooks-atualizados.sh >/dev/null 2>&1 )
checa "a válvula libera o atrasado quando declarada" 0 $?
rm -rf "$c"

if [ "$falhas" -gt 0 ]; then
  echo "guard-hooks-atualizados: $falhas de $casos caso(s) falharam" >&2
  exit 1
fi
echo "guard-hooks-atualizados: ${casos} casos ok"
