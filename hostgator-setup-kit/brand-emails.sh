#!/usr/bin/env bash
#
# Access the ACCESS emails (create account and recover password) with
# the installation brand — subject, body, button color — and configure
# Site URL / Redirect URLs, which are a prerequisite for the link to work.
#
#   bash brand-emails.sh                      # reads ../.env and starts services
#   bash brand-emails.sh --render-em /tmp/x   # renders only; starts nothing
#
# ── WHY IS THIS A SCRIPT, AND NOT A FUNCTION OF THE APP ───────────────────────
#
# These two emails are rendered by GoTrue, a THIRD PROCESS that runs
# on the Supabase infrastructure. None of our TypeScript executes
# there: there is no `marcaDaSaida()` to call, there is no resolver
# to plug. The only channel is text pushed by API. That's why the
# deliverable artifact is not HTML — it's the mechanism that uploads it.
#
# And it matters more than other emails: the account
# confirmation email is the FIRST artifact that any reseller user
# receives. Without this script, it arrives saying "Confirm Your
# Signup" in English, in the standard Supabase model, without any branding.
#
# ── WHAT WAS MEASURED (2026-08-14) ───────────────────── ─────────────────────
#
# `app/auth/confirm/route.ts`'s comment stated that editing the email
# body requires custom SMTP. Measured against the actual Management API:
#
#   PATCH /v1/projects/{ref}/config/auth
#     {"mailer_templates_confirmation_content": …} → HTTP 200 in a
#     project with `smtp_host: null` → Next GET returns the content BYTE A BYTE
#
# In other words: the body of the email is editable without its own SMTP. What SMTP
# itself resolves is the VOLUME (the built-in sender of Supabase has a low limit).
#
# Also measured: project paused responds `400 {"message":"Project is
# paused."}`. That's why the REREADING step below isn't zeal — it's
# the difference between "subiu" and "a API respondeu alguma
# coisa". A script that relies on 2xx reports success on a paused project.
#
# ── NEVER TAKE DOWN THOSE WHO CALL YOU ────────────────────── ───────────────────────
#
# `install.sh` and `update.sh` call this script. Lack of token,
# own Supabase (without Management API), project paused,
# network down: everything prints what to do and comes out 0. An
# installation cannot die because the welcome email was in English.
#
# Dependencies: the same as the kit (bash + curl + awk). No jq, no python.

set -uo pipefail

KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
PROJ_DIR="$(cd "$KIT_DIR/.." && pwd)"
API="https://api.supabase.com/v1"

# shellcheck source=_common.sh
. "$KIT_DIR/_common.sh"

# Empty until the end of the loop: thus `--projeto` and
# `--env` do not depend on the order in which they are passed.
ENV_FILE=""
RENDER_EM=""
while [ $# -gt 0 ]; do
  case "$1" in
    --render-em) RENDER_EM="${2:-}"; shift 2 || shift;;
    --env)       ENV_FILE="${2:-}";  shift 2 || shift;;
    # `install.sh` could have been called OUTSIDE the repository (it clones and
    # enters), and then `KIT_DIR/..` is not the root of the project — neither
    # `.env` nor `supabase/templates/` would be there. Those who know where the
    # project is are the ones who call; Therefore, the origin is a parameter, not a guess.
    --projeto)   PROJ_DIR="${2:-}"; shift 2 || shift;;
    -h|--help)   printf '%s\n' 'Apply branded sign-up and password reset emails.' \
                   'Usage: bash brand-emails.sh [--env FILE] [--projeto DIR] [--render-em DIR]' \
                   'Use --render-em to render the templates without uploading them.'; exit 0;;
    *)           c_ylw "unknown option: $1"; exit 0;;
  esac
done
[ -n "$ENV_FILE" ] || ENV_FILE="$PROJ_DIR/.env"

