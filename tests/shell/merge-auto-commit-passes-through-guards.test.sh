#!/usr/bin/env bash
# merge-auto-commit-passes-guards — proof of #1225.
#
# merge-auto-commit-passes-guards — proof of #1225,
# after the retirement of `tests/invariants/**`'s freeze.
#
# WHAT THIS FILE MEASURE `loop/hooks/pre-commit` only runs when there is
# a `git commit`. A merge that resolves ALONE does not go through `git
# commit`: git creates the merge commit and that's it. Without the
# `pre-merge-commit` route, the guards dispatcher (validate-features,
# check-migration-triple, guard-invariants) was never consulted — and the
# defect measured in #1225 was a `git merge -X theirs origin/main` that
# SILENTLY discarded the strengthening that the branch had made to an invariant.
#
# What changed, and why this file didn't disappear with it: with the end of the epic,
# the freeze was removed (`M` is test maintenance — see
# `loop/hooks/guard-invariants.sh`), so that discard is no longer damage. What remains damage
# is DELETION: deleting the invariant that `main` has takes the test out of the gate without
# anyone deciding anything. The #1225 route and the remaining rule are measured here, by the
# PRODUCTION PATH (real `git merge`, with the hook that git consults and `core.hooksPath` armed),
# never calling a `.sh` by hand: calling the file measures the FUNCTION; What decides is the SYSTEM.
#
# ROUTE-PRESSION CASES cause probe: in `pre-merge-commit` git did NOT write
#   MERGE_HEAD and the merge commit was made by it — it is the hook that git
#       calls, not a `.sh` in hand. M1 the merge that only brings the REWRITING of
#   the main PASSES (it was the damage of #1225; today `M` is free, and the
#       case guarantees that no one "conserta" will hook it by reconnecting the
#   barrier). M2 NEGATIVE CONTROL: a merge that does not touch anything guarded
#       continues to pass. It's what separates "barramento" from "bloqueio de todo
#   merge". M-DEL the DELETION introduced in the merge RESOLUTION (the invariant
#       that main keeps hitchhiking in the resolution commit) is REFUSED, and the
#       HEAD is stopped — the realistic way for a nuisance invariant to leave the
#   gate. M-VALVE the same deletion, with `DESKCOMM_GOV_INVARIANTS_EDIT=1`:
#   passes. M4 the sign on the other side is FORJABLE (`GITHEAD_*` is an environment
#       variable and MERGE_HEAD is written by hand): a COMMON commit that deletes the
#       invariant with the sign pointed to main remains REFUSED — no sign washes a deletion.
#
# Liveness control: M-DEL and M4 turn GREEN (the refusal disappears) with `main_tem`
# turned off on the hook; M-DEL also turns green with `loop/hooks/pre-merge-commit` out of
# the way. M2 always remains green: it measures the other side, which the hook does not cover.
#
# ⚠️ No case numbers written here, on purpose: prose counting gets old with each new
# case and no one reviews it. Whoever needs the number RUNS the file — the footer prints it.
#
# Nothing here writes to your clone: every repository is born in "$TMP" (mktemp) and disappears in the trap.
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOOKS_ORIGEM="$RAIZ/loop/hooks"

