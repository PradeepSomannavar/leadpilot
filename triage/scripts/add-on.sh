#!/usr/bin/env bash
# Mechanizes TRIAGEM.md's 4 pass — CI's complement, PR to
# PR. Usage: complemento.sh <pr-number> Output: lines
# "CHAVE<TAB>VALOR". Every line is a measurement, none is a verdict.
set -uo pipefail
N="$1"
COMPL_TOP="$(git rev-parse --show-toplevel)"
cd "$COMPL_TOP"

DIFF=$(gh pr diff "$N" 2>/dev/null)
FILES=$(gh pr view "$N" --json files --jq '.files[].path' 2>/dev/null)

# The head of the PR is that of `gh` (headRefOid), and the local copy
# `refs/tri/N` only enters when it is the SAME. The previous version preferred
# the copy and only fell to `gh` when it didn't exist — and `git rev-parse`
# without `--verify` writes its own argument to the output before failing, so
# `SHA` came out with two lines and the merge preview responded "NAO MEDIDO"
# even though `gh` had returned the head (measured in #1180). Worse: an OLD
# `refs/tri/N` measured the old head without warning — in 19/09/2026 there were
# four PRs open like this (#1268, #1265, #1162, #983). `--verify` silences the
# echo of the argument, and the comparison is what separates the two. (issue #1273)
SHA_GH=$(gh pr view "$N" --json headRefOid --jq .headRefOid 2>/dev/null | head -1)
SHA_TRI=$(git rev-parse -q --verify "refs/tri/${N}^{commit}" 2>/dev/null || true)
SHA="$SHA_GH"   # the CURRENT head always wins a divergent refs/tri/N
if [ -z "$SHA" ] && [ -n "$SHA_TRI" ]; then
  SHA="$SHA_TRI"
  echo "sha_velho	refs/tri/${N}=${SHA_TRI:0:9} (o gh NÃO devolveu a cabeça atual; meça contra esta cópia, que pode estar atrasada)"
fi

p(){ printf '%s\t%s\n' "$1" "$2"; }

# Every probe reads the diff by HERE-STRING, never by `echo "$DIFF" | grep -q`. With `pipefail`,
# `grep -q` closes the pipe on the first hit, `echo` dies with SIGPIPE (141) and the
# line returns FALSE exactly when it found it — in a large diff, where the echo has not
# yet finished. Measured in #865 (batch 8, 15/set): `rls_enable AUSENTE — bloqueador`
# with `enable row level security` twice in the diff. Without a pipe there is no SIGPIPE.
d(){ grep "$@" <<<"$DIFF"; }
f(){ grep "$@" <<<"$FILES"; }
# SEMANTIC probes (constraint, table, RLS, define, workflow, failure-in-green)
# read only ADDED lines in the CODE file, without comments. Measured in #861:
# the diff did not create any function, and `definer_revoke SEM revoke`
# matched in the prose `+-- \`security definer\` nova ⇒ o item 9 ... não é acionado`.
CODIGO=$(awk '/^\+\+\+ /{a=substr($0,7); next} /^\+/ && a ~ /\.(sql|ts|tsx|js|mjs|cjs|ya?ml|sh)$/ {print}' <<<"$DIFF" \
  | grep -vE '^\+[[:space:]]*(--|\*|/\*|//|#)')
c(){ grep "$@" <<<"$CODIGO"; }

p pr "$N"
p sha "$SHA"

# --- merge preview (pass 3): gates run in the merge, not in the
# branch --- And this is where the OLD copy gives itself away: with the
# outdated `refs/tri/N`, the preview measures the silent old commit.
# The line below tells which of the two heads was used, and why (#1273).
[ -n "$SHA_TRI" ] && [ -n "$SHA_GH" ] && [ "$SHA_TRI" != "$SHA_GH" ] && \
  echo "sha_velho	refs/tri/${N}=${SHA_TRI:0:9} gh=${SHA_GH:0:9} — a prévia abaixo mede a CABEÇA ATUAL (a do gh), não a cópia local"
if ! git cat-file -e "${SHA}^{commit}" 2>/dev/null; then
  p previa_merge "NAO MEDIDO — objeto $SHA ausente no clone (rode: git fetch origin pull/$N/head)"
else
  MT=$(git merge-tree --write-tree origin/main "$SHA" 2>&1); MTRC=$?
  if [ $MTRC -eq 0 ]; then p previa_merge "LIMPA tree=$(echo "$MT" | head -1)"
  else
    p previa_merge "CONFLITO rc=$MTRC"
    echo "$MT" | grep -oE '^(CONFLICT[^)]*\)|[0-9]+ [0-9a-f]+ [123]\t.*)' | head -10 | sed 's/^/\tconflito\t/'
  fi
