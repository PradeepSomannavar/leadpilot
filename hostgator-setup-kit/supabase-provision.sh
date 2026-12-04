#!/usr/bin/env bash
#
# Creates the Supabase project via the Management API and returns
# the 4 credentials that install.sh needs — instead of the person
# creating the project in the browser and copying four fields by hand.
#
# WHY DOES THIS EXIST
# -------------------
# In a measured end-to-end installation, the script took ~3 minutes and the
# preparation took ~59. The biggest part was creating the Supabase project
# and copying URL, anon, service_role and connection string — the slowest
# step and the easiest to make mistakes (copying "Direct connection", which
# is IPv6-only and doesn't connect from a VPS IPv4, was pitfall number one).
#
# USE
#   export SUPABASE_ACCESS_TOKEN=sbp_...      # Personal Access Token
#   bash supabase-provision.sh "Nome do Projeto" [regiao]
#
# Writes the 4 variables to stdout in the format
# `CHAVE='valor'`, ready to concatenate into an .env. Nothing is printed in log.
#
# ⚠️ THE TOKEN IS A MASTER KEY: it gives access to ALL projects in the account. It
# is read from the environment, never written to disk by this script, and should
# not be in the client server's .env. Whoever installs for third parties: use the
# CLIENT token, or run this script on your machine and only take the 4 credentials.
#
# FREE PLAN LIMIT: there are 2 free projects per USER, counted in all
# organizations where he is Owner/Admin. You can't host N clients on a
# single account — each client needs their own account (or a paid plan).
#
# Dependencies: the same as the kit (bash + curl). No jq, no python.

set -euo pipefail

API="https://api.supabase.com/v1"
PROJECT_NAME="${1:-DeskcommCRM}"
REGION="${2:-${SUPABASE_REGION:-sa-east-1}}"

c_red() { printf '\033[31m%s\033[0m\n' "$*" >&2; }
c_grn() { printf '\033[32m%s\033[0m\n' "$*" >&2; }
c_ylw() { printf '\033[33m%s\033[0m\n' "$*" >&2; }
c_dim() { printf '\033[2m%s\033[0m\n' "$*" >&2; }
# `die` says WHERE the database password survives. Without this line, whoever dies after
# step 3 recreates the project — spending the second wave of the free plan — because the
# credential that has already been saved in the database is not recoverable by the API.
die()   {
  c_red "✖ $*"
  local arq
  arq="$(sb_arquivo_senha)"
  if [ -f "$arq" ]; then c_ylw "  the database password is stored in $arq (chmod 600)"; fi
  exit 1
}

# database password: alphanumeric 32, without the characters that break a URL (@
# : / ? # &) — it goes into the connection string, and a '@' here breaks the host.
#
# Previously this was an ASSIGNMENT WITHIN THE SCRIPT SCOPE:
#   DB_PASS="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 32)"
# and the script died there, every time. The head closes the pipe by joining the 32
# characters, `tr` — which would continue reading /dev/urandom forever — takes
# SIGPIPE and leaves 141, and with pipefail this 141 becomes the status of the
# assignment, which under `set -e` kills the entire script AFTER the password exists.
# Measured on the VPS and reproduced outside of it: the automatic database creation always
# failed, and the installer just said "Não consegui criar o projeto Supabase", for no reason.
#
# What closes the hole is that THIS function exists: the status of
# `$(gen_db_pass)` becomes that of the final `printf`, not that of the pipe
# inside (measured: with the old pipe inside a function, the script survives; in
# scope, 141 comes out). Reading a FINITE block is defense in depth — it doesn't
# depend on this propagation detail, and it counts if someone one day inlines the
# call back. 4096 bytes yield ~980 alphanumeric (24% of bytes), wide gap for 32.
# Covered by test-validators.sh, on the call site — which is where the bug lived.
gen_db_pass() {
  local p
  p="$(LC_ALL=C tr -dc 'A-Za-z0-9' < <(head -c 4096 /dev/urandom))"
  printf '%s' "${p:0:32}"
}

