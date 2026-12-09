#!/usr/bin/env bash
#
# Test the install.sh validators — the guards that prevent someone from
# advancing the installation with the wrong data. Only cases that DO NOT depend
# on the network: format, key role, cross-project, Direct-connection and
# unencrypted password. The online checks (curl/psql) are tested in the actual installation.
#
#   bash hostgator-setup-kit/test-validators.sh
#
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
# An inherited GIT_DIR (suite run from within a hook or a `rebase
# --exec`) overrides all `cd`/`git -C` from the disposable repositories
# below, and the writing ends up in the repository of whoever runs it.
# Zeroing the local git environment is git's own canonical idiom for this.
unset $(git rev-parse --local-env-vars)

# The _common.sh comes first because it is where `nome_do_projeto_compose`,
# `veredito_rede_do_proxy` and `garantir_rede_do_proxy` come from — the install.sh
# and update.sh share these three, and the suite exercises all three in one place.
. ./_common.sh

# Reads ONE key from the .env by the kit's `load_env`, not by format grep.
#
# The three packaging loops below matched the LINE
# (`^CHAVE='?valor'?$`), which tied the assertion to the encoding of `.env`
# — and broke when `envq` started writing double quotes for Docker Compose
# to accept apostrophe (`Sant'Ana`). Comparing VALUE instead of TEXT makes
# the test immune to encoding, which is precisely what it never wanted to
# test. `load_env` runs in subshell: does not leak variable to the next case.
valor_no_env() {
  ( load_env "$1" >/dev/null 2>&1; eval "printf '%s' \"\${$2:-}\"" )
}

INSTALL_SH_LIB=1 . ./install.sh
set +e   # the two call `set -e`; here we wait for validators to fail on purpose

fail=0

# ── AI KEYS sandbox: the environment of the user is a SECOND source that the
# install.sh reads — this case installs WITHOUT a key (issue #1570)
# ──────────────── `pendencia_da_ia` (install.sh:2012) decides the final
# warning by reading AI_GATEWAY_API_KEY and the provider key DIRECTLY
# FROM THE ENVIRONMENT, not only .env. The "instalar SEM chave de IA" case
# cleared only .env (grep -v below), allowing the runner's environment to
# decide the outcome. Measured on 24/09/2026: with AI_GATEWAY_API_KEY
# exported, the suite fails with the SAME message as run 35948236372 — `✗
# a tela final não avisa que a IA ainda não atende`, 1 of 1 — because
# installation writes the inherited key back to .env (`envq
# AI_GATEWAY_API_KEY`, install.sh:1702), and no assertion here checks the
# gateway. The other three names contaminate EARLIER: ANTHROPIC_API_KEY → 2
# failures (provider + `veio com valor`), OPENAI_API_KEY → 2,
# OPENROUTER_API_KEY → 3 (contaminates AI_PROVIDER during the interview).
# Clearing all four here makes EVERY case start without a key; each case
# selects its keys through the .env it writes — the same isolation as
# `SUPABASE_ACCESS_TOKEN=` on each call below. CI does not export an AI key (env:
# only VERIFY_INICIO and PNPM_HOME), and the same SHA passed on rerun: this
# isolates the suite from terminal keys, but is NOT the cause of #1570's intermittent
# failure. The measured cause is the assertions' pipe. With `set -o pipefail` (top of the
# file), `printf '%s' "$saida" | grep -q X` fails when `grep -q` finds the
# sentence and exits BEFORE `printf` finishes writing: `printf` takes
# SIGPIPE (status 141), pipefail makes the entire pipeline fail, and `!`
# reads this as "a frase não está lá". Measured in 02/10/2026
# (ubuntu:24.04, bash 5.2, 1 CPU), over the REAL OUTPUT in this case: low
# and variable rates through the pipe (from 1 to 6 in 6000, according to
# the assertion), always with status 141/0, and zero in 6000 with here-string.
# Therefore, every assertion `grep -q` in this file reads the variable by `<<<"$var"`
# — without a pipe, there is no one to take SIGPIPE. Don't go back to `printf | grep -q`.
export ANTHROPIC_API_KEY= OPENAI_API_KEY= OPENROUTER_API_KEY= AI_GATEWAY_API_KEY=

# ── Sandbox: the suite can NOT write to the crontab of the machine of the person running it ──
# It's not a hypothesis: the tests ALREADY littered the maintainer's
# crontab with 10 orphan lines — one of them a `curl` with Bearer hitting
# an example domain every minute, pointing to a temporary directory that the
# suite itself deletes. From now on, the `crontab` that the tests see is a
# double that records at CRONTAB_SANDBOX; the check at the end of the file
# compares the REAL crontab before with the one after and fails if it changed.
SUITE_TMP="$(mktemp -d)"
trap 'rm -rf "$SUITE_TMP"' EXIT
CRONTAB_SANDBOX="$SUITE_TMP/crontab-dubles.txt"      # what the tests wrote
CRONTAB_REAL_ANTES="$SUITE_TMP/crontab-real-antes.txt"
CRONTAB_REAL_DEPOIS="$SUITE_TMP/crontab-real-depois.txt"
# Without crontab on the machine, `crontab -l` leaves 1 and the file is empty —
# the same state as "usuário sem crontab". The distinction does not matter for the
# comparison; what matters is that it is done with the SAME command at both ends.
crontab -l >"$CRONTAB_REAL_ANTES" 2>/dev/null || : >"$CRONTAB_REAL_ANTES"

# dublar_uname_amd64 <sandbox bin directory>
#
# The scenarios below measure the installer, not the processor
# running the suite. We set the environment to x86_64 so that the
# fixtures and image values in these cases remain deterministic; the
# acceptance of ARM64 has its own proof in
# tests/shell/arquitetura-kit.test.sh. Only `uname -m` is dubbed; any other use goes to the real `uname`.
UNAME_REAL="$(command -v uname)"
dublar_uname_amd64() {
  cat > "$1/uname" <<STUB
#!/usr/bin/env bash
[ "\$*" = "-m" ] && { printf 'x86_64\n'; exit 0; }
exec "$UNAME_REAL" "\$@"
STUB
  chmod +x "$1/uname"
}
# ok <description> <pass|reject> <validator> <value> [expected excerpt in message]
#
# The expected section is no frills: without it the test passes by chance. Proven —
# when removing the guard from the Direct connection, the URL went to psql and was
# rejected due to *connection failure*, with the test still green. Rejection only
# counts when it's for the right reason, and it's the message that tells the person why.
ok() {
  local desc="$1" expect="$2" fn="$3" val="${4-}" want="${5-}"
  local out rc
  if out="$("$fn" "$val" 2>&1)"; then rc=0; else rc=$?; fi
  if [ "$expect" = pass ]; then
    if [ $rc -eq 0 ]; then printf '  ✓ %s\n' "$desc"
    else printf '  ✗ %s  (esperava aceitar, rejeitou: %s)\n' "$desc" "$(printf '%s' "$out" | head -1)"; fail=1; fi
    return
  fi
  if [ $rc -eq 0 ]; then
    printf '  ✗ %s  (esperava rejeitar, aceitou)\n' "$desc"; fail=1; return
  fi
  if [ -n "$want" ] && ! grep -qi -- "$want" <<<"$out"; then
    printf '  ✗ %s  (rejeitou, mas pelo motivo errado)\n     esperava falar de: %s\n     disse: %s\n' \
      "$desc" "$want" "$(printf '%s' "$out" | head -1)"; fail=1; return
  fi
  printf '  ✓ %s\n' "$desc"
}

# A anon/service_role e a db_url comparam contra o projeto declarado.
NEXT_PUBLIC_SUPABASE_URL="https://abcdefghijklmnop.supabase.co"

# Fake JWT: header.payload.assinatura, payload with role and ref.
mkjwt() {
  local payload; payload="$(printf '{"iss":"supabase","ref":"%s","role":"%s"}' "$2" "$1" \
    | base64 | tr -d '\n' | tr '+/' '-_' | tr -d '=')"
  printf 'eyJhbGciOiJIUzI1NiJ9.%s.assinatura' "$payload"
}

echo "domínio"
ok "aceita subdomínio"        pass   v_domain "crm.empresa.com.br"
ok "rejeita com https://"     reject v_domain "https://crm.empresa.com.br"  "without https"
ok "rejeita com caminho"      reject v_domain "crm.empresa.com.br/app"      "without a slash or path"
ok "rejeita sem ponto"        reject v_domain "localhost"                   "the dot is missing"

echo "e-mail"
ok "aceita e-mail válido"     pass   v_email "voce@empresa.com.br"
ok "rejeita sem @"            reject v_email "voce.empresa.com.br"          "Invalid email"

echo "URL do Supabase: a da nuvem E a de um Supabase próprio"
# The format gate required `.supabase.co` and killed anyone who runs Supabase
# self-hosted with the phrase "Ela termina em .supabase.co" — refusal of the RIGHT data,
# and with no output: there is nothing to type that passes. Now the format only requires
# https://, and the refusal message needs to teach BOTH cases, otherwise it
# recreates the same alley in prose.
#
# BORDER (the header of this file): here only the format `case` is measured.
# The call to /auth/v1/verify is dubbed, because attaching this suite to DNS is
# exchanging a test for an oracle. What that call actually proves — and what
# it DOESN'T prove — is actual installation measurement; view the triage report.
sburl_ok() {  # sburl_ok <description> <pass|reject> <url> [expected excerpt]...
  local desc="$1" expect="$2" url="$3" out rc want
  shift 3
  out="$(bash -c '
      INSTALL_SH_LIB=1 . ./install.sh
      set +e
      # Só o formato está sob teste: para o dublê, todo host é um GoTrue (o
      # JSON que /auth/v1/verify devolve sem parâmetros, como medido).
      curl() { printf '\''{"msg":"Verify requires a verification type"}\n400'\''; }
      v_supabase_url "$1"' _ "$url" 2>&1)"; rc=$?
  if [ "$expect" = pass ]; then
    if [ $rc -eq 0 ]; then printf '  ✓ %s\n' "$desc"
    else printf '  ✗ %s  (esperava aceitar, rejeitou: %s)\n' "$desc" "$(printf '%s' "$out" | head -1)"; fail=1; fi
    return
  fi
  if [ $rc -eq 0 ]; then printf '  ✗ %s  (esperava rejeitar, aceitou)\n' "$desc"; fail=1; return; fi
  for want in "$@"; do
    if ! grep -qi -- "$want" <<<"$out"; then
      printf '  ✗ %s  (rejeitou, mas a mensagem não fala de: %s)\n     disse: %s\n' \
        "$desc" "$want" "$(printf '%s' "$out" | head -1)"; fail=1; return
    fi
  done
  printf '  ✓ %s\n' "$desc"
}
sburl_ok "aceita a URL da nuvem"                pass   "https://abcdefghijklmnop.supabase.co"
# THIS is the case that didn't exist: Supabase itself, host that doesn't have .supabase.co.
sburl_ok "aceita Supabase próprio (self-hosted)" pass  "https://db-crm.exemplo.com.br"
sburl_ok "aceita host sem ponto (Supabase na rede interna)" pass "https://supabase-interno"
# Without https:// it is still a refusal — this is what breaks the curl below, and the
# The case of `.supabase.co` pasted without a diagram has its own, more specific message.
sburl_ok "rejeita .supabase.co colado sem esquema" reject "abcdefghijklmnop.supabase.co" "https://"
sburl_ok "rejeita http:// (sem TLS)"               reject "http://db-crm.exemplo.com.br" "https://"
# The message has to name BOTH worlds. A refusal that only talks about the
# cloud returns the self-hoster to the alley from which this correction took
# him — the defect would migrate from `case` to prose, where there is no ratchet.
sburl_ok "a recusa ensina o caso da NUVEM"         reject "meu-supabase" "supabase.co"
sburl_ok "a recusa ensina o caso do Supabase PRÓPRIO" reject "meu-supabase" "your server's address"

echo "URL do Supabase: quem responde tem de ser o GoTrue, não qualquer servidor"
# The validator accepted ANY HTTP code except 000. Measured
# on a Coolify VPS (PR 4, E7 Step 1): 127.0.0.1:8000 is the
# Coolify DASHBOARD and returns 302 — it would have passed as
# "o Supabase local". Port 8001 (Supabase's Envoy) is correct.
#
# The double reproduces what was MEASURED, without a key (the URL
# is asked before the keys, so the validator has no apikey to send):
#   - Self-hosted Envoy and cloud gateway: /auth/v1/health → 401 (the gateway
#     requires apikey; no one from GoTrue has responded yet); /auth/v1/verify is the
#     OPEN route (email link) and the person who responds is GoTrue: 400 with his JSON.
#   - Coolify on 8000: 302 with HTML redirection to /login, on everything.
#   - Any website: 200 with HTML.
# The double imitates `-o` and `-w` from the real curl, so as not to tie
# the test to the form of the call — only to what the server responds to.
gotrue_curl_duble() {
  curl() {
    local a prev="" url="" fmt="" so_codigo=0 body code
    for a; do
      case "$prev" in -w) fmt="$a";; -o) so_codigo=1;; esac
      case "$a" in http://*|https://*) url="$a";; esac
      prev="$a"
    done
    case "$url" in
      http://127.0.0.1:8001/auth/v1/verify*|https://*.supabase.co/auth/v1/verify*|https://db-crm.exemplo.com.br/auth/v1/verify*)
        body='{"code":400,"error_code":"validation_failed","msg":"Verify requires a verification type"}'; code=400;;
      http://127.0.0.1:8001/*|https://*.supabase.co/*|https://db-crm.exemplo.com.br/*)
        body='Unauthorized'; code=401;;
      https://api.exemplo.com.br/*)
        # Any API that returns JSON with "msg" and 200: the body
        # alone does not separate it from GoTrue; the code separates.
        body='{"ok":true,"msg":"pong"}'; code=200;;
      http://127.0.0.1:8000/*)
        body='<!DOCTYPE html><html><head><title>Redirecting to http://127.0.0.1:8000/login</title></head></html>'; code=302;;
      *)
        body='<!DOCTYPE html><html><body>Bem-vindo</body></html>'; code=200;;
    esac
    [ "$so_codigo" = 1 ] || printf '%s' "$body"
    [ -z "$fmt" ] || { fmt="${fmt//%\{http_code\}/$code}"; printf "$fmt"; }
    return 0
  }
}
gotrue_ok() {  # gotrue_ok <description> <pass|reject> <url> <single-server: 0|1> <internal url> [expected excerpt]...
  local desc="$1" expect="$2" url="$3" ss="$4" interna="$5" out rc want
  shift 5
  out="$(bash -c "
      INSTALL_SH_LIB=1 . ./install.sh
      set +e
      $(declare -f gotrue_curl_duble)
      gotrue_curl_duble
      SINGLE_SERVER=\"\$2\" SUPABASE_INTERNAL_URL=\"\$3\"
      v_supabase_url \"\$1\"" _ "$url" "$ss" "$interna" 2>&1)"; rc=$?
  if [ "$expect" = pass ]; then
    if [ $rc -eq 0 ]; then printf '  ✓ %s\n' "$desc"
    else printf '  ✗ %s  (esperava aceitar, rejeitou: %s)\n' "$desc" "$(printf '%s' "$out" | head -1)"; fail=1; fi
    return
  fi
  if [ $rc -eq 0 ]; then printf '  ✗ %s  (esperava rejeitar, aceitou)\n' "$desc"; fail=1; return; fi
  for want in "$@"; do
    if ! grep -qi -- "$want" <<<"$out"; then
      printf '  ✗ %s  (rejeitou, mas a mensagem não fala de: %s)\n     disse: %s\n' \
        "$desc" "$want" "$(printf '%s' "$out" | head -1)"; fail=1; return
    fi
  done
  printf '  ✓ %s\n' "$desc"
}
# The measured case: single-server pointing to the Coolify dashboard port.
gotrue_ok "single-server: painel do Coolify (302) é RECUSADO" reject \
  "https://crm.exemplo.com.br" 1 "http://127.0.0.1:8000" "it isn't Supabase" "127.0.0.1:8000"
# The right case of the same VPS: Envoy from Supabase on 8001.
gotrue_ok "single-server: o Envoy do Supabase (GoTrue) é ACEITO" pass \
  "https://crm.exemplo.com.br" 1 "http://127.0.0.1:8001"
# Without breaking the cloud: her gateway also leaves /auth/v1/verify open.
gotrue_ok "nuvem: projeto .supabase.co é ACEITO" pass \
  "https://abcdefghijklmnop.supabase.co" 0 ""
gotrue_ok "Supabase próprio atrás de domínio é ACEITO" pass \
  "https://db-crm.exemplo.com.br" 0 ""
# The same defect outside the single-server: the URL of the
# company's SITE instead of Supabase responded to 200 and passed.
gotrue_ok "um site qualquer (200 HTML) é RECUSADO" reject \
  "https://www.exemplo.com.br" 0 "" "it isn't Supabase"
# "msg" in the body is not enough: the GoTrue returns 400 there (measured at the
# kit's GoTrue, v2.196.0). An API that responds 200 with "msg" is not Supabase.
gotrue_ok "200 com 'msg' no corpo é RECUSADO" reject \
  "https://api.exemplo.com.br" 0 "" "it isn't Supabase" "HTTP 200"

echo "chaves do Supabase (formato/papel/projeto)"
ok "rejeita service_role no campo anon" reject v_anon    "$(mkjwt service_role abcdefghijklmnop)" "I need the 'anon' one"
ok "rejeita anon no campo service_role" reject v_service "$(mkjwt anon abcdefghijklmnop)"         "I need the 'service_role' one"
ok "rejeita chave de outro projeto"     reject v_anon    "$(mkjwt anon zzzzzzzzzzzzzzzz)"         "ANOTHER Supabase project"
ok "rejeita texto que não é chave"      reject v_anon    "minha-chave-secreta"                    "doesn't look like a Supabase key"

echo "connection string"
ok "rejeita [YOUR-PASSWORD] não trocado" reject v_db_url "postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-1-us-west-2.pooler.supabase.com:5432/postgres" "replace it with the database password"
ok "rejeita Direct connection (IPv6)"    reject v_db_url "postgresql://postgres:senha@db.abcdefghijklmnop.supabase.co:5432/postgres"                                "Session pooler"
ok "rejeita string de outro projeto"     reject v_db_url "postgresql://postgres.zzzzzzzzzzzzzzzz:senha@aws-1-us-west-2.pooler.supabase.com:5432/postgres"          "must be the same project"
ok "rejeita o que não é URL de Postgres" reject v_db_url "aws-1-us-west-2.pooler.supabase.com"                                                                     "starts with postgresql"

echo "connection string: Supabase PRÓPRIO não tem <ref> de projeto"
# The design comparison reads the `postgres.<ref>` from the CLOUD
# pooler. In a self-hosted Supabase there is no <ref> and the role can
# be anything, so the check reported "a string é do projeto 'crmuser',
# mas a URL é do projeto 'db-crm'" — a phrase about two things that don't
# exist, and no way out. Now it only runs when the URL is from the cloud.
#
# The case of the cloud is here again (it already exists above) because the assertion is
# DIFFERENT: there the message is measured, here it is measured that the refusal happens BEFORE
# touching the database. It is this border that the new `case` could have moved without anyone seeing.
#
# What's left blocking the wrong data on the self-hosted path is ONLY
# `select 1`, and it proves that the bank RESPONDS, not that it's the right
# database: measured, a string pointing to someone else's bank passes. This is
# in the screening report as a finding — it's not a red test here on purpose.
db_ok() {  # db_ok <description> <pass|reject> <NEXT_PUBLIC_SUPABASE_URL> <string> [expected excerpt]
  local desc="$1" expect="$2" sburl="$3" conn="$4" want="${5-}" dir out rc tocou
  dir="$(mktemp -d)"; mkdir -p "$dir/bin"
  # `select 1` runs via `docker run postgres:17-alpine`. The double is not a
  # convenience: without it, an ACCEPT case would download the image and open
  # a network connection, which is precisely what the header of this file
  # promises not to do. It leaves a trail for the emptiness assertion just below.
  printf '#!/usr/bin/env bash\ntouch "%s/tocou-no-banco"\nprintf 1\n' "$dir" > "$dir/bin/docker"
  chmod +x "$dir/bin/docker"
  out="$(env PATH="$dir/bin:$PATH" NEXT_PUBLIC_SUPABASE_URL="$sburl" bash -c '
      INSTALL_SH_LIB=1 . ./install.sh
      set +e
      v_db_url "$1"' _ "$conn" 2>&1)"; rc=$?
  tocou=nao; [ -e "$dir/tocou-no-banco" ] && tocou=sim
  rm -rf "$dir"
  if [ "$expect" = pass ]; then
    if [ $rc -ne 0 ]; then
      printf '  ✗ %s  (esperava aceitar, rejeitou: %s)\n' "$desc" "$(printf '%s' "$out" | head -1)"; fail=1
    elif [ "$tocou" != sim ]; then
      # Vacuity: accepting WITHOUT reaching psql is another defect with
      # the same green face — it would be an early `return 0`, and the
      # installation would continue with a connection string that no one tested.
      printf '  ✗ %s  (aceitou sem nunca tentar conectar — return 0 antecipado?)\n' "$desc"; fail=1
    else printf '  ✓ %s\n' "$desc"; fi
    return
  fi
  if [ $rc -eq 0 ]; then printf '  ✗ %s  (esperava rejeitar, aceitou)\n' "$desc"; fail=1; return; fi
  if [ -n "$want" ] && ! grep -qi -- "$want" <<<"$out"; then
    printf '  ✗ %s  (rejeitou, mas pelo motivo errado)\n     disse: %s\n' "$desc" "$(printf '%s' "$out" | head -1)"; fail=1; return
  fi
  if [ "$tocou" = sim ]; then
    printf '  ✗ %s  (recusou só DEPOIS de tentar conectar — a guarda é de formulário)\n' "$desc"; fail=1; return
  fi
  printf '  ✓ %s\n' "$desc"
}
db_ok "próprio: role arbitrária deixa de virar 'projeto'" pass \
  "https://db-crm.exemplo.com.br" "postgresql://crmuser:senha@db-crm.exemplo.com.br:5432/postgres"
db_ok "próprio: role 'postgres' segue passando"           pass \
  "https://db-crm.exemplo.com.br" "postgresql://postgres:senha@db-crm.exemplo.com.br:5432/postgres"
# The regression that matters: loosening self-hosted couldn't loosen CLOUD,
# where the <ref> exists and pointing to the wrong project is the classic mistake.
db_ok "NUVEM: projeto cruzado continua barrado antes do banco" reject \
  "https://abcdefghijklmnop.supabase.co" \
  "postgresql://postgres.zzzzzzzzzzzzzzzz:senha@aws-1-us-west-2.pooler.supabase.com:5432/postgres" \
  "must be the same project"
db_ok "NUVEM: mesmo projeto passa"                        pass \
  "https://abcdefghijklmnop.supabase.co" \
  "postgresql://postgres.abcdefghijklmnop:senha@aws-1-us-west-2.pooler.supabase.com:5432/postgres"
# The cloud URL does NOT always end in '.supabase.co'. The browser's address bar
# delivers a trailing slash; whoever copies the documentation brings the path; who
# pastes with the mouse brings space. Deciding on "é nuvem?" for the entire string
# turns off project comparison silently in these three cases — and the outcome is the
# worst possible: baseline.sql goes to one database and the app talks to another, each
# from a different project. These three cases guard the HOST extraction that prevents this.
for _sufixo in "/" "/rest/v1" " "; do
  db_ok "NUVEM com '${_sufixo}' na URL: projeto cruzado continua barrado" reject \
    "https://abcdefghijklmnop.supabase.co${_sufixo}" \
    "postgresql://postgres.zzzzzzzzzzzzzzzz:senha@aws-1-us-west-2.pooler.supabase.com:5432/postgres" \
    "must be the same project"
done
unset _sufixo
# And the other side of the same extraction: Supabase proper with final
# slash continues to be Supabase proper — the correction above cannot
# reintroduce the refusal of the correct data that this PR came to remove.
db_ok "próprio com barra final segue sem comparar projeto" pass \
  "https://db-crm.exemplo.com.br/" "postgresql://crmuser:senha@db-crm.exemplo.com.br:5432/postgres"
# Anyone who responds to the connection string BEFORE the URL (or skips
# the URL) has nothing to compare it to — and cannot be stopped for that.
db_ok "sem URL respondida ainda: não há o que comparar"   pass \
  "" "postgresql://postgres.zzzzzzzzzzzzzzzz:senha@aws-1-us-west-2.pooler.supabase.com:5432/postgres"

echo "chaves de IA e senha"
ok "rejeita chave Anthropic com prefixo errado" reject v_anthropic "sk-proj-abc123" "starts with 'sk-ant-'"
# `v_openrouter` was referenced as a validator for the OpenRouter field
# without ever being defined — and the suite didn't even have a line that
# mentioned it. This case is what makes the function's ABSENCE red: a
# non-existent name returns 127, which `ok` reads as rejection, so the pair (reject
# by prefix/accept empty-no) is what separates "existe e valida" from "não existe".
ok "rejeita chave OpenRouter com prefixo errado" reject v_openrouter "sk-ant-abc123" "starts with 'sk-or-'"
ok "rejeita chave OpenRouter vazia"              reject v_openrouter ""              "starts with 'sk-or-'"
ok "rejeita chave OpenAI com prefixo errado"    reject v_openai    "minha-chave"    "starts with 'sk-'"
ok "aceita OpenAI vazia (é opcional)"           pass   v_openai    ""
ok "rejeita senha curta"                        reject v_password  "1234567"        "Password too short"
ok "aceita senha de 8+"                         pass   v_password  "12345678"

echo "rede fora do ar: o sentinela 000 (issue #190)"
# The other sections' curl double is `printf 200` HARDCORE, so
# the `000` branch of all six validators was never exercised by
# any case — and that's how it passed 6 versions being dead code.
#
# The test doubles here imitates the REAL curl when the network fails: `-w
# '%{http_code}'` makes it PRINT `000` and exit with an error code. It was this duo that broke the
# `|| echo 000` from within command substitution: echo CONCATENATED with
# that curl had already printed and the variable became `000000`,
# which does not match any branch. Both outcomes were wrong, in
# opposite directions — and both are covered below, because fixing
# one and not measuring the other would leave half the defect alive.
rede_morta() {  # rede_morta <description> <pass|reject> <validator> <value> [expected snippet]...
  local desc="$1" expect="$2" fn="$3" val="$4" out rc want
  shift 4
  out="$(bash -c '
      INSTALL_SH_LIB=1 . ./install.sh
      NEXT_PUBLIC_SUPABASE_URL="https://abcdefghijklmnop.supabase.co"
      set +e
      # curl real com -w: imprime 000 E devolve exit != 0.
      curl() { printf 000; return 6; }
      "$1" "$2"' _ "$fn" "$val" 2>&1)"; rc=$?
  if [ "$expect" = pass ] && [ $rc -ne 0 ]; then
    printf '  ✗ %s  (esperava seguir, barrou: %s)\n' "$desc" "$(printf '%s' "$out" | head -1)"; fail=1; return
  fi
  if [ "$expect" = reject ] && [ $rc -eq 0 ]; then
    printf '  ✗ %s  (esperava barrar, seguiu)\n' "$desc"; fail=1; return
  fi
  for want in "$@"; do
    if ! grep -qi -- "$want" <<<"$out"; then
      printf '  ✗ %s  (a mensagem não fala de: %s)\n     disse: %s\n' \
        "$desc" "$want" "$(printf '%s' "$out" | head -1)"; fail=1; return
    fi
  done
  printf '  ✓ %s\n' "$desc"
}

# SIDE 1 — the reported: the unreachable URL was ACCEPTED. `v_supabase_url` is
# the only one of the six that requires an online response, and his `000` was
# unreachable: measured in f9abedd0, `rc=0` and empty output to a non-resolving host.
rede_morta "URL de Supabase inalcançável é RECUSADA" reject v_supabase_url \
  "https://abcdefghijklmnop.supabase.co" "couldn't reach"

# 2 SIDE — the opposite, and worse for whoever installs it: with the network out, the RIGHT
# key fell into the `*)` branch and was REFUSED with "Confira a chave e o projeto" — the error
# accusing whoever configured it, in a loop from which you can't get out of typing correctly.
# The code always wanted to warn and follow; It was the variable `000000` that didn't allow it.
rede_morta "chave service_role correta SEGUE com aviso" pass v_service \
  "$(mkjwt service_role abcdefghijklmnop)" "couldn't check the key" "I'll carry on with it"
rede_morta "chave anon correta SEGUE com aviso"         pass v_anon \
  "$(mkjwt anon abcdefghijklmnop)"         "I'll carry on with it"

# The three AIs already followed (their `*)` is also tolerant), but the
# message showed `000000` to the user. Here the right branch is charged, not
# just the outcome: without checking the text, a `*)` disguised as `000` would pass.
rede_morta "chave Anthropic segue pelo ramo 000"  pass v_anthropic  "sk-ant-abc123" "couldn't check the key"
rede_morta "chave OpenRouter segue pelo ramo 000" pass v_openrouter "sk-or-abc123"  "couldn't check the key"
rede_morta "chave OpenAI segue pelo ramo 000"     pass v_openai     "sk-abc123"     "couldn't check the key"

# ── The key test, on the single-server, hits Supabase LOCAL ────────────────
# Defect measured in a real installation (10/10/2026; single-server with the
# domain behind Cloudflare in proxy mode): the 2 phase proved the key against
# NEXT_PUBLIC_SUPABASE_URL, but the person serving this URL is the Caddy OF THIS
# installation, which only goes up AFTER this phase — the proxy returns 521 and
# the installation stops checking for a key that is correct. The `curl` below is
# the judge: it records WHICH address was called and responds by host (the
# public one, 521 or 200 as appropriate; the local gateway of Supabase, always 200).
prova_no_local() {  # prova_no_local <description> <SINGLE_SERVER> <audience response> <expected url>
  local desc="$1" single="$2" publica="$3" esperada="$4" log chamadas rc
  log="$(mktemp)"
  SINGLE_DO_CASO="$single" PUBLICA_DO_CASO="$publica" CURL_LOG="$log" \
  JWT_DO_CASO="$(mkjwt anon abcdefghijklmnop)" bash -c '
      INSTALL_SH_LIB=1 . ./install.sh
      set +e
      NEXT_PUBLIC_SUPABASE_URL="https://abcdefghijklmnop.supabase.co"
      SUPABASE_INTERNAL_URL="http://127.0.0.1:8000"
      SINGLE_SERVER="$SINGLE_DO_CASO"
      curl() {
        local a url=""
        for a in "$@"; do case "$a" in http://*|https://*) url="$a";; esac; done
        printf "%s\n" "$url" >> "$CURL_LOG"
        case "$url" in
          http://127.0.0.1:8000/*) printf 200;;
          *) printf "%s" "$PUBLICA_DO_CASO";;
        esac
        return 0
      }
      v_anon "$JWT_DO_CASO"' >/dev/null 2>&1
  rc=$?
  chamadas="$(cat "$log" 2>/dev/null)"
  if [ -n "$chamadas" ] && [ "$chamadas" != "$esperada" ]; then
    printf '  ✗ %s  (chamou o endereço errado)\n     esperava: %s\n     chamou:   %s\n' \
      "$desc" "$esperada" "$chamadas"; fail=1
  elif [ $rc -ne 0 ]; then
    printf '  ✗ %s  (a chave CERTA foi recusada)\n' "$desc"; fail=1
  else
    printf '  ✓ %s\n' "$desc"
  fi
  rm -f "$log"
}

prova_no_local "single-server com o proxy no caminho: a chave certa SEGUE (prova no Supabase local)" \
  1 521 "http://127.0.0.1:8000/auth/v1/settings"
prova_no_local "fora do single-server: a prova continua na URL pública que o operador deu" \
  0 200 "https://abcdefghijklmnop.supabase.co/auth/v1/settings"

