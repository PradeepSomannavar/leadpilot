#!/usr/bin/env bash
# Proof of #2381, in the rewrite requested by the maintainer in 16/10: who
# decides the restore is the RESULT check, not the list of tolerated errors.
#
#   bash tests/shell/restore-sucesso-falso.test.sh
#
# The issue's original defect: psql runs WITHOUT ON_ERROR_STOP, so it returns
# rc=0 even with 2.887 lines `permission denied` — on single-server the connection
# of the update (`postgres`) does not own auth/storage/realtime, and the
# dump lines for these internal schemas are rejected even in a restore that
# it worked —, and the `&&` from before only saw the rc of the pipe. Result: empty database,
# green script.
#
# What the maintainer measured in 16/10, and which dropped the FIRST fix
# (the list of tolerated errors): HARMLESS errors change with the role and
# with the version of Postgres. In the same restore that returned with the
# 189 public tables, the user in auth.users, the organization and the FK
# (07/10, `supabase/postgres` 15.8 and 17.6, through the role supabase_admin),
# psql also prints `multiple primary keys for table ... are not allowed` and
# `duplicate key value violates unique constraint "schema_migrations_pkey"`.
# With the list deciding, that restore that WORKED ended in die: false negative.
#
# The new design is tested in five steps:
#
#  1. PERMISSION error (the issue case) → rc ≠ 0, without ✓, and what the
#     check accuses is the RESULT (missing table), not the error text;
#  2. any error outside of what the dump explains, or psql that comes out ≠0 → ditto;
#  3. single-server → the restore connection is the SAME as the update
#     (`url_do_restore` → `url_do_schema`: the string of `SUPABASE_DB_URL`,
#     the account `postgres`), and NO longer the one of `supabase_admin` that
#     this suite required before. This is the adjustment requested by the
#     maintainer in 22/10: the dump returns without an owner (`--no-owner`)
#     and, restoring from the wrong account, the tables and functions of
#     `public` had the wrong owner — the next update did not reapply the database
#     (2.714 `must be owner`, all in admin_* objects); for the update account, 0;
#  4. o FALSE NEGATIVE: the double prints the output of supabase_admin 17.6 (the
#     fixture
#     `tests/shell/fixtures/restore-supabase-admin-17.6.txt`) and the check closes → rc
#     0 and ✓. This is the case that falls if someone decides again on tolerated errors;
#  5. and the other side of item 4: the SAME benign output, with the check
#     reporting missing table or lower count → rc ≠ 0,
#     without ✓, with table, expected and obtained named.
#
# The fixture for item 4 was written in the format that the maintainer described
# in the PR comment, based on the two errors he measured. The LITERAL output of
# his psql (supabase_admin, 17.6) replaces the fixture line by line when he
# send it — just change the contents of the file.
#
# Nothing here touches the machine of whoever runs it: `docker` is a double that
# records what it receives, and the dump is a fake .sql.gz with tables and COPY blocks.
set -uo pipefail
unset COMPOSE_PROJECT_NAME PSQL_DOCKER_NETWORK REVERSE_PROXY SINGLE_SERVER

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
KIT_DIR="$ROOT/hostgator-setup-kit"
FIXTURE="$ROOT/tests/shell/fixtures/restore-supabase-admin-17.6.txt"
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
# psql's restore behavior is chosen by DUBLE_PSQL: permission
#   → the issue log (permission denied, rc 0 — this is how the
#                    psql without ON_ERROR_STOP behaves);
#   erro → any error unexplained by the dump (syntax error); rc →
#   fatal psql error (connection/disk), exits ≠0; supabase_admin →
#   actual output from 17.6 using the owning role (the fixture);
#   (default) → actual benign errors for an EMPTY database (#2120), rc 0.
#
# The check of the result has the two queries identified by the markers that
# restore.sh places in the SQL itself. It is the test doubles who responds for
# them: `benignos` and `supabase_admin` respond to a database that HAS what the
# dump declares (the check closes); the other modes respond to an empty database
# (the check reports everything missing). DUBLE_CONF_TABELAS and DUBLE_CONF_LINHAS
# exchange these answers — it's what measures the missing table and the smaller count.
export DUBLE_LOG="$WORK/docker.log"
export DUBLE_FIXTURE="$FIXTURE"
mkdir -p "$WORK/bin"
{
  printf '#!/usr/bin/env bash\nDUBLE_LOG=%q\nDUBLE_FIXTURE=%q\n' "$DUBLE_LOG" "$DUBLE_FIXTURE"
  cat <<'STUB'
printf '%s\n' "$*" >> "$DUBLE_LOG"
case " $* " in *" psql "*) ;; *) exit 0 ;; esac

