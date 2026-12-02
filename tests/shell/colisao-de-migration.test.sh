#!/usr/bin/env bash
# Proof of migration number collision gate (scripts/checar-colisao-de-migration.sh)
# in DISPOSABLE and networkless git repositories: each case sets up a local
# "principal" playing the role of origin/main. Nothing here touches the clone of the rider.
#
#   bash tests/shell/colisao-de-migration.test.sh
#
# What is under test:
#   1. the instrument is ALIVE — the positive control is that it fails a real collision. THE
#      TRIAGEM.md:937-939 requires this record: empty in a
#      clean diff proves empty, not that the probe sees it.
#   2. NNNN taken on the basis fails, and the message names the number AND the two files.
#   3. timestamp taken on the fail basis.
#   4. legitimate cases DO NOT fail: edit/reorder existing migration, `git mv` of
#      slug, merge from main itself, and duplicate that already existed in the base (baseline).
#   5. the case of #804 fails: the two PRs do not conflict, the main merge comes in clean and only
#      then the tree shows the disputed number (it is the defect of issue #285).
#   6. two files from the SAME PR with the same NNNN fail (tree probe restricted to
#      PR additions — pre-commit doesn't see this).
#   7. name outside <14 digits>_<NNNN>_<slug>.sql fails: without NNNN there is nothing to measure.
#   8. without base ref, the gate searches for the base alone (the CI's shallow clone); and when not
#      can measure, FAIL (exit 2) declaring NOT MEASURED — never silent green.
#   9. another clone ref (local rescue branch) raises the board ceiling: the number
#      jumps and the output names WHO has it (issue #1155).
#  10. clone without other refs (the CI shallow) declares in its own output that it did NOT measure them.
#  11. ref that resolves to the HEAD itself does not become "quem tem" — the target does not measure itself
#      (the #1155 trap).
#
# Cases 16 onwards — the PRs OPEN, including fork
# (19/09/2026). The numbers below ARE the cases in the body:
#  16. the head of an open FORK PR enters the universe (fork does not live in refs/remotes).
#      Measured: #677 (fork) had 0333 and the gate, which only saw refs/heads + refs/remotes,
#      would say "livre" to the owner of #1176. It is the positive control of the POPULATION.
#  17. PR CLOSED head does not enter: refs/pull/*/head persists after closing
#      (965 heads vs. 43 PRs open, measured) and would push the "próximo livre".
#  18. Listed PR whose head could not be fetched becomes "NÃO MEDIDO: #N" — never skipped.
#  19. without usable gh, open PRs are declared UNMETERED (like the shallow clone).
#  20. number of 4 digits in SLUG does not become NNNN (`_0277_relatorio_2024_` does not give 2025).
#  21. the head of the PR of the person running (ancestor of HEAD) does not accuse the number itself.
#  22. Simultaneous rounds do not run over each other, and the remainder of the DEAD round is swept away.
#  23. the main is a MEMBER of the population; only what a PR ADDS to main is his.
#  24. zero PRs open is measurement (0 listed), does not fail.
#  25. gh that comes out 0 without any number is NOT MEASURED, not "zero PRs".
#  26. TIMESTAMP collision with open PR also warns in the file.
#  27. origin = FORK (contributor clone): the PRs are from the PAI repository, and the heads
#      they come from there — otherwise the gate consults the fork, finds zero and calls it a measurement.
#  28. the PR itself after AMEND is not accused (neither by the identical file name, nor
#      by the head published with the old number).
#  29. copying PR into refs/remotes/*/pr/N (triage fetch) doesn't bring ghost back.
#  30. more than 30 PRs open: the gate asks for --limit, otherwise the gh cuts draft at 30.
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GATE_ORIGEM="$RAIZ/scripts/checar-colisao-de-migration.sh"

