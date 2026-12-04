#!/usr/bin/env bash
# #2099, part 3 — the Supabase route on
# Traefik ITSELF, in a single-server installation.
#
# WHAT IS UNDER TESTING: with `REVERSE_PROXY=traefik` exported,
# install-single-server.sh turns on, IN Supabase's `.env`, the key that
# causes the override to deliver the Traefik route labels to Envoy — and the
# override brings these labels, with the SAME six prefixes as
# Caddyfile.single-server. Without both ends, Traefik delivers /auth/v1* to the app
# (404) and the 2 phase of install.sh dies in "NEXT_PUBLIC_SUPABASE_ANON_KEY inválido".
#
# The PATH is the ENTIRE installer, with a double of `docker` in the PATH
# and `install.sh` exchanged for a register: nothing goes up, nothing is
# downloaded, and the `.env` that comes out is that of the real installer.
# Compose interpolation is proved where `docker compose` (DOCKER_REAL)
# exists; without it, the block is skipped, as in other single-server mode tests.
#
#   bash tests/shell/single-server-traefik-supabase.test.sh

set -uo pipefail
unset COMPOSE_PROJECT_NAME SINGLE_SERVER REVERSE_PROXY PSQL_DOCKER_NETWORK \
  TRAEFIK_ENABLE TRAEFIK_HOST TRAEFIK_ENTRYPOINT TRAEFIK_CERTRESOLVER \
  TRAEFIK_NETWORK API_GW_HTTP_PORT

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
KIT="$ROOT_DIR/hostgator-setup-kit"
OVERRIDE="$KIT/supabase-single-server.override.yml"
INSTALADOR="$KIT/install-single-server.sh"
CADDYFILE="$ROOT_DIR/Caddyfile.single-server"
TRAEFIK_YML="$ROOT_DIR/docker-compose.traefik.yml"
PONTE="$KIT/supabase-single-server.traefik.yml"
DOMINIO="crm.exemplo.com.br"
FAILS=0

check() {
  local descricao="$1"
  shift
  if "$@"; then
    printf '  ✓ %s\n' "$descricao"
  else
    printf '  ✗ %s\n' "$descricao"
    FAILS=$((FAILS + 1))
  fi
}
igual() { [ "$1" = "$2" ] || { printf '    esperado [%s], veio [%s]\n' "$2" "$1"; return 1; }; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# ── test doubles ───────────────────────────────── ─────────────────────────────────
# `docker`: without it the installer dies at the entrance, and with it he
# doesn't touch any container. `dc_supabase` runs under `env -i`, and DOCKER_LOG
# doesn't reach it: the default path is WRITTEN in the double, otherwise `compose
# up` would never appear in the registry and "não subiu nada" would go silent. The
# `nao-existe` network is the only one that the test doubles says does not exist.
mkdir -p "$WORK/bin"
cat > "$WORK/bin/docker" <<DUBLO
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "\${DOCKER_LOG:-$WORK/docker.log}"
case "\$*" in "network inspect nao-existe"*) exit 1;; esac
exit 0
DUBLO
chmod +x "$WORK/bin/docker"

# `install.sh`: the canonical step is another test. Here it only proves that it
# was called — what is under proof is what the single-server installer records.
instalador_canonico_dublo() {  # instalador_canonico_dublo <tree>
  cat > "$1/hostgator-setup-kit/install.sh" <<'DUBLO'
#!/usr/bin/env bash
printf 'chamado\n' >> "${INSTALL_SH_LOG:-/dev/null}"
exit 0
DUBLO
  chmod +x "$1/hostgator-setup-kit/install.sh"
}

