#!/usr/bin/env bash
# migration-populacao.sh — the POPULATION of the question "esse
# número de migration já foi usado ou reservado?" (issue #1273).
#
# ## Why is this a library, not just another copy
#
# Eight places in the repo answered this question, and each one measured a
# smaller section than the question (issue #1273): the main of a FORK instead of
# the main of the product, only local branches without open PRs, heads already
# fetched from PRs CLOSED, the DISK instead of the current main, and an OLD copy
# of the head of a PR. Each cut was a reimplementation of the same function — and
# a rule that diverges eight times is the signature that it needs only ONE place.
#
# The pattern reference is `scripts/checar-colisao-de-migration.sh` (the
# #1269): the same anchor as NNNN, the same list of OPEN PRs (never the
# wildcard refs/pull/*, which persists after closing), and the same "NÃO
# MEDIDO" declared instead of silence. This file is the part that local
# and pre-flight hooks can use without going to the network; the CI
# script, which can continue, also continues measuring the heads of the open PRs.
#
# ## Usage
#
#   source scripts/migration-populacao.sh
#   ref="$(pop_main_do_produto)" # the PRODUCT main, or nothing + rc 1
#   pop_refs_de_outrem "$ref" # the local population of refs
#   pop_migrations "$ref" $(pop_refs_de_outrem "$ref") # "<ref> <arquivo>"
#   ... | pop_nnnn_de # only NNNN, with the right anchor
#
# ## Absence of the library: degrades, does not break
#
# The caller (pre-commit hooks, pre-flight) does `source` with `|| true` and, without
# This file keeps the old population and SAYS it is the old one. A hook that
# shrinks the universe without saying it is the defect that this issue
# fixes; so the absence is never silent, and never becomes a new blocking:
# without the library the behavior is byte-by-byte as before, plus a line declaring.
#
# `guard-hooks-atualizados.sh` (dispatcher first) compares `loop/hooks/`
# with `origin/main`; this library lives outside of it because it is not a
# hook. This is safe for the stated reason: hook and library travel in the
# SAME commit, so a checkout never has the new hook with the old library —
# and when the library is missing, the declaration path is the same as before.
#
# ## What DOES NOT fit here, and why
#
# OPEN PRs do not enter: pre-commit hooks do not go to the network.
# What this file does is deliver the half that is LOCAL and name what
# was left out, with the command that covers the rest (`pnpm
# checar:colisao-de-migration`). A hook that blocks commits due to lack
# of network exchanges a rare risk for a daily crash — the same criteria
# as `guard-hooks-atualizados.sh` (§"O que este guard NÃO faz, declarado").

# ─────────────────────────────────────────────────────────────────────────────
# pop_slug_de <url> — lowercase "dono/repo", no schema/host and no ".git". The URL
# comes RAW from `git config --get remote.<n>.url`: `git remote get-url` already
# applies insteadOf, and insteadOf is precisely what makes a fork appear to be the
# main one. (ssh `git@github.com:dono/repo.git` and https fall into the same two.)
pop_slug_de() {
  printf '%s' "${1:-}" | tr 'A-Z' 'a-z' \
    | sed -E 's#^.*github\.com[:/]+##; s#\.git$##; s#/+$##'
}

# pop_main_do_produto — the ref that is the main of the MAIN REPOSITORY.
#
# The question "este número já foi usado?" is about the PRODUCT, not
# about its clone: in a fork, `origin/main` is the main of the fork,
# which may be behind the main one (measured in the case of #1273: fork
# stopped at 0323, main already at 0324, and the hook said "livre" with exit 0).
#
# The remote that points to the main repository has ANY name
# (`origin`, `upstream`, `produto`) — it's the URL that decides, not the name.
#
# It outputs 1 (and prints nothing) when no remote is the primary.
# The caller CHOOSES what to do: anyone who only has fork remotes
# declares NOT MEASURED; Whoever is in a fixture without any network
# (no remote from GitHub) continues measuring what they already measured.
# ─────────────────────────────────────────────────────────────────────────────
pop_main_do_produto() {
  local r url slug
  for r in $(git remote 2>/dev/null); do
    url="$(git config --get "remote.$r.url" 2>/dev/null || true)"
    [ -n "$url" ] || continue
    slug="$(pop_slug_de "$url")"
    # The TWO patterns: the exact slug, and the slug with some path before
    # it (a URL with host/prefix that `sed` didn't take). Only the `*/` one
    # DOES NOT match the exact slug — `*/x` requires the slash — and that
    # returned an empty result in a clone whose product remote was correct.
    case "$slug" in
      melgarafael/deskcommcrm | */melgarafael/deskcommcrm)
        printf '%s/main\n' "$r"; return 0 ;;
    esac
  done
  return 1
}

