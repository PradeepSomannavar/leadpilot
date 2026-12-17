#!/usr/bin/env bash
# conferir-isolamento-do-kit.sh — runs the
# `hostgator-setup-kit/update.sh` isolation rules check against a database
# that just received the `supabase/baseline.sql` from this checkout (issue #1909).
#
#   bash scripts/check-kit-isolamento.sh <container> <banco>
#
# Called by `scripts/test-db.sh` (mandatory job
# `invariants`), after installing and updating.
#
# ## O incidente
#
# #1578 wrote `create policy` inside `fn_honorarios_provisionar()`'s body. The
# `update.sh` check reads the expected rules from the baseline TEXT and started
# to charge 8 table rules that only exist with the module installed: from
# v1.61.0 to v1.63.0 the update of almost every installation stopped with the CRM
# behind the maintenance page (#1893, #1897, #1899). The five mandatory checks
# were green: `test:db` applied the baseline, but no one ran the kit check against it.
#
# ## The versions checked, and why not just the one in this checkout
#
# 1. that of `update.sh` FROM THIS checkout — gets a new faulty check;
# 2. that of `update.sh` from the LAST RELEASE PUBLISHED — takes a new baseline than the script
#    old man doesn't understand. This is what runs on the VPS: the `update.sh`
#    running is the one on the disk, read before the `git checkout` of the new version;
# 3. fixed, that of v1.63.0: the last one whose check covers every rule written in the
#    text, without asking if the table exists. Measured tag by tag: from v1.39.0 to
#    v1.63.0 the awk that assembles the expected rules is the same (only the `LC_ALL=C`
#    of the sort changes, in v1.58.1); v1.63.1 brought the filter by existing table
#    (#1906). It represents every installation that still runs one of these scripts — and
#    the latest release alone would NOT catch the incident itself: it already has the filter.
#
# ## Like: the REAL excerpt from the script, never a copy
#
# The check is not a callable function — it is code running within the
# database step. Copying her here would get old at her first change. The
# excerpt is cut from `update.sh` itself between two markers that exist in EVERY
# version that has the check (v1.39.0 onwards, measured tag by tag): the `E AS
# REGRAS DE ISOLAMENTO SÃO CONFERIDAS` header and the FIRST assignment of `faltando`.
#
# The cut stops at the first comparison on purpose: what comes next is the
# RECREATION of the missing rules, and it would silently cure a newly installed
# database with an absent rule. Here the database has just received the entire baseline —
# any absence in the first comparison is a defect, either in the baseline or in the script.
#
# Access to the database is the only part changed: `pg_container` (in the
# kit, `docker run postgres:17-alpine psql <url> …`) becomes `docker exec` in
# the test:db container, with the SAME psql arguments that the excerpt passed.
#
# ## What is the latest release
#
# `CONFERENCIA_KIT_RELEASE=vX.Y.Z` chooses by hand (it's the button to prove against a
# previous release). Without it: `gh release view` when there is `GH_TOKEN` (the CI —
# the anonymous API has a ceiling of 60 queries/hour per IP, and the executor itself
# is a single IP); otherwise `ultima_release_estavel` from the kit itself
# (`/releases/latest`). Never the largest tag: tag is not published release (see the header of
# this function at _common.sh). No response, FAIL — a gate that skips silently is not a gate.
#
# In a FORK without its own release, `gh release view` asks the fork and
# comes back empty, and the new tags are not in it either — the CI of every
# fork failed here with the green baseline. So, without a release in the
# repository itself, the question goes to the PAI repository (`gh repo view`), and
# the tag is fetched there. Fork with its own release continues to respond to yours.
set -euo pipefail

CONTAINER="${1:?uso: $0 <container> <banco>}"
BANCO="${2:?uso: $0 <container> <banco>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KIT="$ROOT/hostgator-setup-kit"

release="${CONFERENCIA_KIT_RELEASE:-}"
origem_das_tags="origin"
repo_release="${CONFERENCIA_KIT_REPO:-}"
if [ -n "$repo_release" ]; then
  if ! [[ "$repo_release" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*$ ]]; then
    echo "FATAL: CONFERENCIA_KIT_REPO deve ser owner/repository, sem URL ou argumentos." >&2
    exit 1
  fi
  origem_das_tags="https://github.com/$repo_release.git"
  if [ -z "$release" ]; then
    command -v gh >/dev/null 2>&1 || {
      echo "FATAL: gh é necessário para consultar CONFERENCIA_KIT_REPO." >&2
      exit 1
    }
    release="$(gh release view -R "$repo_release" --json tagName -q .tagName 2>/dev/null || true)"
    [ -n "$release" ] || {
      echo "FATAL: não consegui ler a release de CONFERENCIA_KIT_REPO=$repo_release; nenhuma origem alternativa foi usada." >&2
      exit 1
    }
  fi
