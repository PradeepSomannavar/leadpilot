#!/usr/bin/env bash
#
# DeskcommCRM — self-host installer for VPS (HostGator).
#
# Idempotent: can run again without ruining anything. Host dependencies: only
# docker, docker compose, git, openssl, curl. psql/bootstrap runs via Docker.
#
# Use:
#   bash install.sh            # interactive (asks for missing values)
#   bash install.sh --yes      # noninteractive (uses an existing populated .env)
#
set -euo pipefail

# Directory where this script (and _common.sh, its brother) live —
# captured BEFORE any 'cd' (step 2 can go into a separate cloned repo).
KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"

REPO_URL="${REPO_URL:-https://github.com/melgarafael/DeskcommCRM.git}"
# One constant, two uses (the happy ending and the stuck ending) — and comecar.sh
# has the twin. Link repeated by hand becomes divergent link in the first exchange.
COMUNIDADE_URL="https://lp-comunidade.automatiklabs.com.br"
REPO_DIR="${REPO_DIR:-deskcommcrm}"
COMPOSE="docker-compose.prod.yml"
COMPOSE_TRAEFIK="docker-compose.traefik.yml"
COMPOSE_NPM="docker-compose.npm.yml"
COMPOSE_CLOUDFLARED="docker-compose.cloudflared.yml"
NONINTERACTIVE=0
[ "${1:-}" = "--yes" ] && NONINTERACTIVE=1

# t()/IDIOMA_CLI — see the header of _i18n.sh. Sourced here (and not just
# after the clone) because this script already talks to the operator
# before _common.sh exists on disk (banner, validators, Phase 1 and 2 prompts).
source "$KIT_DIR/_i18n.sh"

# This script is standalone on purpose (it runs before the
# clone, so you can't use _common.sh). The two functions below
# are twins of those there — if you change one, change the other.
dc() {
  # Supabase AC Overlay (#829) — same condition as the twin in _common.sh.
  # Here it matters: before the clone, the overlay may not yet exist, and a
  # -f for a missing file would crash compose in the middle of installation.
  local -a ca=()
  if ca_do_supabase_ok && [ -f docker-compose.supabase-ca.yml ]; then ca=(-f docker-compose.supabase-ca.yml); fi
  # Supabase network self-hosted on the same host (twin of _common.sh).
  if rede_do_supabase_ok && [ -f docker-compose.supabase-network.yml ]; then ca+=(-f docker-compose.supabase-network.yml); fi
  if [ "${SINGLE_SERVER:-0}" = "1" ]; then
    # #2099: the hosting proxy overlay also applies to the single-server.
    case "${REVERSE_PROXY:-caddy}" in
    traefik) docker compose -f "$COMPOSE" -f docker-compose.single-server.yml -f "$COMPOSE_TRAEFIK" ${ca[@]+"${ca[@]}"} "$@" ;;
    npm)     docker compose -f "$COMPOSE" -f docker-compose.single-server.yml -f "$COMPOSE_NPM" ${ca[@]+"${ca[@]}"} "$@" ;;
    *)       docker compose -f "$COMPOSE" -f docker-compose.single-server.yml ${ca[@]+"${ca[@]}"} "$@" ;;
    esac
    return
  fi
  case "${REVERSE_PROXY:-caddy}" in
  traefik) docker compose -f "$COMPOSE" -f "$COMPOSE_TRAEFIK" ${ca[@]+"${ca[@]}"} "$@" ;;
  npm)     docker compose -f "$COMPOSE" -f "$COMPOSE_NPM" ${ca[@]+"${ca[@]}"} "$@" ;;
  cloudflared) docker compose -f "$COMPOSE" -f "$COMPOSE_CLOUDFLARED" ${ca[@]+"${ca[@]}"} "$@" ;;
  *)       docker compose -f "$COMPOSE" ${ca[@]+"${ca[@]}"} "$@" ;;
  esac
}
dc_files() {
  # Same condition as dc() (#829): the message that
  # teaches the command must match what the kit runs.
  local sufixo=""
  if ca_do_supabase_ok && [ -f docker-compose.supabase-ca.yml ]; then
    sufixo=" -f docker-compose.supabase-ca.yml"
  fi
  if rede_do_supabase_ok && [ -f docker-compose.supabase-network.yml ]; then
    sufixo="${sufixo} -f docker-compose.supabase-network.yml"
  fi
  if [ "${SINGLE_SERVER:-0}" = "1" ]; then
    case "${REVERSE_PROXY:-caddy}" in
    traefik) printf -- '-f %s -f %s -f %s%s' "$COMPOSE" docker-compose.single-server.yml "$COMPOSE_TRAEFIK" "$sufixo" ;;
    npm)     printf -- '-f %s -f %s -f %s%s' "$COMPOSE" docker-compose.single-server.yml "$COMPOSE_NPM" "$sufixo" ;;
    *)       printf -- '-f %s -f %s%s' "$COMPOSE" docker-compose.single-server.yml "$sufixo" ;;
    esac
    return
  fi
  case "${REVERSE_PROXY:-caddy}" in
  traefik) printf -- '-f %s -f %s%s' "$COMPOSE" "$COMPOSE_TRAEFIK" "$sufixo" ;;
  npm)     printf -- '-f %s -f %s%s' "$COMPOSE" "$COMPOSE_NPM" "$sufixo" ;;
  cloudflared) printf -- '-f %s -f %s%s' "$COMPOSE" "$COMPOSE_CLOUDFLARED" "$sufixo" ;;
  *)       printf -- '-f %s%s' "$COMPOSE" "$sufixo" ;;
  esac
}

# psql/pg_dump ephemera. In single-server mode, Postgres is only reachable by
# private bridge (supabase-db), never via public port.
#
# ── The AC of Supabase, declared ONCE (#829) ────────────────────────────────
# TWIN of _common.sh (same reason as the two above: this script runs before the
# clone exists, and the connection string validator already needs to know how to
# explain a certificate failure). If you change one, change the other — the two
# messages and the container's fixed path must come out the same byte for byte.
CA_NO_CONTAINER="/etc/deskcomm/ca/supabase-ca.crt"

# stdout: CA absolute path (docker refuses relative bind). stderr: what is
# missing, always with the name of the variable — it is the phrase that
# appears in place of the raw `SELF_SIGNED_CERT_IN_CHAIN` that the issue reported.
ca_do_supabase() {
  local p="${SUPABASE_SSL_ROOT_CERT:-}"
  if [ -z "$p" ]; then
    printf '%s' "SUPABASE_SSL_ROOT_CERT isn't declared in .env — without it the kit doesn't receive Supabase's CA. Declare SUPABASE_SSL_ROOT_CERT=/path/to/prod-ca-2021.crt (download it with: curl -fsSL -o /root/certs/prod-ca-2021.crt https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt)" >&2
    return 1
  fi
  case "$p" in /*) ;; *) p="$PWD/$p" ;; esac
  if [ ! -f "$p" ] || [ ! -r "$p" ]; then
    printf '%s' "SUPABASE_SSL_ROOT_CERT points to '$p', and this file doesn't exist (or isn't readable). Fix the path in .env — the CA lives OUTSIDE the checkout, and the kit only mounts a file that exists." >&2
    return 1
  fi
  printf '%s' "$p"
}

# Ditto _common.sh: silent, for assembly decisions.
ca_do_supabase_ok() { ca_do_supabase >/dev/null 2>&1; }

# _common.sh Twin: docker network of a Supabase self-hosted on the same host.
rede_do_supabase_ok() {
  [ -n "${SUPABASE_DOCKER_NETWORK:-}" ] && docker network inspect "$SUPABASE_DOCKER_NETWORK" >/dev/null 2>&1
}

pg_container() {
  local -a rede=() ca=()
  local caminho=""
  # Twin of _common.sh: without PSQL_DOCKER_NETWORK, the network of Supabase from the same host is valid.
  if [ -n "${PSQL_DOCKER_NETWORK:-}" ]; then rede=(--network "$PSQL_DOCKER_NETWORK")
  elif rede_do_supabase_ok; then rede=(--network "$SUPABASE_DOCKER_NETWORK"); fi
  # `local caminho` separated on purpose: `local caminho="$(...)"` swallows the
  # command status overridden and `if` would accept broken CA as ready.
  if caminho="$(ca_do_supabase 2>/dev/null)"; then
    ca=(-v "$caminho:$CA_NO_CONTAINER:ro" -e "PGSSLROOTCERT=$CA_NO_CONTAINER")
  fi
  docker run --rm ${rede[@]+"${rede[@]}"} ${ca[@]+"${ca[@]}"} "$@"
}

# ── Appearance ─────────────────────────────── ────────────────────────────────
# Color only when there is a real terminal. Previously, ANSI would always
# output, even when the output goes to a file — agent.sh redirects update.sh (`>
# "$LOG"`) and the esc() there needs to scan byte by byte to remove these escapes
# from heartbeat. Shutting down at the source is the cause
# correction. NO_COLOR is the convention that anyone running on CI
# expects; FORCE_COLOR is the valve for those who want color even in pipes.
if   [ -n "${NO_COLOR:-}" ];    then COLOR=0
elif [ -n "${FORCE_COLOR:-}" ]; then COLOR=1
elif [ -t 1 ];                  then COLOR=1
else                                 COLOR=0
fi

# paint <ANSI code> <text…>. No color, prints raw text — never disappears.
paint() { local code="$1"; shift; if [ "$COLOR" = 1 ]; then printf '\033[%sm%s\033[0m\n' "$code" "$*"; else printf '%s\n' "$*"; fi; }
c_red() { paint 31 "$*"; }
c_grn() { paint 32 "$*"; }
c_ylw() { paint 33 "$*"; }
c_dim() { paint 2  "$*"; }
die()   { c_red "✖ $*"; exit 1; }
step()  { printf '\n'; paint 1 "▶ $*"; }

# Is the answer yes? It accepts what people actually type: s, S, sim, SIM, y,
# yes, si/sí (the installer also speaks Spanish), with space around it. Each
# prompt compared the answer to an exact string, so "S" and "sim" — the right
# answer, with the wrong key — fell into the NO branch. At the DNS gate, this ended
# the installation with a phrase that didn't even correspond to the person's choice.
# Twin to _common.sh: if you move one, move the other. Covered by test-validators.sh.
resposta_sim() {
  local r
  r="$(printf '%s' "${1:-}" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
  case "$r" in s|sim|si|sí|sÍ|y|yes) return 0;; *) return 1;; esac
}

# ── Phases of the journey ──────────────────────────── ────────────────────────────
# There are many technical steps (steps) and some are conditional —
# numbering them would give a "7 de 11" that changes depending on the
# path of each installation. The PHASES are stable: they are the map
# that the person follows to know where they are and how much is left, in
# a process that takes minutes and is their first contact with the product.
FASE_TOTAL=4
fase() { printf '\n'; paint 1 "━━━ $(t "Fase") $1/$FASE_TOTAL · $2"; }

# ── Marca ───────────────────────────────────────────────────────────────────
# Logo in blocks (ANSI Shadow font). The blocks come out in the SAME green as the
# "✓" already used here, and the relief (═╗║╝╚╔) in dim: this pair reads both on a
# terminal with a dark and light background, without needing to detect the theme —
# a light accent color would disappear in the white of those using a light terminal.
#
# Painting is by literal string substitution (${x//…}), not by class.
# character in sed/awk: under LC_ALL=C these tools treat input as BYTES,
# and all these glyphs start with 0xE2 — a class [╗║…] would match piece
# of █ and scramble the drawing on the VPS of anyone running on locale C.
LOGO_COLS=71
banner() {
  local cols linha ch
  cols="$(tput cols 2>/dev/null || echo 80)"
  case "$cols" in ''|*[!0-9]*) cols=80;; esac
  printf '\n'
  # Narrow terminal gets the one-line version: logo
  # broken in the middle is worse than no logo at all.
  if [ "$COLOR" != 1 ] || [ "$cols" -lt $((LOGO_COLS + 2)) ]; then
    paint 1 "  DESKCOMM"
  else
    # Clean screen: removes clone/apt noise from above the logo. It requires a
    # real TTY (COLOR=1 is not enough): with FORCE_COLOR in a redirected output,
    # a "limpe a tela" in the middle of the file is garbage that nobody asked for.
    [ -t 1 ] && printf '\033[2J\033[H'
    while IFS= read -r linha; do
      linha="${linha//█/$'\033[32m'█$'\033[0m'}"
      for ch in ═ ╗ ║ ╝ ╚ ╔; do linha="${linha//$ch/$'\033[2m'$ch$'\033[0m'}"; done
      printf '  %s\n' "$linha"
    done <<'LOGO'
██████╗ ███████╗███████╗██╗  ██╗ ██████╗ ██████╗ ███╗   ███╗███╗   ███╗
██╔══██╗██╔════╝██╔════╝██║ ██╔╝██╔════╝██╔═══██╗████╗ ████║████╗ ████║
██║  ██║█████╗  ███████╗█████╔╝ ██║     ██║   ██║██╔████╔██║██╔████╔██║
██║  ██║██╔══╝  ╚════██║██╔═██╗ ██║     ██║   ██║██║╚██╔╝██║██║╚██╔╝██║
██████╔╝███████╗███████║██║  ██╗╚██████╗╚██████╔╝██║ ╚═╝ ██║██║ ╚═╝ ██║
╚═════╝ ╚══════╝╚══════╝╚═╝  ╚═╝ ╚═════╝ ╚═════╝ ╚═╝     ╚═╝╚═╝     ╚═╝
LOGO
  fi
  printf '\n'
  c_dim "$(t "  Agentes de IA que atendem no WhatsApp, dentro do seu CRM.")"
  c_dim "$(t "  Open-source · roda no seu servidor · os dados são seus.")"
}

# ── Safety net: no silent exit ─────────────────────────────
# Before, any command that failed under `set -e` would crash the script without
# saying anything (the real case: a psql with the wrong connection string would
# exit with code 2 inside a replacement, and the person would only see the
# terminal return). Installation is the first contact with the product: to die silent
# here is to lose the user. This trap ensures that ALL output != 0 explains what to do.
show_recovery() {
  local dir="${PROJECT_DIR:-$(pwd)}"
  c_red ""
  c_red "═══════════════════════════════════════════════════════"
  c_red " $(t "A instalação parou. Nada ficou pela metade sem conserto.")"
  c_red "═══════════════════════════════════════════════════════"
  printf '\n%s\n\n' "$(t "Como voltar atrás e recomeçar do zero:")"
  printf '  %s\n' "cd ${dir}"
  printf '  %s\n' "rm -f .env                                    # $(t "apaga a configuração digitada")"
  printf '  %s\n' "rm -f ${MARCA_INSTALACAO_NOME:-.deskcomm-instalado}          # $(t "apaga o marcador desta instalação")"
  printf '  %s\n' "docker compose $(dc_files) down -v          # $(t "derruba o que subiu")"
  printf '  %s\n' "bash ${KIT_DIR:-hostgator-setup-kit}/install.sh   # $(t "começa de novo")"
  printf '\n%s\n' "$(t "Se o schema chegou a ser aplicado e você quer o banco limpo de novo,")"
  printf '%s\n'   "$(t "abra o Supabase > SQL Editor e rode (ATENÇÃO: apaga todos os dados):")"
  printf '  %s\n\n' "drop schema public cascade; create schema public;"
}
# The temporary email pending (step 7) also comes out here, in ANY
# output: without this each installation would leave a /tmp/tmp.* with
# the warning inside. Zeroed here so the trap only deletes what THIS
# script created: a value inherited from the environment would point
# `rm -f` to a foreign file if the installation died before the 7 step.
PENDENCIA_EMAIL=
apaga_temporarios() { [ -z "${PENDENCIA_EMAIL:-}" ] || rm -f "$PENDENCIA_EMAIL"; }
trap 'rc=$?; apaga_temporarios; [ "$rc" -ne 0 ] && show_recovery; exit $rc' EXIT

# ── Validators ────────────────────────────── ───────────────────────────────
# Each validator receives the value, prints the explanation of the problem in
# Portuguese and returns != 0. They run BEFORE the value enters the .env — this is the
# only time when the person can still correct it without undoing anything. An incorrect
# data that passes from here only appears minutes later, as a technical error elsewhere.

# Reads a claim from a JWT from Supabase (legacy keys 'eyJ...'). It only serves to
# give a better error message — the real HTTP call is the one who really decides.
jwt_claim() {
  local p="${1#*.}"; p="${p%%.*}"
  p="${p//-/+}"; p="${p//_//}"
  case $(( ${#p} % 4 )) in 2) p="${p}==";; 3) p="${p}=";; esac
  printf '%s' "$p" | base64 -d 2>/dev/null \
    | grep -o "\"$2\":\"[^\"]*\"" | head -1 | cut -d'"' -f4
}
# Project reference (the 'abcdef' of https://abcdef.supabase.co)
sb_ref() { local u="${1#https://}"; printf '%s' "${u%%.*}"; }

v_domain() {
  case "$1" in
    http*) echo "$(t "Digite só o domínio, sem https:// — ex.: crm.suaempresa.com.br")"; return 1;;
    */*)   echo "$(t "Digite só o domínio, sem barra nem caminho — ex.: crm.suaempresa.com.br")"; return 1;;
    *.*)   return 0;;
    *)     echo "$(t "Isso não parece um domínio (falta o ponto) — ex.: crm.suaempresa.com.br")"; return 1;;
  esac
}

v_email() {
  case "$1" in *@*.*) return 0;; esac
  echo "$(t "E-mail inválido — precisa ter @ e um domínio, ex.: voce@suaempresa.com.br")"
  return 1
}

# The brand color. It ONLY accepts `#` + 6 hex digits, and this narrowness is measured, I
# don't like it: `marca-emails.sh:125` recognizes exactly this shape and falls silent into the
# green of the product in any other (`case "$ACCENT" in \#[0-9a-fA-F]x6`),
# while `ehHexValido` of `lib/branding/rampa.ts:49` accepts four more shapes
# (`#abc`, `abc`, `aabbcc` in addition to `#aabbcc`) and paints the screen with
# them. A loose validator would produce the worst possible outcome: the dealer's
# color on the SCREEN and the product's green in the FIRST email his customer receives
# — and branded split-brain no one notices, because each half looks right on its own.
#
# Empty passes because the field is optional. In the interview, `ask_one` doesn't even call
# the validator in this case (it handles `-z "$input"` before), so the `''` here is
# for those who reuse the function outside of it — and so that taking `opcional` out of the
# field tomorrow doesn't turn into an installation stuck for those who don't want any color.
v_hex() {
  case "$1" in ''|'#'[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]) return 0;; esac
  echo "$(t "Use um código de cor como #7a5cd6 — cerquilha e 6 dígitos —, ou Enter para a cor do sistema")"
  return 1
}

# The language in which the system opens for WHO INSTALLS and for whoever they invite.
#
# It goes to `organizations.locale`, and not just for the owner user: it
# is the organization that is responsible for guests who do not yet exist
# — anyone who enters without their own preference falls into the
# company's language (the chain lives in `lib/auth/server.ts`). Without
# this, a clinic in Colombia installed it in Spanish and saw the entire
# product in Portuguese on the first screen, with nothing indicating where to change.
#
# It accepts the code and option number, because whoever reads "1) Português" types "1".
v_locale() {
  case "$1" in
    ''|en|pt-BR|es) return 0;;
    1) return 0;;
    2) return 0;;
  esac
  echo "Enter en for English, or press Enter to use the default."
  return 1
}

v_supabase_url() {
  case "$1" in
    https://*.supabase.co) ;;
    # Supabase SELF-HOSTED (e.g. https://db-crm.exemplo.com.br). The proof is the
    # call to /auth/v1/verify below, which is valid for any host — what is
    # needed here is just the assumption that all Supabase is from the cloud.
    https://*) ;;
    *supabase.co*) echo "$(t "Cole a URL completa, começando com https:// — ex.: https://abcdefgh.supabase.co")"; return 1;;
    *) echo "$(t "A URL precisa começar com https://. Na nuvem ela fica em Settings > API > Project URL (termina em .supabase.co); num Supabase próprio, é o endereço do seu servidor.")"; return 1;;
  esac
  # On a single-server, the public URL is served by Caddy,
  # which only goes up AFTER this validator. The proof available
  # here is the Supabase local gateway, published only in loopback.
  local health_url="$1"
  if [ "${SINGLE_SERVER:-0}" = "1" ]; then
    case "${SUPABASE_INTERNAL_URL:-}" in
      http://*|https://*) health_url="$SUPABASE_INTERNAL_URL";;
      *) echo "$(t "O modo single-server exige SUPABASE_INTERNAL_URL com http:// ou https:// para validar o Supabase local.")"; return 1;;
    esac
  fi
  # Responding is not enough: it has to be GoTrue. Any code ≠ 000 passed, and on
  # a VPS with Coolify, 127.0.0.1:8000 is its PANEL (302 for /login) — measured
  # in PR 4. The URL is asked BEFORE the keys, so there is no apikey, and without
  # it the gateway (Envoy on self-hosted, the cloud one) slashes /auth/v1/health
  # with 401. /auth/v1/verify is an open route (it's the email link): the person
  # responding is GoTrue himself, with his error JSON (`"msg"`), in the cloud and
  # self-hosted. The body alone is not enough (any API can have "msg"): it also
  # requires 400 that GoTrue returns without parameters — measured in GoTrue of
  # the kit (supabase/gotrue v2.196.0): `{"code":400,...,"msg":"Verify requires a
  # verification type"}`. With `type`+`token` it returns 303, but we don't send it.
  local resp code
  resp="$(curl -s -m 15 -w '\n%{http_code}' "${health_url%/}/auth/v1/verify" 2>/dev/null)" || resp=000
  code="${resp##*$'\n'}"
  if [ "$code" = "000" ]; then
    echo "$(t "Não consegui alcançar {1} — confira se o projeto existe, está ativo (projeto pausado não responde) e se o VPS tem internet." "$health_url")"
    return 1
  fi
  case "$code:${resp%$'\n'*}" in
    400:*'"msg"'*) return 0;;
  esac
  echo "$(t "{1} respondeu (HTTP {2}), mas não é o Supabase: o serviço de login dele não atendeu em /auth/v1/verify. Confira o endereço (e a porta, se houver outro painel no servidor)." "$health_url" "$code")"
  return 1
}