case " $* " in
  *"/*conf-tabelas*/"*)
    if [ -n "${DUBLE_CONF_TABELAS+x}" ]; then printf '%s\n' "$DUBLE_CONF_TABELAS"; exit 0; fi
    case "${DUBLE_PSQL:-benignos}" in
      benignos|supabase_admin) printf '%s\n' 'public.contacts' 'auth.users' ;;
    esac
    exit 0 ;;
  *"/*conf-linhas*/"*)
    if [ -n "${DUBLE_CONF_LINHAS+x}" ]; then printf '%s\n' "$DUBLE_CONF_LINHAS"; exit 0; fi
    # Coerência com a lista de tabelas acima: o banco só devolve contagem do
    # que EXISTE nele — é assim que a tabela ausente aparece na conferência.
    if [ -n "${DUBLE_CONF_TABELAS+x}" ]; then
      for t in $DUBLE_CONF_TABELAS; do
        case "$t" in
          public.contacts) printf 'public.contacts|2\n' ;;
          auth.users)      printf 'auth.users|1\n' ;;
        esac
      done
      exit 0
    fi
    case "${DUBLE_PSQL:-benignos}" in
      benignos|supabase_admin) printf '%s\n' 'public.contacts|2' 'auth.users|1' ;;
    esac
    exit 0 ;;
esac

for a in "$@"; do
  case "$a" in
    *pg_tables*)
      printf '0\n'; exit 0 ;;
  esac
done

# psql do restore: o stdin é o dump — lê tudo para o gunzip do outro lado do
# pipe não morrer com SIGPIPE.
cat > /dev/null
case "${DUBLE_PSQL:-benignos}" in
  permissao)
    printf 'ERROR:  permission denied for schema auth\n' >&2
    printf 'ERROR:  permission denied for schema storage\n' >&2
    printf 'ERROR:  must be owner of table users\n' >&2
    exit 0 ;;
  erro)
    printf 'ERROR:  syntax error at or near "INSERTT"\n' >&2
    exit 0 ;;
  rc)
    printf 'ERROR:  could not connect to server: Connection refused\n' >&2
    exit 3 ;;
  supabase_admin)
    # A saída real do restore pelas mãos do dono (17.6): erros dos schemas
    # internos que NÃO custam uma linha de public — é a fixture que o
    # mantenedor ofereceu para virar prova.
    cat "$DUBLE_FIXTURE" >&2
    exit 0 ;;
  *)
    printf 'ERROR:  schema "auth" already exists\n' >&2
    printf 'ERROR:  extension "pg_net" is not available\n' >&2
    exit 0 ;;
esac
STUB
} > "$WORK/bin/docker"
chmod +x "$WORK/bin/docker"
PATH="$WORK/bin:$PATH"

# ── The false projects, with what restore.sh demands ─────────────────────────
# The dump declares two tables: public.contacts with 2 rows and
# auth.users with 1. It is against these COPY counts that the check measures.
dump() {
  { printf '%s\n' '-- dump do backup.sh (sem --clean)' \
    'CREATE TABLE public.contacts (' '  id uuid NOT NULL PRIMARY KEY' ');' \
    'COPY public.contacts (id) FROM stdin;' \
    '11111111-1111-1111-1111-111111111111' \
    '22222222-2222-2222-2222-222222222222' \
    '\.' \
    'COPY auth.users (id) FROM stdin;' \
    '33333333-3333-3333-3333-333333333333' \
    '\.'; } | gzip > "$1"
}

