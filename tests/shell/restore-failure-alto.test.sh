#!/usr/bin/env bash
# Proof of `restore.sh` in two banks (issue
# #2120, rewritten by maintainer's request in 03/10):
#
#   bash tests/shell/restore-failure-alto.test.sh
#
# The backup.sh dump comes WITHOUT --clean and brings the internal
# schemas (auth, storage, realtime, vault) and extensions like pg_net.
# That's why it screams "already exists" and "extension is not
# available" even in an EMPTY database — which was the measured problem:
# with `-v ON_ERROR_STOP=1 --single-transaction` the restore died in
# Supabase new, Postgres pure 17 and new database (rc=3, 0 tables), and
# without them, in the first two, the same dump came in with rc=0 and 110 tables.
#
# Two proofs, and they are the pair:
#
#  1. database that ALREADY has the schema → we stop BEFORE psql, with its own message,
#     and the restore psql is not even called (just checking the count).
#  2. empty seat (the case where the flags broke) → the test doubles makes the errors
#     real values from the dump, psql FOLLOWS because there is no
#     ON_ERROR_STOP, and the script exits 0 announcing the ✓ — with the
#     result check closing (the COPY counts from the dump beating, #2381:
#     the rewrite of 16/10 changed the verdict of the errors printed by
#     the check). It is this test that turns red back if the flags return.
#
# Nothing here touches the machine of whoever runs it: `docker` is a double that
# records what it received, and the dump is a fake .sql.gz with a CREATE TABLE inside.
set -uo pipefail
unset COMPOSE_PROJECT_NAME SINGLE_SERVER PSQL_DOCKER_NETWORK REVERSE_PROXY

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
KIT_DIR="$ROOT/hostgator-setup-kit"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILS=0
check() {  # check <description> <command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}
igual() { [ "$1" = "$2" ] || { printf '    esperado [%s], veio [%s]\n' "$2" "$1"; return 1; }; }
diferente() { [ "$1" != "$2" ] || { printf '    esperado diferente de [%s], veio [%s]\n' "$2" "$1"; return 1; }; }
contem() { grep -qF -- "$2" "$1" || { printf '    [%s] não está em %s\n' "$2" "$1"; return 1; }; }
nao_contem() { ! grep -qF -- "$2" "$1" || { printf '    [%s] apareceu em %s\n' "$2" "$1"; return 1; }; }

# ── docker's test double ───────────────────────────── ─────────────────────────────
# Two distinct functions, which is why it reproduces the measurement: a)
#   checking the count (query with pg_tables) returns how many tables the
#      fake database has in public — 118 if schema exists, 0 if it is empty; b)
#   the restore psql READS the dump on stdin and emits the errors that the
#      real dump gives also in an empty database (schema "auth" already exists,
#      extension "pg_net" is not available) plus the "already exists" of the
#      product table when the database already has it. Only then would
#      ON_ERROR_STOP=1 trigger rc=3 — the bug has returned, and the test has to catch it.
export DUBLE_LOG="$WORK/docker.log"
mkdir -p "$WORK/bin"
{
  printf '#!/usr/bin/env bash\nDUBLE_LOG=%q\n' "$DUBLE_LOG"
  cat <<'STUB'
printf '%s\n' "$*" >> "$DUBLE_LOG"
case " $* " in *" psql "*) ;; *) exit 0 ;; esac

# A CONFERÊNCIA do resultado (#2381, reescrita de 16/10): o restore.sh
# identifica as duas consultas dela por estes marcadores no SQL. Aqui o banco
# falso TEM a tabela do dump com as linhas que o COPY declara — é o restore
# que entrou mesmo, e a conferência fecha.
case " $* " in
  *"/*conf-tabelas*/"*) printf 'public.contacts\n'; exit 0 ;;
  *"/*conf-linhas*/"*)  printf 'public.contacts|1\n'; exit 0 ;;
esac

for a in "$@"; do
  case "$a" in
    *"pg_tables"*)
      # DUBLE_CONTAGEM (mesmo vazio) troca a resposta: a conexão "deu certo"
      # (rc 0), mas o que voltou não é um número.
      if [ -n "${DUBLE_CONTAGEM+x}" ]; then printf '%s' "$DUBLE_CONTAGEM"; exit 0; fi
      if [ "${DUBLE_BANCO_EXISTE:-0}" = "1" ]; then printf '118\n'; else printf '0\n'; fi
      exit 0 ;;
  esac
done

parar=0
for a in "$@"; do
  case "$a" in ON_ERROR_STOP=1|ON_ERROR_STOP=true) parar=1 ;; esac
done
# erros do dump real num banco recém-criado: eles existem mesmo com public
# vazio, porque auth/storage e pg_net já vêm no Supabase novo. É exatamente
# este o erro que ON_ERROR_STOP=1 convertia em rc=3 num banco vazio.
printf 'ERROR:  schema "auth" already exists\n' >&2
printf 'ERROR:  extension "pg_net" is not available\n' >&2
[ "$parar" = 1 ] && exit 3   # ON_ERROR_STOP: o dump real aborta aqui, em banco vazio
while IFS= read -r linha || [ -n "$linha" ]; do
  case "$linha" in
    "CREATE TABLE"*)
      [ "${DUBLE_BANCO_EXISTE:-0}" = "1" ] || continue
      printf 'ERROR:  relation "public.contacts" already exists\n' >&2
      [ "$parar" = 1 ] && exit 3   # ON_ERROR_STOP: o psql para no primeiro erro
      ;;
  esac
done
exit 0
STUB
} > "$WORK/bin/docker"
chmod +x "$WORK/bin/docker"
PATH="$WORK/bin:$PATH"