fi
if [ -z "$repo_release" ] && [ -z "$release" ] && [ -n "${GH_TOKEN:-}" ] && command -v gh >/dev/null 2>&1; then
  release="$(cd "$ROOT" && gh release view --json tagName -q .tagName 2>/dev/null || true)"
  if [ -z "$release" ]; then
    pai="$(cd "$ROOT" && gh repo view --json parent -q '.parent | select(. != null) | .owner.login + "/" + .name' 2>/dev/null || true)"
    if [ -n "$pai" ]; then
      release="$(gh release view -R "$pai" --json tagName -q .tagName 2>/dev/null || true)"
      [ -n "$release" ] && origem_das_tags="https://github.com/$pai.git"
    fi
  fi
fi
if [ -z "$release" ]; then
  release="$(cd "$ROOT" && bash -c 'source "$1/_common.sh" >/dev/null 2>&1; ultima_release_estavel' _ "$KIT" || true)"
fi
case "$release" in
  v[0-9]*) ;;
  *) echo "FATAL: não consegui saber qual é a última release publicada (sem rede? API fora?)." >&2
     echo "       Diga qual com CONFERENCIA_KIT_RELEASE=vX.Y.Z e rode de novo." >&2
     exit 1 ;;
esac

# The file for each release. In CI, the checkout is shallow and without tags:
# it only searches for the tag, shallow too. In a complete tree, search without
# --depth — with it, git would mark the repository of whoever runs it as shallow.
ANTES_DO_FILTRO="v1.63.0"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/deskcomm-update-sh.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
update_sh_da() {  # update_sh_da <tag> — path of a copy of the tag's update.sh
  if ! git -C "$ROOT" rev-parse -q --verify "refs/tags/$1^{commit}" >/dev/null; then
    local profundidade=""
    [ "$(git -C "$ROOT" rev-parse --is-shallow-repository)" = true ] && profundidade="--depth=1"
    git -C "$ROOT" fetch -q --no-tags $profundidade "$origem_das_tags" "+refs/tags/$1:refs/tags/$1"
  fi
  git -C "$ROOT" show "$1:hostgator-setup-kit/update.sh" > "$TMP/$1"
  printf '%s' "$TMP/$1"
}

# conferir <label> <update.sh> — 0 if no rule is missing, 1 is missing.
conferir() {
  local rotulo="$1" script="$2" trecho
  trecho="$(sed -n '/E AS REGRAS DE ISOLAMENTO SÃO CONFERIDAS/,/^  faltando="\$(/p' "$script")"
  # The cut MUST have found the beginning and the end. Without this guard, a renamed
  # marker would return an empty section and the "passaria" check without having run.
  if ! printf '%s\n' "$trecho" | grep -q '^ *esperadas="\$(awk' \
     || ! printf '%s\n' "$trecho" | grep -q '^  faltando="\$('; then
    echo "  ✗ $rotulo: não achei a conferência entre os marcadores em $script" >&2
    return 1
  fi
  local saida
  if ! saida="$(
    cd "$ROOT"
    # O kit roda sob `set -euo pipefail` (_common.sh), e o trecho também.
    url_do_schema() { printf 'test-db'; }
    pg_container() {
      while [ $# -gt 0 ] && [ "${1#-}" != "$1" ]; do shift; done
      [ "${2:-}" = psql ] || { echo "pg_container: chamada inesperada: $*" >&2; return 99; }
      shift 3
      docker exec -i "$CONTAINER" psql -U postgres -d "$BANCO" "$@"
    }
    eval "$trecho"
    printf 'declaradas=%s\n' "$(printf '%s\n' "$esperadas" | grep -c . || true)"
    printf '%s\n' "$faltando" | sed '/^$/d; s/^/falta=/'
  )"; then
    echo "  ✗ $rotulo: o trecho da conferência falhou ao rodar" >&2
    return 1
  fi
  local declaradas faltam
  declaradas="$(printf '%s\n' "$saida" | sed -n 's/^declaradas=//p')"
  faltam="$(printf '%s\n' "$saida" | sed -n 's/^falta=//p')"
  if [ -n "$faltam" ]; then
    echo "  ✗ $rotulo: REGRAS DE ISOLAMENTO AUSENTES — a atualização pararia com o CRM fora do ar:" >&2
    printf '%s\n' "$faltam" | sed 's/|/ na tabela /; s/^/      • /' >&2
    return 1
  fi
  # Zero declared is awk that didn't read anything — the check changes, not the green one.
  if [ "${declaradas:-0}" -eq 0 ]; then
    echo "  ✗ $rotulo: a conferência não declarou regra nenhuma — o instrumento não mediu" >&2
    return 1
  fi
  echo "    ✓ $rotulo: $declaradas regras declaradas, todas no banco"
}

falhas=0
conferir "update.sh deste checkout" "$KIT/update.sh" || falhas=$((falhas + 1))
conferir "update.sh da última release ($release)" "$(update_sh_da "$release")" || falhas=$((falhas + 1))
if [ "$release" != "$ANTES_DO_FILTRO" ]; then
  conferir "update.sh da $ANTES_DO_FILTRO (sem filtro por tabela)" "$(update_sh_da "$ANTES_DO_FILTRO")" || falhas=$((falhas + 1))
fi
[ "$falhas" -eq 0 ] || exit 1