# ── The fake tree: what the installer finds in a newly created VPS ───────
montar_arvore() {  # montar_arvore <tree>
  local raiz="$1"
  mkdir -p "$raiz/hostgator-setup-kit" "$raiz/.runtime/supabase"
  cp "$KIT"/*.sh "$raiz/hostgator-setup-kit/"
  cp "$OVERRIDE" "$raiz/hostgator-setup-kit/"
  [ -f "$PONTE" ] && cp "$PONTE" "$raiz/hostgator-setup-kit/"
  instalador_canonico_dublo "$raiz"
  {
    printf 'ANON_KEY=anon_de_teste\n'
    printf 'SERVICE_ROLE_KEY=service_de_teste\n'
    printf 'POSTGRES_PASSWORD=senha_de_teste\n'
    printf 'API_GW_HTTP_PORT=8000\n'
    printf 'DISABLE_SIGNUP=false\n'
  } > "$raiz/.runtime/supabase/.env"
  chmod 600 "$raiz/.runtime/supabase/.env"
}

rodar_instalador() {  # rodar_instalador <tree> [<KEY>=<value> ...] (exported)
  local raiz="$1"; shift
  env PATH="$WORK/bin:$PATH" SINGLE_SERVER_ALLOW_LOW_MEMORY=1 DOCKER_LOG="$WORK/docker.log" \
    INSTALL_SH_LOG="$WORK/install-sh.log" "$@" \
    bash "$raiz/hostgator-setup-kit/install-single-server.sh" --domain "$DOMINIO" \
    > "$WORK/saida.log" 2>&1
}

ARVORE="$WORK/traefik";   montar_arvore "$ARVORE"
CONTROLE="$WORK/caddy";   montar_arvore "$CONTROLE"
OUTROS="$WORK/proprio";   montar_arvore "$OUTROS"

echo "rota do Supabase no Traefik do single-server (#2099)"

# The (1)-(3) and (5) blocks run the ENTIRE installer, which reads the RAM in
# /proc/meminfo before anything else. Where it does not exist (macOS), blocks
# are skipped — such as (7), without `docker compose` —; on Linux/CI they run.
SEM_MEMINFO_MSG='  - pulado: sem /proc/meminfo (o instalador lê a RAM de lá; roda no Linux/CI)'
if [ -r /proc/meminfo ]; then

# ════════════════════════════════════════════════════════════════════════════
# (1) What does the installer WRITE in Supabase's .env
# ════════════════════════════════════════════════════════════════════════════
check "instalador com REVERSE_PROXY=traefik roda até o fim" \
  rodar_instalador "$ARVORE" REVERSE_PROXY=traefik
ENV_T="$ARVORE/.runtime/supabase/.env"
check "grava a chave que liga a rota no Envoy" \
  grep -qxF 'TRAEFIK_ENABLE=true' "$ENV_T"
check "grava o Host da regra com o domínio pedido (não um placeholder)" \
  grep -qxF "TRAEFIK_HOST=$DOMINIO" "$ENV_T"
check "entrypoint e certresolver nascem nos mesmos defaults do overlay do app" \
  bash -c 'grep -qxF "TRAEFIK_ENTRYPOINT=websecure" "$1" && grep -qxF "TRAEFIK_CERTRESOLVER=letsencrypt" "$1"' _ "$ENV_T"
check "cada chave aparece exatamente uma vez" \
  bash -c '[ "$(grep -c "^TRAEFIK_ENABLE=" "$1")" = 1 ] && [ "$(grep -c "^TRAEFIK_HOST=" "$1")" = 1 ]' _ "$ENV_T"

# (2) Non-standard Entrypoint/certresolver comes from the
#     installer's environment (install.sh discovers his AFTER this climb).
check "entrypoint e certresolver próprios são propagados" \
  rodar_instalador "$OUTROS" REVERSE_PROXY=traefik TRAEFIK_ENTRYPOINT=http TRAEFIK_CERTRESOLVER=meu-resolver
check "o entrypoint próprio chega ao .env do Supabase" \
  grep -qxF 'TRAEFIK_ENTRYPOINT=http' "$OUTROS/.runtime/supabase/.env"
check "o certresolver próprio chega ao .env do Supabase" \
  grep -qxF 'TRAEFIK_CERTRESOLVER=meu-resolver' "$OUTROS/.runtime/supabase/.env"

# (3) CONTROL CASE: without the variable, the default is today's (Caddy)
#     and the route is born OFF — a Traefik that happens to exist on the VPS
#     does not start publishing the Envoy of an installation that chose Caddy.
check "instalador sem REVERSE_PROXY (padrão) roda até o fim" \
  rodar_instalador "$CONTROLE"
ENV_C="$CONTROLE/.runtime/supabase/.env"
check "controle: padrão grava TRAEFIK_ENABLE=false (rota desligada)" \
  grep -qxF 'TRAEFIK_ENABLE=false' "$ENV_C"
check "controle: no modo Caddy não nasce Host nem entrypoint de Traefik" \
  bash -c '! grep -q "^TRAEFIK_HOST=" "$1" && ! grep -q "^TRAEFIK_ENTRYPOINT=" "$1"' _ "$ENV_C"
check "controle: REVERSE_PROXY gravado no .env do CRM segue sendo caddy" \
  grep -qxF 'REVERSE_PROXY=caddy' "$CONTROLE/.env"
else
  echo "$SEM_MEMINFO_MSG"
fi

# (4) The recording is BEFORE `dc_supabase up -d --wait`: on
#     the first boot, Envoy is already born with the route, and on
#     re-execution, compose recreates it because the label changed.
linha_gravacao="$(grep -n '^[[:space:]]*set_env_var "\$supabase_env" TRAEFIK_ENABLE ' "$INSTALADOR" | head -1 | cut -d: -f1)"
linha_boot="$(grep -nE '^[[:space:]]*dc_supabase up -d --wait' "$INSTALADOR" | head -1 | cut -d: -f1)"
check "chave gravada antes de o Supabase subir" \
  test -n "$linha_gravacao" -a -n "$linha_boot" -a "$linha_gravacao" -lt "$linha_boot"

# (5) Re-execution: idempotent, and a tree that was once a Traefik and
#     returns to the Caddy has the route turned off (no orphan `true` is left).
if [ -r /proc/meminfo ]; then
check "segunda execução em modo traefik termina sem erro" \
  rodar_instalador "$ARVORE" REVERSE_PROXY=traefik
check "segunda execução mantém uma linha por chave" \
  bash -c '[ "$(grep -c "^TRAEFIK_ENABLE=" "$1")" = 1 ] && grep -qxF TRAEFIK_ENABLE=true "$1"' _ "$ENV_T"
else
  echo "$SEM_MEMINFO_MSG"
fi

# ════════════════════════════════════════════════════════════════════════════
# (6) The override: the labels, with EXACT parity with the Caddyfile
# ════════════════════════════════════════════════════════════════════════════
echo "etiquetas do override vs Caddyfile.single-server"
check "a rota nasce desligada (chave interpolável, não um true fixo)" \
  grep -qF 'traefik.enable: "${TRAEFIK_ENABLE:-false}"' "$OVERRIDE"
check "a rede usada é a ponte privada desta instalação (o Envoy já está nela)" \
  grep -qF 'traefik.docker.network: "${SINGLE_SERVER_NETWORK:-deskcomm_single_server}"' "$OVERRIDE"
check "entrypoint/certresolver usam os mesmos defaults do docker-compose.traefik.yml" \
  bash -c 'grep -qF "traefik.http.routers.deskcomm-supabase.entrypoints: \"\${TRAEFIK_ENTRYPOINT:-websecure}\"" "$1" && grep -qF "traefik.http.routers.deskcomm-supabase.tls.certresolver: \"\${TRAEFIK_CERTRESOLVER:-letsencrypt}\"" "$1"' _ "$OVERRIDE"
check "o serviço aponta para a porta do Envoy (8000)" \
  grep -qF 'traefik.http.services.deskcomm-supabase.loadbalancer.server.port: "8000"' "$OVERRIDE"
check "prioridade 500: acima da rota geral do app e abaixo do bloqueio 1000 do WAHA" \
  bash -c 'grep -qF "deskcomm-supabase.priority: \"500\"" "$1" && grep -qF "deskcomm-waha-block.priority: \"1000\"" "$2"' _ "$OVERRIDE" "$TRAEFIK_YML"
check "gzip do Caddyfile acompanha a rota do Supabase" \
  grep -qF 'deskcomm-supabase-compress.compress: "true"' "$OVERRIDE"

# The six Caddyfile prefixes — the Caddy mode REFERENCE — one by one.
prefixos="$(grep -E '^[[:space:]]*@supabase path ' "$CADDYFILE" | head -1 | sed 's/^[[:space:]]*@supabase path //' | tr ' ' '\n' | sed 's/\*$//' | tr '\n' ' ')"
check "o Caddyfile tem as seis prefixos para ler" igual "$(printf '%s' "$prefixos" | wc -w | tr -d ' ')" 6
for p in $prefixos; do
  check "overlay roteia $p (paridade com o Caddyfile)" grep -qF "PathPrefix(\`$p\`)" "$OVERRIDE"
done
n_rotas="$(grep -o 'PathPrefix(`' "$OVERRIDE" | wc -l | tr -d ' ')"
check "nenhuma prefixo extra no overlay (6 rotas, como o Caddyfile)" igual "$n_rotas" 6
check "a regra casa com o Host do domínio (não publica os outros tenants da VPS)" \
  grep -qF 'Host(`${TRAEFIK_HOST:-}`) &&' "$OVERRIDE"
check "o override NÃO declara rede externa nova (derrubaria a instalação em Caddy)" \
  bash -c 'test "$(sed -n "/^networks:/,\$p" "$1" | grep -cE "^  [a-z_]+:")" = 1 && grep -q "^  deskcomm_private:" "$1"' _ "$OVERRIDE"

# ════════════════════════════════════════════════════════════════════════════
# (7) Real Compose interpolation (where `docker compose` exists)
# ════════════════════════════════════════════════════════════════════════════
DOCKER_REAL="${DOCKER_REAL:-$(command -v docker 2>/dev/null || true)}"
if [ -n "$DOCKER_REAL" ] && "$DOCKER_REAL" compose version >/dev/null 2>&1; then
  echo "compose resolve as etiquetas (docker compose config)"
  CFG="$WORK/cfg"; mkdir -p "$CFG"
  {
    printf 'name: supabase\nservices:\n'
    for s in studio api-gw auth rest realtime storage imgproxy meta functions db supavisor; do
      printf '  %s:\n    image: alpine:3.20\n    container_name: supabase-%s\n' "$s" "$s"
    done
    printf '    ports:\n      - 5432:5432\n      - 6543:6543\n'
  } > "$CFG/docker-compose.yml"
  cp "$OVERRIDE" "$CFG/docker-compose.deskcomm.yml"

  etiquetas() {  # labels [<extra line from .env>] → JSON from api-gw labels
    printf '%s\n' 'COMPOSE_FILE=docker-compose.yml:docker-compose.deskcomm.yml' \
      'COMPOSE_PROJECT_NAME=deskcommcrm-supabase' \
      'SINGLE_SERVER_NETWORK=deskcommcrm_supabase' "$@" > "$CFG/.env"
    (cd "$CFG" && env -i PATH="$PATH" HOME="$HOME" "$DOCKER_REAL" compose config --format json 2>/dev/null) \
      | python3 -c 'import json,sys; print(json.dumps(json.load(sys.stdin)["services"]["api-gw"]["labels"]))'
  }

  # With the switch on: what Traefik will read in the container.
  ligadas="$(etiquetas "TRAEFIK_ENABLE=true" "TRAEFIK_HOST=$DOMINIO")"; rc=$?
  check "compose aceita o override" test "$rc" -eq 0
  check "com TRAEFIK_ENABLE=true o Traefik enxerga o Envoy" \
    igual "$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["traefik.enable"])' "$ligadas")" true
  check "a regra interpolada casa com o domínio da instalação" \
    bash -c 'python3 -c "import json,sys; print(json.loads(sys.argv[1])[\"traefik.http.routers.deskcomm-supabase.rule\"])" "$1" | grep -qF "Host(\`crm.exemplo.com.br\`)"' _ "$ligadas"
  check "as seis prefixos sobrevivem à interpolação" \
    bash -c 'python3 -c "import json,sys; print(json.loads(sys.argv[1])[\"traefik.http.routers.deskcomm-supabase.rule\"])" "$1" | grep -qF "PathPrefix(\`/graphql/v1\`)"' _ "$ligadas"
  check "a rede interpolada é a desta instalação" \
    igual "$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["traefik.docker.network"])' "$ligadas")" deskcommcrm_supabase

  # Without the key (installation on Caddy): the same label is born `false`.
  desligadas="$(etiquetas)" ; rc=$?
  check "sem TRAEFIK_ENABLE o compose continua aceitando o override" test "$rc" -eq 0
  check "sem TRAEFIK_ENABLE a rota nasce desligada (false, não true)" \
    igual "$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["traefik.enable"])' "$desligadas")" false

  # (8) Traefik in BRIDGE (Coolify): the third file puts Envoy on the proxy
  #     network, Traefik looks for it there, and the host port comes from the .env.
  check "o kit traz o arquivo do Traefik em bridge" test -f "$PONTE"
  cp "$PONTE" "$CFG/docker-compose.deskcomm-traefik.yml" 2>/dev/null
  printf '%s\n' 'COMPOSE_FILE=docker-compose.yml:docker-compose.deskcomm.yml:docker-compose.deskcomm-traefik.yml' \
    'COMPOSE_PROJECT_NAME=deskcommcrm-supabase' 'SINGLE_SERVER_NETWORK=deskcommcrm_supabase' \
    'TRAEFIK_ENABLE=true' "TRAEFIK_HOST=$DOMINIO" 'TRAEFIK_NETWORK=coolify' 'API_GW_HTTP_PORT=8001' > "$CFG/.env"
  ponte="$(cd "$CFG" && env -i PATH="$PATH" HOME="$HOME" "$DOCKER_REAL" compose config --format json 2>/dev/null \
    | python3 -c 'import json,sys
c=json.load(sys.stdin); g=c["services"]["api-gw"]
print(",".join(sorted(g.get("networks",{}))))
print(c["networks"].get("deskcomm_proxy",{}).get("name",""))
print(g["labels"]["traefik.docker.network"])
print(",".join("%s:%s" % (p.get("host_ip",""), p.get("published","")) for p in g.get("ports",[])))' 2>/dev/null)"
  check "bridge: o Envoy entra também na rede do proxy" \
    igual "$(sed -n 1p <<<"$ponte")" "default,deskcomm_private,deskcomm_proxy"
  check "bridge: a rede do proxy é a exportada (TRAEFIK_NETWORK)" igual "$(sed -n 2p <<<"$ponte")" coolify
  check "bridge: o Traefik procura o Envoy na rede dele" igual "$(sed -n 3p <<<"$ponte")" coolify
  check "bridge: a porta do host sai do API_GW_HTTP_PORT, só no loopback" \
    igual "$(sed -n 4p <<<"$ponte")" "127.0.0.1:8001"
else
  echo "  - pulado: docker compose ausente (a prova da interpolação roda onde ele existe)"
fi

# ════════════════════════════════════════════════════════════════════════════
# (9) Gateway port and Traefik bridged (Coolify) by entire installer
# ════════════════════════════════════════════════════════════════════════════
echo "porta do gateway e Traefik em bridge"
DOIS='COMPOSE_FILE=docker-compose.yml:docker-compose.deskcomm.yml'
subiu() { grep -qF 'compose up' "$WORK/docker.log"; }
falha() { ! "$@"; }  # the installer is a function of this shell: `bash -c` does not see it
if [ -r /proc/meminfo ]; then
PORTA="$WORK/porta"; montar_arvore "$PORTA"
: > "$WORK/docker.log"
check "porta 8001 exportada: o instalador roda até o fim" rodar_instalador "$PORTA" API_GW_HTTP_PORT=8001
check "controle da sonda: a subida do Supabase aparece no registro do dublê" subiu
check "porta 8001 exportada: gravada no .env do Supabase (o compose só lê de lá)" \
  grep -qxF 'API_GW_HTTP_PORT=8001' "$PORTA/.runtime/supabase/.env"
check "porta 8001 exportada: a URL interna do CRM segue a mesma porta" \
  grep -qxF 'SUPABASE_INTERNAL_URL=http://127.0.0.1:8001' "$PORTA/.env"
check "sem a variável: o .env do Supabase fica na 8000" \
  grep -qxF 'API_GW_HTTP_PORT=8000' "$CONTROLE/.runtime/supabase/.env"
check "sem a variável: a URL interna fica na 8000" \
  grep -qxF 'SUPABASE_INTERNAL_URL=http://127.0.0.1:8000' "$CONTROLE/.env"
INVALIDA="$WORK/invalida"; montar_arvore "$INVALIDA"
for v in abc 80 1000 08001; do
  : > "$WORK/docker.log"
  check "porta '$v' é recusada" falha rodar_instalador "$INVALIDA" "API_GW_HTTP_PORT=$v"
  check "porta '$v': a mensagem cita API_GW_HTTP_PORT" grep -qF 'API_GW_HTTP_PORT' "$WORK/saida.log"
  check "porta '$v': nada sobe" bash -c '! grep -qF "compose up" "$1"' _ "$WORK/docker.log"
done
COOLIFY="$WORK/coolify"; montar_arvore "$COOLIFY"
check "Traefik em bridge (TRAEFIK_NETWORK=coolify): roda até o fim" \
  rodar_instalador "$COOLIFY" REVERSE_PROXY=traefik TRAEFIK_NETWORK=coolify
check "bridge: COMPOSE_FILE ganha o terceiro arquivo" \
  grep -qxF "$DOIS:docker-compose.deskcomm-traefik.yml" "$COOLIFY/.runtime/supabase/.env"
check "bridge: o terceiro arquivo é a cópia do kit" \
  cmp -s "$PONTE" "$COOLIFY/.runtime/supabase/docker-compose.deskcomm-traefik.yml"
check "bridge: TRAEFIK_NETWORK gravada no .env do Supabase" \
  grep -qxF 'TRAEFIK_NETWORK=coolify' "$COOLIFY/.runtime/supabase/.env"
check "Traefik em modo host (sem TRAEFIK_NETWORK): dois arquivos, sem o terceiro" \
  bash -c 'grep -qxF "$1" "$2/.env" && test ! -e "$2/docker-compose.deskcomm-traefik.yml"' _ "$DOIS" "$ARVORE/.runtime/supabase"
SEMREDE="$WORK/semrede"; montar_arvore "$SEMREDE"
: > "$WORK/docker.log"
check "rede do proxy inexistente é recusada" \
  falha rodar_instalador "$SEMREDE" REVERSE_PROXY=traefik TRAEFIK_NETWORK=nao-existe
check "rede inexistente: a mensagem ensina docker network ls" grep -qF 'docker network ls' "$WORK/saida.log"
check "rede inexistente: nada sobe" bash -c '! grep -qF "compose up" "$1"' _ "$WORK/docker.log"
CADDYREDE="$WORK/caddyrede"; montar_arvore "$CADDYREDE"
check "Caddy com TRAEFIK_NETWORK por engano: roda até o fim" \
  rodar_instalador "$CADDYREDE" TRAEFIK_NETWORK=coolify
check "Caddy: a rede do proxy não entra (dois arquivos, sem o terceiro)" \
  bash -c 'grep -qxF "$1" "$2/.env" && test ! -e "$2/docker-compose.deskcomm-traefik.yml"' _ "$DOIS" "$CADDYREDE/.runtime/supabase"
else
  echo "$SEM_MEMINFO_MSG"
fi

# (10) Whoever installed with the third file receives it updated by update.sh
#      (atualizar_supabase_single_server, as in gotrue-modelos-recuperacao). The
#      ref is already the pin: the official update.sh of the Supabase is not called.
atualizar_arvore() {  # atualizar_arvore <tree>
  PATH="$WORK/bin:$PATH" PROJECT_DIR="$1" \
    bash -c 'KIT_DIR="$1"; . "$KIT_DIR/_common.sh"; atualizar_supabase_single_server' _ "$KIT" \
    > "$WORK/update.log" 2>&1
}
ref_pinada="$(bash -c 'KIT_DIR="$1"; . "$KIT_DIR/_common.sh"; printf %s "$SUPABASE_REF"' _ "$KIT")"
for nome in com-ponte sem-ponte; do
  mkdir -p "$WORK/upd-$nome/.runtime/supabase"
  printf 'ref=%s\n' "$ref_pinada" > "$WORK/upd-$nome/.runtime/supabase/.supabase-version"
  printf 'DISABLE_SIGNUP=false\n' > "$WORK/upd-$nome/.runtime/supabase/.env"
done
printf '# versão velha\n' > "$WORK/upd-com-ponte/.runtime/supabase/docker-compose.deskcomm-traefik.yml"
check "update: termina bem em quem tem o terceiro arquivo" atualizar_arvore "$WORK/upd-com-ponte"
check "update: o terceiro arquivo passa a ser o do kit" \
  cmp -s "$PONTE" "$WORK/upd-com-ponte/.runtime/supabase/docker-compose.deskcomm-traefik.yml"
check "update: termina bem em quem não tem o terceiro arquivo" atualizar_arvore "$WORK/upd-sem-ponte"
check "update: quem não tinha o terceiro arquivo continua sem ele" \
  test ! -e "$WORK/upd-sem-ponte/.runtime/supabase/docker-compose.deskcomm-traefik.yml"

echo "saída do setup.sh oficial do Supabase"
# The setup.sh of the ref prints NAME=value of each secret it generates
# (service_role, JWT_SECRET, password of Postgres…). Measured in the vps-test in
# 07/10: 23 keys on the screen of whoever runs the guide command. Double: `curl`
# delivers a fake setup.sh that prints a step and a secret, and `sha256sum` returns the
# installer's fixed SHA (what's under proof is the output destination, not the checksum).
mkdir -p "$WORK/bin-setup"
cat > "$WORK/setup-falso.sh" <<'DUBLO'
#!/bin/sh
echo "===> Gerando segredos"
echo "JWT_SECRET=segredo_que_nao_pode_aparecer"
umask > "${UMASK_DO_SETUP:-/dev/null}"
while [ $# -gt 0 ]; do [ "$1" = --project-dir ] && d="$2"; shift; done
mkdir -p "$d"
printf 'ANON_KEY=a\nSERVICE_ROLE_KEY=s\nPOSTGRES_PASSWORD=p\nAPI_GW_HTTP_PORT=8000\nDISABLE_SIGNUP=false\n' > "$d/.env"
DUBLO
cat > "$WORK/bin-setup/curl" <<DUBLO
#!/usr/bin/env bash
while [ \$# -gt 0 ]; do [ "\$1" = -o ] && cp "$WORK/setup-falso.sh" "\$2"; shift; done
DUBLO
sha_fixo="$(sed -n 's/^readonly SUPABASE_SETUP_SHA256="\(.*\)"$/\1/p' "$KIT/install-single-server.sh")"
printf '#!/usr/bin/env bash\necho "%s  -"\n' "$sha_fixo" > "$WORK/bin-setup/sha256sum"
chmod +x "$WORK/bin-setup/curl" "$WORK/bin-setup/sha256sum"

SETUP="$WORK/setup";  montar_arvore "$SETUP"; rm -f "$SETUP/.runtime/supabase/.env"
LOG_SETUP="$SETUP/.runtime/supabase-setup.log"
check "setup: instalador roda até o fim com o setup.sh baixado" \
  rodar_instalador "$SETUP" PATH="$WORK/bin-setup:$WORK/bin:$PATH"
check "setup: o passo do setup.sh aparece na tela" grep -qF '===> Gerando segredos' "$WORK/saida.log"
check "setup: o segredo gerado NÃO aparece na tela" falha grep -qF 'segredo_que_nao_pode_aparecer' "$WORK/saida.log"
check "setup: a saída inteira fica num arquivo" grep -qF 'segredo_que_nao_pode_aparecer' "$LOG_SETUP"
check "setup: esse arquivo só o dono lê (600)" igual "$(stat -c %a "$LOG_SETUP" 2>/dev/null || stat -f %Lp "$LOG_SETUP")" 600
# setup.sh writes Postgres's init-scripts to volumes/db/. With a restricted umask inherited
# from the terminal (077 or 027, hardened server), they are born from root without being read
# to others, and the container's Postgres does not read them: the Supabase does not go up,
# with no message pointing out the cause (measured in the test vps in 07/10, round r1a of PR 4).
UMASK_ARV="$WORK/setup-umask"; montar_arvore "$UMASK_ARV"; rm -f "$UMASK_ARV/.runtime/supabase/.env"
rodar_em_077() ( umask 077; rodar_instalador "$@" )  # subshell: 077 does not leak to other cases
check "setup: roda com umask 022 mesmo de um terminal em 077" \
  rodar_em_077 "$UMASK_ARV" PATH="$WORK/bin-setup:$WORK/bin:$PATH" UMASK_DO_SETUP="$WORK/umask-do-setup"
check "setup: o umask visto pelo setup.sh foi 0022" igual "$(cat "$WORK/umask-do-setup" 2>/dev/null)" 0022

# The screen filter cannot swallow the setup.sh failure (pipefail).
printf 'exit 7\n' >> "$WORK/setup-falso.sh"
QUEBRA="$WORK/setup-quebra"; montar_arvore "$QUEBRA"; rm -f "$QUEBRA/.runtime/supabase/.env"
check "setup: setup.sh que falha interrompe a instalação" \
  falha rodar_instalador "$QUEBRA" PATH="$WORK/bin-setup:$WORK/bin:$PATH"
check "setup: e a falha diz onde está a saída completa" grep -qF 'supabase-setup.log' "$WORK/saida.log"

if [[ "$FAILS" -ne 0 ]]; then
  printf '\n%d teste(s) falharam.\n' "$FAILS"
  printf -- '--- saída do instalador (últimas 20 linhas) ---\n'
  tail -20 "$WORK/saida.log" 2>/dev/null || true
  exit 1
fi

printf '\nTodos os testes da rota do Supabase no Traefik passaram.\n'
