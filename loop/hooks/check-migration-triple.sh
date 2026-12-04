#!/usr/bin/env bash
# check-migration-triple.sh — the migration triple is indivisible (repo
# doctrine). Commit that ADDS file in supabase/migrations/*.sql needs, in the SAME commit:
#   1. change in supabase/baseline.sql (idempotent appendix)
#   2. description: a line `-- manifest: <o quê e por quê>` in the .sql itself
#      (since 02/10/2026; MANIFEST.md stopped receiving new lines because it
#      was the file that EVERY PR with migration touched, and GitHub ignores
#      merge=union). Line at MANIFEST.md staged still passes, for open PR before
# the change. And the NNNN of the new name cannot exist in ANY local branch
# — the chain vendaval/F2-* has unmerged migrations; sequence collision is
# real bug. Bypass (owner driven correction): DESKCOMM_GOV_MIGRATION_EDIT=1.
set -euo pipefail

[ "${DESKCOMM_GOV_MIGRATION_EDIT:-0}" = "1" ] && exit 0

top="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

# Migrations novas (status A) neste commit
new_migrations=$(git diff --cached --name-status \
  | awk '$1 == "A" && $2 ~ /^supabase\/migrations\/.*\.sql$/ { print $2 }')

# ── What IS ALREADY in `main` is not new to this commit ───────────────────
#
# A `git merge origin/main` stages migrations from main as status `A`
# relative to the branch, and guard treated them as if the author had
# created them. The effect measured in 18/09/2026: the main merge was BLOCKED,
# accusing 0267, 0268 and 0277 — all three already in `main` — as a collision
# with another branch, which had them for the same reason (main also merged).
#
# And the guard's guidance was impossible to follow: "escolha outro
# NNNN e troque o timestamp" applied to a migration that is
# already in `main` means renumbering a file that everyone already
# has. There was no right answer within what he offered — just the
# escape valve, opened by routine, which is how a guard stops protecting.
#
# The REAL guard — NNNN collision between two work branches — remains
# intact: only what is reachable by `origin/main` leaves the account.
#
# Without `origin/main` (shallow CI clone, new repository) the filter
# is no-op and the old behavior applies, instead of the guard muting.
if git rev-parse --verify --quiet origin/main >/dev/null; then
  new_migrations=$(while IFS= read -r p; do
    [ -z "$p" ] && continue
    git cat-file -e "origin/main:$p" 2>/dev/null || printf '%s\n' "$p"
  done <<<"$new_migrations")
fi

[ -z "$new_migrations" ] && exit 0

staged=$(git diff --cached --name-only)

if ! grep -qx 'supabase/baseline.sql' <<<"$staged"; then
  echo "pre-commit BLOQUEADO: migration nova sem apêndice em supabase/baseline.sql no MESMO commit." >&2
  echo "A tripla é indivisível (CLAUDE.md §Migrations): migrations/*.sql + baseline.sql + linha \`-- manifest:\` no .sql." >&2
  echo "Sem o baseline, self-hosters nunca recebem a mudança. Correção orientada pelo dono: DESKCOMM_GOV_MIGRATION_EDIT=1." >&2
  exit 1
fi

# No `grep -q`: with `pipefail`, -q closes the pipe early, `git show` receives
# SIGPIPE, and a .sql file WITH a description would be treated as missing one.
if ! grep -qx 'supabase/migrations/MANIFEST.md' <<<"$staged"; then
  while IFS= read -r p; do
    [ -z "$p" ] && continue
    if ! git show ":$p" 2>/dev/null | grep -E '^-- manifest:[[:space:]]*[^[:space:]]' >/dev/null; then
      echo "pre-commit BLOQUEADO: '$p' sem descrição — ponha uma linha \`-- manifest: <o quê e por quê>\` no cabeçalho do .sql." >&2
      echo "NÃO acrescente linha no supabase/migrations/MANIFEST.md: ele é histórico, e era o arquivo que fazia todo PR com migration conflitar." >&2
      echo "Correção orientada pelo dono: DESKCOMM_GOV_MIGRATION_EDIT=1." >&2
      exit 1
    fi
  done <<<"$new_migrations"
fi

# A file can collide in NNNN AND timestamp at the same time — and it does, most of
# the time: whoever creates a migration by copying another copies both. Exiting at the
# first find would make the author renumber the NNNN, commit again and ONLY THEN
# discover the instant. Two rounds, and the second depends on whether he read the
# warning. That's why the guards below ACCUMULATE: they report everything and leave just once.
houve_conflito=0

