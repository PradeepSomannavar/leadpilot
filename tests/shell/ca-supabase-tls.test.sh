#!/usr/bin/env bash
# It proves the DECLARED path of the Supabase CA (#829): a single variable
# (`SUPABASE_SSL_ROOT_CERT`, in the .env) feeds the three consumers that the
# issue lists — the runtime (app/worker/scheduler), the Postgres ephemeral
# clients of the kit (`docker run postgres:17-alpine psql`) and the diagnosis, which
# has to SAY what is missing instead of returning just `SELF_SIGNED_CERT_IN_CHAIN`.
#
#   bash tests/shell/ca-supabase-tls.test.sh
#
# Nothing here touches the machine: `docker` is a double that only records the
# arguments it received (it is through them that it reads what the kit WOULD TELL it to
# do) and returns 0. No container, no network, no file outside the temporary directory.
#
# What is under test:
#   1. Without declared CA, `pg_container` continues as it always was (without mount,
#      without PGSSLROOTCERT) — the existing installation does not change its behavior.
#   2. With the CA declared, EVERY ephemeral client in the kit receives the mounted file
#      read-only + PGSSLROOTCERT (libpq), with absolute path.
#   3. Idempotence: two executions assemble once; the connection password
#      string never appears in what the kit sends to docker (without secret in log).
#   4. CA declared with NON-EXISTENT file does not become broken mount: a helper
#      refuses and the message mentions SUPABASE_SSL_ROOT_CERT and the path.
#   5. The diagnosis (healthcheck.sh) without CA explains exactly the variable that
#      missing — is the issue's criteria.
#   6. With CA, the kit's TLS test passes: psql exits with sslmode=verify-full and
#      sslrootcert pointing to the mounted file
#      (string and hostname checking on, not off).
#   7. `dc()`/`dc_files()` take runtime overlay ONLY when CA is ready
#      — and the message that teaches the command matches what the kit runs.
#   8. O overlay entrega NODE_EXTRA_CA_CERTS + volume :ro em app, worker e
#      scheduler; the install.sh (twin, runs before the clone) goes together.
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
KIT="$REPO_ROOT/hostgator-setup-kit"
FAILS=0