# Comes out successful after teaching the manual step. That's the contract
# of this script: it informs, it doesn't interrupt. The pending issue is
# displayed in FILE, when the caller requests it. Without this, the warning
# dies in the middle of a log of 10 minutes and the installation ends with a
# green screen of "concluído" — and the owner only discovers that the
# password reset points to localhost when someone tries to use it. (issue #431/#426)
#
# Separated from `instrua_e_saia` because not every pending issue ends the script:
# the e-mails step has a PARTIAL outcome — the models go up and the Website URL does
# not — and there it is necessary to write down without aborting what will still work.
anota_pendencia() {
  [ -n "${PENDENCIA_ARQUIVO:-}" ] || return 0
  printf '%s\n' "$1" > "$PENDENCIA_ARQUIVO" 2>/dev/null || true
}

instrua_e_saia() {
  anota_pendencia "$1"
  printf '\n' >&2
  c_ylw "⚠ $1"
  printf '\n' >&2
  # The manual step DEPENDS ON TOPOLOGY — "no painel do Supabase" only
  # applies in the cloud. Use the SAME criterion as `aviso_do_site_url`
  # (_common.sh:585): `SINGLE_SERVER=1` means the kit's Supabase;
  # `NEXT_PUBLIC_SUPABASE_URL` matching `*.supabase.co` (or empty, topology
  # unknown) means cloud; another URL means self-hosted Supabase. Without this
  # distinction, VPS users were sent to a cloud dashboard where their project did not
  # exist, never seeing the correct path (Supabase's `.env`, or the kit's `update.sh`).
  local topologia
  if [ "${SINGLE_SERVER:-0}" = "1" ]; then
    topologia="kit"
  else
    case "${NEXT_PUBLIC_SUPABASE_URL:-}" in
      https://*.supabase.co*|"") topologia="nuvem";;
      *) topologia="proprio";;
    esac
  fi
  case "$topologia" in
  kit)
    # The Supabase is that of the kit: the templates live in GoTrue of this VPS
    # (recorded by `gravar_modelos_do_gotrue`, _common.sh — #2109) and the
    # Site URL comes from `.env` of Supabase. There is no cloud dashboard to open.
    local dir_sb
    dir_sb="$(PROJECT_DIR="$PROJ_DIR" dir_do_supabase)"
    c_dim "  This Supabase is the kit's (on the VPS) — the path is the kit's, not a dashboard:"
    c_dim "    bash hostgator-setup-kit/update.sh   # grava os moldes no GoTrue e reinicia o auth"
    c_dim "    Site URL / Redirect URLs, no .env do Supabase desta VPS (${dir_sb}/.env):"
    c_dim "         SITE_URL:                 ${APP_URL:-https://SEU_DOMINIO}"
    c_dim "         ADDITIONAL_REDIRECT_URLS: ${APP_URL:-https://SEU_DOMINIO}/auth/confirm"
    c_dim "    (when changing .env, recreate auth; a restart doesn't reread .env: cd ${dir_sb} && docker compose up -d --no-deps auth)"
    ;;
  proprio)
    # Supabase himself OUTSIDE the kit: there is also no cloud panel
    # — the check is on HIS `.env` (same text as aviso_do_site_url).
    c_dim "  Your Supabase is your own (not the cloud) — the path is ITS .env:"
    c_dim "    Site URL / Redirect URLs:"
    c_dim "         SITE_URL:                 ${APP_URL:-https://SEU_DOMINIO}"
    c_dim "         ADDITIONAL_REDIRECT_URLS: ${APP_URL:-https://SEU_DOMINIO}/auth/confirm"
    c_dim "    ao mudar, recrie o auth dele: docker compose up -d auth (na pasta do Supabase)"
    c_dim "    Templates: point GOTRUE_MAILER_TEMPLATES_* to the app's route, which resolves the branding from the database."
    ;;
  *)
    c_dim "  To do it by hand, in the Supabase dashboard:"
    c_dim "    1. Authentication → URL Configuration"
    c_dim "         Site URL:      ${APP_URL:-https://SEU_DOMINIO}"
    c_dim "         Redirect URLs: ${APP_URL:-https://SEU_DOMINIO}/auth/confirm"
    c_dim "    2. Authentication → Email Templates → Confirm signup / Reset password"
    c_dim "         <a href=\"{{ .RedirectTo }}&token_hash={{ .TokenHash }}\">Confirmar</a>"
    c_dim "         ⚠ the separator is & — a ? here breaks the link (it becomes ?type=x?token_hash=y)"
    ;;
  esac
  printf '\n' >&2
  exit 0
}

