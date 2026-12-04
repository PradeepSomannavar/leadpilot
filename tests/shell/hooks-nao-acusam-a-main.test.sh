#!/usr/bin/env bash
# Proof that the gov-loop commit guards (loop/hooks/) do not accuse the AUTHOR for
# work that arrived from a MERGE FROM MAIN — and that the real guard is still standing.
#
#   bash tests/shell/hooks-nao-acusam-a-main.test.sh
#
# Each case sets up a DISPOSABLE and network-free git repository: a local
# "principal" plays the role of main and `git clone` gives a real
# `origin/main` (this is what makes the test independent of the CI's shallow
# checkout, where the repo ref does not exist). Nothing here touches the clone of the rider.
#
# THE CLASS under test: a hook that judges `git diff --cached` without excluding what is
# already reachable by `origin/main` accuses the author for what came from main. A CLEAN
# merge does not call any hooks; a merge with CONFLICT goes through `git commit`, and
# then the pre-commit runs on the ENTIRE index of the merge (4/5 cases from issue #1161).
#
# What is under test, hook by hook:
#
#   guard-invariants.sh — `tests/invariants/**` freeze has been RETIRED; what
#        remains is the DELETION protection. The rule is that of MAIN: deleting — or
#        renaming, which is deleting in disguise — the invariant that `origin/main` HAS
#        is rejected, and what it doesn't have goes free (the draft that the branch
#        created; the deletion that main made and the merge brought). MODIFYING is no
#        longer a subject of this hook: since the end of the epic, editing invariant is
#        normal test maintenance, and case M measures this through the PRODUCTION path,
#     with the valve ABSENT from the environment. · M, A — modifying existing
#       invariant and adding new invariant pass without `DESKCOMM_GOV_INVARIANTS_EDIT`.
#     · D, R, D-ACENTO — the deletion of what main has remains barred, and the
#       message names the file. This is the case that turns red if the hook becomes
#     `exit 0`. · D-VALVE — the declared output continues to exist. · D-OWN,
#     D-CAME-FROM-MERGE — the two false positives that the deletion could create (the
#       draft from the branch itself and the `D` that came from main) pass. ·
#     D-WITHOUT-REF — without `origin/main` there is no ruler: fault CLOSED. And a commit
#       without any deletion leaves before consulting any ref, so the common path doesn't pay.
#     · PRETOOLUSE — the brother guard (`guard-protected-paths.sh`, PreToolUse from Claude
#       Code) followed suit: Edit/Write in existing invariant passes, test `rm` remains blocked.
#
#   validate-features.sh
#     5. o FALSO POSITIVO morreu nos dois caminhos: a main EDITANDO e a main CRIANDO
#        plan/features.json after the branch point.
#     6. the actual guard remains: rewriting `title` is still blocked, outside and INSIDE the
#        merge; touching only `passes`/`verification` is still released.
#     7. input line probe no longer fails OPEN on large merge. Without pathspec,
#        `git diff --cached --name-only | grep -q` closes the pipe in the middle, git dies
#        SIGPIPE, `pipefail` propagates 141 and `|| exit 0` swallows — the hook outputs 0 without
#        validate NOTHING. This case is what prevents repairs from replacing one defect with another.
#
#   check-migration-triple.sh
#     8. the NNNN and timestamp already COMMITTED in the branch itself count (MIG-PROPRIA), and the
#        guard against main and against another branch remains standing (MIG-CONTROLE).
#     9. and the acceptance criteria for #374 in BOTH halves, according to the production path:
#        a real `git merge origin/main` that brings migration from main passes (MIG-MERGE) and,
#        IN THE SAME FILE, creating the migration with a number already used remains blocked
#        (MIG-CREA). Without the second, the first would prove itself by shutting down the guard.
#
# Liveness control: POSITIVE assertions are D, R, D-ACENTO, D-SEM-REF,
# D-VÁLVULA, PRETOOLUSE (the `rm`), F-A, F-B+, F-CRIA-PRÓPRIA and F-BIG+. Replacing
# a hook with `exit 0` makes them fail — proving this file measures something.
# M/A/D-PRÓPRIO/ D-VEIO-DO-MERGE test the other side (retiring the freeze) and pass
# by construction: they prevent anyone from "conserte" by re-enabling the old barrier.
#
# ⚠️ No case numbers written here, on purpose: prose counting gets old with each new
# case and no one reviews it. Whoever needs the number RUNS the file — the footer prints
# it. To measure liveliness against an old version of the hook, without touching its clone:
#
#   t=$(mktemp -d); mkdir -p "$t/loop/hooks" "$t/tests/shell"
#   for f in $(git ls-tree --name-only <SHA> loop/hooks/); do
#     git show "<SHA>:$f" > "$t/loop/hooks/$(basename "$f")"; done
#   chmod +x "$t"/loop/hooks/*
#   cp tests/shell/hooks-nao-acusam-a-main.test.sh "$t/tests/shell/"
#   bash "$t/tests/shell/hooks-nao-acusam-a-main.test.sh"; echo "exit=$?"
#
# (exit WITHOUT pipe; a `| tail` returns the tail code and prints success over a refusal.)
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOOKS_ORIGEM="$RAIZ/loop/hooks"