# ── The database password is saved BEFORE it is used ──────────────────────────
# It is the only project credential that the API does NOT return later, and is
# born here within the process. If a SUBSEQUENT step dies — and the 5 step
# died, because of reading the keys —, the project is left standing at
# Supabase with a password that no one else knows: it uses up one of the 2 slots
# in the free plan, and the credential is only recovered by reset. That's why it
# goes to the disk BEFORE POST /projects and survives `die`, Ctrl-C and SSH drop.
#
# The file name starts with `.env` on purpose: the .gitignore of this repo already
# ignores `.env*` (it's the line that covers `.env` that install.sh writes next to
# it), so it doesn't go into any git history, neither yours nor that of the installer.
#
# Reading is by fixed DEFAULT, never `source`/`eval`: tampered file does not execute
# anything, at most it is not understood — and then the password is generated again.
# The name of the project enters the account because a password saved by a machine
# would repeat the SAME database password between two clients provisioned on the same VPS.
sb_arquivo_senha() { printf '%s' "${SUPABASE_PROVISION_STATE:-$PWD/.env.supabase-provision}"; }

# Echoes the password already saved for THIS project, or nothing. Without the project
# name in the file, nothing is returned: password from another project cannot be reused.
sb_senha_guardada() {
  local arq="$1" proj="$2" v
  [ -f "$arq" ] || return 0
  grep -qxF "SUPABASE_PROVISION_PROJECT='$proj'" "$arq" || return 0
  v="$(sed -n "s/^SUPABASE_DB_PASS='\([A-Za-z0-9]\{32\}\)'\$/\1/p" "$arq" | head -1 || true)"
  [ -n "$v" ] || return 0
  printf '%s' "$v"
}

# Writes the password to 600, exchanging the file in an atomic way
# (`mv` at the end): the file is the safety net for those who die
# in the middle, so a half-written state would be worse than none.
sb_guarda_senha() {
  local arq="$1" proj="$2" senha="$3" tmp="$1.tmp.$$"
  # An apostrophe in the name would close the literal read by `sed` on the bottom
  # line — in this case the name is NOT saved (the password remains safe; the price
  # is not to reuse it in a retake). Space and accent don't get in the way:
  # reading compares the entire line, and the real name of the project usually has space.
  case "$proj" in *"'"*) proj="" ;; esac
  ( umask 077; printf "SUPABASE_PROVISION_PROJECT='%s'\nSUPABASE_DB_PASS='%s'\n" "$proj" "$senha" > "$tmp" ) || return 1
  chmod 600 "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$arq"
}

# ── Reading the key array (GET /projects/<ref>/api-keys) ───────────────
# THE ORDER OF THE FIELDS in this response is not a contract with the
# client, and the old extraction depended on it: it matched `"name":"anon"`
# and only then looked for `api_key` in what came AFTER, up to the `}` of
# the object. When the API started returning `api_key` BEFORE `name`, both
# greps returned empty and the 5 step died with "Não consegui ler
# anon/service_role" in a project ALREADY CREATED — the free plan slot went with
#   it. Measured with the response reduced to the essentials,
# [{"api_key":"K","name":"anon"},{"api_key":"S","name":"service_role"}] before: empty | then: K and S.
#
# Here reading is by OBJECT, not by position: the array becomes one line per
# object and `name`/`api_key` are searched within the SAME object, in any order.
# If `name` does not come, the match falls on `type` (publishable/secret) — the
# other label pair of the same key pair. Just follow bash+grep+sed+tr: the promise
# of the kit (no jq/python) is worth more than the robustness they would provide.
json_objetos() { printf '%s' "$1" | tr -d '\n\r' | sed 's/}[[:space:]]*,[[:space:]]*{/}\n{/g'; }

# chave_api <json of the array> <name> <type> → api_key of the object to match
chave_api() {
  local obj
  obj="$(json_objetos "$1" | grep -E "\"name\"[[:space:]]*:[[:space:]]*\"$2\"" | head -1 || true)"
  [ -n "$obj" ] || obj="$(json_objetos "$1" | grep -E "\"type\"[[:space:]]*:[[:space:]]*\"$3\"" | head -1 || true)"
  [ -n "$obj" ] || return 0
  grep -o '"api_key"[[:space:]]*:[[:space:]]*"[^"]*"' <<<"$obj" | head -1 | sed 's/.*"\([^"]*\)"$/\1/' || true
}

