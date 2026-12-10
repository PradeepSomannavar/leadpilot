#!/usr/bin/env bash
# Proof of custody of `scripts/e2e-build.sh` refusing
# when `next` is not installed in `node_modules/.bin`.
#
#   bash tests/shell/e2e-build-rejection-without-next.test.sh
#
# ## The defect that kills
#
# `bash scripts/e2e-build.sh` called `pnpm exec next build` straight up.
# Without the binary installed, the line only crashed at the time of the call —
# AFTER the script had already announced `==> Buildando contra ...` —, and what
# appeared was the generic `pnpm` error, not a sentence saying which binary was
# missing. It's the same class as `scripts/test-db.sh`: the missing instrument
# doesn't announce itself, and the one on the screen before it seems to have worked.
#
# ## What is under test
#
#   1. without `node_modules/.bin/next`, the script REFUSES (exit 1) and refuses BEFORE
#      anunciar o preparo (`==>`);
#   2. the message names the missing binary and tells it what to do (`pnpm install`);
#   3. POSITIVE CONTROL: With a `next` in place, the guard will NOT fire — without this
#      case, a guard who refused would always pass the 1 case and break the CI.
#
# The copy runs in a fake directory: it's the way to measure "sem o
# binário" without touching the `node_modules` of the person running the test.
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
cp "$RAIZ/scripts/e2e-build.sh" "$tmp/scripts/"
# `.env.e2e` exists so that 1 cannot be
# confused: what is missing there is just the binary.
printf 'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\nNEXT_PUBLIC_SUPABASE_ANON_KEY=probe\n' > "$tmp/.env.e2e"

echo "== 1/3 · sem next instalado, recusa antes de anunciar o build"
saida="$(env -i PATH="/usr/bin:/bin" HOME="$tmp" bash "$tmp/scripts/e2e-build.sh" 2>&1 || true)"
codigo="$(env -i PATH="/usr/bin:/bin" HOME="$tmp" bash "$tmp/scripts/e2e-build.sh" >/dev/null 2>&1; echo $?)"
checar "recusa com exit 1" "1" "$codigo"
# The guard phrase, not the loose word "next": the `pnpm` error without the binary
# also mentions "next", so looking just for the name does not distinguish the two worlds.
case "$saida" in
  *"node_modules/.bin/next"*) echo "  ok: a mensagem nomeia o binário ausente";;
  *) echo "  FALHOU: a mensagem não nomeia o binário — saída: $saida" >&2; falhas=$((falhas + 1));;
esac
case "$saida" in
  *"==>"*) echo "  FALHOU: anunciou o preparo antes de recusar" >&2; falhas=$((falhas + 1));;
  *) echo "  ok: recusou antes de qualquer anúncio do preparo";;
esac

echo "== 2/3 · a mensagem manda rodar \`pnpm install\`"
case "$saida" in
  *"pnpm install"*) echo "  ok: aponta o comando certo";;
  *) echo "  FALHOU: não aponta \`pnpm install\` — saída: $saida" >&2; falhas=$((falhas + 1));;
esac

echo "== 3/3 · CONTROLE POSITIVO: com next no lugar, a guarda NÃO dispara"
mkdir -p "$tmp/node_modules/.bin"
printf '#!/bin/sh\nexit 0\n' > "$tmp/node_modules/.bin/next"
chmod +x "$tmp/node_modules/.bin/next"
saida_ok="$(env -i PATH="/usr/bin:/bin" HOME="$tmp" bash "$tmp/scripts/e2e-build.sh" 2>&1 || true)"
case "$saida_ok" in
  *"node_modules/.bin/next"*)
    echo "  FALHOU: a guarda disparou COM o next no lugar — ela reprovaria o CI" >&2
    falhas=$((falhas + 1));;
  *) echo "  ok: passou da guarda";;
esac
# "Passou da guarda" is only valid if the script REACHED the
# next step: the build announcement comes before the binary
# call, so it appears in any world where the guard missed it.
case "$saida_ok" in
  *"==> Buildando contra"*) echo "  ok: chegou ao passo do build (o que vem depois é outro assunto)";;
  *) echo "  FALHOU: não chegou ao passo do build — saída: $saida_ok" >&2; falhas=$((falhas + 1));;
esac

if [ "$falhas" -ne 0 ]; then
  echo "FALHAS: $falhas" >&2
  exit 1
fi
echo "TODOS OS CASOS OK"