# Check format + make the real call that only the right key responds to.
# $2 = expected role ('anon' or 'service_role')
v_sb_key() {
  local key="$1" want="$2" url="${NEXT_PUBLIC_SUPABASE_URL:-}"
  case "$key" in
    eyJ*)
      local role ref
      role="$(jwt_claim "$key" role)"; ref="$(jwt_claim "$key" ref)"
      if [ -n "$role" ] && [ "$role" != "$want" ]; then
        echo "$(t "Essa é a chave '{1}', e aqui eu preciso da '{2}'. Em Settings > API elas ficam uma embaixo da outra — confira qual copiou." "$role" "$want")"
        return 1
      fi
      if [ -n "$ref" ] && [ -n "$url" ] && [ "$ref" != "$(sb_ref "$url")" ]; then
        echo "$(t "Essa chave é de OUTRO projeto Supabase ({1}), e a URL que você deu é do projeto {2}. Copie as duas do mesmo projeto." "$ref" "$(sb_ref "$url")")"
        return 1
      fi;;
    sb_publishable_*|sb_secret_*) : ;;  # Supabase's new format — the proof is the HTTP call
    *) echo "$(t "Isso não parece uma chave do Supabase (elas começam com 'eyJ' ou 'sb_'). Pegue em Settings > API.")"; return 1;;
  esac
  [ -z "$url" ] && return 0
  # ── HTTP PROOF hits Supabase LOCAL when it is from this VPS ──────────────
  # On the single-server, the public URL is served by the Caddy of this installation,
  # and it only goes up AFTER this phase: with the domain behind a proxy (Cloudflare
  # orange, the kit's default) the call below returns 521 and the installation STOPS
  # at phase 2, asking for a key to be checked that is correct — measured on a real
  # VPS, 10/10/2026. The person answering the question "esta chave serve?" is the
  # local gateway, published only in loopback — the SAME choice that `v_supabase_url`
  # already makes above. The JWT's `ref` continues to be checked against the URL that
  # the operator gave: that comparison is about the PROJECT, and this one does not change.
  local prova="$url"
  if [ "${SINGLE_SERVER:-0}" = "1" ]; then
    case "${SUPABASE_INTERNAL_URL:-}" in
      http://*|https://*) prova="$SUPABASE_INTERNAL_URL";;
    esac
  fi
  local code
  if [ "$want" = "service_role" ]; then
    # Administration route: anon takes 401 here. It's what separates one from the other.
    code="$(curl -s -o /dev/null -w '%{http_code}' -m 20 \
      -H "apikey: $key" -H "Authorization: Bearer $key" \
      "$prova/auth/v1/admin/users?page=1&per_page=1" 2>/dev/null)" || code=000
  else
    # /auth/v1/settings is the route that anon CAN open. Don't use
    # /rest/v1/: it responds 401 "Only the service_role API key can be used
    # for this endpoint" even for the correct anon — a validator that rejects
    # the correct data is worse than none. Proven on this VPS: settings gives
    # 200 for project keys and 401 for trash and for JWT of another project.
    code="$(curl -s -o /dev/null -w '%{http_code}' -m 20 -H "apikey: $key" "$prova/auth/v1/settings" 2>/dev/null)" || code=000
  fi
  case "$code" in
    2*) return 0;;
    000) c_ylw "$(t "  ⚠ não consegui checar a chave online (sem resposta do Supabase); sigo com ela.")"; return 0;;
    401|403) echo "$(t "O Supabase recusou essa chave (resposta {1}). Confira se copiou a '{2}' inteira, sem espaço no fim." "$code" "$want")"; return 1;;
    *) echo "$(t "Resposta inesperada do Supabase ao testar a chave ({1}). Confira a chave e o projeto." "$code")"; return 1;;
  esac
}
v_anon()    { v_sb_key "$1" anon; }
v_service() { v_sb_key "$1" service_role; }

v_db_url() {
  case "$1" in
    postgres://*|postgresql://*) ;;
    *) echo "$(t "A connection string começa com postgresql:// — copie em Settings > Database > Connection string, modo URI.")"; return 1;;
  esac
  case "$1" in
    *"[YOUR-PASSWORD]"*|*"[SUA-SENHA]"*|*"[your-password]"*)
      echo "$(t "Você colou a string com o [YOUR-PASSWORD] no meio — troque isso pela senha do banco (a que você definiu ao criar o projeto).")"; return 1;;
  esac
  case "$1" in
    *db.*.supabase.co*)
      echo "$(t "Essa é a 'Direct connection' do Supabase — ela só existe em IPv6 e o VPS é IPv4, então nunca conecta.")"
      echo "   👉 $(t "Volte em Settings > Database e copie a do Session pooler (o host termina em .pooler.supabase.com).")"
      return 1;;
  esac
  # Same project family? (pooler user is 'postgres.<ref>')
  local dbref="${1#*://}"; dbref="${dbref%%:*}"; dbref="${dbref#postgres.}"
  # Only the NUVEM has <ref> to compare. And the decision is made by the HOST, never by the string
  # entire: `case "$url" in *.supabase.co)` only matches when the URL ENDS in this, and
  # it arrives with a trailing slash, path or space pasted — that's what the address bar of
  # browser delivery. Measured: with `https://<ref>.supabase.co/` the comparison was
  # skipped and a connection string from ANOTHER project passed, which
  # installs baseline.sql in a database and leaves the app talking to another.
  local sbhost="${NEXT_PUBLIC_SUPABASE_URL:-}"
  sbhost="${sbhost#*://}"; sbhost="${sbhost%%/*}"
  sbhost="${sbhost%%[[:space:]]*}"; sbhost="${sbhost%%:*}"
  case "$sbhost" in
    *.supabase.co)
      if [ "$dbref" != "postgres" ] \
         && [ "$dbref" != "$(sb_ref "$NEXT_PUBLIC_SUPABASE_URL")" ]; then
        echo "$(t "Essa connection string é do projeto '{1}', mas a URL que você deu é do projeto '{2}'. Precisam ser o mesmo projeto." "$dbref" "$(sb_ref "$NEXT_PUBLIC_SUPABASE_URL")")"
        return 1
      fi;;
  esac
  local out
  if out="$(pg_container postgres:17-alpine psql "$1" -tAc 'select 1' 2>&1)"; then
    return 0
  fi
  echo "$(t "Não consegui conectar no banco. O Postgres respondeu:")"
  printf '   %s\n' "$(printf '%s' "$out" | head -2)"
  case "$out" in
    # ── Certificate failure (#829) ──────────────────── ─────────────────────
    # It's the issue's `SELF_SIGNED_CERT_IN_CHAIN`: the pooler chain is not
    # in the default trust store. The raw error doesn't tell you what to do,
    # so this branch says what's missing — with the NAME of the variable —
    # before any other hypothesis. Only CERTIFICATE messages enter here,
    # never any "SSL": wrong password with the second attempt citing "SSL
    # connection is required" must fall into the password branch, and "SSL
    # SYSCALL error" is a network failure. The libpq check messages we know of
    # quote "certificate"; ca-supabase-tls.test.sh holds the classification by behavior.
    *[Cc]ertificate*|*[Cc]ertificado*|*SELF_SIGNED_CERT*)
      echo "   👉 $(t "O Postgres recusou o certificado TLS: a cadeia dele não está na trust store desta máquina (SELF_SIGNED_CERT_IN_CHAIN).")"
      if ca_do_supabase >/dev/null 2>&1; then
        echo "      $(t "SUPABASE_SSL_ROOT_CERT já está declarada — confira se o arquivo é o prod-ca-2021.crt oficial do Supabase e se o hostname da connection string bate com o certificado.")"
      else
        echo "      $(t "Declare SUPABASE_SSL_ROOT_CERT no .env, apontando para a CA oficial do Supabase:")"
        echo "      curl -fsSL -o /root/certs/prod-ca-2021.crt https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt"
        echo "      SUPABASE_SSL_ROOT_CERT=/root/certs/prod-ca-2021.crt"
      fi;;
    *"could not translate host name"*)
      echo "   👉 $(t "Quase sempre é a senha com caractere especial: na URL ela precisa ser codificada.")"
      echo "      $(t "Troque  @ por %40   :  por %3A   /  por %2F   ?  por %3F   #  por %23")";;
    *"password authentication failed"*)
      echo "   👉 $(t "Senha do banco errada. É a senha do PROJETO (definida ao criá-lo), não a da sua conta Supabase.")"
      echo "      $(t "Dá pra redefinir em Settings > Database > Reset database password.")";;
    *"Network is unreachable"*|*"Cannot assign requested address"*)
      echo "   👉 $(t "Isso é o problema de IPv6: use a connection string do Session pooler, não a Direct connection.")";;
  esac
  return 1
}

v_anthropic() {
  case "$1" in sk-ant-*) ;; *) echo "$(t "A chave da Anthropic começa com 'sk-ant-'. Pegue em console.anthropic.com > API Keys.")"; return 1;; esac
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' -m 20 https://api.anthropic.com/v1/models \
    -H "x-api-key: $1" -H "anthropic-version: 2023-06-01" 2>/dev/null)" || code=000
  case "$code" in
    2*) return 0;;
    000) c_ylw "$(t "  ⚠ não consegui checar a chave online; sigo com ela.")"; return 0;;
    401) echo "$(t "A Anthropic recusou essa chave (401). Confira se está ativa e se copiou inteira.")"; return 1;;
    *)   c_ylw "$(t "  ⚠ a Anthropic respondeu {1} ao testar a chave; sigo com ela." "$code")"; return 0;;
  esac
}

# OpenRouter entered the list of providers (option [1] in the question asking which
# AI will serve) without this validator existing. `ask_one` dispatches the validator
# by NAME — `"$validator" "$input"` —, so a non-existent name becomes exit 127
# and the loop repeats the question forever: the person who chooses [1]
# cannot finish the installation. And on the path `--yes` the same absence
# becomes "OPENROUTER_API_KEY inválido" followed by "Corrija o .env e rode
# de novo" — an instruction impossible to fulfill, because the .env is right.
v_openrouter() {
  case "$1" in sk-or-*) ;; *) echo "$(t "A chave da OpenRouter começa com 'sk-or-'. Pegue em openrouter.ai/keys.")"; return 1;; esac
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' -m 20 https://openrouter.ai/api/v1/key \
    -H "Authorization: Bearer $1" 2>/dev/null)" || code=000
  case "$code" in
    2*) return 0;;
    000) c_ylw "$(t "  ⚠ não consegui checar a chave online; sigo com ela.")"; return 0;;
    401) echo "$(t "A OpenRouter recusou essa chave (401). Confira se está ativa e se copiou inteira.")"; return 1;;
    *)   c_ylw "$(t "  ⚠ a OpenRouter respondeu {1} ao testar a chave; sigo com ela." "$code")"; return 0;;
  esac
}

v_openai() {
  [ -z "$1" ] && return 0   # optional
  case "$1" in sk-*) ;; *) echo "$(t "A chave da OpenAI começa com 'sk-'. Pegue em platform.openai.com > API keys (ou deixe em branco).")"; return 1;; esac
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' -m 20 https://api.openai.com/v1/models \
    -H "Authorization: Bearer $1" 2>/dev/null)" || code=000
  case "$code" in
    2*) return 0;;
    000) c_ylw "$(t "  ⚠ não consegui checar a chave online; sigo com ela.")"; return 0;;
    401) echo "$(t "A OpenAI recusou essa chave (401). Confira se está ativa e se copiou inteira.")"; return 1;;
    *)   c_ylw "$(t "  ⚠ a OpenAI respondeu {1} ao testar a chave; sigo com ela." "$code")"; return 0;;
  esac
}