# Single-server: the restore account becomes the SAME as the update
# (`url_do_schema` → the `SUPABASE_DB_URL` string), so the old path that read
# the `.env` password from Supabase and created a `supabase_admin` no longer
# exists — the raw `.env` password from Supabase should not appear in any URL.
PROJ="$WORK/projeto"
mkdir -p "$PROJ/.runtime/supabase" "$PROJ/backups"
: > "$PROJ/docker-compose.prod.yml"
printf '%s\n' 'SINGLE_SERVER="1"' \
  'SUPABASE_DB_URL="postgresql://postgres:***@supabase-db:5432/postgres"' \
  'PSQL_DOCKER_NETWORK="deskcommcrm_supabase"' \
  'NEXT_PUBLIC_SUPABASE_URL="https://crm.exemplo.com"' > "$PROJ/.env"
printf '%s\n' 'POSTGRES_PASSWORD=s3nh:@/a' > "$PROJ/.runtime/supabase/.env"
dump "$PROJ/backups/db-20261004-030000.sql.gz"

# Supabase MANAGED (cloud): the operator does not
# have — and cannot have — a supabase_admin connection.
NUVEM="$WORK/nuvem"
mkdir -p "$NUVEM/backups"
: > "$NUVEM/docker-compose.prod.yml"
printf '%s\n' 'SUPABASE_DB_URL="postgresql://postgres:***@db.projeto.supabase.co:5432/postgres"' \
  'NEXT_PUBLIC_SUPABASE_URL="https://projeto.supabase.co"' > "$NUVEM/.env"
dump "$NUVEM/backups/db-20261004-030000.sql.gz"

rodar_restore() {  # rodar_restore <output> [DUBLE_PSQL] [ADMIN_URL] [PROJECT] → rc
  local saida="$1" modo="${2:-benignos}" admin="${3:-}" proj="${4:-$PROJ}" rc=0
  ( cd "$proj" && printf 'RESTAURAR\n' \
      | DUBLE_PSQL="$modo" SUPABASE_DB_ADMIN_URL="$admin" \
        bash "$KIT_DIR/restore.sh" backups/db-20261004-030000.sql.gz \
    ) > "$saida" 2>&1 || rc=$?
  printf '%s' "$rc"
}

echo "single-server: a conexão do restore é a MESMA da atualização (o dono), não supabase_admin:"
: > "$DUBLE_LOG"
RC_DONO="$(rodar_restore "$WORK/dono.txt" benignos)"
check "sai com rc 0 (só erros benignos de banco vazio)" igual "$RC_DONO" 0
check "imprime '✓ banco restaurado'" contem "$WORK/dono.txt" "✓ banco restaurado"
check "anuncia a conferência do resultado, com as tabelas e as linhas medidas" \
  contem "$WORK/dono.txt" "2 tabela(s) de public/auth.users conferidas contra os COPY do dump (3 linha(s))"
# 4 calls with the SAME connection: the empty database check, the restore and the
# two check queries. The account is `url_do_schema` — the SAME one that update.sh
# passes to psql from the baseline. Restoring from another account (the
# `supabase_admin` from before) returned the tables and functions from `public` with
# another owner, and the next update did not reapply the database (2.714 `must be owner`).
check "a checagem, o restore e a conferência usam a conta da atualização (postgres)" \
  igual "$(grep -c 'psql postgresql://postgres:' "$DUBLE_LOG")" 4
check "nenhum psql pela conexão de supabase_admin (o dono errado que a suíte prendia)" \
  igual "$(grep -c 'supabase_admin' "$DUBLE_LOG")" 0
check "a conta usada é a mesma que o update.sh passa ao psql do baseline" \
  contem "$KIT_DIR/update.sh" 'psql "$(url_do_schema)"'