# pop_repo_do_produto — "dono/repo" from main, to `gh` (`--repo`). The
# same two slug shapes as `pop_main_do_produto`, for the same reason.
pop_repo_do_produto() {
  local r url slug
  for r in $(git remote 2>/dev/null); do
    url="$(git config --get "remote.$r.url" 2>/dev/null || true)"
    [ -n "$url" ] || continue
    slug="$(pop_slug_de "$url")"
    case "$slug" in
      melgarafael/deskcommcrm | */melgarafael/deskcommcrm)
        printf 'melgarafael/DeskcommCRM\n'; return 0 ;;
    esac
  done
  return 1
}

# pop_tem_remoto_de_github — is there any remote from GitHub (even from a fork)? It
# serves to distinguish "clone de fork sem o remoto do principal" (which needs to
# declare NOT MEASURED) from "fixture sem nenhum remoto" (which only has what it has).
pop_tem_remoto_de_github() {
  local url
  for url in $(git remote 2>/dev/null); do
    case "$(git config --get "remote.$url.url" 2>/dev/null || true)" in
      *github.com*) return 0 ;;
    esac
  done
  return 1
}

# ─────────────────────────────────────────────────────────────────────────────
# pop_refs_de_outrem <base> — the refs whose migrations go into the local account.
#
#   * BASE enters whenever it solves: it is the main of the product.
#   * `refs/heads` and `refs/remotes` enter TOGETHER. Only local ones (the
#     `git branch` from before) left out the branch that only exists on
#     the remote (the one on another machine, the one on a colleague's fork).
#   * PR copies in `refs/remotes/[<remoto>/]pr/N` are left OUT (both
#     ways: triage searches in `refs/remotes/pr/N`, 1336 in the maintainer
#     clone in 27/09/2026). That's why the 0269 of #965, which lived only in
#     the `refs/remotes/origin/pr/965` copy, DOES NOT enter here: they are
#     copies of heads, not open PRs, and survive the closing of the PR
#     (measured in the maintainer's clone in 19/09/2026: 965 heads against open 43
#     PRs). Measuring them would bring back, through the back door, the number of
#     a dead PR — which is exactly the defect that #1269 closed in the CI script.
#   * `refs/remotes/*/HEAD` is a pointer of convenience, never an owner.
#   * the ref that resolves to the SAME commit as the base (already measured) or the HEAD (the
#     PR of whoever runs it) leaves the account, otherwise the scan
#     accuses the author of colliding with the branch itself (#1155 trap).
# ─────────────────────────────────────────────────────────────────────────────
pop_refs_de_outrem() {
  local base="${1:-}"
  local bc hc
  bc="$(git rev-parse -q --verify "${base}^{commit}" 2>/dev/null || true)"
  hc="$(git rev-parse -q --verify "HEAD^{commit}" 2>/dev/null || true)"
  git for-each-ref --format='%(objectname) %(refname)' refs/heads refs/remotes 2>/dev/null \
    | awk -v b="$bc" -v h="$hc" '
        $1 != b && $1 != h && $2 !~ /\/HEAD$/ \
          && $2 !~ /^refs\/remotes\/(.+\/)?pr\/[0-9]+$/ { print $2 }'
  [ -n "$base" ] || return 0
  git rev-parse -q --verify "${base}^{commit}" >/dev/null 2>&1 && printf '%s\n' "$base"
  return 0
}