fi

# ---1. migration triple ---
MIG=$(f -c '^supabase/migrations/[0-9].*\.sql$')
if [ "$MIG" -gt 0 ]; then
  BL=$(f -c '^supabase/baseline.sql$')
  MF=$(f -c '^supabase/migrations/MANIFEST.md$')
  # Since #2149 the description can live in the `-- manifest:` header of the
  # .sql itself instead of on a line in MANIFEST.md; counting only MANIFEST
  # gave false "INCOMPLETA" in every migration of the new format (#2259,
  # #2260, #2263). Count migration FILES (not lines of the entire diff) whose
  # added content brings the header — line `-- manifest:` in test/doc, or
  # two in the same .sql, cannot cover another migration that does not have it.
  HM=$(awk '/^\+\+\+ b\//{f=substr($0,7); next} f ~ /^supabase\/migrations\/[0-9][^\/]*\.sql$/ && /^\+-- manifest:/ {seen[f]=1} END{n=0; for(k in seen) n++; print n}' <<<"$DIFF")
  [ "$HM" -ge "$MIG" ] && MF=$((MF + HM))
  p migration_tripla "migrations=$MIG baseline=$BL manifest=$MF (cabecalho=$HM) $([ "$BL" -ge 1 ] && [ "$MF" -ge 1 ] && echo COMPLETA || echo INCOMPLETA)"
  # The population is that of the question (#1273): the PRODUCT main plus the other
  # clone refs, with the anchor of the canonical name. Previous version media `git ls-tree
  # origin/main` e contava com `grep -c "_${NUM}_"` — the main of a fork instead of the
  # of the product, and the SLUG number counting as a column (a `_0269_` in
  # the slug counted as a collision that does not exist). The working tree (the
  # PR) is also included: the file that the PR adds is what occupies the number.
  if [ -r "$COMPL_TOP/scripts/migration-populacao.sh" ]; then
    # shellcheck source=/dev/null
    . "$COMPL_TOP/scripts/migration-populacao.sh" || true
  fi
  if declare -F pop_migrations >/dev/null 2>&1; then
    COMPL_BASE=""
    COMPL_BASE="$(pop_main_do_produto 2>/dev/null || true)"
    if [ -n "$COMPL_BASE" ] && ! git rev-parse -q --verify "${COMPL_BASE}^{commit}" >/dev/null 2>&1; then
      COMPL_BASE=""
    fi
    if [ -z "$COMPL_BASE" ]; then
      COMPL_BASE="origin/main"
      git rev-parse -q --verify "${COMPL_BASE}^{commit}" >/dev/null 2>&1 || COMPL_BASE=""
    fi
    COMPL_REFS="$(pop_refs_de_outrem "$COMPL_BASE" 2>/dev/null || true)"
    [ -n "${COMPL_REFS// /}" ] || COMPL_REFS="HEAD"
    # The head of the PR ALWAYS enters, and without it the duplicate INSIDE the PR
    # itself would disappear from the account — neither of the two files accused the
    # other. It is `$SHA` (the head that gh returned), and not the HEAD: the triage runs
    # this script from its OWN clone, without PR checkout (TRIAGEM.md §4), and there
    # the HEAD is the branch of the trier. HEAD only enters when gh has not returned
    # head. The `grep -vE` who takes his own file is still below, and the brother is not him.
    COMPL_POP="$(pop_migrations $COMPL_REFS "${SHA:-HEAD}" 2>/dev/null || true)"
  else
    COMPL_BASE="origin/main"; COMPL_POP=""
  fi
  for m in $(f '^supabase/migrations/[0-9].*\.sql$'); do
    NOME=$(basename "$m")
    NUM=$(pop_nnnn_de <<<"$NOME" 2>/dev/null || true)
    [ -n "$NUM" ] || NUM=$(sed -nE 's/^[0-9]{14}_([0-9]{4})_.+\.sql$/\1/p' <<<"$NOME")
    # The PR file itself is not its collision: the list of `pop_migrations`
    # is that of the other refs, and the line in this file is what the PR adds.
    COLIDE=NAO_MEDIDO
    if [ -n "$COMPL_POP" ]; then
      COLIDE=$(grep -E " [0-9]{14}_${NUM}_.+\.sql$" <<<"$COMPL_POP" | grep -vE " ${NOME}\$" | awk '{print $1}' | sort -u | paste -sd, - || true)
      [ -n "$COLIDE" ] || COLIDE=0
    fi
    p migration_num "$NUM arquivo=$NOME colide_em=${COLIDE} (base='${COMPL_BASE:-nenhuma}'; PRs abertos fora daqui — use pnpm checar:colisao-de-migration)"
  done
  # constraint without prior dedup
  c -qiE '(add constraint|unique \(|check \()' && p migration_constraint "SIM — confira dedup ANTES da constraint"
  c -qiE '(create table|add column)' && \
    { c -qiE 'if not exists' && p migration_idempotente "tem 'if not exists'" || p migration_idempotente "SEM 'if not exists' — reprova update.sh"; }
