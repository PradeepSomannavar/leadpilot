#!/usr/bin/env bash
# check-migration-triple.sh (contributor) — the migration triple is indivisible.
#
# A commit that ADDS supabase/migrations/*.sql must include, in the SAME commit:
#   1. a change to supabase/baseline.sql (an idempotent appendix — what the
#      self-host kit applies; migrations missing there never reach installed instances)
#   2. description: a line `-- manifest: <o quê e por quê>` in the .sql itself
#      (MANIFEST.md is historical and accepts no new entries — it caused
#      every migration PR to conflict; an entry there is still accepted for
#      PRs opened before 02/10/2026) AND the new filename's NNNN and
# TIMESTAMP must not exist in the POPULATION checked: the PRODUCT's main
# (the remote pointing to melgarafael/DeskcommCRM, regardless of its name)
# plus the clone's other refs. Collisions are the number 1 triage defect
# (renumbered 11 times since August 2026), and copying an existing
# migration copies both. The population — including what it EXCLUDES — is
# shared by the other seven locations (#1273), in `scripts/migration-populacao.sh`.
#
# Unlike the maintainer's hook (loop/hooks), this hook does not know about
# main's existing timestamp debt, which is the maintainer's responsibility.
# Explicit bypass (maintainer-directed correction): DESKCOMM_MIGRATION_EDIT=1
set -euo pipefail

[ "${DESKCOMM_MIGRATION_EDIT:-0}" = "1" ] && exit 0

top="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

novas="$(git diff --cached --name-status | awk '$1 == "A" && $2 ~ /^supabase\/migrations\/.*\.sql$/ { print $2 }')"
# ── The POPULATION checked for uniqueness (issue #1273) ──────────────────────────────────────
#
# This hook asks "esse número já foi usado ou reservado?", and an honest
# answer covers the PRODUCT's main (the remote pointing to
# melgarafael/DeskcommCRM, with ANY name) plus the clone's other refs.
# The previous version checked `origin/main` + `git branch` — precisely
# the incomplete scope identified by the issue: in a fork clone,
# `origin/main` is the FORK's main (which may lag behind the upstream main,
# yet the hook exited with 0 claiming the number was free), and `git
# branch` only listed LOCAL branches. An open fork PR's head lives in
# `refs/pull/N/head` in the parent repository; in the maintainer's clone,
# 0269 from #965 existed only as a copy in `refs/remotes/origin/pr/965` —
# none of the 188 local branches used that number. Copies under
# `refs/remotes/*/pr/N` are deliberately excluded: they are head copies, not open
# PRs, and survive closure (965 copies versus 43 open PRs, measured on 19/09/2026) —
# open PRs are checked through the `gh` LIST in `pnpm checar:colisao-de-migration`.
#
# `pop_tem_nnnn`/`pop_ts_em_uso` match the NNNN and the timestamp in the POSITION
# of the canonical name, and not in any "_NNNN_": it is the anchor of #1269, and
# the greedy variant took the SLUG number (`…_0326_relatorio_2024_anual.sql` became
# 2024) and lost the real duplicate of 0326.
#
# The POPULATION is shared with the other seven locations, with an explicit
# fallback: use the PRODUCT's main when any remote points upstream; otherwise
# use the available `origin/main` — and the output STATES which was used. LOCAL
# and REMOTE branches are always included (previously only local branches were).
# The 0269 from #965 remains OUTSIDE this check: it existed only in the
# deliberately excluded `pr/965` copy; `pnpm checar:colisao-de-migration` catches that case.
BIBLIOTECA="$top/scripts/migration-populacao.sh"
if [ -r "$BIBLIOTECA" ]; then
  # shellcheck source=/dev/null
  . "$BIBLIOTECA" || true
fi
aviso_fork=0
base=""
if declare -F pop_main_do_produto >/dev/null 2>&1; then
  base="$(pop_main_do_produto || true)"
  [ -n "$base" ] || base=""
  if [ -n "$base" ] && ! git rev-parse -q --verify "${base}^{commit}" >/dev/null 2>&1; then
    base=""
  fi
fi
if [ -z "$base" ]; then
  # Without the upstream repository in the clone (a fork without `upstream`, or a missing
  # library), fall back to `origin/main` and EXPLICITLY STATE that the population does not
  # cover the complete question. Silently shrinking the search space is the #1273 defect.
  # Warn only when a GitHub remote EXISTS (a fork): a fixture with no remotes can only
  # check what it has. When the library is missing, the warning below already explains this.
  if declare -F pop_tem_remoto_de_github >/dev/null 2>&1 && pop_tem_remoto_de_github; then
    aviso_fork=1
  fi
  base="origin/main"
  git rev-parse -q --verify "${base}^{commit}" >/dev/null 2>&1 || base=""