check "a senha crua do .env do Supabase nem é lida (não vaza em URL nenhuma)" \
  nao_contem "$DUBLE_LOG" 's3nh'

echo "o log da issue: permission denied com psql saindo 0 → NUNCA verde:"
: > "$DUBLE_LOG"
RC_PERM="$(rodar_restore "$WORK/perm.txt" permissao)"
check "sai com rc diferente de 0" diferente "$RC_PERM" 0
check "não imprime '✓ banco restaurado'" nao_contem "$WORK/perm.txt" "✓ banco restaurado"
check "diz que o dump NÃO restaurou" contem "$WORK/perm.txt" "The dump did NOT restore"
check "diz que nada foi considerado restaurado" contem "$WORK/perm.txt" "NOTHING was considered restored"
check "o veredito é a conferência: acusa a tabela que não voltou" \
  contem "$WORK/perm.txt" "MISSING public.contacts"
check "com esperado e obtido no relatório" contem "$WORK/perm.txt" "(expected 2 row(s), got:"
check "a mensagem aponta SUPABASE_DB_ADMIN_URL (o Supabase PRÓPRIO tem essa credencial)" \
  contem "$WORK/perm.txt" "SUPABASE_DB_ADMIN_URL"
check "a mensagem cita supabase_admin como dono" contem "$WORK/perm.txt" "supabase_admin"
check "mostra o erro de permissão na tela" contem "$WORK/perm.txt" "permission denied for schema auth"
check "a senha não aparece na mensagem de erro" nao_contem "$WORK/perm.txt" 's3nh:@/a'
check "o WAHA/anexos nem são tentados depois do banco falho" \
  nao_contem "$DUBLE_LOG" "tar xzf"

echo "erro fora do que o dump explica (dump cortado, syntax error) → rc ≠ 0, sem ✓:"
RC_ERRO="$(rodar_restore "$WORK/erro.txt" erro)"
check "sai com rc diferente de 0" diferente "$RC_ERRO" 0
check "não imprime '✓ banco restaurado'" nao_contem "$WORK/erro.txt" "✓ banco restaurado"
check "diz que o dump NÃO restaurou" contem "$WORK/erro.txt" "The dump did NOT restore"
check "mostra o erro na tela" contem "$WORK/erro.txt" 'syntax error at or near'
check "o veredito continua sendo a conferência, não o texto do erro" \
  contem "$WORK/erro.txt" "MISSING public.contacts"

echo "psql que sai ≠0 (conexão/disco) → rc ≠ 0, sem ✓, e o código de saída na mensagem:"
RC_FATAL="$(rodar_restore "$WORK/fatal.txt" rc)"
check "sai com rc diferente de 0" diferente "$RC_FATAL" 0
check "não imprime '✓ banco restaurado'" nao_contem "$WORK/fatal.txt" "✓ banco restaurado"
check "diz que o psql saiu com 3" contem "$WORK/fatal.txt" "psql exited with 3"
check "não anuncia dump não restaurado como sem erro" nao_contem "$WORK/fatal.txt" "none of them cost a row"

echo "SUPABASE_DB_ADMIN_URL declarada vence o single-server (quem já declarou não muda):"
: > "$DUBLE_LOG"
RC_DECL="$(rodar_restore "$WORK/decl.txt" benignos 'postgresql://supabase_admin:***@db.proprio:5432/postgres')"
check "sai com rc 0" igual "$RC_DECL" 0
check "o psql foi chamado com a string declarada" \
  contem "$DUBLE_LOG" 'postgresql://supabase_admin:***@db.proprio:5432/postgres'
check "e não com a montada do .env local" nao_contem "$DUBLE_LOG" 's3nh%3A%40%2Fa'

