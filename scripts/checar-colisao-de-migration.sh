#!/usr/bin/env bash
# checar-colisao-de-migration.sh — the number that the PR adds cannot already be taken.
#
# ## A classe de defeito (issue #285)
#
# Two PRs with migrations with DIFFERENT NAMES do not conflict textually: the merge
# comes out clean, the commit comes out without `pre-commit`, and the duplicate
# number comes out silent. Measured in 14/09: #804 entered with `0241` that #770
# already occupied from lot 2, and no guard saw (TRIAGEM.md:913-924). `0161` was
# contested by five PRs. The measurement criterion by number only existed in the local
# hook — `core.hooksPath` is a local configuration, NOT versioned: a fork never
# executes it, and no `ci.yml` job invoked it (`triagem/references/complemento-do-ci.md`, §1).
#
# ## The rule is the one that repo already practices — the same, against REMOTO
#
# Mirrors the NNNN/timestamp part of
# `.agents/skills/deskcomm-contribuir/scripts/hooks/check-migration-triple.sh`, replacing the
# index with the PR diff (the CI has nothing staged). What the measurement criterion decides:
#
#   * only the file that the PR ADDS enters the account (`--diff-filter=A`): edit or
#     reordering existing migration does not add any file, and passes;
#   * with `-M`, a rename appears as `R` and passes. DECLARED LIMIT, as in the hook: it
#     "não é rede para renumeração" (TRIAGEM.md:906) —
#     close this is the maintainer tree probe, not this step;
#   * two files FROM THIS PR with the same NNNN (or the same timestamp) fail: it is the probe
#     TRIAGEM.md:926 (`uniq -d`) tree restricted to PR additions;
#   * duplicate that ALREADY exists in the base is not from PR (TRIAGEM.md:934: with baseline, "if
#     she also returns the duplicate, the number is old and not from the batch");
#   * the merge of main itself does not add anything: in `pull_request` the HEAD is the merge ref,
#     which already contains the base.
#
# ## Why does the base fetch live here
#
# Measured in run 35091061120: the checkout of job `verify` is `--depth=1`
# of the merge ref and does NOT have any ref `origin/main`. The two-TREES
# diff needs both trees, not merge-base — which is precisely what a shallow
# clone doesn't have, and what makes `origin/main...HEAD` impossible there.
# So the base is resolved here, with shallow fetch when the clone is shallow.
#
# `origin/<branch>` is UPDATED before measuring, always: old remote ref gives false green
# exactly in the case of this issue — another PR merged the number first and the branch
# still points to the fork point. If the fetch fails and there is a local copy, measure
# against it by **declaring** a `::warning` — fail by network is the red class that trains
# to ignore red (reason in the tests/unit/preambulo-do-ci-nao-come-o-relogio.test.ts header).
#
# ## The measured limit: branch behind the base
#
# The diff of two trees only has the meaning of the merge when the HEAD CONTAINS the
# base — which is the case of `pull_request`, where the HEAD is the merge ref (base +
# PR; measured in the 35091061120 run). In a branch that was left behind, the
# migration that only exists in the base enters as DELETION and `-M` pairs it with the
# new migration from PR: measured, `git diff --name-status -M origin/main HEAD --
# supabase/migrations/` returned `R100 ..._0268_rascunho.sql -> ..._0268_lembrete.sql` —
# and the addition disappears from `--diff-filter=A`. Silent green is what this step
# cannot do, so the divergence is DECLARED in a `::warning`; in CI it doesn't appear (the
# base is the parent of the merge ref, and the shallow clone doesn't even have history to judge).
#
# ## O universo medido (issue #1155)
#
# "Próximo livre" measured only in BASE ∪ HEAD is misleading: local branch of another
# session and head of another open PR occupy number and were invisible — in a single day,
# 0275 was born in two PRs and in a local branch, and each one asked a tool that only saw
# the two trees (three renumberings: 0265 → 0275 → 0283). Now we also measure clone
# refs/heads and refs/remotes. Two exclusions for the target not to measure itself: refs
# that resolve to the SAME commit as the base (already measured) or the HEAD (this PR)
# leave the account — the trap registered in the issue is the scan pointing "tomada" to the
# branch itself. When another ref raises the ceiling, the output NAMES who has the number;
# Renumbering the branch itself is the decision of the branch owner, not blind advice from here.
#
# Where there are no other refs to measure (the shallow CI clone, for example),
# the behavior degrades to that of before AND the output DECLARES the threshold:
# "branches locais e outros PRs abertos NÃO foram medidos". Number without
# declared measurement criterion is the defect that this repo already pays elsewhere.
#
# ## The PRs OPEN, including fork (19/09/2026)
#
# refs/remotes only has a branch that lives in THIS repository. The head of a fork PR lives
# in refs/pull/N/head, which `git clone` does not bring, and the universe above did not
# see it. Measured: #677 (fork) had 0333, and this gate would say "livre" to the owner of
# #1176 — two colleagues messed up the dawn redistribution by inheriting the population of
# this tool. Now the head of each OPEN PR comes in, with three rules that cost someone dearly:
#
#   * population is the OPEN LIST (`gh pr list`), never the wildcard refs/pull/*: a
#     head persists after PR closes — 965 heads vs. 43 PRs open, measured — and
#     an abandoned fork with a high number would push everyone's "próximo livre";
#   * PR listed whose head did not come is "NÃO MEDIDO: #N", and the output declares the SUM
#     (listed versus measured) — the fetch batch with `2>/dev/null` that brought in ZERO heads
#     silent was the mistake of a colleague on the same night;
#   * collision with another PR WARNS (::warning in the file), does not fail: whoever enters first
#     stays and the other renumbers — the other PR may never enter, and red
#     due to something beyond the author's control trains people to ignore red;
#   * the searched heads live in a RODADA namespace (refs/colisao-pr/<PID>), and the
#     round only deletes what is its own: every worktree in a repository sees the same refs, and
#     two sessions running this together would run over each other in the middle of the measurement.
#
# The head of the PR of whoever runs it leaves the account via SHA (it's his HEAD or
# ancestor), never via branch name: `headRefName` of the fork collides with yours (the fork that
# opens the PR of his `main`). The CI does not export GH_TOKEN for this step: there the block
# declares NOT MEASURED and the rest remains the same. The gain is local, at the minute of the push.
#
# ## Not measuring is not passing
#
# Without a resolved basis, this step FAILS (exit 2) declaring NOT MEASURED and the repair
# command. Gate that comes back green without having compared anything is the failure-in-green
# that the triage itself calls the most expensive in a self-host product (complemento-do-ci.md, §7).
#
# Exit: 0 measured and free · 1 collision · 2 not measured.
#
# Usage: bash scripts/checar-colisao-de-migration.sh [base] (default: origin/main)
set -uo pipefail

