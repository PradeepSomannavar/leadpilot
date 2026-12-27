#!/usr/bin/env bash
# Proof of custody of `scripts/test-db.sh` refusing when `vitest` is not in the PATH.
#
#   bash tests/shell/test-db-rejection-without-vitest.test.sh
#
# ## The defect it kills, measured in 2026-09-20
#
# `bash scripts/test-db.sh <arquivo>` (instead of `pnpm test:db <arquivo>`) exited
# with **exit 127** and a log that looked like success: the container went up, the
# baseline applied to install AND update, the output filled with ✓, and the only
# red line was `vitest: comando não encontrado`, lost in the middle. Anyone looking
# for `Tests N failed` on the footer couldn't find it — because the suite NEVER RUN.
#
# It is the class "instrumento quebrado devolve zero": the absence of the
# instrument looks like "rodou e passou". While it existed, any
# invariant measurement made through this path could be false without any signal.
#
# ## What is under test
#
#   1. without `vitest` in the PATH, the script REFUSES (exit ≠ 0) — and refuses BEFORE going up
#      container, which is what makes the refusal cost milliseconds;
#   2. the message tells you what to do (`pnpm test:db`), not just that something was missing;
#   3. POSITIVE CONTROL: with a `vitest` in the PATH the guard will NOT fire — without this case,
#      a guard who refused would always pass the 1 case and break the entire IC.
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="$RAIZ/scripts/test-db.sh"
falhas=0

checar() {
  local nome="$1" esperado="$2" obtido="$3"
  if [ "$esperado" = "$obtido" ]; then
    echo "  ok: $nome"
  else
    echo "  FALHOU: $nome — esperado '$esperado', obtido '$obtido'" >&2
    falhas=$((falhas + 1))
  fi
}

echo "== 1/3 · sem vitest no PATH, recusa e não sobe container"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# Minimum PATH, no `node_modules/.bin`. `docker` is also left out: if the
# guard let it pass, the script would die for another reason — and the case
# would lose the ability to distinguish "recusou" from "tentou e quebrou".
saida="$(env -i PATH="/usr/bin:/bin" HOME="$tmp" bash "$SCRIPT" tests/invariants/qualquer.test.ts 2>&1 || true)"
codigo="$(env -i PATH="/usr/bin:/bin" HOME="$tmp" bash "$SCRIPT" tests/invariants/qualquer.test.ts >/dev/null 2>&1; echo $?)"
checar "recusa com exit 1" "1" "$codigo"
# ⚠️ THIS CASE WAS ALREADY WEAK, and the sabotage showed: just looking for the word
# "vitest" passed WITH and WITHOUT the guard, because the real error of 127 (`vitest:
# comando não encontrado`) also contains it. A control that does not distinguish
# between the two worlds does not measure anything. Now he looks for the guard's PHRASE.
case "$saida" in
  *"a suíte de invariantes não rodaria"*)
    echo "  ok: a mensagem é a da guarda, não o 127 cru";;
  *) echo "  FALHOU: não achei a frase da guarda — saída: $saida" >&2; falhas=$((falhas + 1));;
esac
case "$saida" in
  *"não está no PATH"*|*"nao esta no PATH"*) echo "  ok: a mensagem diz que é PATH, não schema";;
  *) echo "  FALHOU: a mensagem não explica a causa — saída: $saida" >&2; falhas=$((falhas + 1));;
esac
# Refused BEFORE the container: nothing `==>` from the preparation appeared.
case "$saida" in
  *"==>"*) echo "  FALHOU: chegou a executar passos do preparo antes de recusar" >&2; falhas=$((falhas + 1));;
  *) echo "  ok: recusou antes de qualquer passo do preparo";;
esac

echo "== 2/3 · a mensagem manda usar \`pnpm test:db\`"
case "$saida" in
  *"pnpm test:db"*) echo "  ok: aponta o comando certo";;
  *) echo "  FALHOU: não aponta \`pnpm test:db\` — saída: $saida" >&2; falhas=$((falhas + 1));;
esac

echo "== 3/3 · CONTROLE POSITIVO: com vitest no PATH a guarda NÃO dispara"
# A fake `vitest`, just for the guard to find. The script moves forward and
# dies later, in the absent Docker — and that's exactly what you want to see:
# the guard let it go, so the refusal of the 1 case was hers and not anything else.
mkdir -p "$tmp/bin"
printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/vitest"
chmod +x "$tmp/bin/vitest"
saida_ok="$(env -i PATH="$tmp/bin:/usr/bin:/bin" HOME="$tmp" bash "$SCRIPT" tests/invariants/qualquer.test.ts 2>&1 || true)"
case "$saida_ok" in
  *"não está no PATH"*|*"nao esta no PATH"*)
    echo "  FALHOU: a guarda disparou COM vitest no PATH — ela reprovaria o CI" >&2
    falhas=$((falhas + 1));;
  *) echo "  ok: passou da guarda (o que vem depois é outro assunto)";;
esac

if [ "$falhas" -ne 0 ]; then
  echo "FALHAS: $falhas" >&2
  exit 1
fi
echo "TODOS OS CASOS OK"