v_password() {
  [ "${#1}" -ge 8 ] && return 0
  echo "$(t "Senha muito curta ({1} caracteres). Use pelo menos 8 — é a senha de admin do seu CRM." "${#1}")"
  return 1
}

# ── Ask one question, validate it, and accept 'voltar' ───────────────────────────
# Returns 0 when the value was accepted, 2 when the person requested
# to return. Repeat the question as long as the validator fails: the
# installer will no longer let anyone proceed carrying the wrong data.
ask_one() {
  local var="$1" prompt="$2" default="${3:-}" validator="${4:-}" secret="${5:-}" optional="${6:-}"
  local cur="${!var:-}"
  [ -n "$cur" ] && return 0
  if [ "$NONINTERACTIVE" = 1 ]; then
    if [ -n "$default" ]; then printf -v "$var" '%s' "$default"; return 0; fi
    [ -n "$optional" ] && return 0
    die "$(t "Falta {1} (modo --yes exige .env preenchido)." "$var")"
  fi
  local input
  while :; do
    if [ "$secret" = "secret" ]; then
      if ! read -r -s -p "$prompt${default:+ [$default]}: " input; then
        die "$(t "A entrada terminou antes de eu receber {1}. Rode o instalador num terminal interativo." "$var")"
      fi
      echo
    else
      if ! read -r -p "$prompt${default:+ [$default]}: " input; then
        die "$(t "A entrada terminou antes de eu receber {1}. Rode o instalador num terminal interativo." "$var")"
      fi
    fi
    case "$input" in back|voltar) return 2;; esac
    input="${input:-$default}"
    if [ -z "$input" ]; then
      [ -n "$optional" ] && { printf -v "$var" '%s' ""; return 0; }
      c_red "$(t "  Esse campo é obrigatório. (digite 'voltar' para refazer a pergunta anterior)")"
      continue
    fi
    # Secret field does not echo what was pasted — the person does not see if it
    # was pasted, so they tend to paste "pra garantir" again, and paste twice on
    # the same line (without a separator, it becomes a single value, doubled).
    # This generates invalid keys/connection strings with a cryptic error up front.
    if [ "$secret" = "secret" ]; then
      local len=${#input} half=$(( ${#input} / 2 ))
      if [ $((len % 2)) -eq 0 ] && [ "${input:0:half}" = "${input:half}" ]; then
        c_red "$(t "  Esse valor parece ter sido colado 2x seguidas (o campo é secreto e não mostra o que você cola). Cole uma vez só.")"
        continue
      fi
    fi
    if [ -n "$validator" ]; then
      printf '  … %s\r' "$(t "conferindo")"
      local msg
      if ! msg="$("$validator" "$input" 2>&1)"; then
        printf '            \r'
        printf '\033[31m  ✖ %s\033[0m\n' "$(printf '%s' "$msg" | head -1)"
        printf '%s\n' "$(printf '%s' "$msg" | tail -n +2)" | grep -v '^$' || true
        c_dim "$(t "  (digite 'voltar' para refazer a pergunta anterior)")"
        continue
      fi
      [ -n "$msg" ] && printf '%s\n' "$msg"
      printf '            \r'
    fi
    if [ "$secret" = "secret" ]; then c_grn "$(t "  ✓ recebido ({1} caracteres)" "${#input}")"; else c_grn "  ✓"; fi
    printf -v "$var" '%s' "$input"
    save_partial "$var"
    return 0
  done
}

# The threshold is NOT 4 GB, and the difference matters: `MemTotal` is what is
# left after what the kernel reserves for itself, always less than what was
# sold. Measured on a kernel with 8 GiB configured: 8025284 KB, or 95,7% — in
# the same proportion a VPS of 4 GiB reports ~4.012.000 KB, 0,3% above
# 4.000.000. And whoever sells "4 GB" in decimal GB delivers 3.906.250 KB, which
# reports ~3.735.000. In other words: with the cut at 4.000.000, the warning fell
# on those who had JUST bought exactly the recommended VPS — the worst possible
# time to tell someone that their server is too small. 3.500.000 KB (3,34 GiB)
# leaves 4 GB out in any convention and still takes over 2 and 3 GB, which really suffer.
RAM_MINIMA_KB=3500000
ram_abaixo_do_recomendado() { [ "${1:-0}" -lt "$RAM_MINIMA_KB" ]; }

# A line of .env with the value in DOUBLE quotes and `\`, `"`, `$` and
# backtick escaped — which makes the company name and password survive re-reading.
#
# The encoding must serve THREE consumers, each with its own parser, and none of
# them are the same shell: `load_env` from _common.sh (manual reading, through
# which every script in the kit passes), `env_file: .env` from docker-compose.prod.yml
# (:34 and :71) and the `source .env && curl …` that the README teaches (:143).
#
# It was SINGLE quotes, with the content quote written as `'\''` — valid
# shell, and that's it. Compose's dotenv parser is not a shell: it reads
# that slash as the beginning of a variable name and rejects the ENTIRE
# FILE. Measured in compose v2.38.2 with `APP_NAME=Sant'Ana Odontologia`:
#
#   failed to read .env: line 1: unexpected character "\" in
#   variable name "\''Ana Odontologia'" config → rc=1 ; ps →
#   rc=1 ; pull → rc=1 (same .env without apostrophe: rc=0)
#
# Names like this are common here — "Sant'Ana", "D'Ávila", "Espaço D'Or" —,
# APP_NAME is the last question in the interview and has no validator. The outcome
# was the worst kind of breakage: Supabase provisioned, schema applied, admin
# created, and EVERY docker command from the dead kit, with nothing pointing to the .env.
#
# MEASURED RESIDUAL, and the choice behind it: Compose undoes `\"`, `\\`, and
# `\$` inside the double quotes, but does NOT undo the escaped backtick — a
# backtick value arrives in the container with the forward slashes (measured:
# `Loja \`date\` Ltda`). Escaping it like this is deliberate: without the slash,
# the `source .env` in the README EXECUTES whatever is between backticks. An ugly
# character in the container is cheaper than executing the command on the
# installer's machine. The two other ends (load_env and source) receive the backtick intact.
#
# It's up here (and not next to the block that writes the .env) because
# the save_partial below writes during the INTERVIEW, long before that block.
envq() { printf '%s="%s"\n' "$1" "$(printf '%s' "${2-}" | sed 's/[\\"$`]/\\&/g')"; }

# Save each answer the instant it is accepted. Previously, 12 answers only
# became a file at the END: whoever got stuck on the connection string — the most
# difficult question, and the last of the credentials — would lose everything
# they had already typed and start over from scratch on the next attempt. Those
# who most need a second attempt are those who have the least patience to retype
# 11 fields. Same permission as .env (600): the content is almost the same,
# including secrets — the exception is the ACCOUNT token, and the block below explains why.
PARTIAL_FILE="${PARTIAL_FILE:-.env.partial}"

# The exception: ACCOUNT secrets are not included in the draft, not even for a moment.
#
# `SUPABASE_ACCESS_TOKEN` opens the Management API, which creates and
# deletes projects — that's why it no longer goes to `.env` (there is no
# `envq` for it) and the README promises, in the prerequisites table, that
# "ele não fica salvo: é usado uma vez e some com o processo". The draft
# denied both things: `ask_one` calls `save_partial` for EVERY accepted
# answer, so the token was in `.env.partial` from the question to `rm -f`,
# which only happens after `.env` is written — and any abort in the middle
# (Ctrl-C, wrong DNS, validation `die`) left it on disk, for the next attempt to reload.
#
# WHY SKIP THE VARIABLE, and not a `trap` that erases the draft on any
# output: the trap would protect this secret better and kill the only
# reason the draft exists. It exists for the ABNORMAL output — that's
# exactly where the trap would trigger, and whoever got stuck on the
# connection string would go back to retyping the previous 11 responses. Skipping
# removes from the record what cannot stay and leaves intact what the draft protects.
#
# The side effect is deliberate and is stated on the screen (see the warning
# next to "✓ retomando"): when resuming, the token is asked again. For an
# account secret this is the right behavior, and the field is optional — Enter skips.
RASCUNHO_NAO_GUARDA=" SUPABASE_ACCESS_TOKEN "
save_partial() {
  local var="$1" val="${!1-}" tmp="${PARTIAL_FILE}.tmp.$$"
  case "$RASCUNHO_NAO_GUARDA" in *" $var "*) return 0 ;; esac
  umask 077
  { [ -f "$PARTIAL_FILE" ] && grep -vE "^${var}=" "$PARTIAL_FILE" || true; } > "$tmp"
  envq "$var" "$val" >> "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$PARTIAL_FILE"
}

# Who publishes 80 or 443 ON HOST? Reads lines "nome|projeto|imagem|portas"
# (the format of docker ps) and echoes "nome|imagem" of the first one to match.
#
# The side that matters in the Ports column is BEFORE the arrow — "0.0.0.0:80->80/tcp"
# is host 80; "0.0.0.0:8080->80/tcp" hosts 8080 and does NOT dispute anything. The
# first version of this looked at `docker port` anchored to the INTERNAL port, and made
# mistakes on both sides: it aborted the installation because of a phpMyAdmin in `-p
# 8080:80` (with free 80/443, sending the owner to take down his website), and let a real
# proxy pass through in `-p 80:8080`, which is how you access Traefik without privileges.
#
# Separator is "|", not TAB: tab is IFS-whitespace, so two tabs in a
# row become one and the empty field in the middle SOME — a proxy
# uploaded with `docker run` (without compose label) lost the image, and
# the hosting Traefik called "coolify-proxy" was classified as an intruder.
dono_das_portas() {  # dono_das_portas < lines → echoes "nome|projeto|imagem"
  local nome proj img ports
  while IFS='|' read -r nome proj img ports; do
    [ -n "$nome" ] || continue
    case "${ports// /}" in
      *:80-\>*|*:443-\>*) printf '%s|%s|%s' "$nome" "$proj" "$img"; return 0;;
    esac
  done
  return 1
}

# `nome_do_projeto_compose` and the proxy's external network check live
# in _common.sh: update.sh needs the same two things and duplicating them
# was guaranteeing that one of the copies would age out. This file uses
# them after the `source` of the 2 block (nothing above it depends on them).

# The deciding question is "o Docker consegue publicar a porta?", and the answer
# comes from TRYING — not from inferring. Every heuristic about `docker port` or
# `ss` makes a mistake in some real case (unprivileged proxy publishing 80:8080, app
# in 8080:80, bind only in loopback, `ss` outside the PATH, userland-proxy turned
# off), and it makes mistakes on both sides: either it aborts a good installation,
# or it causes a port shock up front. Pretend publishing uses exactly the mechanics
# that Caddy will use, so there is no space between the test and reality. The
# container leaves immediately; the image is the same one that the compose kit already uses.
porta_publicavel() {  # porta_publicavel <porta>
  docker run --rm -p "$1:$1" --entrypoint /bin/true alpine:3.20 >/dev/null 2>&1
}

# The final decision, isolated so that it can be exercised without
# Docker: this is the point that has already been made wrong twice (once
# by treating Caddy itself as an intruder, another by allowing a proxy
# other than Traefik to pass through), and both times the error only
# appeared when actually running on a VPS. Echoes: caddy | traefik | blocks
decide_proxy() {  # decide_proxy <portas_ocupadas> <projeto_do_dono> <projeto_atual> <image> <name> [owner_tree] [current_tree]
  local ocupadas="${1:-}" dono_proj="${2:-}" meu_proj="${3:-}" img="${4:-}" nome="${5:-}"
  local dono_dir="${6:-}" meu_dir="${7:-}"
  [ -z "$ocupadas" ] && { printf 'caddy'; return 0; }
  # The doors have THIS SAME installation, already live: it is the
  # re-execution, which the kit itself teaches as a way to correct a response.
  #
  # But "mesma instalação" is NOT the same as "mesmo nome de projeto": the
  # name is the basename of the folder, and every copy of the repo is called
  # DeskcommCRM. Two sibling trees (/root/DeskcommCRM and
  # /root/apagar7/DeskcommCRM) collide in the name `deskcommcrm` and this line
  # declared them re-executing each other — exactly the case that port scanning was
  # written to catch. Measured on a production VPS in 2026-08-24: a class installation
  # came by, recreated the CRM containers live with her .env, and switched the
  # production installation database, without a warning. What separates the two is the TREE.
  #
  # Unknown tree (container without the label, or created outside of compose) falls
  # into the previous behavior on purpose: it is not possible to AFFIRM sister copy,
  # and closing in the dark would break the legitimate re-execution that the kit teaches.
  if [ -n "$dono_proj" ] && [ "$dono_proj" = "$meu_proj" ]; then
    if [ -n "$dono_dir" ] && [ -n "$meu_dir" ] && [ "$dono_dir" != "$meu_dir" ]; then
      printf 'bloqueia'; return 0
    fi
    printf 'caddy'; return 0
  fi
  eh_traefik "$img" "$nome" && { printf 'traefik'; return 0; }
  printf 'bloqueia'
}

# Is it a Traefik? Compares the image+name pair in lower case. The previous
# version used `*[Tt]raefik*`, which only has an equivalence class on the first
# character: a "TRAEFIK-PROXY" container would escape and be treated as an intruder.
eh_traefik() {  # eh_traefik <image> <name>
  case "$(printf '%s %s' "${1:-}" "${2:-}" | tr '[:upper:]' '[:lower:]')" in
    *traefik*) return 0;;
  esac
  return 1
}

# The ONLY Traefik on a `docker ps` list — and only when it's unique.
#
# Needed because published-port discovery CANNOT see host-mode proxies: they
# share the host's network stack, listen on 80/443 without publishing ports,
# and have an EMPTY Ports column in `docker ps`. Measured on docker 28.3.2: a
# `--network host` container has Ports=[] even with `-p 80:80` (the daemon
# warns "Published ports are discarded when using host network mode");
# positive control: the same nginx on a bridge with `-p 8080:80` shows
# "0.0.0.0:8080->80/tcp". This is Hostinger's configuration; without this path, the
# port owner remains "não identificado" and installation stops at the blocking screen.
#
# CLOSED failure in the plural: with two Traefiks it is not possible to know which
# one has the ports, and guessing publishes the CRM behind the wrong proxy — a site
# that "instala com sucesso" and does not respond. In this case, no one is elected
# and the blocking panel, which at least tells what to do, becomes the outcome again.
unico_traefik() {  # unico_traefik < lines "nome|projeto|imagem|portas" → echoes "nome|projeto|imagem"
  local nome proj img ports achado="" n=0
  while IFS='|' read -r nome proj img ports; do
    [ -n "$nome" ] || continue
    eh_traefik "$img" "$nome" || continue
    achado="$nome|$proj|$img"; n=$((n + 1))
  done
  [ "$n" = 1 ] || return 1
  printf '%s' "$achado"
}

# Which network to record on TRAEFIK_NETWORK. Isolated from Docker so
# it can be exercised: this is where TWO opposing conclusions live,
# and each one was the only one implemented at some point in the kit.
#
#   Traefik on an OWN bridge → his network (the app is attached to it).
#     Measured with real Traefik v3.3: with the label pointing to the project
#     network, the request remains in HTTP 000 (timeout) even with the
#     container on both networks; just pointing to the PROXY network becomes HTTP 200.
#
#   Traefik in HOST mode → an OURS bridge, which the installer creates. Here the
#     proxy is not on any Docker network (`.NetworkSettings.Networks` returns the
#     string "host", which exists in `docker network ls` but with the `host`
#     driver and does not accept containers alongside a bridge). Sharing the host's
#     stack, it reaches any bridge by IP — measured on this machine: container in
#     `--network host` does `curl` on the IP of a container on a separate bridge
#     and receives HTTP 200. So the network to point to is a bridge where the app
#     is, and we use a dedicated one instead of the project's `_internal` for two
#     measured reasons: (1) compose refuses `external` pointing to the network that
#     it would create itself — "network <projeto>_internal declared as external, but
#     could not be found" in a new installation; (2) `internal` has redis NO PASSWORD,
#     and the proxy network is the only one that can receive containers from outside.
#
#   Traefik on MORE THAN ONE network → `coolify` if it is among them;
#     otherwise empty, and the caller refuses asking TRAEFIK_NETWORK. docker
#     lists networks in alphabetical order, so "a primeira" is the one that wins
#     the alphabet, not the one the panel uses for sites — measured on a VPS with
#     Coolify: with a `aaa-simulado` network hanging from coolify-proxy, this
#     function returned `aaa-simulado`. What would happen to the domain was NOT
#     measured; The risk of choosing blindly is connecting the CRM to another project's
#     network, or to a `internal`/non-attachable network that brings down the `up -d`.
rede_do_traefik() {  # rede_do_traefik <NetworkMode container> <container networks> <project bridge>
  local netmode="${1:-}" redes="${2:-}" nossa="${3:-}"
  [ "$netmode" = host ] && { printf '%s' "$nossa"; return 0; }
  set -- $redes
  [ $# -le 1 ] && { printf '%s' "${1:-}"; return 0; }
  case " $* " in *" coolify "*) printf 'coolify' ;; esac
}

# How Traefik from hosting CALLS ports 80 and 443. The names `web` and
# `websecure` are a documentation convention, not a rule: EasyPanel calls
# his names `http` and `https`, and a label pointing to an entrypoint that
# does not exist does not generate any error — Traefik simply ignores the
# route, the domain falls into 404 on the panel and the installation ends green
# with the site muted. Measured on a VPS with EasyPanel: 6 containers live,
# /api/v1/health healthy inside and the domain returning the dashboard error page.
#
# The Traefik configuration arrives via env
# (TRAEFIK_ENTRYPOINTS_<NAME>_ADDRESS) or via flag (--entrypoints.<name>.address),
# and the port can be `:80`, `0.0.0.0:80` or with IP. No name found returns empty,
# and whoever calls is left with the usual default — anyone who installs today
# behind a Traefik with the names in the documentation does not change their behavior.
#
# Isolated from Docker for the same reason as
# `rede_do_traefik`: so the test can exercise the decision without a VPS.
entrypoints_do_traefik() {  # entrypoints_do_traefik <container env and args, one per line> → "<nome do :80> <nome do :443>"
  printf '%s\n' "${1:-}" | awk '
    { l = tolower($0) }
    l ~ /entrypoints[._][a-z0-9-]+[._]address=/ {
      nome = l; sub(/[._]address=.*/, "", nome); sub(/.*entrypoints[._]/, "", nome)
      porta = l; sub(/.*address=/, "", porta); sub(/\/.*/, "", porta); sub(/.*:/, "", porta)
      if (porta == "80"  && http  == "") http  = nome
      if (porta == "443" && https == "") https = nome
    }
    END { print http " " https }'
}

# A Traefik elected by HOST MODE scan is suspicion, not proof. The
# published port election has the evidence in hand — the Ports column says
# `:80->`. Scanning for `--network host` has none: in host mode the column
# comes out empty for EVERYONE, so what it responds to is "existe um único
# Traefik em modo host nesta máquina", not "é ele quem está com as
# portas". All it takes is a NATIVE nginx or apache holding 80/443 and a
# Traefik in host mode serving something else for the installer to publish
# the CRM behind a proxy that doesn't respond: "instalou com sucesso" and the
# site goes silent — the silent outcome that this entire block exists to avoid.
#
# Closed in ACTION, open in INFORMATION: whoever is in front of
# the terminal confirms (and the question says what was found);
# whoever ran --yes receives a refusal that teaches the way out,
# which is to declare REVERSE_PROXY=traefik in the .env. The
# explicit statement remains valid — there it is the choice of the
# installer, not the installer's decision. Echoes: follow | question | refusal
confianca_no_dono_das_portas() {  # confianca_no_dono_das_portas <veio_da_varredura_host> <noninteractive>
  local varredura="${1:-0}" nao_interativo="${2:-0}"
  [ "$varredura" = 1 ] || { printf 'segue'; return 0; }
  [ "$nao_interativo" = 1 ] && { printf 'recusa'; return 0; }
  printf 'pergunta'
}

# Hide the core of a secret for the check screen.
mask() {
  local v="$1"
  if [ -z "$v" ]; then printf '(vazio)'; return; fi
  if [ "${#v}" -le 12 ]; then printf '%s' "****"; else printf '%s…%s (%d caracteres)' "${v:0:8}" "${v: -4}" "${#v}"; fi
}

# Reads the 4 credentials that supabase-provision.sh
# prints (`CHAVE='valor'`) WITHOUT interpreting the content.
#
# Why not `eval`: the values come out of `printf "%s='%s'"` without escaping the
# single quote, so a value that contains `'` closes the literal and the rest of the
# line returns to being CODE — and `SUPABASE_REGION`, which comes from the environment,
# is interpolated within the connection string that comes from there. Same stance as
# `load_env` (_common.sh): matches the key against a fixed list and copies the value as
# text. Key outside the list is ignored, so the output never creates arbitrary variable.
sb_carrega_credenciais() {
  local linha val
  while IFS= read -r linha; do
    val="${linha#*=\'}"; val="${val%\'}"
    case "$linha" in
      NEXT_PUBLIC_SUPABASE_URL=\'*\')      NEXT_PUBLIC_SUPABASE_URL="$val";;
      NEXT_PUBLIC_SUPABASE_ANON_KEY=\'*\') NEXT_PUBLIC_SUPABASE_ANON_KEY="$val";;
      SUPABASE_SERVICE_ROLE_KEY=\'*\')     SUPABASE_SERVICE_ROLE_KEY="$val";;
      SUPABASE_DB_URL=\'*\')               SUPABASE_DB_URL="$val";;
    esac
  done <<<"$1"
}

# Load only the functions above, without installing anything — this is how
# `test-validators.sh` exercises the validators: INSTALL_SH_LIB=1 . install.sh
if [ "${INSTALL_SH_LIB:-}" = "1" ]; then trap - EXIT; return 0; fi

# First interactive step of all — before the banner, for the
# rest of the installation to start in the chosen language.
perguntar_idioma_cli

banner

# ── 1. Preflight ────────────────────────────────────────────────────────────
fase 1 "$(t "Preparando o servidor")"
step "$(t "Verificando dependências")"

# A bare VPS (Hetzner, DigitalOcean, Contabo…) does not include
# Docker. Previously this was a dead end: the script stopped with
# "instale antes de continuar", leaving nontechnical users
# without instructions. Hosting templates (Hostinger, HostGator)
# already include Docker, so the kit's author never encountered the case.
#
# The official Docker installer is the same command as in their
# documentation; we didn't invent anything. In interactive mode QUESTION
# (installing something on someone's server without warning is an abuse of
# trust); with --yes it goes straight, which is the contract in this way.
if ! command -v docker >/dev/null 2>&1; then
  c_ylw "$(t "⚠ Docker não está instalado — é o motor que roda o CRM.")"
  instalar=1
  if [ "$NONINTERACTIVE" = 0 ]; then
    read -r -p "$(t "  Posso instalar agora? (S/n) ")" r
    case "${r:-Y}" in [Nn]*) instalar=0;; esac
  fi
  if [ "$instalar" = 1 ]; then
    c_dim "$(t "  Instalando (get.docker.com — o instalador oficial). Leva 1-2 minutos…")"
    # Send output to a log rather than /dev/null: silencing stderr also
    # hid the failure (full disk, stuck apt, unavailable architecture
    # all became the same generic message) — precisely what the trap
    # above prevents. A clean screen on success, the real cause on failure.
    _docker_log="$(mktemp)"
    if ! curl -fsSL https://get.docker.com | sh >"$_docker_log" 2>&1; then
      c_red "$(t "  Últimas linhas do instalador do Docker:")"; tail -15 "$_docker_log" >&2
      die "$(t "Não consegui instalar o Docker (log em {1}). Rode 'curl -fsSL https://get.docker.com | sh' e tente de novo." "$_docker_log")"
    fi
    rm -f "$_docker_log"; unset _docker_log
    command -v docker >/dev/null 2>&1 || die "$(t "Docker instalou mas não ficou no PATH. Reabra o terminal e rode de novo.")"
    c_grn "$(t "✓ Docker instalado")"
  else
    die "$(t "Sem Docker não dá para seguir. Instale com: curl -fsSL https://get.docker.com | sh")"
  fi
fi

for bin in docker git openssl curl; do
  command -v "$bin" >/dev/null 2>&1 || die "$(t "'{1}' não encontrado. Instale antes de continuar." "$bin")"
done
docker compose version >/dev/null 2>&1 || die "$(t "'docker compose' (v2) não encontrado.")"
docker info >/dev/null 2>&1 || die "$(t "O daemon do Docker não está rodando (ou seu usuário não tem permissão).")"
c_grn "$(t "✓ docker, git, openssl, curl ok")"

# RAM: images are prebuilt, so the stack STARTS with 2GB. But the
# production runbook requires 4GB for operation: 7 containers, with WAHA
# using ~150MB per session above ~300MB of Node overhead. Warning only below
# 1.5GB let operators install on 2GB believing they met the recommendation.
if [ -r /proc/meminfo ]; then
  mem_kb=$(awk '/MemTotal/{print $2}' /proc/meminfo)
  if ram_abaixo_do_recomendado "$mem_kb"; then
    c_ylw "$(t "⚠ Este servidor tem ~{1}MB de RAM. O CRM sobe, mas fica no limite:" "$((mem_kb/1024))")"
    c_ylw "$(t "  são 7 contêineres e o WhatsApp usa ~150MB por número conectado.")"
    c_ylw "$(t "  Adicione swap antes de operar — ver docs/runbooks/waha-hostgator.md.")"
  fi
fi

# ── 2. Repository ───────────────────────────── ─────────────────────────────
step "$(t "Localizando o projeto")"
if [ -f "$COMPOSE" ]; then
  c_grn "$(t "✓ rodando dentro do repositório")"
elif [ -f "$REPO_DIR/$COMPOSE" ]; then
  cd "$REPO_DIR"; c_grn "$(t "✓ repositório em ./{1}" "$REPO_DIR")"
else
  c_ylw "$(t "Clonando {1} ..." "$REPO_URL")"
  git clone --depth 1 "$REPO_URL" "$REPO_DIR"
  cd "$REPO_DIR"
fi
PROJECT_DIR="$(pwd)"
source "$KIT_DIR/_common.sh"

# ── Invariant 8 also applies to INSTALLATION ────────────────────────────
#
# `recusar_projeto_de_outra_arvore` already protected `update.sh`
# (:33) and `agent.sh` (:45), but not this file — where the
# incident entered. The sibling-copy screen below covers cases where
# the live installation OWNS ports 80/443; this guard always
# applies, because it checks the project's CONTAINERS rather than its proxy:
#
#   - VPS using the dashboard's Traefik (Coolify/Hostinger): `decide_proxy` exits through
#     `traefik` before comparing tree, and the panel is never reached;
#   - folder that has already completed an installation: install.sh itself writes
#     REVERSE_PROXY in the .env (:1413), and in the next round the `if [ -z ...
#     ]` that wraps the panel is fake — the installer turned off the guard itself;
#   - free 80/443 ports: `decide_proxy` returns `caddy` on the first line.
#
# In all three, `docker compose ... up -d` went up to the production park with
# the .env of this folder (another database, other keys) — the symptom
# measured was the password "parar de funcionar" and the WhatsApp connections dropped.
#
# HERE and not in the preflight: `projeto_pertence_a_outra_arvore` compares
# against `PROJECT_DIR`, which only exists from the line above. And before
# config collection, so as not to ask for any data from anyone who will be refused.
#
# A NEW installation is unaffected: without running project containers, the
# function returns empty and the guard allows it. Rerunning in the SAME
# directory is also allowed — it is the same tree.
# `DESKCOMM_ASSUMIR_PROJETO=1` explicitly allows intentional relocation, as at the other two call sites.
recusar_projeto_de_outra_arvore || die "$(t "Instalação interrompida para não derrubar o CRM que já está no ar nesta VPS.")"

# ── 3. Config collection ────────────────────────── ───────────────────────────
fase 2 "$(t "Suas informações")"
step "$(t "Configuração")"
# If .env already exists, load it to avoid repeating questions (idempotence).
if [ -f .env ]; then load_env .env; c_grn "$(t "✓ .env existente carregado")"; fi
# Answers saved from an attempt that did not reach the end. They load AFTER the
# .env on purpose: if both sources have the key, the most recent one is this one.
if [ -f "$PARTIAL_FILE" ]; then
  load_env "$PARTIAL_FILE"
  c_grn "$(t "✓ retomando: {1} resposta(s) guardadas da tentativa anterior" "$(grep -c '=' "$PARTIAL_FILE" 2>/dev/null || echo 0)")"
  c_dim "$(t "  (para responder tudo de novo do zero: rm {1})" "$PARTIAL_FILE")"
  # Without this line, being asked again about the token — after a
  # screen saying that N responses were saved — reads as an installer defect.
  c_dim "$(t "  (o token do Supabase é de conta e nunca entra no rascunho: ele é perguntado de novo. Enter pula)")"
fi

# ARM64: resolve a published release and verify all four images and the
# selected WAHA in the OCI index BEFORE creating a Supabase project,
# network, .env or schema. A Git tag can exist before CI finishes. On
# AMD64, retain the existing version fallback chain (below): the probe
# requires `docker buildx`, and every published image already supports amd64.
PLATAFORMA_HOST="$(plataforma_oci_do_host "$(uname -m 2>/dev/null || true)" 2>/dev/null || true)"
if [ "$PLATAFORMA_HOST" = linux/arm64 ]; then
  RELEASE_TAG="$(ultima_release_estavel)"
  VERSAO_ALVO="${RELEASE_TAG#v}"
  WAHA_EFETIVA="${WAHA_IMAGE:-$(imagem_waha_padrao_para_host)}"
  if [ -z "$RELEASE_TAG" ] || ! preflight_instalacao "$VERSAO_ALVO" "$PLATAFORMA_HOST" "$WAHA_EFETIVA"; then
    c_red "$(t "✖ Não há release numérica completa para ARM64, ou a WAHA escolhida não oferece ARM64.")"
    c_red "$(t "  Confira registry, visibilidade das quatro imagens e WAHA_IMAGE; depois repita.")"
    # The generic screen would suggest down -v/drop schema before any side effect.
    trap - EXIT
    exit 1
  fi
fi