# ── THE POPULATION of uniqueness (issue #1273) ──────────────────────────────────────
#
# The measurement criterion this hook teaches is "o próximo NNNN livre", and it
# measures `git branch` — the LOCAL branches. The population is now the PRODUCT's main
# (the remote that points to melgarafael/DeskcommCRM, with any name) plus `refs/heads`
# AND `refs/remotes` — and what it DOES NOT cover (the PRs opened by the `gh` list) is
# declared in the message itself. Measured case that CONTINUES out: the 0269 of the open
# PR #965 (from fork) lived only in the copy `refs/remotes/origin/pr/965`, and the
# `pr/N` copies are excluded on purpose (they survive the closing of the PR); `pnpm
# checar:colisao-de-migration` is the one who gets it, based on the open list.
# `scripts/migration-populacao.sh` is the same rule that `pnpm checar:colisao-de-migration` (the #1269) uses.
BIBLIOTECA="$top/scripts/migration-populacao.sh"
if [ -r "$BIBLIOTECA" ]; then
  # shellcheck source=/dev/null
  . "$BIBLIOTECA" || true
fi
base=""
if declare -F pop_main_do_produto >/dev/null 2>&1; then
  base="$(pop_main_do_produto || true)"
  if [ -n "$base" ] && ! git rev-parse -q --verify "${base}^{commit}" >/dev/null 2>&1; then
    base=""
  fi
fi
if [ -z "$base" ]; then
  base="origin/main"
  git rev-parse -q --verify "${base}^{commit}" >/dev/null 2>&1 || base=""
fi
if declare -F pop_refs_de_outrem >/dev/null 2>&1; then
  refs="$(pop_refs_de_outrem "$base" 2>/dev/null || true)"
else
  refs="origin/main $(git for-each-ref --format='%(refname)' refs/heads refs/remotes 2>/dev/null || true)"
fi
# The list entered is the POPULATION that grep will match, and it can NEVER
# be empty by accident: a `pop_migrations` that comes out empty (missing
# library, or clone in which no rev resolved) would transform the `grep` below
# into "não há colisão" and the hook would RELEASE the commit. A guard that
# shrinks the universe into silence is the defect that #1273 corrects. The
# degradation is as before (measure the refs that exist) with a warning, never
# the population reset. `populacao=` BEFORE `if`: the hook runs with `set -u`,
# and a variable never assigned aborts the entire script — the hook exited with
# 1 WITHOUT any message, which is the worst possible failure format in a guard.
# The population goes to a FILE, never to a variable: in the maintainer's clone
# (29/09/2026) it had ~1,29 M lines (~112 MB), and the empty test that was here,
# `${populacao// /}`, is a bash pattern substitution — quadratic in size
# string. The hook did not end in 45 min. grep reads the file directly.
populacao="$(mktemp)" || { echo "pre-commit BLOQUEADO: mktemp falhou — a população de migrations não pôde ser medida. Correção orientada pelo dono: DESKCOMM_GOV_MIGRATION_EDIT=1." >&2; exit 1; }
trap 'rm -f "$populacao"' EXIT
if declare -F pop_migrations >/dev/null 2>&1; then
  # The HEAD ALWAYS enters: `pop_refs_de_outrem` removes the ref whose SHA is that of
  # the HEAD (the #1155), and without returning it here the migration that the OWN
  # branch had already committed disappeared from the account — the second 0411 and the
  # repeated stamp passed silently, and the next free tip pointed to the branch number.
  # The staged file itself is not accused: the `grep -vE " <nome>$"` below takes it away.
  { pop_migrations $refs HEAD 2>/dev/null || true; } >"$populacao" || { echo "pre-commit BLOQUEADO: não foi possível gravar a população de migrations em $populacao. Correção orientada pelo dono: DESKCOMM_GOV_MIGRATION_EDIT=1." >&2; exit 1; }
fi
if ! grep -q . "$populacao"; then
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
    echo "pre-commit AVISO: scripts/migration-populacao.sh AUSENTE — NNNN medido sobre ${refs//$'\n'/ }. Quem mede a população inteira (main do produto ∪ PRs abertos): pnpm checar:colisao-de-migration (#1273)" >&2
  elif [ -z "$base" ]; then
    echo "pre-commit AVISO: nenhuma migration resolvida na população ($base e as refs do clone) — a unicidade de NNNN NÃO foi medida (#1273). Rode: pnpm checar:colisao-de-migration" >&2
  fi
fi

