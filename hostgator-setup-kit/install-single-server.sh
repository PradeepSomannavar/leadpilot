#!/usr/bin/env bash
# Install CRM + Supabase self-hosted on the same VPS. The only human response
# is domination; every secret and the initial account are generated locally.

set -Eeuo pipefail

readonly ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
readonly KIT_DIR="$ROOT_DIR/hostgator-setup-kit"
readonly RUNTIME_DIR="$ROOT_DIR/.runtime"
readonly SUPABASE_DIR="$RUNTIME_DIR/supabase"
readonly CREDENTIALS_FILE="$RUNTIME_DIR/admin-credentials"
# The same floor as install.sh (RAM_MINIMA_KB, explained there): a VPS
# of "4 GB" reports ~3.735.000 KB and cannot be refused. 8 GB are still
# RECOMMENDED. Watched by tests/shell/single-server-installer.test.sh.
readonly RAM_MINIMA_KB=3500000

# shellcheck source=_common.sh
source "$KIT_DIR/_common.sh"
source "$KIT_DIR/_supabase-images.sh"
# SUPABASE_REF comes from _common.sh: update.sh takes those who have already
# installed it to it. SHA-256 is from setup.sh DESSA ref — bump of one requires the other.
readonly SUPABASE_SETUP_URL="https://raw.githubusercontent.com/supabase/supabase/${SUPABASE_REF}/docker/setup.sh"
readonly SUPABASE_SETUP_SHA256="848973911bd5fa03dfd714b67bff4132e49b1b7777b6edb6ab0a9d9e85bc813c"
# shellcheck disable=SC2034  # lido pelas funções do _common.sh (nome do projeto, guardas)
PROJECT_DIR="$ROOT_DIR"
# Private network BY INSTALLATION: with a fixed name, a second tree on the VPS
# would connect its CRM to its Supabase (the surnames supabase-db/-envoy collide).
SINGLE_SERVER_NETWORK="$(nome_do_projeto_atual)_supabase"

usage() {
  cat <<'EOF'
Usage: bash hostgator-setup-kit/install-single-server.sh [--domain DOMAIN]

Installs on a single VPS:
  - official self-hosted Supabase (Postgres 17, Auth, REST, Realtime, and Storage);
  - app, worker, scheduler, WAHA, Redis/SRH, and Caddy;
  - HTTPS and routing through one domain.

Without --domain, the installer only asks for the domain. The admin account,
password, and all secrets are generated automatically. AI starts disabled
and can be configured later in the app.
EOF
}

validar_dominio() {
  local dominio="$1"
  [[ "$dominio" =~ ^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$ ]]
}

ler_env() {
  local arquivo="$1" chave="$2" linha
  linha="$(grep -E "^${chave}=" "$arquivo" | tail -1 || true)"
  linha="${linha#*=}"
  linha="${linha#\"}"; linha="${linha%\"}"
  linha="${linha#\'}"; linha="${linha%\'}"
  printf '%s' "$linha"
}