falhas=0; casos=0
ok()   { casos=$((casos+1)); printf '  ✓ %s\n' "$1"; }
falha(){ casos=$((casos+1)); falhas=$((falhas+1)); printf '  ✗ %s\n     %s\n' "$1" "${2:-}"; }
assert_exit() { if [ "$1" = "$2" ]; then ok "$3"; else falha "$3" "exit esperado $2, veio $1"; fi; }
assert_contains() { if grep -qF -- "$2" <<<"$1"; then ok "$3"; else falha "$3" "esperava conter '$2'; saída: $(head -c 500 <<<"$1")"; fi; }
assert_not_contains() { if grep -qF -- "$2" <<<"$1"; then falha "$3" "não esperava '$2'; saída: $(head -c 500 <<<"$1")"; else ok "$3"; fi; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
# ── git isolation: nothing here writes outside of "$TMP" ─────────────────────────────
# A `git -C "$dir" config user.*` writes where git RESOLVES the repository, not
# necessarily in "$dir": an inherited GIT_DIR (run from within a hook, from a
# `rebase --exec`) sends over -C; "$dir", which is not a repository, goes up to the parent.
# This is how "Pessoa <alguem@fork.dev>" ended up in the .git/config of the checkout of
# whoever was running the suite and signed 829 commits from main from 10/09/2026. Three locks:
#   1. resets the legacy git local environment — the canonical language of git itself;
#   2. repository discovery never rises outside of "$TMP";
#   3. identity by environment, not by `git config` (NO test here measures author).
unset $(git rev-parse --local-env-vars)
export GIT_CEILING_DIRECTORIES="$TMP"
export GIT_AUTHOR_NAME="Teste" GIT_AUTHOR_EMAIL="teste@exemplo.invalid"
export GIT_COMMITTER_NAME="Teste" GIT_COMMITTER_EMAIL="teste@exemplo.invalid"

# ── gh FALSE, for ALL cases: without a network and without depending on the gh of the person running it ──────────
# It HONORS the real invocation's contract — ignoring arguments would let
# replacing `--state open` with `--state all` or omitting `--limit` pass (review
#   finding, 19/09): pr list --state open|closed|merged|all (FAKE_GH_PRS lists open
#            PRs; FAKE_GH_PRS_FECHADOS lists closed PRs) · --limit N (gh default: 30, silently
#            truncates) · --json with `number` · --repo: with FAKE_GH_PAI, ONLY the parent has
#            PRs (the fork returns an empty list, like GitHub). Input "N" is a fork PR;
#            "N:ramo" is a PR from this repository's "ramo" branch. Output: "N
#   <isCrossRepository> <ramo>". repo view <host/slug> → the PARENT slug if the queried
# repository is a fork; empty otherwise. With FAKE_GH_PRS ABSENT, simulate unavailable gh: CI
# does not export GH_TOKEN for this gate step. FAKE_GH_SEM_NUMERO=1: exit 0 without a number.
mkdir -p "$TMP/bin"
cat > "$TMP/bin/gh" <<'GH'
#!/usr/bin/env bash
[ -n "${FAKE_GH_PRS+x}" ] || { echo "gh falso: indisponível neste teste" >&2; exit 1; }
case "${1:-} ${2:-}" in
  "repo view")
    if [ -n "${FAKE_GH_PAI:-}" ] && [ "${3:-}" != "github.com/$FAKE_GH_PAI" ]; then echo "$FAKE_GH_PAI"; fi
    exit 0 ;;
  "pr list")
    shift 2; estado=""; limite=30; repo=""; json=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --state) estado="$2"; shift 2 ;; --limit) limite="$2"; shift 2 ;;
        --repo) repo="$2"; shift 2 ;;    --json) json="$2"; shift 2 ;;
        --jq) shift 2 ;; *) echo "gh falso: argumento fora do contrato: $1" >&2; exit 1 ;;
      esac
    done
    case "$json" in *number*) ;; *) echo "gh falso: --json sem number" >&2; exit 1 ;; esac
    [ "${FAKE_GH_SEM_NUMERO:-}" = 1 ] && { echo "aviso: há uma versão nova do gh"; exit 0; }
    if [ -n "${FAKE_GH_PAI:-}" ] && [ "$repo" != "github.com/$FAKE_GH_PAI" ]; then exit 0; fi
    case "$estado" in
      open) lista="$FAKE_GH_PRS" ;; closed|merged) lista="${FAKE_GH_PRS_FECHADOS:-}" ;;
      all) lista="$FAKE_GH_PRS ${FAKE_GH_PRS_FECHADOS:-}" ;;
      *) echo "gh falso: --state '$estado' fora do contrato" >&2; exit 1 ;;
    esac
    n=0
    for e in $lista; do
      n=$((n + 1)); [ "$n" -gt "$limite" ] && break
      if [ "${e#*:}" = "$e" ]; then echo "$e true -"; else echo "${e%%:*} false ${e#*:}"; fi
    done
    exit 0 ;;
esac
echo "gh falso: comando fora do contrato: $*" >&2; exit 1
GH
chmod +x "$TMP/bin/gh"
export PATH="$TMP/bin:$PATH"
unset FAKE_GH_PRS FAKE_GH_PRS_FECHADOS FAKE_GH_PAI FAKE_GH_SEM_NUMERO

# ── a minimum "repositório principal", with two migrations already applied ──────────────
principal="$TMP/principal"; mkdir -p "$principal/supabase/migrations"
git -C "$principal" init -q -b main
printf 'select 1;\n' > "$principal/supabase/migrations/20260101120000_0262_existente.sql"
printf 'select 2;\n' > "$principal/supabase/migrations/20260102090000_0261_anterior.sql"
printf '# leia\n' > "$principal/README.md"
git -C "$principal" add -A && git -C "$principal" commit -q -m "base"

# ── local clone with retry: the measured failure is NOT the gate, it is the runner ────────────────
# Finding #1403: job verify-part(2) of PR #1394 failed with
#   fatal: failed to copy file to '.../c26/.git/objects/pack/tmp_rev_XXXXXXXX': No such
#   file or directory
#   fatal: not a git repository (or any of the parent directories): .git
# — in `git clone -q "$principal" "$c"` of case 26, within THIS test file, not in
# gate under test. The issue assumed network access (gh/open PRs); the opposite is
# true: this file's header already says "sem rede", and cloning is 100% local. This is
# runner I/O reading `$principal` — the only repository shared by the whole suite,
# where `pr_no_principal()` executes `git push` between `clonar()` calls. Not
# reproduced locally (rare: 1 run in several); use the same defense as
# `scripts/checar-colisao-de-migration.sh` for another transient failure (PR-head fetch):
# retry before giving up and name the outcome if exhausted — never proceed with a partial
# clone. Retrying NARROWS the window; it does not close it or prove the cause, and only
# protects clones passing HERE. A raw `git clone` in another case reopens the flake later
# (measured: injecting the logged failure only into case 27 caused 3 of 102 cases to
# fail). Case 32 at the file's end guards this: it rejects every command-position `git
# clone` outside clonar_com_retry(). (A raw `grep -n 'git clone'` is NOT a valid probe: it
# counts comments and error messages mentioning the command without executing it.) One
# candidate cause was ALREADY ruled out by measurement: `gc --auto`, triggered by
# receive-pack during pr_no_principal()'s `git push`, never runs in this fixture — the push
# leaves 6 LOOSE objects and ZERO packs (`git count-objects -v`) against `gc.auto=6700`, and no
# `run_command: ... gc` appears with `GIT_TRACE=1`. `git -c gc.auto=0 push` would have no effect.
clonar_com_retry() { # $1 = origin, $2 = destination, $3 = optional extra flag (e.g. --bare)
  local tentativas=3 i rc
  for i in $(seq 1 "$tentativas"); do
    rm -rf "$2"
    # the FINAL attempt lets stderr pass: if the 3 fail, the cause must appear in the
    # log of whoever runs it — error swallowed is the anti-pattern nº 14 of CLAUDE.md.
    if [ "$i" -lt "$tentativas" ]; then
      git clone -q ${3:+"$3"} "$1" "$2" 2>/dev/null; rc=$?
    else
      git clone -q ${3:+"$3"} "$1" "$2"; rc=$?
    fi
    # The clone exit is the criteria; rev-parse alone is NOT enough: a clone that
    # leaves 128 in the checkout phase ("Clone succeeded, but checkout failed") leaves
    # `.git` on disk, and rev-parse would respond 0 with the tree in half (33 case).
    # `--git-dir` responds to common clone AND to `--bare` (there is no work tree, and
    # `--is-inside-work-tree` would print `false` leaving 0 — it would pass by accident).
    [ "$rc" -eq 0 ] && git -C "$2" rev-parse --git-dir >/dev/null 2>&1 && return 0
    [ "$i" -lt "$tentativas" ] && sleep 0.2
  done
  return 1
}