# Loads only the functions above, without provisioning anything — this is how
# test-validators.sh exercises password generator, key reading and
# file where the password is stored.
if [ "${SUPABASE_PROVISION_LIB:-}" = "1" ]; then return 0; fi

# Numbered step: whoever installs it needs to know WHERE it is and HOW MUCH is
# missing. "▶ Criando projeto" alone doesn't tell you if it's the beginning or the end.
TOTAL_PASSOS=6
PASSO=0
step() {
  PASSO=$((PASSO + 1))
  printf '\n\033[1m[%d/%d] %s\033[0m\n' "$PASSO" "$TOTAL_PASSOS" "$*" >&2
}

# Show secret without leaking it in the terminal (or in the
# screenshot that the person sends asking for help): first 6 and last 4.
mascara() {
  local v="$1"
  if [ "${#v}" -le 14 ]; then printf '%s' "••••••"; else printf '%s…%s' "${v:0:6}" "${v: -4}"; fi
}

moldura() {
  local txt="$1" larg=60 pad
  # `printf %-60s` counts BYTES, and accent/·/in dash occupy 2+ in UTF-8: the right
  # edge would come out crooked in any title with an accent — which in Portuguese is almost
  # all. `${#txt}` counts CHARACTERS, so the filling is correct.
  pad=$(( larg - ${#txt} )); [ "$pad" -lt 0 ] && pad=0
  printf '\033[36m╭%s╮\033[0m\n' "$(printf '─%.0s' $(seq 1 $((larg + 2))))" >&2
  printf '\033[36m│\033[0m \033[1m%s%*s\033[0m \033[36m│\033[0m\n' "$txt" "$pad" '' >&2
  printf '\033[36m╰%s╯\033[0m\n' "$(printf '─%.0s' $(seq 1 $((larg + 2))))" >&2
}

moldura "LeadPilot CRM · creating your database in Supabase"

if [ -z "${SUPABASE_ACCESS_TOKEN:-}" ]; then
  c_red "✖ The Supabase access token is missing."
  printf '\n' >&2
  c_dim "  1. Open https://supabase.com/dashboard/account/tokens"
  c_dim "  2. Generate new token, give it a name (e.g.: leadpilot) and copy it"
  c_dim "  3. Run:  export SUPABASE_ACCESS_TOKEN=sbp_...  and try again"
  printf '\n' >&2
  exit 1
fi

# Extracts a string field from a FLAT JSON. Same style as jwt_claim() from
# install.sh: the kit promises to only depend on bash+curl, so no jq/python. It
# is only used for the simple fields that the API returns (ref, id, name, status).
#
# The `|| true` in the end isn't laziness — it's what keeps the error messages
# ACHIEVEABLE. Missing field causes `grep` to output 1; with `pipefail`, this
# drops the substitution, and with `set -e` the entire script dies silently on
# the assignment line — before the `die` that would explain the problem.
# Measured with invalid token: the API responded {"message":"Unauthorized"} and the
# terminal just returned, without a word. Failing empty, `die` decides what to say.
json_str() { grep -o "\"$2\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" <<<"$1" | head -1 | sed 's/.*"\([^"]*\)"$/\1/' || true; }

api() {
  local method="$1" path="$2" body="${3:-}"
  if [ -n "$body" ]; then
    curl -sS -X "$method" "$API$path" \
      -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
      -H "Content-Type: application/json" -d "$body"
  else
    curl -sS -X "$method" "$API$path" -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN"
  fi
}

# ── 1. Organization ───────────────────────────── ─────────────────────────────
step "Finding the organization"
ORG_ID="${SUPABASE_ORG_ID:-}"
if [ -z "$ORG_ID" ]; then
  orgs="$(api GET /organizations)"
  ORG_ID="$(json_str "$orgs" id)"
  [ -n "$ORG_ID" ] || die "I didn't find any organization. Check the token."
  c_grn "✓ organization: $(json_str "$orgs" name) ($ORG_ID)"
fi

# ── 2. database password ─────────────────────────── ────────────────────────────
# No characters that break a URL (@ : / ? # &) — the password goes
# in the connection string, and a '@' here breaks the host in half.
#
# Precedence: SUPABASE_DB_PASS (whoever installs can impose
# theirs), the password already saved for THIS project (resumed
# after a failure) and, only then, a new one. In all paths it is
# written NOW, before POST /projects: the 3 step uses up a free plan
# slot, and from then on the password does not exist anywhere else.
ARQ_SENHA="$(sb_arquivo_senha)"
DB_PASS="${SUPABASE_DB_PASS:-}"
if [ -n "$DB_PASS" ]; then
  # The password is entered RAW in the connection string (no percent-encoding here), so a '@' or
  # ':' coming from outside breaks the host in the middle and the error would only appear in the
  # psql, at step 6, looking like a network problem.
  case "$DB_PASS" in
    *[!A-Za-z0-9_.~-]*)
      die "SUPABASE_DB_PASS tem caractere fora de [A-Za-z0-9_.~-]: ele entraria cru na connection string e partiria o host no meio. Escolha outra ou deixe o script gerar." ;;
  esac
  c_dim "      database password: the one in SUPABASE_DB_PASS (set by you)"
else
  DB_PASS="$(sb_senha_guardada "$ARQ_SENHA" "$PROJECT_NAME")"
  if [ -n "$DB_PASS" ]; then
    c_dim "      database password: the one already stored for this project (I didn't generate another)"
  else
    DB_PASS="$(gen_db_pass)"
    [ "${#DB_PASS}" -eq 32 ] || die "I couldn't generate the database password (only ${#DB_PASS} characters). Run again."
    c_dim "      senha do banco: nova"
  fi
fi
if sb_guarda_senha "$ARQ_SENHA" "$PROJECT_NAME" "$DB_PASS"; then
  c_dim "      stored in $ARQ_SENHA (chmod 600): if a step fails, it isn't lost"
else
  c_ylw "      ⚠ I couldn't store the password in $ARQ_SENHA — write it down before continuing"
fi

# ── 3. Create the project ─────────────────────────── ────────────────────────────
step "Creating project '$PROJECT_NAME' in $REGION"
created="$(api POST /projects "{\"name\":\"$PROJECT_NAME\",\"organization_id\":\"$ORG_ID\",\"region\":\"$REGION\",\"db_pass\":\"$DB_PASS\"}")"
REF="$(json_str "$created" ref)"
[ -n "$REF" ] || { c_red "Resposta da API:"; printf '%s\n' "$created" >&2; die "I couldn't create the project."; }
c_grn "✓ projeto criado: $REF"

# ── 4. Wait to stand ───────────────────────── ──────────────────────────
# New project is NOT born ready: it goes through COMING_UP to
# ACTIVE_HEALTHY. Without waiting, the schema step fails with "connection
# refused" and the installation dies in the middle without explaining why.
step "Waiting for the database to start"
c_dim "      A new project takes 2 to 5 minutes to be up. You can leave it running."
ok=""
inicio=$SECONDS
LIMITE=60   # 60 x 10s = 10 minutos
for i in $(seq 1 $LIMITE); do
  st="$(json_str "$(api GET "/projects/$REF")" status)"
  case "$st" in
    ACTIVE_HEALTHY) ok=1; break;;
    INACTIVE|REMOVED|RESTORE_FAILED)
      printf '\n' >&2
      die "The project went into '$st' — check it at supabase.com/dashboard/project/$REF";;
  esac
  # A line that rewrites itself: bar + REAL state coming from the API
  # + elapsed time. Loose stitch for 10 minutes appears stuck; seeing
  # COMING_UP changing and the clock ticking shows that it is alive.
  preenchido=$((i * 24 / LIMITE))
  # `printf 'x%.0s' $(seq 1 0)` prints nothing — prints ONCE, because
  # printf with no arguments still runs the format once. Without this guard the bar
  # was born with an extra 1 block at the beginning and end (25 of 24).
  barra=""; [ "$preenchido" -gt 0 ] && barra="$(printf '█%.0s' $(seq 1 "$preenchido"))"
  vazio="";  [ $((24 - preenchido)) -gt 0 ] && vazio="$(printf '░%.0s' $(seq 1 $((24 - preenchido))))"
  printf '\r      \033[36m%s%s\033[0m  %-16s %dm%02ds' \
    "$barra" "$vazio" "${st:-consultando…}" $(( (SECONDS-inicio)/60 )) $(( (SECONDS-inicio)%60 )) >&2
  sleep 10
