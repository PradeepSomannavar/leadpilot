#!/usr/bin/env bash
# #2099 — single-server installation behind an OWN reverse proxy (Traefik or
# Nginx Proxy Manager) already occupying the ports 80/443 — the topology that
# the kit's `unico_traefik()` documents (Traefik on `--network host`, Hostinger).
#
# Dois defeitos, dois blocos aqui:
#
#   1. install-single-server.sh gravava `REVERSE_PROXY=caddy` fixo, sobrepondo
#      the `REVERSE_PROXY=traefik` exported in the environment of whoever
#      called the installer — the choice disappeared from the recorded .env.
#   2. `dc()` and `dc_files()` from _common.sh returned BEFORE the proxy selector
#      when SINGLE_SERVER=1, then
#      `docker-compose.traefik.yml` (or npm) was never applied: the
#      single-server Caddy went up and lost the 80/443 bind to the hosting proxy.
#
#   bash tests/shell/single-server-traefik.test.sh
#
# Nothing here touches the machine of the person running it: `docker` is a
# double that only records the command it received, and the installer line
# is executed in a disposable .env in $WORK. No Docker, no network, no suite.
set -uo pipefail
unset COMPOSE_PROJECT_NAME SINGLE_SERVER REVERSE_PROXY PSQL_DOCKER_NETWORK

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
KIT_DIR="$ROOT/hostgator-setup-kit"
INSTALLER="$KIT_DIR/install-single-server.sh"
WORK="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$WORK"' EXIT

FAILS=0
check() {  # check <description> <command...>
  local d="$1"; shift
  if "$@"; then printf '  ✓ %s\n' "$d"; else printf '  ✗ %s\n' "$d"; FAILS=$((FAILS + 1)); fi
}
igual() { [ "$1" = "$2" ] || { printf '    esperado [%s], veio [%s]\n' "$2" "$1"; return 1; }; }
tem() { case "$1" in *"$2"*) return 0 ;; *) printf '    [%s] não está em [%s]\n' "$2" "$1"; return 1 ;; esac; }

# ── docker's double: registers the command, nothing ever goes up ─────────────────────
export DUBLE_LOG="$WORK/docker.log"
mkdir -p "$WORK/bin"
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "${DUBLE_LOG:?}"
exit 0
STUB
chmod +x "$WORK/bin/docker"
PATH="$WORK/bin:$PATH"

# ════════════════════════════════════════════════════════════════════════════
# (1) What the installer WRITE to the .env — with the installer's REAL line.
# ════════════════════════════════════════════════════════════════════════════
# The line is read from install-single-server.sh and actually
# executed (with set_env_var from _common.sh), in a disposable .env: if
# the installer writes fixed `caddy` again, the proxy cases fall alone.
linha_do_instalador="$(grep -E '^[[:space:]]*set_env_var "\$app_env" REVERSE_PROXY ' \
  "$INSTALLER" | head -1)"
cat > "$WORK/grava.sh" <<'GRAVA'
set -uo pipefail
. "$1"
app_env="$2"
eval "$3"
GRAVA

env_gravado() {  # env_gravado <traefik|npm|__ausente__> → a linha REVERSE_PROXY= do .env
  local dir="$WORK/env-$1-$RANDOM" escolha="$1"
  mkdir -p "$dir"; : > "$dir/.env"
  if [ "$escolha" = __ausente__ ]; then
    env -u REVERSE_PROXY bash "$WORK/grava.sh" \
      "$KIT_DIR/_common.sh" "$dir/.env" "$linha_do_instalador" >/dev/null 2>&1 || true
  else
    REVERSE_PROXY="$escolha" bash "$WORK/grava.sh" \
      "$KIT_DIR/_common.sh" "$dir/.env" "$linha_do_instalador" >/dev/null 2>&1 || true
  fi
  grep -E '^REVERSE_PROXY=' "$dir/.env" | tail -1 || printf 'LINHA_AUSENTE'
}

echo "install-single-server.sh: o .env gravado guarda a escolha do ambiente"
check "REVERSE_PROXY=traefik exportado termina gravado como traefik (não caddy)" \
  igual "$(env_gravado traefik)" 'REVERSE_PROXY=traefik'
check "REVERSE_PROXY=npm exportado termina gravado como npm" \
  igual "$(env_gravado npm)" 'REVERSE_PROXY=npm'
check "controle: sem REVERSE_PROXY no ambiente o padrão segue sendo caddy" \
  igual "$(env_gravado __ausente__)" 'REVERSE_PROXY=caddy'

# ════════════════════════════════════════════════════════════════════════════
# (2) What dc()/dc_files() MOUNT in single-server mode
# ════════════════════════════════════════════════════════════════════════════
dc_de() {  # dc_de <single|comum> <traefik|npm|ausente> <dc|dc_files> → o comando/lista
  local modo="$1" proxy="$2" fn="$3" vars=()
  if [ "$modo" = single ]; then vars+=(SINGLE_SERVER=1); else vars+=(SINGLE_SERVER=0); fi
  [ "$proxy" = ausente ] || vars+=("REVERSE_PROXY=$proxy")
  : > "$DUBLE_LOG"
  if [ "$fn" = dc ]; then
    env "${vars[@]}" bash -c '. "$1"; dc up -d' _ "$KIT_DIR/_common.sh" >/dev/null 2>&1 || true
    head -1 "$DUBLE_LOG"
  else
    env "${vars[@]}" bash -c '. "$1"; dc_files' _ "$KIT_DIR/_common.sh" 2>/dev/null || true
  fi
}

echo "dc()/dc_files() com SINGLE_SERVER=1: o overlay do proxy entra"
check "dc single-server + traefik aplica o docker-compose.traefik.yml" \
  tem "$(dc_de single traefik dc)" '-f docker-compose.traefik.yml'
check "dc single-server + npm aplica o docker-compose.npm.yml" \
  tem "$(dc_de single npm dc)" '-f docker-compose.npm.yml'
check "dc_files single-server + traefik lista o docker-compose.traefik.yml" \
  tem "$(dc_de single traefik dc_files)" '-f docker-compose.traefik.yml'
check "controle: dc single-server sem REVERSE_PROXY é o comando de hoje" \
  igual "$(dc_de single ausente dc)" \
  'compose -f docker-compose.prod.yml -f docker-compose.single-server.yml up -d'
check "controle: dc_files single-server sem REVERSE_PROXY é a lista de hoje" \
  igual "$(dc_de single ausente dc_files)" \
  '-f docker-compose.prod.yml -f docker-compose.single-server.yml'
check "controle: no modo comum nada muda (traefik segue aplicado em dc)" \
  tem "$(dc_de comum traefik dc)" '-f docker-compose.traefik.yml'
check "controle: no modo comum nada muda (traefik segue listado em dc_files)" \
  igual "$(dc_de comum traefik dc_files)" \
  '-f docker-compose.prod.yml -f docker-compose.traefik.yml'

echo
if [[ "$FAILS" -ne 0 ]]; then
  printf '%d caso(s) reprovado(s)\n' "$FAILS"
  exit 1
fi
echo "todos os casos passaram"