# ─────────────────────────────────────────────────────────────────────────────
# pop_migrations <rev>... — "<rev> <nome do arquivo>", the ENTIRE list of
# supabase/migrations of each rev, in three processes for as many revs as there are.
#
# Why not a `git ls-tree` per ref: in the maintainer's clone (188 heads +
# 337 remotes) there are 525 processes, and the old hook's `git branch
# --format=… | while` rewrote the list at each turn. Here: `cat-file
# --batch-check` resolves the supabase/migrations trees of ALL revs in one call;
# UNIQUE trees are listed by one `diff-tree` against the empty tree in another; and the
# awk glues each rev to its tree. Revs that are the SAME commit (same tree)
# share the listing — which is the common case in a clone with many branches.
#
# Since git resolves ANY revision, `HEAD` and
# base go into the same call, with no special case.
#
# Rev that does not resolve, or that does not have supabase/migrations, responds
# `missing` and does not appear. This is "não há o que medir" (the tree does not
# exist), not the UNMEASUREMENT of a PR head that could not be fetched — this
# case is from the CI script, which NAMES the PR instead of silently skipping it.
# ─────────────────────────────────────────────────────────────────────────────
pop_migrations() {
  [ "$#" -gt 0 ] || return 0
  local tmp vazia
  tmp="$(mktemp 2>/dev/null)" || return 0
  # "<rev>:supabase/migrations" → the TREE of each rev, in a single process. `paste`
  # pastes the rev list into the answer, which `cat-file` doesn't know how to do on its own.
  printf '%s:supabase/migrations\n' "$@" \
    | git cat-file --batch-check='%(objectname) %(objecttype)' 2>/dev/null \
    | paste -d' ' <(printf '%s\n' "$@") - \
    | awk '$3 == "tree" { print $1, $2 }' > "$tmp" || true
  [ -s "$tmp" ] || { rm -f "$tmp"; return 0; }
  # SINGLE trees versus EMPTY trees list each entire tree, and `diff-tree
  # --stdin` does this in one process for as many as there are. Revs that are
  # the SAME commit share the listing — which is the common case in a clone
  # with a lot of branches. This is the same path as #1269 (`nomes_por_arvore`),
  # which was measured on the maintainer's clone (525 refs): one `ls-tree` per
  # ref were 525 processes, and the list was rewritten with each turn of `while`.
  vazia="$(git hash-object -t tree /dev/null)"
  cut -d' ' -f2 "$tmp" | sort -u | sed "s#^#$vazia #" \
    | git diff-tree -r --name-only --stdin 2>/dev/null \
    | awk -v v="$vazia" '$1 == v && NF == 2 { a = $2; next } { print a, $0 }' > "$tmp.nomes"
  # "$tmp" = "<rev> <árvore>"; "$tmp.nomes" = "<árvore> <nome>", one line per
  # file. The join is via the TREE (that's what the diff-tree returned) and the
  # OUTPUT comes out in TWO fields "<rev> <nome>" — whoever consumes reaches the
  # name with `cut -d' ' -f2-`, and a third field would become part of their name.
  awk 'NR == FNR { arvores[$1] = arvores[$1] (arvores[$1] ? "\n" : "") $2; next }
       ($2 in arvores) { m = split(arvores[$2], l, "\n");
         for (i = 1; i <= m; i++) if (l[i] != "") print $1, l[i] }' \
    "$tmp.nomes" "$tmp"
  rm -f "$tmp" "$tmp.nomes"
  return 0
}

