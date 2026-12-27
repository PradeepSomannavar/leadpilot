#!/usr/bin/env bash
# The `.env.e2e` points to the Postgres of the STANDING stack — proof of the door.
#
#   bash tests/shell/env-e2e-stack-entry-point.test.sh
#
# ── WHY THIS FILE EXISTS ─────────────────────── ───────────────────────
# `scripts/generate-e2e-env.sh` wrote
# `SUPABASE_DB_URL=…@127.0.0.1:54322/postgres` with the default port LITERAL. With
# two local stacks on the same host (each checkout has its own `project_id`, and
# therefore its own range of ports — #1091 reproduces with the database in 55312), the
# `.env.e2e` of one session sent the seeds that opened a DIRECT connection to the
# database of the other. There is no error: the connection is valid, the schema is the
# same, the suite turns green, and the test data from one session appears in the other.
# It's the same family as the production `.env.local` that the generator exists to stop.
#
# ── WHAT IS UNDER TEST ────────────────────────── ──────────────────────────
#   1. POSITIVE CONTROL (the issue's request): with a stack out of doors
#      By default, the recorded `SUPABASE_DB_URL` follows
#      the port that the `supabase status -o env` responded to;
#   2. LITERAL RETURN CONTROL: the same run cannot leave the default port
#      appear in the file — if someone
#      reintroduces the literal, 1 and 2 turn red;
#   3. stack on standard ports continues to work: the value comes from the status, and
#      not from a "qualquer coisa menos a porta padrão";
#   4. without `DB_URL` in the stack response, the generator REFUSES (exit 1) instead of
#      kick the default door — the silent failure mode is the expensive one.
#
# You don't need Docker, real Supabase or a network: PATH's `supabase` is a double
# that only responds to `status` and `status -o env`, and the generator runs on a
# temporary directory (it does `cd "$(dirname "$0")/.."`).
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GERADOR_REAL="$RAIZ/scripts/generate-e2e-env.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

falhas=0
casos=0

ok()   { printf '  ok     %s\n' "$1"; }
falha(){ printf '  FALHA  %s\n' "$1"; falhas=$((falhas + 1)); }

# Assemble the case directory with the REAL generator and a stunt
# `supabase`. usage: prepare <case> <line…> (lines are `status -o env`'s answer)
preparar() {
  local caso="$1"; shift
  mkdir -p "$TMP/$caso/bin" "$TMP/$caso/scripts"
  cp "$GERADOR_REAL" "$TMP/$caso/scripts/generate-e2e-env.sh"
  {
    echo '#!/usr/bin/env bash'
    echo 'set -eu'
    echo 'if [ "$*" = "status" ]; then exit 0; fi'
    echo 'if [ "$*" = "status -o env" ]; then'
    echo "cat <<'FIM'"
    local linha
    for linha in "$@"; do printf '%s\n' "$linha"; done
    echo 'FIM'
    echo 'exit 0'
    echo 'fi'
    echo 'exit 2'
  } > "$TMP/$caso/bin/supabase"
  chmod +x "$TMP/$caso/bin/supabase"
  # Cipher keys ready: the generator only regenerates them when
  # they are missing, so the proof does not depend on `openssl`.
  local chave="chave-de-teste-com-mais-de-44-caracteres-000000000000"
  printf 'CPF_ENCRYPTION_KEY=%s\nWAHA_BYO_ENCRYPTION_KEY=%s\nAI_CRED_AES_KEY=%s\n' \
    "$chave" "$chave" "$chave" > "$TMP/$caso/.env.e2e"
}

# usage: run <case> → OUTPUT receives stdout+stderr and RC the exit code
rodar() {
  SAIDA="$(cd "$TMP/$1" && PATH="$TMP/$1/bin:$PATH" bash scripts/generate-e2e-env.sh 2>&1)"
  RC=$?
}

contem()     { grep -qF -- "$2" "$1"; }
nao_contem() { ! grep -qF -- "$2" "$1"; }