echo "leitura do .env (load_env)"
. ./_common.sh
set +e
TMP="$(mktemp -d)"
cat > "$TMP/.env" <<'EOF'
# comentário deve ser ignorado
APP_NAME='Loja do João'
SENHA_COM_HASH='a#b'
SENHA_COM_CIFRAO='p$ass'
COM_ASPAS_DUPLAS="valor com espaço"
SEM_ASPAS=simples
LEGADO_SEM_ASPAS=Loja Antiga
linha sem igual
EOF
( load_env "$TMP/.env"
  eq() { if [ "$2" = "$3" ]; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s  esperava [%s] obteve [%s]\n' "$1" "$3" "$2"; exit 1; fi; }
  eq "nome com espaço"            "$APP_NAME"            "Loja do João"
  eq "senha com # não trunca"     "$SENHA_COM_HASH"      'a#b'
  eq "senha com \$ não expande"    "$SENHA_COM_CIFRAO"    'p$ass'
  eq "aspas duplas"               "$COM_ASPAS_DUPLAS"    "valor com espaço"
  eq "sem aspas"                  "$SEM_ASPAS"           "simples"
  eq "legado sem aspas c/ espaço" "$LEGADO_SEM_ASPAS"    "Loja Antiga"
) || fail=1
rm -rf "$TMP"

echo "credenciais do provisionamento (sb_carrega_credenciais)"
# This block exists because the reading was already done with `eval`, and with `eval`
# it EXECUTED the content: the provisioning prints `CHAVE='valor'` without escaping the
# single quote, and SUPABASE_REGION — which comes from the environment — is
# interpolated within the connection string. Measured: with `eval`, the marker below was created.
TMP2="$(mktemp -d)"
(
  MARCA="$TMP2/executou"
  # Exactly what provisioning emits when region brings a single quote.
  VENENO="postgresql://postgres.ref:senha@aws-0-sa-east-1'\$(touch $MARCA)'.pooler.supabase.com:5432/postgres"
  PATH_ANTES="$PATH"
  unset NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY SUPABASE_DB_URL

  sb_carrega_credenciais "$(printf "SUPABASE_DB_URL='%s'\n" "$VENENO")"

  eq() { if [ "$2" = "$3" ]; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s  esperava [%s] obteve [%s]\n' "$1" "$3" "$2"; exit 1; fi; }
  if [ -e "$MARCA" ]; then printf '  ✗ aspa simples no valor EXECUTOU comando\n'; exit 1; fi
  printf '  ✓ aspa simples no valor não executa comando\n'
  eq "valor com aspa chega literal"    "${SUPABASE_DB_URL:-}"  "$VENENO"

  # Keys outside the fixed list are ignored — the output cannot create any variable.
  sb_carrega_credenciais "PATH='/pwn'"
  eq "chave desconhecida é ignorada"   "$PATH"                 "$PATH_ANTES"

  # E o caminho feliz continua inteiro.
  unset SUPABASE_DB_URL
  sb_carrega_credenciais "$(printf "NEXT_PUBLIC_SUPABASE_URL='https://abc.supabase.co'\nSUPABASE_DB_URL='postgresql://u:p@h:5432/postgres'\n")"
  eq "url normal chega íntegra"        "${NEXT_PUBLIC_SUPABASE_URL:-}" "https://abc.supabase.co"
  eq "db_url normal chega íntegra"     "${SUPABASE_DB_URL:-}"          "postgresql://u:p@h:5432/postgres"
) || fail=1
rm -rf "$TMP2"

echo "integração: o install.sh não INTERPRETA a saída do provisionamento"
# The top block holds the FUNCTION; this holds the CALL POINT — change
# `sb_carrega_credenciais "$_sb_out"` back by `eval "$_sb_out"` passed
# unnoticed, because the function remained correct and no one called it anymore.
#
# Test BEHAVIOR, not wording: an assertion such as "não existe a palavra
# eval" catches only literal recurrence; `. <(printf %s "$_sb_out")` executes
# it just as well. Here install.sh actually runs (docker is a stub,
# with no network), and provisioning returns a single quote in the
# value; if anything interprets it, the marker appears.
TMP3="$(mktemp -d)"
(
  MARCA="$TMP3/executou"
  mkdir -p "$TMP3/bin" "$TMP3/proj"
  cp install.sh _common.sh _manifestos.sh _i18n.sh "$TMP3/"
  : > "$TMP3/proj/docker-compose.prod.yml"
  cat > "$TMP3/bin/docker" <<'STUBDOCKER'
#!/usr/bin/env bash
if [ "${1:-}" = buildx ] && [ "${2:-}" = imagetools ] && [ "${3:-}" = inspect ]; then
  case " $* " in
    *' --raw '*) printf '%s' '{"schemaVersion":2,"manifests":[{"platform":{"os":"linux","architecture":"amd64"}}]';;
    *) printf 'linux/amd64\n';;
  esac
fi
exit 0
STUBDOCKER
  chmod +x "$TMP3/bin/docker"
  cat > "$TMP3/bin/curl" <<'STUBCURL'
#!/usr/bin/env bash
case "$*" in
  *releases/latest*) printf '%s' '{"tag_name":"v1.66.1"}' ;;
  *ghcr.io/token*) printf '%s' '{"token":"teste"}' ;;
  *ghcr.io/v2/*) printf 200 ;;
  *) printf 200 ;;
esac
STUBCURL
  chmod +x "$TMP3/bin/curl"
  dublar_uname_amd64 "$TMP3/bin"
  cat > "$TMP3/supabase-provision.sh" <<'PROV'
#!/usr/bin/env bash
# O que o provisionamento emite quando SUPABASE_REGION (que vem do ambiente)
# traz uma aspa simples: ela fecha o literal do printf e o resto vira código.
VENENO="postgresql://u:p@aws-0-x'\$(touch $MARCA)'.pooler.supabase.com:5432/postgres"
printf "NEXT_PUBLIC_SUPABASE_URL='https://ref.supabase.co'\n"
printf "NEXT_PUBLIC_SUPABASE_ANON_KEY='a'\n"
printf "SUPABASE_SERVICE_ROLE_KEY='s'\n"
printf "SUPABASE_DB_URL='%s'\n" "$VENENO"
PROV

  saida="$(cd "$TMP3/proj" && env PATH="$TMP3/bin:$PATH" MARCA="$MARCA" \
    SUPABASE_ACCESS_TOKEN=fake NEXT_PUBLIC_SUPABASE_URL= \
    DESKCOMM_RELEASES_LATEST_URL=https://example.invalid/releases/latest \
    bash "$TMP3/install.sh" --yes 2>&1 || true)"

  # Without this check, the test would pass as VACUITY: if install.sh
  # died before the block (broken stub, refactor moving the section),
  # nothing would execute the poison and silence would be read as approval.
  if ! grep -qF "the 4 credentials went in on their own" <<<"$saida"; then
    printf '  ✗ o install.sh não chegou ao bloco do Supabase — teste inconclusivo, não verde\n'
    printf '%s\n' "$saida" | tail -12
    exit 1
  fi
  if [ -e "$MARCA" ]; then
    printf '  ✗ o install.sh INTERPRETOU a saída do provisionamento (eval/source no ponto de chamada?)\n'; exit 1
  fi
  printf '  ✓ ponto de chamada não interpreta a saída\n'
) || fail=1
rm -rf "$TMP3"

echo "sincronia: o install.sh grava as chaves que o .env.hostgator.example promete"
# install.sh assembles the .env from a CLOSED LIST of `envq` and
# closes with `} > .env`, which TRUNCATES. Keys outside the list are
# simply not saved — and if the person has it handy, it disappears in the
# next install, in a script that the README sells as idempotent.
# Measured: a hand-held key is carried by load_env and then DISCARDED in writing.
#
# It went unnoticed because the repo's env-example-sync compares
# .env.example with lib/env.ts and never looks at install.sh — no one saved this tip.
#
# DEBT: keys that install.sh doesn't record today. The list can only SHRINK; If
# one of them ends up being recorded, the test orders it to be removed from here.
DIVIDA="AGENT_DISPATCH_CONSUMER NUVEMSHOP_APP_ID NUVEMSHOP_CLIENT_ID NUVEMSHOP_CLIENT_SECRET"
EXEMPLO="${EXEMPLO_ENV:-../.env.hostgator.example}"
if [ ! -f "$EXEMPLO" ]; then
  # Skipping is acceptable (the kit can run independently, outside the repository),
  # but must be announced: a silent skip is indistinguishable from a passing test.
  printf '  — pulado: %s não existe (kit fora do repositório)\n' "$EXEMPLO"
else
  regua_quebrou=0
  GRAVA="$(grep -oE '^[[:space:]]*envq [A-Z_0-9]+' install.sh | awk '{print $2}' | sort -u)" || regua_quebrou=1
  # VACUITY — the writing list is the measurement criterion in this case, and a
  # SHORT measurement criterion accuses the innocent. `$GRAVA` comes out of a
  # three-stage pipeline; when the machine is saturated it sometimes comes back
  # truncated, and the effect is not a test that fails to recognize the defect: it
  # is a test that INVENTS one, naming keys that install.sh writes to the next line.
  #
  # Measured twice with load average above 30, on the same day and in
  # the same file: one round detected VAPID_PUBLIC_KEY, another
  # ANTHROPIC_API_KEY and WAHA_HMAC_SECRET — all three with `envq` present
  # at install.sh, and the following two rounds green. Different sets each
  # time is the signature of a truncated measurement criterion, not a defect.
  #
  # The fixed floor of 30 didn't catch this: 30 is less than half the real ruler, and the
  # partial truncation (67 → 40, let's say) went under the guard and came out as an
  # accusation. Hand-selected flooring still shrinks in value with each new key, without
  # warning. What separates "régua truncada" from "chave faltando" is counting the SAME
  # measurement criterion twice, using independent paths: the list above and a direct
  # count at install.sh, in a single process — without pipeline, therefore without partial
  # reading. Hitting, the measurement criterion is whole and the accusations below have
  # ground; diverging, or returning the pipeline above with status ≠ 0, the outcome is
  # INCONCLUSIVE — never "chave faltando". Direct counting is by SINGLE KEY, like the list:
  # `envq DOMAIN` written in two branches of a `if` is a single key, and counting lines would
  # cause the measurement criterion to be truncated forever with the entire measurement criterion.
  #
  # Double counting closes the truncation, but it was not the cause of the loose
  # accusations of issue #1153: the registered rounds showed one or two scattered
  # keys, and a truncated measurement criterion loses the TAIL — to leave out
  # those keys you would have to count 14 and 54 at the same time. What produces a
  # loose accusation is the PER KEY check, which was a `printf | grep -qx` per key: a
  # process per key, which may fail on its own under load, read by `&&` as
  # "ausente" for ANY status ≠ 0. `na_regua` responds to belonging without
  # opening any process. Which system failure returned the status ≠ 0 was
  # not measured (load ~17: 0 in 6000); the fix doesn't depend on knowing.
  na_regua() { case $'\n'"$GRAVA"$'\n' in *$'\n'"$1"$'\n'*) return 0 ;; esac; return 1; }
  n_grava="$(printf '%s\n' "$GRAVA" | grep -c . || true)"
  n_real="$(awk 'match($0, /^[[:space:]]*envq [A-Z_0-9]+/) { k = substr($0, RSTART, RLENGTH); sub(/^[[:space:]]*envq /, "", k); u[k] = 1 } END { n = 0; for (k in u) n++; print n }' install.sh)" || regua_quebrou=1
  if [ "${regua_quebrou:-0}" -ne 0 ] || [ "${n_grava:-0}" -ne "${n_real:-0}" ]; then
    printf '  ✗ a lista de escrita voltou com %s chave(s) contra %s na contagem direta — a régua está truncada, não o install.sh\n' "${n_grava:-0}" "${n_real:-0}"
    printf '     (cenário INCONCLUSIVO: sem régua inteira, toda acusação abaixo seria falsa)\n'
    fail=1
  else
  novas=""
  for k in $(grep -oE '^[A-Z_0-9]+=' "$EXEMPLO" | tr -d '=' | sort -u); do
    na_regua "$k" && continue
    case " $DIVIDA " in *" $k "*) continue ;; esac
    novas="$novas $k"
  done
  if [ -n "$novas" ]; then
    printf '  ✗ o .env.hostgator.example promete chave(s) que o install.sh não grava:%s\n' "$novas"
    printf '     quem instalar pelo kit não recebe essa configuração; quem puser à mão perde no próximo install\n'
    fail=1
  else
    printf '  ✓ nenhuma chave nova fora da lista de escrita\n'
  fi
  # Only with the entire measurement criterion: in the inconclusive branch, checking the debt
  # against a measurement criterion that we don't have would print a ✓ calculated on nothing.
  estagnada=""
  for k in $DIVIDA; do
    na_regua "$k" && estagnada="$estagnada $k"
  done
  if [ -n "$estagnada" ]; then
    printf '  ✗ já é gravada pelo install.sh — tire da lista DÍVIDA deste teste:%s\n' "$estagnada"
    fail=1
  else
    printf '  ✓ dívida ainda condiz (%s chaves conhecidas, só pode encolher)\n' "$(printf '%s' "$DIVIDA" | wc -w | tr -d ' ')"
  fi
  fi
fi

echo "resposta afirmativa (resposta_sim)"
# The DNS gate compared the answer with the EXACT string "s": whoever
# typed "S" or "sim" — the right answer, with the wrong key — was killed
# by a `die` that still said "Ajuste o DNS", a phrase that did not
# correspond to what the person chose. Same defect in reset-mfa.sh. These
# cases are the contract that no kit prompts read the intention by spelling again.
sim_ok() {  # sim_ok <description> <yes|no> <input>
  local desc="$1" esperado="$2" val="${3-}" real
  if resposta_sim "$val"; then real=sim; else real=nao; fi
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (esperava %s, deu %s para "%s")\n' "$desc" "$esperado" "$real" "$val"; fail=1; fi
}
sim_ok "s minúsculo"             sim "s"
sim_ok "S maiúsculo"             sim "S"
sim_ok "sim por extenso"         sim "sim"
sim_ok "SIM em caixa alta"       sim "SIM"
sim_ok "y (teclado em inglês)"   sim "y"
sim_ok "yes"                     sim "yes"
sim_ok "si (español)"            sim "si"
sim_ok "sí com acento"           sim "sí"
sim_ok "Sí maiúsculo"            sim "Sí"
sim_ok "SÍ em caixa alta"        sim "SÍ"
sim_ok "espaço em volta"         sim "  s  "
sim_ok "Enter (vazio) é não"     nao ""
sim_ok "n"                       nao "n"
sim_ok "nao"                     nao "nao"
sim_ok "não com acento"          nao "não"
sim_ok "palavra qualquer"        nao "talvez"
sim_ok "'sims' não vira sim"     nao "sims"

echo "gêmeas: resposta_sim vale nos DOIS arquivos"
# This suite sources install.sh, but other blocks source _common.sh —
# and the definition that survives is that of the latter. Discovered
# sabotaging: with install.sh's twin returning "sim" for everything,
# the cases above remained GREEN, because the one who responded was
# the good copy of _common.sh. Half of the fix was without a network.
# Each twin starts to be exercised within its file, in a separate shell.
gemea_ok() {  # gemea_ok <file> <input> <yes|no>
  local arq="$1" val="$2" esperado="$3" real
  if bash -c 'INSTALL_SH_LIB=1 . "./$0" >/dev/null 2>&1; resposta_sim "$1"' "$arq" "$val"
  then real=sim; else real=nao; fi
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s: "%s" → %s\n' "$arq" "$val" "$real"
  else printf '  ✗ %s: "%s" deu %s, esperava %s\n' "$arq" "$val" "$real" "$esperado"; fail=1; fi
}
for arquivo in install.sh _common.sh; do
  gemea_ok "$arquivo" "S"      sim
  gemea_ok "$arquivo" "sim"    sim
  gemea_ok "$arquivo" "sí"     sim
  gemea_ok "$arquivo" "y"      sim
  gemea_ok "$arquivo" "YES"    sim
  gemea_ok "$arquivo" "nao"    nao
  gemea_ok "$arquivo" ""       nao
done

for voltar in back voltar; do
  (NONINTERACTIVE=0; unset TEST_ANSWER; ask_one TEST_ANSWER "Enter a value") <<<"$voltar" >/dev/null 2>&1
  if [ "$?" -ne 2 ]; then
    printf '  ✗ %s did not return to the previous installer question\n' "$voltar"
    fail=1
  fi
done

echo "RAM: o aviso não pode cair em quem comprou a VPS recomendada"
# MemTotal is always LESS than the one sold (the spare kernel).
# Measured: 8 GiB configured reports 8025284 KB (95,7%). The values
# below are what each VPS size actually reports — 4 GB is the case this
# test exists to protect, in the two conventions where providers sell "4 GB".
ram_ok() {  # ram_ok <description> <warn|silence> <mem_kb>
  local desc="$1" esperado="$2" kb="$3" real
  if ram_abaixo_do_recomendado "$kb"; then real=avisa; else real=silencia; fi
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (%s KB → %s, esperava %s)\n' "$desc" "$kb" "$real" "$esperado"; fail=1; fi
}
ram_ok "VPS de 4 GiB (95,7% reportado)"        silencia 4012000
ram_ok "VPS de 4 GB decimais (pior caso)"      silencia 3735000
ram_ok "VPS de 8 GB (medido de verdade)"       silencia 8025284
ram_ok "VPS de 3 GB — abaixo do recomendado"   avisa    2900000
ram_ok "VPS de 2 GB — o plano que não dá conta" avisa   1950000

echo "saúde do app (wait_app_healthy)"
# install.sh considered the app to be good when PORT 3000 accepted connection —
# which happens as soon as the Node goes up, before it knows whether it will reach
# the database. The "corpo vazio" case below is exactly this: with the old probe
# it was green, and "Instalação concluída!" came out on top of a broken app. The
# payloads below are the ACTUAL CONTRACT for the route, captured from the app in
# production — not a format invented here. The previous version of these mockava tests
# {"status":"ok"}, which the product NEVER issues: `ok` is the check vocabulary
# individual statuses, and the overall status uses
# healthy|degraded|unhealthy. The test was validating a contract that did not exist.
HEALTHY='{"data":{"status":"healthy","version":"0.1.0","checks":{"supabase":{"status":"ok","latency_ms":268},"redis":{"status":"ok","latency_ms":4},"waha":{"status":"ok","latency_ms":6}}}}'
DEGRADED='{"data":{"status":"degraded","checks":{"supabase":{"status":"ok"},"waha":{"status":"degraded","error":"not_configured"}}}}'
UNHEALTHY='{"data":{"status":"unhealthy","checks":{"supabase":{"status":"down","error":"http_500"},"redis":{"status":"ok"}}}}'

saude_ok() {  # saude_ok <description> <healthy|no> <status> <real body>
  local desc="$1" esperado="$2" st="$3" corpo="$4" real
  if ST="$st" CORPO="$corpo" bash -c '
        . ./_common.sh
        app_health_probe() { printf "%s\n%s\n" "${ST}" "${CORPO}"; }
        wait_app_healthy 2 0
      ' >/dev/null 2>&1
  then real=saudavel; else real=nao; fi
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (deu %s, esperava %s)\n' "$desc" "$real" "$esperado"; fail=1; fi
}
saude_ok "healthy (payload real de produção)"   saudavel healthy   "$HEALTHY"
saude_ok "degraded: serviço opcional sem config" saudavel degraded "$DEGRADED"
saude_ok "unhealthy AINDA QUE o redis esteja ok" nao      unhealthy "$UNHEALTHY"
saude_ok "porta aberta, app mudo"                nao      ''        ''
saude_ok "proxy devolveu HTML de erro"           nao      ''        '<html>502 Bad Gateway</html>'

echo "healthcheck.sh: veredito pelo status GERAL e código de saída (#4087)"
# The defect: healthcheck was looking for `"status":"ok"` in raw JSON.
# `ok` is the vocabulary of individual CHECKS, so an app with the
# database OUT (general status `unhealthy`) but with Redis standing would
# match `checks.redis` and print "✓ app saudável" — and, worse, it would
# output 0: neither cron nor monitor could use it as an alarm. Measured
#   with the UNHEALTHY payload above, in the script before the fix: ✓ healthy app
#   EXIT=0
# The test below is from end to end and without Docker or net:
# `docker` and `crontab` are doubles, and the `exec` double returns
# the TWO lines that app_health_probe produces (general status, body).
diagnostico_ok() {  # diagnostico_ok <description> <0|1> <status> <body>
  local desc="$1" esperado="$2" st="$3" corpo="$4" real rc
  if ST="$st" CORPO="$corpo" bash -c '
        . ./_common.sh
        relatar_saude_do_app "$(printf "%s\n%s\n" "${ST}" "${CORPO}")"
      ' >/dev/null 2>&1
  then real=0; else real=1; fi
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (deu %s, esperava %s)\n' "$desc" "$real" "$esperado"; fail=1; fi
}
diagnostico_ok "healthy: todos os checks ok"                  0 healthy   "$HEALTHY"
diagnostico_ok "unhealthy com redis ok (o caso do #4087)"     1 unhealthy "$UNHEALTHY"
diagnostico_ok "degraded: não é 'saudável' no diagnóstico"    1 degraded  "$DEGRADED"
diagnostico_ok "status fora do vocabulário (sem_status)"      1 sem_status '{"erro":"rota antiga"}'
diagnostico_ok "app mudo: sonda vazia"                        1 ''        ''

# Lying grep regression: if someone goes back to deciding on the JSON text
# instead of the general status, healthcheck goes back to lying. The scan is in the
# code, not in the comments — that's why the literal does not appear in any comments.
if grep -qF '"status":"ok"' ./healthcheck.sh; then
  printf '  ✗ healthcheck.sh voltou a procurar o status `ok` dos checks no JSON cru\n'; fail=1
else
  printf '  ✓ healthcheck.sh não decide mais pelo `ok` dos checks\n'
fi
if grep -q 'app_health_probe' ./healthcheck.sh && grep -q 'relatar_saude_do_app' ./healthcheck.sh; then
  printf '  ✓ healthcheck.sh usa a sonda e o veredito do _common.sh\n'
else
  printf '  ✗ healthcheck.sh não usa app_health_probe/relatar_saude_do_app\n'; fail=1
fi

hc_dir="$(mktemp -d)"
cp ./healthcheck.sh ./_common.sh ./_i18n.sh ./_manifestos.sh "$hc_dir/"
printf 'NEXT_PUBLIC_SUPABASE_URL=\n' > "$hc_dir/.env"
: > "$hc_dir/docker-compose.prod.yml"
mkdir -p "$hc_dir/bin"
cat > "$hc_dir/bin/docker" <<'DUBLE'
#!/usr/bin/env bash
# Dublê do `docker compose … exec`: devolve o que a sonda do Node devolveria.
if [ -n "${HC_VAZIO:-}" ]; then exit 1; fi
case " $* " in
  *" exec "*) printf '%s\n%s\n' "${HC_STATUS:-sem_status}" "${HC_CORPO:-}" ;;
esac
exit 0
DUBLE
printf '#!/usr/bin/env bash\nexit 1\n' > "$hc_dir/bin/crontab"
chmod +x "$hc_dir/bin/docker" "$hc_dir/bin/crontab"

healthcheck_ok() {  # healthcheck_ok <description> <0|1> <did you say healthy?> <status> <body>
  local desc="$1" esperado="$2" verde_esperado="$3" st="$4" corpo="$5" out rc verde
  out="$(cd "$hc_dir" && PATH="$hc_dir/bin:$PATH" HC_STATUS="$st" HC_CORPO="$corpo" \
        bash healthcheck.sh 2>&1)"
  rc=$?
  if grep -qF '✓ app healthy' <<<"$out"; then verde=sim; else verde=nao; fi
  if [ "$rc" = "$esperado" ] && [ "$verde" = "$verde_esperado" ]; then
    printf '  ✓ %s\n' "$desc"
  else
    printf '  ✗ %s  (saiu %s, esperava %s; "saudável": %s, esperava %s)\n' \
      "$desc" "$rc" "$esperado" "$verde" "$verde_esperado"; fail=1
  fi
}
healthcheck_ok "banco fora + redis ok ⇒ REPROVA (sai 1)"  1 nao unhealthy "$UNHEALTHY"
healthcheck_ok "healthy de verdade ⇒ APROVA (sai 0)"      0 sim healthy   "$HEALTHY"
healthcheck_ok "degraded ⇒ REPROVA (sai 1)"               1 nao degraded  "$DEGRADED"
healthcheck_ok "status desconhecido ⇒ REPROVA (sai 1)"    1 nao sem_status '{"erro":"rota antiga"}'
out_mudo="$(cd "$hc_dir" && PATH="$hc_dir/bin:$PATH" HC_VAZIO=1 bash healthcheck.sh 2>&1)"
rc_mudo=$?
if [ "$rc_mudo" = 1 ] && ! grep -qF '✓ app healthy' <<<"$out_mudo"; then
  printf '  ✓ app não respondeu ⇒ REPROVA (sai 1)\n'
else
  printf '  ✗ app não respondeu  (saiu %s; nunca pode sair 0)\n' "$rc_mudo"; fail=1
fi
rm -rf "$hc_dir"

echo "rascunho das respostas (save_partial → load_env)"
# Anyone who gets stuck on the connection string — the most difficult question, and
# the last of the credentials — lost the previous 11 answers. What matters here is
# the ROUND-TRIP: the value returned must be byte for byte what was entered,
# otherwise the retake delivers a tampered password and the error only appears there in the
# psql. The values below are the ones that break naive parser.
partial_ok() {  # partial_ok <description> <value>
  # kit captured BEFORE the cd: within $( cd "$dir" && … ) the $PWD is already the
  # temporary, and passing it as the source of the scripts caused the
  # subshell to find neither install.sh nor _common.sh — and the round-trip
  # returned empty, indistinguishable from "o valor se perdeu no arquivo".
  local desc="$1" val="$2" dir out kit="$PWD"
  dir="$(mktemp -d)"
  # The two sources: envq/save_partial live in install.sh, load_env in
  # _common.sh — and the install.sh library guard returns before
  # sourcing it. Loading just one of the two leaves the missing half
  # undefined, and the round-trip returns empty as if the value had been lost.
  out="$(cd "$dir" && PARTIAL_FILE=".p" bash -c '
      . "$1/_common.sh"
      INSTALL_SH_LIB=1 . "$1/install.sh"
      SENHA="$2"
      save_partial SENHA
      unset SENHA
      load_env .p
      printf "%s" "$SENHA"
    ' _ "$kit" "$val")"
  rm -rf "$dir"
  if [ "$out" = "$val" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s\n     escreveu: [%s]\n     voltou:   [%s]\n' "$desc" "$val" "$out"; fail=1; fi
}
partial_ok "senha simples"              'abc123'
partial_ok "com espaço"                 'minha senha boa'
partial_ok "com # (não é comentário)"   'se#nha'
partial_ok "com \$ (não expande)"       'se$nha$HOME'
partial_ok "com aspa simples"           "se'nha"
partial_ok "com aspas duplas"           'se"nha"'
partial_ok "com barra invertida"        'C:\rota\nova'
partial_ok "com crase"                  'se`nha`'
partial_ok "connection string real"     'postgresql://postgres.abc:p%40ss@aws-1-sa-east-1.pooler.supabase.com:5432/postgres'

echo "formato do .env: os TRÊS consumidores leem o que o envq escreve"
# .env doesn't have one reader, it has three, and each one has a different parser:
#
#   1. `load_env` (_common.sh) — manual reading, through which all kit scripts pass
#   2. `env_file: .env` from docker-compose.prod.yml (:34 and :71)
#   3. `source .env && curl …` — the README recipe (:143)
#
# Until 2026-08 this suite only exercised (1), and with a fixture without
# an apostrophe. The (2) is the hole through which the defect passed: with
# single quotes, envq wrote `APP_NAME='Sant'\''Ana Odontologia'` — valid
# shell, and rejected ENTIRELY by Compose's dotenv parser (measured in v2.38.2):
#
#   failed to read .env: line 1: unexpected character "\" in variable name
#   "\''Ana Odontologia'"
#
# It wasn't a command: `config`, `ps` and `pull` all came out
# rc=1. The buyer finished the installation with Supabase
# provisioned, schema applied, admin created, and every docker command
# from the kit dead — because of the apostrophe in the name of his clinic.
#
# That's why the list of values is ONE and the three blocks below
# cover it in its entirety: an encoding that pleases two readers
# and breaks the third is exactly the form that the defect took.
ENV_CASOS=(
  "apóstrofo — o caso que quebrava o Compose|Sant'Ana Odontologia"
  'aspas duplas|Casa "Bela"'
  'cifrão não expande|Loja P$ss'
  'cerquilha não é comentário|Loja #1'
  "combinado, como um nome real|D'Ávila & Cia #2 \$X"
  'barra invertida|C:\rota\nova'
  'senha com apóstrofo|se nh@ Sant'"'"'Ana 8'
  # The backtick is the character that separates "valor errado" from "comando
  # executado": without escaping, the README's `source` runs whatever is
  # between them. MEASURED RESIDUAL: Compose's dotenv parser undoes `\"`, `\\`,
  # and `\$`, but does NOT undo the escaped backtick — the container receives
  # `Loja \`date\` Ltda`. Escaping it anyway is the choice recorded in the envq
  # comment (ugly value in container < command execution). The two other
  # consumers receive the value intact, and that is what the cases below require of them.
  'crase (sem escape o source EXECUTA)|Loja `date` Ltda'
)

# Write ONE .env with the REAL envq of install.sh, in the requested
# folder. Exit install.sh for real (not a reimplementation): an envq
# copied here would be green with install.sh sabotaged, which is the
# failure mode recorded in the `reexec_neg` block at the end of this file.
env_fixture() {  # env_fixture <dir> <kit dir> <value>
  rm -f "$1/.env"
  ( cd "$1" && KIT="$2" VAL="$3" bash -c '
      INSTALL_SH_LIB=1 . "$KIT/install.sh"
      envq APP_NAME "$VAL" > .env
    ' )
  # The Compose block folder is REUSED between cases: without this check, a
  # failed generation would leave the .env of the PREVIOUS case in place and the
  # next case would pass by measuring the neighbor's fixture — green for emptiness.
  [ -s "$1/.env" ]
}

le_ok() {  # le_ok <description> <value>
  local desc="$1" val="$2" dir out kit="$PWD"
  dir="$(mktemp -d)"
  if ! env_fixture "$dir" "$kit" "$val"; then
    printf '  ✗ %s — o envq não gerou .env nenhum\n' "$desc"; fail=1; rm -rf "$dir"; return
  fi
  out="$(cd "$dir" && KIT="$kit" bash -c '
      . "$KIT/_common.sh"
      load_env .env
      printf "%s" "$APP_NAME"
    ')"
  rm -rf "$dir"
  if [ "$out" = "$val" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s\n     escreveu: [%s]\n     voltou:   [%s]\n' "$desc" "$val" "$out"; fail=1; fi
}

# This is the consumer that is NOT forgiving: `source` is the shell interpreting
# the file, so a poorly escaped backtick does not return the wrong value —
# EXECUTE. This is why envq escapes the backtick even though Compose doesn't undo it.
src_ok() {  # src_ok <description> <value>
  local desc="$1" val="$2" dir out kit="$PWD"
  dir="$(mktemp -d)"
  if ! env_fixture "$dir" "$kit" "$val"; then
    printf '  ✗ %s — o envq não gerou .env nenhum\n' "$desc"; fail=1; rm -rf "$dir"; return
  fi
  # Separate process: if the encoding regresses, the one who
  # executes the content of the .env is this disposable bash, not the suite.
  out="$(cd "$dir" && bash -c 'set -a; . ./.env; set +a; printf "%s" "$APP_NAME"' 2>/dev/null)"
  rm -rf "$dir"
  if [ "$out" = "$val" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s\n     escreveu: [%s]\n     voltou:   [%s]\n' "$desc" "$val" "$out"; fail=1; fi
}

echo "  consumidor 1 — load_env (todo script do kit)"
for _caso in "${ENV_CASOS[@]}"; do le_ok  "${_caso%%|*}" "${_caso#*|}"; done
echo "  consumidor 3 — source (a receita do README)"
for _caso in "${ENV_CASOS[@]}"; do src_ok "${_caso%%|*}" "${_caso#*|}"; done
unset _caso

echo "  consumidor 2 — docker compose (env_file: .env)"
# `docker compose config` is 100% client-side: it doesn't talk to the
# daemon or download the image (measured — with DOCKER_HOST pointing
# to a non-existent socket it still reports the .env parse error). In
# other words, it fits what the header of this file promises: no network.
#
# The assertion is "o Compose CONSEGUE LER o arquivo", not
# equality of value, for a measured reason: the output of `config`
# re-escapes `$` as `$$` (it's compose's own interpolation
# encoding), so comparing byte for byte would fail a correct file. And
# reading is what the defect prevented — rc=1 in config, ps and pull.
if ! docker compose version >/dev/null 2>&1; then
  # I jump out loud, naming what was left without cover: a
  # silent jump is indistinguishable from a test that has passed.
  printf '  — pulado: sem `docker compose` nesta máquina\n'
  printf '     NÃO foi medido: se o .env gerado pelo envq é legível pelo `env_file:` do compose\n'
  printf '     (é o consumidor pelo qual o defeito do apóstrofo passou; os outros dois acima rodaram)\n'
else
  DC_DIR="$(mktemp -d)"
  cat > "$DC_DIR/docker-compose.yml" <<'YML'
services:
  app:
    image: alpine:3.20
    env_file: .env
YML
  dc_ok() {  # dc_ok <description> <value>
    local desc="$1" val="$2" err rc kit="$PWD"
    if ! env_fixture "$DC_DIR" "$kit" "$val"; then
      printf '  ✗ %s — o envq não gerou .env nenhum\n' "$desc"; fail=1; return
    fi
    err="$(cd "$DC_DIR" && docker compose config -q 2>&1)"; rc=$?
    if [ $rc -eq 0 ]; then printf '  ✓ %s\n' "$desc"
    else printf '  ✗ %s — o Compose recusou o .env (rc=%s)\n     %s\n' "$desc" "$rc" "$(printf '%s' "$err" | head -1)"; fail=1; fi
  }
  for _caso in "${ENV_CASOS[@]}"; do dc_ok "${_caso%%|*}" "${_caso#*|}"; done
  unset _caso

  # POSITIVE CONTROL. Without it, the above cases would be void: a `docker
  # compose config` that ignored env_file, or an empty .env, would also
  # output rc=0. Here the OLD format is written by hand — it's what the kit
  # recorded before 2026-08 — and MUST be rejected. If one day this turns
  # green, Compose now accepts `'\''` and the reason for the existence of the
  # new encoding has changed: re-read the envq comment before changing anything.
  cat > "$DC_DIR/.env" <<'EOF'
APP_NAME='Sant'\''Ana Odontologia'
EOF
  if (cd "$DC_DIR" && docker compose config -q >/dev/null 2>&1); then
    printf '  ✗ controle positivo: o Compose ACEITOU o formato antigo de aspas simples\n'
    printf '     os casos acima deixaram de distinguir o defeito da correção\n'; fail=1
  else
    printf '  ✓ controle positivo: o formato ANTIGO (aspas simples) é recusado pelo Compose\n'
  fi
  rm -rf "$DC_DIR"
fi

echo "retrocompatibilidade: o .env de uma instalação antiga continua legível"
# Whoever installed before 2026-08 has a .env in single quotes with `'\''`, and
# it is NOT rewritten when updating: update.sh only changes APP_IMAGE and
# APP_PULL_POLICY (:159 and :165) and leaves the other keys as they were. If the
# single quote branch of load_env disappears in a "agora é tudo aspas duplas",
# the new kit starts returning a password and connection string with four more
# characters, and the old installation breaks during the update, far from any clue.
#
# The fixture is handwritten, in the OLD format, on purpose: generating it with
# today's envq would measure today's format and have nothing backwards compatible.
TMP_LEGADO="$(mktemp -d)"
cat > "$TMP_LEGADO/.env" <<'EOF'
APP_NAME='Sant'\''Ana Odontologia'
SENHA_LEGADA='se'\''nha com espaço'
DB_LEGADA='postgresql://postgres.abc:p%40ss@aws-1-sa-east-1.pooler.supabase.com:5432/postgres'
CIFRAO_LEGADO='p$ass'
EOF
( . ./_common.sh
  load_env "$TMP_LEGADO/.env"
  eq() { if [ "$2" = "$3" ]; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s  esperava [%s] obteve [%s]\n' "$1" "$3" "$2"; exit 1; fi; }
  eq "nome antigo com apóstrofo"   "$APP_NAME"      "Sant'Ana Odontologia"
  eq "senha antiga com apóstrofo"  "$SENHA_LEGADA"  "se'nha com espaço"
  eq "connection string antiga"    "$DB_LEGADA"     'postgresql://postgres.abc:p%40ss@aws-1-sa-east-1.pooler.supabase.com:5432/postgres'
  eq "cifrão antigo não expande"   "$CIFRAO_LEGADO" 'p$ass'
) || fail=1
rm -rf "$TMP_LEGADO"

echo "cron: instalar uma instância não pode silenciar a outra"
# Fixture = the REAL crontab of a VPS with production running (the
# Bearer replaced by placeholder). The old filter was `grep -v
# 'event-log-drain'`, which matched the line of ANY installation: uploading a
# second instance on the same machine erased the two lines of the first, silently.
CRONTAB_VIZINHO='0 8 * * * /root/trend-radar/run_full_vps.sh
* * * * * curl -fsS -H "Authorization: Bearer SEGREDO" "https://crm.deskcomm.com.br/api/v1/cron/event-log-drain" >/dev/null 2>&1
*/5 * * * * cd /root/Aula-Youtube/DeskcommCRM && bash hostgator-setup-kit/agent.sh >/dev/null 2>&1'