# Every clone in the suite passes through here: origin, destination and the designated
# outcome if the three attempts are exhausted — never continue with a half-baked clone.
clonar_ou_falhar() { # $1 = origin, $2 = destination, $3 = optional extra flag
  clonar_com_retry "$@" \
    || { echo "clonar: 'git clone $1 $2' falhou 3x — provável I/O transiente do runner, não do gate" >&2; exit 90; }
}

clonar() { # $1 = target (brings the gate UNDER PROOF, the working tree version)
  clonar_ou_falhar "$principal" "$1"
  mkdir -p "$1/scripts"; cp "$GATE_ORIGEM" "$1/scripts/checar-colisao-de-migration.sh"
}
gate() { ( cd "$1" && bash scripts/checar-colisao-de-migration.sh "${2:-origin/main}" 2>&1 ); }
migrar() { printf 'select 9;\n' > "$1/supabase/migrations/$2"; }
commit() { git -C "$1" add -A >/dev/null && git -C "$1" commit -q -m "$2"; }

echo "1. o instrumento está vivo: colisão real de NNNN reprova nomeando número e arquivos"
c="$TMP/c1"; clonar "$c"; git -C "$c" switch -q -c fix/colide
migrar "$c" "20260916120000_0262_colide.sql"; commit "$c" "migration com NNNN tomado"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 1 "NNNN já tomado na base reprova"
assert_contains "$saida" "NNNN=0262" "acusa QUAL número"
assert_contains "$saida" "20260916120000_0262_colide.sql" "acusa QUAL arquivo do PR"
assert_contains "$saida" "20260101120000_0262_existente.sql" "acusa QUAL arquivo da base já ocupava o número"
assert_contains "$saida" "::error file=supabase/migrations/20260916120000_0262_colide.sql::" "anota no arquivo do PR, inline no diff"

echo "2. NNNN livre passa"
c="$TMP/c2"; clonar "$c"; git -C "$c" switch -q -c fix/livre
migrar "$c" "20260916130000_0263_livre.sql"; commit "$c" "migration com NNNN livre"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "NNNN livre passa"
assert_contains "$saida" "OK" "diz que mediu"

echo "3. timestamp tomado na base reprova (o NNNN é outro)"
c="$TMP/c3"; clonar "$c"; git -C "$c" switch -q -c fix/ts
migrar "$c" "20260101120000_0264_ts_tomado.sql"; commit "$c" "migration com timestamp tomado"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 1 "timestamp já usado na base reprova"
assert_contains "$saida" "timestamp 20260101120000" "acusa QUAL timestamp"
assert_contains "$saida" "20260101120000_0262_existente.sql" "acusa QUAL arquivo da base usa o timestamp"

echo "4. editar/reordenar migration existente passa (não acrescenta arquivo)"
c="$TMP/c4"; clonar "$c"; git -C "$c" switch -q -c fix/edita
printf '\n-- ajuste de comentário\n' >> "$c/supabase/migrations/20260101120000_0262_existente.sql"
commit "$c" "edita migration existente"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "edição de migration existente passa"
assert_not_contains "$saida" "CI REPROVADO" "não inventa colisão onde houve edição"

echo "5. git mv (renomear slug) passa"
c="$TMP/c5"; clonar "$c"; git -C "$c" switch -q -c fix/renomeia
git -C "$c" mv supabase/migrations/20260101120000_0262_existente.sql \
              supabase/migrations/20260101120000_0262_renomeada.sql
commit "$c" "renomeia slug da migration"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "renome passa (limite declarado, igual ao do hook: TRIAGEM.md:906)"

echo "6. merge da própria main passa (a main anda e entra na branch)"
c="$TMP/c6"; clonar "$c"; git -C "$c" switch -q -c fix/merge-main
migrar "$c" "20260916140000_0265_do_pr.sql"; commit "$c" "migration do PR"
migrar "$principal" "20260916150000_0266_da_main.sql"
git -C "$principal" add -A; git -C "$principal" commit -q -m "main anda"
git -C "$c" fetch -q origin main && git -C "$c" merge -q --no-edit FETCH_HEAD
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "merge da própria main passa (a migration que veio da main não é adição do PR)"
assert_not_contains "$saida" "0266_da_main.sql" "não culpa o PR pela migration que a main trouxe"