# Unique NNNN sequence against the entire POPULATION.
while IFS= read -r path; do
  fname=$(basename "$path")
  nnnn=$(sed -nE 's/^[0-9]{14}_([0-9]{4})_.+\.sql$/\1/p' <<<"$fname")
  if [ -z "$nnnn" ]; then
    echo "pre-commit BLOQUEADO: '$fname' não segue o padrão <timestamp de 14 dígitos>_<NNNN>_<slug>.sql do repo." >&2
    exit 1
  fi
  # The SAME file in this population is the PR of those who drive: it is not a collision.
  conflict=$(grep -E "^[A-Za-z0-9_./-]+ [0-9]{14}_${nnnn}_.+\.sql$" "$populacao" \
    | grep -vE " ${fname}\$" || true)
  if [ -n "$conflict" ]; then
    echo "pre-commit BLOQUEADO: sequência NNNN=$nnnn de '$fname' já existe em: $(awk '{printf "%s(%s) ", $1, $2}' <<<"$conflict" | sed 's/ $//')" >&2
    if declare -F pop_dica_proximo_livre >/dev/null 2>&1; then
      pop_dica_proximo_livre "$nnnn" "$base" "$(cut -d' ' -f2- "$populacao" | LC_ALL=C sort -u)" >&2
    else
      echo "Para o próximo número livre (main do produto ∪ PRs abertos): pnpm checar:colisao-de-migration" >&2
    fi
    echo "E troque o TIMESTAMP JUNTO: renumerar só o NNNN fabricou 12 das colisões de timestamp deste repo." >&2
    echo "Correção orientada pelo dono: DESKCOMM_GOV_MIGRATION_EDIT=1." >&2
    houve_conflito=1
  fi
done <<<"$new_migrations"


# ── Single TIMESTAMP against ALL local branches ──────────────────────
#
# The timestamp is the PK of `supabase_migrations.schema_migrations`:
# repeated, the `db push` collides into the PK and the `db reset` breaks. Issue
# #143 has already renamed four pairs for this reason — it's not a hypothesis.
#
# ⚠️ And half of the live collisions were MANUFACTURED BY THIS HOOK.
# When demanding a new NNNN when there was a conflict between
# branches, it changed the NUMBER and left the instant intact. Measured
# in 2026-08-27, over 754 refs: of the 25 timestamp collisions, 12 were
# exactly that. That's why the NNNN message, above, says to exchange the two.
#
# RATCHET: the 13 moments below are already shared by DIFFERENT
# migrations in branches that have not yet been merged. Gate that starts
# red doesn't enter, so they are frozen — and the list just SHRINKS: when
# those branches merge or die, the entry disappears from here. The other 12
# DO NOT enter the ratchet: in them the collision is the same renumbered
# file, an artifact and not a defect, and freezing noise would hide the signal.
DIVIDA_DE_TIMESTAMP="
20260717190000 20260718160000 20260721120000 20260722160000 20260805120000
20260805200000 20260807160000 20260820120000 20260822190000 20260824120000
20260825120000 20260826190000 20260827010000
"

# Same POPULATION as NNNN, above — the answer to the timestamp question is the
# same answer over the same set. The anchor is the position of the canonical
# name, not `^supabase/migrations/…`: the list of `pop_migrations` is "<ref> <nome>".
while IFS= read -r path; do
  fname=$(basename "$path")
  ts=$(sed -nE 's/^([0-9]{14})_[0-9]{4}_.+\.sql$/\1/p' <<<"$fname")
  [ -z "$ts" ] && continue
  grep -qw "$ts" <<<"$DIVIDA_DE_TIMESTAMP" && continue

  conflict=$(grep -E "^[A-Za-z0-9_./-]+ ${ts}_[0-9]{4}_.+\.sql$" "$populacao" \
    | grep -vE " ${fname}\$" || true)
  if [ -n "$conflict" ]; then
    echo "pre-commit BLOQUEADO: o TIMESTAMP $ts de '$fname' já existe em: $(awk '{printf "%s(%s) ", $1, $2}' <<<"$conflict" | sed 's/ $//')" >&2
    echo "O timestamp é a PK de supabase_migrations.schema_migrations: repetido, o db push colide na PK e o db reset quebra (issue #143)." >&2
    echo "Escolha um instante livre — e renumerar só o NNNN não resolve: os dois têm de ser únicos." >&2
    echo "Correção orientada pelo dono: DESKCOMM_GOV_MIGRATION_EDIT=1." >&2
    houve_conflito=1
  fi
done <<<"$new_migrations"

[ "$houve_conflito" = 1 ] && exit 1
exit 0
