#!/usr/bin/env bash
# DeskcommCRM - Automatic Installer (Local Ubuntu VM) This
# script prepares the VM, uploads the local Supabase
# (PostgreSQL + Auth + PostgREST + Storage + Realtime),
# initializes the application services and creates the Admin user.

set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

paint() { printf '\033[%sm%s\033[0m\n' "$1" "$2"; }
step()  { printf '\n'; paint 32 "▶ $1"; }
error() { printf '\n'; paint 31 "✖ $1"; exit 1; }

step "Verificando dependências do sistema..."
if ! sudo apt-get update; then
  # A broken third-party repository should not prevent installation
  # when the required repository indexes are already available
  # locally. We do not use AllowInsecureRepositories nor ignore GPG signature.
  paint 33 "⚠ Um repositório APT externo falhou; vou tentar instalar usando os índices válidos já disponíveis."
fi
sudo apt-get install -y curl git jq openssl iproute2

if ! command -v docker >/dev/null 2>&1; then
  step "Instalando Docker..."
  curl -fsSL https://get.docker.com | sudo sh
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)"
if [[ "${NODE_MAJOR:-0}" != "22" ]]; then
  step "Instalando Node.js (necessário para CLI do Supabase e scripts locais)..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

# If we are not at the root of the project, clone and enter it.
if [ ! -f "package.json" ]; then
  step "Clonando o repositório DeskcommCRM..."
  git clone https://github.com/melgarafael/DeskcommCRM.git
  cd DeskcommCRM
fi

if ! command -v pnpm >/dev/null 2>&1; then
  step "Instalando pnpm 9.15.9..."
  sudo npm install --global pnpm@9.15.9
fi

step "Instalando dependências do projeto..."
pnpm install --frozen-lockfile

step "Inicializando Supabase Local (PostgreSQL e serviços oficiais)..."
# The helper starts the infrastructure without the broken historical chain
# and applies the baseline, which is the source of truth for a new installation.
./scripts/local-supabase.sh start

step "Coletando credenciais do Supabase..."
# Get dynamically generated API keys
SUPA_STATUS=$(./scripts/local-supabase.sh status)
ANON_KEY=$(printf '%s' "$SUPA_STATUS" | node -e 'let s=""; process.stdin.on("data", c => s += c).on("end", () => process.stdout.write(JSON.parse(s).ANON_KEY || ""))')
SERVICE_ROLE_KEY=$(printf '%s' "$SUPA_STATUS" | node -e 'let s=""; process.stdin.on("data", c => s += c).on("end", () => process.stdout.write(JSON.parse(s).SERVICE_ROLE_KEY || ""))')
DB_URL=$(printf '%s' "$SUPA_STATUS" | node -e 'let s=""; process.stdin.on("data", c => s += c).on("end", () => process.stdout.write(JSON.parse(s).DB_URL || ""))')

[[ -n "$ANON_KEY" && "$ANON_KEY" != "null" ]] || error "Supabase não retornou ANON_KEY"
[[ -n "$SERVICE_ROLE_KEY" && "$SERVICE_ROLE_KEY" != "null" ]] || error "Supabase não retornou SERVICE_ROLE_KEY"
[[ -n "$DB_URL" && "$DB_URL" != "null" ]] || error "Supabase não retornou DB_URL"

# Getting the local IP of the machine (VM)
VM_IP=$(hostname -I | awk '{print $1}')
if [ -z "$VM_IP" ]; then
  VM_IP="127.0.0.1"
fi

# The CLI reports 127.0.0.1 because it is the host's perspective.
# Application containers need to reach the port published by the host using the VM IP.
DB_URL="${DB_URL/127.0.0.1/$VM_IP}"

# 3000 is the default, but it should not prevent installation when another application
# already uses it on the VM. The operator can set APP_PORT before calling the script.
APP_PORT="${APP_PORT:-3000}"
if command -v ss >/dev/null 2>&1; then
  while ss -ltn | awk '{print $4}' | grep -Eq "(^|:)${APP_PORT}$"; do
    APP_PORT=$((APP_PORT + 1))
  done
fi

# Rewriting the URLs to point to the local IP (for Host -> Container communication)
API_URL="http://$VM_IP:54321"
APP_URL="http://$VM_IP:$APP_PORT"