# ── Reverse proxy: who has ports 80 and 443? ────────────────────────
# Keep this HERE, immediately after loading .env and BEFORE expensive work.
# Previously it was phase 2's last step, so users had already created a
# Supabase project, answered every question and waited for cloning before
# `docker compose up` failed with "Bind for 0.0.0.0:80 failed: port is already
# allocated". Detecting this before asking users to do any work is the minimum.
#
# The scan does NOT search for "traefik": it finds WHO
# PUBLISHES the ports, then identifies it. The previous
# version recognized only Traefik, so native nginx was treated
# as a free port until compose failed on the collision.
# Measured on a VPS running production: exactly that error in phase 4.
#
# Containers FROM THIS installation are ignored: on re-run
# our own Caddy is standing publishing 80/443, and treating
# it as "outro proxy" would kill idempotence — which is
# precisely what allows re-running to correct a wrong answer.
proj_atual="$(nome_do_projeto_atual)"

portas_ocupadas=""; n_ocupadas=0
porta_publicavel 80  || { portas_ocupadas="80"; n_ocupadas=1; }
porta_publicavel 443 || { portas_ocupadas="${portas_ocupadas:+$portas_ocupadas e }443"; n_ocupadas=$((n_ocupadas + 1)); }

# Identify the occupant for the MESSAGE only. The check above
# decides; an unknown owner NEVER means "pode instalar": fail closed.
# "|| true" is not decorative: in an assignment the pipeline status becomes the
# script status, and under `set -e` + `pipefail` a failing docker ps (or a
# consumer SIGPIPE) would kill the dumb installer, in the middle of the 2 phase.
dono_portas=""; dono_projeto=""; dono_imagem=""; dono_arvore=""
if [ -n "$portas_ocupadas" ]; then
  _dono="$(docker ps --format '{{.Names}}|{{.Label "com.docker.compose.project"}}|{{.Image}}|{{.Ports}}' 2>/dev/null | dono_das_portas || true)"
  if [ -n "$_dono" ]; then
    dono_portas="${_dono%%|*}"; _resto="${_dono#*|}"
    dono_projeto="${_resto%%|*}"; dono_imagem="${_resto#*|}"
    unset _resto
    # Which repository copy produced this container. This distinguishes "sou
    # eu rodando de novo" from "é a instalação irmã que está no ar" when both
    # directories are named DeskcommCRM and therefore share the project name.
    dono_arvore="$(docker inspect "$dono_portas" --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' 2>/dev/null || true)"
    dono_arvore="${dono_arvore%/}"
  fi
  unset _dono
fi

# Nobody PUBLISHES the ports, but they are busy: the candidate is a proxy in host
# mode, which listens to 80/443 through the machine's network stack and therefore
# leaves with the Ports column empty (the measurement is in `unico_traefik`).
# Without this branch, the owner would be "não identificado" and the installation
# would stop at the blocking panel — which requires putting REVERSE_PROXY=traefik in the
# .env, a path that would also die later. It's exactly the Hostinger VPS from issue #139.
#
# The election is SCHEDULED: whoever came from here does not have the Ports column as
# proof, and the `case` below addresses this difference (see `confianca_no_dono_das_portas`).
dono_por_varredura_host=0
if [ -n "$portas_ocupadas" ] && [ -z "$dono_portas" ]; then
  _host="$(docker ps --filter network=host --format '{{.Names}}|{{.Label "com.docker.compose.project"}}|{{.Image}}|{{.Ports}}' 2>/dev/null | unico_traefik || true)"
  if [ -n "$_host" ]; then
    dono_portas="${_host%%|*}"; _resto="${_host#*|}"
    dono_projeto="${_resto%%|*}"; dono_imagem="${_resto#*|}"
    dono_por_varredura_host=1
    unset _resto
  fi
  unset _host
fi

# Always initialized: the Traefik network block, further down, reads this variable
# without default, and under `set -u` an installation that already has REVERSE_PROXY=traefik
# in the .env (therefore without going through detection) would die with "unbound variable".
traefik_container=""

if [ -z "${REVERSE_PROXY:-}" ]; then
  # The deletion of the installation itself happens HERE, not in the scan: the
  # bind test has no way of deleting itself, so filtering our container before
  # only produced a "ocupado por ninguém" — blocking without a single command.
  _minha_arvore="${PROJECT_DIR:-$PWD}"; _minha_arvore="${_minha_arvore%/}"
  case "$(decide_proxy "$portas_ocupadas" "$dono_projeto" "$proj_atual" "$dono_imagem" "$dono_portas" "$dono_arvore" "$_minha_arvore")" in
  caddy)
    REVERSE_PROXY=caddy
    [ -n "$portas_ocupadas" ] && c_dim "$(t "  (as portas 80/443 já estão com esta instalação — seguindo)")"
    ;;
  traefik)
    # Why host mode scanning alone is not
    # enough is in `confianca_no_dono_das_portas`.
    case "$(confianca_no_dono_das_portas "$dono_por_varredura_host" "$NONINTERACTIVE")" in
    pergunta)
      c_ylw "$(t "⚠ As portas {1} estão ocupadas, mas NENHUM contêiner as publica." "$portas_ocupadas")"
      c_ylw "$(t "  O único Traefik em modo host aqui é '{1}'{2}." "$dono_portas" "${dono_imagem:+ ($(t "imagem") $dono_imagem)}")"
      printf '\n%s\n'   "$(t "  Em modo host o Docker não mostra as portas, então não consigo PROVAR que é ele")"
      printf '%s\n\n'   "$(t "  quem atende o seu domínio — poderia ser um nginx/apache instalado no servidor.")"
      printf '%s\n'     "$(t "  Se for ele, o CRM sai publicado por ele e tudo funciona.")"
      printf '%s\n\n'   "$(t "  Se não for, o site vai subir e não responder — sem erro nenhum na tela.")"
      if ! read -r -p "$(t "  É o '{1}' que atende o seu site? (s/N) " "$dono_portas")" _r; then _r=""; fi
      if ! resposta_sim "$_r"; then
        die "$(t "Ok, não vou arriscar. Descubra quem está com as portas 80/443 (ex.: 'ss -ltnp | grep :80')
e, se for mesmo um Traefik, ponha REVERSE_PROXY=traefik no .env e rode de novo.")"
      fi
      unset _r
      ;;
    recusa)
      c_red "$(t "✖ As portas {1} estão ocupadas, mas NENHUM contêiner as publica." "$portas_ocupadas")"
      printf '\n%s\n'   "$(t "  O único Traefik em modo host aqui é '{1}'{2}," "$dono_portas" "${dono_imagem:+ ($(t "imagem") $dono_imagem)}")"
      printf '%s\n\n'   "$(t "  e em modo host o Docker não mostra porta — não dá para provar que é ele quem atende.")"
      printf '%s\n'     "$(t "  Publicar o CRM atrás do proxy errado instala 'com sucesso' um site que não responde,")"
      printf '%s\n\n'   "$(t "  então em modo --yes eu paro aqui em vez de chutar.")"
      printf '%s\n'     "$(t "  É esse Traefik mesmo? Ponha no .env e rode de novo:")"
      printf '%s\n\n'   "       REVERSE_PROXY=traefik"
      printf '%s\n'     "$(t "  Não é? Confira quem está com as portas: ss -ltnp | grep -E ':80|:443'")"
      die "$(t "Não consigo identificar com certeza o dono das portas {1} em modo --yes." "$portas_ocupadas")"
      ;;
    esac
    REVERSE_PROXY=traefik
    traefik_container="$dono_portas"
    c_ylw "$(t "⚠ Detectei um Traefik já rodando neste VPS (contêiner '{1}', ocupando 80/443)." "$dono_portas")"
    c_ylw "$(t "  Vou publicar o CRM através dele em vez de subir um proxy próprio —")"
    c_ylw "$(t "  desligar o Traefik quebraria o que a sua hospedagem instalou.")"
    ;;
  *)
    # The preposition comes with the excerpt: "por o contêiner" is wrong if the sentence
    # contains "por" and the variable piece begins with article. And the image only enters if
    # is known — empty "(imagem )" was the symptom of a missing field.
    ocupante="${dono_portas:+$(t "pelo contêiner '{1}'{2}" "$dono_portas" "${dono_imagem:+ ($(t "imagem") $dono_imagem)}")}"
    ocupante="${ocupante:-$(t "por um programa do próprio servidor")}"
    # Sister copy has its own diagnosis: the generic panel below talks about
    # "porta ocupada", and whoever reads this in a recently cloned folder
    # doesn't connect the warning to the installation that is live — that's how
    # a class went over a production. Here the name of the TWO folders appears.
    if [ -n "$dono_arvore" ] && [ "$dono_projeto" = "$proj_atual" ] && [ "$dono_arvore" != "$_minha_arvore" ]; then
      c_red "$(t "✖ Já existe um DeskcommCRM NO AR nesta VPS, instalado em {1}." "$dono_arvore")"
      printf '\n%s\n'   "$(t "  Esta pasta ({1}) é outra cópia do repo. As duas se chamam" "$_minha_arvore")"
      printf '%s\n'     "$(t "  DeskcommCRM, então o Docker dá às duas o MESMO nome de projeto")"
      printf '%s\n\n'   "$(t "  ('{1}') — e instalar aqui recriaria os contêineres daquela." "$proj_atual")"
      printf '%s\n'     "$(t "  Na prática: o CRM que está no ar passaria a rodar com o .env DESTA pasta")"
      printf '%s\n\n'   "$(t "  (outro banco, outras chaves), e as conexões de WhatsApp cairiam.")"
      printf '%s\n'     "$(t "  Quer atualizar o que já existe? Use aquela pasta:")"
      printf '%s\n\n'   "       cd ${dono_arvore} && bash hostgator-setup-kit/update.sh"
      printf '%s\n'     "$(t "  Quer mesmo uma SEGUNDA instalação nesta VPS? Ela precisa de nome de")"
      printf '%s\n'     "$(t "  projeto e domínio próprios — ponha no .env desta pasta, antes de rodar:")"
      printf '%s\n\n'   "       COMPOSE_PROJECT_NAME=deskcomm-$(basename "${_minha_arvore}" | tr 'A-Z' 'a-z')-2"
      die "$(t "Instalação interrompida para não derrubar o DeskcommCRM que está no ar em {1}." "$dono_arvore")"
    fi
    # Agreement with the number of doors: "A porta 80 e 443 já está ocupada" came out
    # in the real test and reports text assembled without looking at the data itself.
    if [ "$n_ocupadas" -gt 1 ]; then
      c_red "$(t "✖ As portas {1} já estão ocupadas {2}." "$portas_ocupadas" "$ocupante")"
    else
      c_red "$(t "✖ A porta {1} já está ocupada {2}." "$portas_ocupadas" "$ocupante")"
    fi
    printf '\n%s\n'   "$(t "  O CRM precisa dessas duas portas para publicar o site com HTTPS. Subir um")"
    printf '%s\n\n'   "$(t "  segundo proxy nelas não funciona: o Docker recusa e a instalação para.")"
    printf '%s\n'     "$(t "  Como resolver, na ordem do mais provável:")"
    printf '\n%s\n'   "$(t "  1. Já é outro DeskcommCRM neste servidor? Então use aquele — entre na")"
    printf '%s\n'     "$(t "     pasta dele e rode: bash hostgator-setup-kit/update.sh")"
    printf '\n%s\n'   "$(t "  2. Não usa mais o que está ocupando? Desligue e rode este instalador de novo:")"
    [ -n "$dono_portas" ] && printf '%s\n' "$(t "       docker stop {1}" "$dono_portas")"
    printf '\n%s\n'   "$(t "  3. Quer manter os dois no ar? Aí o CRM tem de sair por um proxy só, e isso")"
    printf '%s\n'     "$(t "     é configuração manual — o kit automatiza esse caminho apenas para")"
    printf '%s\n\n'   "$(t "     Traefik (ponha REVERSE_PROXY=traefik no .env).")"
    if [ "$n_ocupadas" -gt 1 ]; then
      die "$(t "Libere as portas {1} (ou use a instalação que já existe) e rode de novo." "$portas_ocupadas")"
    fi
    die "$(t "Libere a porta {1} (ou use a instalação que já existe) e rode de novo." "$portas_ocupadas")"
    ;;
  esac
fi

# ── Cloudflare Tunnel: manual choice, behind NAT ─────────────────────────
# `cloudflared` DOES NOT go into `decide_proxy`: there is nothing to detect.
# Whoever is behind NAT (or CGNAT, or on a network that prohibits inbound) declares
# `REVERSE_PROXY=cloudflared` in the .env, in the same way as NPM manual. Here you
# can only check that the token came together and that the mode is not incompatible.
#
# The refusal in the single-server is due to DESIGN, not laziness:
# there Caddy also publishes the six APIs of Supabase (Auth, REST,
# Realtime, Storage...) via Caddyfile.single-server. Without Caddy,
# the tunnel has nowhere to send /auth/v1*, /rest/v1* and Supabase
# stops working — a site that "sobe" and doesn't log in. Until there is
# a tunnel Caddyfile that routes the APIs, refusing is the honest answer.
if [ "${REVERSE_PROXY:-}" = "cloudflared" ]; then
  if [ "${SINGLE_SERVER:-0}" = "1" ]; then
    die "$(t "REVERSE_PROXY=cloudflared não é suportado no modo single-server, porque o Supabase self-hosted depende do Caddy para publicar as APIs (Auth, REST, Storage...). Use o proxy padrão (Caddy) ou o Cloudflare Tunnel apenas com o Supabase na nuvem.")"
  fi
  if [ -z "${CLOUDFLARE_TUNNEL_TOKEN:-}" ]; then
    die "$(t "REVERSE_PROXY=cloudflared exige CLOUDFLARE_TUNNEL_TOKEN no .env.
Crie o túnel em Zero Trust > Networks > Tunnels, copie o token para essa linha
e rode de novo. Em Public Hostnames, aponte o seu domínio para http://app:3000.")"
  fi
  c_grn "$(t "✓ Cloudflare Tunnel: o Caddy fica desligado e o cloudflared publica por app:3000")"
  c_dim "$(t "  (lembre de bloquear /api/v1/webhooks/waha no WAF da Cloudflare — ver docker-compose.cloudflared.yml)")"
fi

# It stays OUT of `case` because whoever puts REVERSE_PROXY=traefik in the
# .env by hand — the way that the blocking panel just above TEACHES — skips
# the entire `case` and ends up in the network block with the empty variable,
# to die in "Não consegui descobrir a rede Docker do seu Traefik". The
# installer ordered something to be done that he himself didn't know how to finish.
if [ "${REVERSE_PROXY:-}" = "traefik" ] && [ -z "$traefik_container" ]; then
  if [ -n "$dono_portas" ] && eh_traefik "$dono_imagem" "$dono_portas"; then
    traefik_container="$dono_portas"
  else
    # Neither port owner nor host mode: Traefik may simply be stopped now
    # (panel restarting, VPS just connected). Looking for it among ALL
    # containers is what remains — and it remains closed in the plural, because
    # pointing to the wrong Traefik publishes the CRM on a proxy that no one accesses.
    _tk="$(docker ps --format '{{.Names}}|{{.Label "com.docker.compose.project"}}|{{.Image}}|{{.Ports}}' 2>/dev/null | unico_traefik || true)"
    [ -n "$_tk" ] && traefik_container="${_tk%%|*}"
    unset _tk
  fi
fi

# ── Supabase automatic (optional) ───────────────────── ─────────────────────
# Creating the project in the browser and copying 4 fields was the SLOWEST
# installation step (measured: ~59min of preparation versus ~3min of
# script) and the easiest to make a mistake — copying "Direct connection",
# which is IPv6-only and doesn't connect from a VPS IPv4, is the winning trap.
#
# With SUPABASE_ACCESS_TOKEN in the environment and the credentials still empty, the
# project is created here and the 4 variables enter directly into the flow, without
# copying and pasting. Without the token, nothing changes: the usual questions continue.
if [ -z "${NEXT_PUBLIC_SUPABASE_URL:-}" ] && [ -n "${SUPABASE_ACCESS_TOKEN:-}" ]; then
  step "$(t "Criando o projeto Supabase automaticamente")"
  _sb_out="$(bash "$KIT_DIR/supabase-provision.sh" "${APP_NAME:-DeskcommCRM}" "${SUPABASE_REGION:-sa-east-1}")" \
    || die "$(t "Não consegui criar o projeto Supabase. Crie no painel e rode de novo sem SUPABASE_ACCESS_TOKEN.")"
  # The script prints `CHAVE='valor'` to stdout (its visual goes to
  # stderr). The reading is by Parse, not by `eval` — the why is in
  # sb_carrega_credenciais(), and `test-validators.sh` charges that.
  sb_carrega_credenciais "$_sb_out"
  unset _sb_out

  # Credential that did not arrive must stop HERE. Without this check, the install
  # would continue with the empty variable and die up front, far from the cause — and
  # the person would see "erro de conexão" instead of "o provisionamento não devolveu X".
  if [ -z "${NEXT_PUBLIC_SUPABASE_URL:-}" ] || [ -z "${NEXT_PUBLIC_SUPABASE_ANON_KEY:-}" ] \
     || [ -z "${SUPABASE_SERVICE_ROLE_KEY:-}" ] || [ -z "${SUPABASE_DB_URL:-}" ]; then
    die "$(t "O provisionamento não devolveu as 4 credenciais. Crie o projeto no painel e rode de novo sem SUPABASE_ACCESS_TOKEN.")"
  fi
  c_grn "$(t "✓ Supabase pronto — as 4 credenciais entraram sozinhas")"
fi

# Each line: VARIABLE|question|pattern|validator|secret|optional The
# order matters: the project URL comes before the keys because the key
# validators match it (another project's key is a common and silent
# error). The final block (APP_NAME, SUPPORT_EMAIL, RESEND_*) is left last
# on purpose: it's all optional, and asking in the middle of the credentials
# would make it seem mandatory. All four accept Enter — and, when empty, the
# product degrades in a declared way (default brand; suspension screen
# without address; invitation showing the acceptance link on the screen itself).
# ── Which AI will serve ────────────────────────── ───────────────────────────
#
# Before now, the installer only knew how to ask for the key from Anthropic, and
# anyone who already had an account with another provider discovered this late: they
# installed it, registered the key "errada", and the agent didn't respond. OpenRouter
# changed the account of this choice — one key only gives access to hundreds of models from
# dozens of manufacturers, which is usually the simplest path for those just starting out.
#
# The question comes BEFORE the credentials because it decides WHICH
# credential will be asked; Asking later would force you to go back.
escolher_provedor() {
  # In a 2nd execution, the provider already chosen becomes the default — whoever
  # re-runs the script to correct something else should not have to re-choose this.
  local atual="${AI_PROVIDER:-}"
  if [ -z "$atual" ]; then
    if   [ -n "${OPENROUTER_API_KEY:-}" ]; then atual="openrouter"
    elif [ -n "${ANTHROPIC_API_KEY:-}" ];  then atual="anthropic"
    elif [ -n "${OPENAI_API_KEY:-}" ];     then atual="openai"
    fi
  fi

  if [ "$NONINTERACTIVE" = 1 ]; then
    AI_PROVIDER="${atual:-anthropic}"
    return 0
  fi

  printf '\n\033[1m%s\033[0m\n\n' "$(t "Qual inteligência artificial vai atender seus clientes?")"
  printf '  %s\n' "$(t "[1] OpenRouter  — uma chave, centenas de modelos de vários fabricantes.")"
  printf '                    %s\n' "$(t "O caminho mais simples para experimentar. (openrouter.ai/keys)")"
  printf '  %s\n' "$(t "[2] Anthropic   — o Claude. É o que melhor segue instruções longas e usa")"
  printf '                    %s\n' "$(t "as ferramentas do CRM. (console.anthropic.com)")"
  printf '  %s\n' "$(t "[3] OpenAI      — o GPT. (platform.openai.com/api-keys)")"
  printf '\n'
  printf '  %s\n\n' "$(t "Dá para trocar depois, e por parte do sistema, em Agente de IA → Provedores.")"

  local padrao_num=2
  case "$atual" in openrouter) padrao_num=1;; openai) padrao_num=3;; esac

  while :; do
    if ! read -r -p "$(t "Escolha (Enter = {1}): " "$padrao_num")" escolha; then escolha=""; fi
    [ -z "$escolha" ] && escolha="$padrao_num"
    case "$escolha" in
      1) AI_PROVIDER="openrouter"; break;;
      2) AI_PROVIDER="anthropic";  break;;
      3) AI_PROVIDER="openai";     break;;
      *) c_ylw "$(t "Digite 1, 2 ou 3.")";;
    esac
  done
}
escolher_provedor

# The key field of the CHOSEN provider — and his alone. Asking
# for all three would make the person think they need all three.
#
# The field is `opcional` (issue #670). `docs/deploy-selfhost` promises that it
# can be used for "deixar vazio e cadastrar a chave depois", and the runtime
# agrees (`lib/env.ts` treats the three keys as optional; missing all of them is
# `warn`, not an error) — but the installer required a key that PASSED a real call,
# and there was no way to upload the product without first opening an account with
# an AI provider. Whoever skips installs it, and the way back appears on the final
# screen (`pendencia_da_ia`, at the end). The validator continues to be valid for
# anyone who enters a key — what has changed is that skipping is no longer an error.
case "$AI_PROVIDER" in
  openrouter) CAMPO_IA="OPENROUTER_API_KEY|Chave da OpenRouter — a IA que atende (openrouter.ai/keys; Enter pula: dá para cadastrar depois pela tela, em IA › Credenciais)||v_openrouter|secret|opcional";;
  openai)     CAMPO_IA="OPENAI_API_KEY|Chave da OpenAI — a IA que atende (platform.openai.com/api-keys; Enter pula: dá para cadastrar depois pela tela, em IA › Credenciais)||v_openai|secret|opcional";;
  *)          CAMPO_IA="ANTHROPIC_API_KEY|Chave da Anthropic — a IA que atende (console.anthropic.com; Enter pula: dá para cadastrar depois pela tela, em IA › Credenciais)||v_anthropic|secret|opcional";;