echo "Supabase GERENCIADO recusando escrita: a mensagem não pede uma conexão que o operador não tem:"
RC_NUVEM="$(rodar_restore "$WORK/nuvem.txt" permissao "" "$NUVEM")"
check "sai com rc diferente de 0" diferente "$RC_NUVEM" 0
check "não imprime '✓ banco restaurado'" nao_contem "$WORK/nuvem.txt" "✓ banco restaurado"
check "o veredito é a conferência, com a tabela nomeada" contem "$WORK/nuvem.txt" "MISSING public.contacts"
check "diz que num Supabase gerenciado não existe conexão de supabase_admin" \
  contem "$WORK/nuvem.txt" "On a MANAGED Supabase there's no"
check "NÃO manda declarar SUPABASE_DB_ADMIN_URL na nuvem" \
  nao_contem "$WORK/nuvem.txt" "SUPABASE_DB_ADMIN_URL"
check "aponta para a senha de banco do projeto (a que o operador tem)" \
  contem "$WORK/nuvem.txt" "SUPABASE_DB_URL"

echo "o FALSO NEGATIVO do papel (supabase_admin, 17.6): erros internos, conferência fechando → rc 0 e ✓:"
check "a fixture da saída real do 17.6 existe" test -s "$FIXTURE"
RC_SA="$(rodar_restore "$WORK/supabase-admin.txt" supabase_admin)"
check "sai com rc 0 (a lista de erros tolerados diria NÃO)" igual "$RC_SA" 0
check "imprime '✓ banco restaurado'" contem "$WORK/supabase-admin.txt" "✓ banco restaurado"
check "a saída literal do 17.6 aparece na tela (multiple primary keys)" \
  contem "$WORK/supabase-admin.txt" 'multiple primary keys for table "users" are not allowed'
check "e o erro de schema_migrations também" \
  contem "$WORK/supabase-admin.txt" 'duplicate key value violates unique constraint "schema_migrations_pkey"'
check "e ainda assim o erro vira aviso, não veredito" \
  contem "$WORK/supabase-admin.txt" "what decides the verdict is checking the result"
check "a conferência fecha: 2 tabelas e 3 linhas medidas" \
  contem "$WORK/supabase-admin.txt" "2 tabela(s) de public/auth.users conferidas contra os COPY do dump (3 linha(s))"

echo "o outro lado: a MESMA saída benigna com a conferência acusando problema → rc ≠ 0, sem ✓, e nomeado:"
export DUBLE_CONF_LINHAS="public.contacts|1
auth.users|1"
RC_MENOR="$(rodar_restore "$WORK/menor.txt" supabase_admin)"
unset DUBLE_CONF_LINHAS
check "contagem menor: sai com rc diferente de 0" diferente "$RC_MENOR" 0
check "contagem menor: não imprime '✓ banco restaurado'" nao_contem "$WORK/menor.txt" "✓ banco restaurado"
check "contagem menor: nomeia a tabela, o esperado e o obtido" \
  contem "$WORK/menor.txt" "DIFERENTE public.contacts (esperado 2 linha(s), obtido 1)"
check "contagem menor: o psql imprimiu o mesmo ruído benigno (a conferência é que reprovou)" \
  contem "$WORK/menor.txt" 'multiple primary keys for table "users" are not allowed'
check "contagem menor: nada foi considerado restaurado" \
  contem "$WORK/menor.txt" "NOTHING was considered restored"

export DUBLE_CONF_TABELAS="auth.users"
RC_FALTA="$(rodar_restore "$WORK/falta.txt" supabase_admin)"
unset DUBLE_CONF_TABELAS
check "tabela faltando: sai com rc diferente de 0" diferente "$RC_FALTA" 0
check "tabela faltando: não imprime '✓ banco restaurado'" nao_contem "$WORK/falta.txt" "✓ banco restaurado"
check "tabela faltando: nomeia a tabela, o esperado e o obtido" \
  contem "$WORK/falta.txt" "MISSING public.contacts (expected 2 row(s), got: table missing from the database)"

[ "$FAILS" -eq 0 ] || { echo "✖ $FAILS falha(s)" >&2; exit 1; }
echo "ok: o veredito do restore.sh é a conferência do resultado, não a lista de erros tolerados (#2381)"