BASE="${1:-origin/main}"
if ! cd "$(git rev-parse --show-toplevel 2>/dev/null)"; then
  echo "::error::não estou dentro de um repositório git — não há árvore para medir."
  exit 2
fi

nao_medido() {
  echo "::error::$1"
  echo "NÃO MEDIDO: não consegui comparar com '$BASE' — isto NÃO é colisão no PR."
  echo "  Conserto: git fetch origin $BASE"
  exit 2
}

# ── the base is the REMOTE (complemento-do-ci.md §1), never an old copy ─────────────
if [ "${BASE#origin/}" != "$BASE" ]; then
  remoto="${BASE#origin/}"
  opcoes=()
  [ -f "$(git rev-parse --git-dir)/shallow" ] && opcoes+=(--depth=1)
  if ! git fetch --no-tags ${opcoes[@]+"${opcoes[@]}"} origin \
       "+refs/heads/${remoto}:refs/remotes/origin/${remoto}" >/dev/null 2>&1; then
    git rev-parse --verify -q "${BASE}^{commit}" >/dev/null 2>&1 \
      || nao_medido "não consegui buscar '$BASE' e não existe cópia local dela."
    echo "::warning::fetch de '$BASE' falhou — medindo contra a cópia LOCAL, que pode estar atrasada."
  fi