cron_ok() {  # cron_ok <description> <esperado_no_resultado> <marker> <legacy> <linha_nova>
  local desc="$1" espera="$2" marcador="$3" legado="$4" nova="$5" out
  out="$(printf '%s\n' "$CRONTAB_VIZINHO" | cron_merge "$marcador" "$legado" "$nova")"
  if grep -qF -e "$espera" <<<"$out"; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s\n     sumiu do crontab: %s\n' "$desc" "$espera"; fail=1; fi
}
NOVO_TAG='# deskcomm:/root/instalacao-nova'
NOVA_URL='https://crm-novo.exemplo.com.br/api/v1/cron/event-log-drain'
cron_ok "o drain do vizinho sobrevive"  'crm.deskcomm.com.br/api/v1/cron/event-log-drain' \
        "$NOVO_TAG" "$NOVA_URL" "* * * * * curl \"$NOVA_URL\" $NOVO_TAG"
cron_ok "o agente do vizinho sobrevive" 'cd /root/Aula-Youtube/DeskcommCRM && bash hostgator-setup-kit/agent.sh' \
        "$NOVO_TAG" "cd /root/instalacao-nova && bash hostgator-setup-kit/agent.sh" \
        "*/5 * * * * cd /root/instalacao-nova && bash hostgator-setup-kit/agent.sh $NOVO_TAG"
cron_ok "a linha alheia (trend-radar) sobrevive" '/root/trend-radar/run_full_vps.sh' \
        "$NOVO_TAG" "$NOVA_URL" "* * * * * curl \"$NOVA_URL\" $NOVO_TAG"

# Re-running the SAME installation replaces the line itself instead of
# stacking — including the legacy, written before the marker existed.
reexec="$(printf '%s\n' "$CRONTAB_VIZINHO" | cron_merge '# deskcomm:/root/Aula-Youtube/DeskcommCRM' \
          'cd /root/Aula-Youtube/DeskcommCRM && bash hostgator-setup-kit/agent.sh' \
          '*/5 * * * * cd /root/Aula-Youtube/DeskcommCRM && bash hostgator-setup-kit/agent.sh # deskcomm:/root/Aula-Youtube/DeskcommCRM')"
n_agent="$(printf '%s\n' "$reexec" | grep -cF 'hostgator-setup-kit/agent.sh')"
if [ "$n_agent" = 1 ]; then printf '  ✓ re-executar a mesma instalação não duplica a linha\n'
else printf '  ✗ re-executar duplicou: %s linhas de agent.sh\n' "$n_agent"; fail=1; fi

# The TWO lines of the same installation must coexist. With just one
# marker per installation (without the paper), the second function to be
# run erased the line of the first — both matched the same marker.
# Measured on the VPS: after installing, only the agent was left, and the
# CRM was left WITHOUT the event drain, with the entire automation
# stopped in silence. This test runs both in sequence, as the installation does.
DIR=/root/instalacao-nova
TAG_DRAIN="# deskcomm:${DIR}:drain"; TAG_AGENT="# deskcomm:${DIR}:agent"
L_DRAIN="* * * * * curl \"https://novo.exemplo.com.br/api/v1/cron/event-log-drain\" $TAG_DRAIN"
L_AGENT="*/5 * * * * cd ${DIR} && bash hostgator-setup-kit/agent.sh $TAG_AGENT"
depois_drain="$(printf '%s\n' "$CRONTAB_VIZINHO" | cron_merge "$TAG_DRAIN" 'https://novo.exemplo.com.br/api/v1/cron/event-log-drain' "$L_DRAIN")"
depois_agent="$(printf '%s\n' "$depois_drain" | cron_merge "$TAG_AGENT" "cd ${DIR} && bash hostgator-setup-kit/agent.sh" "$L_AGENT")"
# Count the TWO lines by what they do (the drain URL, the
# agent cd), not by the format of the marker: an assertion
# about the marker would disapprove a harmless format change and
# miss what matters, which is that the two tasks remain scheduled.
tem_drain="$(printf '%s\n' "$depois_agent" | grep -cF 'novo.exemplo.com.br/api/v1/cron/event-log-drain')"
tem_agent="$(printf '%s\n' "$depois_agent" | grep -cF "cd ${DIR} && bash hostgator-setup-kit/agent.sh")"
if [ "$tem_drain" -ge 1 ] && [ "$tem_agent" -ge 1 ]; then
  printf '  ✓ drain e agente da mesma instalação coexistem\n'
else
  printf '  ✗ uma apagou a outra (drain=%s, agente=%s — esperava 1 de cada)\n' "$tem_drain" "$tem_agent"; fail=1
fi

echo "cron: o segredo não vai para a linha do crontab (nem para o syslog)"
# Ubuntu's `cron` logs the command line of each execution to syslog. With Bearer
# written on the line, the secret of the cron routes went to the log every
# minute — measured on a production VPS in 2026-09-17: 24.827 lines in the journal.
# The scenario starts from the LEGACY line, which every existing installation has.
TMP_CRON="$(mktemp -d)"
(
  . ./_common.sh
  # Double in FUNCTION, not PATH: `command -v crontab` and both sides of the pipe
  # see the function, and the real crontab of whoever runs the suite is never played.
  crontab() {
    case "${1:-}" in
      -l) [ -f "$TMP_CRON/crontab" ] || return 1; cat "$TMP_CRON/crontab" ;;
      -)  cat > "$TMP_CRON/crontab.novo" && mv "$TMP_CRON/crontab.novo" "$TMP_CRON/crontab" ;;
    esac
  }
  step() { :; }; psql_run() { :; }
  PROJECT_DIR="$TMP_CRON/projeto"; mkdir -p "$PROJECT_DIR"
  NEXT_PUBLIC_APP_URL="https://crm.exemplo.com.br"
  URL="$NEXT_PUBLIC_APP_URL/api/v1/cron/event-log-drain"
  printf '* * * * * curl -fsS -H "Authorization: Bearer segredo-velho-a1b2c3" "%s" >/dev/null 2>&1 # deskcomm:%s:drain\n' \
    "$URL" "$PROJECT_DIR" > "$TMP_CRON/crontab"
  CAB="$PROJECT_DIR/.env.cron-drain"
  checa() { if eval "$2"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; exit 1; fi; }

  INTERNAL_CRON_SECRET="segredo-novo-9f8e7d"; INTERNAL_SECRET=""
  setup_event_log_drain_cron >/dev/null 2>&1
  checa "a linha do drain continua existindo (controle de vacuidade)" \
    '[ "$(grep -cF "$URL" "$TMP_CRON/crontab")" = 1 ]'
  checa "nenhuma linha do crontab carrega o segredo novo" \
    '! grep -qF "segredo-novo-9f8e7d" "$TMP_CRON/crontab"'
  checa "a linha legada, com o segredo velho, foi substituída" \
    '! grep -qF "segredo-velho-a1b2c3" "$TMP_CRON/crontab"'
  # Since #2235 the host line no longer loads `curl`: it calls
  # WATCHMAN (`hostgator-setup-kit/drain-watchdog.sh`), which only
  # triggers the drain when the `scheduler` container of this
  # installation is not up. The secret remains offline — whoever reads the
  # header becomes the script, and the two halves are charged separately so
  # the secret doesn't return to the crontab because no one looked the other way.
  checa "a linha chama o vigia do dreno (e não um curl solto)" \
    'grep -F "$URL" "$TMP_CRON/crontab" | grep -qF "drain-watchdog.sh" && ! grep -F "$URL" "$TMP_CRON/crontab" | grep -q "curl "'
  checa "o vigia lê o cabeçalho do arquivo" \
    'grep -qF -- "-H @\"\$cabecalho\"" ./drain-watchdog.sh' 
  checa "o arquivo tem o cabeçalho que a rota espera" \
    '[ "$(cat "$CAB")" = "Authorization: Bearer segredo-novo-9f8e7d" ]'
  # `stat -c` is GNU; on macOS the equivalent is `stat -f '%Lp'` (same form used below in
  # this file). On Windows, Git Bash's `stat` does not reflect chmod; in CI, Linux, reflects.
  checa "o arquivo nasce só para o dono (600)" \
    '[ "$(stat -c "%a" "$CAB" 2>/dev/null || stat -f "%Lp" "$CAB" 2>/dev/null)" = 600 ]'

  # Changing the secret in `.env` and running the update again is the entire rotation.
  INTERNAL_CRON_SECRET="segredo-rotacionado-4c3b2a"
  setup_event_log_drain_cron >/dev/null 2>&1
  checa "rodar de novo com segredo novo regrava o arquivo" \
    '[ "$(cat "$CAB")" = "Authorization: Bearer segredo-rotacionado-4c3b2a" ]'
  checa "e não empilha linha no crontab" \
    '[ "$(grep -cF "$URL" "$TMP_CRON/crontab")" = 1 ]'
) || fail=1
rm -rf "$TMP_CRON"

echo "provisionamento do Supabase: senha do banco"
# Two distinct tests, because the defect and the contract live in different
# places — and the first test I wrote here was VACUUM because it didn't separate them.
#
# (1) CALL SITE. The bug was the assignment in the scope of the script: with
#     pipefail, `tr`'s SIGPIPE changed the assignment status and `set -e` killed
#     everything, right after the password existed. Measured: the same pipe INSIDE
#     a function survives (the status becomes that of the final printf), in the
#     scope it leaves 141. So testing the function doesn't capture the regression
#     that matters — what does is run the script and require it to GET to the next
#     step. The 3 step prints the title before touching the network, so the assertion
#     does not depend on the API responding (and the token here is purposefully invalid).
saida="$(SUPABASE_ACCESS_TOKEN=token-invalido-de-teste SUPABASE_ORG_ID=org-de-teste \
         SUPABASE_PROVISION_STATE="$SUITE_TMP/senha-do-teste.env" \
         bash ./supabase-provision.sh "Projeto de Teste" sa-east-1 2>&1 || true)"
if grep -qF 'Creating project' <<<"$saida"; then
  printf '  ✓ o script passa da geração da senha e chega ao passo de criar\n'
else
  printf '  ✗ o script MORREU antes de criar o projeto (o defeito voltou)\n'
  printf '     última linha vista: %s\n' "$(printf '%s' "$saida" | sed -E 's/\x1b\[[0-9;]*m//g' | grep -v '^$' | tail -1)"
  fail=1
fi

# (2) Password AGREEMENT. It goes into the connection string: a '@' or '/'
#     here breaks the host in the middle, and the error would only appear in psql.
senha="$(bash -c 'set -euo pipefail; SUPABASE_PROVISION_LIB=1 . ./supabase-provision.sh; gen_db_pass' 2>/dev/null)"
if [ "${#senha}" = 32 ]; then printf '  ✓ 32 caracteres\n'
else printf '  ✗ senha com %s caracteres, esperava 32\n' "${#senha}"; fail=1; fi
case "$senha" in
  *[!A-Za-z0-9]*) printf '  ✗ tem caractere que quebra a connection string\n'; fail=1;;
  '')             printf '  ✗ senha vazia\n'; fail=1;;
  *)              printf '  ✓ só alfanuméricos (não parte a connection string)\n';;
esac

echo "provisionamento do Supabase: leitura das chaves e senha do banco"
# WHY DO THESE SCENARIOS EXIST (issue #856): GET /projects/<ref>/api-keys
# started to return `api_key` BEFORE `name`, and the old reading matched
# `"name":"anon"` and only then looked for `api_key` in what came AFTER, up
# to `}`. The day the API changed, step 5 died with "Não consegui ler
# anon/service_role" in a project ALREADY created — and the database password,
# which only existed in the process's memory, went with it (the free plan slot too).
#
# That's why the scenarios below run the ENTIRE SCRIPT against a fake API
# (doubles of curl and docker in the PATH, nothing network): proving that the
# read function reads does not prove that the installation stops dying at step 5,
# and it is the entire script that the installer runs. CONTROL is the answer in
# the OLD order (the one that always worked) and the OPPOSITE SCENARIO is the
# answer WITHOUT the keys — which has to die, and die leaving the password on the disk.
PROV_TMP="$SUITE_TMP/provisionamento"
KIT_DIR="$(pwd)"
mkdir -p "$PROV_TMP/bin" "$PROV_TMP/proj"
cat > "$PROV_TMP/bin/curl" <<'DUBLECURL'
#!/usr/bin/env bash
# Dublê de curl: responde o que o supabase-provision.sh pergunta, a partir da
# fixture que o cenário apontou em DUBLE_CHAVES. A ordem dos casos importa —
# .../api-keys também casa com */projects/*, e vem primeiro.
url=""
for a in "$@"; do case "$a" in https://api.supabase.com/*) url="$a" ;; esac; done
case "$url" in
  */api-keys)   cat "${DUBLE_CHAVES:?dublê de curl sem DUBLE_CHAVES}" ;;
  */projects/*) printf '{"status":"ACTIVE_HEALTHY"}' ;;
  */projects)   printf '{"ref":"%s"}' "${DUBLE_REF:-abcdefghijklmnop}" ;;
  *)            printf '{"message":"dublê sem resposta para %s"}' "$url"; exit 22 ;;
esac
DUBLECURL
cat > "$PROV_TMP/bin/docker" <<'DUBLEDOCKER'
#!/usr/bin/env bash
# Dublê de docker: o passo 6 PROVA cada host de pooler com uma conexão real.
# Aqui o primeiro candidato responde — o teste não é sobre o pooler, é sobre a
# senha chegar inteira até lá.
printf '%s\n' "$*" >> "${DOCKER_LOG:-/dev/null}"
exit 0
DUBLEDOCKER
chmod +x "$PROV_TMP/bin/curl" "$PROV_TMP/bin/docker"

# Fixtures: the essentials of each form of the response (obviously test values).
cat > "$PROV_TMP/chaves-ordem-nova.json" <<'JSON'
[{"api_key":"chave-anon-nova","id":"a1","type":"publishable","name":"anon"},{"api_key":"chave-service-nova","id":"a2","type":"secret","name":"service_role"}]
JSON
cat > "$PROV_TMP/chaves-ordem-antiga.json" <<'JSON'
[{"id":"a1","name":"anon","api_key":"chave-anon-antiga"},{"id":"a2","name":"service_role","api_key":"chave-service-antiga"}]
JSON
cat > "$PROV_TMP/chaves-sem-as-chaves.json" <<'JSON'
[{"api_key":"chave-de-outra-coisa","id":"a1","name":"outra"}]
JSON

# rodar_prov <keys> <project> <state file> [enforced
#   password] → stdout at $PROV_TMP/out, stderr at $PROV_TMP/err,
#     code at $prov_rc. The two channels are separated because it is
#     stdout (the 4 lines of the .env) that loads the password in
#     clear, and stderr is the visual summary — which cannot load it.
prov_rc=0
rodar_prov() {
  ( cd "$PROV_TMP/proj" && env PATH="$PROV_TMP/bin:$PATH" \
      SUPABASE_ACCESS_TOKEN=token-de-teste SUPABASE_ORG_ID=org-de-teste \
      SUPABASE_DB_PASS="${4:-}" SUPABASE_PROVISION_STATE="$3" \
      DUBLE_CHAVES="$1" DUBLE_REF=abcdefghijklmnop DOCKER_LOG="$PROV_TMP/docker.log" \
      bash "$KIT_DIR/supabase-provision.sh" "$2" sa-east-1 ) >"$PROV_TMP/out" 2>"$PROV_TMP/err"
  prov_rc=$?
}
senha_do_estado() { [ -f "$1" ] && sed -n "s/^SUPABASE_DB_PASS='\(.*\)'$/\1/p" "$1" | head -1 || true; }
url_do_estado() { grep -qF "postgres.abcdefghijklmnop:$1@aws-0-sa-east-1.pooler.supabase.com:5432/postgres" "$2"; }

# (1) THE ISSUE CASE: api_key BEFORE name. The assertion charges the
#     VALUE read, not the presence of the line — presence would pass with any key.
rodar_prov "$PROV_TMP/chaves-ordem-nova.json" "Projeto de Teste" "$PROV_TMP/estado-novo"
if [ "$prov_rc" -eq 0 ] \
   && grep -qF "NEXT_PUBLIC_SUPABASE_ANON_KEY='chave-anon-nova'" "$PROV_TMP/out" \
   && grep -qF "SUPABASE_SERVICE_ROLE_KEY='chave-service-nova'" "$PROV_TMP/out"; then
  printf '  ✓ lê as chaves com api_key ANTES de name (o defeito da #856 não volta)\n'
else
  printf '  ✗ não leu as chaves na ordem nova (rc=%s)\n' "$prov_rc"
  printf '     o script disse: %s\n' "$(sed -E 's/\x1b\[[0-9;]*m//g' "$PROV_TMP/err" | grep -v '^$' | tail -2 | tr '\n' ' ')"
  fail=1
fi

# (2) The other half of the issue: the database password. It must exist in a 600
#     file, with 32 characters, and be EXACTLY the one entered in the connection string.
senha1="$(senha_do_estado "$PROV_TMP/estado-novo")"
# `stat -c` is GNU; on macOS the equivalent is `stat -f '%Lp'`. Without the second branch, the
# assertion below fails on the trier's machine (`|| printf '?'` swallows the error
# and the mode becomes '?'), with a ✗ that is not repairable. Measured in
# Darwin 25.4.0: `stat -c '%a' /etc/hosts` → "stat: illegal option -- c".
modo1="$(stat -c '%a' "$PROV_TMP/estado-novo" 2>/dev/null || stat -f '%Lp' "$PROV_TMP/estado-novo" 2>/dev/null || printf '?')"
if [ "${#senha1}" -eq 32 ] && [ "$modo1" = 600 ] && url_do_estado "$senha1" "$PROV_TMP/out"; then
  printf '  ✓ senha guardada em 600 e é a mesma que foi para a connection string\n'
else
  printf '  ✗ a senha não sobreviveu (caracteres=%s, modo=%s)\n' "${#senha1}" "$modo1"
  fail=1
fi

# (3) And it DOES NOT appear in the visual summary: those who install it usually send a
#     printout asking for help, and the database password gives direct access to the database.
if [ -n "$senha1" ] && grep -qF "$senha1" "$PROV_TMP/err"; then
  printf '  ✗ a senha apareceu em claro no resumo (stderr)\n'; fail=1
else
  printf '  ✓ o resumo visual segue mascarado (senha só no arquivo e no .env)\n'
fi

# (4) CONTROL: OLD order continues to work. Without this scenario,
#     a fix that only knew how to read the new order would pass the
#     #856 test and break where the API still responds in the old order.
rodar_prov "$PROV_TMP/chaves-ordem-antiga.json" "Projeto de Teste" "$PROV_TMP/estado-antigo"
if [ "$prov_rc" -eq 0 ] \
   && grep -qF "NEXT_PUBLIC_SUPABASE_ANON_KEY='chave-anon-antiga'" "$PROV_TMP/out" \
   && grep -qF "SUPABASE_SERVICE_ROLE_KEY='chave-service-antiga'" "$PROV_TMP/out"; then
  printf '  ✓ lê as chaves também com name antes de api_key (ordem antiga)\n'
else
  printf '  ✗ a ordem antiga parou de funcionar (rc=%s)\n' "$prov_rc"; fail=1
fi

# (5) OPPOSITE SCENARIO: response WITHOUT anon/service_role (API changed again, or token
#     from another organization). The right thing to do is to DIE — and die saying where
#     the password was, so that no one can recreate the project and burn the second free wave.
rodar_prov "$PROV_TMP/chaves-sem-as-chaves.json" "Projeto de Teste" "$PROV_TMP/estado-sem-chaves"
falou_motivo=""; grep -qF "I couldn't read anon/service_role" "$PROV_TMP/err" && falou_motivo=1
falou_onde=""
[ -f "$PROV_TMP/estado-sem-chaves" ] && grep -qF 'the database password is stored in' "$PROV_TMP/err" && falou_onde=1
if [ "$prov_rc" -ne 0 ] && [ -n "$falou_motivo" ] && [ -n "$falou_onde" ]; then
  printf '  ✓ resposta sem as chaves morre pelo motivo certo e diz onde a senha ficou\n'
else
  printf '  ✗ esperava morrer dizendo o motivo e onde a senha ficou (rc=%s, motivo=%s, caminho=%s)\n' \
    "$prov_rc" "${falou_motivo:-não}" "${falou_onde:-não}"; fail=1
fi

# (6) RESUMED: running again with the SAME file and the SAME project reuses the
#     password. Generating another one here is what would leave the database with an orphan password.
senha_antes="$(senha_do_estado "$PROV_TMP/estado-sem-chaves")"
rodar_prov "$PROV_TMP/chaves-ordem-nova.json" "Projeto de Teste" "$PROV_TMP/estado-sem-chaves"
if [ "$prov_rc" -eq 0 ] && [ -n "$senha_antes" ] && url_do_estado "$senha_antes" "$PROV_TMP/out"; then
  printf '  ✓ a retomada reaproveita a senha guardada em vez de gerar outra\n'
else
  printf '  ✗ a retomada trocou a senha do banco\n'; fail=1
fi

# (7) OPPOSITE SCENARIO of reuse: ANOTHER project in the same file
#     has to get a new password — saving by machine would repeat the
#     database password between two clients provisioned on the same VPS.
rodar_prov "$PROV_TMP/chaves-ordem-nova.json" "Outro Projeto" "$PROV_TMP/estado-sem-chaves"
senha_outro="$(senha_do_estado "$PROV_TMP/estado-sem-chaves")"
if [ "$prov_rc" -eq 0 ] && [ -n "$senha_outro" ] && [ "$senha_outro" != "$senha_antes" ]; then
  printf '  ✓ outro projeto no mesmo arquivo gera outra senha (não repete credencial)\n'
else
  printf '  ✗ outro projeto reaproveitou a senha do anterior\n'; fail=1
fi

# (8) SUPABASE_DB_PASS imposed: the valid one is the one included in
#     the connection string; the one with the URL character (@, :) dies
#     warning WHY — it comes in raw, without percent-encoding, and the
#     error would only appear in psql at step 6, looking like a network problem.
rodar_prov "$PROV_TMP/chaves-ordem-nova.json" "Projeto de Teste" "$PROV_TMP/estado-imposta" "senha-imposta-1"
if [ "$prov_rc" -eq 0 ] && url_do_estado "senha-imposta-1" "$PROV_TMP/out"; then
  printf '  ✓ SUPABASE_DB_PASS imposta é a que vai para a connection string\n'
else
  printf '  ✗ SUPABASE_DB_PASS imposta não chegou à connection string\n'; fail=1
fi
rodar_prov "$PROV_TMP/chaves-ordem-nova.json" "Projeto de Teste" "$PROV_TMP/estado-imposta2" "senha@com@arroba"
if [ "$prov_rc" -ne 0 ] && grep -qF 'partiria o host' "$PROV_TMP/err"; then
  printf '  ✓ SUPABASE_DB_PASS com caractere que quebra a URL morre explicando\n'
else
  printf '  ✗ SUPABASE_DB_PASS inválida passou (rc=%s)\n' "$prov_rc"; fail=1
fi

echo "e-mails de acesso: marca-emails.sh"
# WHY THIS BLOCK EXISTS: The account confirmation email is the FIRST
# artifact a reseller customer receives, and it is assembled by a THIRD
# PARTY process (the GoTrue). No app testing can achieve this — the
# only way to monitor this is to exercise the script that pushes the text.
#
# The cases below cover everything you can prove WITHOUT networking:
# rendering, escaping, and the three outputs that cannot bring down the
# installation. The networked path (PATCH + reread) was measured by hand
# against the Management API in 2026-08-14 and is declared in the script header.
ME_TMP="$(mktemp -d)"

# (1) Without token, 0 comes out and TEACHES the manual step. This is the common case:
#     whoever creates the project on the panel and pastes the 4 credentials never had any tokens.
saida_me="$(SUPABASE_ACCESS_TOKEN= bash ./marca-emails.sh --env /dev/null 2>&1)"; rc_me=$?
if [ $rc_me -ne 0 ]; then
  printf '  ✗ sem token o script saiu %s — ele NÃO pode derrubar o install.sh\n' "$rc_me"; fail=1
else
  printf '  ✓ sem token: sai 0 (a instalação continua)\n'
fi
if grep -q 'SUPABASE_ACCESS_TOKEN' <<<"$saida_me"; then
  printf '  ✓ sem token: diz qual é a chave que falta\n'
else
  printf '  ✗ sem token: a mensagem não nomeia SUPABASE_ACCESS_TOKEN\n'; fail=1
fi
# The manual step must teach `&`. It was a `?` in this same recipe (in
# the deploy doc) that recorded the broken link in the production project.
if grep -q '{{ .RedirectTo }}&token_hash' <<<"$saida_me"; then
  printf '  ✓ sem token: o passo manual ensina o separador & (nunca ?)\n'
else
  printf '  ✗ sem token: o passo manual não mostra o link com &\n'; fail=1
fi

# (2) Supabase OWN (self-hosted) does not have a Management API: with token and
#     everything, the right thing to do is teach the GoTrue way, not try a PATCH that doesn't exist.
saida_me="$(SUPABASE_ACCESS_TOKEN=sbp_de_teste NEXT_PUBLIC_SUPABASE_URL=https://supabase.meucliente.com.br \
            bash ./marca-emails.sh --env /dev/null 2>&1)"; rc_me=$?
if [ $rc_me -eq 0 ] && grep -q 'GOTRUE_MAILER_TEMPLATES' <<<"$saida_me"; then
  printf '  ✓ Supabase próprio: sai 0 e manda para o caminho do GoTrue\n'
else
  printf '  ✗ Supabase próprio: rc=%s, mensagem sem GOTRUE_MAILER_TEMPLATES\n' "$rc_me"; fail=1
fi

# (2b) CONTRACT, and not style preference: `GOTRUE_MAILER_TEMPLATES_*`
#      only accepts http URL(s). The GoTrue pastes at the end of the SITE_URL
#      everything that doesn't start with `http` and looks for HTTP
#      (supabase/auth v2.196.0, internal/mailer/templatemailer/template.go:456) — so a path of
#      file gives no error: it makes GoTrue ask for `https://DOMINIO/opt/...`,
#      receive the HTML of the login screen and send THAT to the inbox.
#      It happened on a real installation at 2026-09-09 and Gmail marked
#      it as phishing. We scanned the entire kit because three scripts
#      print these lines today (install.sh, marca-emails.sh,
#      healthcheck.sh) and the fourth one that appears will not remember this paragraph.
fora_do_contrato="$(grep -rhoE 'GOTRUE_MAILER_TEMPLATES_[A-Z]+=[^ "'"'"']*' ./*.sh \
                    | grep -vE '=(https?://|\$\{[A-Za-z_]+:-https?://)' || true)"
if [ -z "$fora_do_contrato" ]; then
  printf '  ✓ todo GOTRUE_MAILER_TEMPLATES_* que o kit imprime é URL http(s)\n'
else
  printf '  ✗ o kit imprime GOTRUE_MAILER_TEMPLATES_* que NÃO é URL http(s):\n'
  printf '%s\n' "$fora_do_contrato" | sed 's/^/      /'
  fail=1
fi

# (2c) healthcheck VACUITY: it decides "o app serve o molde
#      certo" by looking for `token_hash={{ .TokenHash }}` in the route
#      response. If the mold generator stops emitting this string, the
#      probe starts responding "versão anterior à correção" for ALL
#      installations — including the correct ones — and no one notices,
#      because the warning is plausible. This case ties both sides together.
assinatura='token_hash={{ .TokenHash }}'
if grep -qF "$assinatura" ./healthcheck.sh \
   && grep -qF "$assinatura" ../lib/email/templates/acesso-gotrue.ts; then
  printf '  ✓ a sonda do healthcheck procura a assinatura que o molde emite\n'
else
  printf '  ✗ healthcheck e lib/email/templates/acesso-gotrue.ts discordam da assinatura\n'; fail=1
fi

# (3) EMPTY: the models on the disk need to HAVE the placeholder, otherwise the
#     case (4) would compare the absence of a mark with the absence of a mark and pass.
for modelo in ../supabase/templates/confirmation.html ../supabase/templates/recovery.html; do
  if grep -q '__APP_NAME__' "$modelo"; then
    printf '  ✓ %s tem __APP_NAME__ para substituir\n' "$(basename "$modelo")"
  else
    printf '  ✗ %s NÃO tem __APP_NAME__ — a substituição abaixo não prova nada\n' "$(basename "$modelo")"; fail=1
  fi
done

# (4) Render a HOSTILE name. `&` on the right-hand side of `sed` (or
#     `${x//p/r}` in bash 5.2) means "o trecho casado" — measured: `Loja
#     <b>Top</b> & Cia` produced `Loja <lt;b>gt;Top…`. A raw `<b>` would
#     inject markup into every reseller customer's email body.
SUPABASE_ACCESS_TOKEN= APP_NAME='Loja <b>Top</b> & Cia' APP_ACCENT_HEX='#f2c94c' \
  bash ./marca-emails.sh --env /dev/null --render-em "$ME_TMP/render" >/dev/null 2>&1
rend="$ME_TMP/render/confirmation.html"
if [ ! -f "$rend" ]; then
  printf '  ✗ --render-em não escreveu confirmation.html\n'; fail=1