echo "7. o caso do #804/#0161: número disputado que entra pela base"
c="$TMP/c7"; clonar "$c"; git -C "$c" switch -q -c fix/disputa
migrar "$c" "20260916160000_0268_lembrete.sql"; commit "$c" "PR A: 0268"
# another PR merges the SAME 0268 into main, with different slug: there is no textual conflict
migrar "$principal" "20260916170000_0268_rascunho.sql"
git -C "$principal" add -A; git -C "$principal" commit -q -m "PR B: 0268 na main"
# (a) branch behind the base: `-M` pairs the two files (measured:
#     R100), so the gate cannot give silent green — it declares divergence
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "branch atrás da base não vira acusação falsa"
assert_contains "$saida" "::warning::" "e não dá verde silencioso: declara o limite"
assert_contains "$saida" "andou depois do fork" "diz o que houve"
# (b) the tree that the CI measures: merged base, as in pull_request's merge ref
git -C "$c" fetch -q origin main && git -C "$c" merge -q --no-edit FETCH_HEAD
saida="$(gate "$c")"; code=$?
assert_exit "$code" 1 "número disputado reprova na árvore do merge (o defeito da issue #285)"
assert_contains "$saida" "NNNN=0268" "acusa o número disputado"
assert_contains "$saida" "0268_lembrete.sql" "acusa o arquivo do PR"
assert_contains "$saida" "0268_rascunho.sql" "acusa o arquivo que entrou pela main"

echo "8. duplicata que JÁ existia na base não é do PR (linha de base, TRIAGEM.md:934)"
principal2="$TMP/principal2"; mkdir -p "$principal2/supabase/migrations"
git -C "$principal2" init -q -b main
printf 'select 1;\n' > "$principal2/supabase/migrations/20260101120000_0270_um.sql"
printf 'select 2;\n' > "$principal2/supabase/migrations/20260102090000_0270_dois.sql"
git -C "$principal2" add -A && git -C "$principal2" commit -q -m "base com divida herdada"
c="$TMP/c8"; clonar_ou_falhar "$principal2" "$c"
mkdir -p "$c/scripts"; cp "$GATE_ORIGEM" "$c/scripts/checar-colisao-de-migration.sh"
git -C "$c" switch -q -c fix/livre
migrar "$c" "20260916180000_0271_livre.sql"; commit "$c" "migration livre com dívida antiga na base"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "dívida herdada da base não reprova o PR"
assert_not_contains "$saida" "NNNN=0270" "não culpa o PR pela duplicata antiga"

echo "9. dois arquivos do MESMO PR com o mesmo NNNN reprovam (sonda de árvore nas adições)"
c="$TMP/c9"; clonar "$c"; git -C "$c" switch -q -c fix/gemeas
migrar "$c" "20260916190000_0272_um.sql"; migrar "$c" "20260916200000_0272_dois.sql"
commit "$c" "dois arquivos com o mesmo NNNN"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 1 "NNNN repetido entre adições do mesmo PR reprova"
assert_contains "$saida" "NNNN=0272 aparece em 2 arquivos deste PR" "diz QUANTOS e quais"
assert_contains "$saida" "0272_um.sql" "nomeia o primeiro arquivo"
assert_contains "$saida" "0272_dois.sql" "nomeia o segundo arquivo"

echo "10. migration fora do padrão <14 dígitos>_<NNNN>_<slug>.sql reprova"
c="$TMP/c10"; clonar "$c"; git -C "$c" switch -q -c fix/nome
migrar "$c" "ajuste_de_agenda.sql"; commit "$c" "migration fora do padrão"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 1 "nome sem NNNN reprova (sem número não há o que medir)"
assert_contains "$saida" "ajuste_de_agenda.sql" "acusa QUAL arquivo"

echo "11. sem ref da base, o gate busca a base sozinho (o clone do CI é --depth=1)"
c="$TMP/c11"; clonar "$c"; git -C "$c" switch -q -c fix/sem-base
migrar "$c" "20260916210000_0273_livre.sql"; commit "$c" "migration livre"
git -C "$c" update-ref -d refs/remotes/origin/main
if git -C "$c" rev-parse -q --verify origin/main >/dev/null 2>&1; then
  falha "o caso exige origem sem ref origin/main" "origin/main ainda resolve"
else
  ok "cenário montado: ref origin/main AUSENTE no clone"
fi
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "sem origin/main, o gate busca a base e mede (verde legítimo)"
if git -C "$c" rev-parse -q --verify origin/main >/dev/null 2>&1; then
  ok "o gate reconstruiu refs/remotes/origin/main sozinho"
else
  falha "o gate reconstruiu refs/remotes/origin/main sozinho" "ref continua ausente"
fi

echo "12. não conseguir medir REPROVA declarando o NÃO MEDIDO (nunca verde silencioso)"
c="$TMP/c12"; clonar "$c"; git -C "$c" switch -q -c fix/nao-medido
migrar "$c" "20260916220000_0274_livre.sql"; commit "$c" "migration livre"
saida="$(gate "$c" "origin/nao-existe")"; code=$?
assert_exit "$code" 2 "base imensurável reprova com exit 2 (distinto de colisão)"
assert_contains "$saida" "NÃO MEDIDO" "declara o não medido em vez de passar em silêncio"
assert_contains "$saida" "git fetch origin origin/nao-existe" "diz o comando do conserto"

# commit() stages the copied gate in the tree; the next branch switch removes it
# (it became tracked on the branch just left). Restore the copy before measuring.
rearmar_gate() { rm -rf "$1/scripts"; mkdir -p "$1/scripts"; cp "$GATE_ORIGEM" "$1/scripts/"; }

echo "13. outra ref do clone levanta o teto: o conselho salta e nomeia QUEM tem"
c="$TMP/c13"; clonar "$c"
git -C "$c" switch -q -c outra/resgate
migrar "$c" "20260916230000_0275_resgate.sql"; commit "$c" "branch local de resgate com 0275"
git -C "$c" switch -q -c fix/do-pr origin/main
migrar "$c" "20260916233000_0274_do_pr.sql"; commit "$c" "PR com 0274"
rearmar_gate "$c"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "outra ref não reprova o PR — empurra o próximo livre"
assert_contains "$saida" "NNNN=0276" "o conselho pula o número que a outra ref tomou"
assert_contains "$saida" "refs/heads/outra/resgate" "nomeia QUEM tem o número que forçou o salto"
assert_contains "$saida" "1 outra(s) ref(s)" "declara a régua ampliada na própria saída"