step "Gerando chaves de segurança..."
CHAVE_CPF=$(openssl rand -base64 32)
CHAVE_WAHA=$(openssl rand -base64 32)
CHAVE_AI=$(openssl rand -base64 32)
INTERNAL_SEC=$(openssl rand -hex 32)
IMPERSONATE_SEC=$(openssl rand -base64 32)
WAHA_HMAC=$(openssl rand -hex 32)
# The WAHA API key IS BORN RANDOMLY, for the same reason as the owner's
# password: the one that was here was literal and is published in this
# repository, and it controls the WhatsApp session. No knob on purpose — no third
# party needs to know it (the app sends the plaintext, WAHA compares the sha512 below),
# and a `${WAHA_API_KEY:-...}` would silently inherit the cloud key from whoever
# have the variable exported in the shell.
WAHA_KEY=$(openssl rand -hex 24)
WAHA_KEY_HASH=$(echo -n "$WAHA_KEY" | sha512sum | awk '{print $1}')

step "Configurando .env.local (credenciais locais, não versionadas)..."
# The .env.local of those who already use this clone points to ANOTHER
# environment (the cloud, a QA), and 93 scripts from this repository
# read it. Overwriting without copying silently erases that environment —
# and this installer runs INSIDE an existing clone when it finds
# package.json. `scripts/local-env.sh` already had this guard; here it was missing.
if [[ -s .env.local ]] && ! grep -q '^DESKCOMM_ENV_MODE=local$' .env.local; then
  BACKUP=".env.local.cloud-backup"
  if [[ ! -e "$BACKUP" ]]; then
    # `cp -p` and not `cp --preserve=mode`: the second is from GNU and fails on
    # macOS, where the test for this guard runs before reaching Ubuntu from CI.
    cp -p .env.local "$BACKUP"
    chmod 600 "$BACKUP"
    paint 33 "⚠ O .env.local existente NÃO era local; copiei para $BACKUP antes de substituir."
  fi
fi
umask 077
cat <<EOF > .env.local
DESKCOMM_ENV_MODE=local
NODE_ENV=production
NEXT_PUBLIC_SUPABASE_URL=$API_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY
SUPABASE_DB_URL=$DB_URL
SUPABASE_DB_ADMIN_URL=$DB_URL

NEXT_PUBLIC_APP_URL=$APP_URL
NEXT_PUBLIC_ADMIN_URL=$APP_URL
WAHA_WEBHOOK_BASE_URL=$APP_URL

INTERNAL_SECRET=$INTERNAL_SEC
IMPERSONATE_COOKIE_SECRET=$IMPERSONATE_SEC
CPF_ENCRYPTION_KEY=$CHAVE_CPF
WAHA_BYO_ENCRYPTION_KEY=$CHAVE_WAHA
AI_CRED_AES_KEY=$CHAVE_AI

WAHA_API_BASE_URL=http://waha:3000
WAHA_API_KEY=$WAHA_KEY
WAHA_API_KEY_SHA512=$WAHA_KEY_HASH
WAHA_HMAC_SECRET=$WAHA_HMAC
WAHA_WEBHOOK_REQUIRE_SIGNATURE=false
WHATSAPP_RESTART_ALL_SESSIONS=True

UPSTASH_REDIS_REST_URL=http://srh:80
UPSTASH_REDIS_REST_TOKEN=deskcomm-local-redis
SRH_TOKEN=deskcomm-local-redis
INTERNAL_CRON_SECRET=$INTERNAL_SEC
LGPD_SIGNING_KEY=$INTERNAL_SEC
APP_PORT=$APP_PORT

SENTRY_DSN=
EOF

step "Subindo os serviços do DeskcommCRM (App, Worker, WAHA, Redis)..."
./scripts/local-stack.sh up

step "Criando usuário Administrador..."
export NEXT_PUBLIC_SUPABASE_URL="$API_URL"
export SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
export OWNER_EMAIL="${OWNER_EMAIL:-admin@admin.com}"
# The password IS RANDOM and is printed at the end. The fixed one that was here
# was published in this repository, and the `.env.local` above points the
# application to the IP of the VM on the network (not 127.0.0.1): any machine on
# the same network would reach the CRM with a credential that is in GitHub. Anyone
# who wants to choose the password exports OWNER_PASSWORD before calling the script.
export OWNER_PASSWORD="${OWNER_PASSWORD:-$(openssl rand -base64 18)}"
export OWNER_ORG_NAME="Deskcomm Local"
export APP_LOCALE="pt-BR"

# Install the dependency to run bootstrap and run it
pnpm exec tsx scripts/bootstrap-owner.ts

printf '\n\n\033[32m================================================================\033[0m\n'
paint 32 "✅ Instalação concluída com sucesso!"
echo ""
echo "🌐 Acesse o sistema em: $APP_URL"
echo "🧭 Status: ./scripts/local-stack.sh status"
echo "🛑 Parar:  ./scripts/local-stack.sh down"
echo ""
echo "🔑 Credenciais do Administrador:"
echo "   E-mail: $OWNER_EMAIL"
echo "   Senha:  $OWNER_PASSWORD"
printf '\033[32m================================================================\033[0m\n'