else
  if grep -q '__APP_NAME__\|__ACCENT__\|__ACCENT_FG__' "$rend"; then
    printf '  ✗ sobrou placeholder no HTML renderizado: %s\n' "$(grep -o '__[A-Z_]*__' "$rend" | sort -u | tr '\n' ' ')"; fail=1
  else
    printf '  ✓ nenhum placeholder sobrou no HTML renderizado\n'
  fi
  if grep -qF 'Loja &lt;b&gt;Top&lt;/b&gt; &amp; Cia' "$rend"; then
    printf '  ✓ o nome da marca sai escapado (nada de markup injetado no e-mail)\n'
  else
    printf '  ✗ o nome da marca NÃO saiu escapado: %s\n' "$(grep -o 'Sua conta no [^.]*' "$rend" | head -1)"; fail=1
  fi
  # Yellow is light: white text on top would be unreadable. It's the exact case that the
  # fixed `#ffffff` produced — and it's the brand that a dealer sticks on without warning.
  if grep -q 'color: #171f15' "$rend"; then
    printf '  ✓ accent claro (#f2c94c) escolhe texto ESCURO\n'
  else
    printf '  ✗ accent claro não escolheu texto escuro: %s\n' "$(grep -o 'background: #f2c94c[^"]*' "$rend" | head -1)"; fail=1
  fi
  # The maintenance note at the top of the model talks about placeholder and
  # --render-em: it is addressed to whoever edits the repository, not to the end client.
  if grep -q 'MODELO — os' "$rend"; then
    printf '  ✗ a nota interna do modelo foi junto para dentro do e-mail\n'; fail=1
  else
    printf '  ✓ a nota interna do modelo fica fora do e-mail\n'
  fi
fi

# (5) The light/dark pair: dark accent must choose WHITE. Without this case,
#     a `frente_sobre` that always returned "#171f15" would pass in the case (4).
SUPABASE_ACCESS_TOKEN= APP_NAME='Marca Escura' APP_ACCENT_HEX='#0b3d2e' \
  bash ./marca-emails.sh --env /dev/null --render-em "$ME_TMP/escuro" >/dev/null 2>&1
if grep -q 'color: #ffffff' "$ME_TMP/escuro/confirmation.html" 2>/dev/null; then
  printf '  ✓ accent escuro (#0b3d2e) escolhe texto BRANCO\n'
else
  printf '  ✗ accent escuro não escolheu texto branco\n'; fail=1
fi

# (6) Invalid hex in .env cannot become broken CSS in email: it falls into
#     the product's accent, which is the same floor as lib/branding/saida.ts.
SUPABASE_ACCESS_TOKEN= APP_NAME='Marca Torta' APP_ACCENT_HEX='verde-limão' \
  bash ./marca-emails.sh --env /dev/null --render-em "$ME_TMP/torto" >/dev/null 2>&1
if grep -q 'background: #506d48; background: #506d48' "$ME_TMP/torto/confirmation.html" 2>/dev/null; then
  printf '  ✓ APP_ACCENT_HEX inválido cai no accent do produto\n'
else
  printf '  ✗ APP_ACCENT_HEX inválido virou CSS inválido: %s\n' \
    "$(grep -o 'background: [^;]*;' "$ME_TMP/torto/confirmation.html" 2>/dev/null | head -2 | tr '\n' ' ')"; fail=1
fi

rm -rf "$ME_TMP"

# (7) The color VALIDATOR, at install.sh — the other end of the (4)-(6)
#     cases. `v_hex` is narrow on purpose: it ONLY accepts `#` + 6 digits, which
#     is the only form that `case` of `marca-emails.sh:125` recognizes. The app's
#     `ehHexValido` (`lib/branding/rampa.ts:49`) accepts four more (`#abc`, `abc`,
#     `aabbcc`), and letting them pass here would produce the worst outcome: the
#     color of the dealer on the screen and the green of the product in the first
#     email — split-brain that no one notices, because each half looks right on its own.
ok "cor em hex de 6 dígitos"                pass   v_hex "#7a5cd6"
ok "cor vazia (Enter) — o campo é opcional" pass   v_hex ""
ok "nome de cor não é hex"                  reject v_hex "verde-limão" "6 digits"
ok "hex de 3 dígitos: o e-mail não o lê"    reject v_hex "#7a5"        "6 digits"

# (8) LOOP REGRESSION. The clean VPS integration case already proves
#     the behavior (the responded color returns by `load_env`); this one
#     exists to NAME the missing line when that one fails — "a cor não
#     voltou" does not tell the reader that the hole is the list of `envq`.
if grep -qE '^[[:space:]]*envq APP_ACCENT_HEX' install.sh; then
  printf '  ✓ o install.sh grava APP_ACCENT_HEX no .env\n'
else
  printf '  ✗ o install.sh NÃO grava APP_ACCENT_HEX: perguntar sem gravar faz a pessoa\n'
  printf '     responder e perder a resposta na mesma execução (o bloco fecha com `} > .env`,\n'
  printf '     que trunca a partir da lista de envq).\n'; fail=1
fi

echo "proxy reverso: quem está com as portas 80/443"
# The previous version only knew how to search for Traefik. Any other proxy —
# including the Caddy of ANOTHER DeskcommCRM on the same VPS — fell into the "portas
# livres" branch, and the installation continued to the 4 phase to die with "Bind for
# 0.0.0.0:80 failed: port is already allocated". Measured on a VPS with production
# running. dono_das_portas reads what `docker ps` actually prints. Cases with "->" come
# from the actual Ports column; what decides is the side BEFORE the arrow (the HOST
# port). The first version of this looked at the INNER door and got it wrong on both sides.
dono_ok() {  # dono_ok <description> <expected: name|image or empty> <lines of docker ps>
  local desc="$1" esperado="$2" linhas="$3" real
  real="$(printf '%s\n' "$linhas" | dono_das_portas || true)"
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s\n     deu:      [%s]\n     esperava: [%s]\n' "$desc" "$real" "$esperado"; fail=1; fi
}
dono_ok "proxy publicando 80 no host é encontrado" \
  'traefik|infra|traefik:v3.3' 'traefik|infra|traefik:v3.3|0.0.0.0:80->80/tcp, [::]:80->80/tcp'
dono_ok "app em 8080->80 NÃO é ocupante (80 do host livre)" \
  '' 'phpmyadmin|web|phpmyadmin:latest|0.0.0.0:8080->80/tcp'
dono_ok "proxy sem privilégio (80->8080) É ocupante" \
  'traefik|infra|traefik:v3' 'traefik|infra|traefik:v3|0.0.0.0:80->8080/tcp'
dono_ok "Caddy de outro Deskcomm é encontrado" \
  'outro-caddy-1|outro|caddy:2-alpine' 'outro-caddy-1|outro|caddy:2-alpine|0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp'
dono_ok "contêiner sem porta publicada é ignorado" \
  '' 'worker|app|meu/worker|'
dono_ok "só 443 no host também conta" \
  'proxy|infra|nginx' 'proxy|infra|nginx|0.0.0.0:443->443/tcp'
# The scan does NOT exclude anyone else: the caller is the one who decides,
# comparing the project. Deleting here produced a "ocupado por ninguém" — blocking
# with no actionable command — because the bind test has no way to exclude itself.
dono_ok "contêiner desta instalação é IDENTIFICADO (com o projeto)" \
  'crm-caddy-1|meu-projeto|caddy:2-alpine' 'crm-caddy-1|meu-projeto|caddy:2-alpine|0.0.0.0:80->80/tcp'
# Without a compose label, the middle field appears EMPTY — with tab IFS it would
# collapse and the image would disappear, making a Traefik from `docker run` become an intruder.
dono_ok "contêiner sem label de compose mantém a imagem" \
  'meu-traefik||traefik:v3.1' 'meu-traefik||traefik:v3.1|0.0.0.0:80->80/tcp'

echo "proxy reverso: é um Traefik?"
tk_ok() {  # tk_ok <description> <yes|no> <image> <name>
  local desc="$1" esperado="$2" real
  if eh_traefik "${3:-}" "${4:-}"; then real=sim; else real=nao; fi
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (deu %s, esperava %s)\n' "$desc" "$real" "$esperado"; fail=1; fi
}
tk_ok "imagem traefik"                   sim "traefik:v3.3"      "proxy-01"
tk_ok "nome com maiúsculas (TRAEFIK)"    sim "meureg/proxy:3"    "TRAEFIK-PROXY"
tk_ok "coolify-proxy é traefik na imagem" sim "traefik:v2.11"    "coolify-proxy"
tk_ok "caddy não é traefik"              nao "caddy:2-alpine"    "outro-caddy-1"
tk_ok "nginx não é traefik"              nao "nginxproxy/nginx"  "webproxy"

echo "proxy reverso: a decisão"
dec_ok() {  # dec_ok <description> <expected> <busy> <proj_dono> <proj_atual> <img> <name> [owner_tree] [current_tree]
  local desc="$1" esperado="$2" real
  real="$(decide_proxy "${3:-}" "${4:-}" "${5:-}" "${6:-}" "${7:-}" "${8:-}" "${9:-}")"
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (deu %s, esperava %s)\n' "$desc" "$real" "$esperado"; fail=1; fi
}
dec_ok "portas livres → nosso Caddy"        caddy    ""        ""          "crm" ""              ""
# THIS is the case that the review caught: the bind test has no way of
# excluding itself, so on re-execution the ports appear occupied — by our OWN
# Caddy. Treating this as an intruder blocks the installation that the kit
# orders to run again to correct a response, and without even an actionable command.
dec_ok "re-execução: portas com esta mesma instalação" caddy "80 e 443" "crm" "crm" "caddy:2-alpine" "crm-caddy-1"
dec_ok "Caddy de OUTRO Deskcomm → bloqueia" bloqueia "80 e 443" "outro"     "crm" "caddy:2-alpine" "outro-caddy-1"
# The fixture above is named "outro Deskcomm" but uses a DIFFERENT project
# ("outro" vs "crm") — and it is precisely the name of the project that
# does NOT differ in the real case: the compose project is the basename of
# the folder, and every copy of the repo is called DeskcommCRM. Measured
# on a production VPS in 2026-08-24: installing a class in
# /root/apagar7/DeskcommCRM saw the production Caddy in /root/DeskcommCRM with
# the SAME project `deskcommcrm`, completed "é a re-execução" and climbed over
# — switching the CRM database on air without a warning. What distinguishes the
# two is the TREE (label com.docker.compose.project.working_dir), not the name.
dec_ok "cópia irmã: mesmo projeto, OUTRA árvore → bloqueia" \
  bloqueia "80 e 443" "deskcommcrm" "deskcommcrm" "caddy:2-alpine" "deskcommcrm-caddy-1" \
  "/root/DeskcommCRM" "/root/apagar7/DeskcommCRM"
# The other side of the same coin: REAL re-execution is the same tree, and you have
# to keep passing it (it's the path the kit tells you to use to correct an answer).
dec_ok "re-execução real: mesmo projeto, MESMA árvore → segue" \
  caddy "80 e 443" "deskcommcrm" "deskcommcrm" "caddy:2-alpine" "deskcommcrm-caddy-1" \
  "/root/DeskcommCRM" "/root/DeskcommCRM"
# Container without the tree label (compose didn't create it, or
# it's old): you can't say it's a sister copy, and closing it
# here would break legitimate re-execution. Maintains previous
# behavior — port scanning remains the network that catches the rest.
dec_ok "sem árvore conhecida: mantém o comportamento anterior" \
  caddy "80 e 443" "deskcommcrm" "deskcommcrm" "caddy:2-alpine" "deskcommcrm-caddy-1" \
  "" "/root/apagar7/DeskcommCRM"
dec_ok "Traefik da hospedagem → por ele"    traefik  "80 e 443" "coolify"   "crm" "traefik:v3.3"   "coolify-proxy"
dec_ok "ocupante não identificado → bloqueia" bloqueia "80"     ""          "crm" ""              ""
dec_ok "projeto vazio não casa projeto vazio" bloqueia "80"     ""          ""    "nginx"         "web"

echo "proxy reverso: Traefik em MODO HOST (o caso da Hostinger, issue #139)"
# Every fixture above publishes ports, so the entire suite passed
# without testing host-mode proxies — the scenario behind the issue.
# Measured on docker 28.3.2: a `--network host` container has an
# EMPTY Ports column in `docker ps`, even with `-p 80:80` (the
# daemon warns "Published ports are discarded when using host network
# mode"). Positive control: the same nginx on a bridge with `-p
# 8080:80` shows "0.0.0.0:8080->80/tcp". Therefore dono_das_portas NEVER
# finds it — hence a second scan using `docker ps --filter network=host`.
uni_ok() {  # uni_ok <description> <expected: name|project|image or empty> <lines>
  local desc="$1" esperado="$2" linhas="$3" real
  real="$(printf '%s\n' "$linhas" | unico_traefik || true)"
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s\n     deu:      [%s]\n     esperava: [%s]\n' "$desc" "$real" "$esperado"; fail=1; fi
}
# Empty Ports is REAL host mode data, not a forgotten field in the fixture.
uni_ok "Traefik em modo host (Ports vazio) é encontrado" \
  'traefik|hostinger|traefik:v3.3' 'traefik|hostinger|traefik:v3.3|'
uni_ok "entre outros contêineres em modo host, acha o Traefik" \
  'proxy-hostinger||traefik:v3' 'node-exporter||prom/node-exporter|
proxy-hostinger||traefik:v3|
netdata||netdata/netdata|'
# Close CLOSED in the plural: with two it is not possible to know which one has 80/443, and
# pointing to the wrong one publishes a CRM that installs "com sucesso" and does not respond.
uni_ok "dois Traefiks → não elege ninguém" \
  '' 'traefik-a||traefik:v3|
traefik-b||traefik:v2.11|'
uni_ok "nenhum Traefik → não elege ninguém" \
  '' 'nginx-host||nginx:alpine|'
uni_ok "lista vazia → não elege ninguém" '' ''

echo "proxy reverso: qual rede gravar em TRAEFIK_NETWORK"
# The two conclusions are OPPOSITE and both were, at some point, the
# only one implemented. Own bridge → the PROXY network (measured with
# Traefik v3.3: with the label on the project network the request is in
# HTTP 000). Host mode → a OUR bridge (measured: container on `--network
# host` reaches via IP a container on a separate bridge, HTTP 200; and
# compose refuses `external` pointing to the network it would create itself).
rt_ok() {  # rt_ok <description> <expected> <netmode> <container networks> <project bridge>
  local desc="$1" esperado="$2" real
  real="$(rede_do_traefik "${3:-}" "${4:-}" "${5:-}")"
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (deu [%s], esperava [%s])\n' "$desc" "$real" "$esperado"; fail=1; fi
}
# NetworkMode and Networks measured in docker 28.3.2 (not invented): custom
# network returns its name in both fields; host mode returns "host" in both.
rt_ok "Traefik em bridge própria → a rede DELE"  coolify    coolify    "coolify "        crm_proxy
rt_ok "Traefik na bridge default → bridge"       bridge     bridge     "bridge "         crm_proxy
rt_ok "Traefik em 2 redes com a coolify → coolify" coolify    coolify    "coolify web "    crm_proxy
# docker returns the networks in ALPHABETICAL ORDER (the template scrolls
# through a map), and "a primeira" was the network that wins the alphabet draw, not
# the one the panel uses for the sites. Measured on a VPS with Coolify: with a
# "aaa-simulado" network hanging from coolify-proxy, discovery returned aaa-simulated.
rt_ok "2 redes, coolify NÃO é a primeira → coolify" coolify coolify   "aaa-simulado coolify " crm_proxy
# Without coolify between them, there is no way to know which one is the proxy: empty,
# and the caller refuses, telling them to declare TRAEFIK_NETWORK. Kicking can link the
# CRM to another project's network, or to a `internal` network that brings down `up -d`.
rt_ok "2 redes sem a coolify → não escolhe (vazio)" ''      rede-a     "rede-a rede-b "  crm_proxy
# THIS is the defect of issue #139: in host mode `.NetworkSettings.Networks` returns
# the string "host", which is a driver network `host` — writing it to
# TRAEFIK_NETWORK kills `up -d` with "network host declared as external, but could not be found".
rt_ok "modo host NÃO grava a pseudo-rede 'host'" crm_proxy  host       "host "           crm_proxy

echo "proxy reverso: como o Traefik da hospedagem chama as portas 80 e 443"
# `web`/`websecure` is a documentation convention, not a rule. EasyPanel uses
# `http`/`https`, and Traefik SILENTLY ignores a label that points to a
# non-existent entrypoint: no errors in the log, the route is never created,
# the domain falls into 404 on the panel. Measured on a VPS with EasyPanel — 6
# containers up, /api/v1/health healthy on the inside, site muted on the outside.
ep_ok() {  # ep_ok <description> <expected: "<http> <https>"> <container env and args>
  local desc="$1" esperado="$2" real
  real="$(entrypoints_do_traefik "${3:-}")"
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (deu [%s], esperava [%s])\n' "$desc" "$real" "$esperado"; fail=1; fi
}
# Env copied from the easypanel-traefik container of a real VPS.
ep_ok "EasyPanel (env, http/https)" "http https" 'TRAEFIK_ENTRYPOINTS_HTTP_ADDRESS=:80
TRAEFIK_ENTRYPOINTS_HTTPS_ADDRESS=:443
TRAEFIK_PROVIDERS_DOCKER=true'
# The spelling of the documentation, which is how those who follow traefik.io climb.
ep_ok "flags clássicas (web/websecure)" "web websecure" '--entrypoints.web.address=:80
--entrypoints.websecure.address=:443'
# camelCase is accepted by Traefik and appears in an old tutorial.
ep_ok "flag em camelCase" "web websecure" '--entryPoints.web.address=:80
--entryPoints.websecure.address=:443'
# Address with IP: the port remains what decides.
ep_ok "address com IP explícito" "http https" '--entrypoints.http.address=0.0.0.0:80
--entrypoints.https.address=0.0.0.0:443'
# Nothing recognized → empty, and the caller gets the default. Without this, a
# Traefik configured per file (which inspect doesn't see) would delete the names that work.
ep_ok "sem entrypoint declarado → vazio" " " 'TRAEFIK_PROVIDERS_DOCKER=true'
# Only declared HTTPS: :443 is what decides the site's route, and :80 is the default.
ep_ok "só o :443 declarado" " https" '--entrypoints.https.address=:443'
# Entrypoint of something else (metrics, dashboard) does not become that of the website.
ep_ok "porta alheia não vira entrypoint do site" "http https" '--entrypoints.metrics.address=:8082
--entrypoints.http.address=:80
--entrypoints.https.address=:443'

echo "proxy reverso: a rede externa existe e serve?"
vr_ok() {  # vr_ok <description> <expected> <driver found> <network> <project bridge> [attachable]
  local desc="$1" esperado="$2" real
  # The attachable is only passed when the case declares it, and this is NOT a
  # signature trick: the call of 3 arguments is the call site from before Swarm, and
  # it has to continue refusing overlay. Passing "" would always erase this
  # measurement silently — the function treats absent and empty the same, so both cases
  # would turn green along the same path and the compatibility one would cease to exist.
  if [ $# -ge 6 ]; then real="$(veredito_rede_do_proxy "${3:-}" "${4:-}" "${5:-}" "$6")"
  else                  real="$(veredito_rede_do_proxy "${3:-}" "${4:-}" "${5:-}")"; fi
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (deu %s, esperava %s)\n' "$desc" "$real" "$esperado"; fail=1; fi
}
vr_ok "bridge existente → segue"                  ok            bridge  coolify    crm_proxy
# Without this case, the NEW installation in host mode fails: the project's
# bridge does not yet exist (this installer creates it), and refusing here
# would only allow those who had already installed it to install it before.
vr_ok "a bridge do PROJETO ainda não existe → cria" criar       ""      crm_proxy  crm_proxy
vr_ok "rede de outro que não existe → morre"      inexistente   ""      coolify    crm_proxy
# TRAEFIK_NETWORK=handwritten host: exists, but does not accept bridge container.
vr_ok "driver host → morre"                       driver_errado host    host       crm_proxy
# Call with 3 arguments ON PURPOSE: it is the call site before the
# attachable. Without this case, deleting `att` from garantir_rede_do_proxy
# (leaving the function intact and the symbol present) would not be caught by any test.
vr_ok "driver overlay, chamada de 3 args → morre" driver_errado overlay traefik    crm_proxy
# Without a known project bridge (defensive call), absence again means death.
vr_ok "sem rede nossa declarada → não inventa"    inexistente   ""      crm_proxy  ""

# ── Swarm Overlay ──────────────────────────── ────────────────────────────
# On a VPS with Docker Swarm, Traefik lives in an overlay, and refusing the driver
# would kill the installation with "ponha a bridge certa em TRAEFIK_NETWORK" — an
# instruction impossible to follow, because the Traefik bridge doesn't exist there. What
# separates the overlay that WORKS from the one that doesn't is the --attachable:
# without it a common compose container does not enter the network and `up -d` dies in
# "could not attach to network". That's why the verdict reads BOTH fields, never just the driver.
#
# The values below are what `docker network inspect -f '{{.Attachable}}'`
# ACTUALLY prints (measured on docker 28.3.2): `true` or `false`, lowercase
# and unquoted; EMPTY when the network does not exist (inspect then exits
# != 0). A test using "True" or "1" would guard a format Docker never emits.
vr_ok "overlay attachable → serve como bridge"     ok            overlay traefik crm_proxy true
vr_ok "overlay SEM attachable → morre"             driver_errado overlay traefik crm_proxy false
# Empty is the answer of those who don't know, not a
# "pode entrar". Treating no response as permission is
# exactly the fail-in-green that this file exists to prevent.
vr_ok "overlay com attachable vazio → morre"       driver_errado overlay traefik crm_proxy ""
# Attachable cannot become the only criterion: the Docker default bridge and
# those created by the panels report Attachable=false (measured on docker
# 28.3.2, including on the `bridge` network). Requiring it from everyone would
# break every Traefik bridge installation that works today — which is the majority.
vr_ok "bridge com attachable=false segue ok"       ok            bridge  coolify crm_proxy false
# And the driver continues to send: attachable=true in a `host`
# network it does not change that the bridge container does not enter it.
vr_ok "host com attachable=true continua morrendo" driver_errado host    host    crm_proxy true

echo "proxy reverso: o CALL SITE pergunta o attachable ao Docker"
# Saving the function does not save the correction. Deleting `att=` and the
# 4th argument of `garantir_rede_do_proxy` leaves `veredito_rede_do_proxy`
# intact, the symbol present and all green grep — and the VPS with Swarm dies
# again, in update.sh that agent.sh runs alone every 5 minutes, with no one
# reading the screen. It's the call site that needs networking, and here
# _common.sh really runs against a `docker` test double that responds like a Swarm would.
rede_e2e() {  # rede_e2e <description> <follows|dies> <driver> <attachable>
  local desc="$1" esperado="$2" drv="$3" att="$4" dir real perguntou kit="$PWD"
  dir="$(mktemp -d)"; mkdir -p "$dir/bin"
  cat > "$dir/bin/docker" <<STUB
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$dir/chamadas.log"
if [ "\$1" = network ] && [ "\$2" = inspect ]; then
  case "\$*" in
    *Driver*)     printf '$drv\n'; exit 0 ;;
    *Attachable*) printf '$att\n'; exit 0 ;;
  esac
fi
exit 0
STUB
  chmod +x "$dir/bin/docker"
  # The kit is captured BEFORE the cd: inside the subshell the \$PWD is already
  # the temporary one, and the _common.sh would not be found — the "morreria"
  # test for not finding the file, indistinguishable from a legitimate refusal.
  if (cd "$dir" && env PATH="$dir/bin:$PATH" REVERSE_PROXY=traefik \
        TRAEFIK_NETWORK=traefik PROJECT_DIR="$dir" \
        bash -c '. "$1/_common.sh"; garantir_rede_do_proxy' _ "$kit") >/dev/null 2>&1
  then real=segue; else real=morre; fi
  # Vacuity: "segue" only means something if the call site HAS asked
  # Docker for the attachable. Without this check, a call site that
  # stopped asking questions — and a verdict that accepted an
  # overlay with its eyes closed — would pass with the same approved look.
  perguntou=nao
  grep -q 'Attachable' "$dir/chamadas.log" 2>/dev/null && perguntou=sim
  rm -rf "$dir"
  if [ "$perguntou" != sim ]; then
    printf '  ✗ %s  (o call site não perguntou o attachable ao Docker)\n' "$desc"; fail=1
  elif [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (deu %s, esperava %s)\n' "$desc" "$real" "$esperado"; fail=1; fi
}
rede_e2e "overlay attachable: install/update seguem" segue overlay true
rede_e2e "overlay sem attachable: morre explicando"  morre overlay false

echo "proxy reverso: NPM (Nginx Proxy Manager)"
# NPM is never auto-detected (unlike Traefik, it doesn't speak for labels) —
# it's always REVERSE_PROXY=npm handwritten in the .env. What needs proof is
# the CALL SITE: dc()/dc_files() get the right override, and
# garantir_rede_do_proxy doesn't let `up -d` die in the opaque compose error when
# the NPM network disappeared (prune, down -v) — the same risk that Traefik already
# had, and update.sh runs alone through agent.sh, without anyone reading the screen.
if REVERSE_PROXY=npm dc_files | grep -q 'docker-compose.npm.yml'; then
  printf '  ✓ dc_files() entra o docker-compose.npm.yml com REVERSE_PROXY=npm\n'
else
  printf '  ✗ dc_files() não entrou o docker-compose.npm.yml com REVERSE_PROXY=npm (deu: %s)\n' \
    "$(REVERSE_PROXY=npm dc_files)"; fail=1
fi
if REVERSE_PROXY=caddy dc_files | grep -q 'docker-compose.npm.yml'; then
  printf '  ✗ dc_files() entrou o docker-compose.npm.yml SEM REVERSE_PROXY=npm (vacuidade)\n'; fail=1
else
  printf '  ✓ REVERSE_PROXY=caddy (default): dc_files() não menciona o override do NPM\n'
fi

npm_rede_e2e() {  # npm_rede_e2e <description> <follows|dies> <network exists: 0 ok, 1 is gone>
  local desc="$1" esperado="$2" existe="$3" dir real kit="$PWD"
  dir="$(mktemp -d)"; mkdir -p "$dir/bin"
  cat > "$dir/bin/docker" <<STUB
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$dir/chamadas.log"
[ "\$1" = network ] && [ "\$2" = inspect ] && exit $existe
exit 0
STUB
  chmod +x "$dir/bin/docker"
  if (cd "$dir" && env PATH="$dir/bin:$PATH" REVERSE_PROXY=npm PROJECT_DIR="$dir" \
        bash -c '. "$1/_common.sh"; garantir_rede_do_proxy' _ "$kit") >/dev/null 2>&1
  then real=segue; else real=morre; fi
  rm -rf "$dir"
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (deu %s, esperava %s)\n' "$desc" "$real" "$esperado"; fail=1; fi
}
npm_rede_e2e "rede do NPM presente: install/update seguem"        segue 0
npm_rede_e2e "rede do NPM sumiu (prune/down -v): morre explicando" morre 1

echo "proxy reverso: Cloudflare Tunnel (atrás de NAT)"
# Like NPM, cloudflared is always declared by hand in the .env — there's
# nothing to detect. What is proven is that CALL SITE (dc()/dc_files()
# enters the override) and that garantir_rede_do_proxy does NOT require an
# external network: cloudflared goes up to compose's own internal network.
if REVERSE_PROXY=cloudflared dc_files | grep -q 'docker-compose.cloudflared.yml'; then
  printf '  ✓ dc_files() entra o docker-compose.cloudflared.yml com REVERSE_PROXY=cloudflared\n'
else
  printf '  ✗ dc_files() não entrou o docker-compose.cloudflared.yml (deu: %s)\n' \
    "$(REVERSE_PROXY=cloudflared dc_files)"; fail=1
fi
if REVERSE_PROXY=caddy dc_files | grep -q 'docker-compose.cloudflared.yml'; then
  printf '  ✗ dc_files() entrou o override do Cloudflare SEM REVERSE_PROXY=cloudflared (vacuidade)\n'; fail=1
else
  printf '  ✓ REVERSE_PROXY=caddy (default): dc_files() não menciona o override do Cloudflare\n'
fi
# garantir_rede_do_proxy with cloudflared you can't even look at external
# networks: there are none. The test doubles responds "inexistente" to any
# inspect — if the function tried to check, it would die asking for TRAEFIK_NETWORK.
_cloudflared_rede() {  # → follow | dies
  local dir real kit="$PWD"
  dir="$(mktemp -d)"; mkdir -p "$dir/bin"
  cat > "$dir/bin/docker" <<STUB
#!/usr/bin/env bash
exit 1
STUB
  chmod +x "$dir/bin/docker"
  if (cd "$dir" && env PATH="$dir/bin:$PATH" REVERSE_PROXY=cloudflared PROJECT_DIR="$dir" \
        bash -c '. "$1/_common.sh"; garantir_rede_do_proxy' _ "$kit") >/dev/null 2>&1
  then real=segue; else real=morre; fi
  rm -rf "$dir"
  printf '%s' "$real"
}
if [ "$(_cloudflared_rede)" = segue ]; then
  printf '  ✓ cloudflared não exige rede externa: garantir_rede_do_proxy segue sem tocar o Docker\n'
else
  printf '  ✗ cloudflared tentou conferir rede externa e morreu (não usa nenhuma)\n'; fail=1
fi

echo "proxy reverso: quanta confiança a eleição merece"
# The published port election provides the evidence (the Ports column says
# ':80->'); the host mode scan doesn't bring up any — in host mode the column is
# empty for ALL, so it only knows how to say "há um único Traefik em modo host aqui".
cf_ok() {  # cf_ok <description> <expected> <came from host scan> <noninteractive>
  local desc="$1" esperado="$2" real
  real="$(confianca_no_dono_das_portas "${3:-}" "${4:-}")"
  if [ "$real" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
  else printf '  ✗ %s  (deu %s, esperava %s)\n' "$desc" "$real" "$esperado"; fail=1; fi
}
cf_ok "dono pela coluna Ports → segue (tem prova)"          segue    0 0
cf_ok "dono pela coluna Ports, --yes → segue"               segue    0 1
cf_ok "eleito pela varredura host, interativo → pergunta"   pergunta 1 0
cf_ok "eleito pela varredura host, --yes → recusa"          recusa   1 1

# ── VPS fixture: the kit's scripts actually run against doubles ────────
# The unit blocks above hold the FUNCTIONS; the integration ones below
# save the ENTIRE PATH, which is where this fix already failed once.
# The host mode branch was written as UNREACHABLE: it depended on
# `traefik_container`, assigned only when the owner of the ports was
# identified by the Ports column — empty in host mode. The functions were
# correct and the VPS continued to die on the "porta 80 já ocupada" panel.
#
# There are three different VPS from now on, and what changes
# between them is ONLY the `docker` double. Curl, crontab and .env
# are the same: one copy per scenario would be a copy to age itself.
#
# Complete .env for --yes mode: what matters here is the proxy, and the
# other responses just need to go through the validators. REVERSE_PROXY and
# TRAEFIK_NETWORK are left OUT — they are precisely what the installer
# decides. It is necessary to rewrite each round: install.sh itself writes both
# back to the .env, and the second round would no longer be deciding anything.
BASE_ENV="DOMAIN='crm.exemplo.com.br'
ACME_EMAIL='eu@exemplo.com.br'
NEXT_PUBLIC_SUPABASE_URL='https://abcdefghijklmnop.supabase.co'
NEXT_PUBLIC_SUPABASE_ANON_KEY='$(mkjwt anon abcdefghijklmnop)'
SUPABASE_SERVICE_ROLE_KEY='$(mkjwt service_role abcdefghijklmnop)'
SUPABASE_DB_URL='postgresql://postgres.abcdefghijklmnop:senha@aws-1-sa-east-1.pooler.supabase.com:5432/postgres'
ANTHROPIC_API_KEY='sk-ant-teste'
OWNER_EMAIL='eu@exemplo.com.br'
OWNER_PASSWORD='senha12345'"

# montar_vps <root> <project folder> <`docker` stunt body
# Sets VPS_RAIZ / VPS_PROJ / VPS_LOG for the `rodar` below.
montar_vps() {
  local raiz="$1" pasta="$2"
  VPS_RAIZ="$raiz"; VPS_PROJ="$raiz/$pasta"; VPS_LOG="$raiz/docker.log"
  mkdir -p "$raiz/bin" "$VPS_PROJ"
  # `marca-emails.sh` enters because install.sh INVOKES it at the end (step 7). Without
  # him in the sandbox, that `bash` failed, `|| true` swallowed, and every scenario
  # I measured an installation in which the access email step simply did not
  # happen — the easiest link to break without anyone seeing. `manutencao.sh` and
  # the `maintenance/` folder come in for the SAME reason, and the list above was
  # born short twice: `update.sh` loads them with `source` HARD, at the top, the
  # same as `_common.sh`. Without them here, the script dies on LINE 21 — before
  # any message — and every scenario reports "o update.sh nao chegou ao banco /
  # ao fim / ao up -d", which reads as a product defect and is a missing scenario.
  cp install.sh update.sh backup.sh _common.sh _manifestos.sh _i18n.sh marca-emails.sh manutencao.sh "$raiz/"
  cp -R maintenance "$raiz/"
  : > "$VPS_PROJ/docker-compose.prod.yml"
  cat > "$raiz/bin/docker"
  # The body provided by each scenario continues to take care of compose/exec.
  # The wrapper only duplicates the OCI registry that the new preflight queries.
  mv "$raiz/bin/docker" "$raiz/bin/docker-inner"
  cat > "$raiz/bin/docker" <<'STUBOCI'
#!/usr/bin/env bash
if [ "${1:-}" = buildx ] && [ "${2:-}" = imagetools ] && [ "${3:-}" = inspect ]; then
  case " $* " in
    *' --raw '*)
      if [ -n "${DUBLE_MANIFEST:-}" ]; then printf '%s' "$DUBLE_MANIFEST"
      else printf '%s' '{"schemaVersion":2,"manifests":[{"platform":{"os":"linux","architecture":"amd64"}},{"platform":{"os":"linux","architecture":"arm64"}}]}'
      fi ;;
    *) printf 'linux/amd64\nlinux/arm64\n' ;;
  esac
  exit 0