check() {  # check <description> <command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# ── `docker` double: only records the arguments ──────────────────────────────
mkdir -p "$WORK/bin"
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
exit 0
STUB
chmod +x "$WORK/bin/docker"
export PATH="$WORK/bin:$PATH"
DOCKER_LOG="$WORK/docker.log"
export DOCKER_LOG

# Absolute path BEFORE any cd — `${BASH_SOURCE[0]}` is relative to cwd
# whoever invoked it (same trap as update-guard.test.sh).
KIT_REAL="$(cd "$KIT" && pwd)"

# Run a kit function with docker's stunt double on the PATH and
# the controlled environment. The `. _common.sh` brings the `set
# -euo pipefail` along: it's the real kit, and it's the one under test.
roda_kit() {  # roda_kit <variables NAME=value...> -- <command...>
  local -a vars=()
  while [ "$1" != "--" ]; do vars+=("$1"); shift; done
  shift
  : > "$DOCKER_LOG"
  ( cd "$PROJ" && env -i PATH="$PATH" HOME="$HOME" DOCKER_LOG="$DOCKER_LOG" \
      ${vars[@]+"${vars[@]}"} bash -c ". '$KIT_REAL/_common.sh'; $*" ) 2>&1
}

# ── Fake installation: compose + .env + CA ───────────────────────────────
PROJ="$WORK/projeto"
mkdir -p "$PROJ"
# shellcheck disable=SC2016  # ${APP_IMAGE} é literal DENTRO do compose
printf 'services:\n  app:\n    image: ${APP_IMAGE:-x}\n  worker:\n    image: ${WORKER_IMAGE:-x}\n  scheduler:\n    image: ${SCHEDULER_IMAGE:-x}\n' \
  > "$PROJ/docker-compose.prod.yml"
cat > "$PROJ/.env" <<'ENV'
APP_IMAGE=exemplo/deskcommcrm:1.0.0
SUPABASE_DB_URL=postgresql://postgres.ref:SENHA-SUPER-SECRETA@aws-0.sa-east-1.pooler.supabase.com:5432/postgres
NEXT_PUBLIC_SUPABASE_URL=https://ref.supabase.co
ENV
chmod 600 "$PROJ/.env"
# The real project has the overlay in the SAME checkout as the kit (dc() checks
# this); the fixture creates a placeholder — the actual file is inspected in the 6 case.
printf 'services: {}\n' > "$PROJ/docker-compose.supabase-ca.yml"

CERTS="$WORK/certs"
mkdir -p "$CERTS"
CA="$CERTS/prod-ca-2021.crt"
printf -- '-----BEGIN CERTIFICATE-----\nMIIFakeFixtureNaoEumaCAdeVerdade\n-----END CERTIFICATE-----\n' > "$CA"

# ── 1. Without declared CA: nothing changes ────────────────────── ──────────────────────
echo "── 1. Sem SUPABASE_SSL_ROOT_CERT o kit continua como sempre foi"
saida="$(roda_kit SUPABASE_SSL_ROOT_CERT= -- "pg_container postgres:17-alpine psql 'postgresql://u:***@h:5432/pg' -tAc 'select 1'")"
check "o psql efêmero sai normalmente" grep -q "run --rm postgres:17-alpine psql" "$DOCKER_LOG"
check "sem mount nenhum" bash -c "! grep -q -- ':ro' '$DOCKER_LOG'"
check "sem PGSSLROOTCERT" bash -c "! grep -q 'PGSSLROOTCERT' '$DOCKER_LOG'"
# Proof of the truth of the message: new helper, still non-existent —
# it is the one that holds the red in this suite until the fix exists.
msg="$(roda_kit SUPABASE_SSL_ROOT_CERT= -- "ca_do_supabase" 2>&1 || true)"
check "ca_do_supabase sem variável explica o que falta, com o nome da variável" \
  bash -c 'printf "%s" "$1" | grep -q SUPABASE_SSL_ROOT_CERT' _ "$msg"

# ── 2. With declared CA: mount :ro + PGSSLROOTCERT in ALL ephemeral psql ──────
echo "── 2. Com a CA declarada, o cliente efêmero recebe o arquivo"
saida="$(roda_kit SUPABASE_SSL_ROOT_CERT="$CA" -- "pg_container postgres:17-alpine psql 'postgresql://u:***@h:5432/pg' -tAc 'select 1'")"
check "monta a CA somente-leitura no caminho fixo do contêiner" \
  grep -q -- "-v $CA:/etc/deskcomm/ca/supabase-ca.crt:ro" "$DOCKER_LOG"
check "passa PGSSLROOTCERT para o libpq" \
  grep -q -- "-e PGSSLROOTCERT=/etc/deskcomm/ca/supabase-ca.crt" "$DOCKER_LOG"
check "a ordem dos argumentos preserva o comando (psql por último)" \
  bash -c "grep -q 'psql postgresql://u:\*\*\*@h:5432/pg -tAc select 1' '$DOCKER_LOG'"
check "a senha da connection string NÃO aparece no que foi para o docker" \
  bash -c "! grep -q 'SENHA-SUPER-SECRETA' '$DOCKER_LOG'"

# Idempotence: a second call mounts ONCE (does not accumulate flags).
roda_kit SUPABASE_SSL_ROOT_CERT="$CA" -- "pg_container postgres:17-alpine psql u -tAc 'select 1'" >/dev/null
check "duas execuções => um mount por execução (sem duplicação)" \
  test "$(grep -c -- ":ro" "$DOCKER_LOG")" -eq 1

# ── 3. Relative path resolves to absolute (the docker requires it) ───────────
echo "── 3. Caminho relativo vira absoluto"
saida="$( (cd "$CERTS" && env -i PATH="$PATH" HOME="$HOME" DOCKER_LOG="$DOCKER_LOG" \
  SUPABASE_SSL_ROOT_CERT=prod-ca-2021.crt bash -c ". '$KIT_REAL/_common.sh'; ca_do_supabase" 2>&1) )"
# `env -i` discards the PWD, and bash recalculates the PHYSICAL path: on macOS
# mktemp returns /var/..., which is a symlink of /private/var/... The comparison is
# with the physical one, which is what the helper (correctly absolute) returns in both SOs.
check "a helper devolve o caminho absoluto" test "$saida" = "$(cd "$CERTS" && pwd -P)/prod-ca-2021.crt"

# ── 4. CA declared but file NON-EXISTENT: refuses with variable name ────
echo "── 4. Arquivo inexistente não vira mount quebrado"
msg="$(roda_kit SUPABASE_SSL_ROOT_CERT="$CERTS/sumiu.crt" -- "ca_do_supabase" 2>&1 || true)"
check "a recusa cita SUPABASE_SSL_ROOT_CERT" \
  bash -c 'printf "%s" "$1" | grep -q SUPABASE_SSL_ROOT_CERT' _ "$msg"
check "e cita o caminho que não existe" \
  bash -c 'printf "%s" "$1" | grep -q sumiu.crt' _ "$msg"
saida="$(roda_kit SUPABASE_SSL_ROOT_CERT="$CERTS/sumiu.crt" -- "pg_container postgres:17-alpine psql u")"
check "e o psql sai SEM mount apontando para arquivo inexistente" \
  bash -c "! grep -q 'sumiu.crt' '$DOCKER_LOG'"

# ── 5. dc()/dc_files(): the runtime overlay ONLY enters when the CA is ready ────────
echo "── 5. Overlay de runtime (app/worker/scheduler)"
roda_kit SUPABASE_SSL_ROOT_CERT= -- "dc ps" >/dev/null
check "sem CA: docker compose não recebe o overlay" \
  bash -c "! grep -q 'docker-compose.supabase-ca.yml' '$DOCKER_LOG'"
roda_kit SUPABASE_SSL_ROOT_CERT="$CA" -- "dc ps" >/dev/null
check "com CA: docker compose recebe -f docker-compose.supabase-ca.yml" \
  grep -q -- "-f docker-compose.supabase-ca.yml" "$DOCKER_LOG"
roda_kit SUPABASE_SSL_ROOT_CERT="$CERTS/sumiu.crt" -- "dc ps" >/dev/null
check "CA quebrada: o overlay NÃO entra (o compose recusaria o bind)" \
  bash -c "! grep -q 'docker-compose.supabase-ca.yml' '$DOCKER_LOG'"
dfiles="$(roda_kit SUPABASE_SSL_ROOT_CERT="$CA" -- "dc_files")"
check "dc_files ensina o MESMO comando que dc roda" \
  bash -c 'printf "%s" "$1" | grep -q -- "-f docker-compose.supabase-ca.yml"' _ "$dfiles"
dfiles="$(roda_kit SUPABASE_SSL_ROOT_CERT= -- "dc_files")"
check "dc_files sem CA não inventa o overlay" \
  bash -c '! printf "%s" "$1" | grep -q "docker-compose.supabase-ca.yml"' _ "$dfiles"

# ── 6. O overlay existe e entrega o runtime ──────────────────────────────────
echo "── 6. docker-compose.supabase-ca.yml"
OVERLAY="$REPO_ROOT/docker-compose.supabase-ca.yml"
check "o arquivo existe na raiz (ao lado dos demais overlays)" test -f "$OVERLAY"
for svc in app worker scheduler; do
  check "declara o serviço $svc" grep -q "^  $svc:" "$OVERLAY"
done
check "NODE_EXTRA_CA_CERTS aponta para o caminho fixo dentro do contêiner" \
  grep -q "NODE_EXTRA_CA_CERTS: /etc/deskcomm/ca/supabase-ca.crt" "$OVERLAY"
check "o volume é somente-leitura" grep -q "read_only: true" "$OVERLAY"
check "a fonte do bind vem da MESMA variável declarada" \
  grep -q 'source: ${SUPABASE_SSL_ROOT_CERT}' "$OVERLAY"
check "o compose interpolate a variável do .env (sem default que esconda erro)" \
  bash -c "! grep -q 'SUPABASE_SSL_ROOT_CERT:-' '$OVERLAY'"

# ── 7. healthcheck: the sister diagnosis ──────────────────────────────────────
echo "── 7. healthcheck.sh (diagnóstico)"
roda_healthcheck() {  # roda_healthcheck → stdout+stderr
  : > "$DOCKER_LOG"
  ( cd "$PROJ" && env -i PATH="$PATH" HOME="$HOME" DOCKER_LOG="$DOCKER_LOG" "$@" \
      bash "$KIT_REAL/healthcheck.sh" ) 2>&1
}
# Without CA in .env: this is the issue scenario — the diagnosis must point to the variable.
saida="$(roda_healthcheck)"
check "sem CA, o diagnóstico cita SUPABASE_SSL_ROOT_CERT" \
  bash -c 'printf "%s" "$1" | grep -q SUPABASE_SSL_ROOT_CERT' _ "$saida"
# The key is OPTIONAL: without it, the step informs and DOES NOT order any CA
# to be downloaded, not even in yellow — otherwise every existing installation
# would read a warning about something it does not need. Only the TLS step
# section counts (the other steps have their own yellow color, for other reasons).
secao_tls() { printf '%s' "$1" | awk '/TLS do banco/{p=1} p'; }
saida="$(roda_healthcheck FORCE_COLOR=1)"
check "sem CA, o passo TLS não manda baixar a CA (a chave é opcional)" \
  bash -c '! printf "%s" "$1" | grep -qiE "curl|prod-ca-2021"' _ "$(secao_tls "$saida")"
check "sem CA, o passo TLS não sai em amarelo (é informação, não aviso)" \
  bash -c '! printf "%s" "$1" | grep -qF "$(printf "\033[33m")"' _ "$(secao_tls "$saida")"

# With CA declared NO .env (the documented path): TLS test passes.
printf 'SUPABASE_SSL_ROOT_CERT=%s\n' "$CA" >> "$PROJ/.env"
saida="$(roda_healthcheck)"
check "com CA, o teste TLS do kit roda com sslmode=verify-full" \
  grep -q "sslmode=verify-full" "$DOCKER_LOG"
check "com sslrootcert apontando para o arquivo montado" \
  grep -q "sslrootcert=/etc/deskcomm/ca/supabase-ca.crt" "$DOCKER_LOG"
check "e a tela diz que o TLS foi verificado" \
  grep -qF "✓ database TLS verified" <<<"$saida"
check "sem ecoar a senha do banco na tela do diagnóstico" \
  bash -c '! printf "%s" "$1" | grep -q SENHA-SUPER-SECRETA' _ "$saida"
# According to `up`/healthcheck: same argv, without accumulating mount (overlay idempotence).
roda_healthcheck >/dev/null
check "repetir não duplica o mount" \
  test "$(grep -c -- ':ro' "$DOCKER_LOG")" -le 1
# Single-server: the database is the local Postgres, and the cloud CA does not
# apply — even with the key in the .env, the step does not run verify-full against it.
saida="$(roda_healthcheck SINGLE_SERVER=1)"
check "single-server: o passo TLS não testa o Postgres local com a CA da nuvem" \
  bash -c "! grep -q 'sslmode=verify-full' '$DOCKER_LOG'"
check "single-server: e diz que não se aplica" \
  grep -qF "doesn't apply: in single-server" <<<"$(secao_tls "$saida")"

# ── 8. install.sh (twin, runs before clone) ───────────────────────────────
echo "── 8. install.sh acompanha _common.sh"
check "install.sh tem a helper gêmea ca_do_supabase" \
  grep -q "^ca_do_supabase()" "$KIT/install.sh"
check "a gêmea também cita SUPABASE_SSL_ROOT_CERT na recusa" \
  bash -c 'awk "/^ca_do_supabase\(\) \{/,/^\}/" "$1" | grep -q SUPABASE_SSL_ROOT_CERT' _ "$KIT/install.sh"
check "a gêmea de pg_container monta a CA como a de _common.sh" \
  bash -c 'awk "/^pg_container\(\) \{/,/^\}/" "$1" | grep -q PGSSLROOTCERT' _ "$KIT/install.sh"
check "v_db_url explica a CA quando o Postgres recusa o certificado" \
  bash -c 'awk "/^v_db_url\(\) \{/,/^\}/" "$1" | grep -q SUPABASE_SSL_ROOT_CERT' _ "$KIT/install.sh"
check "a explicação fica no ramo do erro de certificado, não em qualquer falha" \
  bash -c 'awk "/^v_db_url\(\) \{/,/^\}/" "$1" | grep -q "\[Cc\]ertificate\|\[Cc\]ertificado"' _ "$KIT/install.sh"

# v_db_url's certificate branch for BEHAVIOR, not text: the
# actual function (extracted from install.sh) with psql swapped for
# a double that returns the given output. A broad standard like
# *SSL* hijacked the diagnosis of wrong password and network failure.
classifica_db_url() {  # classifica_db_url <psql output> → the chosen line 👉
  SAIDA_PG="$1" bash -c '
    t() { printf "%s" "$1"; }
    pg_container() { printf "%s" "$SAIDA_PG"; return 1; }
    ca_do_supabase() { return 1; }
    eval "$(awk "/^v_db_url\(\) \{/,/^\}/" "$1")"
    v_db_url "postgresql://postgres.ref:x@aws-0-sa-east-1.pooler.supabase.com:5432/postgres"
  ' _ "$KIT/install.sh" | grep "👉"
}
r="$(classifica_db_url 'connection to server failed: SSL error: certificate verify failed')"
check "v_db_url: falha de verificação de certificado cai no ramo da CA" \
  bash -c 'printf "%s" "$1" | grep -q "certificado TLS"' _ "$r"
r="$(classifica_db_url 'connection to server failed: FATAL:  password authentication failed for user "postgres"
connection to server failed: FATAL:  SSL connection is required')"
check "v_db_url: senha errada citando SSL continua no ramo da SENHA" \
  bash -c 'printf "%s" "$1" | grep -q "Senha do banco errada"' _ "$r"
r="$(classifica_db_url 'connection to server failed: SSL SYSCALL error: Connection reset by peer')"
check "v_db_url: SSL SYSCALL (rede) não vira falha de certificado" \
  bash -c '! printf "%s" "$1" | grep -q "certificado TLS"' _ "$r"

# ── 9. Key documentation ──────────────────────── ─────────────────────────
echo "── 9. Documentação"
check ".env.example documenta SUPABASE_SSL_ROOT_CERT" \
  grep -q "^SUPABASE_SSL_ROOT_CERT=" "$REPO_ROOT/.env.example"
check "o doc do kit explica o caminho (README.md)" \
  grep -q "SUPABASE_SSL_ROOT_CERT" "$KIT/README.md"

echo
if [ "$FAILS" -eq 0 ]; then echo "OK — todas as provas passaram."; else echo "FALHOU — $FAILS prova(s)."; fi
exit $((FAILS > 0))