elif ! git rev-parse --verify -q "${BASE}^{commit}" >/dev/null 2>&1; then
  nao_medido "'$BASE' não resolve para commit nenhum neste clone."
fi

# ── what this PR adds ─────────────────────────── ───────────────────────────
# Before measuring: if the branch is behind the base, the tree diff changes meaning (the
# migration that only exists in the base becomes removal and `-M` pairs it with the
# addition of the PR). There is no history to judge in the shallow CI clone, and there the
# base is the parent of the merge ref — the warning is for those who run this outside the CI.
if [ ! -f "$(git rev-parse --git-dir)/shallow" ] \
   && ! git merge-base --is-ancestor "$BASE" HEAD 2>/dev/null; then
  echo "::warning::a base '$BASE' andou depois do fork — esta é a medição da BRANCH, não a do merge. Rode 'git merge $BASE' e meça de novo: migration nova pareada como renome pelo -M não aparece aqui."
fi

adicionadas="$(git diff --name-only -M --diff-filter=A "$BASE" HEAD -- supabase/migrations/ 2>/dev/null \
  | grep -E '^supabase/migrations/[^/]+\.sql$' || true)"
if [ -z "$adicionadas" ]; then
  echo "OK — nenhuma migration acrescentada por este PR (base '$BASE')."
  exit 0
fi
adicionadas_nomes="$(xargs -n1 basename <<<"$adicionadas" | sed '/^$/d')"

base_arvore="$(git ls-tree -r --name-only "$BASE" -- supabase/migrations 2>/dev/null | sed 's#^supabase/migrations/##' || true)"
head_arvore="$(git ls-tree -r --name-only HEAD -- supabase/migrations 2>/dev/null | sed 's#^supabase/migrations/##' || true)"

# ── the other refs of the machine (issue #1155) ────────────────────── ──────────────────────
base_commit="$(git rev-parse "$BASE^{commit}" 2>/dev/null || true)"
head_commit="$(git rev-parse HEAD^{commit} 2>/dev/null || true)"
# Only the ref that belongs to someone else enters the account: neither the base (already
# measured), nor the HEAD (this PR), nor the ancestor of the HEAD — the head of the PR itself
# published before a local commit, the main before a merge, the branches already merged. The
# ancestor filter is ONE pass through the graph (`--no-merged HEAD`), not a `merge-base
# --is-ancestor` per ref. In the shallow clone there is no history to judge ancestry — there
# the list goes in its entirety, as before. PR head copies in refs/remotes/*/pr/N (that's where
# the triage fetch keeps them) are left OUT: the PRs enter through the OPEN list, and these
# copies persist after the PR closes — in the maintainer's clone, 919 of them, 891 of unopened PR
# (measured in 19/09/2026). It would be the refs/pull/* wildcard coming in through the back door.
raso=0; [ -f "$(git rev-parse --git-dir)/shallow" ] && raso=1
filtro_ancestral=(); [ "$raso" = 0 ] && filtro_ancestral=(--no-merged HEAD)
refs_de_outrem() { # $@ = ref patterns
  git for-each-ref ${filtro_ancestral[@]+"${filtro_ancestral[@]}"} \
      --format='%(objectname) %(refname)' "$@" 2>/dev/null \
    | awk -v b="$base_commit" -v h="$head_commit" '
        $2 != "refs/remotes/origin/HEAD" && $2 !~ /^refs\/remotes\/[^\/]+\/pr\/[0-9]+$/ \
          && $1 != b && $1 != h { print $2 }' || true
}
todos_refs="$(refs_de_outrem refs/heads refs/remotes)"

# Only the NNNN of the canonical name <14 digits>_<NNNN>_<slug>.sql. `grep -oE '_[0-9]{4}_'`
# also got the SLUG number — `_0277_relatorio_2024_` became the roof 2024 and the board 2025.
nnnn_das() { sed -nE 's/^[0-9]{14}_([0-9]{4})_.*$/\1/p'; }
# The display name of a ref: the fetched head of a PR becomes "PR aberto #N".
rotulo() { sed -E 's#^refs/colisao-pr/[0-9]+/([0-9]+)$#PR aberto \#\1#'; }