# ── 1. The tag, read from the .env of the installation ─────────────────────────────────
[ -f "$ENV_FILE" ] && load_env "$ENV_FILE"

APP_NOME="${APP_NAME:-}"
[ -n "${APP_NOME//[[:space:]]/}" ] || APP_NOME="DeskcommCRM"
APP_URL="${NEXT_PUBLIC_APP_URL:-}"

# `#506d48` is the product's light theme accent (ramp grade 600 at
# lib/branding/regua-do-produto.ts) — the same floor that
# `lib/branding/saida.ts` uses in emails. It's not a color invented here.
#
# The color comes from `.env`, and from 2026-08-14 the `install.sh` ASKS and
# writes `APP_ACCENT_HEX` (field in `FIELDS`, validated by `v_hex`, written by
# `envq` of the `} > .env` block). Before that, he did not record the key — measured
# in `c8fc877d`: `grep -c APP_ACCENT_HEX install.sh` → 0 —, and the consequence was
# not theoretical: the dealer put his name on the installation and received the GREEN
# PRODUCT in the first email that his customer opened, in ~100% of the installations.
#
# ⚠️ LIMIT THAT REMAINS: whoever changes the color LATER, via the
# `/admin/marca` screen, will NOT see the access emails follow — they
# are static text within GoTrue and only change when this script runs
# again. What the interview fixes is the starting point (the color of
# the installation comes out right); the subsequent lag remains standing.
#
# This delay is INHERENT in the mechanism, not this choice of source:
# GoTrue stores the text of the email, not a reference to our resolver.
# Replacing `.env` with the database as origin would change WHICH old value
# is recorded, not the fact that it remains. Whoever works here waiting for
# "ler do banco resolve" needs to know this before writing the first line.
ACCENT="${APP_ACCENT_HEX:-}"
case "$ACCENT" in
  \#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]) ;;
  *) ACCENT="#506d48";;
esac

# The front of the button: black or white, based on the relative luminance of the background color.
#
# This DUPLICATES the decision in `melhorFrenteSobre`
# (lib/branding/contraste.ts) deliberately: bash cannot import
# TypeScript, and the alternative would hardcode `#ffffff`. That is the
# concrete defect: a reseller's yellow brand produces unreadable white
# text on yellow in the FIRST email their customer receives. Both
# implementations make the same binary decision; they can differ only within
# a narrow interval around the threshold, where both choices remain legible.
frente_sobre() {
  local hex="${1#\#}"
  # `index()` in a table, NOT `strtonum("0x..")`: strtonum is an
  # extension of gawk. VPS Ubuntu has mawk as `awk` by default and macOS
  # has BSD's awk — neither does strtonum exist, and the error ("calling
  # undefined function") would take down the function on the client and not here.
  awk -v h="$hex" '
    function hexv(c) { return index("0123456789abcdef", tolower(c)) - 1 }
    function par(s)  { return hexv(substr(s,1,1))*16 + hexv(substr(s,2,1)) }
    BEGIN{
      r=par(substr(h,1,2)); g=par(substr(h,3,2)); b=par(substr(h,5,2));
      # Luminância perceptual (Rec. 601). Suficiente para escolher entre preto e
      # branco; não é o cálculo WCAG completo, e o comentário acima diz por quê.
      y=(0.299*r + 0.587*g + 0.114*b)/255;
      print (y > 0.6 ? "#171f15" : "#ffffff");
    }'
}
ACCENT_FG="$(frente_sobre "$ACCENT")"

# ── 2. Render the models ──────────────────────── ────────────────────────
MARCADOR="marca-emails $(date +%s)"

