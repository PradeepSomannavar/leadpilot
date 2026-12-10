#!/usr/bin/env bash
# Proof of custody of `scripts/smoke-llm.sh` refusing
# when `tsx` is not installed in `node_modules/.bin`.
#
#   bash tests/shell/smoke-llm-rejection-without-tsx.test.sh
#
# ## The defect it kills, measured in 2026-09-20
#
# The script uploads an ephemeral Postgres, waits for it to be ready,
# applies prelude and baseline — and only then calls `pnpm exec tsx
# scripts/smoke-llm.ts`. Measured with the instrument outside the PATH, the
# first thing that appears is `==> subindo pgvector/pgvector:pg15 ...` and the
# end is `<script>: line 21: docker: command not found`, with **exit 127**:
# the green advertisement remains on the screen and what came after it did not
# run. It's the "instrumento ausente não se anuncia" class — the `docker` is
# just the instrument closest to the door, and the `tsx` is three steps beyond it.
#
# ## What is under test
#
#   1. without `node_modules/.bin/tsx`, the script REFUSES (exit 1) and refuses BEFORE
#      anunciar o container;
#   2. the message names the missing binary and tells it what to do (`pnpm install`);
#   3. POSITIVE CONTROL: With a `tsx` in place, the guard will NOT fire — without this
#      case, a guard who refused would always pass the 1 case and break the CI.
#
# The copy runs in a fake directory and with a fake `docker` that fails immediately: this way
# the test measures the guard without uploading the container and without talking to the model.
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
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

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/scripts"
cp "$RAIZ/scripts/smoke-llm.sh" "$tmp/scripts/"

echo "== 1/3 · sem tsx instalado, recusa antes do container"
saida="$(env -i PATH="/usr/bin:/bin" HOME="$tmp" ANTHROPIC_API_KEY=chave-de-mentira bash "$tmp/scripts/smoke-llm.sh" 2>&1 || true)"
codigo="$(env -i PATH="/usr/bin:/bin" HOME="$tmp" ANTHROPIC_API_KEY=chave-de-mentira bash "$tmp/scripts/smoke-llm.sh" >/dev/null 2>&1; echo $?)"
checar "recusa com exit 1" "1" "$codigo"
# The guard phrase, not the loose word "tsx": the raw 127 would also mention the
# name of the binary, so looking for the name alone does not distinguish the two worlds.
case "$saida" in
  *"node_modules/.bin/tsx"*) echo "  ok: a mensagem nomeia o binário ausente";;
  *) echo "  FALHOU: a mensagem não nomeia o binário — saída: $saida" >&2; falhas=$((falhas + 1));;
esac
case "$saida" in
  *"==>"*) echo "  FALHOU: anunciou o container antes de recusar" >&2; falhas=$((falhas + 1));;
  *) echo "  ok: recusou antes de qualquer anúncio do container";;
esac

echo "== 2/3 · a mensagem manda rodar \`pnpm install\`"
case "$saida" in
  *"pnpm install"*) echo "  ok: aponta o comando certo";;
  *) echo "  FALHOU: não aponta \`pnpm install\` — saída: $saida" >&2; falhas=$((falhas + 1));;
esac

echo "== 3/3 · CONTROLE POSITIVO: com tsx no lugar, a guarda NÃO dispara"
# `docker` fake, ahead in the PATH: on a machine
# WITH real Docker, the script would upload the
# container and call the model — the test does neither.
mkdir -p "$tmp/bin" "$tmp/node_modules/.bin"
printf '#!/bin/sh\n# docker de mentira: falha na hora.\nexit 1\n' > "$tmp/bin/docker"
chmod +x "$tmp/bin/docker"
printf '#!/bin/sh\nexit 0\n' > "$tmp/node_modules/.bin/tsx"
chmod +x "$tmp/node_modules/.bin/tsx"
saida_ok="$(env -i PATH="$tmp/bin:/usr/bin:/bin" HOME="$tmp" ANTHROPIC_API_KEY=chave-de-mentira bash "$tmp/scripts/smoke-llm.sh" 2>&1 || true)"
case "$saida_ok" in
  *"node_modules/.bin/tsx"*)
    echo "  FALHOU: a guarda disparou COM o tsx no lugar — ela reprovaria o CI" >&2
    falhas=$((falhas + 1));;
  *) echo "  ok: passou da guarda";;
esac
# "Passou da guarda" is only valid if the script REACHES the
# next step: the container's announcement comes before `docker`'s
# call, so it appears in any world in which the guard missed it.
case "$saida_ok" in
  *"==> subindo"*) echo "  ok: chegou ao passo do container (o que vem depois é outro assunto)";;
  *) echo "  FALHOU: não chegou ao passo do container — saída: $saida_ok" >&2; falhas=$((falhas + 1));;
esac

if [ "$falhas" -ne 0 ]; then
  echo "FALHAS: $falhas" >&2
  exit 1
fi
echo "TODOS OS CASOS OK"
