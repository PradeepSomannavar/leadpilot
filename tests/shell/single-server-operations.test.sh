#!/usr/bin/env bash
# Test of BEHAVIOR in single-server mode (install-single-server.sh): what
# the kit does with the Supabase that it installs itself — names that do not
# collide, project owner, backup/restore of attachments, SMTP of GoTrue and
# update of the pinned version. And the other half, which is worth more:
# those who have already installed it in common mode do not change their behavior.
#
#   bash tests/shell/single-server-operations.test.sh
#
# Nothing here touches the machine of the rider: `docker` is a test doubles who
# records what he received. Only the `docker compose config` block actually uses
# Compose (it doesn't need the daemon) and is skipped, saying, where it doesn't exist.
set -uo pipefail
unset COMPOSE_PROJECT_NAME SINGLE_SERVER PSQL_DOCKER_NETWORK REVERSE_PROXY \
  SMTP_HOST SMTP_PORT SMTP_USERNAME SMTP_PASSWORD SMTP_FROM_EMAIL SMTP_FROM_NAME \
  RESEND_API_KEY RESEND_FROM_EMAIL

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
KIT_DIR="$ROOT/hostgator-setup-kit"
WORK="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$WORK"' EXIT
DOCKER_REAL="$(command -v docker || true)"

FAILS=0
check() {  # check <description> <command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}
igual() { [ "$1" = "$2" ] || { printf '    esperado [%s], veio [%s]\n' "$2" "$1"; return 1; }; }
contem() { grep -qF -- "$2" "$1" || { printf '    [%s] não está em %s\n' "$2" "$1"; return 1; }; }
nao_contem() { ! grep -qF -- "$2" "$1" || { printf '    [%s] apareceu em %s\n' "$2" "$1"; return 1; }; }

# ── docker's test double ───────────────────────────── ─────────────────────────────
# The log path and the failure flags are WRITTEN in the double,
# not in the environment: the kit calls the Supabase compose with
# `env -i`, and that is precisely what part of these cases prove.
LOG="$WORK/docker.log"
FLAGS="$WORK/flags"
mkdir -p "$WORK/bin" "$FLAGS"
{
  printf '#!/usr/bin/env bash\nDUBLE_LOG=%q\nFLAGS=%q\n' "$LOG" "$FLAGS"
  cat <<'STUB'
printf '%s\n' "$*" >> "$DUBLE_LOG"
case " $* " in
  *" compose "*" exec -T app node "*)
    # O Node do app abre o envelope da Resend: o que chega pela entrada fica
    # gravado para o teste conferir que o segredo NÃO foi pela linha de comando.
    cat > "$FLAGS/envelope"
    [ -f "$FLAGS/envelope-falha" ] && exit 1
    printf '%s' "${NODE_ABRE:-}"; exit 0 ;;
  *" compose "*)
    printf 'COMPOSE pwd=%s projeto=%s smtp_host=%s\n' "$PWD" \
      "${COMPOSE_PROJECT_NAME-<ausente>}" "${SMTP_HOST-<ausente>}" >> "$DUBLE_LOG"
    [ -f "$FLAGS/compose-falha" ] && exit 1
    exit 0 ;;
  *" ps "*"com.docker.compose.service"*)
    case " $* " in *"label=com.docker.compose.project=${ESPERA_PROJETO:-}"*) printf '%b' "${PS_SERVICOS:-}";; esac ;;
  *" ps "*"working_dir"*) printf '%s\n' ${DONOS:-} ;;
  *" ps "*) printf '%b' "${PS_NOMES:-}" ;;
  *" run "*)
    # Só o psql do restore lê a entrada (o dump); com -c ou -f ninguém lê.
    case " $* " in *" -c "*|*" -f "*) ;; *" -i "*) cat >/dev/null ;; esac
    case " $* " in
      *platform_smtp_settings*) printf '%b' "${PSQL_SMTP:-}" ;;
      *signup_mode*) printf '%b' "${PSQL_SIGNUP:-}" ;;
      *platform_config*) printf '%b' "${PSQL_RESEND:-}" ;;
      # a checagem do restore.sh conta as tabelas de public antes de pedir a
      # confirmação; a instalação simulada aqui está vazia, então 0
      *" pg_tables"*) printf '0\n' ;;
      # A CONFERÊNCIA do resultado (#2381, reescrita de 16/10): o restore.sh
      # identifica as duas consultas dela por estes marcadores no SQL. O banco
      # simulado TEM a tabela do dump, com as linhas que o COPY declara — é o
      # restore que entrou mesmo, e a conferência fecha.
      *"/*conf-tabelas*/"*) printf 'public.contacts\n' ;;
      *"/*conf-linhas*/"*)  printf 'public.contacts|1\n' ;;
      *" pg_dump "*) echo "-- dump" ;;
      *" tar czf - "*)
        # o snapshot sai pela saída padrão; quem grava o arquivo é o host
        [ "${STORAGE_FALHA:-0}" = "1" ] && case " $* " in *volumes/storage*) printf 'cortado'; exit 1;; esac
        printf 'tgz' ;;
    esac ;;
esac
exit 0
STUB
} > "$WORK/bin/docker"
chmod +x "$WORK/bin/docker"
PATH="$WORK/bin:$PATH"