# ── OPEN PRs, including forks (see header) ─────────────────────────────────
# Namespace PER ROUND: every worktree in a repository sees the same refs, and with two
# sessions running this at the same time, clearing the entire refs/colisao-pr would delete
# the other's heads mid-measurement. Each round only reads and only deletes what is its own.
ns="refs/colisao-pr/$$"
tmpd="$(mktemp -d)"; erro_gh="$tmpd/erro-gh"
apagar_refs() { # stdin: ref names. ONE transaction, not a process per ref.
  sed '/^$/d; s/^/delete /' | git update-ref --stdin 2>/dev/null
}
limpar_cabecas() {
  git for-each-ref --format='%(refname)' "$ns" 2>/dev/null | apagar_refs \
    || echo "::notice::não apaguei as refs temporárias de $ns (outro git segurava o lock?) — a próxima rodada as varre."
}
# Abandoned DEAD runs (SIGKILL, crashed machines) do not enter any other run's population
# — each run reads only its own namespace — but retain fork objects and appear in every
# `--all`. Remove namespaces whose PID no longer exists. Use `ps -p`, not `kill -0`: kill -0
# fails for ANOTHER user's process as though it were dead, incorrectly deleting a live run.
varrer_mortas() {
  git for-each-ref --format='%(refname)' refs/colisao-pr 2>/dev/null \
    | awk -F/ '{ print $3 }' | sort -u | while IFS= read -r pid; do
        case "$pid" in '' | *[!0-9]*) continue ;; esac
        [ "$pid" = "$$" ] && continue
        ps -p "$pid" >/dev/null 2>&1 && continue
        git for-each-ref --format='%(refname)' "refs/colisao-pr/$pid" 2>/dev/null | apagar_refs || true
      done
}
varrer_mortas
limpar_cabecas   # PID reused from a dead round: the remainder does not become a population
trap 'limpar_cabecas; rm -rf "$tmpd"' EXIT

# THE PRs REPOSITORY. The URL comes raw from the configuration: `git remote get-url` already
# applies insteadOf. With the origin in a FORK — the contributor clone —, the PRs live in the PAI
# repository: listing the fork returns zero, and this zero would come out as a measurement (review of
# 19/09/2026). The heads come from the parent too: the fork has no refs/pull from the PRs of the project.
export GH_PROMPT_DISABLED=1
url_origin="$(git config --get remote.origin.url 2>/dev/null || true)"
repo_origin=""
case "$url_origin" in
  *github.com[:/]*) repo_origin="$(sed -E 's#^.*github\.com[:/]+##; s#/+$##; s#\.git$##' <<<"$url_origin")" ;;
esac
repo_prs="$repo_origin"; fonte_cabecas="origin"
prs_listados=""; prs_n_listados=0; prs_medidos=0; prs_falhos=""; prs_motivo=""; proprios=""
if [ -n "$repo_origin" ]; then
  if pai="$(gh repo view "github.com/$repo_origin" --json isFork,parent \
              --jq 'if .isFork then .parent.owner.login + "/" + .parent.name else "" end' 2>"$erro_gh")"; then
    pai="$(grep -E '^[^/[:space:]]+/[^/[:space:]]+$' <<<"$pai" | head -1 || true)"
    if [ -n "$pai" ]; then
      repo_prs="$pai"; fonte_cabecas="https://github.com/$pai.git"
      if [ "${BASE#origin/}" != "$BASE" ]; then
        echo "::warning::a origin é um FORK ($repo_origin): a base '$BASE' é a main do FORK, que pode estar atrás da de $pai. Colisão com a main de verdade só aparece medindo contra ela: git remote add upstream https://github.com/$pai.git && bash scripts/checar-colisao-de-migration.sh upstream/main"
      fi
    fi
  else
    prs_motivo="não consegui saber se a origin ($repo_origin) é um fork: $(grep -m1 . "$erro_gh" 2>/dev/null || echo 'gh não respondeu')"
  fi