domain="${DOMAIN:-}"
while (($#)); do
  case "$1" in
    --domain)
      shift
      (($#)) || die "--domain requires a domain."
      domain="$1"
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *) usage >&2; exit 2;;
  esac
  shift
done

if [[ -z "$domain" ]]; then
  read -r -p "CRM domain (e.g.: crm.yourcompany.com): " domain
fi
domain="$(printf '%s' "$domain" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
validar_dominio "$domain" || die "Invalid domain. Enter only the hostname, without https:// or a path."
# The Supabase gateway port on the host (loopback). The ref default is 8000,
# which on a Coolify is the panel. Validated here, before downloading anything;
# is written to the .env of Supabase further down, because dc_supabase runs with
# `env -i` and only reads from there — and that's where update.sh inherits it from.
if [[ -n "${API_GW_HTTP_PORT:-}" ]]; then
  [[ "$API_GW_HTTP_PORT" =~ ^[1-9][0-9]{3,4}$ ]] && (( API_GW_HTTP_PORT >= 1024 && API_GW_HTTP_PORT <= 65535 )) \
    || die "Invalid API_GW_HTTP_PORT ('${API_GW_HTTP_PORT}'): use a number between 1024 and 65535, for example 8001."
fi

command -v docker >/dev/null 2>&1 || die "Docker isn't installed. Run ubuntu-production-installer.sh first."
docker info >/dev/null 2>&1 || die "Couldn't access the Docker daemon."
command -v curl >/dev/null 2>&1 || die "curl not found."
command -v jq >/dev/null 2>&1 || die "jq not found."
command -v openssl >/dev/null 2>&1 || die "openssl not found."

mem_kb="$(awk '/MemTotal:/ {print $2}' /proc/meminfo)"
if [[ "${mem_kb:-0}" -lt "$RAM_MINIMA_KB" && "${SINGLE_SERVER_ALLOW_LOW_MEMORY:-0}" != "1" ]]; then
  die "Single-server mode requires at least 4 GB of RAM and recommends 8 GB. This VPS has about $((mem_kb / 1024)) MB."
fi

# Cloudflare Tunnel does not match Supabase self-hosted: in this mode it is Caddy
# that publishes the six APIs of Supabase (Auth, REST, Realtime, Storage...) via
# Caddyfile.single-server. With the Caddy turned off, the tunnel has nowhere to
# send /auth/v1* and the CRM goes up without being able to log in. Refuse BEFORE
# generating secret, downloading image or uploading container — fails early and cheaply.
_rp_cloudflared="${REVERSE_PROXY:-}"
if [[ -z "$_rp_cloudflared" && -f "$ROOT_DIR/.env" ]]; then
  _rp_cloudflared="$(ler_env "$ROOT_DIR/.env" REVERSE_PROXY)"
fi
if [[ "$_rp_cloudflared" == "cloudflared" ]]; then
  die "Single-server mode doesn't support REVERSE_PROXY=cloudflared: Supabase's APIs depend on Caddy. Use the default proxy (Caddy), or Cloudflare Tunnel only with Supabase in the cloud."
fi
unset _rp_cloudflared

# Invariant 8 (docs/doctrine/packaging.md), BEFORE downloading or uploading
# anything: a second CRM tree in the VPS does not add a Supabase above the first
# one, nor does it leave an orphaned Supabase for the install.sh to reject later.
recusar_projeto_de_outra_arvore || die "Installation interrupted so as not to bring down the CRM already live on this VPS."
recusar_supabase_de_outra_arvore || die "Installation interrupted so as not to bring down another installation's Supabase on this VPS."

# ARM64: both sets are polled BEFORE .runtime, network, credentials and
# setup. A custom WAHA (including Plus) coming from the existing .env is
# preserved by the probe, and the install.sh will repeat the same check before
# uploading the CRM. In AMD64 it is as before: the probe demands `docker buildx`.
plataforma="$(plataforma_oci_do_host "$(uname -m 2>/dev/null || true)" 2>/dev/null || true)"
if [[ "$plataforma" = linux/arm64 ]]; then
  if [[ -f "$ROOT_DIR/.env" ]]; then load_env "$ROOT_DIR/.env"; fi
  step "Checking published CRM, WAHA and Supabase images for $plataforma"
  release_tag="$(ultima_release_estavel)"
  [[ "$release_tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] \
    || die "I didn't find a published numbered release; no part of Supabase was created."
  waha_efetiva="${WAHA_IMAGE:-$(imagem_waha_padrao_para_host)}"
  preflight_instalacao "${release_tag#v}" "$plataforma" "$waha_efetiva" \
    || die "CRM or WAHA images incomplete for $plataforma; no part of Supabase was created."
  preflight_supabase_da_ref "$SUPABASE_REF" "$plataforma" \
    || die "Supabase images incomplete for $plataforma; no part was created."
fi

mkdir -p "$RUNTIME_DIR"
chmod 700 "$RUNTIME_DIR"

if [[ ! -f "$SUPABASE_DIR/.env" ]]; then
  step "Preparing self-hosted Supabase ${SUPABASE_REF}"
  setup_tmp="$(mktemp)"
  trap 'rm -f "${setup_tmp:-}"' EXIT
  curl -fsSL --max-time 30 "$SUPABASE_SETUP_URL" -o "$setup_tmp"
  checksum="$(sha256sum "$setup_tmp" | awk '{print $1}')"
  [[ "$checksum" == "$SUPABASE_SETUP_SHA256" ]] || die "The official Supabase installer failed the SHA-256 check."
  # The official setup.sh prints NAME=value of each secret it generates
  # (service_role, JWT_SECRET, Postgres password): the entire output goes to a
  # file that only root reads, and the screen only receives the steps (`===>`), live.
  setup_log="$RUNTIME_DIR/supabase-setup.log"
  (umask 077 && : > "$setup_log")
  # umask 022 FIXED: setup.sh writes Postgres init-scripts to volumes/db/, and
  # with a restricted umask in the terminal (077 or 027) they would be unreadable to others —
  # the Postgres of the container does not read them and the Supabase does not go up, without
  # a message pointing out the cause. The .runtime 700, created above, protects the secrets.
  (umask 022 && cd "$ROOT_DIR" && sh "$setup_tmp" -y --skip-deps --ref "$SUPABASE_REF" --project-dir ".runtime/supabase") 2>&1 \
    | tee "$setup_log" | { grep --line-buffered '^===>' || true; } \
    || die "Supabase's official installer failed. The full output is in $setup_log (it contains the generated keys; don't share it)."
  rm -f "$setup_tmp"
  trap - EXIT
fi

cp "$KIT_DIR/supabase-single-server.override.yml" "$SUPABASE_DIR/docker-compose.deskcomm.yml"
docker network inspect "$SINGLE_SERVER_NETWORK" >/dev/null 2>&1 \
  || docker network create "$SINGLE_SERVER_NETWORK" >/dev/null

supabase_env="$SUPABASE_DIR/.env"
set_env_var "$supabase_env" SUPABASE_PUBLIC_URL "https://${domain}"
set_env_var "$supabase_env" API_EXTERNAL_URL "https://${domain}/auth/v1"
set_env_var "$supabase_env" SITE_URL "https://${domain}"
set_env_var "$supabase_env" ADDITIONAL_REDIRECT_URLS "https://${domain}/auth/confirm,https://${domain}/**"
# ── Access emails: GoTrue searches for the MOLDE in the app (#2109) ────────────────
# The function lives in _common.sh because update.sh also calls it, for
# those who installed it before this fix (the reason is there). The basis
# is INTERNAL to the app, via the private network, and not the public
# domain (#2587, the reason is also there). Recorded BEFORE `dc_supabase up
# -d --wait` below: on the first boot the auth is already configured, and
# upon re-execution compose recreates the container whose environment changed.
gravar_modelos_do_gotrue "$supabase_env" "$BASE_INTERNA_DO_APP"
# Email confirmation is ON: without it, anyone can create an account
# with an email that is not theirs. Fixed here, and not inherited from
# Supabase's default, so that a bump from SUPABASE_REF does not shut it
# down silently. Watched by tests/shell/single-server-installer.test.sh.
set_env_var "$supabase_env" ENABLE_EMAIL_AUTOCONFIRM false
set_env_var "$supabase_env" PROXY_DOMAIN "$domain"
set_env_var "$supabase_env" CERTBOT_EMAIL "admin@${domain}"
set_env_var "$supabase_env" SINGLE_SERVER_NETWORK "$SINGLE_SERVER_NETWORK"
# ── #2099: hosting Traefik also publishes the APIs of Supabase ───────
# Caddyfile.single-server routes the six prefixes from Supabase to Envoy
# (`@supabase`); docker-compose.traefik.yml was written for Supabase EXTERNAL
# and sends everything to the app. Without the route, `/auth/v1/*` arrives at
# the app — and the app doesn't respond to 404 by chance: the request falls to
# the CRM, which returns 307 to `/login` with `next` back (measured in a real
# installation). The CRM login only fails later, with the installation already green.
#
# Even #2933 was the one who reported this, UNWILLINGLY, install.sh's
# `v_sb_key()`: he hit the PUBLIC URL and the app's 404 became "chave
# inválida". #2933 spent this check asking the INTERNAL gateway
# (`SUPABASE_INTERNAL_URL`), which is the right one behind the orange Cloudflare —
# and with that the installation lost the only proof that the public route exists.
# The one returning it now is the probe `sondar_rota_publica_do_supabase`
# (`_common.sh`), called at the END of install.sh only when `REVERSE_PROXY=traefik`: it hits
# `${DOMAIN}/auth/v1/settings` with the anon key and dies, citing #2099, if who
# respond for the app — 404 or 3xx for `/login` (#2945).
#
# Tags live in supabase-single-server.override.yml and exist in every mode;
# who decides whether Traefik sees Envoy is the key recorded HERE, BEFORE
# `dc_supabase up -d --wait`: on the first boot the container is already born with
# the route, and in a re-execution compose recreates it because the label changed.
compose_file="docker-compose.yml:docker-compose.deskcomm.yml"
if [ "${REVERSE_PROXY:-caddy}" = "traefik" ]; then
  set_env_var "$supabase_env" TRAEFIK_ENABLE true
  set_env_var "$supabase_env" TRAEFIK_HOST "$domain"
  # Non-standard Entrypoint/certresolver only arrives through the
  # installer's environment: install.sh discovers his
  # (entrypoints_do_traefik) AFTER this climb, and the 2 phase — which depends on the
  # route — has already passed. The defaults are the same as docker-compose.traefik.yml.
  set_env_var "$supabase_env" TRAEFIK_ENTRYPOINT "${TRAEFIK_ENTRYPOINT:-websecure}"
  set_env_var "$supabase_env" TRAEFIK_CERTRESOLVER "${TRAEFIK_CERTRESOLVER:-letsencrypt}"
  # Traefik on BRIDGE (Coolify, Dokploy): it only reaches Envoy on
  # a network that the two share. With TRAEFIK_NETWORK exported, a
  # third file puts api-gw on that network and tells Traefik to
  # look for it there. Without the variable (Traefik in host mode,
  # like Hostinger), nothing changes: the host reaches any bridge.
  if [ -n "${TRAEFIK_NETWORK:-}" ]; then
    docker network inspect "$TRAEFIK_NETWORK" >/dev/null 2>&1 \
      || die "The Docker network '${TRAEFIK_NETWORK}' (TRAEFIK_NETWORK) doesn't exist. Check your proxy's network name with: docker network ls"
    cp "$KIT_DIR/supabase-single-server.traefik.yml" "$SUPABASE_DIR/docker-compose.deskcomm-traefik.yml"
    set_env_var "$supabase_env" TRAEFIK_NETWORK "$TRAEFIK_NETWORK"
    compose_file="${compose_file}:docker-compose.deskcomm-traefik.yml"
  fi
else
  # Explicitly recorded, not left open: a re-run in Caddy
  # mode over a tree that was once Traefik turns off the
  # route, rather than leaving an orphaned `true` interpolating.
  set_env_var "$supabase_env" TRAEFIK_ENABLE false
fi
set_env_var "$supabase_env" COMPOSE_FILE "$compose_file"
set_env_var "$supabase_env" COMPOSE_PROJECT_NAME "$(projeto_do_supabase)"
[[ -n "${API_GW_HTTP_PORT:-}" ]] && set_env_var "$supabase_env" API_GW_HTTP_PORT "$API_GW_HTTP_PORT"
gw_port="$(ler_env "$supabase_env" API_GW_HTTP_PORT)"

step "Starting local Supabase"
dc_supabase up -d --wait

anon_key="$(ler_env "$supabase_env" ANON_KEY)"
service_key="$(ler_env "$supabase_env" SERVICE_ROLE_KEY)"
postgres_password="$(ler_env "$supabase_env" POSTGRES_PASSWORD)"
[[ -n "$anon_key" && -n "$service_key" && -n "$postgres_password" ]] \
  || die "Supabase didn't generate ANON_KEY, SERVICE_ROLE_KEY, or POSTGRES_PASSWORD."
postgres_password_uri="$(jq -rn --arg value "$postgres_password" '$value|@uri')"

if [[ -f "$CREDENTIALS_FILE" ]]; then
  owner_email="$(ler_env "$CREDENTIALS_FILE" OWNER_EMAIL)"
  owner_password="$(ler_env "$CREDENTIALS_FILE" OWNER_PASSWORD)"
else
  owner_email="admin@${domain}"
  owner_password="$(openssl rand -hex 16)"
  umask 077
  {
    printf 'OWNER_EMAIL=%s\n' "$owner_email"
    printf 'OWNER_PASSWORD=%s\n' "$owner_password"
  } > "$CREDENTIALS_FILE"
  chmod 600 "$CREDENTIALS_FILE"
fi

[[ -f "$ROOT_DIR/.env" ]] || { umask 077; : > "$ROOT_DIR/.env"; chmod 600 "$ROOT_DIR/.env"; }
app_env="$ROOT_DIR/.env"
set_env_var "$app_env" DOMAIN "$domain"
set_env_var "$app_env" ACME_EMAIL "admin@${domain}"
# #2099: anyone who already has their own reverse proxy on ports 80/443 (the
# topology that unico_traefik() in the kit documents) exports REVERSE_PROXY=traefik
# before calling this installer. Writing a fixed "caddy" overwrote the choice and
# the Caddy went up against the hosting proxy. The default remains caddy: without the
# variable in the environment, nothing changes for those who already install it today.
set_env_var "$app_env" REVERSE_PROXY "${REVERSE_PROXY:-caddy}"
set_env_var "$app_env" SINGLE_SERVER 1
set_env_var "$app_env" SINGLE_SERVER_NETWORK "$SINGLE_SERVER_NETWORK"
set_env_var "$app_env" PSQL_DOCKER_NETWORK "$SINGLE_SERVER_NETWORK"
set_env_var "$app_env" SUPABASE_INTERNAL_URL "http://127.0.0.1:${gw_port:-8000}"
set_env_var "$app_env" NEXT_PUBLIC_SUPABASE_URL "https://${domain}"
set_env_var "$app_env" NEXT_PUBLIC_SUPABASE_ANON_KEY "$anon_key"
set_env_var "$app_env" SUPABASE_SERVICE_ROLE_KEY "$service_key"
set_env_var "$app_env" SUPABASE_DB_URL "postgresql://postgres:${postgres_password_uri}@supabase-db:5432/postgres"
# Images: nothing is recorded here. install.sh resolves the last published
# version of the THREE images and records the version number (never mobile tag).
set_env_var "$app_env" OWNER_EMAIL "$owner_email"
set_env_var "$app_env" OWNER_PASSWORD "$owner_password"
set_env_var "$app_env" APP_NAME "LeadPilot CRM"
set_env_var "$app_env" APP_LOCALE en
# IA: no key is recorded, so it is born without credentials (turned
# off) and the end of install.sh points the way to IA > Credentials. Keys
# are NOT reset: re-running this script cannot delete a key added later.
set_env_var "$app_env" SENTRY_DSN off

step "Setting up the CRM without further questions"
cd "$ROOT_DIR"
bash "$KIT_DIR/install.sh" --yes

# Public registration of GoTrue (#1653): `DISABLE_SIGNUP` (official .env key
# of Supabase) follows the installation registration mode. In a new
# installation without `SIGNUP_MODE` the mode is `aberto`, the .env copied from
# Supabase already contains `DISABLE_SIGNUP=false` and the function does not
# even change the file — the step exists for `SIGNUP_MODE=so_convite` declared in
# the .env and for reinstallation over a database that is already in "só convite".
if sincronizar_signup_mode_do_gotrue; then
  dc_supabase up -d --no-deps auth
fi

# Access email (forgot password, confirm registration): GoTrue now uses the CRM's
# SMTP. Without SMTP in the CRM, the notice is at the end, where the owner reads it.
#
# #2755 — explain WHY to run update.sh: the app does not forward
# /admin/email SMTP settings to GoTrue; update.sh's
# `sincronizar_smtp_do_gotrue` does. Without that reason, "rode o
# update.sh" on the final screen looked arbitrary — the SAME correction made
# to update.sh output. Keep the pair aligned: the texts are separate (this
# shell file outputs ASCII), and the shell test requires the explanation in both.
load_env "$app_env"
if sincronizar_smtp_do_gotrue; then
  dc_supabase up -d --no-deps auth
  aviso_email="Password reset and sign-up emails use the SMTP service configured in the CRM."
else
  aviso_email="WARNING: without SMTP, password reset and sign-up confirmation emails won't be sent.
Configure SMTP at /admin/email, then run bash hostgator-setup-kit/update.sh to apply it to the login service. This works even when no new version is available."
fi

cat <<EOF

Initial credentials (protected file with mode 600):
  email:    ${owner_email}
  password: ${owner_password}
  file:     ${CREDENTIALS_FILE}

Supabase, the database, Auth, APIs, CRM, WhatsApp, Redis, and the proxy run on this VPS.
AI starts disabled. Configure a provider later in the AI Agent settings.
${aviso_email}
EOF