fi
exec "$(dirname "$0")/docker-inner" "$@"
STUBOCI
  chmod +x "$raiz/bin/docker-inner"
  # Only v_supabase_url requires an online response (000 fails, and the person
  # responding must be GoTrue — the `*auth/v1/verify*` branch); others tolerate it.
  #
  # The test doubles speaks TWO protocols because install.sh started to probe the
  # GHCR before pinning the images (`ghcr_status`/`trio_publicado` on _common.sh):
  # the token endpoint returns JSON, the manifest endpoint returns the HTTP code. A
  # double that responded `200` to everything would make the token's `sed` come out
  # empty, the probe would return `000`, and the suite would start exercising the
  # fallback branch thinking it was exercising the normal — green measuring something else.
  #
  # `DUBLE_GHCR` allows the test to choose the scenario: empty/`200` = the
  # three published images; `403` = private package; `404` = does not exist.
  cat > "$raiz/bin/curl" <<'STUBCURL'
#!/usr/bin/env bash
case "$*" in
  *releases/latest*) printf '{"tag_name":"%s"}' "${DUBLE_RELEASE_TAG:-v1.66.1}" ;;
  *ghcr.io/token*) printf '{"token":"dublê"}' ;;
  *ghcr.io/v2/*)   printf '%s' "${DUBLE_GHCR:-200}" ;;
  # O v_supabase_url exige o GoTrue: o JSON de /auth/v1/verify sem parâmetros.
  *auth/v1/verify*) printf '{"msg":"Verify requires a verification type"}\n400' ;;
  *)               printf 200 ;;
esac
STUBCURL
  # install.sh and update.sh go to the end, and in the end they
  # SCHEDULE CRON. Without a double, the suite would write to the
  # crontab of whoever runs it — pointing to a temporary directory that
  # it then deletes. Testing that dirty the developer's machine is a
  # test defect; measured: 10 orphaned lines in the maintainer's crontab,
  # one of them a `curl` with Bearer hitting an example URL every minute.
  #
  # The test doubles imitates the real crontab instead of swallowing it all. The previous version
  # it was `cat >/dev/null` HARDCORE, and that LOCKED THE SUITE FOREVER: the
  # _common.sh does `crontab -l | grep -qF ...`, the double's `cat` kept reading the
  # process's inherited stdin — in a terminal, the tty, which never gives EOF — and
  # the `grep` on the other side waited for an end that didn't come. Measured: with
  # stdin in tty, hammered to death after 90s in a suite that runs completely in
  # less than that; with `< /dev/null`, it passed. A double can only consume stdin
  # where the real command would: `crontab -` and `crontab <arquivo>`, never `crontab -l`.
  cat > "$raiz/bin/crontab" <<'STUB'
#!/usr/bin/env bash
: "${CRONTAB_SANDBOX:?dublê de crontab sem sandbox — não vou tocar no crontab real}"
# Substituição ATÔMICA, como o crontab de verdade (escreve um temporário e
# renomeia sobre o spool). Sem isso o dublê mente num ponto que importa: o kit
# faz `crontab -l | ... | crontab -`, os dois lados do cano rodam ao mesmo tempo,
# e um `cat > arquivo` truncava o arquivo que o leitor ainda estava lendo. O
# merge recebia um crontab vazio e cada gravação apagava a linha da anterior —
# a suíte "isolava" bem e media pouco.
grava() { cat > "$CRONTAB_SANDBOX.novo" && mv "$CRONTAB_SANDBOX.novo" "$CRONTAB_SANDBOX"; }
case "${1:-}" in
  -l) [ -f "$CRONTAB_SANDBOX" ] || { printf 'no crontab for %s\n' "$(id -un)" >&2; exit 1; }
      cat "$CRONTAB_SANDBOX" ;;
  -r) rm -f "$CRONTAB_SANDBOX" ;;
  -)  grava ;;
  -*) ;;                                # flag que o kit não usa: nada a fazer
  *)  [ -n "${1:-}" ] && grava < "$1" ;;
esac
exit 0
STUB
  chmod +x "$raiz/bin/docker" "$raiz/bin/curl" "$raiz/bin/crontab"
  dublar_uname_amd64 "$raiz/bin"
}

# rodar <script> <flags> [extra .env line] [interactive
#   responses] → echoes output without ANSI, clearing the docker log first.
#
# Without answers the stdin is the SUITE, on purpose: a `< /dev/null` here
# would hide the lock that the crontab double above exists to not have (it was
# `cat >/dev/null` unconditional, and in a tty the suite never ended). With
# answers, read from a file — it's the only way to exercise a QUESTION.
# `SUPABASE_ACCESS_TOKEN=` in `env`: install.sh calls marca-emails.sh, and an
# EXPORTED token in the shell of whoever runs the suite would enter the
# scenario without anyone asking — the test would depend on the machine, and would
# make a network call from a fake .env. The setting declares the environment itself.
rodar() {
  local script="$1" flags="$2"
  local -a release_env=()
  [ "$script" = install.sh ] && release_env=(DESKCOMM_RELEASES_LATEST_URL=https://api.github.com/repos/exemplo/releases/latest)
  printf '%s\n%s\n' "$BASE_ENV" "${3-}" > "$VPS_PROJ/.env"
  : > "$VPS_LOG"
  if [ $# -ge 4 ]; then
    printf '%s' "$4" > "$VPS_RAIZ/respostas.txt"
    (cd "$VPS_PROJ" && env PATH="$VPS_RAIZ/bin:$PATH" DOCKER_LOG="$VPS_LOG" CRONTAB_SANDBOX="$CRONTAB_SANDBOX" \
      SUPABASE_ACCESS_TOKEN= "${release_env[@]}" \
      bash "$VPS_RAIZ/$script" $flags <"$VPS_RAIZ/respostas.txt" 2>&1 || true) | sed -E 's/\x1b\[[0-9;]*m//g'
  else
    (cd "$VPS_PROJ" && env PATH="$VPS_RAIZ/bin:$PATH" DOCKER_LOG="$VPS_LOG" CRONTAB_SANDBOX="$CRONTAB_SANDBOX" \
      SUPABASE_ACCESS_TOKEN= "${release_env[@]}" \
      bash "$VPS_RAIZ/$script" $flags 2>&1 || true) | sed -E 's/\x1b\[[0-9;]*m//g'
  fi
}
# Vacuity, used in every round of install.sh: without this, a install.sh
# that died BEFORE detection (incomplete stunt, refactor moving the block)
# would pass — the absence of the block panel would be read as approval.
# The marker is the MECHANICS, not a sentence: the bind test is the gateway.
chegou_na_deteccao() {
  grep -q -- '-p 80:80' "$VPS_LOG" && return 0
  printf '  ✗ o install.sh não chegou a testar a porta 80 — teste inconclusivo, não verde\n'
  printf '     causas: %s\n' "$(printf '%s\n' "${saida:-}" | grep -E '✖|Manifesto|Registro|WAHA_IMAGE|release' | head -5 | tr '\n' ' ')"
  return 1
}
# Interactive ANSWERS in prompt order: proxy (under test here), then
# the 7 fields deliberately empty in BASE_ENV (APP_IMAGE,
# OPENAI_API_KEY, APP_NAME, APP_ACCENT_HEX, SUPPORT_EMAIL,
# RESEND_API_KEY, RESEND_FROM_EMAIL — all answered with Enter), review
# screen, telemetry, and DNS warning ('c' = continue anyway). Answers
# AFTER the reverse-proxy question, in the order install.sh consumes
# them. This is a positional queue: inserting a question shifts
# everything below, but the symptom does NOT point here — the scenario simply
# misses its expected destination and fails under another name (measured:
# the AI-provider question in `install.sh:916` broke the TRAEFIK_NETWORK case).
#
# The first `\n` is the "Enter = padrão" of `escolher_provedor`
# (install.sh:916), which runs after the proxy question (:768) and
# before the interview (:975). Whoever adds an interactive question
# to install.sh adds the answer here, in the same relative position.
#
# Count of Enters before 'c', measured with
#   eval "$(grep -m1 '^RESTO_DAS_PERGUNTAS=' test-validators.sh)"
#   printf '%s' "${RESTO_DAS_PERGUNTAS%%c*}" | grep -c ''
# → it was 9 before APP_ACCENT_HEX entered FIELDS, 10 after it, and is 11
#   since APP_LOCALE (the installation language) entered just after APP_NAME.
RESTO_DAS_PERGUNTAS=$'\n\n\n\n\n\n\n\n\n\n\n\nc\n'

# The position of the color INSIDE the row above — SUPABASE_ACCESS_TOKEN + 1
# provider + APP_IMAGE + OPENAI + APP_NAME + APP_LOCALE and it is 7th. It is in a
# variable because the queue with the color ANSWERED (below) is DERIVED from the one
# above instead of copied: two positional queues kept by hand desynchronize in the
# first new field, and then one passes and the other fails with a name that is not its own.
POSICAO_DA_COR=7
# Language comes just before color: SUPABASE_ACCESS_TOKEN + 1 provider + APP_IMAGE
# + OPENAI + APP_NAME.
POSICAO_DO_IDIOMA=6
COR_DE_TESTE='#f2c94c'
# fila_com <queue> <position> <value> → the same queue, with a response
# in place of an Enter. `awk` because the replacement is by LINE NUMBER: a
# `sed s///` would match the first empty line, which is another question.
fila_com() { printf '%s' "$1" | awk -v n="$2" -v v="$3" 'NR==n{print v; next} {print}'; }

echo "integração: instalação NOVA numa VPS LIMPA (o caminho do Caddy)"
# The most traveled path of all — raw VPS, free ports, the kit adds the
# Caddy itself — and the one that appeared least here: the external proxy
# scenarios are the interesting ones, so the integration only covered them. An
# untested path is a path where a proxy refactor breaks the COMMON
# installation without anyone seeing: `set -u` is on, and all it takes is one
# variable from the Traefik block to stop receiving default for the clean VPS to
# die in "unbound variable" when writing the .env — with all Traefik assertions green.
TMP3B="$(mktemp -d)"
(
  montar_vps "$TMP3B" "crmlimpa" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
# A ordem que importa ao par VAPID: o que o `.env` e o ambiente têm NA HORA do
# `up` — é o que o contêiner recebe. Número de linha no script não prova ordem.
case "$*" in *" up "*)
  v="$(sed -n 's/^VAPID_PUBLIC_KEY=//p' .env 2>/dev/null | tail -1 | tr -d "\"'")"
  printf 'vapid-no-up arquivo=%s ambiente=%s\n' "${#v}" "${#VAPID_PUBLIC_KEY}" >> "$DOCKER_LOG" ;;
esac
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
# VPS crua: o bind de teste PASSA (ninguém nas portas) e não há contêiner nenhum.
exit 0
STUB
  saida="$(rodar install.sh --yes)"
  chegou_na_deteccao || exit 1
  if ! grep -qx 'REVERSE_PROXY="caddy"' "$VPS_PROJ/.env"; then
    printf '  ✗ a VPS limpa não escolheu o Caddy: %s\n' \
      "$(grep -E '^REVERSE_PROXY=' "$VPS_PROJ/.env" || echo '(ausente)')"; exit 1
  fi
  # The entire .env comes out of a `{ … } > .env`: a non-default variable aborts
  # the block in the middle and the file is HALF — REVERSE_PROXY (beginning
  # line) present, and nothing else. That's why the assertion looks at the LAST
  # line of the block, not the error message: `set -u` speaks in the language of
  # the user's shell ("unbound variable" here, "variável sem associação" in a pt-BR
  # shell), and the test tied to system text passes silently on the wrong machine.
  if ! grep -qE '^OWNER_PASSWORD="' "$VPS_PROJ/.env"; then
    printf '  ✗ o .env saiu pela metade (parou antes da última linha do bloco)\n'
    printf '     últimas chaves gravadas: %s\n' \
      "$(grep -oE '^[A-Z_]+=' "$VPS_PROJ/.env" | tail -3 | tr '\n' ' ')"; exit 1
  fi
  printf '  ✓ portas livres → Caddy, e o .env sai inteiro mesmo sem proxy externo\n'
  # The VAPID pair is born with the installation (ADR-0006, D6), and is
  # already in the .env and in the environment when the first container goes up.
  pub="$(valor_no_env "$VPS_PROJ/.env" VAPID_PUBLIC_KEY)"
  priv="$(valor_no_env "$VPS_PROJ/.env" VAPID_PRIVATE_KEY)"
  if [ "${#pub}" -ne 87 ] || [ "${#priv}" -ne 43 ]; then
    printf '  ✗ a instalação nova não criou o par VAPID (pública %s, privada %s caracteres; esperado 87 e 43)\n' "${#pub}" "${#priv}"; exit 1
  fi
  if ! grep -q '^vapid-no-up ' "$VPS_LOG"; then
    printf '  ✗ nenhum `up` passou pela sonda do par — cenário inconclusivo, não verde\n'; exit 1
  fi
  if grep '^vapid-no-up ' "$VPS_LOG" | grep -vq 'arquivo=87 ambiente=87$'; then
    printf '  ✗ algum `up` subiu antes de o par estar no .env e no ambiente:\n%s\n' "$(grep '^vapid-no-up ' "$VPS_LOG")"; exit 1
  fi
  printf '  ✓ o par VAPID nasce com a instalação (87/43) e já está lá em todo `up`\n'

  # `--yes` doesn't ask anything, and a field without default and without
  # `opcional` dies in `die` — the line above would already half prove this (the
  # .env would be truncated). What THIS assertion adds is the difference between
  # ABSENT and DECLARED AND EMPTY, which `valor_no_env` doesn't see:
  # `lib/branding/resolve.ts:416` calls the empty key "estado de fábrica do
  # install.sh" and treats the layer as color silent. Missing key is the same thing for
  # the resolver, but not for anyone opening the .env looking for where to change the color.
  if ! grep -qE '^APP_ACCENT_HEX=' "$VPS_PROJ/.env"; then
    printf '  ✗ em --yes o APP_ACCENT_HEX nem apareceu no .env (esperado: declarado e vazio)\n'; exit 1
  fi
  if [ -n "$(valor_no_env "$VPS_PROJ/.env" APP_ACCENT_HEX)" ]; then
    printf '  ✗ em --yes o APP_ACCENT_HEX veio com valor: [%s] — ninguém respondeu nada\n' \
      "$(valor_no_env "$VPS_PROJ/.env" APP_ACCENT_HEX)"; exit 1
  fi
  printf '  ✓ em --yes a cor sai DECLARADA e vazia (o "estado de fábrica" do resolve.ts)\n'

  # ── The golden rule of packaging doctrine, at the point where it applies ───────
  # A new installation would record `APP_IMAGE=…:latest`, and `latest`
  # here means TOP OF MAIN (the channel follows the default branch),
  # not the latest release. Two installations made in different weeks
  # ran different code, both saying "estou no latest" — and issue #184
  # arrived with the environment described as "latest do dia 06/08/2026".
  #
  # This test exists because the previous one didn't work: I
  # sabotaged install.sh to re-record fixed `:latest` and the entire
  # suite went green. The most important rule of the doctrine had no gate.
  #
  # Note: in this fixture the remote is a double without tags, so
  # `ultima_versao_publicada` returns empty and the install falls — on purpose — in
  # the mobile channel. That's why the assertion is not "a tag é 1.2.3": it's that
  # the THREE images come out with the SAME reference and with the pull_policy that
  # matches it. It is the invariant that survives both paths, with and without a network.
  img_app="$(valor_no_env "$VPS_PROJ/.env" APP_IMAGE)"
  tag_app="${img_app##*:}"
  for par in "WORKER_IMAGE:deskcomm-worker" "SCHEDULER_IMAGE:deskcomm-scheduler"; do
    chave="${par%%:*}"; repo="${par##*:}"
    if [ "$(valor_no_env "$VPS_PROJ/.env" "$chave")" != "${IMG_NS}/${repo}:${tag_app}" ]; then
      printf '  ✗ %s não acompanha a versão do app (%s): %s\n' "$chave" "$tag_app" \
        "$(grep -E "^${chave}=" "$VPS_PROJ/.env" || echo '(ausente)')"
      printf '     app numa versão e worker em outra é a matriz que ninguém testou.\n'; exit 1
    fi
  done
  case "$tag_app" in
    latest|main|stable) esperado="always" ;;
    *)                  esperado="missing" ;;
  esac
  for chave in APP_PULL_POLICY WORKER_PULL_POLICY SCHEDULER_PULL_POLICY; do
    if [ "$(valor_no_env "$VPS_PROJ/.env" "$chave")" != "$esperado" ]; then
      printf '  ✗ %s devia ser %s para a tag %s: %s\n' "$chave" "$esperado" "$tag_app" \
        "$(grep -E "^${chave}=" "$VPS_PROJ/.env" || echo '(ausente)')"; exit 1
    fi
  done
  printf '  ✓ as três imagens saem na MESMA referência (%s), com pull_policy=%s\n' "$tag_app" "$esperado"

  # The .env OVERRIDES compose — the reason for this block.
  # Compose already pinned WAHA, but installation overwrote it
  # with `WAHA_IMAGE=devlikeapro/waha` (no tag, meaning
  # `:latest`): the pin existed but reached nobody. A compose-only gate
  # passes this entire class of defect; sabotage exposed the blind spot.
  img_waha="$(grep -E '^WAHA_IMAGE=' "$VPS_PROJ/.env" | head -1 | cut -d= -f2- | tr -d "'\"")"
  ref_waha="${img_waha##*/}"
  case "$ref_waha" in
    *:*) tag_waha="${ref_waha##*:}" ;;
    *)   tag_waha="latest" ;;   # image without ':' is :latest by definition of Docker
  esac
  if [ -z "$img_waha" ] || [ "$tag_waha" = "latest" ]; then
    printf '  ✗ WAHA gravado sem pin no .env: %s (tag resolvida: %s)\n' "${img_waha:-(ausente)}" "$tag_waha"
    printf '     sem tag = :latest, e o `dc pull` de cada update entrega ao cliente qualquer\n'
    printf '     versão que o upstream publicar — sem ninguém ter testado.\n'; exit 1
  fi
  printf '  ✓ o WAHA sai pinado no .env (%s), não em :latest\n' "$img_waha"

  # ── The brand color leaves the INTERVIEW and reaches the .env ───────────────────────
  # This is the case that proves the defect that the brand's epic left
  # open: the reseller put his name and received the GREEN PRODUCT in every
  # email access, because `install.sh` never asked or recorded
  # `APP_ACCENT_HEX` (measured in `c8fc877d`: `grep -c APP_ACCENT_HEX install.sh` → 0).
  #
  # It has to be INTERACTIVE, and in a `.env` that DOES NOT contain
  # the key. Two traps in the kit itself make any shortcut vacuous:
  #   1. `ask_one` returns in the first line whether the variable already has a value, and the
  #      `load_env .env` of `install.sh:757` runs BEFORE the interview —
  #      seeding the .env would make the test pass without the question ever existing;
  #   2. while the key was off `envq`'s list, it was also off
  #      of `CONHECIDAS`, then a value put to hand went back through the
  #      PRESERVATION loop — green measuring preservation, not interview.
  # With the interview answering and the .env being born without the key,
  # the only path that produces the value back is `FIELDS` + `envq`, both.
  saida="$(rodar install.sh "" "" "$(fila_com "$RESTO_DAS_PERGUNTAS" "$POSICAO_DA_COR" "$COR_DE_TESTE")")"
  chegou_na_deteccao || exit 1
  cor_gravada="$(valor_no_env "$VPS_PROJ/.env" APP_ACCENT_HEX)"
  if [ "$cor_gravada" != "$COR_DE_TESTE" ]; then
    printf '  ✗ a cor respondida na entrevista não chegou ao .env: [%s]\n' "$cor_gravada"
    # Both halves fail with the SAME face — measured by sabotaging each one:
    # without `envq` the answer is harvested and discarded; without the field in
    # `FIELDS` the question does not even happen and `#f2c94c` falls into the next
    # field. Whoever reads needs both ends, otherwise they fix the one that was already right.
    printf '     esperava [%s]. São dois pontos, e o sintoma é o mesmo nos dois:\n' "$COR_DE_TESTE"
    printf '       (a) o campo APP_ACCENT_HEX em FIELDS — sem ele a pergunta não existe;\n'
    printf '       (b) o `envq APP_ACCENT_HEX` no bloco que fecha com `} > .env` — ele TRUNCA\n'
    printf '           a partir da lista de envq, então responder sem gravar perde a resposta.\n'
    printf '     últimas chaves gravadas: %s\n' \
      "$(grep -oE '^[A-Z_]+=' "$VPS_PROJ/.env" | tail -5 | tr '\n' ' ')"; exit 1
  fi
  # Queue emptiness: if the color question had come from FIELDS, the
  # answer `#f2c94c` would fall into the next field (SUPPORT_EMAIL,
  # with v_email) and the installer would reject it — the entire queue
  # goes down from there. Without this assertion, the case above would
  # still go through the preservation loop in a .env that someone might seed.
  if [ "$(valor_no_env "$VPS_PROJ/.env" SUPPORT_EMAIL)" != "" ]; then
    printf '  ✗ a fila de respostas desandou: SUPPORT_EMAIL ficou [%s], devia estar vazio\n' \
      "$(valor_no_env "$VPS_PROJ/.env" SUPPORT_EMAIL)"; exit 1
  fi
  printf '  ✓ a cor respondida na entrevista (%s) chega ao .env, e a fila não desandou\n' "$COR_DE_TESTE"

  # ── The LANGUAGE answered in the interview reaches the .env ───────────────────────
  # Same design as the color case, and for the same reason: the fact that
  # the question exists in FIELDS does not prove that the answer is
  # RECORDED — that's how `APP_ACCENT_HEX` spent months being asked and discarded.
  #
  # The assertion is about the CODE (`es`), not about the typed "2": whoever
  # reads a numbered menu answers the number, and whoever reads the .env — the
  # bootstrap, the SQL that creates the organization, a checking operator —
  # needs the code. The conversion happens in install; if it disappears,
  # `APP_LOCALE=2` arrives at the database and the language solver silently
  # discards it, leaving everything in Portuguese after the person has chosen Spanish.
  saida="$(rodar install.sh "" "" "$(fila_com "$RESTO_DAS_PERGUNTAS" "$POSICAO_DO_IDIOMA" en)")"
  chegou_na_deteccao || exit 1
  idioma_gravado="$(valor_no_env "$VPS_PROJ/.env" APP_LOCALE)"
  if [ "$idioma_gravado" != "en" ]; then
    printf '  ✗ o idioma respondido na entrevista não chegou ao .env como código: [%s]\n' \
      "${idioma_gravado:-(ausente)}"
    printf '     esperava [en]. Confira:\n'
    printf '       (a) o campo APP_LOCALE em FIELDS — sem ele a pergunta não existe;\n'
    printf '       (b) o `envq APP_LOCALE` no bloco que fecha com `} > .env`;\n'
    exit 1
  fi
  printf '  ✓ o idioma respondido chega ao .env como código (%s)\n' "$idioma_gravado"
) || fail=1
rm -rf "$TMP3B"

echo "packaging: a instalação resolve a última versão publicada"
# The other side of the golden rule: with a remote that HAS tags, install needs to
# choose the largest one — not the first one that appears. `git ls-remote` returns
# in alphabetical order by ref, where "v1.10.0" comes BEFORE "v1.9.0"; Without
# `--sort=-v:refname` the installation would be created in an old version thinking
# it was the new one. It's the type of error that only appears in the tenth release.
(
  # `ultima_versao_publicada` is already in scope: the preamble
  # of this suite does `. ./_common.sh`. Resourcing within a
  # directory-changing subshell is how the first version of this broke.
  repo_falso="$(mktemp -d)"
  git init --quiet --bare "$repo_falso/origem.git"
  trabalho="$(mktemp -d)"
  git clone --quiet "$repo_falso/origem.git" "$trabalho/w" 2>/dev/null
  (
    cd "$trabalho/w" || exit 1
    echo x > a; git add -A; git -c user.email=t@t -c user.name=t commit --quiet -m init
    for t in v1.0.0 v1.9.0 v1.10.0 v1.2.0; do git tag "$t"; done
    git push --quiet origin HEAD --tags
  ) || exit 1

  achou="$(ultima_versao_publicada "$repo_falso/origem.git")"
  if [ "$achou" != "1.10.0" ]; then
    printf '  ✗ escolheu a versão errada: esperado 1.10.0, veio "%s"\n' "$achou"
    printf '     (ordem alfabética põe v1.9.0 depois de v1.10.0 — precisa de --sort=-v:refname)\n'
    rm -rf "$repo_falso" "$trabalho"; exit 1
  fi
  printf '  ✓ entre v1.0.0/v1.2.0/v1.9.0/v1.10.0, escolhe 1.10.0 (ordem de VERSÃO, não alfabética)\n'

  commit="$(git -C "$repo_falso/origem.git" rev-parse refs/tags/v1.10.0)" || exit 1
  awk -v commit="$commit" 'BEGIN {
    for (i = 1; i <= 3000; i++) print "update refs/tags/v1.10." i, commit
    print "update refs/tags/v1.11.0-rc1", commit
  }' | git -C "$repo_falso/origem.git" update-ref --stdin || exit 1
  achou="$(ultima_versao_publicada "$repo_falso/origem.git")"
  if [ "$achou" != "1.10.3000" ]; then
    printf '  ✗ remoto com muitas tags: esperado 1.10.3000, veio "%s"\n' "$achou"
    exit 1
  fi
  printf '  ✓ remoto com muitas tags mantém a última versão estável\n'

  vazio="$(mktemp -d)"; git init --quiet --bare "$vazio/sem-tags.git"
  semtag="$(ultima_versao_publicada "$vazio/sem-tags.git")"
  if [ -n "$semtag" ]; then
    printf '  ✗ remoto sem tag devia devolver vazio, veio "%s"\n' "$semtag"
    rm -rf "$repo_falso" "$trabalho" "$vazio"; exit 1
  fi
  printf '  ✓ remoto sem tag nenhuma devolve vazio (o install cai no canal móvel e avisa)\n'
  rm -rf "$repo_falso" "$trabalho" "$vazio"
) || fail=1

echo "packaging: a instalação GRAVA a versão resolvida (não só sabe qual é)"
# The proof above shows that the function chooses right; This shows that the
# install.sh USES it. Those are different claims, and the distinction is not academic:
# I sabotaged the install to return to recording fixed `:latest` and the ENTIRE suite
# turned green, because nothing linked the function to the file that the client receives.
#
# Offline on purpose: REPO_URL points to a local repository with
# known tags, so the assertion is exact (1.10.0) and does not depend
# on the CI reaching GitHub. A test that requires a network to prove
# pinout fails for the wrong reason on the day the network oscillates.
TMP_PIN="$(mktemp -d)"
(
  origem="$TMP_PIN/origem.git"
  git init --quiet --bare "$origem"
  (
    cd "$TMP_PIN" || exit 1
    git clone --quiet "$origem" w 2>/dev/null
    cd w || exit 1
    echo x > a; git add -A; git -c user.email=t@t -c user.name=t commit --quiet -m init
    for t in v1.0.0 v1.9.0 v1.10.0; do git tag "$t"; done
    git push --quiet origin HEAD --tags
  ) || exit 1

  montar_vps "$TMP_PIN/vps" "crmpin" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  export REPO_URL="$origem"
  export DUBLE_RELEASE_TAG=v1.10.0
  rodar install.sh --yes >/dev/null
  unset REPO_URL DUBLE_RELEASE_TAG

  for par in "APP_IMAGE:deskcommcrm" "WORKER_IMAGE:deskcomm-worker" "SCHEDULER_IMAGE:deskcomm-scheduler"; do
    chave="${par%%:*}"; repo="${par##*:}"
    if [ "$(valor_no_env "$VPS_PROJ/.env" "$chave")" != "${IMG_NS}/${repo}:1.10.0" ]; then
      printf '  ✗ %s não foi pinado na versão resolvida (1.10.0): %s\n' "$chave" \
        "$(grep -E "^${chave}=" "$VPS_PROJ/.env" || echo '(ausente)')"
      printf '     instalação de cliente NUNCA nasce em tag móvel — docs/doctrine/packaging.md, invariante 3.\n'
      exit 1
    fi
  done
  if [ "$(valor_no_env "$VPS_PROJ/.env" APP_PULL_POLICY)" = "always" ]; then
    printf '  ✗ tag imutável com pull_policy=always: o CRM só sobe se o GHCR estiver de pé\n'; exit 1
  fi
  printf '  ✓ com v1.0.0/v1.9.0/v1.10.0 no remoto, o .env nasce pinado em 1.10.0 (as três imagens)\n'
) || fail=1
rm -rf "$TMP_PIN"

echo "packaging: a tag do git não basta — as imagens têm de existir"
# The tag was born minutes before the images, and the worker/scheduler only came
# into existence after the releases that are already published:
# `deskcomm-worker:1.2.1` will never exist, because v1.2.1 is past. Without polling the
# registry, the client's .env would receive impossible references and the kit would build
# them here IN SILENCE, from the top of main — app from one release, worker from another code.
#
# 403 is the case that crashes when a new image is released: a newly created
# package in GHCR is born private, and the public repository doesn't change that.
TMP_PRIV="$(mktemp -d)"
(
  # The remote here is a local FIXTURE, as in the pinning test above, and not the
  # repository's default. While the default pointed to upstream (with tags), this
  # case was network dependent and passed by accident; in a fork without a
  # published tag, the version probe returns empty, the install falls at `latest` and
  # the local build warning never comes out — the test failed the fork due to an
  # environmental accident, not due to a defect. With fixture the assertion is deterministic.
  origem="$TMP_PRIV/origem.git"
  git init --quiet --bare "$origem"
  (
    cd "$TMP_PRIV" || exit 1
    git clone --quiet "$origem" w 2>/dev/null
    cd w || exit 1
    echo x > a; git add -A; git -c user.email=t@t -c user.name=t commit --quiet -m init
    git tag v1.0.0
    git push --quiet origin HEAD --tags 2>/dev/null
  )

  montar_vps "$TMP_PRIV/vps" "crmpriv" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  export REPO_URL="$origem"
  export DUBLE_GHCR=403          # package exists but is PRIVATE
  saida="$(rodar install.sh --yes)"
  unset DUBLE_GHCR REPO_URL

  if ! grep -qF "built on this server" <<<"$saida"; then
    printf '  ✗ com as imagens inalcançáveis, o instalador não avisou que ia construir aqui\n'
    printf '     silêncio aqui é o defeito: o dono não descobre que duas peças saíram do fonte local.\n'
    exit 1
  fi
  printf '  ✓ imagens inalcançáveis (403): avisa que vai construir no servidor, em vez de calar\n'

  # And yet the FULL installation — building is slow, not an impediment.
  if ! grep -qE "^APP_IMAGE=" "$VPS_PROJ/.env"; then
    printf '  ✗ a instalação não chegou a escrever o .env\n'; exit 1
  fi
  printf '  ✓ e mesmo assim conclui a instalação (constrói é lento, não é impedimento)\n'
) || fail=1
rm -rf "$TMP_PRIV"