fi
if [ -z "$prs_motivo" ]; then
  if lista_gh="$(gh pr list ${repo_prs:+--repo "github.com/$repo_prs"} --state open --limit 1000 \
                   --json number,isCrossRepository,headRefName \
                   --jq '.[] | "\(.number) \(.isCrossRepository) \(.headRefName)"' 2>"$erro_gh")"; then
    validas="$(grep -E '^[0-9]+ (true|false) [^[:space:]]+$' <<<"$lista_gh" || true)"
    if [ -n "$(tr -d '[:space:]' <<<"$lista_gh")" ] && [ -z "$validas" ]; then
      # It said 0 but it didn't say any number: it's not "zero PRs abertos", it's an answer that I don't understand.
      prs_motivo="o gh respondeu sem número de PR nenhum ($(head -1 <<<"$lista_gh"))"
    else
      # PR ITSELF comes out by NUMBER — ancestry an amendment or rebase undoes it. In CI the number
      # is GITHUB_REF (refs/pull/N/merge); outside of it, it is the PR OF THIS repository whose
      # branch is the one now. Branch name ALONE is not suitable: a fork that opens PR from its `main`
      # collides with yours (headRefName is not qualified) — so only PR that is not from a fork counts.
      ramo_atual="$(git symbolic-ref --short -q HEAD || true)"
      n_ci="$(sed -nE 's#^refs/pull/([0-9]+)/merge$#\1#p' <<<"${GITHUB_REF:-}")"
      proprios="$(awk -v r="$ramo_atual" -v c="$n_ci" \
                    '($1 == c) || ($2 == "false" && r != "" && $3 == r) { print $1 }' <<<"$validas")"
      prs_listados="$(awk -v p=" $(tr '\n' ' ' <<<"$proprios")" 'index(p, " " $1 " ") == 0 { print $1 }' <<<"$validas")"
      prs_n_listados="$(grep -c . <<<"$validas" || true)"
    fi
  else
    prs_motivo="$(grep -m1 . "$erro_gh" 2>/dev/null || true)"; [ -z "$prs_motivo" ] && prs_motivo="gh não respondeu"
  fi
fi
if [ -n "$prs_listados" ]; then
  opcoes_pr=(); [ "$raso" = 1 ] && opcoes_pr+=(--depth=1)
  specs=()
  while IFS= read -r n; do specs+=("+refs/pull/$n/head:$ns/$n"); done <<<"$prs_listados"
  # A batch is a trip to the network; but ONE missing head aborts the entire lot. Then, if
  # the batch fails, repeat one by one — only to NAME who failed, never to skip silently.
  if ! git fetch --no-tags -q ${opcoes_pr[@]+"${opcoes_pr[@]}"} "$fonte_cabecas" "${specs[@]}" >/dev/null 2>&1; then
    while IFS= read -r n; do
      git fetch --no-tags -q ${opcoes_pr[@]+"${opcoes_pr[@]}"} "$fonte_cabecas" \
        "+refs/pull/$n/head:$ns/$n" >/dev/null 2>&1 || true
    done <<<"$prs_listados"
  fi
  # SUM control: every PR listed becomes a ref, or is UNMEASURED named.
  obtidas="$(git for-each-ref --format='%(refname)' "$ns" 2>/dev/null | sed "s#^$ns/##")"
  prs_medidos="$(awk 'NR == FNR { ok[$1] = 1; next } ($1 in ok) { n++ } END { print n + 0 }' \
                   <(printf '%s\n' "$obtidas") <(printf '%s\n' "$prs_listados"))"
  prs_falhos="$(awk 'NR == FNR { ok[$1] = 1; next } !($1 in ok) { printf "%s#%s", (s++ ? " " : ""), $1 }' \
                  <(printf '%s\n' "$obtidas") <(printf '%s\n' "$prs_listados"))"
fi
cabecas="$(refs_de_outrem "$ns")"

