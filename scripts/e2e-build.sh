#!/usr/bin/env bash
#
# `next build` with the E2E (Supabase LOCAL) environment.
#
# ═══ WHY NOT `node --env-file=.env.e2e next build` ═══
#
# Measured: build fails with
#   ERR_WORKER_INVALID_EXEC_ARGV: --env-file= is not allowed in
# NODE_OPTIONS. `next build` creates Workers, and Node refuses
# to propagate `--env-file` to them. Exporting from the shell
# works because real environment variables are inherited by
# Workers and take precedence over `.env*` files loaded by
# Next (preventing production-pointing `.env.local` from winning).
#
# ═══ WHY BUILD NEEDS THIS AND NOT JUST START ═══
#
# The three `NEXT_PUBLIC_*` are built into the BUNDLE here. Building with
# `.env.local` and then changing the env only in `next start` would leave the
# production URL within JavaScript that runs in the browser: the server
# would talk to the local database and the client to the cloud, in the same test.
set -euo pipefail

cd "$(dirname "$0")/.."

# ═══ THE INSTRUMENT, BEFORE THE WORK ═══
#
# Same class as `scripts/test-db.sh` (issue #1351): the binary that does the
# work may not be installed, and the script only discovers this at the time of
# the call — AFTER having already announced `==> Buildando contra ...` —, with
# the generic `pnpm` error in place of a sentence that says which binary is missing.
#
# The guard looks at the FILE, not the PATH: measured, `pnpm exec` resolves
# `node_modules/.bin` alone (it leaves 0 even with `node_modules/.bin` outside
# the PATH), so a `command -v next` would refuse a call that would work. It
# doesn't install anything or change the PATH: REFUSE, naming the missing binary.
if [ ! -x node_modules/.bin/next ]; then
  echo "ERRO: \`next\` não está instalado (falta node_modules/.bin/next) — o build do E2E não rodaria." >&2
  echo "      Rode \`pnpm install\` e chame este script de novo." >&2
  echo "      Você chamou: $0 $*" >&2
  exit 1
fi

if [ ! -f .env.e2e ]; then
  echo "==> .env.e2e não existe. Rode 'pnpm e2e:env' (precisa do Supabase local de pé)." >&2
  exit 1
fi

# `set -a` exports everything assigned up to `set +a`.
set -a
# shellcheck disable=SC1091
. ./.env.e2e
set +a

echo "==> Buildando contra ${NEXT_PUBLIC_SUPABASE_URL}"
pnpm exec next build

# PROOF, not guesswork: if the production URL survived in
# any bundle artifact, `.env.local` won and the test
# would talk to the cloud in half the client. Failing here
# is cheap; find out after writing to the real database, no.
#
# The host comes from .env.local ITSELF, so the guard
# still applies if someone points that file to another project.
if [ -f .env.local ]; then
  HOST_PROD="$(grep -E '^NEXT_PUBLIC_SUPABASE_URL=' .env.local | cut -d= -f2- | sed -E 's#https?://##; s#/.*##' || true)"
  if [ -n "$HOST_PROD" ] && [ "$HOST_PROD" != "127.0.0.1:54321" ]; then
    if grep -rqF "$HOST_PROD" .next/static 2>/dev/null; then
      echo "==> FALHOU: o bundle do browser contém o host de produção ($HOST_PROD)." >&2
      echo "    O build pegou o .env.local. NÃO rode a suíte — ela escreveria em produção." >&2
      exit 1
    fi
    echo "==> OK: o host de produção ($HOST_PROD) não aparece no bundle do browser."
  fi
fi

# POSITIVE control of the same grep: if the local URL did not also appear, the "não
# achei produção" above would be worthless — it would be a grep that finds nothing.
HOST_LOCAL="$(printf '%s' "$NEXT_PUBLIC_SUPABASE_URL" | sed -E 's#https?://##; s#/.*##')"
if grep -rqF "$HOST_LOCAL" .next/static 2>/dev/null; then
  echo "==> OK (controle): o host local ($HOST_LOCAL) ESTÁ no bundle — o grep está vivo."
else
  echo "==> FALHOU (controle): o host local não aparece no bundle." >&2
  echo "    Sem isto, a ausência de produção acima não prova nada." >&2
  exit 1
fi