# LITERAL replacement, not `sed s|…|…|`. The brand name is text that
# the operator types: "Vendas & Cia" would make the `&` on the right
# side of a `sed` count as "o trecho casado" and the email would say
# "Vendas __APP_NAME__ Cia". `|`, `\` and `/` in name have similar
# damage families. `index`/`substr` do not interpret any characters.
trocar() {  # trocar <key> <value> (text on stdin, result on stdout)
  awk -v k="$1" -v v="$2" '{
    out=""; s=$0;
    while ((p=index(s,k))>0) { out = out substr(s,1,p-1) v; s = substr(s,p+length(k)) }
    print out s
  }'
}

# The brand name is entered in HTML TEXT. Without escaping, a tag called
# `Loja <b>Top</b>` injects markup into the email body, and raw `&` is
# already invalid HTML. Only the body is escaped — the SUBJECT is email
# header, plain text, and `&amp;` there would literally appear in the inbox.
#
# Made with `trocar` (awk index/substr) and NOT `${s//&/&amp;}`: bash
# 5.2 went on to expand `&` on the right side of `${x//p/r}` for the stretch
# matched, as sed always did. Measured here: `Loja <b>Top</b> &
# Cia` came out as `Loja <lt;b>gt;Top...` — the `&` of `&lt;`
# became `<` itself. Escaping with `\&` would fix it in 5.2 and
# break it in bash 4 on an old VPS, which is exactly the kit's audience.
escapar_html() {
  printf '%s' "$1" \
    | trocar '&' '&amp;' \
    | trocar '<' '&lt;' \
    | trocar '>' '&gt;' \
    | trocar '"' '&quot;'
}

# Remove the maintenance comment block from the top of the model — it talks
# about the placeholder, `--render-em` and why `&`, all addressed to whoever
# edits the repository. Pushing this into every reseller's customer's email
# would be leaking an internal note (and the text of the comment itself would
# come out with the placeholders already replaced, which is even more confusing).
sem_nota_interna() {
  awk 'BEGIN{ pulando=0 }
       NR==1 && $0 ~ /^[[:space:]]*<!--/ { pulando=1 }
       pulando==1 { if ($0 ~ /-->/) { pulando=0 }; next }
       { print }'
}

renderizar() {  # renderizar <file>
  local arq="$1"
  [ -f "$arq" ] || return 1
  # The marker is the PROOF of rereading (step 6): pure ASCII and
  # without `<`, `>` or `&` in the text that will be searched, because the
  # JSON that the API returns escapes these three (`<`, `>`, `&`) and a
  # grep for the original would fail in content that was uploaded perfectly.
  printf '<!-- %s -->\n' "$MARCADOR"
  sem_nota_interna < "$arq" \
    | trocar "__APP_NAME__" "$(escapar_html "$APP_NOME")" \
    | trocar "__ACCENT_FG__" "$ACCENT_FG" \
    | trocar "__ACCENT__" "$ACCENT"
}

HTML_CONFIRM="$(renderizar "$PROJ_DIR/supabase/templates/confirmation.html")" || instrua_e_saia "I didn't find supabase/templates/ — run it from inside the repository."
HTML_RECOVERY="$(renderizar "$PROJ_DIR/supabase/templates/recovery.html")" || instrua_e_saia "I didn't find supabase/templates/ — run it from inside the repository."