kit() {  # kit <bash code> — runs with _common.sh loaded, in a subshell
  bash -c 'KIT_DIR="$1"; . "$KIT_DIR/_common.sh"; shift; eval "$1"' _ "$KIT_DIR" "$@"
}

# The restore fake dump: a public table with the rows that the
# COPY block declares. It is against these counts that the
# restore.sh result check measures (#2381, rewrite of 16/10) — a
# dump without COPY cannot be checked, and the restore fails closed.
dump_de_mentira() {
  { printf '%s\n' 'CREATE TABLE public.contacts (' '  id uuid NOT NULL PRIMARY KEY' ');' \
    'COPY public.contacts (id) FROM stdin;' \
    '11111111-1111-1111-1111-111111111111' \
    '\.'; } | gzip > "$1"
}

# A fake single-server installation, what install-single-server.sh leaves behind.
PROJ="$WORK/root/DeskcommCRM"
SB="$PROJ/.runtime/supabase"
mkdir -p "$SB/volumes/storage" "$PROJ/backups"
touch "$PROJ/docker-compose.prod.yml" "$SB/docker-compose.yml"
env_sb_inicial() {
  printf '%s\n' 'COMPOSE_FILE=docker-compose.yml:docker-compose.deskcomm.yml' \
    'SMTP_HOST=supabase-mail' 'SMTP_PORT=2500' 'SMTP_PASS=fake_mail_password' > "$SB/.env"
}
env_sb_inicial
printf '%s\n' 'SINGLE_SERVER="1"' 'SUPABASE_DB_URL="postgresql://postgres:x@supabase-db:5432/postgres"' \
  'PSQL_DOCKER_NETWORK="deskcommcrm_supabase"' 'NEXT_PUBLIC_SUPABASE_URL="https://crm.exemplo.com"' > "$PROJ/.env"

# ════════════════════════════════════════════════════════════════════════════
echo "quem já instalou (modo comum) não muda:"
: > "$LOG"
kit 'pg_container postgres:17-alpine psql x -c "select 1"' >/dev/null
check "pg_container sem rede privada é o docker run --rm de antes" \
  igual "$(head -1 "$LOG")" 'run --rm postgres:17-alpine psql x -c select 1'
for proxy in caddy traefik npm; do
  arqs="$(REVERSE_PROXY="$proxy" kit 'dc_files')"
  case "$proxy" in
    caddy) esperado='-f docker-compose.prod.yml' ;;
    traefik) esperado='-f docker-compose.prod.yml -f docker-compose.traefik.yml' ;;
    npm) esperado='-f docker-compose.prod.yml -f docker-compose.npm.yml' ;;
  esac
  check "dc_files com proxy $proxy não ganhou o override do single-server" igual "$arqs" "$esperado"
done
check "pausa do banco segue achando o Supabase próprio pelos nomes de sempre" \
  igual "$(PS_NOMES='supabase-rest\nsupabase-db\nrealtime-dev.supabase-realtime\nsupabase-studio\noutro\n' \
    kit 'supabase_local_containers' | tr '\n' ' ')" 'supabase-rest realtime-dev.supabase-realtime supabase-studio '

APROJ="$WORK/root/comum/DeskcommCRM"
mkdir -p "$APROJ"; touch "$APROJ/docker-compose.prod.yml"
printf '%s\n' 'SUPABASE_DB_URL="postgresql://postgres:x@db.exemplo.supabase.co:5432/postgres"' \
  'NEXT_PUBLIC_SUPABASE_URL="https://exemplo.supabase.co"' > "$APROJ/.env"
: > "$LOG"
(cd "$APROJ" && bash "$KIT_DIR/backup.sh") >/dev/null 2>&1; rc=$?
check "backup.sh comum termina bem" test "$rc" -eq 0
check "backup.sh comum não procura Storage local" nao_contem "$LOG" 'volumes/storage'
check "backup.sh diz que conferiu o dump" \
  bash -c "cd '$APROJ' && bash '$KIT_DIR/backup.sh' 2>&1 | grep -qF '(conferido)'"

# A backup that no one can read is not a backup: a truncated dump (full disk, dead
# process in the middle) has to fail the backup and disappear, and not come out
# green. The fake `gzip` records rubbish; the `gzip -t` that checks is the real one.
GZIP_REAL="$(command -v gzip)"
mkdir -p "$WORK/gzip-quebrado"
{
  printf '#!/usr/bin/env bash
GZIP_REAL=%q
' "$GZIP_REAL"
  cat <<'G'
case " $* " in *" -t "*) exec "$GZIP_REAL" "$@" ;; esac
cat >/dev/null; printf 'nao-e-gzip'
G
} > "$WORK/gzip-quebrado/gzip"
chmod +x "$WORK/gzip-quebrado/gzip"
rm -f "$APROJ"/backups/db-*.sql.gz
(cd "$APROJ" && PATH="$WORK/gzip-quebrado:$PATH" bash "$KIT_DIR/backup.sh") > "$WORK/bk-corrompido.out" 2>&1; rc=$?
check "dump corrompido reprova o backup" test "$rc" -ne 0
check "e diz que o dump saiu corrompido" contem "$WORK/bk-corrompido.out" "the database dump came out corrupted"
check "e não deixa o arquivo corrompido para ninguém confiar nele" \
  bash -c "! ls '$APROJ'/backups/db-*.sql.gz >/dev/null 2>&1"