# ─────────────────────────────────────────────────────────────────────────────
# pop_nnnn_de — stdin with migration NAMES (with or without folder, and with
# or without "<rev> " in front, as it comes from `pop_migrations`), stdout
# with only NNNN, in the right position of the canonical name. `cut -f2-` is
# what makes the two forms come together: with a loose name it is identity.
#
# The `^[0-9]{14}_([0-9]{4})_` anchor is the same as #1269 (`nnnn_das`)
# and the same reason: `grep -oE '_[0-9]{4}_'` and `sed -E
# 's/.*_([0-9]{4})_.*/\1/'` take any group of 4 digits between `_`,
# including one that is in SLUG. With `…_0326_relatorio_2024_anual.sql` the
# loose extraction gives ceiling 2024 and hides a real duplicate of 0326; and
# the `s#.*/#` before the `sed` is mandatory because the path with folder
# (`supabase/migrations/…`) does not match the anchor (measured: 0 output lines).
# ─────────────────────────────────────────────────────────────────────────────
pop_nnnn_de() { pop_campos | sed 's#.*/##' | sed -nE 's/^[0-9]{14}_([0-9]{4})_.*$/\1/p'; }

# pop_campos — stdin in the format of `pop_migrations` ("<rev> <nome>"), stdout
# with just the NAMES. Without it, every crash test would have to remember to take
# the ref out of the front, and an anchor `^` would match the wrong line silently.
pop_campos() { cut -d' ' -f2-; }

# pop_teto_da_populacao — the BIGGEST NNNN ever used on the incoming population.
pop_teto_da_populacao() { pop_nnnn_de | sort -n | tail -1; }

# pop_tem_nnnn <nnnn> — is NNNN already in use in the population? Leave 0 if
# yes. Input: the list of `pop_migrations` ("<ref> <nome>"). The pattern
# matches the NNNN in the POSITION of the canonical name and not any "_NNNN_":
# it is the same anchor as `pop_nnnn_de`, and it is what prevents 0400 from
# matching in `…_0400_` and also `0400` from marrying in the middle of `_10400_`.
pop_tem_nnnn() { pop_campos | grep -qE "[0-9]{14}_${1}_"; }

# pop_ts_em_uso <timestamp> — is the snapshot already in use? Same
# position, different field: Supabase uses the timestamp as the migration identity.
pop_ts_em_uso() { pop_campos | grep -qE "^${1}_[0-9]{4}_"; }

# pop_dica_proximo_livre <nnnn> <base> <population> — the renumbering tip.
#
# The previous tip ("Próximo livre: … | tail -1") was TWO things wrong at once: it
# returned the BIGGEST number ever used (not the next free one — 0335, which
# already existed in the main, was declared "livre"), and only measured `origin/main`
# with a greedy `sed` that took the slug number. Now it returns the BIGGEST + 1,
# told about the SAME population that the hook checks, and says which population it was.
pop_dica_proximo_livre() { # $1 = the colliding NNNN, $2 = base, $3 = population
  local colidindo="$1" base="${2:-}" pop="${3:-}"
  local teto proximo
  teto="$(pop_nnnn_de <<<"$pop" | sort -n | tail -1)"
  if [ -z "$teto" ]; then
    echo "  Nenhuma migration com NNNN entrou na população medida; troque o NNNN e o timestamp e meça de novo."
  else
    proximo="$(printf '%04d' $((10#$teto + 1)))"
    echo "  Teto medido sobre a população do próprio hook${base:+ (base '$base')}: NNNN=${teto} → próximo livre ${proximo}."
    [ "$proximo" = "$colidindo" ] && \
      echo "  (o número que você tentou é o próximo livre da população; o que está tomado é o de outra branch ou de um PR aberto)"
  fi
  pop_aviso_populacao "$base" | sed 's/^/  /'
}

# pop_aviso_populacao — the line that STATES what the bill did not cover.
# Population without a declared scope is the defect that #1155 registered: a number
# without a declared measurement criterion is a number that someone renumbers wrong.
pop_aviso_populacao() { # $1 = "base" or empty; $2 = base name
  local base="${1:-}" nome="${2:-origin/main}"
  if [ -z "$base" ]; then
    printf 'NÃO MEDIDO: a main do PRODUTO (remoto que aponta para melgarafael/DeskcommCRM) não está neste clone.\n'
  fi
  printf 'PRs ABERTOS (inclusive de fork) NÃO foram medidos aqui: hook e pré-voo não vão à rede.\n'
  printf '  Para medir também os PRs abertos: pnpm checar:colisao-de-migration (roda depois do commit).\n'
}