done
printf '\r%*s\r' 70 '' >&2
[ "$ok" = 1 ] || die "It wasn't ready within 10 minutes. See supabase.com/dashboard/project/$REF"
c_grn "✓ banco no ar (levou $(( (SECONDS-inicio)/60 ))m$(( (SECONDS-inicio)%60 ))s)"

# ── 5. Chaves ───────────────────────────────────────────────────────────────
step "Fetching the API keys"
keys="$(api GET "/projects/$REF/api-keys")"
# `|| true` on both: without it, unexpected API response kills the script in the
# attribution and the bass line — which prints the raw response and
# explains what happened — never plays. The reading of the key itself is
# `chave_api()`, insensitive to the order of the JSON fields (see its header).
ANON="$(chave_api "$keys" anon publishable || true)"
SERVICE="$(chave_api "$keys" service_role secret || true)"
[ -n "$ANON" ] && [ -n "$SERVICE" ] || { printf '%s\n' "$keys" >&2; die "I couldn't read anon/service_role."; }
c_grn "✓ anon e service_role obtidas"

# ── 6. Discover the POOLER host — testing, not guessing ────────────────
# The host is `aws-<N>-<regiao>.pooler.supabase.com`, and this <N> VARIES by project
# (0, 1, …). Building blindly makes mistakes, and the error is precisely what hinders
# the installer the most: the Direct connection (`db.<ref>.supabase.co`) only exists
# on IPv6 and never connects from a VPS IPv4, but fails with a generic network message.
#
# So: assemble the candidates and TEST each one with a real
# connection, via the same postgres:17-alpine that install.sh
# already uses to apply the schema. The answer remains — no kicking.
step "Finding the pooler host (testing a real connection)"
DB_URL=""
for n in 0 1 2; do
  cand="postgresql://postgres.${REF}:${DB_PASS}@aws-${n}-${REGION}.pooler.supabase.com:5432/postgres"
  if docker run --rm postgres:17-alpine psql "$cand" -c 'select 1' >/dev/null 2>&1; then
    DB_URL="$cand"; c_grn "✓ pooler: aws-${n}-${REGION}"; break
  fi