# And when a step in the pipe FAILS (`gzip` leaves ≠0, as in a full disk): `set
# -e` terminated the script before `gzip -t`, and the cut file remained in the
# folder — with the definitive name, within retention and within reach of restore.
mkdir -p "$WORK/gzip-falha"
{
  printf '#!/usr/bin/env bash
GZIP_REAL=%q
' "$GZIP_REAL"
  cat <<'G'
case " $* " in *" -t "*) exec "$GZIP_REAL" "$@" ;; esac
cat >/dev/null; printf 'nao-e-gzip'; exit 1
G
} > "$WORK/gzip-falha/gzip"
chmod +x "$WORK/gzip-falha/gzip"
(cd "$APROJ" && PATH="$WORK/gzip-falha:$PATH" bash "$KIT_DIR/backup.sh") > "$WORK/bk-pipe-falhou.out" 2>&1; rc=$?
check "pipe do dump que falha reprova o backup" test "$rc" -ne 0
check "e diz que o dump falhou no meio" contem "$WORK/bk-pipe-falhou.out" "the database dump failed halfway"
check "e não deixa o arquivo cortado (nem o .parcial) na pasta" \
  bash -c "! ls '$APROJ'/backups/db-*.sql.gz >/dev/null 2>&1 && ! ls '$APROJ'/backups/.db-*.parcial >/dev/null 2>&1"
dump_de_mentira "$APROJ/backups/db-20260922-030000.sql.gz"
: > "$LOG"
(cd "$APROJ" && printf 'RESTAURAR\n' | bash "$KIT_DIR/restore.sh" backups/db-20260922-030000.sql.gz) > "$WORK/rs-comum.out" 2>&1; rc=$?
check "restore.sh comum termina bem" test "$rc" -eq 0
[ "$rc" -eq 0 ] || sed 's/^/    | /' "$WORK/rs-comum.out"
check "restore.sh comum não mexe em Storage local" nao_contem "$LOG" 'volumes/storage'

# ════════════════════════════════════════════════════════════════════════════
echo "(a) nome do projeto e dono:"
check "o Supabase leva o nome do projeto do CRM" \
  igual "$(PROJECT_DIR="$PROJ" kit 'projeto_do_supabase')" 'deskcommcrm-supabase'
check "COMPOSE_PROJECT_NAME do CRM chega ao Supabase" \
  igual "$(COMPOSE_PROJECT_NAME=deskcomm-prod PROJECT_DIR="$PROJ" kit 'projeto_do_supabase')" 'deskcomm-prod-supabase'

IRMA="$WORK/root/apagar6/DeskcommCRM"
mkdir -p "$IRMA/.runtime/supabase"; touch "$IRMA/.runtime/supabase/docker-compose.yml"
guarda_sb() { DONOS="$*" PROJECT_DIR="$PROJ" kit 'recusar_supabase_de_outra_arvore' 2>&1; }
guarda_sb >/dev/null; rc=$?
check "sem Supabase no ar, a instalação assume" test "$rc" -eq 0
guarda_sb "$SB" >/dev/null; rc=$?
check "Supabase criado por ESTA árvore segue" test "$rc" -eq 0
saida="$(guarda_sb "$IRMA/.runtime/supabase")"; rc=$?
check "Supabase de OUTRA árvore viva é recusado" test "$rc" -ne 0
check "a recusa nomeia o projeto do Supabase" grep -q "deskcommcrm-supabase" <<<"$saida"
guarda_sb "$WORK/root/sumiu/.runtime/supabase" >/dev/null; rc=$?
check "árvore que já não está no disco não conta como rival" test "$rc" -eq 0

: > "$LOG"
SMTP_HOST=smtp.do-crm.com PROJECT_DIR="$PROJ" kit 'dc_supabase up -d --wait' >/dev/null
check "dc_supabase roda na pasta do Supabase" contem "$LOG" "COMPOSE pwd=$SB "
check "dc_supabase passa o projeto próprio" contem "$LOG" 'projeto=deskcommcrm-supabase'
check "dc_supabase não vaza o .env do CRM (SMTP_HOST)" contem "$LOG" 'smtp_host=<ausente>'

check "pausa do banco acha as 3 peças pelo PROJETO, nunca as de outro Supabase" \
  igual "$(SINGLE_SERVER=1 PROJECT_DIR="$PROJ" ESPERA_PROJETO=deskcommcrm-supabase \
    PS_SERVICOS='deskcommcrm-supabase-rest-1 rest\ndeskcommcrm-supabase-db-1 db\ndeskcommcrm-supabase-studio-1 studio\ndeskcommcrm-supabase-realtime-1 realtime\n' \
    PS_NOMES='supabase-rest\n' kit 'supabase_local_containers' | tr '\n' ' ')" \
  'deskcommcrm-supabase-rest-1 deskcommcrm-supabase-studio-1 deskcommcrm-supabase-realtime-1 '