esac

# The key from OpenAI is requested SEPARATELY when she is NOT the conversation
# provider, because listening to audio still depends on her (Whisper is from OpenAI).
# The knowledge base also accepts the key OpenRouter, with the same fixed model. Without
# this line, whoever chooses OpenRouter installs it thinking it is complete and
# discovers weeks later that the agent never heard an audio — which is exactly the defect
# already seen in production, with the right key in the .env and going to the wrong endpoint.
if [ "$AI_PROVIDER" = "openai" ]; then
  CAMPO_OPENAI_EXTRA=""
else
  CAMPO_OPENAI_EXTRA="OPENAI_API_KEY|Chave da OpenAI — para ouvir áudios; a base de conhecimento aceita OpenRouter (Enter pula: dá para cadastrar depois pela tela, em IA › Credenciais)||v_openai|secret|opcional"
fi

# ── The version this installation will run ───────────────────────────────────
# A new installation was born in `:latest`, and here `latest` DOES
# NOT mean "a última release": it follows the default branch, so it
# follows the top of `main` — code not yet released. Those who
# installed on 6 and those who installed on 20 were running different
# software, both saying "estou no latest", and support had no way of
# knowing which. Issue #184 arrived describing the environment as "latest do
# dia 06/08/2026", which is an admission that the version was not nameable.
#
# Resolved in REMOTE because the clone is `--depth 1` and does not have any tags. At
# ARM64 the version has already been resolved and checked by the pre-flight, up there.
[ "$PLATAFORMA_HOST" = linux/arm64 ] || VERSAO_ALVO="$(ultima_versao_publicada "$REPO_URL")"

# The git tag is a NECESSARY condition, not a sufficient one: it was born
# minutes before the images, and `deskcomm-worker`/`deskcomm-scheduler` only came
# into existence after the releases that are already published —
# `deskcomm-worker:1.2.1` will never exist, because v1.2.1 is past. Without this check,
# the client's .env would receive two impossible references and the kit would build
# them here silently, from the top of main: app from a release + worker from another code.
#
# Cascade, from the most specific to the most available.
# Each level asks for THREE images together, because
# installing them with them misaligned is the defect, not the solution.
if [ "$PLATAFORMA_HOST" = linux/arm64 ]; then
  : # OCI pre-flight has already passed
elif [ -n "$VERSAO_ALVO" ] && trio_publicado "$VERSAO_ALVO"; then
  : # the normal path: the three published in the latest version
elif trio_publicado "stable"; then
  c_ylw "$(t "⚠ A versão {1} ainda não tem as três imagens publicadas." "${VERSAO_ALVO:-$(t "mais recente")}")"
  c_ylw "$(t "  Instalando pelo canal 'stable' (a última versão completa).")"
  VERSAO_ALVO="stable"
elif [ -n "$VERSAO_ALVO" ]; then
  # Neither the version nor the `stable` have the trio. It goes like this —
  # compose has `build:` next to the worker and scheduler's `image:`, so they are
  # built here. It's slow, but it installs. What CANNOT happen is for this to happen
  # silently: the owner needs to know that two of his pieces came from the local source.
  c_ylw "$(t "⚠ As imagens do worker e do agendador ainda não estão publicadas.")"
  c_ylw "$(t "  Elas serão construídas neste servidor — leva alguns minutos a mais.")"
  c_ylw "$(t "  Rode 'bash hostgator-setup-kit/update.sh' quando a próxima versão sair.")"
else
  # OPEN failure: no network or no tag on the remote, continue as before.
  # Stopping the installation because it doesn't resolve a number would be
  # trading predictability for availability — but the warning goes out, because
  # the owner needs to know that it was on a mobile channel instead of a version.
  VERSAO_ALVO="latest"
  c_ylw "$(t "⚠ Não consegui descobrir a última versão publicada (rede?).")"
  c_ylw "$(t "  Instalando pelo canal 'latest'. Depois rode: bash hostgator-setup-kit/update.sh")"
fi
IMAGEM_APP_DEFAULT="${IMG_APP}:${VERSAO_ALVO}"

FIELDS=(
  "DOMAIN|Domínio do CRM (ex: crm.suaempresa.com.br)||v_domain||"
  "ACME_EMAIL|Seu e-mail (avisos de SSL)||v_email||"
  "APP_IMAGE|Imagem Docker do app|${IMAGEM_APP_DEFAULT}|||"
  "NEXT_PUBLIC_SUPABASE_URL|Supabase Project URL (Settings > API)||v_supabase_url||"
  "NEXT_PUBLIC_SUPABASE_ANON_KEY|Supabase anon key (Settings > API)||v_anon||"
  "SUPABASE_SERVICE_ROLE_KEY|Supabase service_role key (Settings > API)||v_service|secret|"
  "SUPABASE_DB_URL|Supabase connection string — Session pooler, modo URI (Settings > Database)||v_db_url|secret|"
  # Account token, which is why it DOES NOT go to `.env` (there is no
  # `envq` for it): the Management API it opens creates and deletes projects,
  # and saving it on a VPS would be exchanging a first impression bug for a
  # security liability. It is used once, here, and disappears with the process.
  #
  # Without it, the Website URL of the Supabase project is at `localhost:3000` — and
  # the password reset, email confirmation and invitation acceptance arrive with a
  # link to a machine that does not exist outside of the developer's laptop. It was
  # the status of EVERY installation done using the documented path. (issue #431/#426)
  "SUPABASE_ACCESS_TOKEN|Token de acesso do Supabase — configura os links de e-mail (supabase.com/dashboard/account/tokens). NÃO fica salvo. Enter pula|||secret|opcional"
  "$CAMPO_IA"
  ${CAMPO_OPENAI_EXTRA:+"$CAMPO_OPENAI_EXTRA"}
  "OWNER_EMAIL|E-mail do primeiro admin (dono)||v_email||"
  "OWNER_PASSWORD|Senha do primeiro admin (mínimo 8 caracteres)||v_password|secret|"
  "APP_NAME|Nome que aparece na interface (Enter para o padrão)|LeadPilot CRM|||"
  # Installation language. It is NEXT to the product name on purpose:
  # the two questions are "como o sistema se apresenta", and
  # separating them would make the second look like technical configuration.
  "APP_LOCALE|Idioma do sistema — 1) Português  2) Español (Enter = Português)|en|v_locale||"
  # Without default, and `opcional`: in `--yes`, `ask_one` returns 0 without associating the
  # variable (field without default and without `opcional` dies in `die`), and `envq` there
  # below uses `${APP_ACCENT_HEX:-}`. Enter = the color of the product, which is the
  # usual behavior for those who don't have their own brand.
  "APP_ACCENT_HEX|Cor da sua marca em hex, ex.: #7a5cd6 (Enter usa a cor do sistema)||v_hex||opcional"
  "SUPPORT_EMAIL|E-mail de suporte que SEUS clientes veem (Enter pula)||v_email||opcional"
  "RESEND_API_KEY|Chave da Resend — envia convite e e-mail de LGPD (resend.com/api-keys; Enter pula: dá para configurar depois, em Admin → E-mail)|||secret|opcional"
  "RESEND_FROM_EMAIL|Remetente dos e-mails, de um domínio verificado na Resend (Enter pula)||v_email||opcional"
)

# A single point to translate the PROMPT: the FIELDS[] fields are
# separated by '|', and touching each line of the array would break this
# separator when writing the translation (comma or slash within the
# Spanish text). Passing the F_PROMPT through t() here covers the ~15
# questions with one entry per table prompt, rather than rewriting the array syntax.
field_at() { IFS='|' read -r F_VAR F_PROMPT F_DEF F_VAL F_SEC F_OPT <<< "${FIELDS[$1]}"; F_PROMPT="$(t "$F_PROMPT")"; }

if [ "$NONINTERACTIVE" = 0 ]; then
  c_dim "$(t "Dica: em qualquer pergunta, digite 'voltar' para refazer a anterior.")"
  if [ "$AI_PROVIDER" != "openai" ]; then
    c_ylw "$(t "A chave da OpenAI é opcional, mas sem ela a IA não ouve áudio nem consulta a base de conhecimento.")"
  fi
fi

i=0
while [ "$i" -lt "${#FIELDS[@]}" ]; do
  field_at "$i"
  set +e; ask_one "$F_VAR" "$F_PROMPT" "$F_DEF" "$F_VAL" "$F_SEC" "$F_OPT"; rc=$?; set -e
  if [ "$rc" = "2" ]; then
    if [ "$i" -eq 0 ]; then c_ylw "$(t "  Essa já é a primeira pergunta.")"; continue; fi
    i=$((i-1)); field_at "$i"; unset "$F_VAR"      # clears the previous one so it can be asked again
  else
    i=$((i+1))
  fi
done

# ── check: the last chance to correct without undoing anything ──────────────
# In a 2nd run, all the fields already come from the .env — so this screen
# is also the way to fix a previously entered wrong value, which was
# previously stuck in the .env without any way to change it through the installer.
if [ "$NONINTERACTIVE" = 0 ]; then
  while :; do
    printf '\n\033[1m%s\033[0m\n\n' "$(t "Confira antes de eu escrever a configuração:")"
    n=1
    for f in "${FIELDS[@]}"; do
      IFS='|' read -r v p _d _val sec _o <<< "$f"
      if [ "$sec" = "secret" ]; then printf '  [%2d] %-28s %s\n' "$n" "${v}" "$(mask "${!v:-}")"
      else printf '  [%2d] %-28s %s\n' "$n" "${v}" "${!v:-$(t "(vazio)")}"; fi
      n=$((n+1))
    done
    printf '\n'
    if ! read -r -p "$(t "Está tudo certo? (Enter = continuar / número = corrigir): ")" answer; then answer=""; fi
    [ -z "$answer" ] && break
    case "$answer" in
      ''|*[!0-9]*) c_ylw "$(t "Digite o número do item que quer corrigir, ou Enter para continuar.")"; continue;;
    esac
    if [ "$answer" -lt 1 ] || [ "$answer" -gt "${#FIELDS[@]}" ]; then
      c_ylw "$(t "Número fora da lista.")"; continue
    fi
    field_at "$((answer-1))"; unset "$F_VAR"
    set +e; ask_one "$F_VAR" "$F_PROMPT" "$F_DEF" "$F_VAL" "$F_SEC" "$F_OPT"; set -e
  done
else
  # No screen to check: validators remain the safety net.
  for f in "${FIELDS[@]}"; do
    IFS='|' read -r v _p _d val _sec opt <<< "$f"
    [ -z "$val" ] && continue
    [ -z "${!v:-}" ] && { [ -n "$opt" ] && continue; die "$(t "Falta {1} (modo --yes exige .env preenchido)." "$v")"; }
    if ! msg="$("$val" "${!v}" 2>&1)"; then
      c_red "$(t "✖ {1} inválido:" "$v")"; printf '%s\n' "$msg"
      die "$(t "Corrija o .env e rode de novo.")"
    fi
  done
fi

# Derivados
NEXT_PUBLIC_APP_URL="https://${DOMAIN}"
NEXT_PUBLIC_ADMIN_URL="https://${DOMAIN}"

# ── 4. Generation of secrets (idempotent: only generates what is missing) ────────────────
step "$(t "Gerando segredos")"
gen_hex() { openssl rand -hex 32; }
gen_b64() { openssl rand -base64 32; }
: "${INTERNAL_SECRET:=$(gen_hex)}"
: "${INTERNAL_CRON_SECRET:=$(gen_hex)}"
: "${NUVEMSHOP_OAUTH_ENCRYPTION_KEY:=$(gen_hex)}"
: "${CPF_ENCRYPTION_KEY:=$(gen_b64)}"
: "${AI_CRED_AES_KEY:=$(gen_b64)}"
: "${WAHA_BYO_ENCRYPTION_KEY:=$(gen_b64)}"
: "${IMPERSONATE_COOKIE_SECRET:=$(gen_hex)}"
: "${LGPD_SIGNING_KEY:=$(gen_hex)}"
: "${WAHA_HMAC_SECRET:=$(gen_hex)}"
: "${SRH_TOKEN:=$(gen_hex)}"
: "${WAHA_API_KEY:=$(gen_hex)}"
# Voice call (spec 18). ALWAYS generated, even with the feature turned off: the
# service doesn't go up without admin, and asking the owner to invent three
# secrets on the day he wants to turn on the voice is the "edite o .env à mão" that
# packaging doctrine prohibits. Gerar doesn't care at all — COMPOSE_PROFILES cares.
: "${WACALLS_ADMIN_USER:=deskcomm}"
: "${WACALLS_ADMIN_PASSWORD:=$(gen_hex)}"
: "${WACALLS_API_TOKEN:=$(gen_hex)}"
# The WAHA container expects a hex SHA512 HASH; the app sends plaintext in X-Api-Key.
WAHA_API_KEY_SHA512="$(printf '%s' "$WAHA_API_KEY" | openssl dgst -sha512 -hex | awk '{print $NF}')"
UPSTASH_REDIS_REST_TOKEN="$SRH_TOKEN"
c_grn "$(t "✓ segredos prontos")"

# ── 5. Escreve .env (600) ───────────────────────────────────────────────────
# Where Traefik finds the app. The two scenarios and the two measurements that
# separate them are in `rede_do_traefik`; Here you only search Docker for what it asks for.
#
# The bridge reserved for this project comes from `rede_reservada_do_proxy`
# (_common.sh), which uses the same name that compose calculates
# (NormalizeProjectName: lowercase, just [a-z0-9_-], `_`/`-` initials trimmed). A
# raw `basename` diverges into a folder with a capital letter, period or initial
# underscore — and then the installer creates a network and compose looks for another.
rede_do_projeto="$(rede_reservada_do_proxy)"
if [ "$REVERSE_PROXY" = "traefik" ] && [ -z "${TRAEFIK_NETWORK:-}" ] && [ -n "$traefik_container" ]; then
  # "|| true" in both: without it the explanatory `die` below — which is the
  # RIGHT treatment of this case — is unattainable. In an assignment, the
  # pipeline status becomes the script status; if the hosting panel recreated the proxy
  # between detection and here, docker inspect leaves 1, 2>/dev/null swallows the
  # message and the installer goes to the generic error panel without saying what happened.
  traefik_netmode="$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$traefik_container" 2>/dev/null || true)"
  traefik_redes="$(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$traefik_container" 2>/dev/null || true)"
  TRAEFIK_NETWORK="$(rede_do_traefik "$traefik_netmode" "$traefik_redes" "$rede_do_projeto")"
  [ "$traefik_netmode" = "host" ] && \
    c_dim "$(t "  (o Traefik roda em modo host, então o CRM publica numa rede própria: {1})" "$TRAEFIK_NETWORK")"
fi
if [ "$REVERSE_PROXY" = "traefik" ] && [ -z "${TRAEFIK_NETWORK:-}" ]; then
  [ "$(printf '%s' "${traefik_redes:-}" | wc -w)" -gt 1 ] && \
    die "$(t "O seu Traefik está em mais de uma rede Docker ({1}) e não sei por qual ele alcança os sites.
Ponha TRAEFIK_NETWORK=<nome> no .env com a rede certa antes de tentar de novo." "${traefik_redes% }")"
  die "$(t "Não consegui descobrir a rede Docker do seu Traefik. Rode 'docker network ls',
identifique a rede dele e ponha TRAEFIK_NETWORK=<nome> no .env antes de tentar de novo.")"
fi
# The entrypoint names come out of the SAME container that already responded over the
# network. It only enters where the .env is empty: whoever declared the name by hand
# sends more than reading it — it's the same rule that TRAEFIK_NETWORK follows just above.
if [ "$REVERSE_PROXY" = "traefik" ] && [ -n "$traefik_container" ] \
   && { [ -z "${TRAEFIK_ENTRYPOINT:-}" ] || [ -z "${TRAEFIK_ENTRYPOINT_HTTP:-}" ]; }; then
  traefik_conf="$(docker inspect \
    -f '{{range .Config.Env}}{{println .}}{{end}}{{range .Args}}{{println .}}{{end}}' \
    "$traefik_container" 2>/dev/null || true)"
  entrypoints_achados="$(entrypoints_do_traefik "$traefik_conf")"
  if [ -z "${TRAEFIK_ENTRYPOINT_HTTP:-}" ] && [ -n "${entrypoints_achados%% *}" ]; then
    TRAEFIK_ENTRYPOINT_HTTP="${entrypoints_achados%% *}"
  fi
  if [ -z "${TRAEFIK_ENTRYPOINT:-}" ] && [ -n "${entrypoints_achados##* }" ]; then
    TRAEFIK_ENTRYPOINT="${entrypoints_achados##* }"
  fi
  if [ -n "${TRAEFIK_ENTRYPOINT:-}" ]; then
    c_dim "$(t "  (entrypoints do seu Traefik: {1} para HTTP, {2} para HTTPS)" "${TRAEFIK_ENTRYPOINT_HTTP:-web}" "$TRAEFIK_ENTRYPOINT")"
  fi
fi
# Check (and create, when the network is ours) — at _common.sh, because
# update.sh needs the same guarantee before his `dc up -d`. It also
# applies the default 'traefik', so the variable is ready for the .env below.
garantir_rede_do_proxy

# ── Telemetry: ask, don’t assume ─────────────────────────────────────
# Issue #100. Previously, anyone who didn't define SENTRY_DSN sent an error report
# to the community's Sentry without having decided anything — and only found out in
# the final message, AFTER it was installed. In a product that runs on the user's
# infrastructure, with data from their customers, consent comes first. Anyone who
# already has a value in .env sends it: the question does not overwrite a previous choice.
if [ -z "${SENTRY_DSN+x}" ]; then
  if [ "$NONINTERACTIVE" = 1 ]; then
    # Automation does not consent to anyone. Without explicit value, it is turned off.
    SENTRY_DSN="off"
  else
    step "$(t "Telemetria de erros (opcional)")"
    printf '%s\n' "$(t "Podemos receber os relatórios de ERRO desta instalação (stack trace) para")"
    printf '%s\n' "$(t "corrigir bugs que afetam todo mundo. CPF, telefone e e-mail são substituídos,")"
    printf '%s\n' "$(t "cabeçalhos sensíveis removidos e tokens de webhook/convite redigidos da URL.")"
    printf '%s\n' "$(t "NÃO enviamos rastreamento de performance nem replay de sessão.")"
    printf '%s\n' "$(t "Seus dados de clientes, conversas e banco NUNCA saem daqui.")"
    printf '\n%s\n' "$(t "Você pode mudar depois no .env, a qualquer momento.")"
    read -r -p "$(t "  Enviar relatórios de erro anonimizados? (s/N) ")" _tel
    if resposta_sim "${_tel:-}"; then
      SENTRY_DSN=""
      c_grn "$(t "✓ Telemetria de erros ligada — obrigado, isso ajuda o projeto.")"
    else
      SENTRY_DSN="off"
      c_grn "$(t "✓ Telemetria desligada — nada será enviado.")"
    fi
  fi
fi

step "$(t "Escrevendo .env")"
umask 077

# Every value comes out through `envq` (defined above, next to save_partial):
# between DOUBLE quotes, with `\`, `"`, `$` and backticks escaped. Without this, a
# `APP_NAME=Loja do João` (or a password with # or $) would break everything that
# reads this file with `source` — the kit's scripts and the recipe from the README itself
# (`source .env && curl ...`) —, and the single-quote version that came before
# it broke the third reader, Compose's `env_file: .env`, in every name with
# an apostrophe. The reason for each escaped character is in the envq comment.

# ── Preserves what the installer DOES NOT know ────────────────────────────────
#
# The block below closes with `} > .env`, which is TRUNCANT: it
# rewrites the entire file from a closed list of keys. Whoever added
# any variable by hand — an AI provider key that the kit doesn't ask
# for yet, a model knob, an own endpoint — LOST everything when
# re-running the script. And the README sells install.sh as idempotent, so
# re-running is exactly what is expected of anyone who wants to correct data.
#
# The symptom is one of the worst: the installation continues to go up, without any error,
# and only later does someone discover that the agent has returned to the default provider.
#
# Here the unknown keys are read from the current .env and reissued at the
# end of the new file. Comparison by NAME of the variable, against the list
# that this script writes — this way, a new key that the kit becomes aware of
# is no longer "alheia" alone, without anyone needing to maintain a second list.
PRESERVADAS=""
if [ -f .env ]; then
  # ── First of all: reload the current .env in the environment ────────────────────
  #
  # This is the BIGGEST hole, and it is invisible: several keys in the closed list are
  # written as `envq X "${X:-}"` — the value of the SHELL variable. In a
  # re-execution the shell does not have these variables (the installer only
  # collects them in the interactive flow, and optional key is not asked), so they
  # are rewritten EMPTY. In other words: the OpenRouter key that the person
  # configured by hand is DELETED by a line that seemed to be just passing on the value.
  #
  # DO NOT reload the .env here. There was a `set -a; . ./.env; set +a` at this point,
  # justified by "loading the current .env first causes `${X:-}` to fall back into the
  # value that already existed" — and this premise is FALSE: `install.sh:757`
  # already does `load_env .env` before the interview, and `_common.sh:266` does
  # `printf -v` + `export` unconditionally. The file is already uploaded and exported here.
  #
  # What the rereading actually did was UNDO the interview: the person
  # corrected a wrong value on the screen and `.` overwrote it with the
  # old one on the disk. Measured at triage; the preservation of
  # extraneous variables (the loop below) continues to work without these lines.

  # `$KIT_DIR/install.sh`, not `"$0"`: this block runs AFTER the `cd` of the line
  # 662, and with relative `$0` (the `bash install.sh` that README:34 documents) the
  # grep looks for the file in the wrong directory and dies with "No such file or
  # directory" — killing the 2nd execution, which README:126/:138
  # documents as supported. `KIT_DIR` (line 16) is absolute and immune to `cd`.
  CONHECIDAS="$(grep -oE "^\s*envq [A-Z_][A-Z0-9_]*" "$KIT_DIR/install.sh" | awk '{print $2}' | sort -u)"
  while IFS= read -r linha; do
    case "$linha" in
      ''|'#'*) continue;;
    esac
    nome="${linha%%=*}"
    case "$nome" in
      *[!A-Za-z0-9_]*|'') continue;;
    esac
    if ! printf '%s\n' "$CONHECIDAS" | grep -qx "$nome"; then
      PRESERVADAS="${PRESERVADAS}${linha}