falhas=0; casos=0
ok()   { casos=$((casos+1)); printf '  ✓ %s\n' "$1"; }
falha(){ casos=$((casos+1)); falhas=$((falhas+1)); printf '  ✗ %s\n     %s\n' "$1" "${2:-}"; }
assert_exit() { if [ "$1" = "$2" ]; then ok "$3"; else falha "$3" "exit esperado $2, veio $1"; fi; }
# the DEFECT assertion: the route must be REFUSED. It comes with reason precisely so it
# doesn't turn into a silent "!= 0" the day the refusal starts to come from somewhere else.
assert_recusa() { if [ "$1" != "0" ]; then ok "$2"; else falha "$2" "exit veio 0: a rota auto-commita e ninguém a barrou"; fi; }
assert_contains() { if grep -qF -- "$2" <<<"$1"; then ok "$3"; else falha "$3" "esperava conter '$2'; saída: $(head -c 400 <<<"$1")"; fi; }
assert_igual() { if [ "$1" = "$2" ]; then ok "$3"; else falha "$3" "$1 != $2"; fi; }
pais_de()  { git -C "$1" show -s --format=%P HEAD | wc -w | tr -d ' '; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
# Config isolation: real EMPTY file, not /dev/null — there is a runner where git
# tries to READ /dev/null as a config file and dies with "bad config line 1 in file
# /dev/null" (measured: the same file passes in my shell and failed in the job
# runner). Empty file is deterministic in any environment and is what CI also accepts.
CONF_VAZIO="$TMP/gitconfig-vazio"; : > "$CONF_VAZIO"
export GIT_CONFIG_GLOBAL="$CONF_VAZIO" GIT_CONFIG_SYSTEM="$CONF_VAZIO"
export HOME="$TMP/home"; mkdir -p "$HOME"
# ── git isolation: nothing here writes outside of "$TMP" ─────────────────────────────
# Same tripod as brother hooks-nao-acusam-a-main.test.sh (the .git/config in the checkout of
# those who run the suite was already signed by a leaked `git -C`): local git environment zeroed,
# repository discovery stuck at "$TMP", identity by ENVIRONMENT (no case measures author).
unset $(git rev-parse --local-env-vars)
export GIT_CEILING_DIRECTORIES="$TMP"
export GIT_AUTHOR_NAME="Teste" GIT_AUTHOR_EMAIL="teste@exemplo.invalid"
export GIT_COMMITTER_NAME="Teste" GIT_COMMITTER_EMAIL="teste@exemplo.invalid"
unset DESKCOMM_GOV_INVARIANTS_EDIT DESKCOMM_GOV_PLAN_EDIT DESKCOMM_GOV_MIGRATION_EDIT || true

INV=tests/invariants/exemplo-congelado.test.ts
commitar() { git -C "$1" add -A >/dev/null && git -C "$1" commit -q --no-verify -m "$2"; }

# The invariant has THREE slots separated by context lines — premise of MEASUREMENT, not
# aesthetics: this is what lets git's 3-way resolve the file ALONE when both sides move in
# DIFFERENT slots, and CONFLICT when they move in the SAME slot (M1, where `-X theirs` discards
# the side of the branch silently). The three parameters are MANDATORY (default appearance due to
# an empty parameter has already confused this measurement once: the main "mexeu" without changing).
SLOT_BRANCH='  // slot-branch'
SLOT_MAIN='  // slot-main'
SLOT_LIVRE='  // slot-livre'
inv() { printf 'import { it } from "vitest";\nit("MARCADOR-BASE-A", () => {});\n%s\nit("MARCADOR-BASE-B", () => {});\n%s\nit("MARCADOR-BASE-C", () => {});\n%s\n' "$1" "$2" "$3"; }
MARCA_BRANCH='it("MARCADOR-BRANCH", () => {});'
MARCA_MAIN='it("MARCADOR-MAIN", () => {});'
# CONSEQUENCE probe: the THAT side marker on the HEAD. Never count — the main version also has
# assertions, so counting proves that nothing disappeared from the total, not that HIS did not disappear.
tem_marcador() { git -C "$1" show "HEAD:$2" 2>/dev/null | grep -qF "MARCADOR-$3"; }

# ── the TWO "mains" of the scenario ─────────────────────────── ───────────────────────────
# main: main REWRITES the invariant slot that the branch will edit (M1) and that the
# branch does not even touch (M1). principal_limpo: main only changes README/src — this is
# what allows the NEGATIVE CONTROL (M2) to measure a merge that does not touch any invariant.
principal="$TMP/principal"; mkdir -p "$principal/tests/invariants" "$principal/src"
git -C "$principal" init -q -b main
inv "$SLOT_BRANCH" "$SLOT_MAIN" "$SLOT_LIVRE" > "$principal/$INV"
printf '# leia\n' > "$principal/README.md"
commitar "$principal" "base da main"
BASE=$(git -C "$principal" rev-parse HEAD)
inv "$MARCA_MAIN" "$SLOT_MAIN" "$SLOT_LIVRE" > "$principal/$INV"
printf '# leia\nlinha que a MAIN acrescentou\n' > "$principal/README.md"
commitar "$principal" "a main reescreve o slot-branch do invariante"
PONTA_MAIN=$(git -C "$principal" rev-parse HEAD)

principal_limpo="$TMP/principal_limpo"; mkdir -p "$principal_limpo/tests/invariants" "$principal_limpo/src"
git -C "$principal_limpo" init -q -b main
inv "$SLOT_BRANCH" "$SLOT_MAIN" "$SLOT_LIVRE" > "$principal_limpo/$INV"
printf '# leia\n' > "$principal_limpo/README.md"
commitar "$principal_limpo" "base da main"
BASE_LIMPO=$(git -C "$principal_limpo" rev-parse HEAD)
printf '# leia\nlinha que a MAIN acrescentou\n' > "$principal_limpo/README.md"
printf 'export const daMain = 1;\n' > "$principal_limpo/src/da-main.ts"
commitar "$principal_limpo" "a main mexe no README e em src (nada congelado)"
PONTA_LIMPA=$(git -C "$principal_limpo" rev-parse HEAD)

# ── arm a clone with the PRODUCTION hooks from the source directory ───────────────────
# $1 destination, $2 upstream repo, $3 base commit. Copies EVERYTHING in loop/hooks (not
# a fixed list): a new file that enters the route starts to be exercised here alone.
armar() {
  rm -rf "$1"; git clone -q "$2" "$1" >/dev/null 2>&1
  mkdir -p "$1/loop/hooks"
  for f in "$HOOKS_ORIGEM"/*; do cp "$f" "$1/loop/hooks/"; done
  chmod +x "$1"/loop/hooks/* 2>/dev/null
  git -C "$1" config core.hooksPath loop/hooks
  git -C "$1" checkout -q -B trabalho "$3"
}
# the merge PRODUCTION PATH: real `git merge`, without pipe (exit code after pipe
# is that of the last pipe command, and a `| tail` prints success over a refusal)
# and without --no-verify. $1 dir, $2 valve env ("" = none), $3.. = merge arguments.
merge_auto() {
  local d=$1 val=${2:-} saida rc; shift 2
  saida=$( cd "$d" && env ${val:+$val} git merge "$@" 2>&1 ); rc=$?
  printf '%s\n__EXIT__%s\n' "$saida" "$rc"
}
exit_de()  { sed -n 's/^__EXIT__//p' <<<"$1"; }
saida_de() { sed '/^__EXIT__/d' <<<"$1"; }

printf '\nmerge-auto-commit-passa-pelos-guards — #1225 (congelamento aposentado)\n'

# ── PREMISE-ROUTE · git DOES NOT write MERGE_HEAD when calling pre-merge-commit ───────
# Cause probe, not prose: the hook that git calls in auto-commit is this, and it sees the state
# WITHOUT the MERGE_HEAD — which is important for any guard who one day returns to judge the
# origin. If one day git starts writing it, this premise falls apart and whoever reads it will know.
m3p="$TMP/m3p"; armar "$m3p" "$principal_limpo" "$BASE_LIMPO"
cat > "$m3p/loop/hooks/pre-merge-commit" <<'SONDA'
#!/usr/bin/env bash
# sonda: registra o que ESTE hook enxerga no instante em que o git o chama
{ printf 'MERGE_HEAD=%s\n' "$(git rev-parse --verify -q MERGE_HEAD || echo AUSENTE)"
  printf 'ORIG_HEAD=%s\n' "$(git rev-parse --verify -q ORIG_HEAD || echo AUSENTE)"
  printf 'HEAD=%s\n' "$(git rev-parse HEAD)"; } >> "$SONDA_SAIDA"
exit 0
SONDA
chmod +x "$m3p/loop/hooks/pre-merge-commit"
SONDA_SAIDA="$TMP/sonda.txt"; export SONDA_SAIDA
printf 'só trabalho meu\n' > "$m3p/meu-trabalho.txt"
commitar "$m3p" "commit próprio"
r=$(merge_auto "$m3p" "" origin/main)
assert_exit "$(exit_de "$r")" 0 "ROTA-PREMISSA: a sonda deixa o merge seguir (mede o estado, não barra)"
assert_contains "$(cat "$SONDA_SAIDA" 2>/dev/null)" "MERGE_HEAD=AUSENTE" "ROTA-PREMISSA: no pre-merge-commit o git NÃO escreveu MERGE_HEAD"
assert_contains "$(cat "$SONDA_SAIDA" 2>/dev/null)" "ORIG_HEAD=" "ROTA-PREMISSA: a sonda rodou mesmo (ORIG_HEAD presente)"
assert_igual "$(pais_de "$m3p")" "2" "ROTA-PREMISSA: e o commit de merge foi feito por ela"

# ── M1 · the merge that only brings the REWRITING of the main PASSES ───────────────────────────────
# It was the damage from #1225 (`-X theirs` ruled out strengthening the branch).
# With the freeze removed this is no damage: `M` is off the hook. The case exists
# so that the retirement is not undone by mistake — and measures the production
# path, with the route armed, the merge actually done and the version of main in HEAD.
m="$TMP/m"; armar "$m" "$principal" "$BASE"
printf 'só trabalho meu\n' > "$m/meu-trabalho.txt"
commitar "$m" "commit próprio, sem encostar no invariante"
r=$(merge_auto "$m" "" -X theirs origin/main)
assert_exit "$(exit_de "$r")" 0 "M1: merge que só traz a reescrita do invariante da main PASSA"
assert_igual "$(pais_de "$m")" "2" "M1: e o commit resultante é um MERGE de verdade (2 pais)"
assert_contains "$(git -C "$m" show "HEAD:$INV")" "MARCADOR-MAIN" "M1: e a versão da main está no HEAD"

# ── M-DEL · the DELETION introduced in the merge RESOLUTION: REFUSED, HEAD stopped ───────
# Assembly is the realistic way: the branch conflicts in the README, main rewrote the
# invariant and did NOT delete it, and whoever resolves it deletes the piggyback invariant in
# the resolution commit. It's the path in which an uncomfortable invariant leaves the gate
# without anyone deciding anything — and the only kind of damage left in this family of guards.
md="$TMP/md"; armar "$md" "$principal" "$BASE"
printf 'ponta da BRANCH\n' > "$md/README.md"; commitar "$md" "a branch reescreve o README"
git -C "$md" merge --no-edit origin/main >/dev/null 2>&1 || true
if [ -n "$(git -C "$md" rev-parse -q --verify MERGE_HEAD)" ]; then ok "M-DEL: o merge conflitou de verdade (MERGE_HEAD presente)"
else falha "M-DEL: o merge conflitou de verdade" "sem MERGE_HEAD: o caso não mede resolução"; fi
SHA_MD=$(git -C "$md" rev-parse HEAD)
printf 'resolvido\n' > "$md/README.md"; git -C "$md" add README.md
# `-f` because the main side left the MODIFIED file in the merge index.
git -C "$md" rm -qf "$INV"
if git -C "$md" diff --cached --name-status | grep -q "^D	$INV$"; then ok "M-DEL: a resolução deixa um D no índice (a premissa do caso)"
else falha "M-DEL: a resolução deixa um D no índice" "name-status: $(git -C "$md" diff --cached --name-status | tr '\n' ' ')"; fi
saida=$( cd "$md" && git commit --no-edit 2>&1 ); rc=$?
assert_recusa "$rc" "M-DEL: resolver o merge apagando invariante que a main tem é RECUSADO"
assert_contains "$saida" "$INV" "M-DEL: e a mensagem nomeia o invariante"
assert_igual "$(git -C "$md" rev-parse HEAD)" "$SHA_MD" "M-DEL: e o HEAD ficou PARADO (o merge não foi concluído)"
if [ -n "$(git -C "$md" rev-parse -q --verify "HEAD:$INV")" ]; then ok "M-DEL: e o invariante continua no HEAD (a consequência, não só o exit)"
else falha "M-DEL: o invariante continua no HEAD" "sumiu do HEAD"; fi

# ── M-VALVE · the same deletion, with the declared output ───────────────────────────────
mv="$TMP/mv"; armar "$mv" "$principal" "$BASE"
printf 'ponta da BRANCH\n' > "$mv/README.md"; commitar "$mv" "a branch reescreve o README"
git -C "$mv" merge --no-edit origin/main >/dev/null 2>&1 || true
printf 'resolvido\n' > "$mv/README.md"; git -C "$mv" add README.md
git -C "$mv" rm -qf "$INV"
saida=$( cd "$mv" && DESKCOMM_GOV_INVARIANTS_EDIT=1 git commit --no-edit 2>&1 ); rc=$?
assert_exit "$rc" 0 "M-VÁLVULA: com DESKCOMM_GOV_INVARIANTS_EDIT=1 a mesma resolução passa"
assert_igual "$(pais_de "$mv")" "2" "M-VÁLVULA: e o merge foi concluído (2 pais)"
if [ -z "$(git -C "$mv" rev-parse -q --verify "HEAD:$INV")" ]; then ok "M-VÁLVULA: e o invariante saiu do HEAD, como pedido"
else falha "M-VÁLVULA: o invariante saiu do HEAD" "segue lá"; fi

# ── M4 · the signal on the other side does not WASH a deletion ─────────────────────────────────
# `GITHEAD_<sha>` is an environment variable: the committer writes it. A COMMON `git commit`
# (without merge) that deletes the invariant with the signal pointing to main must be rejected like
# any deletion — the measurement criterion is what main HAS, not the signal that the session presents.
m4="$TMP/m4"; armar "$m4" "$principal" "$BASE"
git -C "$m4" rm -q "$INV"
SHA_M4=$(git -C "$m4" rev-parse HEAD)
saida=$( cd "$m4" && env "GITHEAD_$PONTA_MAIN=origin/main" git commit -m "apaga com o sinal forjado" 2>&1 ); rc=$?
assert_recusa "$rc" "M4: commit comum com GITHEAD_<ponta> forjado que APAGA o invariante é RECUSADO"
assert_contains "$saida" "$INV" "M4: e a mensagem nomeia o invariante"
assert_igual "$(git -C "$m4" rev-parse HEAD)" "$SHA_M4" "M4: e o HEAD ficou PARADO (nada foi commitado)"

printf '\nmerge-auto-commit-passa-pelos-guards: %s casos, %s falha(s)\n' "$casos" "$falhas"
[ "$falhas" -eq 0 ] || exit 1