else p migration_tripla "n/a"; fi

# ---2. New tenant-aware table RLS ---
NOVAS=$(c -iE '^\+\s*create table' | sed -E 's/.*create table[^a-z_]*(if not exists )?//I' | awk '{print $1}' | tr -d '(' | sort -u)
if [ -n "$NOVAS" ]; then
  p tabela_nova "$(echo "$NOVAS" | tr '\n' ' ')"
  c -qi 'enable row level security' && p rls_enable "SIM" || p rls_enable "AUSENTE — bloqueador"
  c -qi 'tenant_isolation_' && p rls_policy "SIM" || p rls_policy "AUSENTE"
  f -q '^tests/invariants/rls-isolation.test.ts$' && p rls_lista_fixa "tabela acrescentada ao TABLES" || p rls_lista_fixa "NAO acrescentada ao TABLES de rls-isolation.test.ts"
else p tabela_nova "n/a"; fi

# --- security definer exposta ---
if c -qi 'security definer'; then
  # The origins are ADDED by FUNCTION. The previous regex closed at
  # `(public|anon)` and accepted revoke from ONE source only, although the message
  # already mentioned BOTH (measured in main at #2304); the first correction
  # started to require both, but in the SAME declaration — and then disapproved the
  # correct function that splits the revoke into two lines, one for `public` and
  # the other for `anon` (the migrations 0428 and 0442 revoke like this). Now the
  # `from public` of one line and the `from anon` of another, for the SAME function,
  # add up; and DIFFERENT function sources DO NOT mix (mixing still fails). The key
  # is the reference between `on function` and `from`, read without capitalization,
  # and `revoke[[:space:]]+…[[:space:]]+on[[:space:]]+function` accepts multiple
  # space (0428/0442 aligns `revoke all on`). Bash 3.2 does not have an associative
  # array — awk, which the script already uses, does, and aggregates by key in one pass.
  REVOGA=$(c -iE 'revoke[[:space:]]+(execute|all([[:space:]]+privileges)?)[[:space:]]+on[[:space:]]+function.*from')
  DEF_OK=$(awk '
    {
      low = tolower($0)
      lista = low; sub(/.*from/, "", lista)
      fn = low
      sub(/.*on[[:space:]]+function/, "", fn)
      sub(/from.*/, "", fn)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", fn)
      if (lista ~ /(^|[^[:alnum:]_])public([^[:alnum:]_]|$)/) rev_pub[fn] = 1
      if (lista ~ /(^|[^[:alnum:]_])anon([^[:alnum:]_]|$)/)   rev_anon[fn] = 1
    }
    END { for (f in rev_pub) if (f in rev_anon) { print 1; exit } print 0 }
  ' <<<"$REVOGA")
  [ "$DEF_OK" = 1 ] && p definer_revoke "tem revoke" || p definer_revoke "security definer SEM revoke — as DUAS origens"
fi

# ---4. console.log (no-console is warn, CI does not fail) ---
CL=$(c -cE 'console\.log')
p console_log "$CL $([ "$CL" -gt 0 ] && echo '— DoD 8, nenhum gate reprova' || echo)"

# ---5. env var new ---
if f -qE '^(lib/env.ts|\.env\.example)$'; then
  E1=$(f -c '^lib/env.ts$'); E2=$(f -c '^\.env\.example$')
  p env_var "env.ts=$E1 .env.example=$E2 $([ "$E1" = "$E2" ] && echo 'os dois' || echo 'SÓ UM — o outro falta')"
  c -E 'z\.string\(\)' | grep -v 'optional\|default' | head -3 | sed 's/^/\tenv_required\t/'
fi

# --- 6. kit self-host ---
f -qE '^(hostgator-setup-kit/|docker-compose|Dockerfile|scripts/.*\.sh)' \
  && p kit_selfhost "SIM — exige install fresh + update idempotente + GET externo" || p kit_selfhost "n/a"

# ---8. channel turnstile ---
if f -qE '\.(ts|tsx)$'; then
  KD=$(git show origin/main:scripts/lint-channels.ts 2>/dev/null | grep -oE '"[^"]+\.(ts|tsx)"' | tr -d '"' | sort -u)
  HIT=$(comm -12 <(echo "$FILES" | sort -u) <(echo "$KD" | sort -u) | tr '\n' ' ')
  [ -n "${HIT// /}" ] && p catraca_canal "toca KNOWN_DEBT: $HIT" || p catraca_canal "nao toca KNOWN_DEBT"
fi

# ---9. fork workflows ---
f -q '^\.github/workflows/' && p workflow_fork "SIM — leitura linha a linha obrigatoria" || p workflow_fork "n/a"
c -q 'pull_request_target' && p workflow_target "pull_request_target NO DIFF — bloqueador"

# ---7. fail-in-green ---
c -qiE '(healthcheck|conclu[ií]d|sucesso|success|"ok"|status.*online)' \
  && p falha_em_verde "o PR declara sucesso em algum ponto — qual sonda? mede o caminho do usuario?"

# --- passe 12: versao ---
FR=$(f -c '^\.changes/')
p fragmento ".changes=$FR $([ "$FR" -gt 0 ] && echo "$(d -oE '^\+(tipo|impacto): *[a-z_]+' | head -1)" || echo 'AUSENTE — escrever se muda comportamento')"
CH=$(d -cE '^\+## \[[0-9]+\.[0-9]+\.[0-9]+\]')
p changelog_a_mao "$CH $([ "$CH" -gt 0 ] && echo '— BLOQUEADOR' || echo '(vazio e o esperado)')"

# --- DoD 14: new screen has port ---
NOVAPAG=$(f -cE '^app/.*/page\.tsx$')
if [ "$NOVAPAG" -gt 0 ]; then
  f -q 'lib/navigation/registry.ts' && p porta_navegacao "registry.ts tocado" || p porta_navegacao "$NOVAPAG page.tsx SEM tocar lib/navigation/registry.ts"
fi

# --- new server action without caller (TRIAGE, failure mode 65) --- #861
# fulfilled the "pela tela" slice with the action and no screen called it. An
# exported action that is only mentioned in the file itself and in tests does not
# exist for those who operate it, and the fragment that announces it is false.
# `BASE` (origin/main pattern) exists to measure PR already merged against its base.
if git cat-file -e "${SHA}^{commit}" 2>/dev/null; then
  for a in $(git diff --name-only --diff-filter=A "${BASE:-origin/main}...$SHA" -- 'app/actions/' 2>/dev/null | grep -E '\.ts$'); do
    for fn in $(git show "$SHA:$a" | grep -oE 'export (async )?function [A-Za-z0-9_]+' | awk '{print $NF}'); do
      n=$(git grep -l -w "$fn" "$SHA" -- app components hooks lib 2>/dev/null | sed "s#^$SHA:##" | grep -vxF "$a" | grep -vcE '\.test\.|(^|/)tests?/')
      [ "$n" -eq 0 ] && p acao_sem_chamador "$a:$fn — nenhum chamador fora do próprio arquivo e dos testes"
    done
  done
fi

# --- test tracks behavior --- `.tsx` enters: main has >100
# `.test.tsx` and vitest collects them. Measured in #860: "SEM
# teste" with `tests/unit/calendar-confirm-through-screen.test.tsx` in PR.
TS=$(f -cE '\.(test|spec)\.tsx?$')
SRC=$(f -cE '^(app|lib|components|hooks|workers)/.*\.(ts|tsx)$' )
p teste "arquivos_de_teste=$TS arquivos_de_fonte=$SRC $([ "$SRC" -gt 0 ] && [ "$TS" -eq 0 ] && echo '— muda fonte SEM teste' || echo)"

# ---------------------------------------------------------------------------
# Prerequisite: the PR head must exist in the clone, otherwise EVERY merge
# preview comes out as "CONFLITO" and the number belongs to the instrument, not the PR.
#   git fetch origin --force $(for n in $(gh pr list --state open --limit 100 \
#     --json number --jq '.[].number'); do printf "pull/%s/head:refs/tri/%s " "$n" "$n"; done)
# Measured in 14/set: without this, 74 of previous 74 would come out red.