echo "integração: os TRÊS provedores de IA que o instalador oferece"
# The question "qual IA vai atender" has three answers, and until
# now only one of them was exercised: every scenario in this
# suite answers Enter, and Enter is [2] Anthropic. The other two
# were broken, each in a different way, and the entire suite was green:
#
#   [1] OpenRouter → `v_openrouter` was declared as a field validator
#       and never defined. `ask_one` dispatches the validator by NAME, so
#       the non-existent name becomes exit 127: in interactive mode the
#       loop repeats the question forever, and in `--yes` it becomes
#       "OPENROUTER_API_KEY inválido / corrija o .env" with the right .env.
#   [3] OpenAI → whoever chooses OpenAI never goes through the Anthropic
#       field, and the block that writes the .env would do `envq ANTHROPIC_API_KEY
#       "$ANTHROPIC_API_KEY"` without a default. Under `set -u`, this aborts `{ … } >
#       .env` in the middle: file half finished, installation with no way to continue.
#
# The measured path is `--yes`, because that's what `update.sh` and the 2nd run
# use, and because in it the choice comes from the .env — which is how an
# installation that already exists gets here. The assertion is the SAME as in other
# rounds: the last line of the block must be present, otherwise the .env was left in half.
provedor_ok() {  # provedor_ok <description> <key VAR> <value> <AI_PROVIDER expected>
  local desc="$1" var="$2" val="$3" esperado="$4" raiz env_ia
  raiz="$(mktemp -d)"
  (
    montar_vps "$raiz" "crmia" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
    # The .env of whoever chose THIS provider: their key, and NO other.
    # That's the whole point — an .env with the three keys would hide both defects.
    env_ia="$(printf '%s\n' "$BASE_ENV" | grep -v '^ANTHROPIC_API_KEY=')"
    printf '%s\n%s=%s\n' "$env_ia" "$var" "'$val'" > "$raiz/crmia/.env"
    : > "$raiz/docker.log"
    saida="$(cd "$raiz/crmia" && env PATH="$raiz/bin:$PATH" DOCKER_LOG="$raiz/docker.log" \
      CRONTAB_SANDBOX="$CRONTAB_SANDBOX" bash "$raiz/install.sh" --yes 2>&1 || true \
      | sed -E 's/\x1b\[[0-9;]*m//g')"
    if grep -q 'comando não encontrado\|command not found' <<<"$saida"; then
      printf '  ✗ %s — o instalador chamou um comando que não existe:\n' "$desc"
      printf '%s\n' "$saida" | grep 'comando não encontrado\|command not found' | head -2 | sed 's/^/       /'
      exit 1
    fi
    if ! grep -qE '^OWNER_PASSWORD="' "$raiz/crmia/.env"; then
      printf '  ✗ %s — o .env saiu pela metade (parou antes da última linha do bloco)\n' "$desc"
      printf '     últimas chaves gravadas: %s\n' \
        "$(grep -oE '^[A-Z_]+=' "$raiz/crmia/.env" | tail -3 | tr '\n' ' ')"
      exit 1
    fi
    # The choice needs to SURVIVE in the .env, otherwise
    # the 2nd run re-guesses — and re-guessing is like a
    # just-OpenRouter installation is treated as Anthropic again.
    if ! grep -qx "AI_PROVIDER=\"$esperado\"" "$raiz/crmia/.env"; then
      printf '  ✗ %s — AI_PROVIDER não foi gravado como %s: %s\n' "$desc" "$esperado" \
        "$(grep -E '^AI_PROVIDER=' "$raiz/crmia/.env" || echo '(ausente)')"
      exit 1
    fi
    # And the key that the person had is still there, with its value.
    #
    # The fixture enters the OLD format (the `"'$val'"` above, single quotes) and exits
    # here in the NEW format: the value went through the load_env of an updated
    # kit by reading the .env of an old installation, which is the route for
    # those who re-run install.sh after updating the kit. That's why the assertion
    # compares the VALUE, and the input format differs in purpose from the output.
    if ! grep -qx "$var=\"$val\"" "$raiz/crmia/.env"; then
      printf '  ✗ %s — %s não sobreviveu: %s\n' "$desc" "$var" \
        "$(grep -E "^$var=" "$raiz/crmia/.env" || echo '(ausente)')"
      exit 1
    fi
    printf '  ✓ %s\n' "$desc"
  ) || fail=1
  rm -rf "$raiz"
}
provedor_ok "OpenRouter: instala e o .env sai inteiro"  OPENROUTER_API_KEY sk-or-v1-teste openrouter
provedor_ok "OpenAI: instala e o .env sai inteiro"      OPENAI_API_KEY     sk-teste       openai
provedor_ok "Anthropic: instala e o .env sai inteiro"   ANTHROPIC_API_KEY  sk-ant-teste   anthropic


echo "integração: instalar SEM chave de IA — o caminho que a documentação prometia (issue #670)"
# Issue #670: `docs/deploy-selfhost` promises "deixe vazio e cadastre a
# chave depois em IA › Credenciais", and the runtime agrees — `lib/env.ts`
# treats all three keys as optional, and missing them all is `warn`, not an
# error. Not the installer: it required a key that PASSED a real call to the
# provider, and the entire installation stopped without it. There was no way
# to upload the product without first opening an account with an AI provider.
#
# What this scenario measures is the entire path, with the .env of
# someone who does not have an account with any provider: BASE_ENV
# without the three keys and without the AI Gateway (which takes
# precedence in chat resolution). With the field back to mandatory,
# `ask_one` dies in "Falta ANTHROPIC_API_KEY (modo --yes exige .env preenchido)"
# in the configuration collection, and it is the FIRST assertion that turns red.
TMP_SEM_IA="$(mktemp -d)"
(
  montar_vps "$TMP_SEM_IA" "crmsemia" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  mkdir -p "$VPS_PROJ/supabase"; : > "$VPS_PROJ/supabase/baseline.sql"

  # The .env of the skipped interview: BASE_ENV without ANY AI keys.
  printf '%s\n' "$BASE_ENV" \
    | grep -vE '^(ANTHROPIC|OPENROUTER|OPENAI)_API_KEY=|^AI_GATEWAY_API_KEY=' > "$VPS_PROJ/.env"

  rodar_sem_ia() {
    : > "$VPS_LOG"
    (cd "$VPS_PROJ" && env PATH="$VPS_RAIZ/bin:$PATH" DOCKER_LOG="$VPS_LOG" \
      CRONTAB_SANDBOX="$CRONTAB_SANDBOX" SUPABASE_ACCESS_TOKEN= \
      ANTHROPIC_API_KEY= OPENAI_API_KEY= OPENROUTER_API_KEY= AI_GATEWAY_API_KEY= \
      bash "$VPS_RAIZ/install.sh" --yes 2>&1 || true) | sed -E 's/\x1b\[[0-9;]*m//g'
  }

  saida="$(rodar_sem_ia)"

  # The defect mark: with the required field, the installer dies here.
  if grep -qF 'requires a filled-in .env' <<<"$saida"; then
    printf '  ✗ o instalador ainda morre sem chave de IA — o campo do provedor não é `opcional`\n'
    printf '     %s\n' "$(printf '%s' "$saida" | grep -m1 'exige .env preenchido')"
    exit 1
  fi
  # POSITIVE CONTROL: "não morreu" only means something if the installation has
  # come to an end; without this anchor, an install that stopped earlier would pass.
  if ! grep -qF 'Installation complete!' <<<"$saida"; then
    printf '  ✗ a instalação sem chave de IA não chegou à tela final — cenário inconclusivo, não verde\n'
    printf '     última linha: %s\n' "$(printf '%s' "$saida" | grep -v '^$' | tail -1)"
    exit 1
  fi
  # The .env comes out ENTIRE: without key, the last line of the block
  # is still present — the same rule as the provider scenarios above.
  if ! grep -qE '^OWNER_PASSWORD="' "$VPS_PROJ/.env"; then
    printf '  ✗ o .env saiu pela metade na instalação sem chave de IA\n'
    printf '     últimas chaves gravadas: %s\n' \
      "$(grep -oE '^[A-Z_]+=' "$VPS_PROJ/.env" | tail -3 | tr '\n' ' ')"
    exit 1
  fi
  # The key that no one answered comes out DECLARED and empty — the same
  # distinction between absent and declared-and-empty that the APP_ACCENT_HEX case holds.
  if ! grep -qE '^ANTHROPIC_API_KEY=' "$VPS_PROJ/.env"; then
    printf '  ✗ ANTHROPIC_API_KEY nem apareceu no .env (esperado: declarada e vazia)\n'; exit 1
  fi
  if [ -n "$(valor_no_env "$VPS_PROJ/.env" ANTHROPIC_API_KEY)" ]; then
    printf '  ✗ ANTHROPIC_API_KEY veio com valor [%s] — ninguém digitou nada\n' \
      "$(valor_no_env "$VPS_PROJ/.env" ANTHROPIC_API_KEY)"; exit 1
  fi
  # THE END SCREEN remembers the way back. The measurement is on the RABO (after
  # "Instalação concluída"), as in the case of the Site URL: it is the only screen that the
  # person reads in its entirety, and a warning in the middle of the ten-minute log does not count.
  rabo="${saida##*Installation complete!}"
  if ! grep -qF "The AI isn't serving customers yet" <<<"$rabo"; then
    printf '  ✗ a tela final não avisa que a IA ainda não atende\n'
    printf '     últimas linhas da saída:\n'
    printf '%s\n' "$saida" | grep -v '^$' | tail -15 | sed 's/^/       /'
    exit 1
  fi
  if ! grep -qF 'AI › Credentials' <<<"$rabo"; then
    printf '  ✗ o aviso da tela final não diz ONDE cadastrar a chave (IA › Credenciais)\n'; exit 1
  fi
  printf '  ✓ sem chave de IA: instala, .env inteiro, e a tela final dá o caminho de volta\n'

  # The SAME tail remembers the path for SENDing an email (issue #1110): without Resend or SMTP,
  # the invitation and PDF from LGPD don't come out, and the final screen tells you where to call.
  if ! grep -qF "Sending email doesn't work yet" <<<"$rabo"; then
    printf '  ✗ a tela final não avisa que o envio de e-mail ainda não funciona\n'
    printf '     últimas linhas da saída:\n'
    printf '%s\n' "$saida" | grep -v '^$' | tail -15 | sed 's/^/       /'
    exit 1
  fi
  if ! grep -qF 'Admin → Email' <<<"$rabo"; then
    printf '  ✗ o aviso da tela final não diz ONDE configurar o envio (Admin → E-mail)\n'; exit 1
  fi
  printf '  ✓ sem Resend/SMTP: a tela final dá o caminho do envio de e-mail\n'

  # ── The other side: with the key, the warning does NOT appear ────────────────────────
  # Without this, a `pendencia_da_ia` that prints would always pass in
  # the case above and would become noise in every installation that
  # already has a key — including in the `provedor_ok` runs just above.
  printf '%s\n' "$BASE_ENV" > "$VPS_PROJ/.env"
  saida="$(rodar_sem_ia)"
  if ! grep -qF 'Installation complete!' <<<"$saida"; then
    printf '  ✗ (controle) a segunda rodada, com chave, não chegou à tela final — cenário inconclusivo\n'
    exit 1
  fi
  if grep -qF "The AI isn't serving customers yet" <<<"$saida"; then
    printf '  ✗ com a chave presente, a tela final avisou que falta chave de IA\n'
    printf '     (o instalador recebeu a chave do .env mas o aviso da pendência saiu mesmo assim)\n'; exit 1
  fi
  printf '  ✓ com a chave presente, o lembrete não aparece (o aviso não é ruído permanente)\n'

  # ── The other side of the email: with Resend in the .env, the warning DOES NOT appear ─────
  # The same criterion as the AI check: a `pendencia_do_email` that always
  # printed would become noise on every installation already sending email.
  printf '%s\nRESEND_API_KEY=%s\nRESEND_FROM_EMAIL=%s\n' \
    "$BASE_ENV" "'re-teste'" "'eu@exemplo.com.br'" > "$VPS_PROJ/.env"
  saida="$(rodar_sem_ia)"
  if ! grep -qF 'Installation complete!' <<<"$saida"; then
    printf '  ✗ (controle do e-mail) a rodada com Resend não chegou à tela final — cenário inconclusivo\n'
    exit 1
  fi
  if grep -qF "Sending email doesn't work yet" <<<"$saida"; then
    printf '  ✗ com a Resend no .env, a tela final avisou que falta envio de e-mail\n'
    printf '     (o instalador recebeu a chave do .env mas o aviso da pendência saiu mesmo assim)\n'; exit 1
  fi
  printf '  ✓ com a Resend no .env, o lembrete do envio não aparece\n'
) || fail=1
rm -rf "$TMP_SEM_IA"


echo "integração: consentimento de telemetria no --yes (issue #668)"
# What #668 measured: `.env.hostgator.example` had `SENTRY_DSN=` ACTIVE,
# `load_env` defined the variable, and `[ -z "${SENTRY_DSN+x}" ]` of install.sh
# (:1423) read this as "a pessoa já decidiu" — the interactive mode
# question and the --yes mode `off` were skipped. Every installation done
# by copying the example sent an error report without anyone choosing it.
#
# What this block adds to the text presence tests: it RUN install.sh
# and read the remaining `.env`, which is the file the person is left
# with. The distinction that the issue asks for is between "nunca
# decidiu" (ABSENT key) and "aceitou" (declared and EMPTY key) — both
# see the same text in any source grep, and only appear in the behavior.
#
# Case (a) COPIES the Sentry lines from the template instead of rewriting
# them: this is how reactivating the key fails here. Without this, the
# scenario would measure the fixture, not the template that the person copies.
SENTRY_DO_TEMPLATE="$(grep -E '^[[:space:]]*#?[[:space:]]*SENTRY_DSN=' "$EXEMPLO" 2>/dev/null || true)"
if [ -z "$SENTRY_DO_TEMPLATE" ]; then
  # Loud voice: the kit also runs outside the repository,
  # and skipping silently is indistinguishable from passing.
  printf '  — pulado: não achei linha de SENTRY_DSN em %s\n' "$EXEMPLO"
else
  telemetria_ok() {  # telemetria_ok <description> <extra lines from .env> <expected line in final .env>
    local desc="$1" extra="$2" esperado="$3" raiz
    raiz="$(mktemp -d)"
    (
      # The scenario declares the environment itself: an SENTRY_DSN
      # exported in the shell of whoever runs the suite would enter
      # install.sh through `env` of `rodar` and decide the case instead of the fixture.
      unset SENTRY_DSN
      montar_vps "$raiz" "crmsentry" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
      mkdir -p "$VPS_PROJ/supabase"; : > "$VPS_PROJ/supabase/baseline.sql"
      saida="$(rodar install.sh --yes "$extra")"
      # POSITIVE CONTROL: the measurement criterion of the above provider
      # scenarios. If `.env` came out halfway, the absence of the expected
      # line doesn't measure any consent — it measures an install that died.
      if ! grep -qE '^OWNER_PASSWORD="' "$VPS_PROJ/.env"; then
        printf '  ✗ %s — o .env saiu pela metade (parou antes da última linha do bloco)\n' "$desc"
        printf '     última linha da saída: %s\n' "$(printf '%s' "$saida" | grep -v '^$' | tail -1)"
        exit 1
      fi
      if ! grep -qx "SENTRY_DSN=$esperado" "$VPS_PROJ/.env"; then
        printf '  ✗ %s — esperava SENTRY_DSN=%s, veio: %s\n' "$desc" "$esperado" \
          "$(grep -E '^SENTRY_DSN=' "$VPS_PROJ/.env" || echo '(ausente)')"
        exit 1
      fi
      printf '  ✓ %s\n' "$desc"
    ) || fail=1
    rm -rf "$raiz"
  }
  telemetria_ok "template copiado (sem escolha): o --yes grava off, não consente por ninguém" \
    "$SENTRY_DO_TEMPLATE" '"off"'
  telemetria_ok "quem ACEITOU (chave declarada e vazia) continua aceitando na reexecução" \
    "SENTRY_DSN=''" '""'
  telemetria_ok "DSN próprio sobrevive à reexecução" \
    "SENTRY_DSN='https://abc123@o0.ingest.sentry.io/42'" '"https://abc123@o0.ingest.sentry.io/42"'
fi


echo "integração: instalação NOVA numa VPS com Traefik em modo host"
# install.sh runs against a `docker` double that imitates Hostinger: 80/443
# busy, NO ONE publishing, a Traefik on `--network host`, and the project
# network not yet existing (it's a new installation). The three points measured on the
# docker 28.3.2 and compose v2.38.2 are in install.sh's comments.
#
# The folder is capitalized on purpose: the name of the project that compose
# uses is `crmhost_teste`, and a raw `basename` would tell the installer to
# create `CRM.Host_Teste_proxy` while compose would look for another network.
TMP4="$(mktemp -d)"
(
  montar_vps "$TMP4" "CRM.Host_Teste" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  # `dc exec app node` é a sonda de saúde. Sem resposta o instalador tenta 30
  # vezes com 3s de intervalo, e cada rodada deste teste custaria 90 segundos —
  # suíte lenta é suíte que ninguém roda.
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
  # `--entrypoint` só aparece no porta_publicavel: o bind falha, 80/443 ocupadas.
  # Os demais `docker run` (psql do validador) seguem normais.
  run)     case "$*" in *--entrypoint*) exit 1 ;; esac; exit 0 ;;
  # Ninguém publica porta; o Traefik só aparece filtrando por rede host.
  ps)      for a in "$@"; do [ "$a" = "network=host" ] && em_host=1; done
           [ "${em_host:-0}" = 1 ] && printf 'traefik-hostinger|hostinger|traefik:v3.3|\n'; exit 0 ;;
  # Config.Env é a leitura dos entrypoints. Este Traefik chama as portas de
  # `http`/`https` (como o EasyPanel), e NÃO de web/websecure: é o que separa
  # "leu a configuração do proxy" de "repetiu o default da documentação".
  inspect) case "$*" in
             *Config.Env*)  printf 'TRAEFIK_ENTRYPOINTS_HTTP_ADDRESS=:80\nTRAEFIK_ENTRYPOINTS_HTTPS_ADDRESS=:443\n';;
             *NetworkMode*) printf 'host\n';;
             *Networks*)    printf 'host \n';;
           esac; exit 0 ;;
  # Instalação nova: a rede do projeto ainda NÃO existe.
  network) case "$2" in inspect) exit 1 ;; esac; exit 0 ;;
esac
exit 0
STUB
  LOG="$VPS_LOG"; PROJ="$VPS_PROJ"

  # ── 1) --yes without REVERSE_PROXY: scan FINDS, but cannot act alone ──
  # In host mode, Docker does not show the port to ANYONE, so "único Traefik em modo
  # host" does not prove "é ele quem está com as portas": with a native nginx holding
  # 80/443 and a Traefik in host mode serving something else, the CRM would go up
  # behind a proxy that does not respond — "com sucesso" installation and a silent
  # site. With no one to ask, the right thing to do is stop. And stopping has to be
  # DIFFERENT from not finding it: refusal names the container found and teaches the way out.
  saida="$(rodar install.sh --yes)"
  chegou_na_deteccao || exit 1
  if grep -qF 'are already taken' <<<"$saida"; then
    printf '  ✗ caiu no painel genérico: a varredura de modo host não achou o Traefik\n'
    printf '     %s\n' "$(grep -m1F 'are already taken' <<<"$saida")"; exit 1
  fi
  if ! grep -q "traefik-hostinger" <<<"$saida"; then
    printf '  ✗ a recusa não nomeia o Traefik encontrado — quem lê não sabe o que confirmar\n'; exit 1
  fi
  if ! grep -q 'REVERSE_PROXY=traefik' <<<"$saida"; then
    printf '  ✗ a recusa não ensina a saída (REVERSE_PROXY=traefik no .env)\n'; exit 1
  fi
  if grep -qE '^TRAEFIK_NETWORK=' "$PROJ/.env"; then
    printf '  ✗ recusou mas agiu: gravou %s no .env\n' "$(grep -E '^TRAEFIK_NETWORK=' "$PROJ/.env")"; exit 1
  fi
  printf '  ✓ --yes: acha o Traefik em modo host e RECUSA nomeando o que achou\n'

  # ── 2 and 3) interactive: the SAME VPS, the same .env, only the response changes ────────
  # The pair is the test. If the installer had decided to do the scanning again on his
  # own, both sides would have given the same outcome and one of them would have failed
  # — you can't pass both without reading the answer. That's why we're not looking for
  # the TEXT of the question here: bash's `read -p` only prints the prompt when stdin
  # is a terminal, and tying the test to the prose is tying the behavior to the writing.
  saida="$(rodar install.sh "" "" "s${RESTO_DAS_PERGUNTAS}")"
  chegou_na_deteccao || exit 1
  if ! grep -q 'traefik-hostinger' <<<"$saida"; then
    printf '  ✗ o instalador nem mostrou o que encontrou antes de agir\n'; exit 1
  fi
  # The network is EXTERNAL in compose: if it doesn't exist, `up -d` dies in "declared as
  # external, but could not be found" — even in a new installation, which is normal.
  # Creating is the answer; refusing would allow only those who have already installed to install.
  if ! grep -qx 'network create crmhost_teste_proxy' "$LOG"; then
    printf '  ✗ a rede do projeto não foi criada — o "up -d" morreria em "declared as external"\n'
    printf '     chamadas de rede vistas: %s\n' "$(grep '^network' "$LOG" | tr '\n' ' ')"; exit 1
  fi
  if ! grep -qx 'TRAEFIK_NETWORK="crmhost_teste_proxy"' "$PROJ/.env"; then
    printf '  ✗ TRAEFIK_NETWORK errado no .env: %s\n' "$(grep -E '^TRAEFIK_NETWORK=' "$PROJ/.env" || echo '(ausente)')"
    exit 1
  fi
  printf '  ✓ confirmando "s": cria a bridge e grava a rede com o nome que o compose usa\n'

  # The label with an entrypoint that does not exist does not give an error: Traefik ignores
  # the route and the domain falls into 404 on the panel, with the installation all green.
  # Therefore, the names must come from the proxy found, and not from the default in the documentation.
  if ! grep -qx 'TRAEFIK_ENTRYPOINT="https"' "$PROJ/.env" \
     || ! grep -qx 'TRAEFIK_ENTRYPOINT_HTTP="http"' "$PROJ/.env"; then
    printf '  ✗ os entrypoints do .env não são os do Traefik encontrado (http/:80, https/:443):\n'
    printf '     %s\n' "$(grep -E '^TRAEFIK_ENTRYPOINT' "$PROJ/.env" | tr '\n' ' ' || echo '(ausentes)')"
    exit 1
  fi
  printf '  ✓ os entrypoints gravados são os que o Traefik da hospedagem declara\n'

  saida="$(rodar install.sh "" "" "n${RESTO_DAS_PERGUNTAS}")"
  chegou_na_deteccao || exit 1
  if grep -qx 'network create crmhost_teste_proxy' "$LOG"; then
    printf '  ✗ respondendo "n" o instalador seguiu assim mesmo (criou a rede)\n'; exit 1
  fi
  if grep -qE '^TRAEFIK_NETWORK=' "$PROJ/.env"; then
    printf '  ✗ respondendo "n" ainda gravou %s no .env\n' "$(grep -E '^TRAEFIK_NETWORK=' "$PROJ/.env")"; exit 1
  fi
  printf '  ✓ respondendo "n": para, sem gravar proxy nenhum\n'

  # ── 4) REVERSE_PROXY=traefik at hand: the choice is up to the installer ─────────────
  # It's the path that the lock panel TEACHES — and the most traveled of all.
  # Whoever obeys SKIP the entire detection and dies later in "Não consegui
  # descobrir a rede Docker do seu Traefik", because `traefik_container` was
  # only filled within the branch that was skipped. The installer ordered
  # something to be done that he himself didn't know how to finish. There is no
  # question here: the explicit declaration in .env is already the answer, including --yes.
  saida="$(rodar install.sh --yes "REVERSE_PROXY='traefik'")"
  chegou_na_deteccao || exit 1
  if grep -qF "I couldn't find out your Traefik's Docker network" <<<"$saida"; then
    printf '  ✗ com REVERSE_PROXY=traefik no .env o instalador morre sem achar a rede\n'; exit 1
  fi
  if ! grep -qx 'TRAEFIK_NETWORK="crmhost_teste_proxy"' "$PROJ/.env"; then
    printf '  ✗ REVERSE_PROXY=traefik à mão: TRAEFIK_NETWORK saiu %s\n' \
      "$(grep -E '^TRAEFIK_NETWORK=' "$PROJ/.env" || echo '(ausente)')"; exit 1
  fi
  printf '  ✓ REVERSE_PROXY=traefik escrito à mão também acha a rede, sem perguntar\n'
) || fail=1
rm -rf "$TMP4"

echo "integração: instalar de uma CÓPIA IRMÃ, com o CRM já no ar (2026-08-24)"
# The decide_proxy cases above exercise the FUNCTION. This runs the entire
# install.sh, because the real defect can come back via two independent paths:
# the rule (within decide_proxy) or the call site (failing to pass the tree).
# A function-only test turns green while the product installs over production.
#
# The VPS in this test is the one that actually happened: a DeskcommCRM live in
# /root/DeskcommCRM (Caddy publishing 80/443, project `deskcommcrm`), and the
# installer running from ANOTHER copy — whose folder is also called DeskcommCRM,
# so the project collides and the previous version said "é a re-execução, siga".
TMP_IRMA="$(mktemp -d)"
(
  montar_vps "$TMP_IRMA" "DeskcommCRM" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
  # 80/443 ocupadas: o bind de teste falha.
  run)     case "$*" in *--entrypoint*) exit 1 ;; esac; exit 0 ;;
  # O Caddy da instalação que está NO AR, com o MESMO nome de projeto.
  ps)      for a in "$@"; do [ "$a" = "network=host" ] && em_host=1; done
           [ "${em_host:-0}" = 1 ] && exit 0
           printf 'deskcommcrm-caddy-1|deskcommcrm|caddy:2-alpine|0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp\n'
           exit 0 ;;
  # A árvore que pariu aquele contêiner — o dado que separa irmã de re-execução.
  inspect) case "$*" in *working_dir*) printf '/root/DeskcommCRM\n' ;; esac; exit 0 ;;
  network) case "$2" in inspect) exit 1 ;; esac; exit 0 ;;
esac
exit 0
STUB
  LOG="$VPS_LOG"; PROJ="$VPS_PROJ"

  saida="$(rodar install.sh --yes)"
  chegou_na_deteccao || exit 1

  # 1. Refusal. The symptom of the defect was to install silently; anything that
  #    Don't be stopping here is the default back.
  if ! grep -qF "There's already a LeadPilot CRM LIVE" <<<"$saida"; then
    printf '  ✗ NÃO recusou a instalação por cima da que está no ar\n'
    printf '     últimas linhas: %s\n' "$(printf '%s' "$saida" | tail -3 | tr '\n' ' ')"; exit 1
  fi
  # 2. Name the tree of the OTHER — without it, the reader won't know which folder to use.
  if ! grep -q '/root/DeskcommCRM' <<<"$saida"; then
    printf '  ✗ a recusa não diz ONDE está a instalação que já existe\n'; exit 1
  fi
  # 3. Teaches actionable output (update what exists).
  if ! grep -q 'update.sh' <<<"$saida"; then
    printf '  ✗ a recusa não ensina o caminho (update.sh na pasta que já existe)\n'; exit 1
  fi
  # 4. He really refused: he couldn't have gone up at all. `up -d` after refusal
  #    it would be the worst outcome — the right message and the damage done anyway.
  if grep -qE '^compose .*up -d' "$LOG"; then
    printf '  ✗ recusou mas subiu a stack mesmo assim: %s\n' "$(grep -m1 -E '^compose .*up -d' "$LOG")"; exit 1
  fi
  printf '  ✓ recusa, nomeia a instalação no ar e não sobe nada\n'

  # ── The other side: the SAME VPS, the SAME project name, but running from within
  # of the tree that IS the owner. This is legitimate re-execution — the path the
  # kit teaches you to correct a response — and you must follow it. Without this
  # pair, it would be enough to block everything for the above test to turn green.
  cat > "$VPS_RAIZ/bin/docker-inner" <<STUB2
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "\$DOCKER_LOG"
case "\$1" in
  compose) case "\$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
  run)     case "\$*" in *--entrypoint*) exit 1 ;; esac; exit 0 ;;
  ps)      for a in "\$@"; do [ "\$a" = "network=host" ] && em_host=1; done
           [ "\${em_host:-0}" = 1 ] && exit 0
           printf 'deskcommcrm-caddy-1|deskcommcrm|caddy:2-alpine|0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp\n'
           exit 0 ;;
  inspect) case "\$*" in *working_dir*) printf '%s\n' "$VPS_PROJ" ;; esac; exit 0 ;;
  network) case "\$2" in inspect) exit 1 ;; esac; exit 0 ;;
esac
exit 0
STUB2
  chmod +x "$VPS_RAIZ/bin/docker-inner"
  saida="$(rodar install.sh --yes)"
  chegou_na_deteccao || exit 1
  if grep -qF "There's already a LeadPilot CRM LIVE" <<<"$saida"; then
    printf '  ✗ bloqueou a RE-EXECUÇÃO legítima (mesma árvore) — o kit manda rodar de novo\n'; exit 1
  fi
  printf '  ✓ e a re-execução de dentro da própria árvore continua passando\n'
) || fail=1
rm -rf "$TMP_IRMA"

echo "integração: instalação NOVA numa VPS com Traefik em bridge PRÓPRIA (Coolify)"
# The NON-host path, which is most VPS with a panel — and which the new question
# could have messed up without anyone seeing. Here the Ports column of `docker ps`
# says who has the doors: there is PROOF, so don't ask anything, not even at --yes.
# Pressing the host mode election could not cost a question to those who never
# needed it — nor a network created for nothing: the panel bridge already exists,
# and the network to point to is HIS (measured with real Traefik v3.3: with the label
# in the project network, the request is in HTTP 000; in the proxy network, HTTP 200).
TMP5="$(mktemp -d)"
(
  montar_vps "$TMP5" "crmcoolify" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
  run)     case "$*" in *--entrypoint*) exit 1 ;; esac; exit 0 ;;
  # O Traefik do painel PUBLICA as portas — a coluna Ports é exatamente a prova
  # que falta no modo host. A varredura por rede host não acha nada aqui.
  ps)      for a in "$@"; do [ "$a" = "network=host" ] && em_host=1; done
           [ "${em_host:-0}" = 1 ] && exit 0
           printf 'traefik-coolify|coolify|traefik:v3.3|0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp\n'
           exit 0 ;;
  inspect) case "$*" in *NetworkMode*) printf 'coolify\n';; *Networks*) printf 'coolify \n';; esac; exit 0 ;;
  # A rede do painel já existe, e é bridge.
  network) case "$2" in inspect) printf 'bridge\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  saida="$(rodar install.sh --yes)"
  chegou_na_deteccao || exit 1
  if grep -qF 'I stop here instead of guessing' <<<"$saida"; then
    printf '  ✗ recusou uma eleição que TEM prova (a coluna Ports diz quem publica)\n'; exit 1
  fi
  if ! grep -qx 'TRAEFIK_NETWORK="coolify"' "$VPS_PROJ/.env"; then
    printf '  ✗ TRAEFIK_NETWORK devia ser a rede do proxy: saiu %s\n' \
      "$(grep -E '^TRAEFIK_NETWORK=' "$VPS_PROJ/.env" || echo '(ausente)')"; exit 1
  fi
  if grep -q '^network create' "$VPS_LOG"; then
    printf '  ✗ criou rede à toa: %s\n' "$(grep -m1 '^network create' "$VPS_LOG")"; exit 1
  fi
  printf '  ✓ com prova na coluna Ports segue sem perguntar, e usa a rede do proxy\n'
) || fail=1
rm -rf "$TMP5"

echo "integração: Traefik pendurado em MAIS DE UMA rede Docker"
# The above function decides; This case proves that install.sh obeys
# the decision — including the refusal, which only applies if the
# installer STOPS instead of falling into default. The proxy networks
# come from REDES_DO_PROXY for the same VPS to serve all three endpoints.
TMP_REDES="$(mktemp -d)"
(
  montar_vps "$TMP_REDES" "crmredes" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
  run)     case "$*" in *--entrypoint*) exit 1 ;; esac; exit 0 ;;
  ps)      for a in "$@"; do [ "$a" = "network=host" ] && em_host=1; done
           [ "${em_host:-0}" = 1 ] && exit 0
           printf 'coolify-proxy|coolify|traefik:v3.3|0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp\n'
           exit 0 ;;
  inspect) case "$*" in *NetworkMode*) printf '%s\n' "${REDES_DO_PROXY%% *}";; *Networks*) printf '%s \n' "$REDES_DO_PROXY";; esac; exit 0 ;;
  network) case "$2" in inspect) printf 'bridge\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  export REDES_DO_PROXY="aaa-simulado coolify"
  saida="$(rodar install.sh --yes)"
  chegou_na_deteccao || exit 1
  if ! grep -qx 'TRAEFIK_NETWORK="coolify"' "$VPS_PROJ/.env"; then
    printf '  ✗ com aaa-simulado e coolify, TRAEFIK_NETWORK saiu %s (esperava coolify)\n' \
      "$(grep -E '^TRAEFIK_NETWORK=' "$VPS_PROJ/.env" || echo '(ausente)')"; exit 1
  fi
  printf '  ✓ entre várias redes, prefere a coolify mesmo fora da ordem alfabética\n'

  export REDES_DO_PROXY="rede-a rede-b"
  saida="$(rodar install.sh --yes)"
  chegou_na_deteccao || exit 1
  if grep -qE '^TRAEFIK_NETWORK=' "$VPS_PROJ/.env"; then
    printf '  ✗ sem a coolify escolheu às cegas: %s\n' "$(grep -E '^TRAEFIK_NETWORK=' "$VPS_PROJ/.env")"; exit 1
  fi
  if ! grep -qF 'rede-a rede-b' <<<"$saida" || ! grep -qF 'TRAEFIK_NETWORK=<name>' <<<"$saida"; then
    printf '  ✗ a recusa não nomeia as redes encontradas e/ou não manda declarar TRAEFIK_NETWORK\n'
    printf '%s\n' "$saida" | tail -5 | sed 's/^/       /'; exit 1
  fi
  printf '  ✓ sem a coolify, para nomeando as redes e mandando declarar TRAEFIK_NETWORK\n'

  saida="$(rodar install.sh --yes "TRAEFIK_NETWORK='rede-b'")"
  chegou_na_deteccao || exit 1
  if ! grep -qx 'TRAEFIK_NETWORK="rede-b"' "$VPS_PROJ/.env"; then
    printf '  ✗ TRAEFIK_NETWORK declarado não venceu a descoberta: saiu %s\n' \
      "$(grep -E '^TRAEFIK_NETWORK=' "$VPS_PROJ/.env" || echo '(ausente)')"; exit 1
  fi
  printf '  ✓ TRAEFIK_NETWORK declarado continua vencendo a descoberta\n'

  # Exported in the environment (without being in the .env) goes through the SAME -z condition.
  saida="$(TRAEFIK_NETWORK=rede-b rodar install.sh --yes)"
  chegou_na_deteccao || exit 1
  if ! grep -qx 'TRAEFIK_NETWORK="rede-b"' "$VPS_PROJ/.env"; then
    printf '  ✗ TRAEFIK_NETWORK exportado não venceu a descoberta: saiu %s\n' \
      "$(grep -E '^TRAEFIK_NETWORK=' "$VPS_PROJ/.env" || echo '(ausente)')"; exit 1
  fi
  printf '  ✓ TRAEFIK_NETWORK exportado no ambiente também vence a descoberta\n'
) || fail=1
rm -rf "$TMP_REDES"

