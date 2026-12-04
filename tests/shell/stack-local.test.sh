#!/usr/bin/env bash
# It proves the two guarantees of the local installer: it does not delete the
# environment of those who already use the clone, and the owner's password is not published.

set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
INSTALADOR="$ROOT_DIR/ubuntu-local-installer.sh"
STACK="$ROOT_DIR/scripts/local-stack.sh"
SUPA="$ROOT_DIR/scripts/local-supabase.sh"
ENVGEN="$ROOT_DIR/scripts/local-env.sh"
COMPOSE="$ROOT_DIR/docker-compose.local.yml"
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

echo "stack local — instalador e scripts"

for arquivo in "$INSTALADOR" "$STACK" "$SUPA" "$ENVGEN"; do
  check "sintaxe Bash válida: ${arquivo#"$ROOT_DIR"/}" bash -n "$arquivo"
done

# ── The Supabase CLI version ─────────────────────── ────────────────────────
#
# `npx supabase` without version downloads `latest`, and 3.0.0 rejected
# config.toml from this repository: the local installer stopped at `supabase
# start`. The pin must be the SAME as the e2e, which is what proves this stack on the IC.
VERSAO_CI="$(awk '/supabase\/setup-cli@/{a=1} a && /version:/{print $2; exit}' "$ROOT_DIR/.github/workflows/e2e.yml")"
check "local-supabase.sh fixa o Supabase CLI na versão do e2e ($VERSAO_CI)" bash -c '
  [[ "$2" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
  grep -qx "SUPABASE_CLI_VERSION=$2" "$1" &&
  grep -q "npx --yes \"supabase@\$SUPABASE_CLI_VERSION\"" "$1"' _ "$SUPA" "$VERSAO_CI"

# ── The owner's password ──────────────────────────── ────────────────────────────
#
# The installer publishes the credentials on the screen at the end. If the password is
# literal in the file, it is published IN THE REPOSITORY — and the `.env.local` that
# this same script generates points the application to the VM's IP on the network, not
# to 127.0.0.1. Any machine on the network would reach the CRM with the GitHub password.
check "a senha do dono não é literal no script" bash -c '
  ! grep -qE "^export OWNER_PASSWORD=\"[^$]" "$1"' _ "$INSTALADOR"
check "a senha do dono nasce aleatória" bash -c '
  grep -q "openssl rand" <<<"$(grep "^export OWNER_PASSWORD=" "$1")"' _ "$INSTALADOR"
check "quem quiser escolher a senha consegue (OWNER_PASSWORD respeitado)" bash -c '
  grep -q "OWNER_PASSWORD:-" "$1"' _ "$INSTALADOR"

# ── The WAHA API key ──────────────────────── ─────────────────────────
#
# She runs the WhatsApp session. Literal in the file = published in THIS
# repository — the same argument as the owner's password, and worse, because WAHA's
# panel remains standing. The two checks below EXECUTE the lines instead of reading
# them: in addition to the literal, they catch the sister error of deriving the key
# and hash from two different `openssl rand`, which passes any grep and yields 401.
#
# `sha512sum` is from GNU and does not exist on macOS, where this test runs
# before reaching Ubuntu from CI; the stub below exchanges it for a visible
# marker, because what is proven here is the PROCEDENCE of the hash, not the algorithm.
check "instalador: o hash do WAHA deriva da chave, e a chave nasce aleatória" bash -c '
  sha512sum() { sed "s/^/marca:/"; }
  eval "$(grep -E "^WAHA_KEY(_HASH)?=" "$1")"
  [[ "${WAHA_KEY:-}" =~ ^[0-9a-f]{48}$ ]] || exit 1
  [[ "${WAHA_KEY_HASH:-}" == "marca:$WAHA_KEY" ]]
' _ "$INSTALADOR"

check "gerador de .env.local: o hash do WAHA deriva da MESMA chave" bash -c '
  sha512sum() { sed "s/^/marca:/"; }
  waha_key="canario-0123456789"
  eval "$(grep -E "^WAHA_API_KEY(_SHA512)?=" "$1")"
  [[ "${WAHA_API_KEY:-}" == "canario-0123456789" ]] || exit 1
  [[ "${WAHA_API_KEY_SHA512:-}" == "marca:canario-0123456789" ]]
' _ "$ENVGEN"

check "gerador de .env.local: a chave do WAHA nasce aleatória" bash -c '
  grep -qF "waha_key=\"\$(openssl rand" "$1"' _ "$ENVGEN"

# ── The WAHA panel does not serve the network ─────────────────────────────────────
#
# The dashboard is ON in this compose and has its own authentication, with the
# default WAHA — the API key does not protect it. Publishing the port without a
# bind address delivers the WhatsApp session command to any machine on the VM's
# network. `docker-compose.prod.yml` closes the same hole by turning off the
# dashboard and not publishing any ports; here he serves those who develop, in 127.0.0.1.
#
# awk range (`/^ waha:/,/^ [a-z]/`) does NOT work: ` waha:`
# matches its own end pattern and the block collapses on the 1
# line — broken probe returns zero and reads exactly as "nenhuma
# porta exposta". Hence the `f` flag, and hence the control check below.
BLOCO_WAHA='awk "/^  waha:/{f=1;next} f && /^  [a-z]/{f=0} f"'
check "a sonda enxerga o bloco do WAHA no compose" bash -c '
  eval "$2" "$1" | grep -q WAHA_DASHBOARD_ENABLED' _ "$COMPOSE" "$BLOCO_WAHA"
check "nenhuma porta do WAHA é publicada sem endereço de bind" bash -c '
  ! eval "$2" "$1" | grep -qE "^ +- \"[0-9]+:[0-9]+\"$"' _ "$COMPOSE" "$BLOCO_WAHA"

# ── The .env.local of those who already use the clone ────────────────────────────────────
#
# The installer runs INSIDE an existing clone (it only clones when it doesn't find
# `package.json`), and 93 scripts from this repository read `.env.local`. Writing
# over it without copying erases the desktop of anyone who runs it out of curiosity.
check "o instalador faz backup de um .env.local que não é local" bash -c '
  grep -q "cloud-backup" "$1"' _ "$INSTALADOR"
check "o instalador reconhece o ambiente local pela marca DESKCOMM_ENV_MODE" bash -c '
  grep -q "DESKCOMM_ENV_MODE=local" "$1"' _ "$INSTALADOR"
check "o .env.local gerado carrega a marca (senão o próximo run apaga sem backup)" bash -c '
  awk "/^cat <<EOF > .env.local\$/,/^EOF\$/" "$1" | grep -q "^DESKCOMM_ENV_MODE=local\$"' _ "$INSTALADOR"

# ── BEHAVIOR, not just the text ──────────────────────────────────────
#
# The checks above read the file; this EXECUTES the guard stretch against a
# fake `.env.local`, which is the only way to know that the condition matches.
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
guarda() {
  # The same installer block, extracted by marker — if it changes there, this
  # extraction fails and the test turns red instead of measuring stale text.
  awk '/^if \[\[ -s .env.local \]\]/,/^fi$/' "$INSTALADOR"
}
[[ -n "$(guarda)" ]] || { printf '  ✗ não achei a guarda no instalador\n'; FAILS=$((FAILS + 1)); }

(
  cd "$TMP_DIR" || exit 1
  paint() { :; }
  printf 'NEXT_PUBLIC_SUPABASE_URL=https://nuvem.supabase.co\n' > .env.local
  eval "$(guarda)"
) >/dev/null 2>&1
check "ambiente da NUVEM é copiado antes de ser substituído" test -s "$TMP_DIR/.env.local.cloud-backup"

(
  cd "$TMP_DIR" || exit 1
  rm -f .env.local.cloud-backup
  paint() { :; }
  printf 'DESKCOMM_ENV_MODE=local\nNEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\n' > .env.local
  eval "$(guarda)"
) >/dev/null 2>&1
check "ambiente JÁ local não vira backup a cada run" bash -c '! test -e "$1/.env.local.cloud-backup"' _ "$TMP_DIR"

if [[ "$FAILS" -gt 0 ]]; then
  printf '\n%s verificação(ões) falharam\n' "$FAILS"
  exit 1
fi
printf '\ntodas as verificações passaram\n'