# ── the listing, BATCH: no process per ref ──────────────────── ────────────────────
# Measured in 19/09/2026 in a clone with 2601 refs: main took ~21 min (ls-tree per ref,
# concatenated into a variable that bash recopies every time); `cat-file --batch-check`
# gives the tree of supabase/migrations for each ref in a single process, and hundreds of
# refs share the SAME tree — `diff-tree --stdin` lists only the unique trees, in another process.
outras_medidas="$(grep -c . <<<"$todos_refs" || true)"
todas="$(printf '%s\n%s\n' "$todos_refs" "$cabecas" | sed '/^$/d')"
arvore_por_ref=""; nomes_por_arvore=""
if [ -n "$todas" ]; then
  # "<ref> <árvore>"
  arvore_por_ref="$(sed 's#$#:supabase/migrations#' <<<"$todas" \
    | git cat-file --batch-check='%(objectname) %(objecttype)' 2>/dev/null \
    | paste -d' ' <(printf '%s\n' "$todas") - | awk '$3 == "tree" { print $1, $2 }')"
  vazia="$(git hash-object -t tree /dev/null)"
  # "<árvore> <nome>": `diff-tree --stdin` against the empty tree lists each entire tree.
  nomes_por_arvore="$(cut -d' ' -f2 <<<"$arvore_por_ref" | sed '/^$/d' | sort -u | sed "s#^#$vazia #" \
    | git diff-tree -r --name-only --stdin 2>/dev/null \
    | awk -v v="$vazia" '$1 == v && NF == 2 { a = $2; next } { print a, $0 }')"
fi
# TWO SETS FOR TWO FUNCTIONS. The POPULATION (the next free one) is everything: the main and
# the ENTIRE trees of the other refs — if it were assembled from what each PR adds to the
# main, the number of a newly merged PR would disappear from both halves (it left the open
# list and was subtracted along with the main: it was the 0324 of the #1249, in 19/09/2026).
# ASSIGNMENT ("também está no PR aberto #N") is just what the head ADDS to main: every head
# carries the migrations it inherited, and assigning for the entire set would name, in a
# collision with main, every open PR that has already brought to main — as if the number were its own.
outras_arvores="$(cut -d' ' -f2- <<<"$nomes_por_arvore" | sed '/^$/d' | sort -u)"
# "N<espaço>nome" than each PR head adds —
# no associative array: macOS bash is 3.2
arvores_prs="$(awk -v ns="$ns/" '
  FILENAME == ARGV[1] { na_base[$0] = 1; next }
  FILENAME == ARGV[2] { nomes[$1] = nomes[$1] "\n" substr($0, length($1) + 2); next }
  index($1, ns) == 1 && ($2 in nomes) {
    p = substr($1, length(ns) + 1); m = split(substr(nomes[$2], 2), l, "\n")
    for (i = 1; i <= m; i++) if (!(l[i] in na_base)) print p, l[i]
  }' <(printf '%s\n' "$base_arvore") <(printf '%s\n' "$nomes_por_arvore") <(printf '%s\n' "$arvore_por_ref"))"

# Next free measured in the UNIVERSE: the two trees, the other clone refs and the
# heads of the open PRs. Just looking at the local listing is the error that
# complemento-do-ci.md §1 points out in the hook — "compare contra o remoto"; just look at
# base+HEAD is the blind man of #1155; looking only at refs/remotes is the blind side of forks.
ultimo_base_head="$(printf '%s\n%s\n' "$base_arvore" "$head_arvore" | nnnn_das | sort -n | tail -1)"
ultimo="$(printf '%s\n%s\n%s\n' "$base_arvore" "$head_arvore" "$outras_arvores" | nnnn_das | sort -n | tail -1)"
proximo_livre=""
[ -n "$ultimo" ] && proximo_livre="$(printf '%04d' $((10#$ultimo + 1)))"

# ALWAYS declare the board's rule - number without declared scope is the defect of #1155.
escopo_do_proximo_livre() {
  local regua="'$BASE' ∪ HEAD"
  [ "$outras_medidas" -gt 0 ] && regua="$regua ∪ $outras_medidas outra(s) ref(s) deste clone"
  [ "$prs_medidos" -gt 0 ] && regua="$regua ∪ $prs_medidos PR(s) aberto(s)"
  echo "Próximo livre medido em $regua: NNNN=${proximo_livre:-?}"
  if [ "$outras_medidas" -eq 0 ]; then
    echo "::warning::branches locais NÃO foram medidos — confira com a triagem antes de renomear."
  fi
  if [ -n "$prs_motivo" ]; then
    echo "::warning::NÃO MEDIDO: PRs abertos (inclusive de fork) — $prs_motivo. Confira com a triagem antes de renomear."
  else
    echo "PRs abertos${repo_prs:+ em $repo_prs}: ${prs_n_listados} listado(s), ${prs_medidos} medido(s).${proprios:+ O seu fica fora: $(sed 's/^/#/' <<<"$proprios" | paste -sd' ' -).}"
    [ -n "$prs_falhos" ] && echo "::warning::NÃO MEDIDO: ${prs_falhos} — a cabeça não pôde ser buscada; o número desses PRs não entrou na conta."
  fi
  return 0
}