echo "14. clone sem outras refs declara que NÃO as mediu (o raso do CI degrada limpo)"
c="$TMP/c14"; clonar "$c"; git -C "$c" switch -q -c fix/sozinho
migrar "$c" "20260916234000_0274_livre.sql"; commit "$c" "migration livre"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "sem outras refs o gate segue medindo (degradação limpa)"
assert_contains "$saida" "NÃO foram medidos" "declara o limite do conselho na própria saída"
assert_contains "$saida" "confira com a triagem antes de renomear" "diz o que fazer antes de confiar no número"

echo "15. ref que resolve para o próprio HEAD não vira 'quem tem' (o alvo não mede a si mesmo)"
c="$TMP/c15"; clonar "$c"
git -C "$c" switch -q -c outra/resgate
migrar "$c" "20260916235000_0275_resgate.sql"; commit "$c" "branch local de resgate com 0275"
git -C "$c" switch -q -c fix/do-pr origin/main
migrar "$c" "20260916235500_0274_do_pr.sql"; commit "$c" "PR com 0274"
git -C "$c" branch espelho-do-head fix/do-pr
rearmar_gate "$c"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "espelho do HEAD não interfere na medição"
assert_not_contains "$saida" "espelho-do-head" "não nomeia ref que é o próprio HEAD"
assert_contains "$saida" "refs/heads/outra/resgate" "só o dono de verdade é nomeado"

# ── PRs abertos, inclusive de fork (refs/pull/N/head) ─────────────────────────────────
# A PR head in the main, like the GitHub guard: refs/pull/N/head. `git clone` DOES
# NOT bring refs/pull — just like the real clone —, so only the gate searching sees it.
pr_no_principal() { # $1 = PR number, $2 = name of the migration that his head carries
  local w="$TMP/cabeca-pr-$1"
  clonar_ou_falhar "$principal" "$w"
  printf 'select %s;\n' "$1" > "$w/supabase/migrations/$2"
  git -C "$w" add -A >/dev/null && git -C "$w" commit -q -m "PR #$1"
  # The push FEEDS the objects from $main — it is the repository that TODO
  # clone() reads later, so a transient failure here cannot become a half clone either.
  local tentativas=3 i push_ok=0
  for i in $(seq 1 "$tentativas"); do
    git -C "$w" push -q origin "HEAD:refs/pull/$1/head" 2>/dev/null && { push_ok=1; break; }
    [ "$i" -lt "$tentativas" ] && sleep 0.2
  done
  [ "$push_ok" = 1 ] || { echo "pr_no_principal: push para refs/pull/$1/head falhou 3x" >&2; exit 90; }
}
gate_prs() { # $1 = PRs open gh fake list, $2 = clone
  ( export FAKE_GH_PRS="$1"; cd "$2" && bash scripts/checar-colisao-de-migration.sh origin/main 2>&1 )
}
pr_no_principal 7 "20260917100000_0276_do_fork.sql"
pr_no_principal 9 "20260917120000_0400_abandonado.sql"

echo "16. PR aberto de FORK com o mesmo NNNN: o gate o enxerga e nomeia (não reprova)"
c="$TMP/c16"; clonar "$c"; git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917110000_0276_meu.sql"; commit "$c" "PR com o 0276 que o fork também tem"
if git -C "$c" rev-parse -q --verify refs/pull/7/head >/dev/null 2>&1; then
  falha "o caso exige clone SEM refs/pull (como o clone real)" "refs/pull/7/head já existe no clone"
else
  ok "cenário montado: o clone não traz refs/pull, igual ao do GitHub"
fi
saida="$(gate_prs "7" "$c")"; code=$?
assert_exit "$code" 0 "número de outro PR não reprova — quem entrar primeiro fica"
# Anchor in the PR FILE: the old gate already issues a generic ::warning ("não foram medidos"), and
# a loose "::warning" would pass without having seen any fork. And "NNNN=0277" here wouldn't prove
# anything either — PR itself has 0276. The one who proves the ceiling coming from the fork is 17.
assert_contains "$saida" "::warning file=supabase/migrations/20260917110000_0276_meu.sql::NNNN=0276" "avisa NO ARQUIVO que colide"
assert_contains "$saida" "PR aberto #7" "nomeia O PR que tem o mesmo número"

echo "17. cabeça de PR FECHADO não entra: a população é a lista de ABERTOS, nunca o curinga"
c="$TMP/c17"; clonar "$c"; git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917130000_0263_meu.sql"; commit "$c" "PR com número livre"
# #9 is CLOSED to the fake gh: visible only when the gate requests --state all/closed.
# This case therefore rejects both the refs/pull/* wildcard and replacing `--state open`.
export FAKE_GH_PRS_FECHADOS="9"
saida="$(gate_prs "7" "$c")"; code=$?
unset FAKE_GH_PRS_FECHADOS
assert_exit "$code" 0 "PR com número livre passa"
assert_contains "$saida" "NNNN=0277" "o teto vem do PR ABERTO #7"
assert_not_contains "$saida" "0401" "o 0400 do PR fechado #9 não empurra o próximo livre"
assert_not_contains "$saida" "#9" "o PR fechado não aparece em lugar nenhum"

