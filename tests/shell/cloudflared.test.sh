#!/usr/bin/env bash
# Cloudflare Tunnel (installation behind NAT): REVERSE_PROXY=cloudflared.
#
#   bash tests/shell/cloudflared.test.sh
#
# It covers what the kit needs to know and cannot grow old in silence:
#   1. dc()/dc_files() enter docker-compose.cloudflared.yml ONLY in this mode;
#   2. garantir_rede_do_proxy does not require external network (cloudflared goes up on the network
#      internal of compose);
#   3. install.sh requires the token, writes CLOUDFLARE_TUNNEL_TOKEN and rejects
#      single-server; install-single-server.sh
#      refuses; update.sh does not recreate the Caddy.
#
# Nothing here touches the machine of the person running it: `docker` is a double
# that only registers the command, and the guards are checked in the TEXT of the
# scripts (it's wiring, not behavior — the behavior of dc() is actually exercised).
set -uo pipefail
unset COMPOSE_PROJECT_NAME SINGLE_SERVER REVERSE_PROXY CLOUDFLARE_TUNNEL_TOKEN

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
KIT_DIR="$ROOT/hostgator-setup-kit"
WORK="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$WORK"' EXIT

FAILS=0
check() {  # check <description> <command...>
  local d="$1"; shift
  if "$@"; then printf '  ✓ %s\n' "$d"; else printf '  ✗ %s\n' "$d"; FAILS=$((FAILS + 1)); fi
}
igual() { [ "$1" = "$2" ] || { printf '    esperado [%s], veio [%s]\n' "$2" "$1"; return 1; }; }
tem() { case "$1" in *"$2"*) return 0 ;; *) printf '    [%s] não está em [%s]\n' "$2" "$1"; return 1 ;; esac; }
nao_tem() { case "$1" in *"$2"*) printf '    [%s] NÃO deveria estar em [%s]\n' "$2" "$1"; return 1 ;; *) return 0 ;; esac; }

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
# (1) What dc()/dc_files() ASSEMBLE in common mode
# ════════════════════════════════════════════════════════════════════════════
dc_de() {  # dc_de <proxy> <dc|dc_files> → command/list
  local proxy="$1" fn="$2" vars=()
  [ "$proxy" = ausente ] || vars+=("REVERSE_PROXY=$proxy")
  : > "$DUBLE_LOG"
  if [ "$fn" = dc ]; then
    env "${vars[@]}" bash -c '. "$1"; dc up -d' _ "$KIT_DIR/_common.sh" >/dev/null 2>&1 || true
    head -1 "$DUBLE_LOG"
  else
    env "${vars[@]}" bash -c '. "$1"; dc_files' _ "$KIT_DIR/_common.sh" 2>/dev/null || true
  fi
}

echo "dc()/dc_files(): o override do Cloudflare entra só no modo cloudflared"
check "dc cloudflared aplica o docker-compose.cloudflared.yml" \
  tem "$(dc_de cloudflared dc)" '-f docker-compose.cloudflared.yml'
check "dc_files cloudflared lista o docker-compose.cloudflared.yml" \
  tem "$(dc_de cloudflared dc_files)" '-f docker-compose.cloudflared.yml'
check "controle: dc caddy (default) NÃO aplica o override do Cloudflare" \
  nao_tem "$(dc_de caddy dc)" '-f docker-compose.cloudflared.yml'
check "controle: dc_files caddy NÃO lista o override do Cloudflare" \
  nao_tem "$(dc_de caddy dc_files)" '-f docker-compose.cloudflared.yml'
check "controle: dc traefik não confunde os overlays" \
  nao_tem "$(dc_de traefik dc_files)" '-f docker-compose.cloudflared.yml'