"
    fi
  done < .env
  if [ -n "$PRESERVADAS" ]; then
    c_ylw "$(t "→ preservando {1} variável(is) que você acrescentou à mão" "$(printf '%s' "$PRESERVADAS" | grep -c .)")"
  fi
fi

# The tag that the owner chose (the APP_IMAGE field is editable in the interview)
# decides the pull_policy of the three images. The rule is measured, not aesthetic: with
# `always` and the registry not responding to that reference, `up -d` FAILS and the
# container does not go up, even with the image already on disk. In an immutable tag,
# this does not protect against anything — it only ties the increase in CRM to the
# availability of GHCR. In a mobile tag, it's the opposite: without `always`, the new version
# never arrives. Look at the last segment of the path: `registry.local:5000/x/y` has ':' and NO
# has tag, and a naive `${APP_IMAGE##*:}` would return "5000/x/y" as if it were
# one. A `@sha256:...` falls here as an immutable tag, which is correct.
_ref_final="${APP_IMAGE##*/}"
case "$_ref_final" in
  *@sha256:*)
    # The operator pinned the app for DIGEST. Deriving the tag from there
    # would produce `deskcomm-worker:<hash-do-app>` — a reference that
    # doesn't exist anywhere, and `pull` would fail with "manifest unknown"
    # without anyone understanding why. Worker and scheduler go to the
    # stable channel, and the warning goes out because whoever pinned the
    # digest had a reason and needs to know that it didn't spread to the other two.
    TAG_ALVO="stable"
    c_ylw "$(t "⚠ APP_IMAGE está pinado por digest.")"
    c_ylw "$(t "  O worker e o scheduler ficam em 'stable' — ajuste WORKER_IMAGE/SCHEDULER_IMAGE")"
    c_ylw "$(t "  no .env se você precisa deles num digest específico também.")"
    ;;
  *:*) TAG_ALVO="${_ref_final##*:}" ;;
  *)   TAG_ALVO="latest" ;;   # image without ':' is :latest by definition of Docker
esac
case "$TAG_ALVO" in
  latest|main|stable) PULL_POLICY_ALVO="always" ;;
  *)                  PULL_POLICY_ALVO="missing" ;;
esac

{
  printf '# Gerado por install.sh — NÃO comitar. Contém segredos.\n'
  envq APP_IMAGE "$APP_IMAGE"
  envq APP_PULL_POLICY "$PULL_POLICY_ALVO"
  # Worker and scheduler come with the SAME version of the app: one in 1.2.1
  # and the other in `latest`, it's a compatibility matrix that no one has
  # tested. These two images have existed since the worker stopped being
  # `build:`-only — before that it was compiled here on the VPS and no update ever reached it.
  envq WORKER_IMAGE "${IMG_WORKER}:${TAG_ALVO}"
  envq WORKER_PULL_POLICY "$PULL_POLICY_ALVO"
  # The pair of shutdown deadlines (#2823) — both RECORDED together because one without
  # the other is the defect that the issue measured: `WORKER_STOP_GRACE_PERIOD` is what
  # compose passes to `docker stop` (without it, Docker's pattern of 10 s kills the
  # container before the 30 s that the worker gives) and `SHUTDOWN_GRACE_MS` is the
  # INTERNAL deadline, counted from the signal. The one on the outside has to be bigger;
  # 40 s to 30 s gives 10 s clearance to close pool and healthz. Move one, move the other.
  envq WORKER_STOP_GRACE_PERIOD "${WORKER_STOP_GRACE_PERIOD:-40s}"
  envq SHUTDOWN_GRACE_MS "${SHUTDOWN_GRACE_MS:-30000}"
  envq SCHEDULER_IMAGE "${IMG_SCHEDULER}:${TAG_ALVO}"
  envq SCHEDULER_PULL_POLICY "$PULL_POLICY_ALVO"
  # SIP telephony (profile `telefonia`, turned off by default) also follows the
  # version: recording doesn't turn on anything, and the day it turns on it goes up.
  envq VOICE_AGENT_IMAGE "${IMG_VOICE_AGENT}:${TAG_ALVO}"
  envq VOICE_AGENT_PULL_POLICY "$PULL_POLICY_ALVO"
  envq DOMAIN "$DOMAIN"
  envq ACME_EMAIL "$ACME_EMAIL"
  printf '# Proxy reverso: "caddy" (o kit sobe o dele nas portas 80/443), "traefik"\n'
  printf '# (o VPS já tem um Traefik nessas portas — Hostinger, Coolify, Dokploy...)\n'
  printf '# ou "npm" (Nginx Proxy Manager, que não lê labels — ver o cabeçalho de\n'
  printf '# docker-compose.npm.yml). Em "traefik" entra o docker-compose.traefik.yml,\n'
  printf '# que desliga o Caddy e publica o app por labels (TRAEFIK_* só é lido nesse\n'
  printf '# modo). Em "npm" entra o docker-compose.npm.yml, que também desliga o Caddy\n'
  printf '# e fixa o app na rede/IP que o Proxy Host espera (PROXY_NETWORK_* só é lido\n'
  printf '# nesse modo, e é sempre configuração manual — não há como detectar o NPM\n'
  printf '# sozinho, ao contrário do Traefik). Ou "cloudflared" (a instalação está\n'
  printf '# atrás de NAT: o Caddy é desligado e o acesso sai pelo Cloudflare Tunnel —\n'
  printf '# entra o docker-compose.cloudflared.yml, e só CLOUDFLARE_TUNNEL_TOKEN é\n'
  printf '# lido nesse modo; a configuração do túnel vive no painel da Cloudflare).\n'
  envq REVERSE_PROXY "$REVERSE_PROXY"
  # Only consumed by the `cloudflared` container (never by the app), so it doesn't
  # go into lib/env.ts. Recorded ALWAYS (empty outside of cloudflared mode) so the
  # loop that preserves foreign key recognizes it and a re-execution does not erase it.
  envq CLOUDFLARE_TUNNEL_TOKEN "${CLOUDFLARE_TUNNEL_TOKEN:-}"
  # The default lives here, next to the TRAEFIK_* brothers below, and not in
  # a loose assignment back there: in caddy mode no one DECIDES this
  # variable, and depending on a distant line for it to exist is the type of
  # loop that a proxy block refactor cuts without realizing it. With `set -u`
  # the price is the clean VPS — the most common installation of all — stopping
  # here and leaving the .env half done, with the Traefik block green in all tests.
  envq TRAEFIK_NETWORK "${TRAEFIK_NETWORK:-traefik}"
  envq TRAEFIK_ENTRYPOINT_HTTP "${TRAEFIK_ENTRYPOINT_HTTP:-web}"
  envq TRAEFIK_ENTRYPOINT "${TRAEFIK_ENTRYPOINT:-websecure}"
  envq TRAEFIK_CERTRESOLVER "${TRAEFIK_CERTRESOLVER:-letsencrypt}"
  envq NEXT_PUBLIC_SUPABASE_URL "$NEXT_PUBLIC_SUPABASE_URL"
  envq NEXT_PUBLIC_SUPABASE_ANON_KEY "$NEXT_PUBLIC_SUPABASE_ANON_KEY"
  envq SUPABASE_SERVICE_ROLE_KEY "$SUPABASE_SERVICE_ROLE_KEY"
  envq SUPABASE_DB_URL "$SUPABASE_DB_URL"
  # Single-server mode (install-single-server.sh). The .env is rewritten with
  # truncation: without these lines, the next update would lose the compose
  # override and Caddy would return to Caddyfile without Supabase. Empty/0 = common mode.
  envq SINGLE_SERVER "${SINGLE_SERVER:-0}"
  envq SINGLE_SERVER_NETWORK "${SINGLE_SERVER_NETWORK:-}"
  envq PSQL_DOCKER_NETWORK "${PSQL_DOCKER_NETWORK:-}"
  envq SUPABASE_INTERNAL_URL "${SUPABASE_INTERNAL_URL:-}"
  envq NEXT_PUBLIC_APP_URL "$NEXT_PUBLIC_APP_URL"
  envq NEXT_PUBLIC_ADMIN_URL "$NEXT_PUBLIC_ADMIN_URL"
  printf '# Marca da instalação (white-label). Preencha APP_LOGO_URL com a URL de uma\n'
  printf '# imagem pública para trocar o texto por logo na sidebar. Ver lib/branding.ts.\n'
  printf '# APP_ACCENT_HEX é a SEMENTE da cor: o banco (platform_branding) manda depois\n'
  printf '# da primeira leitura. Nos e-mails de acesso depende da topologia: na NUVEM do\n'
  printf '# Supabase quem empurra é o marca-emails.sh, lendo daqui, e o banco não alcança;\n'
  printf '# num Supabase PRÓPRIO o GoTrue busca /email-templates/ do app, que resolve a\n'
  printf '# marca pelo banco — e aí trocar em Configurações > Marca chega ao e-mail.\n'
  # Normalizes the choice of language BEFORE recording: the field accepts "1"/"2"
  # because that's what you type when reading a numbered menu, but whoever reads
  # `.env` — the bootstrap, the SQL below, a checking operator — needs the code.
  APP_LOCALE=en
  envq APP_NAME "$APP_NAME"
  envq APP_LOCALE "$APP_LOCALE"
  # CLI language (t()/_i18n.sh) — distinct from APP_LOCALE, which is the
  # language of the web application for the company's CUSTOMERS. This is the
  # choice perguntar_idioma_cli() made at the beginning of this script.
  # Writes to persist: on the next run, perguntar_idioma_cli() reads this
  # line from this .env and doesn't ask again (not even with --yes). Only
  # install.sh activates it; update.sh, backup.sh and the others do not call
  # perguntar_idioma_cli, so they continue in pt-BR even with this line in the .env.
  envq DESKCOMM_IDIOMA_CLI "$IDIOMA_CLI"
  envq APP_LOGO_URL "${APP_LOGO_URL:-}"
  # Asking without recording would be WORSE than not asking: this block
  # closes with `} > .env`, which TRUNCATES the file from the closed list
  # of `envq` above and below — the person would respond to the color and
  # lose it silently, in the same execution. While the key was out of this
  # list, it also didn't go into `CONHECIDAS` (the grep of `envq` just
  # above), so a color placed by hand in the .env survived by chance, through
  # the preservation loop — and it's no coincidence that the interview needs it.
  envq APP_ACCENT_HEX "${APP_ACCENT_HEX:-}"
  printf '# Endereço de suporte que o CLIENTE FINAL vê (conta suspensa, cobrança).\n'
  printf '# Vazio = a tela não mostra endereço nenhum.\n'
  envq SUPPORT_EMAIL "${SUPPORT_EMAIL:-}"
  # AGENDA · GOOGLE CALENDAR — recorded EMPTY, and purposely NOT asked.
  #
  # Without both, the Agenda works completely: add the "Conectar Google" button and
  # the screen explains what is missing — including the return address to register
  # in the console, ready for copying. Anyone who wants to call fills in `.env` later.
  #
  # ⚠️ They didn't see a question in the interview because the installer is
  # the FIRST impression of the product: two more questions, about an optional
  # feature that most people don't use, cost everyone to serve a few. They
  # exist here so that whoever FILLS OUT by hand doesn't lose the value in the
  # next `install.sh` — which is exactly what the `test-validators.sh` gate charges.
  envq GOOGLE_CALENDAR_CLIENT_ID "${GOOGLE_CALENDAR_CLIENT_ID:-}"
  envq GOOGLE_CALENDAR_CLIENT_SECRET "${GOOGLE_CALENDAR_CLIENT_SECRET:-}"
  # The three above and the two below come here for the SAME reason, and not
  # because of symmetry: the .env is written with truncation (`} > .env`, at
  # the end of this block), so the key that this script does not record is
  # DELETED in the next execution. Whoever put the Resend key on hand lost
  # it in the first update — in a script that the README sells as idempotent.
  printf '# E-mail transacional. RESEND_FROM_EMAIL tem de ser de um domínio\n'
  printf '# VERIFICADO na SUA conta Resend. Vazio = e-mail desligado: o convite\n'
  printf '# mostra o link de aceite na tela e o export de LGPD fica pendente.\n'
  envq RESEND_API_KEY "${RESEND_API_KEY:-}"
  envq RESEND_FROM_EMAIL "${RESEND_FROM_EMAIL:-}"
  # SMTP: the alternative to Resend. Recorded for the same reason as the two
  # above — `.env` is truncated, and the handy SMTP would disappear on the next
  # run. The /admin/email screen writes to the database, which prevails; this
  # is the rollback floor. Empty host or sender keeps sending off without fail.
  printf '# E-mail pelo SEU servidor (SMTP). Preenchido, sai por ele; vazio, segue
'
  printf '# pela Resend. Só o hostname. 465 + tls, ou 587 + starttls.
'
  envq SMTP_HOST "${SMTP_HOST:-}"
  envq SMTP_PORT "${SMTP_PORT:-587}"
  envq SMTP_SECURITY "${SMTP_SECURITY:-starttls}"
  envq SMTP_USERNAME "${SMTP_USERNAME:-}"
  envq SMTP_PASSWORD "${SMTP_PASSWORD:-}"
  envq SMTP_FROM_EMAIL "${SMTP_FROM_EMAIL:-}"
  envq SMTP_FROM_NAME "${SMTP_FROM_NAME:-}"
  printf '# Qual provedor você escolheu na instalação. É o que faz a 2ª execução do\n'
  printf '# install.sh já vir com a sua escolha como padrão, em vez de re-adivinhar\n'
  printf '# pelas chaves presentes. A app não lê esta variável.\n'
  envq AI_PROVIDER "${AI_PROVIDER:-anthropic}"
  # `${ANTHROPIC_API_KEY:-}`, not `$ANTHROPIC_API_KEY`: who chooses OpenRouter
  # or OpenAI never passes through the Anthropic field, and under `set -u` (line
  # 12) the unbound variable terminated the script HERE — in the middle of writing
  # the .env, leaving the file half finished and the installation unable to continue.
  envq ANTHROPIC_API_KEY "${ANTHROPIC_API_KEY:-}"
  envq AI_GATEWAY_API_KEY "${AI_GATEWAY_API_KEY:-}"
  printf '# OpenRouter: alternativa ao AI Gateway para o chat da IA. A ordem de\n'
  printf '# resolução é AI_GATEWAY_API_KEY > OPENROUTER_API_KEY > provider direto,\n'
  printf '# então deixar vazio NÃO muda nada — o comportamento de hoje continua.\n'
  printf '# BASE_URL vazia = https://openrouter.ai/api/v1 (só mude se usa proxy).\n'
  envq OPENROUTER_API_KEY "${OPENROUTER_API_KEY:-}"
  envq OPENROUTER_BASE_URL "${OPENROUTER_BASE_URL:-}"
  printf '# OpenAI: transcrição dos áudios do WhatsApp (Whisper) + embeddings do RAG.\n'
  printf '# Opcional — sem ela a IA responde sem a base e pede o áudio em texto.\n'
  envq OPENAI_API_KEY "${OPENAI_API_KEY:-}"
  printf '# Web Push: aviso na bandeja do sistema com a aba do CRM fechada.\n'
  printf '# Gerado pelo install/update uma única vez. NÃO troque: trocar desliga\n'
  printf '# os avisos de todo aparelho já inscrito.\n'
  envq VAPID_PUBLIC_KEY "${VAPID_PUBLIC_KEY:-}"
  envq VAPID_PRIVATE_KEY "${VAPID_PRIVATE_KEY:-}"
  printf '# Provisionamento por sistema externo (POST /api/v1/tenants/provision):\n'
  printf '# um sistema de fora cria empresas nesta instalação. DESLIGADO — vazio, a\n'
  printf '# rota responde 404. Para ligar: openssl rand -hex 32, cole aqui e entregue\n'
  printf '# só ao sistema que vai criar empresas (depois: docker compose up -d app).\n'
  envq TENANT_PROVISIONING_SECRET "${TENANT_PROVISIONING_SECRET:-}"
  printf '# Telemetria de erros (você escolheu isto durante a instalação).\n'
  printf '#   "off"  = não envia nada.\n'
  printf '#   vazio  = só ERRO pro Sentry da comunidade, com CPF/telefone/e-mail\n'
  printf '#            substituídos e token de URL redigido. Sem trace, sem replay.\n'
  printf '#   <dsn>  = manda pro SEU Sentry (aí com performance e replay).\n'
  envq SENTRY_DSN "${SENTRY_DSN:-}"
  envq INTERNAL_SECRET "$INTERNAL_SECRET"
  envq INTERNAL_CRON_SECRET "$INTERNAL_CRON_SECRET"
  envq NUVEMSHOP_OAUTH_ENCRYPTION_KEY "$NUVEMSHOP_OAUTH_ENCRYPTION_KEY"
  envq CPF_ENCRYPTION_KEY "$CPF_ENCRYPTION_KEY"
  envq AI_CRED_AES_KEY "$AI_CRED_AES_KEY"
  envq WAHA_BYO_ENCRYPTION_KEY "$WAHA_BYO_ENCRYPTION_KEY"
  envq IMPERSONATE_COOKIE_SECRET "$IMPERSONATE_COOKIE_SECRET"
  envq LGPD_SIGNING_KEY "$LGPD_SIGNING_KEY"
  envq WAHA_API_BASE_URL "http://waha:3000"
  envq WAHA_WEBHOOK_BASE_URL "http://app:3000"
  envq WAHA_API_KEY "$WAHA_API_KEY"
  envq WAHA_API_KEY_SHA512 "$WAHA_API_KEY_SHA512"
  envq WAHA_HMAC_SECRET "$WAHA_HMAC_SECRET"
  printf '# Chamada de voz WhatsApp (spec 18) — DESLIGADA. Ligá-la vincula um SEGUNDO\n'
  printf '# aparelho ao mesmo número que já atende, por um caminho que não é o oficial:\n'
  printf '# o risco é a CONTA ser bloqueada. Para ligar: COMPOSE_PROFILES=voz e\n'
  printf '# WACALLS_API_BASE_URL=http://wacalls:8080, depois ./update.sh e, na tela,\n'
  printf '# Configurações › Segurança. Vazio = o serviço nem é criado.\n'
  envq COMPOSE_PROFILES "${COMPOSE_PROFILES:-}"
  envq WACALLS_API_BASE_URL "${WACALLS_API_BASE_URL:-}"
  envq WACALLS_ADMIN_USER "$WACALLS_ADMIN_USER"
  envq WACALLS_ADMIN_PASSWORD "$WACALLS_ADMIN_PASSWORD"
  envq WACALLS_API_TOKEN "$WACALLS_API_TOKEN"
  printf '# "true" exige assinatura em todo webhook do WAHA. O WAHA Core NÃO assina,\n'
  printf '# então ligar isto sem um WAHA Plus (ou proxy que assine) para a ingestão\n'
  printf '# de mensagens. A rota global já não é publicada na internet (ver Caddyfile).\n'
  envq WAHA_WEBHOOK_REQUIRE_SIGNATURE "${WAHA_WEBHOOK_REQUIRE_SIGNATURE:-false}"
  printf '# Retoma as sessões já pareadas quando o contêiner do transporte reinicia.\n'
  printf '# Sem isto o número segue pareado no volume e MUDO até alguém abrir a tela\n'
  printf '# e clicar Reconectar — nada entra nem sai nesse meio-tempo.\n'
  envq WHATSAPP_RESTART_ALL_SESSIONS "${WHATSAPP_RESTART_ALL_SESSIONS:-True}"
  # WAHA publishes separate x86 and ARM variants for NOWEB. The pattern
  # follows uname -m; a WAHA_IMAGE chosen by the operator continues to prevail.
  envq WAHA_IMAGE "${WAHA_IMAGE:-$(imagem_waha_padrao_para_host)}"
  envq WAHA_DEFAULT_ENGINE "${WAHA_DEFAULT_ENGINE:-NOWEB}"
  envq UPSTASH_REDIS_REST_URL "http://srh:80"
  envq UPSTASH_REDIS_REST_TOKEN "$UPSTASH_REDIS_REST_TOKEN"
  envq SRH_TOKEN "$SRH_TOKEN"
  envq NODE_ENV "production"
  envq NUVEMSHOP_ENABLED "false"
  envq INTERNAL_AGENT_RUN_STUB "false"
  envq OWNER_EMAIL "$OWNER_EMAIL"
  envq OWNER_PASSWORD "$OWNER_PASSWORD"
  # The variables you added by hand, back — already in the format they were in,
  # without going through envq (the original value already comes with its quotation marks).
  if [ -n "$PRESERVADAS" ]; then
    printf '\n# ── Acrescentadas manualmente (preservadas pelo install.sh) ──\n'
    printf '%s' "$PRESERVADAS"
  fi
} > .env
chmod 600 .env
# The pair of warnings with the app closed (Web Push): generated here once, by the
# SAME function that the update uses (`gravar_imagens`). Rerunning the install
# doesn't change anything: `load_env` up there brought the pair, and `envq` re-recorded it.
completar_par_vapid .env
# The definitive .env exists: the draft did its job and
# disappears — leaving it on disk would be a second copy of the
# secrets, and outdated the first correction someone makes to the .env.
rm -f "$PARTIAL_FILE"
c_grn "$(t "✓ .env escrito (permissão 600)")"