echo "18. PR listado cuja cabeça não pôde ser buscada: NÃO MEDIDO nomeado, e a soma aparece"
c="$TMP/c18"; clonar "$c"; git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917140000_0263_meu.sql"; commit "$c" "PR com número livre"
saida="$(gate_prs "7 8" "$c")"; code=$?
assert_exit "$code" 0 "uma cabeça imensurável não reprova o PR (é informação, não ação)"
assert_contains "$saida" "NÃO MEDIDO: #8" "nomeia QUAL PR ficou de fora"
assert_contains "$saida" "2 listado(s), 1 medido(s)" "declara a soma: listados contra medidos"
assert_contains "$saida" "NNNN=0277" "o que foi medido continua valendo"

echo "19. sem gh utilizável, o universo de PRs abertos é declarado NÃO MEDIDO"
c="$TMP/c19"; clonar "$c"; git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917150000_0263_meu.sql"; commit "$c" "PR com número livre"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "sem gh o gate segue medindo o resto (degradação limpa)"
assert_contains "$saida" "NÃO MEDIDO: PRs abertos" "declara que os PRs abertos ficaram de fora"

echo "20. número de 4 dígitos no SLUG não vira NNNN"
c="$TMP/c20"; clonar "$c"
git -C "$c" switch -q -c outra/relatorio
migrar "$c" "20260917160000_0277_relatorio_2024_anual.sql"; commit "$c" "slug com ano"
git -C "$c" switch -q -c fix/pr origin/main
migrar "$c" "20260917170000_0263_meu.sql"; commit "$c" "PR com número livre"
rearmar_gate "$c"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "PR com número livre passa"
assert_contains "$saida" "NNNN=0278" "o teto é o NNNN da outra ref (0277), não o ano do slug"
assert_not_contains "$saida" "NNNN=2025" "o 2024 do slug não é número de migration"

echo "21. a cabeça do PR de quem roda (ancestral do HEAD) não acusa o próprio número"
c="$TMP/c21"; clonar "$c"; git -C "$c" switch -q -c fix/meu
migrar "$c" "20260917180000_0263_meu.sql"; commit "$c" "PR com 0263"
git -C "$c" push -q origin "HEAD:refs/pull/5/head"
printf 'mais uma linha\n' >> "$c/README.md"; commit "$c" "commit local ainda não publicado"
saida="$(gate_prs "5" "$c")"; code=$?
assert_exit "$code" 0 "o próprio PR não reprova a si mesmo"
assert_not_contains "$saida" "PR aberto #5" "a cabeça do próprio PR não vira 'quem tem'"

echo "22. duas rodadas ao mesmo tempo não se atropelam (worktrees compartilham as refs)"
# Every worktree in a repository sees the SAME refs. A round that clears entire
# refs/collisao-pr erases the heads of another round in the middle of the measurement —
# with 20 sessions on a machine, this is not a hypothesis. The leftovers from ANOTHER round
# have to survive, and cannot enter the population of this one. NUMERICAL namespaces,
# shaped like a real round (refs/colisao-pr/<PID>/N): a name like "outra-rodada" would not
# match [0-9]+, and a cleanup of "de todas as rodadas por PID" would pass green (finding from
# the review of 19/09). The living is this shell ($$); the dead one is a PID that has ended.
( exit 0 ) & morto=$!; wait "$morto" 2>/dev/null
c="$TMP/c22"; clonar "$c"; git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917190000_0263_meu.sql"; commit "$c" "PR com número livre"
git -C "$c" fetch -q origin "+refs/pull/9/head:refs/colisao-pr/$$/9"
git -C "$c" fetch -q origin "+refs/pull/9/head:refs/colisao-pr/$morto/9"
saida="$(gate_prs "7" "$c")"; code=$?
assert_exit "$code" 0 "PR com número livre passa"
assert_not_contains "$saida" "0401" "a cabeça de OUTRA rodada (viva ou morta) não entra na população"
if git -C "$c" rev-parse -q --verify "refs/colisao-pr/$$/9" >/dev/null 2>&1; then
  ok "a ref da rodada VIVA sobreviveu a esta"
else
  falha "a ref da rodada VIVA sobreviveu a esta" "a limpeza desta rodada apagou refs/colisao-pr/$$/9"
fi
if git -C "$c" rev-parse -q --verify "refs/colisao-pr/$morto/9" >/dev/null 2>&1; then
  falha "a sobra da rodada MORTA foi varrida" "refs/colisao-pr/$morto/9 continua lá"
else
  ok "a sobra da rodada MORTA foi varrida"
fi
sobra="$(git -C "$c" for-each-ref --format='%(refname)' refs/colisao-pr | grep -v "^refs/colisao-pr/$$/" || true)"
if [ -z "$sobra" ]; then ok "esta rodada não deixou nada dela"
else falha "esta rodada não deixou nada dela" "sobrou: $sobra"; fi

echo "23. dois conjuntos para duas funções: a main é MEMBRO da população, e só o que o PR"
echo "    ACRESCENTA a ela é DELE — herdar o número da main não faz um PR ser 'quem tem'"
# Every PR head loads the migrations from the main it inherited. Assigning by the
# entire set would name, in a collision with main, every open PR that has already
# brought main — as if the number were theirs. #7 here only inherited 0262 (and added 0276).
c="$TMP/c23"; clonar "$c"; git -C "$c" switch -q -c fix/colide-com-a-main
migrar "$c" "20260917200000_0262_colide.sql"; commit "$c" "PR com o 0262 que a main já tem"
saida="$(gate_prs "7" "$c")"; code=$?
assert_exit "$code" 1 "colisão com a MAIN continua reprovando"
assert_contains "$saida" "NNNN=0262 já existe em 'origin/main'" "e acusa a main, que é quem tem"
# The assertion targets the LINE of the attribution, not the name of the PR: "PR aberto
# #7" released also matches the legitimate ::notice of the ceiling (the #7 ADDS the 0276)
# — and that's why the first version of this assertion turned red, for the wrong reason.
assert_not_contains "$saida" "NNNN=0262 também está em" "o PR que só HERDOU o 0262 da main não é nomeado"
assert_contains "$saida" "(o teto medido) existe em: PR aberto #7" "o que o #7 ACRESCENTOU (0276) segue atribuído a ele"
assert_contains "$saida" "NNNN=0277" "e segue empurrando o próximo livre (a main e os PRs como população)"