falhas=0; casos=0
ok()   { casos=$((casos+1)); printf '  ✓ %s\n' "$1"; }
falha(){ casos=$((casos+1)); falhas=$((falhas+1)); printf '  ✗ %s\n     %s\n' "$1" "${2:-}"; }
assert_exit() { if [ "$1" = "$2" ]; then ok "$3"; else falha "$3" "exit esperado $2, veio $1"; fi; }
assert_contains() { if grep -qF -- "$2" <<<"$1"; then ok "$3"; else falha "$3" "esperava conter '$2'; saída: $(head -c 400 <<<"$1")"; fi; }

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
unset DESKCOMM_GOV_INVARIANTS_EDIT DESKCOMM_GOV_PLAN_EDIT || true

INV=tests/invariants/exemplo-congelado.test.ts
FEAT=plan/features.json
# an invariant whose name git quotes (quotes in the name). It exists because
# 18/09/2026's shape scan found an OPEN hole here, not a false positive — see CITED.
INV_CITADO='tests/invariants/inv-com-"aspas".test.ts'
# and one with ACCENT, which git's `core.quotepath` (default: true) also quotes
INV_ACENTO='tests/invariants/inv-acentuação.test.ts'

commitar()    { git -C "$1" add -A >/dev/null && git -C "$1" commit -q --no-verify -m "$2"; }

# The invariant has THREE SLOTS separated by context lines, and this is a
# MEASUREMENT premise, not aesthetics: it is what makes git's 3-way resolve the file
# ALONE when both sides touch it — the exact state of the HOLE-A case. With the
# slots glued, the merge CONFLICTS, and the case would start to measure something else.
# $1 colleague slot, $2 branch slot, $3 main slot.
inv() {
  printf 'import { it } from "vitest";\n%s\nit("MARCADOR-BASE-A", () => {});\nit("MARCADOR-BASE-B", () => {});\nit("MARCADOR-BASE-C", () => {});\n%s\nit("MARCADOR-BASE-D", () => {});\nit("MARCADOR-BASE-E", () => {});\nit("MARCADOR-BASE-F", () => {});\n%s\n' \
    "${1:-// slot-colega}" "${2:-// slot-branch}" "${3:-// slot-main}"
}
MARCA_BRANCH='it("MARCADOR-BRANCH", () => {});'
MARCA_MAIN='it("MARCADOR-MAIN", () => {});'
# the CONSEQUENCE probe: the ONE-sided MARKER in the HEAD after the commit. Never
# count — the main version ALSO has two assertions, so counting proves that nothing
# disappeared from the total, not that the assertion on THAT side did not disappear.
tem_marcador() { git -C "$1" show "HEAD:$2" 2>/dev/null | grep -qF "MARCADOR-$3"; }

# ── "principal" who plays the role of the main ───────────────────── ──────────────────────
principal="$TMP/principal"; mkdir -p "$principal/tests/invariants" "$principal/plan"
git -C "$principal" init -q -b main
inv > "$principal/$INV"
inv > "$principal/$INV_CITADO"
inv > "$principal/$INV_ACENTO"
printf '{\n  "epico": "G6",\n  "features": [\n    { "id": "F1", "title": "titulo original", "passes": false }\n  ]\n}\n' > "$principal/$FEAT"
printf '# leia\n' > "$principal/README.md"
commitar "$principal" "base da main"
BASE_DA_BRANCH=$(git -C "$principal" rev-parse HEAD)


# the main ANDA: edits the invariant and features.json (only prohibited field, as a human act)
inv "" "" "$MARCA_MAIN" > "$principal/$INV"
inv "" "" "$MARCA_MAIN" > "$principal/$INV_ACENTO"
printf '{\n  "epico": "G6",\n  "features": [\n    { "id": "F1", "title": "titulo original", "passes": false },\n    { "id": "F2", "title": "feature que a MAIN criou", "passes": false }\n  ]\n}\n' > "$principal/$FEAT"
# the README goes together on purpose: it is what makes the merges of the F-* cases have
# content beyond the plan, and it is what caused the conflict in the E2E case (the
# conflicted merge is the only way in which the `git commit` of a resolution calls the pre-commit).
printf '# leia\nlinha que a MAIN acrescentou\n' > "$principal/README.md"
commitar "$principal" "a main anda: invariante, plano e README"

# and a plan-only commit, to the CREATION path (main creates the file later)
principal2="$TMP/principal2"; mkdir -p "$principal2/plan"
git -C "$principal2" init -q -b main
printf '# leia\n' > "$principal2/README.md"; commitar "$principal2" "base sem plano"
BASE_SEM_PLANO=$(git -C "$principal2" rev-parse HEAD)
printf '{\n  "epico": "G6",\n  "features": [ { "id": "F1", "title": "criado pela main", "passes": false } ]\n}\n' > "$principal2/$FEAT"
commitar "$principal2" "a main CRIA o plano"