if [ -n "$RENDER_EM" ]; then
  # Render the models with the .env tag and stop here.
  #
  # ATTENTION -- THIS IS NOT THE SELF-HOSTED WAY. `GOTRUE_MAILER_TEMPLATES_*`
  # DOES NOT accept file paths: anything that does not start with `http` or
  # GoTrue pastes at the end of SITE_URL and searches for HTTP (supabase/auth
  # v2.196.0, internal/mailer/templatemailer/template.go:456). Pointing to a file does
  # it fetches `https://SEU_DOMINIO/caminho/do/arquivo`, receives the login screen
  # and email THIS -- measured in
  # 2026-09-09, and Gmail marked it as phishing.
  #
  # Those who run self-hosted point to the APP ROUTE (see
  # below). This branch is used to inspect the HTML first, or for
  # those who prefer to serve it on their own via their own HTTP path.
  mkdir -p "$RENDER_EM" || instrua_e_saia "I couldn't write to $RENDER_EM"
  printf '%s\n' "$HTML_CONFIRM"  > "$RENDER_EM/confirmation.html"
  printf '%s\n' "$HTML_RECOVERY" > "$RENDER_EM/recovery.html"
  c_grn "✓ modelos renderizados em $RENDER_EM (marca: $APP_NOME, accent: $ACCENT)"
  c_dim "  This is only the rendered HTML -- do NOT point GOTRUE_MAILER_TEMPLATES_* to these files."
  c_dim "  On your own Supabase, point to the app's route, which resolves the branding from the DATABASE:"
  # On a single-server, auth reaches the app via the private network, not
  # via the public domain (#2587) -- and update.sh is the one who records it.
  if [ "${SINGLE_SERVER:-0}" = "1" ]; then
    c_dim "    GOTRUE_MAILER_TEMPLATES_CONFIRMATION=${BASE_INTERNA_DO_APP:-http://app:3000}/email-templates/confirmation"
    c_dim "    GOTRUE_MAILER_TEMPLATES_RECOVERY=${BASE_INTERNA_DO_APP:-http://app:3000}/email-templates/recovery"
  else
    c_dim "    GOTRUE_MAILER_TEMPLATES_CONFIRMATION=${NEXT_PUBLIC_APP_URL:-https://SEU_DOMINIO}/email-templates/confirmation"
    c_dim "    GOTRUE_MAILER_TEMPLATES_RECOVERY=${NEXT_PUBLIC_APP_URL:-https://SEU_DOMINIO}/email-templates/recovery"
  fi
  exit 0
fi

# ── 3. Can you go up? ─────────────────────────── ───────────────────────────
# TOPOLOGY comes before the token. The token (`sbp_...`) is from NUVEM’s
# Management API; Asking for it first would send whoever has Supabase on
# their own VPS to look for a key from another account, for a step that
# doesn't exist there (measured in a single-server installation in 2026-10-07).
#
# Single-server: Supabase is from the kit, and install-single-server.sh
# / update.sh records the patterns directly on GoTrue
# (gravar_modelos_do_gotrue, _common.sh — #2109). Here we just check that they are there.
if [ "${SINGLE_SERVER:-0}" = "1" ]; then
  env_sb="$(PROJECT_DIR="$PROJ_DIR" dir_do_supabase)/.env"
  if [ -n "$(valor_do_env "$env_sb" GOTRUE_MAILER_TEMPLATES_CONFIRMATION)" ] \
     && [ -n "$(valor_do_env "$env_sb" GOTRUE_MAILER_TEMPLATES_RECOVERY)" ]; then
    c_grn "✓ This VPS's Supabase: the access emails already use the app's templates (saved in GoTrue)."
  else
    anota_pendencia "this VPS's Supabase GoTrue doesn't point to the app's templates yet — run: bash hostgator-setup-kit/update.sh"
    c_ylw "⚠ this VPS's Supabase GoTrue doesn't point to the app's templates yet."
    c_dim "  Run: bash hostgator-setup-kit/update.sh  (it writes the templates and restarts auth)"
  fi
  exit 0