# ── 6. DNS check ─────────────────────────── ───────────────────────────
fase 3 "$(t "Banco de dados e domínio")"
step "$(t "Conferindo DNS de {1}" "$DOMAIN")"
public_ip="$(curl -fsS --max-time 8 https://api.ipify.org 2>/dev/null || echo '')"
# A domain can have A (IPv4) and AAAA (IPv6) at the same time, and the
# resolver does not guarantee order between them. Comparing just the
# FIRST address (the old `hosts` + `head -1`) gave a false alarm whenever
# the AAAA came before the A: the DNS was correct, the SSL would be issued
# normally, and even so the installer said that the domain didn't point
# here — scaring the installer right at the time when they most need trust.
# `ahosts` lists ALL addresses; it is enough that ONE of them is the VPS IP.
resolved="$(getent ahosts "$DOMAIN" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ' || echo '')"
if [ -n "$public_ip" ] && case " $resolved " in *" $public_ip "*) true;; *) false;; esac; then
  c_grn "$(t "✓ {1} → {2} (aponta pra este VPS)" "$DOMAIN" "$public_ip")"
else
  # Newly appointed DNS takes minutes to propagate: getting here is NORMAL state,
  # not error. Previously there was only one way out — replying exactly "s" —
  # and anything else would kill the installation. Now the default is to wait with
  # the person: Enter is a re-consultation, and leaving is their explicit choice.
  while [ "$NONINTERACTIVE" = 0 ]; do
    c_ylw "$(t "⚠ {1} resolve para '{2}' e o IP deste VPS é '{3}'." "$DOMAIN" "${resolved:-$(t nada)}" "${public_ip:-$(t desconhecido)}")"
    c_ylw "$(t "  O SSL (Let's Encrypt) só será emitido quando o A-record apontar pra cá.")"
    printf '\n%s\n'   "$(t "  No painel do seu domínio, crie um registro A apontando {1}" "$DOMAIN")"
    printf '%s\n\n'   "$(t "  para {1}. Costuma valer em poucos minutos." "${public_ip:-$(t "o IP deste servidor")}")"
    printf '%s\n'     "$(t "  Enter = conferir de novo")"
    printf '%s\n'     "$(t "  c     = continuar assim mesmo (o site sobe sem cadeado até o DNS valer)")"
    printf '%s\n'     "$(t "  s     = sair e voltar depois (o que você já respondeu fica guardado)")"
    if ! read -r -p "  > " a; then a="q"; fi
    case "$(printf '%s' "$a" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')" in
      c|continuar) c_ylw "$(t "  Seguindo sem o DNS pronto — lembre de apontar o A-record.")"; break;;
      q|quit|s|sair|salir|n|nao|no) die "$(t "Ajuste o A-record de {1} para {2} e rode o instalador de novo." "$DOMAIN" "${public_ip:-$(t "o IP deste servidor")}")";;
      *)
        resolved="$(getent ahosts "$DOMAIN" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ' || echo '')"
        if [ -n "$public_ip" ] && case " $resolved " in *" $public_ip "*) true;; *) false;; esac; then
          c_grn "$(t "✓ {1} → {2} (agora aponta pra este VPS)" "$DOMAIN" "$public_ip")"; break
        fi
        c_ylw "$(t "  Ainda não propagou. Dá pra esperar e tentar de novo.")"
        ;;
    esac
  done
fi

# ── 7. Apply the schema (baseline) to Supabase — via container postgres ───────
step "$(t "Aplicando o schema no Supabase (baseline.sql)")"
# Everything from here until the end of step 8 speaks to the database through
# `url_do_schema` (_common.sh), not through the string that goes to `.env`: creating an
# extension, applying the baseline and promoting the owner require the OWNER of the database,
# and in an Supabase itself, the app's string is — on our recommendation — a smaller role.
# Without `SUPABASE_DB_ADMIN_URL` declared the two are the same, which is the case with the cloud.
if [ -f supabase/baseline.sql ]; then
  # The baseline is a pg_dump: references public.vector, public.citext and
  # gin_trgm_ops (pg_trgm) but does NOT create the extensions. Supabase does not enable
  # them in the public schema by default — we created them here, otherwise the schema
  # breaks in the middle (e.g.: "type public.vector does not exist"). Idempotent (if not exists).
  pg_container postgres:17-alpine psql "$(url_do_schema)" -v ON_ERROR_STOP=1 -c \
    "create extension if not exists vector with schema public; create extension if not exists citext with schema public; create extension if not exists pg_trgm with schema public;" \
    >/dev/null 2>&1 \
    && c_grn "$(t "✓ extensões (vector, citext, pg_trgm) habilitadas no public")" \
    || { c_ylw "$(t "⚠ não consegui habilitar as extensões — o schema pode falhar abaixo.")"
         c_ylw "$(t "  Supabase próprio? Criar extensão exige o dono do banco: rode de novo com")"
         c_ylw "  SUPABASE_DB_ADMIN_URL='postgresql://<dono>:<senha>@<host>:5432/postgres'"; }
  SCHEMA_LOG="$PROJECT_DIR/baseline-apply.log"
  # New database or re-execution? Re-applying with ON_ERROR_STOP would
  # stop at the first "já existe" (e.g.: multiple primary keys) and SKIP
  # the rest of the file — including the appendix with the new migrations.
  # Existing database = update mode (same contract as update.sh); new
  # database = ON_ERROR_STOP and failure is FATAL (schema in half = app without RLS).
  # `|| true` is not laziness: without it, a psql that fails here comes out with code 2
  # inside the replacement and, with `set -e` + `pipefail`, knocks the installer down without
  # print nothing (2>/dev/null had already swallowed the cause). We prefer to follow and
  # let the error appear at the point where it can be explained.
  has_schema="$(pg_container postgres:17-alpine psql "$(url_do_schema)" -tAc \
    "select 1 from information_schema.tables where table_schema='public' and table_name='organizations' limit 1" 2>/dev/null | tr -d '[:space:]' || true)"

  if [ "$has_schema" = "1" ]; then
    c_ylw "$(t "• schema já existe — re-aplicando em modo update (erros 'já existe' são esperados e ficam no log)")"
    # Same contract as update.sh, including the new pass when the
    # database is in dispute: `reaplicar_baseline` in _common.sh.
    if reaplicar_baseline "$PROJECT_DIR/supabase/baseline.sql" "$SCHEMA_LOG"; then
      c_grn "$(t "✓ schema re-aplicado (apêndice de migrations incluído)")"
    else
      c_ylw "$(t "⚠ Erros no banco que NÃO são os esperados (log completo: {1}):" "$SCHEMA_LOG")"
      # Without `| head`: with pipefail, the head that closes early kills the printf
      # with SIGPIPE in a large list, and the set -e would crash the installer here.
      listar_erros_do_banco "$BASELINE_INESPERADO" 20
    fi
  else
    if pg_container -i -v "$PROJECT_DIR/supabase/baseline.sql:/baseline.sql:ro" \
        postgres:17-alpine psql "$(url_do_schema)" -v ON_ERROR_STOP=1 -f /baseline.sql \
        > "$SCHEMA_LOG" 2>&1; then
      c_grn "$(t "✓ schema aplicado (log: {1})" "$SCHEMA_LOG")"
    else
      tail -5 "$SCHEMA_LOG"
      die "$(t "baseline falhou num banco NOVO — o schema ficaria incompleto (sem RLS). Log completo: {1}
     Se o erro fala em permissão: o baseline exige o DONO do banco. Num Supabase próprio,
     rode de novo com SUPABASE_DB_ADMIN_URL='postgresql://<dono>:<senha>@<host>:5432/postgres'
     — ela roda só o schema e NÃO é gravada no .env dos contêineres." "$SCHEMA_LOG")"
    fi
  fi

  # Real verification, not wishful thinking: the app needs the core tables.
  n_tables="$(pg_container postgres:17-alpine psql "$(url_do_schema)" -tAc \
    "select count(*) from information_schema.tables where table_schema='public'" 2>/dev/null | tr -d '[:space:]')"
  if [ "${n_tables:-0}" -ge 30 ]; then
    c_grn "$(t "✓ verificação: {1} tabelas no schema public" "$n_tables")"
  else
    c_ylw "$(t "⚠ verificação: só {1} tabelas no schema public — confira {2}" "${n_tables:-0}" "$SCHEMA_LOG")"
  fi
else
  c_ylw "$(t "⚠ supabase/baseline.sql não encontrado — pulei (aplique o schema manualmente).")"
fi

# ── 7.5 Access emails (create account / recover password) ───────────────────
# The account confirmation email is the FIRST artifact any user
# receives. Without this step, it arrives at the standard Supabase
# model — in English, "Confirm Your Signup", without any branding — in
# an installation where everything else is already branded by the host.
#
# Called ALWAYS, with or without token: without `SUPABASE_ACCESS_TOKEN` the script
# prints the manual step of the panel and outputs 0. It is information that is worth
# more here, at the end of the installation, than in a document that no one will open.
#
# `|| true` as a seat belt: the script already promises to never leave anything other than
# 0, and even so the installation cannot die because of the
# email. What `marca-emails.sh` was unable to do alone,
# repeated on the FINAL SCREEN with the domain already filled in.
#
# His warning has been around forever, and comes out ~200 lines before the end
# — in the middle of a ten-minute log, followed by a green screen of
# "Instalação concluída!". Those who install it don't come back to read it, and
# discover the problem when a user clicks on "esqueci minha senha" and lands on a
# `localhost:3000` that doesn't exist outside the developer's machine. (issue #431/#426)
pendencia_dos_emails() {
  [ -s "${PENDENCIA_EMAIL:-/dev/null}" ] || return 0

  # THE recipe DEPENDS ON THE TOPOLOGY, and sending the wrong one is worse than
  # sending nothing at all. In an OWN Supabase there is no supabase.com/dashboard or
  # Management API: the one who configures it is the GoTrue env. This block has
  # already sent the self-hoster to a panel that it doesn't have — and the person is
  # left thinking they've lost the Supabase password when what's missing is a variable.
  case "${NEXT_PUBLIC_SUPABASE_URL:-}" in
    https://*.supabase.co*) : ;;
    *) pendencia_dos_emails_proprio; return 0 ;;
  esac

  cat <<PEND

$(c_ylw "  ─── $(t "FALTA UM PASSO, e ele é no painel do Supabase") ─────")

  $(t "Os e-mails de acesso (esqueci minha senha, confirmação de cadastro e")
  $(t "aceite de convite) ainda não levam para este app. Sem este passo,")
  $(t "ninguém consegue redefinir a própria senha.")

  $(t "O que o passo automático encontrou:")

$(sed 's/^/    /' "$PENDENCIA_EMAIL")

  $(t "Em https://supabase.com/dashboard → seu projeto → Authentication →")
  $(t "URL Configuration, preencha:")

       Site URL:       https://${DOMAIN}
       Redirect URLs:  https://${DOMAIN}/auth/confirm

  $(t "Depois é só salvar — não precisa reiniciar nada aqui.")

  $(t "Para o instalador fazer isso sozinho da próxima vez, rode")
  $(t "\`bash hostgator-setup-kit/install.sh\` de novo e informe o token de")
  $(t "acesso quando ele perguntar (supabase.com/dashboard/account/tokens).")
PEND
}

# ── The same issue, in the topology in which Supabase is yours ─────────────────
# WHY DOESN'T THE INSTALLER WRITE THIS ITSELF: GoTrue is not a service for
# this compose. The kit adds app, worker, scheduler, waha, redis, srh and
# caddy; Supabase itself is another stack, with another file, which may
# not even be on this machine. Writing to it would be the installer
# editing the third-party installation. So he does what he can honestly do:
# he says the exact two lines, and healthcheck.sh checks later if they arrived.
pendencia_dos_emails_proprio() {
  cat <<PEND

$(c_ylw "  ─── $(t "FALTA UM PASSO, no SEU Supabase") ───────────────────")

  $(t "Os e-mails de acesso (confirmar cadastro e redefinir senha) ainda saem no")
  $(t "modelo padrão do GoTrue. O link desse modelo NÃO fecha a sessão quando o")
  $(t "clique vem do webmail — a conta é confirmada e a pessoa entra sem")
  $(t "organização e sem menu.")

  $(t "O que o passo automático encontrou:")

$(sed 's/^/    /' "$PENDENCIA_EMAIL")

  $(t "Como o seu Supabase é próprio, não há painel na nuvem nem API para isto:")
  $(t "a configuração é por variável de ambiente do serviço \`auth\` (GoTrue).")
  $(t "Acrescente ao compose DELE — não a este:")

       GOTRUE_SITE_URL=https://${DOMAIN}
       GOTRUE_URI_ALLOW_LIST=https://${DOMAIN}/auth/confirm
       GOTRUE_MAILER_TEMPLATES_CONFIRMATION=https://${DOMAIN}/email-templates/confirmation
       GOTRUE_MAILER_TEMPLATES_RECOVERY=https://${DOMAIN}/email-templates/recovery

  $(c_ylw "$(t "Tem de ser URL http(s).")") $(t "O GoTrue cola no fim do SITE_URL tudo o que não")
  $(t "começa com \`http\` e busca por HTTP — um caminho de arquivo faz o cliente")
  $(t "receber a tela de login dentro do e-mail.")

  $(t "Depois reinicie só o auth do seu Supabase e confira aqui com:")

       bash hostgator-setup-kit/healthcheck.sh
PEND
}

# ── The AI pending, when the key was left for later ─────────────────────
# #670 made the key field `opcional`: before the installer died without a key that
# passed in a real call, against the doc and against the runtime. Installing without a
# key is legitimate; What cannot be done is for the person to finish without knowing
# that the AI is not yet responding and WHERE to register later. This block repeats the
# path on the FINAL SCREEN, which is the only screen that the person reads in its entirety.
#
# Criteria: no ENVIRONMENT credentials filled in — neither that of the chosen
# provider, nor the AI Gateway (which takes precedence in chat resolution, see
# `.env.hostgator.example`). Credential registered on the screen (database) cannot be
# seen from here; Those who have already registered recognize the warning and ignore it.
pendencia_da_ia() {
  local chave="" rotulo=""
  case "${AI_PROVIDER:-anthropic}" in
    openrouter) chave="${OPENROUTER_API_KEY:-}"; rotulo="OpenRouter" ;;
    openai)     chave="${OPENAI_API_KEY:-}";     rotulo="OpenAI" ;;
    *)          chave="${ANTHROPIC_API_KEY:-}";  rotulo="Anthropic" ;;
  esac
  [ -n "$chave" ] && return 0
  [ -n "${AI_GATEWAY_API_KEY:-}" ] && return 0

  cat <<PEND

$(c_ylw "  ─── $(t "A IA ainda não atende — falta cadastrar a chave") ───")

  $(t "Você deixou a chave de IA para depois, e o CRM está no ar sem ela. O que")
  $(t "ainda não funciona é o agente: ele responde quando uma credencial existir.")

  $(t "Quando tiver a chave da {1}, cadastre em:" "$rotulo")

      AI › Credentials

  $(t "A chave fica CIFRADA no banco — não precisa mexer no .env nem reiniciar nada.")
PEND
}

# ── Pending email SEND, when nothing was left in the .env ───────────────
# Issue #1110 recorded the tip that #714 left visible: the Resend field has been `opcional`
# since then, but whoever jumped ended up not knowing that the way back exists. The final
# screen is the only one that the person reads in its entirety (same measurement criterion as
# `pendencia_da_ia`), and the warning says WHERE to configure and WHAT still doesn't come out.
#
# Criteria: no ENVIRONMENT sender — neither the Resend key nor the SMTP host.
# Anyone who registered via the `/admin/email` screen (database, which PREVAILS over
# .env) recognizes the warning and ignores it; the kit does not read the database here.
#
# The topology changes what to say: in an OWN Supabase the GoTrue uses
# the CRM's SMTP for "esqueci a senha" and registration confirmation, so
# the screen only reaches the email login after `update.sh`. In the cloud,
# these emails are from Supabase and all that's left is to send the product.
pendencia_do_email() {
  [ -n "${RESEND_API_KEY:-}" ] && return 0
  [ -n "${SMTP_HOST:-}" ] && return 0

  cat <<PEND

$(c_ylw "  ─── $(t "O envio de e-mail ainda não funciona") ─────────────────────")

  $(t "Você deixou a chave da Resend para depois e não preencheu um SMTP. O CRM")
  $(t "está no ar; o que não sai é o convite para a equipe e o e-mail com o PDF")
  $(t "de LGPD.")

  $(t "Para ligar, cadastre em Admin → E-mail o servidor SMTP próprio ou o")
  $(t "serviço externo (Resend). O que a tela salva fica CIFRADO no banco e")
  $(t "prevalece sobre o .env.")
PEND

  case "${NEXT_PUBLIC_SUPABASE_URL:-}" in
    https://*.supabase.co*) return 0 ;;
  esac

  cat <<PEND

  $(t "No SEU Supabase, os e-mails de acesso (senha, cadastro) também saem pelo")
  $(t "SMTP do CRM. Depois de salvar na tela, rode:")

      bash hostgator-setup-kit/update.sh
PEND
}

PENDENCIA_EMAIL="$(mktemp)"
PENDENCIA_ARQUIVO="$PENDENCIA_EMAIL" \
  SUPABASE_ACCESS_TOKEN="${SUPABASE_ACCESS_TOKEN:-}" \
  bash "$KIT_DIR/marca-emails.sh" --projeto "$PROJECT_DIR" || true

# ── 8. Bootstrap from the 1st owner (creates in Auth + promotes via psql) ───────────────
step "$(t "Criando o primeiro admin ({1})" "$OWNER_EMAIL")"
# 1) Creates the user in Supabase Auth. If it already exists, the API responds 422 — we ignore it
#    (|| true): re-execution is idempotent, the next step finds the user.
# On the single-server, Caddy may still be issuing the certificate: it
# talks to the local gateway, which has already responded to the validator.
curl -fsS -X POST "${SUPABASE_INTERNAL_URL:-${NEXT_PUBLIC_SUPABASE_URL}}/auth/v1/admin/users" \
  -H "apikey: ${SUPABASE_SERVICE_ROLE_KEY}" \
  -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"${OWNER_EMAIL}\",\"password\":\"${OWNER_PASSWORD}\",\"email_confirm\":true,\"user_metadata\":{\"locale\":\"${APP_LOCALE:-en}\"}}" \
  >/dev/null 2>&1 || true

# 2) Resolves the direct id from auth.users and creates org + membership + platform_admin.
#    Resolving the uid WITHIN the SQL avoids fragile JSON parsing and
#    works for both a newly created user and an existing one (re-execution).
pg_container -i postgres:17-alpine psql "$(url_do_schema)" -v ON_ERROR_STOP=1 <<SQL \
  && c_grn "$(t "✓ dono criado e promovido a super-admin")" \
  || die "$(t "Não consegui promover o admin. Confira a service_role key, a URL e a connection string do Supabase.
     Este passo lê auth.users e escreve em public: num Supabase próprio ele precisa do dono do
     banco — declare SUPABASE_DB_ADMIN_URL e rode de novo.")"