# ── False project with what restore.sh demands ───────────────────────────────
PROJ="$WORK/projeto"
mkdir -p "$PROJ/backups"
: > "$PROJ/docker-compose.prod.yml"
printf '%s\n' 'SUPABASE_DB_URL="postgresql://postgres:***@db.exemplo.supabase.co:5432/postgres"' \
  'NEXT_PUBLIC_SUPABASE_URL="https://exemplo.supabase.co"' > "$PROJ/.env"
# The dump without --clean: a CREATE TABLE which, in a populated database, is a
# "already exists", plus a COPY block — it is against this that the result check measures.
{ printf '%s\n' '-- dump do backup.sh (sem --clean)' \
  'CREATE TABLE public.contacts (' '  id uuid NOT NULL PRIMARY KEY' ');' \
  'COPY public.contacts (id) FROM stdin;' \
  '11111111-1111-1111-1111-111111111111' \
  '\.'; } \
  | gzip > "$PROJ/backups/db-20261002-030000.sql.gz"

rodar_restore() {  # rodar_restore <output-file> <DUBLE_BANCO_EXISTE> → rc
  local saida="$1" existe="${2:-0}" confirmacao="${3:-RESTAURAR}" rc=0
  ( cd "$PROJ" && printf '%s\n' "$confirmacao" \
      | DUBLE_BANCO_EXISTE="$existe" bash "$KIT_DIR/restore.sh" backups/db-20261002-030000.sql.gz \
    ) > "$saida" 2>&1 || rc=$?
  printf '%s' "$rc"
}

echo "banco que já tem o schema: paramos ANTES do psql com a mensagem certa (#2120):"
: > "$DUBLE_LOG"
RC_EXISTE="$(rodar_restore "$WORK/existe.txt" 1)"
check "sai com rc diferente de 0 (o die do script)" diferente "$RC_EXISTE" 0
check "diz que o banco já tem as tabelas do sistema" contem "$WORK/existe.txt" "already has the system's tables"
check "diz que nada foi alterado no banco" contem "$WORK/existe.txt" "nothing was changed"
check "não imprime '✓ banco restaurado'" nao_contem "$WORK/existe.txt" "✓ banco restaurado"
check "o psql do restore nem é chamado (só a checagem da contagem)" igual "$(grep -c 'psql' "$DUBLE_LOG")" 1
check "o psql não recebe ON_ERROR_STOP=1" nao_contem "$DUBLE_LOG" "ON_ERROR_STOP"
check "o psql não recebe --single-transaction" nao_contem "$DUBLE_LOG" "--single-transaction"

echo "banco vazio: o dump real grita, o psql segue sem ON_ERROR_STOP e o restore entra (a medição do mantenedor):"
: > "$DUBLE_LOG"
RC_VAZIO="$(rodar_restore "$WORK/vazio.txt" 0 RESTORE)"
check "sai com rc 0" igual "$RC_VAZIO" 0
check "imprime '✓ banco restaurado'" contem "$WORK/vazio.txt" "✓ banco restaurado"
check "o dublê emitiu o erro de schema do dump real" contem "$WORK/vazio.txt" 'schema "auth" already exists'
check "o dublê emitiu o erro de extensão do dump real" contem "$WORK/vazio.txt" 'extension "pg_net" is not available'
check "o psql não recebe ON_ERROR_STOP=1 (sem ela ele segue e sai 0)" nao_contem "$DUBLE_LOG" "ON_ERROR_STOP"
check "o psql do restore foi chamado (4 chamadas: checagem + restore + as 2 da conferência)" \
  igual "$(grep -c 'psql' "$DUBLE_LOG")" 4
check "a conferência do resultado fechou e nomeia o que foi medido" \
  contem "$WORK/vazio.txt" "1 tabela(s) de public/auth.users conferidas contra os COPY do dump (1 linha(s))"

rc_legado="$(rodar_restore "$WORK/legado.txt" 0 RESTAURAR)"
check "still accepts legacy restore confirmation" igual "$rc_legado" 0

: > "$DUBLE_LOG"
rc_cancelado="$(rodar_restore "$WORK/cancelado.txt" 0 yes)"
check "rejects a generic yes for restore confirmation" diferente "$rc_cancelado" 0
check "does not run the restore after a generic yes" igual "$(grep -c 'psql' "$DUBLE_LOG")" 1

echo "contagem com rc 0 mas sem número (vazia ou lixo): falha fechada, o restore não roda:"
for resposta in "" "NOTICE:  algo no stdout"; do
  : > "$DUBLE_LOG"
  RC_LIXO="$( ( cd "$PROJ" && printf 'RESTAURAR\n' \
      | DUBLE_CONTAGEM="$resposta" bash "$KIT_DIR/restore.sh" backups/db-20261002-030000.sql.gz \
    ) > "$WORK/lixo.txt" 2>&1; printf '%s' "$?")"
  check "[$resposta]: sai com rc diferente de 0" diferente "$RC_LIXO" 0
  check "[$resposta]: diz que não conseguiu conferir" contem "$WORK/lixo.txt" "couldn't check whether the database"
  check "[$resposta]: não imprime '✓ banco restaurado'" nao_contem "$WORK/lixo.txt" "✓ banco restaurado"
  check "[$resposta]: o psql do restore nem é chamado" igual "$(grep -c 'psql' "$DUBLE_LOG")" 1
done

[ "$FAILS" -eq 0 ] || { echo "✖ $FAILS falha(s)" >&2; exit 1; }
echo "ok: restore.sh para antes num banco existente e restaura num banco vazio mesmo com os erros do dump"