done
[ -n "$DB_URL" ] || die "No pooler host responded. Get the Session pooler one in Settings > Database."

# ── 7. Exit ──────────────────────────────── ────────────────────────────────
printf '\n' >&2
moldura "Projeto Supabase pronto"
# The summary is MASKED: whoever installs it usually sends a print asking for help,
# and an entire service_role in a screenshot is full access to the database, without RLS.
printf '  %-14s %s\n' "Projeto"  "$PROJECT_NAME ($REF)" >&2
printf '  %-14s %s\n' "Região"   "$REGION" >&2
printf '  %-14s %s\n' "URL"      "https://$REF.supabase.co" >&2
printf '  %-14s %s\n' "anon"     "$(mascara "$ANON")" >&2
printf '  %-14s %s\n' "service"  "$(mascara "$SERVICE")" >&2
printf '  %-14s %s\n' "banco"    "$(mascara "$DB_PASS") @ $(sed 's|.*@||; s|:5432.*||' <<<"$DB_URL")" >&2
printf '\n' >&2
c_ylw "  ⚠ The database password CAN'T be recovered through the API later. Keep it now."
c_dim "     Local copy at $ARQ_SENHA (chmod 600) — delete it after pasting into .env."
c_dim "     Dashboard: https://supabase.com/dashboard/project/$REF"
printf '\n' >&2
c_grn "  Paste the 4 lines below into your .env (or redirect: >> .env)"
printf '\n' >&2

# clean stdout: only the 4 lines, for `bash supabase-provision.sh ...
# >> .env` to work. All of the above visuals went to stderr on purpose.
printf "NEXT_PUBLIC_SUPABASE_URL='https://%s.supabase.co'\n" "$REF"
printf "NEXT_PUBLIC_SUPABASE_ANON_KEY='%s'\n" "$ANON"
printf "SUPABASE_SERVICE_ROLE_KEY='%s'\n" "$SERVICE"
printf "SUPABASE_DB_URL='%s'\n" "$DB_URL"