do \$\$
declare v_org uuid; v_uid uuid;
begin
  select id into v_uid from auth.users where email = '${OWNER_EMAIL}';
  if v_uid is null then
    raise exception 'usuário % não encontrado no auth.users (a criação no Auth falhou?)', '${OWNER_EMAIL}';
  end if;
  select id into v_org from public.organizations where slug='minha-empresa';
  if v_org is null then
    -- locale aqui, e não só no usuário dono: é a organização que responde
    -- pelos convidados que ainda não existem. Quem entra sem preferência
    -- própria cai neste valor, então gravar só no dono entregaria o sistema em
    -- português para todo mundo que ele convidasse numa instalação em espanhol.
    insert into public.organizations (slug, display_name, legal_name, locale, created_by)
    values ('minha-empresa','Minha Empresa','Minha Empresa','${APP_LOCALE:-en}', v_uid)
    returning id into v_org;
  else
    -- Re-execução do instalador com outra resposta: quem rodou de novo para
    -- trocar o idioma esperaria que trocasse. Só mexe se a organização ainda
    -- estiver no padrão — se alguém já escolheu pela tela, a escolha dela vale
    -- mais que uma resposta repetida no terminal.
    update public.organizations
       set locale = '${APP_LOCALE:-en}'
     where id = v_org and coalesce(locale, 'pt-BR') = 'pt-BR';
  end if;
  -- O provedor que a pessoa ESCOLHEU passa a valer no banco. O trigger
  -- fn_seed_org_llm_defaults semeia 'anthropic' fixo — o que estava certo
  -- enquanto a Anthropic era a única chave que este script pedia. Desde que
  -- ele pergunta qual IA vai atender, ignorar a resposta significava: quem
  -- escolhe OpenRouter instala, cadastra a chave, e todo caminho que passa
  -- pelo agent-engine resolve 'anthropic' — sem chave da Anthropic, erro de
  -- "AI not set up" em tudo, mandando cadastrar a chave que ele decidiu
  -- não usar.
  --
  -- O par vai INTEIRO: o trigger semeia provider E default_model da Anthropic
  -- juntos, e trocar só o provider deixava openai com claude-sonnet-5, um id
  -- que a OpenAI não conhece, pedido por todo ponto que cai no padrão da
  -- empresa. O modelo é o curado do provedor escolhido no catálogo (a mesma
  -- régua de escolherModeloDoProvedor para os provedores que o baseline semeia
  -- com curado), e só entra quando o modelo gravado NÃO é desse provedor: quem
  -- re-roda o instalador não perde o modelo escolhido pela tela. Sem curado (a
  -- OpenRouter chega com o catálogo vazio até o primeiro sync) fica só o
  -- provider, e lib/ai/gateway-binding.ts resolve o par na leitura.
  if '${AI_PROVIDER}' not in ('', 'anthropic') then
    update public.organizations
       set settings = jsonb_set(
             coalesce(settings, '{}'::jsonb), '{llm,provider}',
             to_jsonb('${AI_PROVIDER}'::text), true)
     where id = v_org;
    update public.organizations o
       set settings = jsonb_set(o.settings, '{llm,default_model}', to_jsonb(c.model_id), true)
      from (select m.model_id from public.ai_models m
             where m.provider = '${AI_PROVIDER}' and m.is_default_for_provider
               and m.supports_tools and m.deprecated_at is null
             limit 1) c
     where o.id = v_org
       and not exists (select 1 from public.ai_models a
                        where a.provider = '${AI_PROVIDER}'
                          and a.model_id = o.settings->'llm'->>'default_model');
  end if;
  insert into public.user_organizations (user_id, organization_id, role, accepted_at)
  values (v_uid, v_org, 'admin', now())
  on conflict (user_id, organization_id) do update set role='admin', revoked_at=null;
  if not exists (select 1 from public.platform_admins where user_id=v_uid and revoked_at is null) then
    -- ⚠️ ATENÇÃO: este heredoc NÃO é citado, então o bash expande crase aqui
    -- dentro. Crase em volta de nome de coluna vira substituição de comando e o
    -- instalador morre com "command not found" no meio da criação do dono.
    -- Medido: a primeira versão deste comentário usava crase e a suíte do kit
    -- reprovou em três casos. Nome de coluna aqui vai sem crase.
    --
    -- mfa_required EXPLÍCITO, contra o default "true" da coluna — a MESMA razão
    -- que scripts/bootstrap-owner.ts:201 já documenta, e que este INSERT não
    -- acompanhou.
    --
    -- Medido numa instalação self-host recém-feita por este script:
    --
    --   select column_default from information_schema.columns
    --    where table_name='platform_admins' and column_name='mfa_required';
    --   -> true
    --
    -- Como o INSERT abaixo não informava a coluna, TODA instalação nascia
    -- exigindo TOTP do dono. lib/auth/politica-mfa.ts passou a LER essa coluna
    -- (antes o gate olhava só is_platform_admin), e o cabeçalho dele registra
    -- que o cadastro virou opcional exatamente para acabar com o bloqueador de
    -- tela cheia logo depois do onboarding — "segurança que expulsa o usuário na
    -- primeira tela não protege ninguém".
    --
    -- Ou seja: o defeito que a mudança de doutrina eliminou continuava vivo pelo
    -- caminho do instalador, que é justamente o caminho de TODO self-hoster. O
    -- bootstrap-owner.ts estava certo; este INSERT é que ficou para trás.
    --
    -- false e não omitir: quem quiser exigir liga em Configurações › Segurança,
    -- e a decisão fica visível na linha em vez de herdada de um default.
    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason)
    values (v_uid, v_uid, 'full', false, 'Bootstrap inicial do self-host');
  end if;
end \$\$;
SQL

# ── 9. Sobe a stack ─────────────────────────────────────────────────────────
fase 4 "$(t "Colocando o CRM no ar")"
step "$(t "Puxando a imagem e subindo os serviços")"
# The guard exists because giving `image:` to a service that was build-only
# changed the behavior of `pull`: before it SKIPPED the worker ("Skipped - No
# image to be pulled"), now it FAILS the entire operation if the reference does
# not resolve. And there are three real reasons for not solving it right after a
# release: a new package in GHCR is born PRIVATE until someone changes the
# visibility by hand; the git tag exists minutes before the images; and GHCR may be down.
#
# Without this guard, a NEW installation would die at step 9 — with the
# database already provisioned and the .env already written. The following
# `up -d` does not need the pull: the worker and scheduler have `build:` next
# to `image:`, and Compose builds them when the image does not exist (measured).
if ! dc pull; then
  c_ylw "$(t "⚠ Não consegui puxar todas as imagens do registro.")"
  c_ylw "$(t "  Sigo assim mesmo: o que faltar é construído aqui (mais lento, mesmo resultado).")"
fi
# The above sentence is only true with a safety net underneath it. Worker,
# scheduler and voice have `build:` next to `image:` and Compose builds them
# on ANY pull failure (measured, not just the architectural one); `app`
# doesn't have it, on purpose (#1060). If its image did not come from the
# registry (VPS architecture different from that of the published images, tag
# still publishing, private package, registry outside), `up -d` dies and the
# installation ends up without CRM in the air — and the answer to any failure was to build.
#
# ── THE GATE TO THE LOCAL BUILD, HERE TOO (#1955, #2631) ──────────────────────
# The trigger continues to be the EXIT CODE of `up -d` (never the error
# text — architecture, publishing tag, private package and outside
# registration all fall into the same path), but the person who DECIDES
# whether to build is `build_local_permitido`, the same gate that update.sh
# consulted alone. The asymmetry is the defect: a new installation with the
# registry offline would build `app` on the VPS in the same way, and the OOM of
# `next-build` (#1955) brings down the rest of the VPS together — there is no
# service on the air to protect in an installation, but there is memory not to waste.
#
# Those who have a record responding continue to recover on their own: it
# is the architectural recovery of #1060/#1143 and it cannot disappear.
# Anyone who wants to build on purpose orders with DESKCOMM_BUILD_LOCAL=1.
#
# In the installation there is no previous version to go back to (the update.sh
# returns the previous one and indicates the diagnosis), so the refusal is ONE
# die with the installation message — and what it SAYS about the reason is
# separate (#2648): the 'indisponivel' verdict that the gate reads brings together
# causes with OPPOSITE diagnoses (no buildx, registration out, tag still
# publishing, probe burst on time), and the same separation as the update.sh
# preflight already Now it fits here. `motivo_da_recusa_do_build_local` decides the
# sentence (in _common.sh), in the same order as the gate decides: the operator without
# buildx receives "instale o buildx", not "mexa na rede". Exit on purpose continues to be the
# DESKCOMM_BUILD_LOCAL=1.
CONSTRUIU_AQUI=""
if ! dc up -d; then
  if ! build_local_permitido "$VERSAO_ALVO"; then
    die "$(t "Não coloquei o CRM no ar: {1} A construção local segue fechada por padrão, e numa instalação não há versão anterior para onde voltar. Para construir as imagens aqui DE PROPÓSITO (mais lento, exige memória): {2}" "$(motivo_da_recusa_do_build_local "$VERSAO_ALVO")" "DESKCOMM_BUILD_LOCAL=1 bash hostgator-setup-kit/install.sh --yes")"
  fi
  if construir_aqui_e_subir "$VERSAO_ALVO"; then
    CONSTRUIU_AQUI=1
  else
    die "$(t "Não coloquei o CRM no ar: nem as imagens prontas desta versão nem a construção aqui funcionaram. O erro está logo acima; para reproduzir só a construção: {1}" "docker compose $(dc_files) -f ${COMPOSE_BUILD} build")"
  fi
fi
c_grn "$(t "✓ containers no ar")"
if [ -n "$CONSTRUIU_AQUI" ]; then
  c_ylw "$(t "  (as três imagens desta versão foram construídas aqui nesta VPS: as prontas")"
  c_ylw "$(t "   não servem para a arquitetura dela. É mais lento e não precisa de nada manual.)")"
fi

# ── 10. Healthcheck ─────────────────────────────────────────────────────────
step "$(t "Aguardando o app ficar saudável")"
# Previously, this opened a socket on port 3000 and was considered good. The door
# opens as soon as the Node goes up, so "✓" left with the app still without a database
# — and the "Instalação concluída!" block left right behind, unconditionally. A false
# green at the exact moment when the person decides whether to trust the product. Now the
# criteria is the same as update.sh: the route /api/v1/health responds to "status":"ok".
if health_body="$(wait_app_healthy 30 3)"; then
  APP_SAUDAVEL=1
  c_grn "$(t "✓ app no ar e saudável")"
else
  APP_SAUDAVEL=0
  c_ylw "$(t "⚠ os contêineres subiram, mas o app não respondeu que está saudável.")"
  # "|| true": same family as the pipe that killed supabase-provision.sh — the
  # body is 200 bytes, the head closes the pipe and printf takes SIGPIPE.
  [ -n "$health_body" ] && c_dim "$(t "  última resposta: {1}" "$(printf '%s' "$health_body" | head -c 200 || true)")"
fi

# ── #2945: PROOF that the public route from Supabase reaches GoTrue ────────
#
# Here, and not before: it is the point at which the app has already responded healthy and
# the domain is already live — the same condition that makes the question make sense. Before
# #2933, the person who answered it was, unintentionally, `v_sb_key()` from the 2 phase (who beat
# `${NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, the public URL, and died in
# "chave inválida" when Traefik without the tags delivered the order to the app);
# #2933 sent him to ask the INTERNAL gateway, which is the right one behind
# Cloudflare orange, and the installation was left WITHOUT any proof of the public
# route. #2099 is the defect that the test caught: Traefik label that did not reach
# the Envoy and a login that only fails later, with the installation already green.
#
# The `SUPABASE_INTERNAL_URL` in the guard is not an ornament: it only exists when
# Supabase is from THIS VPS (the one who records it is install-single-server.sh).
# In a Traefik with Supabase in the CLOUD, the public URL has APIs on another host,
# and `/auth/v1/settings` in the CRM domain would respond to 404 — the same 404
# from "chave inválida" that #2933 took from the 2 phase. Without this condition,
# the probe would fail a correct installation, which is worse than not probing at all.
#
# The probe returns 0 (proven), 1 (the app's SIGNATURE: 404, or 3xx for /login — the
# installation STOPS, with the diagnosis of #2099) or 2 (I haven't tested it, and
# the reason could just be the domain certificate still coming out). 2 WARNS AND
# FOLLOWS (#2945): stopping a correct installation for a `curl` that didn't prove
# anything is the defect that the kit itself fixed in #2933, on the other side of the coin.
if [ "${REVERSE_PROXY:-caddy}" = "traefik" ] && [ -n "${SUPABASE_INTERNAL_URL:-}" ] && [ "${APP_SAUDAVEL:-0}" = 1 ]; then
  step "$(t "Conferindo a rota pública do Supabase no Traefik")"
  rota_publica_rc=0
  rota_publica_msg="$(sondar_rota_publica_do_supabase "https://${DOMAIN}" "${NEXT_PUBLIC_SUPABASE_ANON_KEY:-}" 10 3)" || rota_publica_rc=$?
  case "$rota_publica_rc" in
    0) c_grn "$(t "✓ a rota pública /auth/v1/* chega ao GoTrue do Supabase (o Traefik está publicando as APIs)")" ;;
    1) die "$rota_publica_msg" ;;
    *) c_ylw "⚠ $rota_publica_msg" ;;
  esac
fi

# The direct providers' catalog comes in the baseline, but OpenRouter
# is too big to be frozen in it: its ~400 models arrive via the daily
# cron `api/v1/cron/sync-model-catalog`, which the scheduler hits at
# 04:15 UTC (docker/scheduler/entrypoint.sh). In an installation
# completed AFTER this round, the agent's model selector would remain empty
# until the next day — even with a valid OpenRouter key already registered.
# It is the first screen that whoever installed it will open to test the AI.
#
# The secret does NOT go through the argv of this process: single quotes prevent
# expansion here, and the person who expands `$INTERNAL_SECRET` is the sh inside the
# `scheduler` container, which already receives it from the environment (docker-compose.prod.yml).
#
# OPEN FAILURE, on purpose: the origin is external (openrouter.ai) and
# may be down at the minute of installation. A healthy installation
# cannot be invalidated by this — the 04:15 cron remains the recovery,
# and the operator reads here that it exists. That's why the command
# lives in the CONDITION of a `if`, where `set -e` does not abort the script.
if [ "${APP_SAUDAVEL:-0}" = 1 ]; then
  step "$(t "Semeando o catálogo de modelos de IA")"
  if catalogo_body="$(dc exec -T scheduler sh -c 'curl -fsS -m60 -H "Authorization: Bearer $INTERNAL_SECRET" http://app:3000/api/v1/cron/sync-model-catalog' 2>&1)"; then
    c_grn "$(t "✓ catálogo de modelos semeado")"
  else
    c_ylw "$(t "⚠ não consegui semear o catálogo de modelos agora; o agendador tenta de novo às 04:15 UTC.")"
    [ -n "$catalogo_body" ] && c_dim "$(t "  detalhe: {1}" "$(printf '%s' "$catalogo_body" | head -c 200 || true)")"
  fi
fi

# ── 11. Automations (event drain chron) ───────────────────────────────
step "$(t "Ativando as automações")"
ensure_encryption_key .env
# The password for this installation was created now and goes to a file, never to the
# crontab line: there is nothing to change later (see trocar_segredo_do_cron_vazado).
marcar_segredo_do_cron_como_novo
setup_event_log_drain_cron
setup_update_agent_cron

# ── The marker that says this installation EXISTS (#1778) ───────────────────
# The architecture guard (#1042, bypassed by #1266) needs to distinguish
# "instalação nova" from "instalação que já está no ar", and it cannot
# use "tem compose e tem `.env`" as proof: the `.env` arrives ready in a
# NEW installation (copied, generated by automation, or left by a
# `--yes` that stopped in the middle), and with this criterion a VPS in an
# architecture without published images would start the installation by
# building the images on the VPS itself — what the guard exists to prevent.
#
# The marker goes here, and not before, because only from here is it true that
# the installation EXISTS: the containers went up and the app responded.
# Recording earlier would leave the file asserting an installation that may not have
# happened — and the next round of guard would trust an installation that is not live.
# `|| true` because the absence of the marker cannot bring down an installation
# whose containers are already live: in the worst case the
# guard falls on the container's signal, which is the same
# one it used for those who installed a previous version.
if [ "${APP_SAUDAVEL:-0}" = 1 ]; then
  marcar_instalacao_feita "$VERSAO_ALVO" || c_ylw "$(t "⚠ Não consegui gravar o marcador desta instalação (arquivo .deskcomm-instalado). O CRM está no ar; numa arquitetura sem imagens publicadas, a atualização pode pedir uma VPS suportada até o marcador existir.")"
fi

# ── Final ───────────────────────────────────────────────────────────────────
# The app has not confirmed that it is up and running: saying "Instalação concluída!"
# here would be lying on the only screen that the person will read in full. She receives
# the real state and the diagnostic path — and not the recipe for deleting everything
# from show_recovery, which exists for those who stopped in the MIDDLE. Nothing is left
# half done here: the config is saved and the stack is standing; the app needs to respond.
if [ "${APP_SAUDAVEL:-0}" != 1 ]; then
  # `tls_recusado` (lib/net/alcance.ts) = the app did not trust the certificate
  # from its OWN domain. On a newly appointed domain it is the padlock that has
  # not yet come off (measured behind Coolify at 14/10/2026: the 1st request to
  # Let's Encrypt failed and the certificate came out ~3 min later). Telling people
  # to look for a key in the .env here is telling someone to fix what isn't broken.
  if printf '%s' "${health_body:-}" | grep -q '"tls_recusado"'; then
    cat <<SEM_CADEADO

$(c_ylw "═══════════════════════════════════════════════════════")
$(c_ylw " $(t "Quase lá — falta o cadeado (HTTPS) do seu domínio")")
$(c_ylw "═══════════════════════════════════════════════════════")

  $(t "A configuração está salva e os contêineres estão no ar. Você NÃO precisa")
  $(t "refazer nada — o certificado de {1} ainda não saiu." "${DOMAIN}")
  $(t "Isso leva alguns minutos depois que o domínio aponta para esta VPS.")

  $(t "Espere alguns minutos e confira (o certo é responder 307):")

       curl -sSI https://${DOMAIN}/app | head -1

  $(t "Quando der 307, rode de novo o mesmo comando de instalação: ele confere")
  $(t "o que falta e termina, sem apagar nada.")

  $(t "Travou? Leve o log para a comunidade — tem gente que já passou por isso:")

       ${COMUNIDADE_URL}

SEM_CADEADO
    trap apaga_temporarios EXIT
    exit 1
  fi
  cat <<INCOMPLETO

$(c_ylw "═══════════════════════════════════════════════════════")
$(c_ylw " $(t "Quase lá — falta o app responder")")
$(c_ylw "═══════════════════════════════════════════════════════")

  $(t "A configuração está salva e os contêineres estão no ar. Você NÃO precisa")
  $(t "refazer nada — falta o app dizer que está saudável.")

  $(t "O motivo mais comum é uma chave faltando ou errada no .env. O log diz qual:")

       docker compose $(dc_files) logs --tail=50 app

     $(t "procure por: [env] Falha de validação")

  $(t "Diagnóstico completo dos serviços:")

       bash ${KIT_DIR}/healthcheck.sh

  $(t "Depois de corrigir o .env, é só subir de novo (nada é perdido):")

       docker compose $(dc_files) up -d

  $(t "Travou? Leve o log para a comunidade — tem gente que já passou por isso:")

       ${COMUNIDADE_URL}

INCOMPLETO
  # Leave != 0 so that automation (and --yes) knows that it didn't end healthy,
  # but without show_recovery: "apague tudo e recomece"'s recipe doesn't fit here.
  trap apaga_temporarios EXIT
  exit 1
fi

# The banner said "por padrão os erros são enviados" for EVERY installation —
# and the consent question above defaults to NOT sending (issue #668 measured
# the .env of the example leaving with telemetry turned on without anyone choosing
# it). The text begins to reflect the choice made, instead of stating a standard.
telemetria_no_banner() {
  if [ "${SENTRY_DSN:-}" = "off" ]; then
    printf '%s\n' "$(t "  Telemetria: DESLIGADA — nenhum relatório de erro sai desta instalação.")"
    printf '%s\n' "$(t "  Para ligar, apague a linha SENTRY_DSN do .env e rode: {1}" "docker compose $(dc_files) up -d")"
  else
    printf '%s\n' "$(t "  Telemetria: LIGADA — só relatórios de erro anonimizados vão ao Sentry do")"
    printf '%s\n' "$(t "  projeto. Para desligar, ponha SENTRY_DSN='off' no .env e rode: {1}" "docker compose $(dc_files) up -d")"
  fi
}

cat <<DONE

$(c_grn "═══════════════════════════════════════════════════════")
$(c_grn " $(t "Instalação concluída!")")
$(c_grn "═══════════════════════════════════════════════════════")

$(pendencia_dos_emails)
$(pendencia_do_email)
$(pendencia_da_ia)
  1. $(t "Acesse:")  https://${DOMAIN}
     $(t "(o SSL leva ~1min pra emitir no primeiro acesso)")

  2. $(t "Faça login com:")
       $(t "e-mail:") ${OWNER_EMAIL}
       $(t "senha:")  $(t "(a que você definiu)")

  3. $(t "Conecte o WhatsApp (2º passo do onboarding):")
       $(t "Deixe o WhatsApp JÁ ABERTO em Configurações → Aparelhos conectados")
       $(t "antes de abrir a tela — o QR code vale só uns minutos. Se expirar,")
       $(t "o próprio CRM tem o botão \"Gerar novo QR Code\".")

  4. $(t "A verificação em duas etapas é OPCIONAL: quem quiser liga em")
       $(t "Configurações → Segurança (guarde os códigos de recuperação).")
       $(t "Perdeu o celular?") bash hostgator-setup-kit/reset-mfa.sh ${OWNER_EMAIL}

$(c_grn "  ─── $(t "A comunidade") ──────────────────────────────────────")

  $(t "É onde saem os avisos de versão nova, os agentes que outras pessoas já")
  $(t "configuraram e a resposta de quem roda exatamente este CRM:")

       ${COMUNIDADE_URL}

$(telemetria_no_banner)

  $(t "Comandos úteis:")
    $(t "ver logs:")      docker compose $(dc_files) logs -f app
    $(t "reiniciar:")     docker compose $(dc_files) restart
    $(t "atualizar:")     bash hostgator-setup-kit/update.sh
    $(t "backup:")        bash hostgator-setup-kit/backup.sh
    $(t "trocar config:") bash hostgator-setup-kit/install.sh
                   $(t "(mostra tudo o que você respondeu e deixa corrigir por número)")
    $(t "recomeçar:")     docker compose $(dc_files) down -v && rm -f .env ${MARCA_INSTALACAO_NOME:-.deskcomm-instalado}
                   $(t "(derruba tudo; depois rode o install.sh de novo)")

DONE