echo "DDL: a conexão do schema é separada da que vai para os contêineres (issue #192)"
# `SUPABASE_DB_URL` accumulated two roles in a single string: it goes to `.env` —
# and the compose delivers the entire `.env` to `app` and `worker` (`env_file`) — And
# it was the same one that ran `create extension`, `baseline.sql` and the owner's
# promotion. In the cloud it goes unnoticed: the pooler string is already privileged.
# In an OWN Supabase the first installation crashes, and the only way out was to edit
# `.env` by hand between one step and another (issue #192, found actually installing).
#
# The two scenarios below are a pair, and one alone doesn't prove anything: WITHOUT the new
# variable nothing can change (the park already installed), and WITH it the DDL has to go
# through one string while `.env` receives the other. Only the difference between the two
# shows that the resolution exists — a scenario alone turns green with the variable ignored.
#
# The fixture needs `supabase/baseline.sql`: without this file
# install.sh skips the entire 7 step and the log would have no psql to
# measure. This is why no previous scenario in this suite touched on this path.

# The connection strings that arrived at psql/pg_dump in the scenario, without repeating.
strings_de_banco() { grep -oE '(psql|pg_dump) [^ ]+' "$VPS_LOG" | awk '{print $2}' | sort -u; }
# Ditto, apart from the validator probe (`psql <url> -tAc select 1`): it exists
# precisely to test the APP connection, so using the app string there is the
# right behavior — that's what the person just responded. Without this distinction
# the case would measure "trocaram tudo", which is something else (and a defect).
strings_de_schema() {
  grep -E '(psql|pg_dump) ' "$VPS_LOG" | grep -v -- '-tAc select 1$' \
    | grep -oE '(psql|pg_dump) [^ ]+' | awk '{print $2}' | sort -u
}
# Derived from BASE_ENV, not copied: two copies of the same literal desynchronize
# on the day the base scenario changes strings, and then the test fails by mistake.
URL_DO_APP="$(printf '%s\n' "$BASE_ENV" | sed -n "s/^SUPABASE_DB_URL='\(.*\)'$/\1/p")"
URL_DO_DONO='postgresql://supabase_admin:senhadodono@db-proprio.exemplo.com.br:5432/postgres'

TMP_DDL_A="$(mktemp -d)"
(
  montar_vps "$TMP_DDL_A" "crmddla" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  mkdir -p "$VPS_PROJ/supabase"; : > "$VPS_PROJ/supabase/baseline.sql"
  rodar install.sh --yes >/dev/null

  # Emptiness: without a call to Postgres there is nothing to measure,
  # and the empty list of "strings erradas" would be read as approval.
  n="$(grep -cE '(psql|pg_dump) ' "$VPS_LOG")"
  if [ "${n:-0}" -lt 5 ]; then
    printf '  ✗ o install.sh falou %s vez(es) com o Postgres — teste inconclusivo, não verde\n' "${n:-0}"
    printf '     (esperadas: extensões, sonda de schema, baseline, contagem de tabelas, promoção do dono)\n'; exit 1
  fi
  vistas="$(strings_de_banco)"
  if [ "$vistas" != "$URL_DO_APP" ]; then
    printf '  ✗ sem SUPABASE_DB_ADMIN_URL o kit deixou de usar a string de sempre — quem já instalou quebra:\n'
    printf '%s\n' "$vistas" | sed 's/^/       /'; exit 1
  fi
  printf '  ✓ sem a variável nova: as %s conversas com o Postgres usam a string de sempre\n' "$n"
) || fail=1
rm -rf "$TMP_DDL_A"

TMP_DDL_B="$(mktemp -d)"
(
  montar_vps "$TMP_DDL_B" "crmddlb" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  mkdir -p "$VPS_PROJ/supabase"; : > "$VPS_PROJ/supabase/baseline.sql"
  # By the ENVIRONMENT, and not by a line in `.env`: it is the path that does NOT
  # leave the owner's credential in the file that the compose delivers to the
  # containers. If the scenario declared it in `.env`, the install.sh preservation
  # loop would copy it back and the assertion below would measure the test, not the kit.
  export SUPABASE_DB_ADMIN_URL="$URL_DO_DONO"
  rodar install.sh --yes >/dev/null
  unset SUPABASE_DB_ADMIN_URL

  n="$(grep -cE '(psql|pg_dump) ' "$VPS_LOG")"
  if [ "${n:-0}" -lt 5 ]; then
    printf '  ✗ o install.sh falou %s vez(es) com o Postgres — teste inconclusivo, não verde\n' "${n:-0}"; exit 1
  fi
  vistas="$(strings_de_schema)"
  if [ "$vistas" != "$URL_DO_DONO" ]; then
    printf '  ✗ com SUPABASE_DB_ADMIN_URL declarada, o schema NÃO foi por ela:\n'
    printf '%s\n' "$vistas" | sed 's/^/       /'
    printf '     esperava só: %s\n' "$URL_DO_DONO"
    grep -nE '(psql|pg_dump) ' "$VPS_LOG" | sed 's/^/       /'; exit 1
  fi
  printf '  ✓ com a variável nova: todo trabalho de schema vai pela conexão do dono\n'

  # The other side, and this is what distinguishes the correction from a
  # "trocaram tudo": in the SAME execution, the probe that checks the app's
  # connection string has to continue using the app's. A patch that replaced
  # the block variable would make the top assertion green and this one red.
  if ! grep -qF -- "psql $URL_DO_APP -tAc select 1" "$VPS_LOG"; then
    printf '  ✗ a sonda que valida a conexão do APP deixou de usar a string do app\n'
    printf '     — ela passaria a aprovar uma credencial que o app nunca vai usar.\n'
    grep -nE 'psql .* -tAc select 1$' "$VPS_LOG" | sed 's/^/       /'; exit 1
  fi
  printf '  ✓ e a conferência da conexão do app continua sendo feita com a do app\n'

  gravada="$(valor_no_env "$VPS_PROJ/.env" SUPABASE_DB_URL)"
  if [ "$gravada" != "$URL_DO_APP" ]; then
    printf '  ✗ o .env não recebeu a string do APP: [%s]\n' "$gravada"; exit 1
  fi
  printf '  ✓ e o .env continua recebendo a string do app\n'

  # The half that gives meaning to the separation: if the owner's credential ends up
  # in `.env`, the compose hands it over to the app and the worker via `env_file` —
  # and the app once again has in its hands the power that this issue took away from it.
  if grep -q 'SUPABASE_DB_ADMIN_URL' "$VPS_PROJ/.env"; then
    printf '  ✗ a credencial do DONO foi gravada no .env — o compose a entrega aos contêineres:\n'
    printf '       %s\n' "$(grep -m1 'SUPABASE_DB_ADMIN_URL' "$VPS_PROJ/.env")"; exit 1
  fi
  printf '  ✓ e NÃO grava a do dono no .env (que o compose entregaria aos contêineres)\n'
) || fail=1
rm -rf "$TMP_DDL_B"

echo "DDL: o update.sh reaplica o baseline pela conexão do dono"
# update.sh is the part that hurts the most and that no one sees: it runs alone
# through agent.sh's cron, and it is it that delivers new migration to the clone. With
# the smaller role on `.env` — which is what `docs/deploy-selfhost/README.md` §2
# recommends — `baseline.sql` started to crash with each update, without anyone reading the screen.
#
# Here the variable comes from `.env` on purpose: it is the only way for cron to
# have the credential, and it is what the documentation says for those who want to
# update it alone. The backup comes together (without `--skip-backup`) because
# `pg_dump` has the same problem with a worse face: with a smaller role it only dumps
# what it sees and comes out GREEN — partial backup that only appears when restoring.
TMP_DDL_C="$(mktemp -d)"
(
  montar_vps "$TMP_DDL_C" "crmddlc" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  mkdir -p "$VPS_PROJ/supabase"; : > "$VPS_PROJ/supabase/baseline.sql"
  # update.sh decides what to install by TAG: without a published
  # version, it stops before the database, and the test would pass empty.
  (cd "$VPS_PROJ" && git init -q -b main . \
    && git -c user.email=t@exemplo -c user.name=teste add -A \
    && git -c user.email=t@exemplo -c user.name=teste commit -qm base \
    && git tag v9.9.9) >/dev/null 2>&1

  saida="$(rodar update.sh "" "SUPABASE_DB_ADMIN_URL='$URL_DO_DONO'
INTERNAL_SECRET='segredo-de-teste'
NEXT_PUBLIC_APP_URL='https://crm.exemplo.com.br'")"

  n_dump="$(grep -cE 'pg_dump ' "$VPS_LOG")"
  n_psql="$(grep -cE 'psql ' "$VPS_LOG")"
  if [ "${n_dump:-0}" -lt 1 ] || [ "${n_psql:-0}" -lt 2 ]; then
    printf '  ✗ o update.sh não chegou ao banco (pg_dump=%s psql=%s) — inconclusivo, não verde\n' \
      "${n_dump:-0}" "${n_psql:-0}"
    printf '     última linha da saída: %s\n' "$(printf '%s' "$saida" | tail -1)"; exit 1
  fi
  vistas="$(strings_de_banco)"
  if [ "$vistas" != "$URL_DO_DONO" ]; then
    printf '  ✗ a atualização não usou a conexão do dono:\n'
    printf '%s\n' "$vistas" | sed 's/^/       /'; exit 1
  fi
  printf '  ✓ baseline (%s psql) e backup (%s pg_dump) pela conexão do dono\n' "$n_psql" "$n_dump"
) || fail=1
rm -rf "$TMP_DDL_C"

echo "install.sh re-executado: deadlock no baseline faz o arquivo ser aplicado de novo"
# Regarding a database that ALREADY has the scheme, install.sh follows the
# update.sh contract (without ON_ERROR_STOP) and had the same hole: a `deadlock
# detected` with the app live left a `drop policy` without the following `create`
# — measured on a real VPS in v1.27.3, by update.sh. There is only one function
# (`reaplicar_baseline`, _common.sh), with its own suite at
# tests/shell/baseline-reaplica-apos-disputa.test.sh; this case proves that the install.sh goes through it.
TMP_REAPLICA="$(mktemp -d)"
(
  montar_vps "$TMP_REAPLICA" "crmreaplica" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
case "$*" in
  # A sonda "o schema já existe?" responde que sim: é o ramo sob prova.
  *"table_name='organizations'"*) printf '1\n' ;;
  # A 1ª aplicação do baseline perde uma disputa; as seguintes saem limpas.
  *" -f /b.sql")
    marca="$(dirname "$DOCKER_LOG")/baseline-passadas"
    printf x >> "$marca"
    [ "$(wc -c < "$marca" | tr -d ' ')" = 1 ] && printf 'psql:/b.sql:16766: ERROR:  deadlock detected\n' ;;
esac
exit 0
STUB
  mkdir -p "$VPS_PROJ/supabase"; : > "$VPS_PROJ/supabase/baseline.sql"
  export BASELINE_ESPERA_S=0
  saida="$(rodar install.sh --yes)"

  # Vacuity: Without the existing schema branch, there is no re-application to measure.
  if ! grep -qF "schema already exists" <<<"$saida"; then
    printf '  ✗ o install.sh não entrou no ramo de schema existente — teste inconclusivo, não verde\n'; exit 1
  fi
  n="$(grep -c -- '-f /b.sql' "$VPS_LOG")"
  if [ "$n" != 2 ]; then
    printf '  ✗ esperava o baseline aplicado 2 vezes (deadlock, depois limpo); foram %s\n' "$n"; exit 1
  fi
  printf '  ✓ o deadlock da 1ª passada fez o install.sh aplicar o baseline de novo\n'
  if ! grep -qF "✓ schema re-applied" <<<"$saida"; then
    printf '  ✗ a 2ª passada saiu limpa e a tela não disse ✓ schema re-aplicado:\n'
    printf '%s\n' "$saida" | grep -iE "schema|banco|deadlock" | sed 's/^/       /'; exit 1
  fi
  if grep -qF "NOT the expected ones" <<<"$saida"; then
    printf '  ✗ o deadlock da 1ª passada virou aviso, embora a 2ª tenha curado\n'; exit 1
  fi
  printf '  ✓ e o veredito é o da última passada: ✓ schema re-aplicado, sem aviso\n'
) || fail=1
rm -rf "$TMP_REAPLICA"

echo "install.sh re-executado: aviso de banco com lista grande não derruba o instalador"
# The warning branch ("⚠ Erros no banco que NÃO são os esperados") printed with
# `| head -20`: under pipefail, in a list larger than the pipe buffer (thousands
# of "must be owner" from an unowned role) the head closes early, the printf takes
# SIGPIPE and the set -e kills the installer there. No cases reached this branch.
TMP_AVISO_GRANDE="$(mktemp -d)"
(
  montar_vps "$TMP_AVISO_GRANDE" "crmavisogrande" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
case "$*" in
  *"table_name='organizations'"*) printf '1\n' ;;
  *" -f /b.sql")
    printf 'psql:/b.sql:16766: ERROR:  deadlock detected\n'
    for i in $(seq 1 4000); do printf 'psql:/b.sql:%s: ERROR:  must be owner of table tabela_%s\n' "$i" "$i"; done ;;
esac
exit 0
STUB
  mkdir -p "$VPS_PROJ/supabase"; : > "$VPS_PROJ/supabase/baseline.sql"
  export BASELINE_ESPERA_S=0
  saida="$(rodar install.sh --yes)"

  if ! grep -qF "schema already exists" <<<"$saida"; then
    printf '  ✗ o install.sh não entrou no ramo de schema existente — teste inconclusivo, não verde\n'; exit 1
  fi
  if ! grep -qF "Database errors that are NOT the expected ones" <<<"$saida"; then
    printf '  ✗ a lista grande não chegou ao aviso de banco\n'; exit 1
  fi
  # The line following the schema block: if it exited, the installer survived the warning.
  if ! grep -Eq '[✓⚠] check: ' <<<"$saida"; then
    printf '  ✗ o instalador morreu no aviso de banco (a verificação de tabelas, logo depois, não saiu)\n'
    printf '%s\n' "$saida" | grep -iE "schema|banco|erro" | tail -5 | sed 's/^/       /'; exit 1
  fi
  printf '  ✓ o instalador passa do aviso de banco com uma lista maior que o buffer do pipe\n'
  n="$(grep -c -- '-f /b.sql' "$VPS_LOG")"
  if [ "$n" != 3 ]; then
    printf '  ✗ a disputa no topo da lista grande não foi reconhecida: %s passada(s), esperava 3\n' "$n"; exit 1
  fi
  printf '  ✓ e a disputa no topo foi reconhecida (3 passadas)\n'
) || fail=1
rm -rf "$TMP_AVISO_GRANDE"

echo "e-mails de acesso: quem JÁ instalou também é avisado — uma vez só"
# The really broken population today are those who installed it BEFORE the
# interview asked for the token: the URL of her project is at `localhost:3000` and
# nothing can reach her. Her `install.sh` didn't ask anything, and `update.sh`'s
# email block only runs WITH a token — so the update went silently over the defect.
#
# The TWO halves are measured here, and the second is what prevents the repair
# from becoming a monthly grumble: it warns you at the first update, and never again.
TMP_AVISO="$(mktemp -d)"
(
  montar_vps "$TMP_AVISO" "crmaviso" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
# A ordem que importa ao par VAPID: o que o `.env` e o ambiente têm NA HORA do
# `up` — é o que o contêiner recebe. Número de linha no script não prova ordem.
case "$*" in *" up "*)
  v="$(sed -n 's/^VAPID_PUBLIC_KEY=//p' .env 2>/dev/null | tail -1 | tr -d "\"'")"
  printf 'vapid-no-up arquivo=%s ambiente=%s\n' "${#v}" "${#VAPID_PUBLIC_KEY}" >> "$DOCKER_LOG" ;;
esac
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  mkdir -p "$VPS_PROJ/supabase"; : > "$VPS_PROJ/supabase/baseline.sql"
  (cd "$VPS_PROJ" && git init -q -b main . \
    && git -c user.email=t@exemplo -c user.name=teste add -A \
    && git -c user.email=t@exemplo -c user.name=teste commit -qm base \
    && git tag v9.9.9) >/dev/null 2>&1

  extra="INTERNAL_SECRET='segredo-de-teste'
NEXT_PUBLIC_APP_URL='https://crm.exemplo.com.br'"
  # No token — the state of whoever installed via the documented path.
  unset SUPABASE_ACCESS_TOKEN
  # The void that install records in every installation: update.sh's
  # `load_env` EXPORTS it, and the pair has to defeat it in the environment as well.
  extra_vazio="$extra
VAPID_PUBLIC_KEY=\"\"
VAPID_PRIVATE_KEY=\"\""
  um="$(rodar update.sh "" "$extra_vazio")"
  log_um="$(cat "$VPS_LOG")"
  env_um="$(cat "$VPS_PROJ/.env")"
  dois="$(rodar update.sh "" "$extra")"

  # POSITIVE CONTROL: without reaching the end, the absence of a warning means nothing.
  if ! grep -qF '✓ Update complete' <<<"$um"; then
    printf '  ✗ o update.sh não chegou ao fim — cenário inconclusivo, não verde\n'
    printf '     última linha: %s\n' "$(printf '%s' "$um" | sed -E 's/\x1b\[[0-9;]*m//g' | grep -v '^$' | tail -1)"
    exit 1
  fi
  if ! grep -q 'URL Configuration' <<<"$um"; then
    printf '  ✗ a 1ª atualização passou calada pelo Site URL — quem já instalou não fica sabendo\n'
    printf '     (o Site URL dele está em localhost:3000 e ninguém consegue redefinir a senha)\n'
    exit 1
  fi
  # The FILLED domain, not a placeholder.
  if ! grep -q 'https://crm.exemplo.com.br/auth/confirm' <<<"$um"; then
    printf '  ✗ o aviso não traz o domínio preenchido — quem lê não sabe o que escrever\n'; exit 1
  fi
  if grep -q 'URL Configuration' <<<"$dois"; then
    printf '  ✗ a 2ª atualização repetiu o aviso — atualização que resmunga ensina a ignorar a saída\n'; exit 1
  fi
  printf '  ✓ a 1ª atualização avisa (com o domínio preenchido) e a 2ª fica calada\n'
  # The VAPID pair reaches those who have already installed it through the update,
  # BEFORE any `up` — measured in the real `up` (in the double), not in the line number.
  if ! grep -q '^vapid-no-up ' <<<"$log_um"; then
    printf '  ✗ nenhum `up` passou pela sonda do par — cenário inconclusivo, não verde\n'; exit 1
  fi
  if grep '^vapid-no-up ' <<<"$log_um" | grep -vq 'arquivo=87 ambiente=87$'; then
    printf '  ✗ a atualização subiu contêiner antes de o par estar no .env e no ambiente:\n%s\n' "$(grep '^vapid-no-up ' <<<"$log_um")"; exit 1
  fi
  if [ "$(grep -c '^VAPID_PUBLIC_KEY=' <<<"$env_um")" -ne 1 ]; then
    printf '  ✗ a atualização duplicou a linha VAPID_PUBLIC_KEY no .env\n'; exit 1
  fi
  printf '  ✓ a atualização cria o par de quem tinha o vazio, antes de todo `up`, no .env e no ambiente\n'
) || fail=1
rm -rf "$TMP_AVISO"

echo "e-mails de acesso: o aviso da 1ª atualização respeita a topologia"
# The warning above is from NUVEM (Supabase panel + sbp_ token). It came out in
# EVERY topology — install.sh never creates the marker — and sent whoever has
# Supabase on their own VPS to another account. For the entire update.sh, until the end:
#   - Supabase itself outside the kit: checks SITE_URL in HIS .env, without sbp_;
#   - single-server: nothing to check (the kit writes SITE_URL and
#     ADDITIONAL_REDIRECT_URLS), no warning.
TMP_AVISO_TOPO="$(mktemp -d)"
(
  montar_vps "$TMP_AVISO_TOPO" "crmtopo" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  cp supabase-single-server.override.yml "$TMP_AVISO_TOPO/"
  mkdir -p "$VPS_PROJ/supabase"; : > "$VPS_PROJ/supabase/baseline.sql"
  (cd "$VPS_PROJ" && git init -q -b main . \
    && git -c user.email=t@exemplo -c user.name=teste add -A \
    && git -c user.email=t@exemplo -c user.name=teste commit -qm base \
    && git tag v9.9.9) >/dev/null 2>&1
  unset SUPABASE_ACCESS_TOKEN

  proprio="$(rodar update.sh "" "INTERNAL_SECRET='segredo-de-teste'
NEXT_PUBLIC_APP_URL='https://crm.exemplo.com.br'
NEXT_PUBLIC_SUPABASE_URL='https://supabase.meucliente.com.br'")"
  rm -f "$VPS_PROJ/.deskcomm-site-url-avisado"
  mkdir -p "$VPS_PROJ/.runtime/supabase"
  printf '%s\n' "SITE_URL=https://crm.exemplo.com.br" > "$VPS_PROJ/.runtime/supabase/.env"
  single="$(rodar update.sh "" "INTERNAL_SECRET='segredo-de-teste'
NEXT_PUBLIC_APP_URL='https://crm.exemplo.com.br'
NEXT_PUBLIC_SUPABASE_URL='https://crm.exemplo.com.br'
SINGLE_SERVER=1")"

  for par in "proprio:$proprio" "single:$single"; do
    nome="${par%%:*}"; saida="${par#*:}"
    # POSITIVE CONTROL: without reaching the end, the absence of a warning means nothing.
    if ! grep -qF '✓ Update complete' <<<"$saida"; then
      printf '  ✗ %s: o update.sh não chegou ao fim — cenário inconclusivo, não verde\n' "$nome"
      printf '     última linha: %s\n' "$(printf '%s' "$saida" | grep -v '^$' | tail -1)"
      exit 1
    fi
    if grep -qE 'sbp_|painel do Supabase' <<<"$saida"; then
      printf '  ✗ %s: a 1ª atualização mandou buscar o token sbp_ / o painel da nuvem\n' "$nome"; exit 1
    fi
  done
  if ! grep -q 'SITE_URL=https://crm.exemplo.com.br' <<<"$proprio"; then
    printf '  ✗ Supabase próprio: o aviso não manda conferir o SITE_URL no .env dele\n'; exit 1
  fi
  if grep -q 'CONFIRA UMA COISA' <<<"$single"; then
    printf '  ✗ single-server: o aviso do Site URL saiu, e o Site URL ali é do kit\n'; exit 1
  fi
  printf '  ✓ Supabase próprio confere o SITE_URL dele, single-server fica calado — nenhum pede sbp_\n'
) || fail=1
rm -rf "$TMP_AVISO_TOPO"