fi
# Supabase itself outside the kit: without the cloud URL, the token is
# useless — the step below (empty REF) teaches the GoTrue env. Empty URL
# continues asking for the token: there is no way to know the topology.
case "${NEXT_PUBLIC_SUPABASE_URL:-}" in
  https://*.supabase.co*|"")
    [ -n "${SUPABASE_ACCESS_TOKEN:-}" ] || instrua_e_saia \
      "SUPABASE_ACCESS_TOKEN is missing. The script cannot configure access emails automatically.
    Get a token at https://supabase.com/dashboard/account/tokens, run
    \`export SUPABASE_ACCESS_TOKEN=sbp_...\`, then run this script again."
    ;;
esac

# The project ref comes from the URL: https://<ref>.supabase.co. Supabase OWN
# (self-hosted) does not have any Management API — and
# in this case the step is via GoTrue env, not via API.
REF=""
case "${NEXT_PUBLIC_SUPABASE_URL:-}" in
  https://*.supabase.co*) REF="${NEXT_PUBLIC_SUPABASE_URL#https://}"; REF="${REF%%.supabase.co*}";;
esac
[ -n "$REF" ] || instrua_e_saia \
  "NEXT_PUBLIC_SUPABASE_URL is not a Supabase cloud project (${NEXT_PUBLIC_SUPABASE_URL:-empty}).
    Self-hosted Supabase has no Management API. Point GoTrue to these app routes,
    which serve the templates with the branding from the database:
      GOTRUE_MAILER_TEMPLATES_CONFIRMATION=${NEXT_PUBLIC_APP_URL:-https://SEU_DOMINIO}/email-templates/confirmation
      GOTRUE_MAILER_TEMPLATES_RECOVERY=${NEXT_PUBLIC_APP_URL:-https://SEU_DOMINIO}/email-templates/recovery
    Use HTTP(S) URLs. GoTrue appends file paths to SITE_URL and fetches them,
    which can send the login page in the email instead."

api() {  # api <method> <path> [body]
  local method="$1" path="$2" body="${3:-}"
  if [ -n "$body" ]; then
    curl -sS -X "$method" "$API$path" \
      -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
      -H "Content-Type: application/json" -d "$body"
  else
    curl -sS -X "$method" "$API$path" -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN"
  fi
}

# Same flat extractor as supabase-provision.sh:123, and for the same reason — the
# kit promises to depend only on bash+curl. `|| true` keeps error message
# REACHABLE: Missing field would cause grep to exit 1 and, with
# pipefail, drop the assignment before the line that explains the problem.
json_str() { grep -o "\"$2\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" <<<"$1" | head -1 | sed 's/.*"\([^"]*\)"$/\1/' || true; }

# Escapes a string into JSON. Accent or `&` cannot be escaped: JSON accepts raw
# UTF-8, and what needs to be escaped are slash, quotation marks, tab and line break.
json_escape() {
  awk 'BEGIN{ORS=""}
       { gsub(/\\/,"\\\\"); gsub(/"/,"\\\""); gsub(/\t/,"\\t"); gsub(/\r/,"");
         printf "%s%s", (NR>1 ? "\\n" : ""), $0 }' <<<"$1"
}

step "Configuring sign-up and password reset emails (brand: $APP_NOME)"

atual="$(api GET "/projects/$REF/config/auth")"
case "$atual" in
  *'"message"'*) instrua_e_saia "a API do Supabase recusou a leitura: $(json_str "$atual" message)";;
esac

# ── 4. Website URL and Redirect URLs: add, never replace ─────────────
#
# Overwriting the list would delete domains that the operator added (staging,
# old app, cell phone deep link) and the symptom would be "o login parou de
# voltar" — far from here and with no obvious relationship with "eu mexi nos e-mails".
SITE_ATUAL="$(json_str "$atual" site_url)"
ALLOW_ATUAL="$(json_str "$atual" uri_allow_list)"

SITE_NOVO="$SITE_ATUAL"
if [ -n "$APP_URL" ]; then
  # It only changes when it is empty or in the new project default of
  # Supabase. A Site URL that the operator chose is left as is — with warning.
  case "$SITE_ATUAL" in
    ""|"http://localhost:3000"|"http://localhost:3000/") SITE_NOVO="$APP_URL";;
    *)
      if [ "${SITE_ATUAL%/}" != "${APP_URL%/}" ]; then
        c_ylw "  • Site URL is already at $SITE_ATUAL (I left it as it is; the app uses $APP_URL)"
      fi;;
  esac
fi

ALLOW_NOVO="$ALLOW_ATUAL"
if [ -n "$APP_URL" ]; then
  for entrada in "${APP_URL%/}/auth/confirm" "${APP_URL%/}/**"; do
    case ",$ALLOW_NOVO," in
      *",$entrada,"*) ;;
      *) [ -n "$ALLOW_NOVO" ] && ALLOW_NOVO="$ALLOW_NOVO,$entrada" || ALLOW_NOVO="$entrada";;
    esac
  done
fi

# ── 5. Sobe ────────────────────────────────────────────────────────────────
corpo="{
  \"mailer_subjects_confirmation\": \"$(json_escape "Confirm your email — $APP_NOME")\",
  \"mailer_subjects_recovery\": \"$(json_escape "Reset your password — $APP_NOME")\",
  \"mailer_templates_confirmation_content\": \"$(json_escape "$HTML_CONFIRM")\",
  \"mailer_templates_recovery_content\": \"$(json_escape "$HTML_RECOVERY")\",
  \"site_url\": \"$(json_escape "$SITE_NOVO")\",
  \"uri_allow_list\": \"$(json_escape "$ALLOW_NOVO")\"
}"

resposta="$(api PATCH "/projects/$REF/config/auth" "$corpo")"

# ── 6. RE-READING — the only proof that counts
#
# Don't trust 2xx. Measured: paused project returns 400 with
# {"message":"Project is paused."} and a script that only looks at the output code
# from curl would report success. And the worst failure mode is the
# opposite — API that ACCEPTS and IGNORE — which no status code reports.
depois="$(api GET "/projects/$REF/config/auth")"
if grep -qF "$MARCADOR" <<<"$depois"; then
  c_grn "✓ e-mails de acesso configurados e CONFERIDOS (reli o que gravei)"
  c_dim "    subject:  Confirm your email — $APP_NOME"
  c_dim "    button:   $ACCENT on text $ACCENT_FG"
  [ "$SITE_NOVO" = "$SITE_ATUAL" ] || c_dim "    site url: $SITE_NOVO"
  [ "$ALLOW_NOVO" = "$ALLOW_ATUAL" ] || c_dim "    redirect: $ALLOW_NOVO"

  # THE MARKER proves the MODELS, and that's it. What makes the email link
  # go somewhere is `site_url` — another field, from the same PATCH, that may
  # not have caught on. Declaring success by rereading just the marker is the
  # same class of error that this script's header warns against ("API que
  # ACEITA e IGNORA"), applied half a field later. And the outcome was worse
  # than an error: ✓ green, exit 0, no pending issues written — the final
  # installation screen remained MUTE and the emails continued pointing elsewhere.
  #
  # Two paths get here, and the remedy is the same: (a) the API accepted and
  # ignored; (b) step 4 above purposefully preserved a Site URL that the
  # operator chose. In both, this is the observed fact, and it is this that is noted.
  SITE_DEPOIS="$(json_str "$depois" site_url)"
  if [ -n "$APP_URL" ] && [ "${SITE_DEPOIS%/}" != "${APP_URL%/}" ]; then
    c_ylw "  ⚠ the project's Site URL is at '${SITE_DEPOIS:-empty}', not at $APP_URL"
    c_ylw "    — the templates went up, but the emails' LINK still doesn't lead to this app."
    anota_pendencia "o Site URL do projeto Supabase está em '${SITE_DEPOIS:-vazio}', e este app roda em $APP_URL.
    Os modelos de e-mail subiram; o que falta é o endereço para onde o link leva.
    (Se o valor atual é um domínio SEU, escolhido de propósito, eu não o
    sobrescrevo — trocar exige a sua decisão.)"
  fi
  exit 0
fi

motivo="$(json_str "$resposta" message)"
[ -n "$motivo" ] || motivo="$(json_str "$depois" message)"
instrua_e_saia "os e-mails de acesso NÃO foram configurados${motivo:+ — $motivo}.
    Reli a configuração depois de gravar e o conteúdo que mandei não estava lá.
    A instalação continua funcionando; só os e-mails ficam no modelo padrão."