echo "24. zero PRs abertos é MEDIÇÃO (0 listado), não falha"
c="$TMP/c24"; clonar "$c"; git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917200500_0263_meu.sql"; commit "$c" "PR com número livre"
saida="$(gate_prs "" "$c")"; code=$?
assert_exit "$code" 0 "PR com número livre passa"
assert_contains "$saida" "0 listado(s), 0 medido(s)" "declara a medição vazia com o número"
assert_not_contains "$saida" "NÃO MEDIDO: PRs abertos" "lista vazia não é gh indisponível"

echo "25. gh que sai 0 SEM número nenhum é NÃO MEDIDO — não 'zero PRs'"
c="$TMP/c25"; clonar "$c"; git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917201000_0263_meu.sql"; commit "$c" "PR com número livre"
export FAKE_GH_SEM_NUMERO=1; saida="$(gate_prs "7" "$c")"; code=$?; unset FAKE_GH_SEM_NUMERO
assert_exit "$code" 0 "a resposta estranha do gh não reprova o PR"
assert_contains "$saida" "NÃO MEDIDO: PRs abertos" "saída sem número vira NÃO MEDIDO"
assert_not_contains "$saida" "0 listado(s)" "e não é apresentada como 'zero PRs'"

echo "26. colisão de TIMESTAMP com PR aberto também avisa no arquivo"
pr_no_principal 11 "20260917210000_0299_do_outro.sql"
c="$TMP/c26"; clonar "$c"; git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917210000_0263_meu.sql"; commit "$c" "PR com o timestamp que o #11 usa"
saida="$(gate_prs "11" "$c")"; code=$?
assert_exit "$code" 0 "timestamp de outro PR não reprova"
assert_contains "$saida" "::warning file=supabase/migrations/20260917210000_0263_meu.sql::timestamp 20260917210000 também está em: PR aberto #11" "avisa o timestamp no arquivo, nomeando o PR"

echo "27. origin = FORK (clone de contribuidor): os PRs são do PAI, e as cabeças vêm de lá"
# The contributor clones THEIR OWN fork: origin = fork, and the PRs live in the parent repository.
# Without resolving the parent, the gate lists the PRs of the fork (zero) and calls this a
# measurement. The URLs are the GitHub, and the insteadOf takes each one to a local directory — no network.
fork_repo="$TMP/fork-contrib"; clonar_ou_falhar "$principal" "$fork_repo" --bare
c="$TMP/c27"; clonar_ou_falhar "$fork_repo" "$c"
git -C "$c" config remote.origin.url "https://github.com/contrib/DeskcommCRM.git"
git -C "$c" config "url.$fork_repo.insteadOf" "https://github.com/contrib/DeskcommCRM.git"
git -C "$c" config "url.$principal.insteadOf" "https://github.com/up/DeskcommCRM.git"
mkdir -p "$c/scripts"; cp "$GATE_ORIGEM" "$c/scripts/checar-colisao-de-migration.sh"
git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917220000_0276_meu.sql"; commit "$c" "PR com o 0276 que o #7 do pai também tem"
export FAKE_GH_PAI="up/DeskcommCRM"; saida="$(gate_prs "7" "$c")"; code=$?; unset FAKE_GH_PAI
assert_exit "$code" 0 "número de PR aberto do pai não reprova"
assert_contains "$saida" "PR aberto #7" "enxerga o PR do repositório PAI"
assert_contains "$saida" "em up/DeskcommCRM" "declara QUAL repositório consultou"
assert_not_contains "$saida" "0 listado(s)" "não consulta o fork e chama o zero de medição"

echo "28. o próprio PR depois de AMEND não se acusa"
# (a) amend just the message: the published head has the SAME file, but is no longer an
#     ancestor of the HEAD. #5 is listed as a fork, so only the identical name rule protects it here.
c="$TMP/c28a"; clonar "$c"; git -C "$c" switch -q -c fix/meu
migrar "$c" "20260917230000_0263_meu.sql"; commit "$c" "PR com 0263"
git -C "$c" push -q origin "+HEAD:refs/pull/5/head"   # 21 already published it there: without + is silently refused
if [ "$(git -C "$principal" rev-parse refs/pull/5/head)" = "$(git -C "$c" rev-parse HEAD)" ]; then
  ok "cenário montado: a cabeça publicada do #5 é o commit de antes do amend"
else falha "cenário montado: a cabeça publicada do #5 é o commit de antes do amend" "o push não pousou"; fi
git -C "$c" commit -q --amend -m "PR com 0263 (mensagem nova)"
saida="$(gate_prs "5" "$c")"; code=$?
assert_exit "$code" 0 "o amend não reprova"
assert_not_contains "$saida" "também está em: PR aberto #5" "a cabeça com o MESMO arquivo não é outro dono"
# (b) renumbered by amend: the published head has the OLD number (0290). #5 is from
#     this repository, in the branch I'm in — only deleting it using the PR number removes it.
c="$TMP/c28b"; clonar "$c"; git -C "$c" switch -q -c fix/meu
migrar "$c" "20260917230500_0290_meu.sql"; commit "$c" "PR com 0290"
git -C "$c" push -q origin "+HEAD:refs/pull/5/head"
git -C "$c" mv "supabase/migrations/20260917230500_0290_meu.sql" "supabase/migrations/20260917230500_0263_meu.sql"
git -C "$c" commit -q --amend -m "PR renumerado para 0263"
saida="$(gate_prs "5:fix/meu" "$c")"; code=$?
assert_exit "$code" 0 "o renumerado passa"
assert_not_contains "$saida" "PR aberto #5" "o número antigo do próprio PR não vira 'quem tem'"
assert_not_contains "$saida" "NNNN=0291" "o 0290 antigo do próprio PR não empurra o próximo livre"
# What is expected is the ceiling of MAIN + 1, measured now: the main of the main ANDA throughout this suite
# (the case of #804 merges a 0268 into it), and a handwritten number here would lock the order of the cases.
teto_main="$(git -C "$principal" ls-tree -r --name-only main -- supabase/migrations \
  | sed -nE 's#^.*/[0-9]{14}_([0-9]{4})_.*$#\1#p' | sort -n | tail -1)"
