#!/usr/bin/env bash
# AI SDK major release/upgrade gate (hard rule 16): uploads an ephemeral Postgres
# (same recipe as test-db.sh: pgvector + prelude + baseline install) and runs
# scripts/smoke-llm.ts against the REAL MODEL. Requires ANTHROPIC_API_KEY in the env.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${SMOKE_DB_PORT:-54331}"
CONTAINER="deskcomm-smoke-db-$$"
IMAGE="pgvector/pgvector:pg15"

# ═══ THE INSTRUMENT, BEFORE THE CONTAINER ═══
#
# Same class as `scripts/test-db.sh` (issue #1351): `tsx` is only called
# at the end, after the container rises, the prelude and the baseline —
# measured, the script announces `==> subindo pgvector/pgvector:pg15 ...`
# and dies later with exit 127. The ad remains on the screen and what
# came after it did not run. Returning this only at the time of the call
# costs a container cycle to find out what the first line could already say.
#
# The guard looks at the FILE, not the PATH: measured, `pnpm exec` resolves
# `node_modules/.bin` alone (it leaves 0 even with `node_modules/.bin`
# outside the PATH), so a `command -v tsx` would refuse a call that would work.
if [ ! -x "$ROOT/node_modules/.bin/tsx" ]; then
  echo "ERRO: \`tsx\` não está instalado (falta node_modules/.bin/tsx) — o smoke não rodaria." >&2
  echo "      Rode \`pnpm install\` e chame este script de novo." >&2
  echo "      Você chamou: $0 $*" >&2
  exit 1
fi

[ -n "${ANTHROPIC_API_KEY:-}" ] || { echo "FATAL: exporte ANTHROPIC_API_KEY (o smoke usa o modelo real)" >&2; exit 1; }

# `-v`: The image declares `VOLUME /var/lib/postgresql/data`, so
# without it each round leaves an anonymous volume behind. Same defect
# as `test-db.sh`, same image — see the comment there for the measurement.
cleanup() { docker rm -fv "$CONTAINER" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "==> subindo $IMAGE como $CONTAINER (porta $PORT)"
docker run -d --rm --name "$CONTAINER" \
  -p "127.0.0.1:${PORT}:5432" \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=postgres "$IMAGE" >/dev/null

ready=0
for _ in $(seq 1 60); do
  docker exec "$CONTAINER" psql -h 127.0.0.1 -U postgres -d postgres -c "select 1" >/dev/null 2>&1 && { ready=1; break; }
  sleep 1
done
[ "$ready" = 1 ] || { echo "FATAL: postgres não ficou pronto em 60s" >&2; exit 1; }

echo "==> prelude + baseline (install, ON_ERROR_STOP=1)"
docker exec -i "$CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f - < "$ROOT/scripts/selfhost-prelude.sql"
docker exec -i "$CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f - < "$ROOT/supabase/baseline.sql"

echo "==> smoke contra o modelo real"
# lib/env (imported transitively by aes_gcm) validates APP vars that smoke
# doesn't use — placeholders are enough, none of that is called in the LLM path.
SMOKE_DB_URL="postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres" \
  NEXT_PUBLIC_SUPABASE_URL="${NEXT_PUBLIC_SUPABASE_URL:-https://placeholder.supabase.co}" \
  NEXT_PUBLIC_SUPABASE_ANON_KEY="${NEXT_PUBLIC_SUPABASE_ANON_KEY:-placeholder-anon}" \
  SUPABASE_SERVICE_ROLE_KEY="${SUPABASE_SERVICE_ROLE_KEY:-placeholder-service}" \
  pnpm exec tsx "$ROOT/scripts/smoke-llm.ts"