if [ -n "$DOCKER_REAL" ] && "$DOCKER_REAL" compose version >/dev/null 2>&1; then
  # The official compose, reduced to what matters: fixed `name:`,
  # fixed container_name in the 11 services and the supavisor ports.
  CFG="$WORK/cfg"; mkdir -p "$CFG"
  {
    printf 'name: supabase\nservices:\n'
    for s in studio api-gw auth rest realtime storage imgproxy meta functions db supavisor; do
      printf '  %s:\n    image: alpine:3.20\n    container_name: supabase-%s\n' "$s" "$s"
    done
    printf '    ports:\n      - 5432:5432\n      - 6543:6543\n'   # of the supavisor, the last
  } > "$CFG/docker-compose.yml"
  cp "$KIT_DIR/supabase-single-server.override.yml" "$CFG/docker-compose.deskcomm.yml"
  printf '%s\n' 'COMPOSE_FILE=docker-compose.yml:docker-compose.deskcomm.yml' \
    'COMPOSE_PROJECT_NAME=deskcommcrm-supabase' 'SINGLE_SERVER_NETWORK=deskcommcrm_supabase' > "$CFG/.env"
  resolvido="$(cd "$CFG" && env -i PATH="$PATH" HOME="$HOME" "$DOCKER_REAL" compose config 2>&1)"; rc=$?
  check "compose aceita o override (docker compose config)" test "$rc" -eq 0
  check "o projeto é o nosso, não 'supabase'" grep -qx 'name: deskcommcrm-supabase' <<<"$resolvido"
  check "nenhum container_name fixo sobra" bash -c '! grep -q container_name <<<"$1"' _ "$resolvido"
  check "a única porta no host é a do gateway, em loopback" \
    test "$(grep -c 'published:' <<<"$resolvido")" -eq 1 -a "$(grep -c 'host_ip: 127.0.0.1' <<<"$resolvido")" -eq 1
  check "a rede privada é a desta instalação" grep -q 'name: deskcommcrm_supabase' <<<"$resolvido"
else
  echo "  - pulado: docker compose ausente (a prova do override roda onde ele existe)"
fi

echo "o CRM alcança o banco do Supabase (supabase-db):"
if [ -n "$DOCKER_REAL" ] && "$DOCKER_REAL" compose version >/dev/null 2>&1; then
  # `supabase-db` only exists as a nickname on the supabase_private network.
  # Every CRM service that receives SUPABASE_DB_URL pointing to it needs to be in
  # it; otherwise the name does not resolve and the service (the worker, the AI
  # agent engine) restarts in a loop. The .env is what install-single-server.sh writes.
  CRM="$WORK/crm"; mkdir -p "$CRM"
  cp "$ROOT/docker-compose.prod.yml" "$ROOT/docker-compose.single-server.yml" "$CRM/"
  printf '%s\n' 'SUPABASE_DB_URL=postgresql://postgres:x@supabase-db:5432/postgres' \
    'DOMAIN=crm.exemplo.com' 'SINGLE_SERVER_NETWORK=deskcommcrm_supabase' > "$CRM/.env"
  sem_rede="$(cd "$CRM" && env -i PATH="$PATH" HOME="$HOME" "$DOCKER_REAL" compose \
      -f docker-compose.prod.yml -f docker-compose.single-server.yml --profile '*' config --format json 2>/dev/null \
    | python3 -c '
import json, sys
servicos = json.load(sys.stdin)["services"]
usam = [n for n, s in servicos.items() if "@supabase-db:" in (s.get("environment") or {}).get("SUPABASE_DB_URL", "")]
assert "worker" in usam, usam  # a sonda não pode passar por não achar ninguém
print(" ".join(sorted(n for n in usam if "supabase_private" not in (servicos[n].get("networks") or {}))))
' 2>&1)"; rc=$?
  check "compose do CRM resolve com todos os profiles" test "$rc" -eq 0
  check "todo serviço com SUPABASE_DB_URL=@supabase-db está na rede supabase_private" igual "$sem_rede" ''
else
  echo "  - pulado: docker compose ausente (a prova do override roda onde ele existe)"
fi

# ════════════════════════════════════════════════════════════════════════════
echo "(b) backup e restore levam os anexos:"
: > "$LOG"
(cd "$PROJ" && bash "$KIT_DIR/backup.sh") > "$WORK/bk.out" 2>&1; rc=$?
check "backup.sh single-server termina bem" test "$rc" -eq 0
check "backup.sh salva o Storage do Supabase (somente leitura)" \
  contem "$LOG" "--mount type=bind,\"source=$SB/volumes/storage\",target=/data,readonly"
check "o arquivo dos anexos existe ao lado do dump" \
  bash -c 'ls "$1"/backups/storage-*.tgz >/dev/null 2>&1' _ "$PROJ"
rm -f "$PROJ"/backups/storage-*.tgz
: > "$LOG"
(cd "$PROJ" && STORAGE_FALHA=1 bash "$KIT_DIR/backup.sh") > "$WORK/bk.out" 2>&1; rc=$?
check "falha nos anexos REPROVA o backup (não sai 'concluído')" test "$rc" -ne 0
check "a falha diz que o backup está incompleto" contem "$WORK/bk.out" "this backup is NOT complete"
check "e não imprime 'backup concluído'" nao_contem "$WORK/bk.out" "✓ backup completed"
check "e não deixa o arquivo cortado dos anexos (nem o .parcial) na pasta" \
  bash -c '! ls "$1"/backups/storage-*.tgz >/dev/null 2>&1 && ! ls "$1"/backups/.storage-*.parcial >/dev/null 2>&1' _ "$PROJ"