# ── assemble a delayed working branch, with its own commit ─────────────────────
# $1 target, $2 main repo, $3 commit-base (the point at which the branch left)
preparar() {
  rm -rf "$1"; git clone -q "$2" "$1" >/dev/null 2>&1
  mkdir -p "$1/loop/hooks"; cp "$HOOKS_ORIGEM"/*.sh "$HOOKS_ORIGEM/pre-commit" "$1/loop/hooks/"
  chmod +x "$1"/loop/hooks/*
  # the dispatcher is ARMED in every fixture: new cases measure along the
  # production path (`git commit`), and the setup's `commitar()` uses --no-verify on purpose.
  git -C "$1" config core.hooksPath loop/hooks
  git -C "$1" checkout -q -B trabalho "$3"
  printf 'arquivo nao relacionado\n' > "$1/meu-trabalho.txt"
  commitar "$1" "meu commit proprio"
}
# runs a direct hook over the index, without a pipe (trap: exit code after the pipe is
# that of the last command in the pipe, and a `| grep` prints success over a refusal)
rodar() { local d=$1 h=$2 saida rc; saida=$( cd "$d" && bash "loop/hooks/$h" 2>&1 ); rc=$?; printf '%s\n__EXIT__%s\n' "$saida" "$rc"; }
# and the PRODUCTION PATH: `git commit` for real, via dispatcher `loop/hooks/pre-commit`.
# It's not a precious method — the REFUTTED version of this fix was measured by calling
# `.sh` directly; calling the file measures the FUNCTION, and what decides is the SYSTEM.
commitar_pelo_dispatcher() {
  local d=$1 msg=$2 saida rc
  saida=$( cd "$d" && git commit --no-edit -m "$msg" 2>&1 ); rc=$?
  printf '%s\n__EXIT__%s\n' "$saida" "$rc"
}
exit_de()  { sed -n 's/^__EXIT__//p' <<<"$1"; }
saida_de() { sed '/^__EXIT__/d' <<<"$1"; }

printf '\nguard-invariants.sh — o congelamento saiu, a deleção ficou\n'

# ── M · MODIFY is free, without escape variable ───────────────────────────────────
# The retirement of freezing via the PRODUCTION path (`git commit`, armed dispatcher):
# changing the ASSERTION of an invariant that main has is exactly the operation that the
# hook existed to block. It passes — and the measured premise is that the escape env is NOT
# in the environment, otherwise the case would be proven by the valve rather than the rule.
m1="$TMP/m1"; preparar "$m1" "$principal" "$BASE_DA_BRANCH"
printf 'import { it } from "vitest";\nit("MARCADOR-REESCRITO", () => {});\n' > "$m1/$INV"
git -C "$m1" add "$INV"
if [ -z "${DESKCOMM_GOV_INVARIANTS_EDIT:-}" ]; then ok "M: a válvula NÃO está no ambiente (a premissa)"
else falha "M: a válvula NÃO está no ambiente" "DESKCOMM_GOV_INVARIANTS_EDIT=${DESKCOMM_GOV_INVARIANTS_EDIT}"; fi
r=$(commitar_pelo_dispatcher "$m1" "ajusta a asserção do invariante")
assert_exit "$(exit_de "$r")" 0 "M: editar invariante que a main tem PASSA sem DESKCOMM_GOV_INVARIANTS_EDIT"
assert_contains "$(git -C "$m1" show "HEAD:$INV")" "MARCADOR-REESCRITO" "M: e a edição está no HEAD (não foi um commit vazio)"

# ── A · ADD new invariant follows free (the control that prevents blind blocking) ──
add="$TMP/add-novo"; preparar "$add" "$principal" "$BASE_DA_BRANCH"
inv > "$add/tests/invariants/novo-da-branch.test.ts"
git -C "$add" add -A
r=$(commitar_pelo_dispatcher "$add" "invariante novo")
assert_exit "$(exit_de "$r")" 0 "A: invariante NOVO segue passando"

# ── D · DELETE invariant that main HAS: barred, and the message names the file ────
# The remaining rule, and the consequence measured together with the exit:
# the HEAD does not move and the invariant remains in place. A hook that exits
# 1 after having already let the commit in would be measuring something else.
d="$TMP/d"; preparar "$d" "$principal" "$BASE_DA_BRANCH"
git -C "$d" rm -q "$INV"
sha_antes=$(git -C "$d" rev-parse HEAD)
r=$(commitar_pelo_dispatcher "$d" "apaga o invariante")
assert_exit "$(exit_de "$r")" 1 "D: apagar invariante que a main tem é RECUSADO"
assert_contains "$(saida_de "$r")" "$INV" "D: e a mensagem nomeia o invariante"
assert_contains "$(saida_de "$r")" "MODIFICAR invariante é livre" "D: e ensina que modificar não é o caso barrado (a válvula de ontem virou regra de hoje)"
if [ "$(git -C "$d" rev-parse HEAD)" = "$sha_antes" ] && [ -n "$(git -C "$d" rev-parse -q --verify "HEAD:$INV")" ]; then ok "D: e o HEAD ficou PARADO, com o invariante no lugar"
else falha "D: o HEAD ficou parado com o invariante no lugar" "HEAD=$(git -C "$d" rev-parse HEAD) sha_antes=$sha_antes"; fi

# ── D-VALVE · deliberate deletion continues with declared output ─────────────────
dv="$TMP/dv"; preparar "$dv" "$principal" "$BASE_DA_BRANCH"
git -C "$dv" rm -q "$INV"
saida=$( cd "$dv" && DESKCOMM_GOV_INVARIANTS_EDIT=1 git commit -q -m "apaga invariante duplicado" 2>&1 ); rc=$?
assert_exit "$rc" 0 "D-VÁLVULA: com DESKCOMM_GOV_INVARIANTS_EDIT=1 a deleção passa"
if [ -z "$(git -C "$dv" rev-parse -q --verify "HEAD:$INV")" ]; then ok "D-VÁLVULA: e o invariante saiu do HEAD de fato"
else falha "D-VÁLVULA: o invariante saiu do HEAD" "segue lá"; fi

# ── D-OWN · delete the invariant that the OWN branch created: pass ───────────────
# The measurement criterion is the main one. What was never there is not a lost guard, it is a
# branch draft — and demanding the valve to delete the draft itself is how the valve becomes routine.
dp="$TMP/dp"; preparar "$dp" "$principal" "$BASE_DA_BRANCH"
inv > "$dp/tests/invariants/rascunho-da-branch.test.ts"
git -C "$dp" add -A && git -C "$dp" commit -q --no-verify -m "rascunho da branch"
git -C "$dp" rm -q tests/invariants/rascunho-da-branch.test.ts
r=$(commitar_pelo_dispatcher "$dp" "apaga o rascunho")
assert_exit "$(exit_de "$r")" 0 "D-PRÓPRIO: apagar invariante que a branch criou PASSA"

# ── D-CAME-FROM-MERGE · the deletion that MAIN made, brought by the merge: passes ────────────
# It's the false positive of #1161 through the deletion gate: main deletes an invariant,
# the branch merges, and the index ends up with a `D` that is NOT authored by the merger.
# The ruler (`origin/main:$p`) no longer has the file → passes. And it's the PRODUCTION
# way: the merge auto-commits and git calls `pre-merge-commit` → dispatcher, not a call to .sh.
principal_apaga="$TMP/principal_apaga"; mkdir -p "$principal_apaga/tests/invariants"
git -C "$principal_apaga" init -q -b main
inv > "$principal_apaga/$INV"
printf '# leia\n' > "$principal_apaga/README.md"
commitar "$principal_apaga" "base com o invariante"
BASE_APAGA=$(git -C "$principal_apaga" rev-parse HEAD)
git -C "$principal_apaga" rm -q "$INV"
printf '# leia\nlinha que a MAIN acrescentou\n' > "$principal_apaga/README.md"
commitar "$principal_apaga" "a main APAGA o invariante"
ap="$TMP/ap"; preparar "$ap" "$principal_apaga" "$BASE_APAGA"
if [ -n "$(git -C "$ap" rev-parse -q --verify "HEAD:$INV")" ]; then ok "D-VEIO-DO-MERGE: a branch ainda tem o invariante no HEAD (a premissa)"
else falha "D-VEIO-DO-MERGE: a branch ainda tem o invariante no HEAD" "não tem"; fi
saida=$( cd "$ap" && git merge --no-edit origin/main 2>&1 ); rc=$?
assert_exit "$rc" 0 "D-VEIO-DO-MERGE: o merge que só traz a DELEÇÃO da main PASSA"
if [ -z "$(git -C "$ap" rev-parse -q --verify "HEAD:$INV")" ]; then ok "D-VEIO-DO-MERGE: e a deleção da main chegou ao HEAD (o merge foi feito)"
else falha "D-VEIO-DO-MERGE: e a deleção da main chegou ao HEAD" "o arquivo ressuscitou: $(saida_de "$saida")"; fi

# ── R · renaming is disguised deletion: blocked by the path OLD ───────────────────────
# Git issues `R100<TAB>velho<TAB>novo`, and what is lost is the OLD path. Judging only
# destiny would allow the old invariant to be erased in silence (this was the R-OLD case).
rr="$TMP/rr"; preparar "$rr" "$principal" "$BASE_DA_BRANCH"
git -C "$rr" mv "$INV" tests/invariants/exemplo-renomeado.test.ts
if git -C "$rr" diff --cached --name-status | grep -q '^R'; then ok "R: o git formou a linha R (a premissa do caso)"
else falha "R: o git formou a linha R" "name-status: $(git -C "$rr" diff --cached --name-status | tr '\n' ' ')"; fi
r=$(commitar_pelo_dispatcher "$rr" "renomeia o invariante")
assert_exit "$(exit_de "$r")" 1 "R: renomear invariante da main é RECUSADO"
assert_contains "$(saida_de "$r")" "$INV" "R: e a mensagem nomeia o path VELHO"

# ── D-ACENTO · o furo do `core.quotepath` segue fechado ──────────────────────────────
# Measured in 18/09/2026 in the two previous versions: with `core.quotepath`
# in the default (true) the path is cited in octal, the anchor
# `^tests/invariants/` does not match and the invariant was invisible to the guard —
# in a project in Portuguese. `-c core.quotepath=false` on the hook is what closes this.
ac="$TMP/ac"; preparar "$ac" "$principal" "$BASE_DA_BRANCH"
git -C "$ac" rm -q "$INV_ACENTO"
r=$(commitar_pelo_dispatcher "$ac" "apaga o invariante acentuado")
assert_exit "$(exit_de "$r")" 1 "D-ACENTO: apagar invariante de nome acentuado é RECUSADO"
assert_contains "$(saida_de "$r")" "$INV_ACENTO" "D-ACENTO: e a mensagem nomeia o arquivo com acento"

# ── D-SEM-REF · without `origin/main` there is no measurement criterion: fault CLOSED, with the repair in the offing ─
sr="$TMP/sr"; preparar "$sr" "$principal" "$BASE_DA_BRANCH"
git -C "$sr" remote remove origin
git -C "$sr" rm -q "$INV"
r=$(commitar_pelo_dispatcher "$sr" "apaga sem a ref")
assert_exit "$(exit_de "$r")" 1 "D-SEM-REF: sem origin/main a deleção é RECUSADA (falha fechada)"
assert_contains "$(saida_de "$r")" "não há 'origin/main' para dizer" "D-SEM-REF: e a mensagem diz o que falta"

# ── PRETOOLUSE · the other prison guard walked along ─────────────────────────────────
# `guard-protected-paths.sh` (PreToolUse from Claude Code) is a SEPARATE file: if it is
# left behind, retirement does not reach those who edit through the agent, and the
# commit hook alone does not report this. The two halves: Edit passes, `rm` remains blocked.
saida=$( cd "$RAIZ" && printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$RAIZ/$INV" | bash loop/hooks/guard-protected-paths.sh 2>&1 ); rc=$?
assert_exit "$rc" 0 "PRETOOLUSE: Edit em invariante existente PASSA (exit 0)"
if [ -z "$(saida_de "$saida"__EXIT__0)" ]; then ok "PRETOOLUSE: e o guard não escreve nada (não virou aviso de rotina)"
else falha "PRETOOLUSE: o guard não escreve nada" "saída: $(head -c 200 <<<"$saida")"; fi
printf '{"tool_name":"Bash","tool_input":{"command":"git rm %s"}}' "$INV" | bash loop/hooks/guard-protected-paths.sh >/dev/null 2>&1; rc=$?
assert_exit "$rc" 2 "PRETOOLUSE: e o rm de invariante segue BARRADO (exit 2)"

printf '\nvalidate-features.sh — o mesmo falso positivo, e a sonda que falhava aberta\n'

# CASO F-B · a main edita o plano; o merge traz o blob dela
fb="$TMP/fb"; preparar "$fb" "$principal" "$BASE_DA_BRANCH"
git -C "$fb" merge --no-commit --no-ff origin/main >/dev/null 2>&1 || true
mh=$(git -C "$fb" rev-parse MERGE_HEAD)
if [ "$(git -C "$fb" rev-parse ":$FEAT")" = "$(git -C "$fb" rev-parse "$mh:$FEAT")" ]; then ok "F-B: o blob encenado é IDÊNTICO ao do outro lado do merge (a premissa)"
else falha "F-B: o blob encenado é IDÊNTICO ao do outro lado" "difere"; fi
r=$(rodar "$fb" validate-features.sh)
assert_exit "$(exit_de "$r")" 0 "F-B: plano que a main trouxe NÃO é acusado"

# CASE F-B+ · the SAME merges, but I rewrite a title over it (the royal guard)
fbp="$TMP/fbp"; preparar "$fbp" "$principal" "$BASE_DA_BRANCH"
git -C "$fbp" merge --no-commit --no-ff origin/main >/dev/null 2>&1 || true
python3 - "$fbp/$FEAT" <<'PY'
import json, sys
p = sys.argv[1]; d = json.load(open(p)); d["features"][0]["title"] = "REESCRITO PELA SESSAO"
json.dump(d, open(p, "w"), indent=2)
PY
git -C "$fbp" add "$FEAT"
r=$(rodar "$fbp" validate-features.sh)
assert_exit "$(exit_de "$r")" 1 "F-B+: reescrever title DENTRO do merge SEGUE bloqueado"

# CASE F-A · rewrite title outside of merge
fa="$TMP/fa"; preparar "$fa" "$principal" "$BASE_DA_BRANCH"
python3 - "$fa/$FEAT" <<'PY'
import json, sys
p = sys.argv[1]; d = json.load(open(p)); d["features"][0]["title"] = "REESCRITO PELA SESSAO"
json.dump(d, open(p, "w"), indent=2)
PY
git -C "$fa" add "$FEAT"
r=$(rodar "$fa" validate-features.sh)
assert_exit "$(exit_de "$r")" 1 "F-A: reescrever title fora de merge SEGUE bloqueado"

# CASE F-OK · only touching passes/verification is still allowed (it is not a blind block)
fok="$TMP/fok"; preparar "$fok" "$principal" "$BASE_DA_BRANCH"
python3 - "$fok/$FEAT" <<'PY'
import json, sys
p = sys.argv[1]; d = json.load(open(p))
d["features"][0]["passes"] = True; d["features"][0]["verification"] = {"quando": "agora"}
json.dump(d, open(p, "w"), indent=2)
PY
git -C "$fok" add "$FEAT"
r=$(rodar "$fok" validate-features.sh)
assert_exit "$(exit_de "$r")" 0 "F-OK: mudar só passes/verification segue liberado"

# CASE F-CREATE · main CREATES plan/features.json after the branch point
fc="$TMP/fc"; preparar "$fc" "$principal2" "$BASE_SEM_PLANO"
git -C "$fc" merge --no-commit --no-ff origin/main >/dev/null 2>&1 || true
r=$(rodar "$fc" validate-features.sh)
assert_exit "$(exit_de "$r")" 0 "F-CRIA: plano CRIADO pela main e trazido por merge não é acusado"

# F-CREATES-OWN CASE · the branch creates the plan out of its own pocket (it remains a human act)
fcp="$TMP/fcp"; preparar "$fcp" "$principal2" "$BASE_SEM_PLANO"
mkdir -p "$fcp/plan"
printf '{\n  "epico": "G6",\n  "features": [ { "id": "X", "title": "inventado pela sessao", "passes": false } ]\n}\n' > "$fcp/$FEAT"
git -C "$fcp" add "$FEAT"
r=$(rodar "$fcp" validate-features.sh)
assert_exit "$(exit_de "$r")" 1 "F-CRIA-PRÓPRIA: criar o plano na branch SEGUE exigindo sessão humana"

# CASE F-BIG+ · merge BIG: without pathspec the input probe dies from SIGPIPE and the hook
# exits 0 without validating anything. With it, the own edition is caught in the SAME state.
#
# The padding directory NAME is part of the case, not aesthetics. `git diff --cached`
# prints in alphabetical order, and SIGPIPE only happens if `grep -q` matches EARLY and
# closes the pipe with git still writing. Measured: with padding at `enchimento/`
# (before `plan/`) the match falls at position 6002 of 6003, grep reads the entire
# stream, there is no SIGPIPE, and the case passed FOR THE WRONG REASON — sabotaging the
# pathspec did not make it red. With `zzz-enchimento/` (after `plan/`) the match is the name
# 1 and `exit 141` appears. This is why the premise below measures POSITION, not just volume.
fbig="$TMP/fbig"; preparar "$fbig" "$principal" "$BASE_DA_BRANCH"
git -C "$fbig" merge --no-commit --no-ff origin/main >/dev/null 2>&1 || true
mkdir -p "$fbig/zzz-enchimento"
python3 - "$fbig/zzz-enchimento" <<'PY'
import sys, pathlib
d = pathlib.Path(sys.argv[1])
for i in range(6000):
    (d / f"arquivo-de-enchimento-com-nome-longo-para-encher-o-pipe-{i:05d}.txt").write_text("x\n")
PY
python3 - "$fbig/$FEAT" <<'PY'
import json, sys
p = sys.argv[1]; d = json.load(open(p)); d["features"][0]["title"] = "REESCRITO PELA SESSAO"
json.dump(d, open(p, "w"), indent=2)
PY
git -C "$fbig" add -A
encenados=$(git -C "$fbig" diff --cached --name-only | wc -l | tr -d ' ')
posicao=$(git -C "$fbig" diff --cached --name-only | grep -n -x "$FEAT" | cut -d: -f1)
if [ "$encenados" -gt 3000 ] && [ "${posicao:-0}" -lt 10 ]; then ok "F-BIG+: $encenados encenados e o match na posição $posicao (as DUAS premissas: volume e match cedo)"
else falha "F-BIG+: volume >3000 e match na posição <10" "encenados=$encenados posicao=${posicao:-nenhuma} — o caso não estressa o pipe"; fi
r=$(rodar "$fbig" validate-features.sh)
assert_exit "$(exit_de "$r")" 1 "F-BIG+: em merge grande o hook AINDA valida — a sonda não falha aberta"

# ── check-migration-triple.sh · what the OWN branch has already committed counts (#1776) ──
# `pop_refs_de_outrem` removes from the account the ref whose SHA is that of the HEAD, and the hook did
# not return the HEAD: the 0411 that the branch ALREADY committed disappeared from the population, and
# the second 0411 (and the repeated stamp) passed silently. In the main before (`git branch`) it blocked.
printf '\ncheck-migration-triple.sh — a própria branch está na população\n'
pmig="$TMP/pmig"; mkdir -p "$pmig/supabase/migrations"
git -C "$pmig" init -q -b main
printf 'select 1;\n' > "$pmig/supabase/migrations/20260801000000_0410_da_main.sql"
printf -- '-- baseline\n' > "$pmig/supabase/baseline.sql"
printf '| 0410 |\n' > "$pmig/supabase/migrations/MANIFEST.md"
commitar "$pmig" "0410 na main"
git -C "$pmig" checkout -q -b colega
printf 'select 1;\n' > "$pmig/supabase/migrations/20260802000000_0413_do_colega.sql"
commitar "$pmig" "0413 do colega"
git -C "$pmig" checkout -q main
m="$TMP/m-propria"; preparar "$m" "$pmig" main
mkdir -p "$m/scripts"; cp "$RAIZ/scripts/migration-populacao.sh" "$m/scripts/"
tripla() { # $1 = clone, $2 = name in supabase/migrations/
  printf 'select 1;\n' > "$1/supabase/migrations/$2"
  printf -- '-- apêndice %s\n' "$2" >> "$1/supabase/baseline.sql"
  printf '| `%s` |\n' "$2" >> "$1/supabase/migrations/MANIFEST.md"
  git -C "$1" add -A
}
tripla "$m" 20260910000000_0411_primeira.sql
r=$(rodar "$m" check-migration-triple.sh)
assert_exit "$(exit_de "$r")" 0 "MIG-PROPRIA: a primeira 0411 da branch passa (número livre)"
commitar "$m" "0411 primeira"
tripla "$m" 20260910010000_0411_segunda.sql
r=$(rodar "$m" check-migration-triple.sh)
assert_exit "$(exit_de "$r")" 1 "MIG-PROPRIA: 0411_primeira commitada + 0411_segunda encenada: BLOQUEIA"
assert_contains "$(saida_de "$r")" "já existe em: HEAD(20260910000000_0411_primeira.sql)" "MIG-PROPRIA: e o dono nomeado é a própria branch"
git -C "$m" reset -q --hard HEAD
tripla "$m" 20260910000000_0412_mesmo_carimbo.sql
r=$(rodar "$m" check-migration-triple.sh)
assert_exit "$(exit_de "$r")" 1 "MIG-PROPRIA: carimbo da migration já commitada, repetido: BLOQUEIA"
assert_contains "$(saida_de "$r")" "TIMESTAMP 20260910000000 de '20260910000000_0412_mesmo_carimbo.sql' já existe em: HEAD" "MIG-PROPRIA: e acusa o timestamp contra a própria branch"
git -C "$m" reset -q --hard HEAD
tripla "$m" 20260910020000_0410_de_novo.sql
r=$(rodar "$m" check-migration-triple.sh)
assert_exit "$(exit_de "$r")" 1 "MIG-CONTROLE: a 0410 da main encenada de novo segue bloqueada"
git -C "$m" reset -q --hard HEAD
tripla "$m" 20260910030000_0413_meu.sql
r=$(rodar "$m" check-migration-triple.sh)
assert_exit "$(exit_de "$r")" 1 "MIG-CONTROLE: a 0413 de outra branch segue bloqueada"
assert_contains "$(saida_de "$r")" "origin/colega(20260802000000_0413_do_colega.sql)" "MIG-CONTROLE: e o dono nomeado é a branch do colega"
git -C "$m" reset -q --hard HEAD
tripla "$m" 20260910040000_0414_livre.sql
r=$(rodar "$m" check-migration-triple.sh)
assert_exit "$(exit_de "$r")" 0 "MIG-CONTROLE: e um número de fato livre passa"

# ── check-migration-triple.sh · the #374 ACCEPTANCE CRITERIA, IN BOTH HALVES ──────
# The issue asks for both directions TOGETHER in this file: (1) a `git merge origin/main`
# that brings migration from main passes through the dispatcher without being blocked, and
# (2) whoever CREATES a migration with a number already used continues to be blocked.
# Without the (2), the fix would be "desligar o hook" and half (1) would be green on its own.
#
# Here is the PRODUCTION PATH, not index staging: `git merge` actually
# calls `pre-merge-commit`, which runs the SAME dispatcher as the commit
# (#1225 route). Measured in 04/10/2026 on origin/main@711bd2705 — with the
# guards from BEFORE #374 the two cases below are red (sabotage:
# `loop/hooks/check-migration-triple.sh` without the filter by `origin/main`,
# and `freeze-invariants.sh` from before 5eda2d033, today `guard-invariants.sh`).
printf '\ncheck-migration-triple.sh — o merge da main, criterio da #374 (as duas metades)\n'
principal_mig="$TMP/principal_mig"; mkdir -p "$principal_mig/supabase/migrations" "$principal_mig/scripts"
git -C "$principal_mig" init -q -b main
cp "$RAIZ/scripts/migration-populacao.sh" "$principal_mig/scripts/"
printf -- '-- baseline\n' > "$principal_mig/supabase/baseline.sql"
printf '| base |\n' > "$principal_mig/supabase/migrations/MANIFEST.md"
printf 'select 1;\n' > "$principal_mig/supabase/migrations/20260801000000_0410_da_main.sql"
commitar "$principal_mig" "base com a 0410"
BASE_MIG=$(git -C "$principal_mig" rev-parse HEAD)
# a COLLEAGUE branch that already has ANOTHER file with the SAME NNNN 0500 — this is the scenario in
# which the filter by `origin/main` is what separates "veio da main" from a real collision (without
# the filter, the merge accuses the owner; with it, only what the main doesn't have leaves the account).
git -C "$principal_mig" checkout -q -b colega
printf 'select 1;\n' > "$principal_mig/supabase/migrations/20260802000000_0500_do_colega.sql"
printf -- '-- apendice do colega\n' >> "$principal_mig/supabase/baseline.sql"
printf '| `20260802000000_0500_do_colega.sql` |\n' >> "$principal_mig/supabase/migrations/MANIFEST.md"
commitar "$principal_mig" "o colega publica outro arquivo com NNNN 0500"
git -C "$principal_mig" checkout -q main
# the main ANDA and publishes the 0500 with the entire triple
printf 'select 1;\n' > "$principal_mig/supabase/migrations/20260803000000_0500_da_main.sql"
printf -- '-- apendice 0500\n' >> "$principal_mig/supabase/baseline.sql"
printf '| `20260803000000_0500_da_main.sql` |\n' >> "$principal_mig/supabase/migrations/MANIFEST.md"
commitar "$principal_mig" "a main publica a 0500"

# (1) the branch merges into main: the dispatcher runs and CANNOT recognize what came from there
mm="$TMP/mm"; preparar "$mm" "$principal_mig" "$BASE_MIG"
# `preparar` copies `*.sh` + `pre-commit`; the MERGE ROUTE is `pre-merge-commit`
# (#1225) and without it git calls no hook — the case would pass without measuring anything.
cp "$HOOKS_ORIGEM/pre-merge-commit" "$mm/loop/hooks/" && chmod +x "$mm/loop/hooks/pre-merge-commit"
assert_exit "$(test -x "$mm/loop/hooks/pre-merge-commit" && echo 0 || echo 1)" 0 "MIG-MERGE: premissa — a rota do merge está ARMADA no fixture"
saida_merge=$( cd "$mm" && git merge --no-edit origin/main 2>&1 ); rc_merge=$?
assert_exit "$rc_merge" 0 "MIG-MERGE: git merge origin/main trazendo a 0500 da main NÃO é bloqueado"
assert_exit "$(git -C "$mm" rev-list --parents -n1 HEAD 2>/dev/null | wc -w | tr -d ' ')" 3 "MIG-MERGE: e o commit é um MERGE de verdade (2 pais)"
assert_contains "$(git -C "$mm" ls-tree -r --name-only HEAD -- supabase/migrations)" "20260803000000_0500_da_main.sql" "MIG-MERGE: e a migration da main chegou ao HEAD"
assert_contains "$saida_merge" "Merge made by" "MIG-MERGE: e a saída é a de um merge concluído (não uma recusa do hook)"

# (2) in the SAME file: whoever CREATES the number already used remains blocked, along the production path
mm2="$TMP/mm2"; preparar "$mm2" "$principal_mig" "$BASE_MIG"
tripla "$mm2" 20260804000000_0500_a_minha.sql
r=$(commitar_pelo_dispatcher "$mm2" "crio a 0500 de novo")
assert_exit "$(exit_de "$r")" 1 "MIG-CRIA: criar migration com NNNN=0500 já usado segue BLOQUEADO"
assert_contains "$(saida_de "$r")" "sequência NNNN=0500" "MIG-CRIA: e a mensagem nomeia a sequência acusada"

# ── check-migration-triple.sh · LARGE population ends (both hooks) ─────────
# Measured in 29/09/2026 on the maintainer's clone: ~5.788 someone else's refs → ~1,29 M
# lines (~112 MB) of population, and the hook did not end in 45 min. The reason was the
# empty `${populacao// /}`: bash pattern substitution is quadratic in size
# string (measured here: 25 thousand lines → 18 s in that line only; 100 thousand →
# ~400 s the hook). The population now lives in a FILE and grep reads the file. The
# fixture has ~300 thousand lines (500 migrations × 600 refs for the same commit —
# `pop_migrations` emits one line per ref) and the LIMIT is loose for a slow machine:
# the hook before breaks any reasonable limit here, the one now takes ~1 s. The
# fixture was sized for the old overflow ALSO in locale C (empty LANG), where it ends
# in ~10 s with 100 thousand lines and the case would pass without watching; in UTF-8
# the old one is much slower. BOTH hooks run: the contributor's hook had the same line.
printf '\ncheck-migration-triple.sh — população grande termina (mantenedor e contribuidor)\n'
LIMITE_S=30
rodar_com_limite() { # $1 = clone, $2 = hook path relative to clone
  local d=$1 h=$2 pid t=0 rc out="$TMP/saida-com-limite"
  ( cd "$d" && exec bash "$h" ) >"$out" 2>&1 & pid=$!
  while kill -0 "$pid" 2>/dev/null && [ "$t" -lt "$LIMITE_S" ]; do sleep 1; t=$((t+1)); done
  if kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
    printf 'não terminou em %ss\n__EXIT__estourou\n' "$LIMITE_S"; return
  fi
  wait "$pid"; rc=$?
  printf '%s\n__EXIT__%s\n' "$(cat "$out")" "$rc"
}
g="$TMP/mig-grande"; mkdir -p "$g/supabase/migrations" "$g/scripts" "$g/loop/hooks" "$g/contrib"
git -C "$g" init -q -b main
cp "$RAIZ/scripts/migration-populacao.sh" "$g/scripts/"
cp "$HOOKS_ORIGEM/check-migration-triple.sh" "$g/loop/hooks/"
cp "$RAIZ/.agents/skills/deskcomm-contribuir/scripts/hooks/check-migration-triple.sh" "$g/contrib/"
printf -- '-- baseline\n' > "$g/supabase/baseline.sql"
printf '| base |\n' > "$g/supabase/migrations/MANIFEST.md"
commitar "$g" "base"
git -C "$g" checkout -q -b outra
for i in $(seq 1 500); do : > "$g/supabase/migrations/$(printf '2026010100%04d_%04d_m.sql' "$i" "$i")"; done
commitar "$g" "500 migrations"
c_outra=$(git -C "$g" rev-parse HEAD)
git -C "$g" checkout -q main
seq 1 600 | awk -v c="$c_outra" '{ printf "create refs/heads/r%05d %s\n", $1, c }' | git -C "$g" update-ref --stdin
linhas=$( cd "$g" && bash -c '. scripts/migration-populacao.sh; pop_migrations $(pop_refs_de_outrem "") HEAD | wc -l' | tr -d ' ')
if [ "${linhas:-0}" -ge 300000 ]; then ok "MIG-GRANDE: a população do fixture tem $linhas linhas (premissa do volume)"
else falha "MIG-GRANDE: população >= 300000 linhas" "veio ${linhas:-nada} — o caso não estressa o hook"; fi
tripla "$g" 20990101000000_9999_livre.sql
for h in loop/hooks/check-migration-triple.sh contrib/check-migration-triple.sh; do
  r=$(rodar_com_limite "$g" "$h")
  assert_exit "$(exit_de "$r")" 0 "MIG-GRANDE ($h): número livre passa em menos de ${LIMITE_S}s"
done
git -C "$g" rm -q --cached supabase/migrations/20990101000000_9999_livre.sql
rm -f "$g/supabase/migrations/20990101000000_9999_livre.sql"
tripla "$g" 20990101000001_0001_colide.sql
for h in loop/hooks/check-migration-triple.sh contrib/check-migration-triple.sh; do
  r=$(rodar_com_limite "$g" "$h")
  assert_exit "$(exit_de "$r")" 1 "MIG-GRANDE ($h): NNNN tomado segue BLOQUEADO em menos de ${LIMITE_S}s"
  assert_contains "$(saida_de "$r")" "r00200(20260101000001_0001_m.sql)" "MIG-GRANDE ($h): e o dono é nomeado"
  assert_contains "$(saida_de "$r")" "próximo livre 0501" "MIG-GRANDE ($h): e a dica mede o teto da MESMA população"
done

printf '\nhooks-nao-acusam-a-main: %s casos, %s falha(s)\n' "$casos" "$falhas"
[ "$falhas" -eq 0 ] || exit 1