# ── 1 and 2. Stack outside standard ports: this is the #1091 scenario ────────────────
casos=$((casos + 1))
printf 'caso 1: o stack está com o banco em 55312 — o .env.e2e tem que acompanhar\n'
preparar fora \
  'API_URL="http://127.0.0.1:55321"' \
  'ANON_KEY="anon-sintetico"' \
  'SERVICE_ROLE_KEY="service-sintetico"' \
  'DB_URL="postgresql://postgres:senha-do-stack@127.0.0.1:55312/postgres"'
rodar fora
if [ "$RC" -eq 0 ]; then
  ok "o gerador saiu 0"
else
  falha "esperava rc 0, veio $RC — saída: $SAIDA"
fi
if contem "$TMP/fora/.env.e2e" 'SUPABASE_DB_URL=postgresql://postgres:senha-do-stack@127.0.0.1:55312/postgres'; then
  ok "SUPABASE_DB_URL seguiu a porta do stack (55312)"
else
  falha "SUPABASE_DB_URL não acompanhou o stack — arquivo: $(grep -n '^SUPABASE_DB_URL=' "$TMP/fora/.env.e2e" || echo 'sem a linha')"
fi
if nao_contem "$TMP/fora/.env.e2e" '54322'; then
  ok "nenhuma porta padrão sobrou no arquivo (a volta do literal reprova aqui)"
else
  falha "o arquivo voltou a trazer a porta padrão: $(grep -n '54322' "$TMP/fora/.env.e2e")"
fi
case "$SAIDA" in
  *55312*) ok "o recado final diz em qual Postgres os seeds escrevem" ;;
  *)       falha "o recado final não diz onde os seeds escrevem — saída: $SAIDA" ;;
esac

# ── 3. Stack on standard ports continues to work ─────────────────────────
casos=$((casos + 1))
printf 'caso 2: o stack está nas portas padrão — o .env.e2e segue o status\n'
preparar padrao \
  'API_URL="http://127.0.0.1:54321"' \
  'ANON_KEY="anon-sintetico"' \
  'SERVICE_ROLE_KEY="service-sintetico"' \
  'DB_URL="postgresql://postgres:senha-do-stack@127.0.0.1:54322/postgres"'
rodar padrao
if [ "$RC" -eq 0 ]; then
  ok "o gerador saiu 0"
else
  falha "esperava rc 0, veio $RC — saída: $SAIDA"
fi
if contem "$TMP/padrao/.env.e2e" 'SUPABASE_DB_URL=postgresql://postgres:senha-do-stack@127.0.0.1:54322/postgres'; then
  ok "SUPABASE_DB_URL veio do status, não de um 'tudo menos a porta padrão'"
else
  falha "SUPABASE_DB_URL não bateu com o status — arquivo: $(grep -n '^SUPABASE_DB_URL=' "$TMP/padrao/.env.e2e" || echo 'sem a linha')"
fi

# ── 4. Without DB_URL in status, refuse — never the standard door kick ─────────
casos=$((casos + 1))
printf 'caso 3: o stack não diz a DB_URL — o gerador tem que recusar\n'
preparar sem-dburl \
  'API_URL="http://127.0.0.1:54321"' \
  'ANON_KEY="anon-sintetico"' \
  'SERVICE_ROLE_KEY="service-sintetico"'
rodar sem-dburl
if [ "$RC" -eq 1 ]; then
  ok "recusou com exit 1"
else
  falha "esperava rc 1, veio $RC — saída: $SAIDA"
fi
if nao_contem "$TMP/sem-dburl/.env.e2e" 'SUPABASE_DB_URL'; then
  ok "não gravou nenhuma DB_URL (nem a padrão)"
else
  falha "gravou uma DB_URL sem o stack informar: $(grep -n '^SUPABASE_DB_URL=' "$TMP/sem-dburl/.env.e2e")"
fi
case "$SAIDA" in
  *DB_URL*) ok "a recusa explica que faltou a DB_URL" ;;
  *)        falha "a recusa não diz o motivo — saída: $SAIDA" ;;
esac

printf '\n%s caso(s), %s falha(s)\n' "$casos" "$falhas"
if [ "$falhas" -ne 0 ]; then
  echo "==> O .env.e2e não está seguindo o stack de pé (issue #1091)."
  exit 1
fi
echo "==> O .env.e2e aponta para o Postgres do stack que está de pé."