fi

# Files already in the PRODUCT's main are not new in this commit. A `git merge
# upstream/main` stages main's migrations as `A` relative to the branch, and the
# expanded population (refs/remotes/*) includes upstream branches with ANOTHER
# file using the same NNNN (17 NNNN from main across 31 upstream branches,
# measured on 27/09/2026): without this filter, merging main was BLOCKED with an
# instruction to renumber a file everyone already has — the impossible guidance
# recorded by loop/hooks (18/09/2026). This uses the same filter, against the PRODUCT's base.
if [ -n "$base" ]; then
  novas="$(while IFS= read -r p; do
    [ -z "$p" ] && continue
    git cat-file -e "$base:$p" 2>/dev/null || printf '%s\n' "$p"
  done <<<"$novas")"
fi

[ -z "$novas" ] && exit 0

if [ "$aviso_fork" = 1 ]; then
  echo "pre-commit AVISO: NNNN/timestamp NÃO MEDIDOS contra a main do PRODUTO: nenhum remoto aponta para melgarafael/DeskcommCRM (a base é a origin/main do seu fork, que pode estar atrás). Corrija com: git remote add upstream https://github.com/melgarafael/DeskcommCRM.git && git fetch upstream (#1273)" >&2
fi

staged="$(git diff --cached --name-only)"
falhou=0

if ! grep -qx 'supabase/baseline.sql' <<<"$staged"; then
  echo "pre-commit BLOQUEADO: migration nova sem apêndice em supabase/baseline.sql no MESMO commit." >&2
  echo "  O kit self-host aplica SÓ o baseline: sem o apêndice, a mudança não chega em quem instalou numa VPS." >&2
  falhou=1
fi
# No `grep -q`: with `pipefail`, -q closes the pipe early, `git show` receives
# SIGPIPE, and a .sql file WITH a description would be treated as missing one.
if ! grep -qx 'supabase/migrations/MANIFEST.md' <<<"$staged"; then
  while IFS= read -r p; do
    [ -z "$p" ] && continue
    if ! git show ":$p" 2>/dev/null | grep -E '^-- manifest:[[:space:]]*[^[:space:]]' >/dev/null; then
      echo "pre-commit BLOQUEADO: '$p' sem descrição — ponha uma linha \`-- manifest: <o quê e por quê>\` no cabeçalho do .sql." >&2
      echo "  NÃO acrescente linha no supabase/migrations/MANIFEST.md: ele é histórico, e era o arquivo que fazia todo PR com migration conflitar." >&2
      falhou=1
    fi
  done <<<"$novas"
fi

if declare -F pop_refs_de_outrem >/dev/null 2>&1; then
  refs="$(pop_refs_de_outrem "$base" 2>/dev/null || true)"
else
  refs="origin/main $(git for-each-ref --format='%(refname)' refs/heads refs/remotes 2>/dev/null || true)"
fi
# The input list is the POPULATION grep will match against. It must
# NEVER be accidentally empty: an empty `pop_migrations` result
# (missing library, a clone without migrations, or `git` outside the
# repository) would make the `grep` below report "não há colisão" and
# ALLOW the commit — silently shrinking the search space is precisely
# the defect fixed by #1273. The explicit fallback is unchanged (check
# `origin/main` and all available refs), with a warning, never an empty
# population. Set `populacao=` BEFORE `if`: the hook runs with `set -u`,
# so an unassigned variable aborts the entire script — it used to exit
# with 1 and NO message, the worst possible guard failure. Store the
# population in a FILE, never a variable: the maintainer's clone
# (29/09/2026) had ~1,29 M lines (~112 MB), and the previous emptiness check here,
# `${populacao// /}`, is a bash pattern substitution — quadratic in size
# string. The hook did not end in 45 min. grep reads the file directly.
populacao="$(mktemp)" || { echo "pre-commit BLOQUEADO: mktemp falhou — a população de migrations não pôde ser medida. Correção orientada pelo dono: DESKCOMM_GOV_MIGRATION_EDIT=1." >&2; exit 1; }
trap 'rm -f "$populacao"' EXIT
if declare -F pop_migrations >/dev/null 2>&1; then
  # ALWAYS include HEAD: `pop_refs_de_outrem` excludes the ref whose SHA equals
  # HEAD (#1155). Without adding it back here, migrations already committed on THIS
  # branch disappeared from the check — a second 0411 and a duplicate timestamp
  # passed silently, and the suggested next free number was already used by the
  # branch. The staged file itself is not flagged: `grep -vE " <nome>$"` below excludes it.
  { pop_migrations $refs HEAD 2>/dev/null || true; } >"$populacao" || { echo "pre-commit BLOQUEADO: não foi possível gravar a população de migrations em $populacao. Correção orientada pelo dono: DESKCOMM_GOV_MIGRATION_EDIT=1." >&2; exit 1; }