dump_de_mentira "$PROJ/backups/db-20260922-030000.sql.gz"
tar czf "$PROJ/backups/storage-20260922-030000.tgz" -C "$SB/volumes/storage" .
: > "$LOG"
(cd "$PROJ" && printf 'RESTAURAR\n' | bash "$KIT_DIR/restore.sh" backups/db-20260922-030000.sql.gz) > "$WORK/rs.out" 2>&1; rc=$?
check "restore.sh single-server termina bem" test "$rc" -eq 0
check "restore.sh devolve os anexos ao Storage" contem "$LOG" "-v $SB/volumes/storage:/data "
check "restore.sh usa o arquivo PAR do dump" contem "$LOG" 'tar xzf /in/storage-20260922-030000.tgz'
rm -f "$PROJ/backups/storage-20260922-030000.tgz"
(cd "$PROJ" && printf 'RESTORE\n' | bash "$KIT_DIR/restore.sh" backups/db-20260922-030000.sql.gz) > "$WORK/rs.out" 2>&1
check "sem o arquivo dos anexos, o restore DIZ que eles não voltaram" contem "$WORK/rs.out" "the database came back, the ATTACHMENTS didn't"

# ════════════════════════════════════════════════════════════════════════════
echo "(c) o GoTrue manda e-mail pelo SMTP do CRM:"
smtp() { PROJECT_DIR="$PROJ" SUPABASE_DB_URL=postgresql://x@supabase-db/postgres kit 'sincronizar_smtp_do_gotrue'; }
env_sb_inicial
PSQL_SMTP='smtp.loja.com\x1f465\x1fcontato@loja.com\x1fp$ss"w\\d\x1fnao-responda@loja.com\x1fLoja X\n' smtp; rc=$?
check "com a linha da tela /admin/email, sincroniza (rc=0)" test "$rc" -eq 0
check "SMTP_HOST vem do CRM" grep -qx 'SMTP_HOST="smtp.loja.com"' "$SB/.env"
check "a porta vem do CRM" grep -qx 'SMTP_PORT=465' "$SB/.env"
check "usuário vem do CRM" grep -qx 'SMTP_USER="contato@loja.com"' "$SB/.env"
check "senha com \$, aspa e barra sai escapada para o Compose" grep -qxF 'SMTP_PASS="p\$ss\"w\\d"' "$SB/.env"
check "remetente vira SMTP_ADMIN_EMAIL" grep -qx 'SMTP_ADMIN_EMAIL="nao-responda@loja.com"' "$SB/.env"
check "nome do remetente vai junto" grep -qx 'SMTP_SENDER_NAME="Loja X"' "$SB/.env"
check "o supabase-mail de mentira saiu" bash -c '! grep -q supabase-mail "$1"' _ "$SB/.env"
if [ -n "$DOCKER_REAL" ] && "$DOCKER_REAL" compose version >/dev/null 2>&1; then
  mkdir -p "$WORK/senha"; grep '^SMTP_PASS=' "$SB/.env" > "$WORK/senha/.env"
  printf 'services:\n  auth:\n    image: alpine:3.20\n    environment:\n      GOTRUE_SMTP_PASS: ${SMTP_PASS}\n' > "$WORK/senha/docker-compose.yml"
  lida="$(cd "$WORK/senha" && env -i PATH="$PATH" HOME="$HOME" "$DOCKER_REAL" compose config --format json 2>/dev/null \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["auth"]["environment"]["GOTRUE_SMTP_PASS"].replace("$$","$"))')"
  check "o Compose entrega a senha ao GoTrue byte a byte" igual "$lida" 'p$ss"w\d'
fi

env_sb_inicial
SMTP_HOST=smtp.env.com SMTP_PORT=587 SMTP_USERNAME=u SMTP_PASSWORD=s SMTP_FROM_EMAIL=a@env.com PSQL_SMTP='' smtp; rc=$?
check "sem linha no banco, cai no .env do CRM (como lib/email/config.ts)" \
  bash -c '[ "$1" -eq 0 ] && grep -qx "SMTP_HOST=\"smtp.env.com\"" "$2"' _ "$rc" "$SB/.env"
check "sem nome de remetente, usa o nome da instalação" grep -qx 'SMTP_SENDER_NAME="DeskcommCRM"' "$SB/.env"

env_sb_inicial
SMTP_HOST=smtp.env.com SMTP_FROM_EMAIL=a@env.com PSQL_SMTP='\x1f587\x1f\x1f\x1f\x1f\n' smtp; rc=$?
check "linha da tela VAZIA prevalece sobre o .env (e-mail desligado, rc=1)" test "$rc" -ne 0
check "e o .env do Supabase fica intacto" grep -qx 'SMTP_HOST=supabase-mail' "$SB/.env"

env_sb_inicial
PSQL_SMTP='smtp.loja.com\x1f587\x1fu\x1fs\x1f\x1f\n' smtp; rc=$?
check "host sem remetente é SMTP incompleto, como no CRM (rc=1)" test "$rc" -ne 0

env_sb_inicial
PSQL_SMTP='' smtp; rc=$?
check "CRM sem SMTP nem Resend: não inventa, sai 1 para quem chama avisar" test "$rc" -ne 0
check "e o .env do Supabase fica intacto" bash -c 'grep -qx "SMTP_HOST=supabase-mail" "$1" && grep -qx "SMTP_PASS=fake_mail_password" "$1"' _ "$SB/.env"

# Measured on a VPS v1.85.0: email ONLY by Resend (screen recorded), GoTrue no
# supabase-mail, and registration by invitation died in "Error sending confirmation email".
echo "(c2) sem SMTP, o GoTrue manda pela Resend do CRM:"
env_sb_inicial; rm -f "$FLAGS/envelope"
PSQL_RESEND='RESEND_API_KEY\x1ft\x1f\x1fc1fe\x1f1b\x1f7a\nRESEND_FROM_EMAIL\x1ff\x1fconvite@loja.com\x1f\x1f\x1f\n' \
  NODE_ABRE='re_daTela123' PSQL_SMTP='' smtp; rc=$?
check "Resend da tela: sincroniza (rc=0)" test "$rc" -eq 0
check "GoTrue aponta para o SMTP da Resend" grep -qx 'SMTP_HOST="smtp.resend.com"' "$SB/.env"
check "na porta 465" grep -qx 'SMTP_PORT=465' "$SB/.env"
check "usuário é 'resend'" grep -qx 'SMTP_USER="resend"' "$SB/.env"
check "senha é a chave aberta pelo app" grep -qx 'SMTP_PASS="re_daTela123"' "$SB/.env"
check "remetente é o RESEND_FROM_EMAIL da tela" grep -qx 'SMTP_ADMIN_EMAIL="convite@loja.com"' "$SB/.env"
check "o envelope chega ao Node pela entrada, não pela linha de comando" \
  bash -c 'grep -qx "c1fe 1b 7a" "$1" && ! grep -q c1fe "$2"' _ "$FLAGS/envelope" "$LOG"

env_sb_inicial
RESEND_API_KEY=re_doEnv RESEND_FROM_EMAIL=env@loja.com PSQL_RESEND='' PSQL_SMTP='' smtp; rc=$?
check "sem linha no banco, a Resend do .env vale (rc=0)" \
  bash -c '[ "$1" -eq 0 ] && grep -qx "SMTP_PASS=\"re_doEnv\"" "$2" && grep -qx "SMTP_ADMIN_EMAIL=\"env@loja.com\"" "$2"' _ "$rc" "$SB/.env"

env_sb_inicial
RESEND_API_KEY=re_doEnv RESEND_FROM_EMAIL=env@loja.com \
  PSQL_RESEND='RESEND_API_KEY\x1ft\x1f\x1fc1fe\x1f1b\x1f7a\n' NODE_ABRE='re_daTela123' PSQL_SMTP='' smtp
check "linha da tela vence o .env chave a chave (chave da tela, remetente do .env)" \
  bash -c 'grep -qx "SMTP_PASS=\"re_daTela123\"" "$1" && grep -qx "SMTP_ADMIN_EMAIL=\"env@loja.com\"" "$1"' _ "$SB/.env"

env_sb_inicial; touch "$FLAGS/envelope-falha"
RESEND_API_KEY=re_doEnv RESEND_FROM_EMAIL=env@loja.com \
  PSQL_RESEND='RESEND_API_KEY\x1ft\x1f\x1fc1fe\x1f1b\x1f7a\n' PSQL_SMTP='' smtp; rc=$?
rm -f "$FLAGS/envelope-falha"
check "envelope que não abre vale vazio, como no app (rc=1, sem cair no .env)" test "$rc" -ne 0
check "e o .env do Supabase fica intacto" grep -qx 'SMTP_HOST=supabase-mail' "$SB/.env"

env_sb_inicial
RESEND_API_KEY=re_doEnv RESEND_FROM_EMAIL=env@loja.com \
  PSQL_SMTP='smtp.loja.com\x1f587\x1fu\x1fs\x1fa@loja.com\x1f\n' smtp
check "com SMTP no CRM, a Resend não entra (o app também prefere o SMTP)" grep -qx 'SMTP_HOST="smtp.loja.com"' "$SB/.env"

# ════════════════════════════════════════════════════════════════════════════
echo "(d) o update.sh leva o Supabase à versão pinada:"
pinada="$(kit 'printf %s "$SUPABASE_REF"')"
UPSTREAM_LOG="$WORK/upstream.log"
{
  printf 'UPSTREAM_LOG=%q\nFLAGS=%q\n' "$UPSTREAM_LOG" "$FLAGS"
  cat <<'UP'
printf 'args=%s smtp_host=%s\n' "$*" "${SMTP_HOST-<ausente>}" >> "$UPSTREAM_LOG"
[ -f "$FLAGS/upstream-falha" ] && exit 1
printf 'ref=%s\n' "$2" > .supabase-version
UP
} > "$SB/update.sh"
atualiza() { PROJECT_DIR="$PROJ" kit 'atualizar_supabase_single_server' 2>&1; }

env_sb_inicial; printf 'ref=self-hosted/v0.8.0\n' > "$SB/.supabase-version"; : > "$UPSTREAM_LOG"; : > "$LOG"
rm -f "$SB/docker-compose.deskcomm.yml"
SMTP_HOST=smtp.do-crm.com atualiza >/dev/null; rc=$?
check "versão antiga: atualiza e termina bem" test "$rc" -eq 0
check "chama o update.sh oficial rumo à versão pinada, sem perguntar" contem "$UPSTREAM_LOG" "args=--to $pinada --yes"
check "o update.sh oficial roda sem o .env do CRM no ambiente" contem "$UPSTREAM_LOG" 'smtp_host=<ausente>'
check "o override do kit chega à instalação" cmp -s "$KIT_DIR/supabase-single-server.override.yml" "$SB/docker-compose.deskcomm.yml"
check "o nome do projeto fica gravado no .env do Supabase" grep -qx 'COMPOSE_PROJECT_NAME=deskcommcrm-supabase' "$SB/.env"
check "sobe o Supabase e espera ficar saudável" contem "$LOG" 'compose up -d --wait'

: > "$UPSTREAM_LOG"; : > "$LOG"
atualiza >/dev/null; rc=$?
check "já na versão pinada: não chama o update.sh oficial" test ! -s "$UPSTREAM_LOG"
check "mas sobe o Supabase do mesmo jeito (rc=0)" bash -c '[ "$1" -eq 0 ] && grep -qF "compose up -d --wait" "$2"' _ "$rc" "$LOG"

printf 'ref=self-hosted/v0.8.0\n' > "$SB/.supabase-version"; : > "$LOG"
touch "$FLAGS/upstream-falha"
saida="$(atualiza)"; rc=$?
rm -f "$FLAGS/upstream-falha"
check "update oficial falhou: o CRM segue atualizando (rc=0)" test "$rc" -eq 0
check "e diz que o Supabase ficou na versão de antes" grep -qF "stays on version self-hosted/v0.8.0" <<<"$saida"

: > "$LOG"
touch "$FLAGS/compose-falha"
atualiza >/dev/null; rc=$?
rm -f "$FLAGS/compose-falha"
check "Supabase que não sobe REPROVA (o update.sh para antes do banco)" test "$rc" -ne 0

mv "$SB/.env" "$SB/.env.bak"
atualiza >/dev/null; rc=$?
check "modo single-server sem o .env do Supabase é erro dito, não silêncio" test "$rc" -ne 0
mv "$SB/.env.bak" "$SB/.env"

# #1653 — the closure of direct registration on GoTrue arrives NOW in the update
# that brings it. The person executing this update is the OLD update.sh (bash
# continues reading the file it opened; a new line in the update.sh text does not
# run), and what it does after checkout — since v1.42.0, the first with single-server —
# is rereading _common.sh and calling this function. So it is here, in her body, that
# the effect has to happen; the case below proves the effect, not the position in the text.
atualiza_sm() { PROJECT_DIR="$PROJ" SUPABASE_DB_URL=postgresql://x@supabase-db/postgres kit 'atualizar_supabase_single_server' 2>&1; }
env_sb_inicial; printf 'DISABLE_SIGNUP=false\n' >> "$SB/.env"; : > "$LOG"
PSQL_SIGNUP='so_convite\n' atualiza_sm >/dev/null; rc=$?
check "so_convite: a atualização fecha o cadastro direto do GoTrue (rc=0)" \
  bash -c '[ "$1" -eq 0 ] && grep -qx "DISABLE_SIGNUP=true" "$2"' _ "$rc" "$SB/.env"
l_wait="$(grep -n 'compose up -d --wait' "$LOG" | head -1 | cut -d: -f1)"
l_auth="$(grep -n 'compose up -d --no-deps auth' "$LOG" | head -1 | cut -d: -f1)"
check "e reinicia o auth DEPOIS de subir o Supabase, para ele ler o valor novo" \
  test "${l_auth:-0}" -gt "${l_wait:-999}"
: > "$LOG"
PSQL_SIGNUP='so_convite\n' atualiza_sm >/dev/null
check "rodar de novo não reinicia o auth (idempotente)" nao_contem "$LOG" '--no-deps auth'
: > "$LOG"
PSQL_SIGNUP='aberto\n' atualiza_sm >/dev/null
check "voltou para aberto: a atualização reabre" \
  bash -c 'grep -qx "DISABLE_SIGNUP=false" "$1" && grep -qF -- "--no-deps auth" "$2"' _ "$SB/.env" "$LOG"
: > "$LOG"; touch "$FLAGS/compose-falha"
PSQL_SIGNUP='so_convite\n' atualiza_sm >/dev/null; rc=$?
rm -f "$FLAGS/compose-falha"
check "Supabase que não sobe: reprova sem mexer no modo de cadastro" \
  bash -c '[ "$1" -ne 0 ] && grep -qx "DISABLE_SIGNUP=false" "$2"' _ "$rc" "$SB/.env"

# Resend as SMTP for GoTrue arrives NOW in the update that brings it, via the same path
# as #1653: the new body of this function, not the call from the old update.sh.
# DISABLE_SIGNUP already in the mode value: without it, the registration synchronizer also
# restarts the auth in the 1st round, and the restart case would be green without the SMTP case.
env_sb_inicial; printf 'DISABLE_SIGNUP=false\n' >> "$SB/.env"; : > "$LOG"
RESEND_API_KEY=re_doEnv RESEND_FROM_EMAIL=env@loja.com PSQL_RESEND='' PSQL_SMTP='' atualiza_sm >/dev/null; rc=$?
check "Resend sem SMTP: a atualização leva a Resend ao GoTrue (rc=0)" \
  bash -c '[ "$1" -eq 0 ] && grep -qx "SMTP_HOST=\"smtp.resend.com\"" "$2"' _ "$rc" "$SB/.env"
check "e reinicia o auth para ele ler o SMTP novo" contem "$LOG" '--no-deps auth'
: > "$LOG"
RESEND_API_KEY=re_doEnv RESEND_FROM_EMAIL=env@loja.com PSQL_RESEND='' PSQL_SMTP='' atualiza_sm >/dev/null
check "rodar de novo com o mesmo SMTP não reinicia o auth" nao_contem "$LOG" '--no-deps auth'

echo "update.sh chama tudo isso no lugar certo:"
U="$KIT_DIR/update.sh"
l_guarda="$(grep -n 'recusar_supabase_de_outra_arvore ||' "$U" | cut -d: -f1)"
l_smtp="$(grep -n 'if sincronizar_smtp_do_gotrue' "$U" | cut -d: -f1)"
l_procura="$(grep -nFx 'step "Looking for updates"' "$U" | cut -d: -f1)"
l_resource="$(grep -n '^source "$KIT_DIR/_common.sh"' "$U" | tail -1 | cut -d: -f1)"
l_atualiza="$(grep -n 'atualizar_supabase_single_server ||' "$U" | cut -d: -f1)"
l_banco="$(grep -n '^  manutencao_sobe' "$U" | head -1 | cut -d: -f1)"
check "guarda do Supabase e SMTP antes de decidir versão (\"nada a atualizar\" também entrega o SMTP)" \
  test "${l_guarda:-999}" -lt "${l_procura:-0}" -a "${l_smtp:-999}" -lt "${l_procura:-0}"
check "Supabase atualizado com as funções do código NOVO e antes do banco" \
  test "${l_atualiza:-0}" -gt "${l_resource:-999}" -a "${l_atualiza:-999}" -lt "${l_banco:-0}"
for l in "$l_guarda" "$l_atualiza"; do
  check "a linha $l só vale no modo single-server" \
    bash -c 'awk -v l="$2" "NR<l && /^if \\[ \"\\$\\{SINGLE_SERVER:-0\\}\" = \"1\" \\]; then\$/{a=NR} NR<l && /^fi\$/{f=NR} END{exit !(a>f)}" "$1"' _ "$U" "$l"
done

# #2755 — the SMTP warning tells you to configure AND run update.sh again, and says
# why: the app doesn't take SMTP from /admin/email to GoTrue, it's update.sh's own
# `sincronizar_smtp_do_gotrue` that takes it. Removing the "rode de novo" would
# leave the owner setting up the screen and waiting for an email that never comes.
# The block is measured ISOLATED (awk up to its `fi`): the entire update.sh has other
# orders of "rode de novo", and covering the entire file would measure the wrong phrase.
echo "o aviso de SMTP do update.sh manda configurar e atualizar, e diz por quê (#2755):"
AVISO_SMTP="$WORK/aviso-smtp.txt"
awk '/^  if sincronizar_smtp_do_gotrue; then$/{f=1} f{print} f&&/^  fi$/{exit}' "$U" > "$AVISO_SMTP"
check "achei o bloco do aviso — sem ele os casos abaixo medem nada" test -s "$AVISO_SMTP"
check "o aviso diz para configurar em /admin/email" contem "$AVISO_SMTP" "Set it up in /admin/email"
check "e manda rodar o update.sh de novo" contem "$AVISO_SMTP" "run bash hostgator-setup-kit/update.sh again"
check "e diz o porquê: é ele que leva o SMTP ao login" contem "$AVISO_SMTP" "carries the SMTP to the login service"
# Just the printed sentence: the block's comment cites the panel to explain the absence.
grep -F 'c_ylw "⚠ No SMTP in the CRM:' "$AVISO_SMTP" > "$WORK/aviso-smtp-frase.txt"
check "achei a frase impressa do aviso" test -s "$WORK/aviso-smtp-frase.txt"
check "e não manda para o painel de Atualização, cujo botão só aparece com versão nova" nao_contem "$WORK/aviso-smtp-frase.txt" "update panel"

# #2755 — the SAME fix to update.sh output reaches the installer's
# final screen. Previously "Configure em /admin/email e rode: bash
# hostgator-setup-kit/update.sh" instructed users to run it without
# explaining why, making the command appear arbitrary. Again, use the
# ISOLATED block (awk through its `fi`) — the complete installer has other
# warnings, so searching the entire file would measure the wrong sentence.
S="$KIT_DIR/install-single-server.sh"
echo "a tela final do instalador diz por que rodar o update.sh (#2755):"
AVISO_INSTALL="$WORK/aviso-smtp-install.txt"
awk '/^if sincronizar_smtp_do_gotrue; then$/{f=1} f{print} f&&/^fi$/{exit}' "$S" > "$AVISO_INSTALL"
check "achei o bloco do aviso do instalador — sem ele os casos abaixo medem nada" test -s "$AVISO_INSTALL"
check "o aviso diz para configurar em /admin/email" contem "$AVISO_INSTALL" "Configure SMTP at /admin/email"
check "e manda rodar o update.sh" contem "$AVISO_INSTALL" "run bash hostgator-setup-kit/update.sh"
check "e diz o porquê: é ele que leva o SMTP ao serviço de login" contem "$AVISO_INSTALL" "to apply it to the login service"
check "a frase antiga, que mandava rodar sem motivo, sumiu" nao_contem "$AVISO_INSTALL" "run: bash hostgator-setup-kit/update.sh"

[ "$FAILS" -eq 0 ] || { echo "✖ $FAILS falha(s)" >&2; exit 1; }
echo 'ok: single-server não colide, faz backup dos anexos, manda e-mail e atualiza o Supabase'