# If another ref raised the ceiling, NAME who has the number: "declarar tomado" without the
# owner is the trap that #1155 registers ("a resposta vem 'tomada' apontando para você
# mesmo"). The branch owner decides to renumber it or give it up; here we only measure who we are.
if [ $((outras_medidas + prs_medidos)) -gt 0 ] && [ -n "$ultimo" ] && [ -n "$ultimo_base_head" ] \
   && [ "$ultimo" -gt "$ultimo_base_head" ]; then
  arvores_do_teto="$(grep -E "^[0-9a-f]+ [0-9]{14}_${ultimo}_" <<<"$nomes_por_arvore" | cut -d' ' -f1 | sort -u || true)"
  donos="$(awk 'FILENAME == ARGV[1] { t[$1] = 1; next } ($2 in t) { print $1 }' \
             <(printf '%s\n' "$arvores_do_teto") <(printf '%s\n' "$arvore_por_ref") \
           | sort -u | rotulo | tr '\n' ' ' | sed 's/ *$//' || true)"
  echo "::notice::NNNN=${ultimo} (o teto medido) existe em: ${donos:-?} — não é colisão sua; se for branch sua descartável, apagá-la libera o número."
fi

falhou=0
while IFS= read -r nome; do
  [ -z "$nome" ] && continue
  caminho="supabase/migrations/$nome"
  ts="$(sed -nE 's/^([0-9]{14})_[0-9]{4}_.+\.sql$/\1/p' <<<"$nome")"
  nnnn="$(sed -nE 's/^[0-9]{14}_([0-9]{4})_.+\.sql$/\1/p' <<<"$nome")"

  if [ -z "$nnnn" ] || [ -z "$ts" ]; then
    echo "::error file=$caminho::migration nova fora do padrão <timestamp de 14 dígitos>_<NNNN>_<slug>.sql"
    echo "CI REPROVADO: '$nome' não segue <timestamp de 14 dígitos>_<NNNN>_<slug>.sql (doutrina de migrations). Sem NNNN no nome, a colisão de número é imensurável."
    falhou=1
    continue
  fi

  colisao_n="$(grep -E "^[0-9]{14}_${nnnn}_.+\.sql$" <<<"$base_arvore" || true)"
  colisao_t="$(grep -E "^${ts}_[0-9]{4}_.+\.sql$" <<<"$base_arvore" || true)"
  if [ -n "$colisao_n" ]; then
    lista="$(tr '\n' ' ' <<<"$colisao_n" | sed 's/ *$//')"
    echo "::error file=$caminho::NNNN=$nnnn já existe em '$BASE': $lista"
    echo "CI REPROVADO: NNNN=$nnnn de '$nome' já existe em '$BASE': $lista"
    escopo_do_proximo_livre | sed 's/^/  /'
    echo "  Troque o TIMESTAMP junto (date -u +%Y%m%d%H%M%S) — renumerar só o NNNN é o que fabrica colisão de timestamp."
    falhou=1
  fi
  if [ -n "$colisao_t" ]; then
    lista="$(tr '\n' ' ' <<<"$colisao_t" | sed 's/ *$//')"
    echo "::error file=$caminho::timestamp $ts já existe em '$BASE': $lista"
    echo "CI REPROVADO: timestamp $ts de '$nome' já existe em '$BASE': $lista"
    echo "  O Supabase usa o timestamp como identidade da migration; dois iguais quebram db push/reset."
    falhou=1
  fi

  # Another OPEN PR (including fork) with the same NNNN or timestamp: NOTICE in
  # the file, do not fail — whoever enters first stays; the other PR may never enter.
  if [ -n "$arvores_prs" ]; then
    # Whoever has the SAME file (same full name) is not another owner: it is the published
    # head of this PR before an amend/rebase, or a PR stacked on top of it. Without this,
    # the amendment orders the author to renumber against himself (review by 19/09/2026).
    iguais="$(awk -v f="$nome" '$2 == f { print $1 }' <<<"$arvores_prs" | sort -u)"
    donos_n="$(grep -E "^[0-9]+ [0-9]{14}_${nnnn}_.+\.sql$" <<<"$arvores_prs" | cut -d' ' -f1 | sort -un \
                 | { if [ -n "$iguais" ]; then grep -vxF "$iguais"; else cat; fi; } \
                 | sed 's/^/PR aberto #/' | paste -sd, - | sed 's/,/, /g' || true)"
    donos_t="$(grep -E "^[0-9]+ ${ts}_[0-9]{4}_.+\.sql$" <<<"$arvores_prs" | cut -d' ' -f1 | sort -un \
                 | { if [ -n "$iguais" ]; then grep -vxF "$iguais"; else cat; fi; } \
                 | sed 's/^/PR aberto #/' | paste -sd, - | sed 's/,/, /g' || true)"
    if [ -n "$donos_n" ]; then
      echo "::warning file=$caminho::NNNN=$nnnn também está em: $donos_n — não reprova: quem entrar primeiro fica, e o outro renumera (NNNN e timestamp juntos)."
    fi
    if [ -n "$donos_t" ]; then
      echo "::warning file=$caminho::timestamp $ts também está em: $donos_t — o Supabase usa o timestamp como identidade; quem entrar depois troca o seu."
    fi
  fi

  # Tree probe (TRIAGEM.md:926) restricted to additions: NNNN/timestamp repeated between
  # files FROM THIS PR — the pre-commit hook doesn't see this, neither does the blind merge.
  gemeas_n="$(grep -cE "^[0-9]{14}_${nnnn}_.+\.sql$" <<<"$adicionadas_nomes" || true)"
  if [ "${gemeas_n:-0}" -gt 1 ]; then
    lista="$(grep -E "^[0-9]{14}_${nnnn}_.+\.sql$" <<<"$adicionadas_nomes" | tr '\n' ' ' | sed 's/ *$//')"
    echo "::error file=$caminho::NNNN=$nnnn repetido entre os arquivos deste PR: $lista"
    echo "CI REPROVADO: NNNN=$nnnn aparece em $gemeas_n arquivos deste PR: $lista"
    escopo_do_proximo_livre | sed 's/^/  /'
    falhou=1
  fi
  gemeas_t="$(grep -cE "^${ts}_[0-9]{4}_.+\.sql$" <<<"$adicionadas_nomes" || true)"
  if [ "${gemeas_t:-0}" -gt 1 ]; then
    lista="$(grep -E "^${ts}_[0-9]{4}_.+\.sql$" <<<"$adicionadas_nomes" | tr '\n' ' ' | sed 's/ *$//')"
    echo "::error file=$caminho::timestamp $ts repetido entre os arquivos deste PR: $lista"
    echo "CI REPROVADO: timestamp $ts aparece em $gemeas_t arquivos deste PR: $lista"
    echo "  O Supabase usa o timestamp como identidade da migration; dois iguais quebram db push/reset."
    falhou=1
  fi
done <<<"$adicionadas_nomes"

if [ "$falhou" = 1 ]; then
  echo
  echo "Correção: renumerar o arquivo do PR para um NNNN livre E trocar o TIMESTAMP junto, no mesmo commit."
  echo "  Os casos legítimos (editar, renomear, merge da main, dívida antiga da base) já passam por construção — ver o cabeçalho deste script."
  exit 1
fi
echo "OK — $(grep -c . <<<"$adicionadas_nomes") migration(ões) nova(s) com NNNN/timestamp livres contra '$BASE'."
escopo_do_proximo_livre
exit 0