echo "e-mails de acesso: o single-server fica calado já na atualização que traz o conserto"
# In the update that brings the fix, the OLD update.sh runs it (bash reads the
# file it opened; checkout changes the inode), with the cloud text embedded.
# What he does after checkout is reread the _common.sh NEW and call
# atualizar_supabase_single_server — BEFORE deciding the warning by marker. It is in
# her body that the marker is born, or the single-server reads the sbp_ one last time.
#
# The old one is today's update.sh with the warning block replaced by the text
# it embedded up to v. which brought aviso_do_site_url (main c71a27af7): measured
# in 2026-10-08, the reconstruction is byte for byte the update.sh of that
# commit. It gets rebuilt, and not by `git show`, because the CI does shallow checkout.
TMP_AVISO_ANTIGO="$(mktemp -d)"
(
  montar_vps "$TMP_AVISO_ANTIGO" "crmantigo" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  cp supabase-single-server.override.yml "$TMP_AVISO_ANTIGO/"
  mkdir -p "$VPS_PROJ/supabase" "$VPS_PROJ/.runtime/supabase"; : > "$VPS_PROJ/supabase/baseline.sql"
  printf '%s\n' "SITE_URL=https://crm.exemplo.com.br" > "$VPS_PROJ/.runtime/supabase/.env"
  (cd "$VPS_PROJ" && git init -q -b main . \
    && git -c user.email=t@exemplo -c user.name=teste add -A \
    && git -c user.email=t@exemplo -c user.name=teste commit -qm base \
    && git tag v9.9.9) >/dev/null 2>&1
  VELHO="$(cat <<'VELHO'
    DOM_AVISO="$(printf '%s' "${NEXT_PUBLIC_APP_URL:-https://SEU_DOMINIO}")"
    cat <<AVISO

$(c_ylw "  ─── CONFIRA UMA COISA, UMA VEZ SÓ ─────────────────────")

  Os e-mails de acesso (esqueci minha senha, confirmação de cadastro,
  aceite de convite) levam para o endereço que estiver em Authentication
  → URL Configuration, no painel do Supabase. Instalações feitas antes de
  o instalador perguntar o token do Supabase ficaram com o padrão de
  projeto novo, \`http://localhost:3000\`, que só existe na máquina de
  quem desenvolve — e aí ninguém consegue redefinir a própria senha.

  Vale conferir. Se já estiver com os valores abaixo, não há nada a fazer:

       Site URL:       ${DOM_AVISO}
       Redirect URLs:  ${DOM_AVISO%/}/auth/confirm

  Este aviso não se repete — para o instalador cuidar disso sozinho, rode
  o update com \`export SUPABASE_ACCESS_TOKEN=sbp_...\` no ambiente.
AVISO
VELHO
)"
  # ENVIRON, not `awk -v`: -v interprets the backslashes in the text's \`.
  VELHO="$VELHO" awk '
    /^    # O texto depende da topologia \(single-server/ { next }
    /^    # ver aviso_do_site_url, em _common\.sh\./        { next }
    /^    aviso_do_site_url /                               { print ENVIRON["VELHO"]; next }
    { print }' update.sh > "$TMP_AVISO_ANTIGO/update.sh"
  # CONTROL: without the switch, the scenario would measure the new update.sh again.
  if grep -q 'aviso_do_site_url' "$TMP_AVISO_ANTIGO/update.sh" \
     || ! grep -qF 'export SUPABASE_ACCESS_TOKEN=sbp_' "$TMP_AVISO_ANTIGO/update.sh"; then
    printf '  ✗ não consegui reconstruir o update.sh antigo — cenário inconclusivo, não verde\n'; exit 1
  fi
  unset SUPABASE_ACCESS_TOKEN

  single="$(rodar update.sh "" "INTERNAL_SECRET='segredo-de-teste'
NEXT_PUBLIC_APP_URL='https://crm.exemplo.com.br'
NEXT_PUBLIC_SUPABASE_URL='https://crm.exemplo.com.br'
SINGLE_SERVER=1")"
  if ! grep -qF '✓ Update complete' <<<"$single"; then
    printf '  ✗ o update.sh antigo não chegou ao fim — cenário inconclusivo, não verde\n'
    printf '     última linha: %s\n' "$(printf '%s' "$single" | grep -v '^$' | tail -1)"
    exit 1
  fi
  if grep -qE 'CONFIRA UMA COISA|sbp_' <<<"$single"; then
    printf '  ✗ single-server: o update.sh antigo + _common.sh novo ainda mandou buscar o token sbp_\n'; exit 1
  fi
  printf '  ✓ update.sh antigo + _common.sh novo: o single-server não vê o aviso sbp_\n'
) || fail=1
rm -rf "$TMP_AVISO_ANTIGO"

echo "DDL: nenhum script do kit manda a string do APP para o Postgres"
# CLASS guard. The three scenarios above prove install.sh and update.sh
# by behavior; this line reaches the brothers that no fixture runs
# (backup.sh, restore.sh, reset-mfa.sh via psql_run) — where the same defect
# would reappear without anyone seeing. A place that returns to `psql "$SUPABASE_DB_URL"`
# fail here. `--exclude` so as not to match the very sentences
# of this file — which talks about the defect to explain it,
# and would be eternally blushing for mentioning what it monitors.
sobrando="$(grep -nE --exclude='test-validators.sh' '(psql|pg_dump) "\$SUPABASE_DB_URL"' ./*.sh 2>/dev/null || true)"
convertidos="$(grep -hoE --exclude='test-validators.sh' '(psql|pg_dump) "\$\(url_do_schema\)"' ./*.sh 2>/dev/null | grep -c . || true)"
if [ -n "$sobrando" ]; then
  printf '  ✗ script do kit ainda manda a string do app para o Postgres:\n'
  printf '%s\n' "$sobrando" | sed 's/^/       /'
  fail=1
elif [ "${convertidos:-0}" -lt 10 ]; then
  # Emptiness: A scan that found NOTHING would return the same empty list of
  # offenders. The number is a floor, not equality — a new place should not fail.
  printf '  ✗ a varredura só achou %s sítio(s) convertido(s) — ela está cega, não limpa\n' "${convertidos:-0}"
  fail=1
else
  printf '  ✓ %s sítio(s) pela conexão do schema, nenhum pela do app\n' "$convertidos"
fi

echo "integração: update.sh quando a rede do proxy sumiu"
# The network guard was born only in install.sh, and `dc up -d` from update.sh
# runs the same risk: the bridge is an artifact like any other and disappears
# in a `docker network prune` — or in the `down -v` that the kit itself
# teaches as a way to start over. Without the guard, the update dies in the
# opaque "network X declared as external, but could not be found", and worse:
# update.sh is the one running agent.sh, every 5 minutes, with no one reading the screen.
#
# ORDER is half the test: creating the network AFTER `up -d` would be of no use.
TMP6="$(mktemp -d)"
(
  montar_vps "$TMP6" "crmupdate" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
  # A rede sumiu (prune / down -v): o `network inspect` não acha.
  network) case "$2" in inspect) exit 1 ;; esac; exit 0 ;;
esac
exit 0
STUB
  # update.sh decides what to install by TAG: without a repository with a
  # published version, it stops before reaching `up -d`, and the test would pass empty.
  (cd "$VPS_PROJ" && git init -q -b main . \
    && git -c user.email=t@exemplo -c user.name=teste add -A \
    && git -c user.email=t@exemplo -c user.name=teste commit -qm base \
    && git tag v9.9.9) >/dev/null 2>&1

  # INTERNAL_SECRET/NEXT_PUBLIC_APP_URL enter because that's what makes
  # update.sh reach the cron schedule — the crontab double needs to be
  # exercised here too (it's what supports the isolation check at the end of the file).
  saida="$(rodar update.sh --skip-backup "REVERSE_PROXY='traefik'
TRAEFIK_NETWORK='crmupdate_proxy'
INTERNAL_SECRET='segredo-de-teste'
NEXT_PUBLIC_APP_URL='https://crm.exemplo.com.br'")"

  # Vacuity: if update.sh stopped before (git, tag, incomplete
  # double), the absence of the compose error proves nothing.
  n_up="$(grep -n -E '^compose .* up -d$' "$VPS_LOG" | head -1 | cut -d: -f1)"
  if [ -z "$n_up" ]; then
    printf '  ✗ o update.sh não chegou ao "up -d" — teste inconclusivo, não verde\n'
    printf '     última linha da saída: %s\n' "$(printf '%s' "$saida" | tail -1)"; exit 1
  fi
  n_create="$(grep -n -x 'network create crmupdate_proxy' "$VPS_LOG" | head -1 | cut -d: -f1)"
  if [ -z "$n_create" ]; then
    printf '  ✗ o update.sh não recriou a rede — o "up -d" morreria em "declared as external"\n'
    printf '     chamadas de rede vistas: %s\n' "$(grep '^network' "$VPS_LOG" | tr '\n' ' ')"; exit 1
  fi
  if [ "$n_create" -gt "$n_up" ]; then
    printf '  ✗ a rede foi criada DEPOIS do "up -d" (linha %s vs %s) — tarde demais\n' "$n_create" "$n_up"; exit 1
  fi
  printf '  ✓ o update.sh recria a bridge do proxy antes de subir a stack\n'
) || fail=1
rm -rf "$TMP6"

echo "integração: update.sh quando a rede do NPM sumiu"
# NPM is never a "nossa" bridge — no one creates it again, it just dies
# explaining BEFORE the `up -d`, instead of the opaque "network X
# declared as external, but could not be found" (the same care that Traefik
# already had, now for the second proxy that doesn't speak through labels).
TMP7="$(mktemp -d)"
(
  montar_vps "$TMP7" "crmupdatenpm" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
  network) case "$2" in inspect) exit 1 ;; esac; exit 0 ;;
esac
exit 0
STUB
  (cd "$VPS_PROJ" && git init -q -b main . \
    && git -c user.email=t@exemplo -c user.name=teste add -A \
    && git -c user.email=t@exemplo -c user.name=teste commit -qm base \
    && git tag v9.9.9) >/dev/null 2>&1

  saida="$(rodar update.sh --skip-backup "REVERSE_PROXY='npm'
PROXY_NETWORK_NAME='proxy_network'
INTERNAL_SECRET='segredo-de-teste'
NEXT_PUBLIC_APP_URL='https://crm.exemplo.com.br'")"

  if grep -q -E '^compose .* up -d$' "$VPS_LOG"; then
    printf '  ✗ o update.sh subiu a stack mesmo com a rede do NPM ausente\n'; exit 1
  fi
  if ! grep -q 'PROXY_NETWORK_NAME' <<<"$saida"; then
    printf '  ✗ a morte não ensina a saída (PROXY_NETWORK_NAME no .env)\n'
    printf '     saída: %s\n' "$(printf '%s' "$saida" | tail -3)"; exit 1
  fi
  printf '  ✓ o update.sh para ANTES do "up -d" e ensina a saída\n'
) || fail=1
rm -rf "$TMP7"

echo "integração: update.sh com proxy externo nunca recria o Caddy sozinho"
# `up -d --force-recreate --no-deps caddy` NAME the service — and naming a service
# ACTIVATES its profile in Compose even with the override present (it is the same
# defect that docker-compose.traefik.yml already documents). With a second proxy
# (Traefik OR NPM) already on the 80/443 ports, this creates a Caddy that goes
# head to head with it. Checking for EACH value prevents only Traefik from remaining
# covered and NPM (the new proxy) from reproducing the defect that led to the guard.
caddy_skip_e2e() {  # caddy_skip_e2e <description> <REVERSE_PROXY> <extra line from .env> <should try to recreate: yes|no>
  local desc="$1" rp="$2" extra="$3" esperado="$4" dir tentou
  dir="$(mktemp -d)"
  (
    montar_vps "$dir" "crmcaddyskip" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
    (cd "$VPS_PROJ" && git init -q -b main . \
      && git -c user.email=t@exemplo -c user.name=teste add -A \
      && git -c user.email=t@exemplo -c user.name=teste commit -qm base \
      && git tag v9.9.9) >/dev/null 2>&1
    rodar update.sh --skip-backup "REVERSE_PROXY='${rp}'
${extra}
INTERNAL_SECRET='segredo-de-teste'
NEXT_PUBLIC_APP_URL='https://crm.exemplo.com.br'" >/dev/null
    if grep -qF -- '--force-recreate --no-deps caddy' "$VPS_LOG"; then
      tentou=sim
    else
      tentou=nao
    fi
    if [ "$tentou" = "$esperado" ]; then printf '  ✓ %s\n' "$desc"
    else printf '  ✗ %s  (tentou recriar: %s, esperado: %s)\n' "$desc" "$tentou" "$esperado"; exit 1; fi
  ) || fail=1
  rm -rf "$dir"
}
caddy_skip_e2e "caddy (default): recria o próprio proxy"       caddy   ""                                          sim
caddy_skip_e2e "traefik: nunca recria o Caddy"                  traefik "TRAEFIK_NETWORK='crmcaddyskip_proxy'"      nao
caddy_skip_e2e "npm: nunca recria o Caddy"                      npm     "PROXY_NETWORK_NAME='proxy_network'"       nao
caddy_skip_e2e "cloudflared: nunca recria o Caddy"              cloudflared "CLOUDFLARE_TUNNEL_TOKEN='token'"     nao

echo "integração: update.sh só recria o Caddy com uma configuração que o Caddy aceitou (#2724)"
# The operator file in caddy-sites/ no longer crashes the update; in return, a wrong
# file there would cause the recreated Caddy to stop and take the CRM with it. The
# guard checks BEFORE the first `up -d` (Caddy's new image also recreates the proxy
# in the park's `up -d`) and, when refused, leaves the old proxy up and says the
# reason citing caddy-sites/. The test doubles plays the role of `caddy validate`:
# refuses when a .caddy in the folder has the word BROKEN, approves otherwise. And it
# reads the stdin: if `run` inherited the stdin from whoever runs update.sh by pipe, it
# would eat the script itself — the double records whether it found something to read.
proxy_conferido_e2e() {  # proxy_conferido_e2e <description> <.caddy content> <good|bad>
  local desc="$1" conteudo="$2" esperado="$3" dir saida n_val n_up
  dir="$(mktemp -d)"
  (
    montar_vps "$dir" "crmcaddysites" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$*" in
  *" run "*"caddy validate"*)
    if IFS= read -r -t 1 _l; then printf 'STDIN_CONSUMIDO\n' >> "$DOCKER_LOG"; fi
    if grep -qs QUEBRADO caddy-sites/*.caddy; then
      printf 'Error: adapting config using caddyfile: /etc/caddy/sites/wiki.caddy:2: unrecognized directive: QUEBRADO\n' >&2
      exit 1
    fi
    printf 'Valid configuration\n'; exit 0 ;;
  *" config --services"*) printf 'app\nworker\nscheduler\ncaddy\nwaha\n'; exit 0 ;;
esac
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
    (cd "$VPS_PROJ" && git init -q -b main . \
      && printf 'caddy-sites/*\n' > .gitignore \
      && git -c user.email=t@exemplo -c user.name=teste add -A \
      && git -c user.email=t@exemplo -c user.name=teste commit -qm base \
      && git tag v9.9.9) >/dev/null 2>&1
    mkdir -p "$VPS_PROJ/caddy-sites"
    printf '%s\n' "$conteudo" > "$VPS_PROJ/caddy-sites/wiki.caddy"
    saida="$(rodar update.sh --skip-backup "INTERNAL_SECRET='segredo-de-teste'
NEXT_PUBLIC_APP_URL='https://crm.exemplo.com.br'" 'linha do stdin que não é do caddy
')"
    n_val="$(grep -n 'caddy validate' "$VPS_LOG" | head -1 | cut -d: -f1)"
    # `up -d --no-deps app worker` is the rise of the newly created VAPID pair,
    # before the version decision: it names both services and does not reach Caddy.
    n_up="$(grep -nE '^compose .* up -d( |$)' "$VPS_LOG" | grep -v -- '--force-recreate' | grep -v -- '--no-deps app worker$' | head -1 | cut -d: -f1)"
    falhou=""
    [ -n "$n_val" ] && [ -n "$n_up" ] && [ "$n_val" -lt "$n_up" ] \
      || { printf '    a conferência não veio antes do primeiro up -d (validate=%s up=%s)\n' "$n_val" "$n_up"; falhou=1; }
    ! grep -q STDIN_CONSUMIDO "$VPS_LOG" \
      || { printf '    a conferência comeu o stdin do update.sh\n'; falhou=1; }
    if [ "$esperado" = bom ]; then
      grep -qF -- '--force-recreate --no-deps caddy' "$VPS_LOG" \
        || { printf '    com a configuração aceita o Caddy não foi recriado\n'; falhou=1; }
      grep -qE '^compose .* up -d$' "$VPS_LOG" \
        || { printf '    o up -d do parque não foi o de sempre (sem lista de serviços)\n'; falhou=1; }
      grep -qF '✓ proxy reloaded' <<<"$saida" \
        || { printf '    a saída não confirma o proxy recarregado\n'; falhou=1; }
    else
      ! grep -qF -- '--force-recreate --no-deps caddy' "$VPS_LOG" \
        || { printf '    o Caddy foi recriado com a configuração recusada\n'; falhou=1; }
      ! grep -E '^compose .* up -d' "$VPS_LOG" | grep -qw caddy \
        || { printf '    um up -d do parque alcançou o caddy\n'; falhou=1; }
      grep -qE '^compose .* up -d app worker scheduler waha$' "$VPS_LOG" \
        || { printf '    o up -d do parque não subiu os outros serviços\n'; falhou=1; }
      grep -q 'caddy-sites/' <<<"$saida" && grep -q 'unrecognized directive' <<<"$saida" \
        && grep -q 'proxy anterior segue no ar' <<<"$saida" \
        || { printf '    o aviso não cita caddy-sites/ e o motivo do Caddy\n'; falhou=1; }
    fi
    if [ -z "$falhou" ]; then printf '  ✓ %s\n' "$desc"
    else printf '  ✗ %s\n     saída: %s\n' "$desc" "$(printf '%s' "$saida" | tail -4)"; exit 1; fi
  ) || fail=1
  rm -rf "$dir"
}
proxy_conferido_e2e "arquivo bom em caddy-sites/: confere e recria o proxy" \
  "$(printf 'wiki.exemplo.com.br {\n\treverse_proxy wiki:80\n}')" bom
proxy_conferido_e2e "arquivo ruim em caddy-sites/: mantém o proxy antigo e avisa" \
  "$(printf 'wiki.exemplo.com.br {\n\tQUEBRADO\n}')" ruim

echo "nome do projeto que o docker compose usa"
# Compose does TrimLeft("_-") in the basename. Without this, a /root/_deskcomm folder
# causes the kit to calculate "_deskcomm" while the containers load "deskcomm" — the
# installation stops recognizing itself and treats itself as an intruder. Measured against the
# docker compose v2.38.2.
np_ok() {  # np_ok <caminho> <esperado>
  local real; real="$(nome_do_projeto_compose "$1")"
  if [ "$real" = "$2" ]; then printf '  ✓ %s → %s\n' "$1" "$real"
  else printf '  ✗ %s → deu [%s], esperava [%s]\n' "$1" "$real" "$2"; fail=1; fi
}
np_ok /root/deskcommcrm  deskcommcrm
np_ok /root/DeskcommCRM  deskcommcrm
np_ok /root/_deskcomm    deskcomm
np_ok /root/-deskcomm    deskcomm
np_ok /root/_-_crm       crm
np_ok /root/_123         123
np_ok /root/deskcomm.crm deskcommcrm
np_ok /root/crm_cliente  crm_cliente

echo "re-execução: o kit é chamado por caminho RELATIVO, como o README manda"
# The above harness always invokes `bash "$VPS_RAIZ/$script"` — ABSOLUTE. THE README
# documents `bash install.sh` (:34) and re-execution as supported (:126, :138),
# and that's where the difference lies: a `grep ... "$0"` AFTER the `cd` for the directory
# of the project looks for the script in the wrong place and dies in
# "No such file or directory", killing the 2nd run. It went green for
# years because the only probe that ran the installer used absolute path.
#
# This case does not run the entire install.sh: it isolates the mechanism (the
# `cd` followed by reading the script itself), which is what regresses silently.
reexec_ok() {
  local desc="$1" dir raiz achou linha
  raiz="$(mktemp -d)"; dir="$raiz/deskcommcrm"; mkdir -p "$dir"
  cp ./install.sh "$raiz/install.sh"
  # The ACTUAL install.sh LINE, taken from the file — not a
  # reimplementation. Reimplementing the mechanism here would make this case
  # GREEN with the install.sh sabotaged (measured: I predicted 1 red and observed 0
  # in the first version of this file). The test must perform what the kit performs.
  linha="$(grep -n 'CONHECIDAS=' "$raiz/install.sh" | head -1 | cut -d: -f2-)"
  if [ -z "$linha" ]; then
    printf '  ✗ %s — não achei a linha CONHECIDAS= no install.sh (o teste ficou cego)\n' "$desc"; fail=1; return
  fi
  achou="$(cd "$dir" && KIT_DIR="$raiz" bash -c "
    set +e
    $linha
    printf '%s' \"\$CONHECIDAS\" | grep -c . 
  " install.sh 2>/dev/null)"
  rm -rf "$raiz"
  if [ "${achou:-0}" -gt 0 ]; then printf '  ✓ %s (%s vars)\n' "$desc" "$achou"
  else printf '  ✗ %s — o kit não se encontra depois do cd; a 2ª execução morre\n' "$desc"; fail=1; fi
}
# NEGATIVE CONTROL. It was PROMISED in writing in the comment above
# and called here, but never defined — `reexec_neg` was a non-existent
# command, which under a script without `set -e` just prints "command
# not found" to stderr and moves on. The suite then ended in "todos os
# validadores passaram" having executed one less assertion than it said.
#
# Without it, `reexec_ok` alone proves nothing: a probe that returned "achei
# vars" under any circumstances would also turn green. This case runs the SAME
# line extracted from install.sh, changing only `$KIT_DIR/install.sh` to `"$0"` —
# the shape the kit was in before repair — and requires it
# to FAIL. If it passes, the probe does not distinguish the
# defect from the correction and the upper case is decorative.
reexec_neg() {
  local dir raiz linha achou
  raiz="$(mktemp -d)"; dir="$raiz/deskcommcrm"; mkdir -p "$dir"
  cp ./install.sh "$raiz/install.sh"
  linha="$(grep -n 'CONHECIDAS=' "$raiz/install.sh" | head -1 | cut -d: -f2-)"
  if [ -z "$linha" ]; then
    printf '  ✗ controle negativo — não achei a linha CONHECIDAS= no install.sh (o teste ficou cego)\n'; fail=1; rm -rf "$raiz"; return
  fi
  # The target check comes BEFORE the replacement, and looks at the ORIGINAL line. Se
  # she looked at the already rewritten line, a sabotaged install.sh back to `"$0"`
  # would turn this case GREEN — it would be measuring exactly what
  # the case above measures, and a negative control that echoes the
  # positive controls nothing. (Measured: I predicted red 2 by
  # sabotaging the source and observed 1, and that's how this void appeared.)
  case "$linha" in
    *'"$KIT_DIR/install.sh"'*) ;;
    *) printf '  ✗ controle negativo — a linha CONHECIDAS= não usa mais $KIT_DIR; o defeito voltou ou o caso perdeu o alvo\n'; fail=1; rm -rf "$raiz"; return;;
  esac
  # The OLD shape, rebuilt from the real line: the `$KIT_DIR/install.sh`
  # becomes `"$0"`, and nothing else changes.
  linha="${linha//\"\$KIT_DIR\/install.sh\"/\"\$0\"}"
  achou="$(cd "$dir" && KIT_DIR="$raiz" bash -c "
    set +e
    $linha
    printf '%s' \"\$CONHECIDAS\" | grep -c .
  " install.sh 2>/dev/null)"
  rm -rf "$raiz"
  if [ "${achou:-0}" -eq 0 ]; then printf '  ✓ controle negativo: com "$0" relativo depois do cd, o kit NÃO se acha\n'
  else printf '  ✗ controle negativo FALHOU — a sonda achou %s vars mesmo com o defeito; ela não distingue nada\n' "$achou"; fail=1; fi
}
reexec_neg
reexec_ok "o bloco de variáveis conhecidas acha o kit depois do cd"

echo "cron numa VPS sem crontab nenhum (#715)"
# New VPS does not have crontab for root: `crontab -l` leaves 1. The rounds
# above never measured this, because the sandbox already had lines when they
# scheduled — and install.sh died in "Ativando as automações" on every newly
# created VPS. Both functions here run under the SAME `set -euo pipefail` as
# install.sh, with the crontab double pointed to a file that doesn't exist.
cron_vazio() (
  # Subshell: `montar_vps` defines global VPS_*, and
  # subsequent blocks in the suite cannot inherit this fixture.
  montar_vps "$SUITE_TMP/cron-vazio" projeto < <(printf '#!/bin/sh\nexit 0\n')
  local sandbox="$SUITE_TMP/crontab-vazio.txt"; rm -f "$sandbox"
  local out rc
  out="$(cd "$VPS_PROJ" && env PATH="$VPS_RAIZ/bin:$PATH" CRONTAB_SANDBOX="$sandbox" \
    INTERNAL_SECRET=segredo-de-teste NEXT_PUBLIC_APP_URL=https://crm.exemplo.com.br PROJECT_DIR="$VPS_PROJ" \
    bash -c 'set -euo pipefail; . "$1/_common.sh"; psql_run() { :; }
             setup_event_log_drain_cron; setup_update_agent_cron; echo CHEGOU-AO-FIM' _ "$VPS_RAIZ" 2>&1)" \
    && rc=0 || rc=$?
  if [ $rc -ne 0 ] || ! grep -q CHEGOU-AO-FIM <<<"$out"; then
    printf '  ✗ agendar o cron numa VPS sem crontab derrubou o script (saída %s)\n' "$rc"; return 1
  fi
  if [ "$(grep -c '# deskcomm:' "$sandbox" 2>/dev/null)" != 2 ]; then
    printf '  ✗ esperava 2 linhas (drain + agente) no crontab, veio %s\n' "$(grep -c '# deskcomm:' "$sandbox" 2>/dev/null || echo 0)"; return 1
  fi
  printf '  ✓ sem crontab prévio, drain e agente agendados e o script segue\n'
)
cron_vazio || fail=1

echo "isolamento: a suíte não escreve no crontab da máquina"
# This is not a defensive hypothesis: the tests ALREADY wrote 10 orphan lines in
# the maintainer's crontab, one of them a `curl` with Bearer firing every minute
# for an example domain and pointing to a temporary directory that the suite
# itself deletes. Running a test cannot affect the machine of the person running it.
#
# The comparison alone would pass for emptiness — a crontab that
# no one tried to write remains the same for lack of trying, not
# for isolation. Therefore, the first assertion is POSITIVE
# CONTROL: the test doubles must have received the kit lines. Only
# when there is a captured writing does "o real não mudou" mean something.
crontab -l >"$CRONTAB_REAL_DEPOIS" 2>/dev/null || : >"$CRONTAB_REAL_DEPOIS"
if [ ! -s "$CRONTAB_SANDBOX" ] || ! grep -q '# deskcomm:' "$CRONTAB_SANDBOX"; then
  printf '  ✗ nada foi escrito no crontab de mentira — o teste não mediu isolamento nenhum\n'
  printf '     (o kit deveria ter agendado drain e agente nas rodadas de integração)\n'
  fail=1
elif ! cmp -s "$CRONTAB_REAL_ANTES" "$CRONTAB_REAL_DEPOIS"; then
  printf '  ✗ o crontab REAL da máquina mudou durante a suíte:\n'
  diff "$CRONTAB_REAL_ANTES" "$CRONTAB_REAL_DEPOIS" | sed 's/^/       /'
  fail=1
else
  printf '  ✓ o kit agendou %s linha(s) — todas no sandbox, o crontab real intacto\n' \
    "$(grep -c '# deskcomm:' "$CRONTAB_SANDBOX")"
fi

# ───────────────────────────────────────────────────────────────────────────
# THE URL OF THE ACCESS EMAILS — the pending item appears on the FINAL SCREEN (#431/#426)
# ───────────────────────────────────────────────────────────────────────────
#
# Without `SUPABASE_ACCESS_TOKEN`, the Site URL for the project Supabase is
# at `localhost:3000`, and the link from "esqueci minha senha" leads to a
# machine that does not exist outside of the developer's laptop.
# `marca-emails.sh` already warned — in the middle of a ten-minute log, ~200 lines
# before a green screen written "Instalação concluída!". Nobody comes back to read it.
#
# What this scenario measures is the FINAL SCREEN: it has to name the missing step and
# bring the domain already filled in, for the owner to solve without looking for anything.
TMP_URL_EMAIL="$(mktemp -d)"
(
  montar_vps "$TMP_URL_EMAIL" "crmurl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  compose) case "$*" in *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n' ;; esac; exit 0 ;;
esac
exit 0
STUB
  mkdir -p "$VPS_PROJ/supabase"; : > "$VPS_PROJ/supabase/baseline.sql"
  # The status of EVERY installation done via the documented path: without the token.
  unset SUPABASE_ACCESS_TOKEN
  saida="$(rodar install.sh --yes)"

  # POSITIVE CONTROL: if the installation has not even reached the end, the absence of
  # the block below does not mean anything — it would be a blind probe read as approval.
  if ! grep -qF "Installation complete!" <<<"$saida"; then
    printf '  ✗ a instalação não chegou à tela final — cenário inconclusivo, não verde\n'; exit 1
  fi

  # ⚠ MEASUREMENT IS ABOUT WHAT COMES AFTER THE FINAL SCREEN, and that is not
  # detail. `marca-emails.sh` already prints "URL Configuration" and the
  # domain ~200 lines BEFORE — which is precisely the problem with this issue.
  # Looking for these strings in the ENTIRE output approves the defect:
  # measured, with the new block removed the scenario was green. Only the exit tail
  # distinguishes "avisou onde ninguém lê" from "avisou onde a pessoa está olhando".
  rabo="${saida##*Installation complete!}"
  faltou=""
  grep -q "URL Configuration" <<<"$rabo" || faltou="${faltou} URL-Configuration"
  grep -q "Site URL" <<<"$rabo" || faltou="${faltou} Site-URL"
  # The FILLED domain, not a placeholder: whoever installs
  # it shouldn't have to figure out which address to write.
  grep -q "https://crm.exemplo.com.br/auth/confirm" <<<"$rabo" \
    || faltou="${faltou} Redirect-URL-com-o-dominio"
  if [ -n "$faltou" ]; then
    printf '  ✗ a tela final não avisa o que falta para os e-mails de acesso funcionarem:%s\n' "$faltou"
    printf '     (sem isso, ninguém consegue redefinir a própria senha e o dono não sabe por quê)\n'
    exit 1
  fi
  printf '  ✓ a tela final repete a pendência do Site URL, com o domínio preenchido\n'
) || fail=1

# The interview QUESTIONS the token — otherwise the automatic path is never
# reached by those who follow the README, and the above pending issue would be permanent.
if ! grep -q 'SUPABASE_ACCESS_TOKEN|' ./install.sh; then
  printf '  ✗ a entrevista do install.sh não pergunta o SUPABASE_ACCESS_TOKEN\n'
  printf '     (sem ele o marca-emails.sh sai calado e o Site URL fica em localhost)\n'
  fail=1
elif grep -qE '^\s*envq SUPABASE_ACCESS_TOKEN' ./install.sh; then
  # It opens the Management API, which creates and deletes projects. Storing
  # it on a VPS would trade a first impression bug for a security liability.
  printf '  ✗ o SUPABASE_ACCESS_TOKEN está sendo gravado no .env — ele é token de CONTA\n'
  fail=1
else
  printf '  ✓ a entrevista pergunta o token e não o guarda no .env\n'
fi

# ───────────────────────────────────────────────────────────────────────────
# ✓ GREEN OF EMAILS MUST PROVIDE THE SITE URL, not just the templates
# ───────────────────────────────────────────────────────────────────────────
#
# `marca-emails.sh` declared success by rereading the MARKER — which proves the
# MODELS and nothing else. `site_url` travels in the SAME PATCH and may not catch
# on: the API accepts it and ignores it (the header of the script itself warns
# against this), or the 4 step purposely preserves a Site URL that the operator
# chose. In both cases, "✓ configurados e CONFERIDOS" exited, exit 0, NO pending
# issues written — and the final installation screen remained silent while the "esqueci
# minha senha" link continued leading to another place. Fails on green, which is the worst.
#
# `curl`'s double reproduces exactly this: returns what
# PATCH sent (thus, WITH the marker — the green path is
# actually reached) and forces `site_url` back to another domain.
TMP_SITEURL="$(mktemp -d)"
(
  KIT_AQUI="$PWD"
  cp "$KIT_AQUI/marca-emails.sh" "$KIT_AQUI/_common.sh" "$KIT_AQUI/_manifestos.sh" "$TMP_SITEURL/" || exit 1
  mkdir -p "$TMP_SITEURL/../supabase/templates" 2>/dev/null
  # Templates live in ../supabase/templates relative to the script.
  mkdir -p "$TMP_SITEURL/kit" "$TMP_SITEURL/supabase/templates"
  cp "$KIT_AQUI/marca-emails.sh" "$KIT_AQUI/_common.sh" "$KIT_AQUI/_manifestos.sh" "$KIT_AQUI/_i18n.sh" "$TMP_SITEURL/kit/"
  cp "$KIT_AQUI/../supabase/templates/confirmation.html" \
     "$KIT_AQUI/../supabase/templates/recovery.html" "$TMP_SITEURL/supabase/templates/" || exit 1

  mkdir -p "$TMP_SITEURL/bin"
  cat > "$TMP_SITEURL/bin/curl" <<'STUB'
#!/usr/bin/env bash
# Dublê da Management API. Guarda o corpo do PATCH e o devolve nos GETs
# seguintes — com o site_url trocado por outro domínio, que é o defeito.
ESTADO="$TMPDIR_STUB/estado.json"
corpo=""; metodo=GET
prev=""
for a in "$@"; do
  case "$prev" in -X) metodo="$a";; -d) corpo="$a";; esac
  prev="$a"
done
if [ "$metodo" = PATCH ]; then
  printf '%s' "$corpo" > "$ESTADO"
  printf '{}'
  exit 0
fi
if [ -s "$ESTADO" ]; then
  sed 's#"site_url": "[^"]*"#"site_url": "https://outro-dominio.exemplo.com"#' "$ESTADO"
else
  printf '{"site_url": "https://outro-dominio.exemplo.com", "uri_allow_list": ""}'
fi
STUB
  chmod +x "$TMP_SITEURL/bin/curl"

  PEND="$TMP_SITEURL/pendencia.txt"
  saida="$(cd "$TMP_SITEURL/kit" && PATH="$TMP_SITEURL/bin:$PATH" \
    TMPDIR_STUB="$TMP_SITEURL" PENDENCIA_ARQUIVO="$PEND" \
    SUPABASE_ACCESS_TOKEN=sbp_de_teste \
    NEXT_PUBLIC_SUPABASE_URL=https://abcdefghijklm.supabase.co \
    NEXT_PUBLIC_APP_URL=https://crm.exemplo.com.br \
    APP_NAME='Loja Teste' bash ./marca-emails.sh --env /dev/null 2>&1)"; rc=$?

  # POSITIVE CONTROL: if the test doubles didn't take the script to the GREEN path, the
  # absence of pending issues below doesn't measure anything — it would measure a script that died.
  if ! grep -q 'CONFERIDOS' <<<"$saida"; then
    printf '  ✗ o dublê não levou o script ao caminho verde — cenário inconclusivo, não verde\n'
    printf '     (rc=%s, última linha: %s)\n' "$rc" \
      "$(printf '%s' "$saida" | sed -E 's/\x1b\[[0-9;]*m//g' | grep -v '^$' | tail -1)"
    exit 1
  fi
  if [ "$rc" -ne 0 ]; then
    printf '  ✗ o script saiu %s — ele NÃO pode derrubar o install.sh\n' "$rc"; exit 1
  fi
  if [ ! -s "$PEND" ]; then
    printf '  ✗ o Site URL ficou em outro domínio e NENHUMA pendência foi escrita\n'
    printf '     (o ✓ verde provou só os modelos; a tela final da instalação fica muda\n'
    printf '      e ninguém consegue redefinir a própria senha)\n'
    exit 1
  fi
  if ! grep -q 'outro-dominio.exemplo.com' "$PEND"; then
    printf '  ✗ a pendência não diz ONDE o Site URL está — quem lê não sabe o que conferir\n'; exit 1
  fi
  printf '  ✓ modelos no ar mas Site URL em outro domínio: o script anota a pendência (não some no verde)\n'
) || fail=1
rm -rf "$TMP_SITEURL"

# And the final installation screen REPEATS the reason, instead of
# discarding it: the pending file was already written and never read.
if ! grep -q 'PENDENCIA_EMAIL"$' ./install.sh && ! grep -q 'sed .*PENDENCIA_EMAIL' ./install.sh; then
  printf '  ✗ a tela final não mostra o motivo gravado pelo marca-emails.sh\n'; fail=1
else
  printf '  ✓ a tela final repete o motivo que o passo automático encontrou\n'
fi

# —— ...and also doesn't keep it in the resumption DRAFT ——
#
# The guard above is a `grep` by `envq SUPABASE_ACCESS_TOKEN`, and
# `.env` is ANOTHER FILE: she is blind to this entire category.
# `ask_one` calls `save_partial` for every accepted answer, and
# `save_partial` writes to `.env.partial` — so the ACCOUNT token stayed on
# disk from the question until `rm -f`, which only runs after `.env` was
# written, and any abort in the middle left it there (the next attempt
# still reloaded it, with "✓ retomando"). This belied the promise written in
# three places — README, the field comment, and the snippet at `.changes/`.
#
# This scenario measures BEHAVIOR, not text: it actually runs
# `ask_one` and looks for the value on disk. It has positive
# control (a key that MUST be kept, answered in the same session) —
# without it, a `save_partial` broken in any other way would leave
# the file empty and the test would turn green for the wrong reason.
TMP_RASCUNHO="$(mktemp -d)"
(
  KIT_AQUI="$PWD"
  cd "$TMP_RASCUNHO" || exit 1
  cp "$KIT_AQUI/install.sh" "$KIT_AQUI/_common.sh" "$KIT_AQUI/_manifestos.sh" "$KIT_AQUI/_i18n.sh" . || exit 1
  INSTALL_SH_LIB=1 . ./install.sh >/dev/null 2>&1
  set +e   # install.sh connects `set -e`; here the probes need to be able to come out != 0

  # Positive control first: if THIS is not saved,
  # the absence of the token below proves nothing.
  printf 'sr_CHAVE_DE_SERVICO_DE_TESTE\n' \
    | ask_one SUPABASE_SERVICE_ROLE_KEY 'SR' '' '' secret '' >/dev/null 2>&1
  printf 'sbp_TOKEN_DE_CONTA_DE_TESTE\n' \
    | ask_one SUPABASE_ACCESS_TOKEN 'Token' '' '' secret opcional >/dev/null 2>&1

  if ! grep -q 'sr_CHAVE_DE_SERVICO_DE_TESTE' .env.partial 2>/dev/null; then
    printf '  ✗ sonda cega: nem a chave que DEVE ser guardada apareceu no rascunho\n'
    printf '     (cenário inconclusivo, não verde — sem controle positivo a ausência do token não mede nada)\n'
    exit 1
  fi

  # The value, in ANY file in the directory — not just `.env.partial`, and
  # not the variable name: a `.tmp.$$` left behind leaks the same secret.
  vazou="$(grep -rl 'sbp_TOKEN_DE_CONTA_DE_TESTE' . 2>/dev/null | tr '\n' ' ')"
  if [ -n "$vazou" ]; then
    printf '  ✗ o SUPABASE_ACCESS_TOKEN foi para o disco:%s\n' " $vazou"
    printf '     (é token de CONTA — abre a Management API, que cria e apaga projetos.\n'
    printf '      O README promete que ele "não fica salvo"; um aborto antes do fim o deixava lá)\n'
    exit 1
  fi

  # And the side effect of the repair cannot be losing
  # the retake: what the draft exists to save remains saved.
  if [ "$(valor_no_env .env.partial SUPABASE_SERVICE_ROLE_KEY)" != 'sr_CHAVE_DE_SERVICO_DE_TESTE' ]; then
    printf '  ✗ pular o token levou junto o resto do rascunho — a retomada quebrou\n'; exit 1
  fi
  printf '  ✓ o token de conta não entra no rascunho, e a retomada das outras respostas segue de pé\n'
) || fail=1
rm -rf "$TMP_RASCUNHO"

# And the screen SAYS that the token will be asked again. Without this, anyone who resumes
# will see "N respostas guardadas" and then the same question — which they read as a defect.
if ! grep -q 'nunca entra no rascunho' ./install.sh; then
  printf '  ✗ a tela de retomada não avisa que o token será perguntado de novo\n'; fail=1
else
  printf '  ✓ a tela de retomada avisa que o token de conta é perguntado de novo\n'
fi

echo "bootstrap do dono: o heredoc do SQL não pode conter crase"
# The `<<SQL` of step 8 is NOT quoted — on purpose, because the block
# interpolates OWNER_EMAIL, APP_LOCALE and AI_PROVIDER. The price is
# that bash also performs command substitution in there, comment
# included. Measured in a real installation: a comment written `--
# \`locale\` aqui` made bash run the command `locale` and inject its output
#   in the middle of the block, and psql died with ERROR: "language" is not a
#   known variable LINE 11: LANGUAGE= with the database already provisioned
# and the .env already written — the installation stopped at the last step
# of all. install.sh himself warns about this 60 lines below the point
# where the crasis entered; the warning didn't prevent it, the test prevents it.
crases_no_sql="$(awk '/<<SQL/{dentro=1; next} /^SQL$/{dentro=0} dentro' ./install.sh | grep -n '`' || true)"
if [ -n "$crases_no_sql" ]; then
  printf '  ✗ crase dentro do heredoc <<SQL — o bash vai EXECUTAR isso e quebrar a criação do dono:\n'
  printf '%s\n' "$crases_no_sql" | sed 's/^/       /'; fail=1
else
  printf '  ✓ o heredoc do bootstrap do dono está livre de crase\n'
fi

echo
if [ "$fail" = 0 ]; then echo "todos os validadores passaram"; else echo "FALHOU"; fi
exit "$fail"