# THE TWIN of install.sh — it runs BEFORE the clone, so it has its own copy of
# dc()/dc_files(); If you change one without the other, the installation uploads the wrong
# compose. `INSTALL_SH_LIB=1` only loads the functions (the return is before any effect).
dc_install() {  # dc_install <proxy> → 1st line of the stunt log (the mounted command)
  : > "$DUBLE_LOG"
  PATH="$WORK/bin:$PATH" REVERSE_PROXY="$1" bash -c '
    . "$1/_common.sh"
    INSTALL_SH_LIB=1 . "$1/install.sh"
    dc up -d
  ' _ "$KIT_DIR" >/dev/null 2>&1 || true
  head -1 "$DUBLE_LOG"
}
dc_install_files() {  # dc_install_files <proxy> → the list of -f
  PATH="$WORK/bin:$PATH" REVERSE_PROXY="$1" bash -c '
    . "$1/_common.sh"
    INSTALL_SH_LIB=1 . "$1/install.sh"
    dc_files
  ' _ "$KIT_DIR" 2>/dev/null || true
}
check "install.sh: a gêmea de dc() aplica o overlay do Cloudflare" \
  tem "$(dc_install cloudflared dc)" '-f docker-compose.cloudflared.yml'
check "install.sh: a gêmea de dc_files() lista o overlay do Cloudflare" \
  tem "$(dc_install_files cloudflared)" '-f docker-compose.cloudflared.yml'
check "install.sh: a gêmea NÃO aplica o overlay sem REVERSE_PROXY=cloudflared" \
  nao_tem "$(dc_install_files caddy)" '-f docker-compose.cloudflared.yml'

# ════════════════════════════════════════════════════════════════════════════
# (2) garantir_rede_do_proxy: cloudflared does not use external network
# ════════════════════════════════════════════════════════════════════════════
# Double that responds "rede inexistente" to any inspect: if the function
# tried to check an external network, it would die asking for TRAEFIK_NETWORK.
mkdir -p "$WORK/bin-eu"
cat > "$WORK/bin-eu/docker" <<'STUB'
#!/usr/bin/env bash
exit 1
STUB
chmod +x "$WORK/bin-eu/docker"
: > "$DUBLE_LOG"
if (PATH="$WORK/bin-eu:$PATH" REVERSE_PROXY=cloudflared PROJECT_DIR="$WORK" \
      bash -c '. "$1"; garantir_rede_do_proxy' _ "$KIT_DIR/_common.sh") >/dev/null 2>&1; then
  printf '  ✓ garantir_rede_do_proxy segue sem exigir rede externa\n'
else
  printf '  ✗ garantir_rede_do_proxy morreu pedindo rede externa (cloudflared não usa nenhuma)\n'; FAILS=$((FAILS + 1))
fi

# ════════════════════════════════════════════════════════════════════════════
# (3) The wiring of the scripts: guards, token and proxy recreation
# ════════════════════════════════════════════════════════════════════════════
echo "wiring do kit"
check "install.sh exige CLOUDFLARE_TUNNEL_TOKEN no modo cloudflared" \
  bash -c 'grep -q "REVERSE_PROXY=cloudflared exige CLOUDFLARE_TUNNEL_TOKEN" "$1"' _ "$KIT_DIR/install.sh"
check "install.sh recusa cloudflared no modo single-server" \
  bash -c 'grep -q "não é suportado no modo single-server" "$1"' _ "$KIT_DIR/install.sh"
check "install.sh grava CLOUDFLARE_TUNNEL_TOKEN no .env" \
  bash -c 'grep -qE "envq CLOUDFLARE_TUNNEL_TOKEN" "$1"' _ "$KIT_DIR/install.sh"
check "install-single-server.sh recusa cloudflared" \
  grep -qF "Single-server mode doesn't support REVERSE_PROXY=cloudflared" "$KIT_DIR/install-single-server.sh"
check "update.sh não recria o Caddy em modo cloudflared" \
  bash -c 'grep -qE "traefik\|npm\|cloudflared\)" "$1"' _ "$KIT_DIR/update.sh"
check "_common.sh declara COMPOSE_CLOUDFLARED" \
  bash -c 'grep -q "COMPOSE_CLOUDFLARED=" "$1"' _ "$KIT_DIR/_common.sh"
check "o overlay do Cloudflare existe e desliga o Caddy por profile" \
  bash -c 'grep -q "caddy-nao-usado-com-proxy-externo" "$1"' _ "$ROOT/docker-compose.cloudflared.yml"

echo
if [[ "$FAILS" -ne 0 ]]; then
  printf '%d caso(s) reprovado(s)\n' "$FAILS"
  exit 1
fi
echo "todos os casos passaram"