assert_contains "$saida" "NNNN=$(printf '%04d' $((10#$teto_main + 1)))" "o próximo livre é o teto da main + 1 (a main anda nesta suíte: $teto_main)"

echo "29. cópia de PR em refs/remotes/*/pr/N (fetch de triagem) não traz fantasma de volta"
c="$TMP/c29"; clonar "$c"; git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917233000_0263_meu.sql"; commit "$c" "PR com número livre"
git -C "$c" fetch -q origin "+refs/pull/9/head:refs/remotes/origin/pr/9"
saida="$(gate_prs "7" "$c")"; code=$?
assert_exit "$code" 0 "PR com número livre passa"
assert_not_contains "$saida" "0401" "o 0400 do #9 fechado não volta pela cópia de triagem"
assert_contains "$saida" "NNNN=0277" "o teto segue vindo só dos PRs abertos"

echo "30. mais de 30 PRs abertos: o gate pede --limit, senão o gh corta calado em 30"
c="$TMP/c30"; clonar "$c"; git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917234000_0263_meu.sql"; commit "$c" "PR com número livre"
saida="$(gate_prs "$(seq -s ' ' 101 131)" "$c")"; code=$?
assert_exit "$code" 0 "PRs imensuráveis não reprovam"
assert_contains "$saida" "31 listado(s)" "os 31 abertos foram listados, não os 30 do padrão do gh"

echo "31. branch local ANCESTRAL do HEAD, com o número de ANTES de uma renumeração, não sobe o teto"
# Isolates the ancestor filter (`--no-merged HEAD`). The sabotage of 19/09 showed that,
# after the "mesmo arquivo" rule, NO case isolated it anymore: 21 became covered by both.
# Here the name CHANGED (0290 → 0263), so the same file rule doesn't reach — only the filter.
c="$TMP/c31"; clonar "$c"; git -C "$c" switch -q -c fix/pr
migrar "$c" "20260917235500_0290_meu.sql"; commit "$c" "PR com 0290"
git -C "$c" branch retrato-antigo   # points to the commit with 0290: ancestor of HEAD
git -C "$c" mv "supabase/migrations/20260917235500_0290_meu.sql" "supabase/migrations/20260917235500_0263_meu.sql"
commit "$c" "renumerado para 0263 (commit novo, não amend)"
saida="$(gate "$c")"; code=$?
assert_exit "$code" 0 "o renumerado passa"
assert_not_contains "$saida" "NNNN=0291" "o 0290 do retrato ANCESTRAL não sobe o próximo livre"
assert_not_contains "$saida" "refs/heads/retrato-antigo" "e o retrato ancestral não vira 'quem tem'"

echo "32. todo clone da suíte passa por clonar_com_retry(): nenhum 'git clone' cru fora dela"
# A raw clone reopens #1403's I/O flake one case further — #1413 shielded two points and
# left three. `git clone` only counts in COMMAND POSITION (start of line or after ; & |
# { (then do): quote in comment, backtick or error message is not clone running.
crus="$(awk '/^clonar_com_retry\(\) \{/ {dentro=1}
  dentro { if (/^}/) dentro=0; next }
  /^[[:space:]]*#/ { next }
  /(^|[;&|{(]|then|do)[[:space:]]*git clone/ { print NR": "$0 }' "${BASH_SOURCE[0]}")"
if [ -z "$crus" ]; then ok "nenhum git clone fora do retry"
else falha "nenhum git clone fora do retry" "clone cru em: $crus"; fi

echo "33. clone que sai não-zero DEIXANDO o .git no disco não passa: o retry repete"
# "Clone succeeded, but checkout failed": git exits 128 with the repository created and
# the tree half finished. Here the 1st attempt actually clones, deletes a tracked file and
# exits 128; the following pass. Only the clone exit separates this from an entire clone.
d="$TMP/c33"; n33="$TMP/c33.tentativas"; : > "$n33"
( git() {
    if [ "$1" = clone ]; then
      echo x >> "$n33"; command git "$@" || return
      if [ "$(wc -l < "$n33")" -eq 1 ]; then rm -f "$d/supabase/migrations/"*; return 128; fi
      return 0
    fi
    command git "$@"
  }
  clonar_com_retry "$principal" "$d" )
code=$?
assert_exit "$code" 0 "a falha transiente de checkout é absorvida"
assert_exit "$(wc -l < "$n33" | tr -d ' ')" 2 "e absorvida REPETINDO o clone, não aceitando o da 1ª tentativa"
if [ -n "$(ls "$d/supabase/migrations/" 2>/dev/null)" ]; then ok "a árvore chega inteira"
else falha "a árvore chega inteira" "supabase/migrations vazio: seguiu com o clone pela metade"; fi

echo
if [ "$falhas" = 0 ]; then echo "colisao-de-migration: $casos casos, todos verdes"; exit 0
else echo "colisao-de-migration: $falhas de $casos casos vermelhos"; exit 1; fi