fi
if ! grep -q . "$populacao"; then
  # The library is missing (an old clone or a skill copy from an earlier version),
  # or no migrations were found. Check what the previous version checked, and SAY so.
  if ! declare -F pop_migrations >/dev/null 2>&1; then
    fallback=""
    for ref in $refs HEAD; do
      [ -n "$ref" ] || continue
      arquivos="$(git ls-tree -r --name-only "$ref" -- supabase/migrations 2>/dev/null \
        | sed 's#^supabase/migrations/##' || true)"
      # Prefix EACH line with the ref: the grep below matches
      # "<ref> <nome>", and prefixing only the 1st line would allow
      # collisions with any file that was not the first in the ref.
      [ -n "$arquivos" ] && fallback="${fallback}$(awk -v r="$ref" '{ print r, $0 }' <<<"$arquivos")"$'\n'
    done
    printf '%s' "$fallback" >"$populacao"
    echo "pre-commit AVISO: scripts/migration-populacao.sh AUSENTE — unicidade de NNNN medida sobre ${refs//$'\n'/ } (a população da pergunta: main do produto ∪ PRs abertos). Quem mede a inteira: pnpm checar:colisao-de-migration (#1273)" >&2
  elif [ -z "${base}" ]; then
    echo "pre-commit AVISO: Nenhuma migration resolvida na população ($base e as refs do clone) — a unicidade de NNNN NÃO foi medida (#1273). Rode: pnpm checar:colisao-de-migration" >&2
  fi
fi

while IFS= read -r caminho; do
  nome="$(basename "$caminho")"
  ts="$(sed -nE 's/^([0-9]{14})_[0-9]{4}_.+\.sql$/\1/p' <<<"$nome")"
  nnnn="$(sed -nE 's/^[0-9]{14}_([0-9]{4})_.+\.sql$/\1/p' <<<"$nome")"
  if [ -z "$nnnn" ] || [ -z "$ts" ]; then
    echo "pre-commit BLOQUEADO: '$nome' não segue <timestamp de 14 dígitos>_<NNNN>_<slug>.sql." >&2
    falhou=1
    continue
  fi
  # The SAME file in this population belongs to the runner's own PR
  # (the index still shows it as `A`): this is not a collision.
  # Flagging an author for colliding with their own branch is the #1155
  # trap. Anchor the CANONICAL NAME and run `grep` against the ENTIRE
  # LINE ("<ref> <nome>") so the owner can be named: "já existe em <ref>"
  # without the ref is "tomada" pointing nowhere, precisely the #1155 trap.
  donos_n="$(grep -E "^[A-Za-z0-9_./-]+ [0-9]{14}_${nnnn}_.+\.sql$" "$populacao" | grep -vE " ${nome}\$" || true)"
  donos_t="$(grep -E "^[A-Za-z0-9_./-]+ ${ts}_[0-9]{4}_.+\.sql$" "$populacao" | grep -vE " ${nome}\$" || true)"
  if [ -n "$donos_n" ]; then
    onde="$(awk '{printf "%s(%s) ", $1, $2}' <<<"$donos_n" | sed 's/ $//')"
    echo "pre-commit BLOQUEADO: NNNN=$nnnn de '$nome' já existe em: $onde" >&2
    if declare -F pop_dica_proximo_livre >/dev/null 2>&1; then
      pop_dica_proximo_livre "$nnnn" "$base" "$(cut -d' ' -f2- "$populacao" | LC_ALL=C sort -u)" >&2
    else
      echo "  Para o próximo número livre (main do produto ∪ PRs abertos): pnpm checar:colisao-de-migration" >&2
    fi
    echo "  Troque o TIMESTAMP junto (date -u +%Y%m%d%H%M%S) — renumerar só o NNNN é o que fabrica colisão de timestamp." >&2
    falhou=1
  fi
  if [ -n "$donos_t" ]; then
    onde="$(awk '{printf "%s(%s) ", $1, $2}' <<<"$donos_t" | sed 's/ $//')"
    echo "pre-commit BLOQUEADO: timestamp $ts de '$nome' já existe em: $onde" >&2
    echo "  O Supabase usa o timestamp como identidade da migration; dois iguais quebram db push/reset." >&2
    falhou=1
  fi
done <<<"$novas"

if [ "$falhou" = 1 ]; then
  echo "Correção orientada pelo mantenedor: DESKCOMM_MIGRATION_EDIT=1 git commit …" >&2
  exit 1
fi
exit 0
