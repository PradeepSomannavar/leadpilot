#!/usr/bin/env bash
#
# Generates `.env.e2e` — the environment of the
# Playwright suite, pointed to the Supabase LOCATION.
#
# ═══ WHY THIS FILE EXISTS ═══
#
# The `.env.local` of a work checkout points to the Supabase of
# PRODUCTION (it is with this that it develops). `playwright.config.ts`
# uploads the app with `next start`, which carries `.env.local`. Result,
# measured in 2026-08-06: `pnpm test:e2e` wrote organizations, users and test
# agents **in the real database** — the test passed, and the damage was invisible.
#
# The way out is not "lembrar de trocar o .env.local antes de testar":
# it's exactly the kind of discipline that fails once and no one notices.
#
# ⚠️ THIS ALONE IS NOT ENOUGH. The seed scripts read `.env.local`
# DIRECTly from disk, ignoring `process.env` — so not even webServer's env
# reached them. The fix on the other side is `scripts/lib/env-de-teste.ts`,
# which makes `process.env` win. The two together are what closes the path.
#
# Use:
#   pnpm e2e:env                      # (re)creates .env.e2e
#   pnpm e2e:build && pnpm test:e2e   # build embeds NEXT_PUBLIC_*, see e2e-build.sh
set -uo pipefail
set -e
CHAVE_CPF=""; CHAVE_WAHA=""; CHAVE_AI=""

cd "$(dirname "$0")/.."

# Use `supabase` from PATH when available (installed in CI through
# supabase/setup-cli), with `npx supabase` as the developer-machine
# fallback. Always using `npx` would download from the registry on
# each of the three calls below — the CLI is not a project dependency.
SUPABASE="supabase"
command -v supabase >/dev/null 2>&1 || SUPABASE="npx supabase"

if ! $SUPABASE status >/dev/null 2>&1; then
  echo "==> O Supabase local não está de pé. Rode 'npx supabase start' antes." >&2
  exit 1
fi

# 32 byte cipher keys. Reuses those from the current .env.e2e when
# it already exists: regenerating them with each call would make
# every credential that the test database has already stored unreadable.
if [ -f .env.e2e ]; then
  CHAVE_CPF="$(grep -E '^CPF_ENCRYPTION_KEY=' .env.e2e | cut -d= -f2-)"
  CHAVE_WAHA="$(grep -E '^WAHA_BYO_ENCRYPTION_KEY=' .env.e2e | cut -d= -f2-)"
  CHAVE_AI="$(grep -E '^AI_CRED_AES_KEY=' .env.e2e | cut -d= -f2-)"
fi
[ "${#CHAVE_CPF}" -ge 44 ] || CHAVE_CPF="$(openssl rand -base64 32)"
[ "${#CHAVE_WAHA}" -ge 44 ] || CHAVE_WAHA="$(openssl rand -base64 32)"
[ "${#CHAVE_AI}" -ge 44 ] || CHAVE_AI="$(openssl rand -base64 32)"
# The cipher key `nuvemshop_oauth_key` is NOT an environment variable: it
# lives in `private.app_secrets`, in the database, and that is where
# `fn_encrypt_oauth` reads it from. The name hides the scope — it also encrypts the
# HMAC secret of a capture source (`lib/webhooks/secrets.ts`) and the WAHA credential.
#
# `install.sh` writes it to the ENTIRE installation (`_common.sh`), and
# `local-stack.sh` does the same to the local stack. The e2e rig didn't do it, and that's
# why it measured a product that doesn't exist: "Gerar segredo" responded to 422
# `encryption_unavailable` here and worked on the client's VPS. Measured in 2026-09-30, by the screen.
#
# The current key is read from the database itself, not from
# `.env.e2e`: the database is the source of truth, and regenerating it
# would make every secret that the test database already keeps unreadable.
psql_no_banco() {
  if command -v psql >/dev/null 2>&1; then
    psql "$1" -v ON_ERROR_STOP=1 -q -At -c "$2" 2>/dev/null
  elif command -v docker >/dev/null 2>&1; then
    docker run --rm --network host postgres:15-alpine \
      psql "$1" -v ON_ERROR_STOP=1 -q -At -c "$2" 2>/dev/null
  else
    return 1
  fi
}

ENVOUT="$($SUPABASE status -o env 2>/dev/null)"
# The `|| true` in the end is not decoration: under `set -e` + `pipefail`, a `grep` without
# marriage (key that the stack did not return) drops the script HERE, silent, before
# the guards below. Anyone who does not have a key must arrive at the explained refusal.
ler() { printf '%s\n' "$ENVOUT" | grep "^$1=" | cut -d= -f2- | tr -d '"' || true; }

API_URL="$(ler API_URL)"
ANON="$(ler ANON_KEY)"
SERVICE="$(ler SERVICE_ROLE_KEY)"
# The Postgres URL comes out of the SAME status as the currently standing stack —
# host AND port. Until #1091 it was a literal with the default port of the local
# Supabase: with two stacks in the air (each checkout has its own `project_id` and its
# own range of ports), the seeds that open a DIRECT connection wrote to the database of
# the OTHER session — valid connection, identical schema, green suite, invisible
# damage. It is the same family as the production `.env.local` that this file exists to stop.
DB_URL="$(ler DB_URL)"

if [ -z "$API_URL" ] || [ -z "$ANON" ] || [ -z "$SERVICE" ]; then
  echo "==> Não consegui ler as chaves do stack local (API_URL/ANON_KEY/SERVICE_ROLE_KEY)." >&2
  exit 1
fi

# Guard against the error that this file exists to prevent. If `supabase
# status` returns a remote host (config pointed to a linked project, for
# example), failing here is better than generating a `.env.e2e` that
# sends the suite to the cloud — the silent failure mode is the expensive one.
case "$API_URL" in
  http://127.0.0.1:*|http://localhost:*) ;;
  *)
    echo "==> RECUSADO: o stack local respondeu com uma URL que não é local: $API_URL" >&2
    exit 1
    ;;
esac

# The same reasoning as the guard above, now for Postgres.
# Without `DB_URL` in the status, THIS stack's port is unknown;
# writing the default recreates the #1091 defect — explicitly
# refuse rather than guess. Silent failure is costly: a
# plausible `.env.e2e` pointing to the wrong database produces no error.
if [ -z "$DB_URL" ]; then
  echo "==> Não consegui ler a DB_URL do stack local (o 'supabase status -o env' não trouxe DB_URL)." >&2
  echo "    Sem ela, a alternativa seria chutar a porta padrão e semear o banco de outro stack." >&2
  exit 1
fi

# The value is from the local stack or it doesn't work. The URL is printed without the
# credential: this file does not put a database password in the log or terminal output.
case "$DB_URL" in
  *@127.0.0.1:*|*@localhost:*|*@\[::1\]:*) ;;
  *)
    echo "==> RECUSADO: o Postgres do stack local respondeu com um host que não é local: $(printf '%s' "$DB_URL" | sed -E 's#://[^@/]*@#://[REDACTED]@#')" >&2
    exit 1
    ;;
esac

# Same default as `playwright.config.ts` (PORT = process.env.E2E_PORT ??
# "3001"). NEXT_PUBLIC_APP_URL is a NEXT_PUBLIC_* — Next embeds it in the bundle
# (server AND client) in BUILD time, not runtime; That's why it needs to go here,
# in the file that `e2e-build.sh` exports before `next build`, and it wouldn't be
# enough to set it just in `next start`. Without this, app/auth/confirm/route.ts
# mount the redirect against the schema default (http://localhost:3000) — port
# where there is NOTHING listening during the test — and the browser, which
# ALWAYS follows 3xx (unlike `curl` without `-L`), overflows
# ERR_CONNECTION_REFUSED instead of getting to /login/reset or
# /onboarding/welcome. Measured: 3 email auth flow specs (password-recovery,
# reset-password-mfa, signup-journey) fail anyway with valid token_hash — the defect is independent of PKCE.
E2E_PORT="${E2E_PORT:-3001}"

cat > .env.e2e <<EOF
# ── Ambiente do E2E — LOCAL, nunca a nuvem ──────────────────────────────────
# GERADO por 'pnpm e2e:env'. Não versionado (.gitignore cobre '.env*').
# Antes de rodar a suíte: pnpm e2e:build && pnpm test:e2e
NEXT_PUBLIC_SUPABASE_URL=$API_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON
SUPABASE_SERVICE_ROLE_KEY=$SERVICE
# Vem do stack que está de pé (ver o comentário do \`ler DB_URL\` acima), não de
# um literal: é isto que mantém duas sessões locais escrevendo cada uma no seu
# banco.
SUPABASE_DB_URL=$DB_URL

# Precisa bater com o baseURL real do Playwright (ver comentário acima).
NEXT_PUBLIC_APP_URL=http://localhost:$E2E_PORT

# Catálogo servido pelas provas de extensões. A exceção HTTP só é aceita
# quando o aplicativo também é local; o ambiente do produto deixa isto vazio.
EXTENSIONS_LOCAL_CATALOG_ORIGIN=http://127.0.0.1:56331

# O Jev (\`lib/ai/decisao\`) fala com o dublê \`scripts/duble-jev-e2e.mjs\`, que a
# spec \`jev-decisoes-rapidas\` sobe nesta porta — a 3996, vizinha do dublê dos
# SaaS (3997), do Redis HTTP (3998) e do WAHA (3999). Fora daquela spec nada
# escuta aqui, e não precisa: o Jev nasce desligado em toda organização.
JEV_API_BASE_URL=http://127.0.0.1:3996

# O provedor de cobranca (Stripe) fala com o duble tests/e2e/fixtures/provedor-de-cobranca.ts,
# que a spec cobranca-revendedor sobe nesta porta, vizinha da do Jev. O servidor
# sob teste precisa NASCER com ela: a URL e lida a cada chamada, mas o ambiente
# e do next start.
COBRANCA_API_BASE_URL_TESTE=http://127.0.0.1:3995

# Placeholders: 'next start' roda em NODE_ENV=production, e lib/env.ts exige
# estas vars em produção. As specs não exercitam os serviços por trás delas.
# Local e CI falham pelos mesmos motivos porque leem ESTE arquivo: o workflow
# publica o \`.env.e2e\` no ambiente do job em vez de redigitar os valores. A
# versão anterior desta linha prometia "valores iguais aos do CI" e eles não
# eram iguais (\`e2e-placeholder…\` aqui, \`ci-placeholder…\` lá) — a promessa por
# coincidência durou até a primeira divergência, que custou 8 specs em 401.
INTERNAL_SECRET=e2e-placeholder-nao-e-segredo
IMPERSONATE_COOKIE_SECRET=e2e-support-cookie-local-placeholder-32-chars
# As três abaixo são chaves de CIFRA de verdade: o app exige 32 bytes e recusa
# um rótulo. Medido — com o placeholder, criar credencial de IA devolvia 500
# ("AI_CRED_AES_KEY deve ter exatamente 32 bytes (lido: 21)") e todo run do
# agente morria em \`credential_decrypt_failed\`, o que aparecia como "o modelo
# não respondeu". Geradas na hora: são de teste, não precisam sobreviver.
CPF_ENCRYPTION_KEY=$CHAVE_CPF
WAHA_BYO_ENCRYPTION_KEY=$CHAVE_WAHA
AI_CRED_AES_KEY=$CHAVE_AI
WAHA_API_BASE_URL=http://127.0.0.1:3999
WAHA_API_KEY=e2e-placeholder-nao-e-segredo
WAHA_WEBHOOK_BASE_URL=http://127.0.0.1:3001
UPSTASH_REDIS_REST_URL=http://127.0.0.1:3998
UPSTASH_REDIS_REST_TOKEN=e2e-placeholder-nao-e-segredo

# ── O DONO DA INSTALAÇÃO — o primeiro usuário, como o \`install.sh\` cria ────
# A \`vps-fresh-onboarding\` (parte 4 do CI) roda numa instalação onde NINGUÉM
# existe ainda: o \`install.sh\` de uma VPS recém-instalada cria o primeiro dono
# com \`scripts/bootstrap-owner.ts\`, e a spec exige isso como PRECONDIÇÃO
# (cabeçalho dela) — sem esses valores o \`beforeAll\` para em "nao achou o dono
# (dono@qa.local)", porque a spec é destrutiva e se recusa a escolher a
# organização no escuro.
#
# Ficam AQUI, e não redigitados no workflow, porque este arquivo é a fonte
# única do ambiente da suíte: o passo "Publicar o .env.e2e no ambiente do job"
# o leva inteiro para o job, então o CI e quem roda local leem o MESMO dono.
# Mesmos valores de \`docs/testing/HANDOFF-vps-qa.md\` (a receita local da
# jornada) e do cabeçalho da spec.
#
# Backtick escapado neste heredoc não é estilo: ele é \`<<EOF\` sem aspas, então
# crase crua vira SUBSTITUIÇÃO DE COMANDO — o comentário chega no arquivo
# mutilado e o shell imprime "command not found" no log do CI.
#
# ⚠️ E nenhum valor daqui pode ter ESPAÇO — são dois consumidores que não
# combinam entre si:
#   1. o \`e2e-build.sh\` carrega o arquivo com \`set -a; . ./.env.e2e\`. Valor com
#      espaço faz o shell ler o resto como COMANDO: \`OWNER_ORG_NAME=Loja QA VPS\`
#      imprime \`QA: command not found\` e o build morre — medido em 2026-09-16,
#      com as QUATRO partes do e2e vermelhas por causa desta linha;
#   2. o passo "Publicar o .env.e2e no ambiente do job" copia as linhas LITERAIS
#      para o \`\$GITHUB_ENV\`, que NÃO é shell. Então aspas não resolvem: elas
#      entrariam no valor e a organização nasceria chamada \"Loja QA VPS\", com
#      aspas no nome.
# Nome de organização aqui é um token só. A guarda que cobra isso está em
# \`tests/unit/e2e-cria-o-dono-que-a-spec-exige.test.ts\` (carrega o arquivo).
OWNER_EMAIL=dono@qa.local
OWNER_PASSWORD=QaVps!2026#Dono
OWNER_ORG_NAME=Loja-QA-VPS

NEXT_TELEMETRY_DISABLED=1
# Telemetria DESLIGADA na suíte, e não é preferência: sem isto o SDK do browser
# assume o DSN da comunidade (\`lib/sentry/dsn.ts\` → DEFAULT_SENTRY_DSN) e a suíte
# MANDA DADO para o Sentry de produção do projeto — mesma família do e2e que
# escrevia no banco de produção. E o inverso morde igual: em 2026-08-10 a
# organização do Sentry estava suspensa por cota, o ingest respondeu 429 a tudo, o
# SDK cuspiu erro de console em toda tela e \`olhar-telas-do-epico\` reprovou. A cor
# do CI não pode depender do estado de cobrança de um terceiro.
#
# Consequência aceita: com \`off\` o cliente não inicializa, então a suíte NÃO
# exercita a política do DSN da comunidade — quem a guarda é
# \`tests/unit/sentry-comunidade-so-erro.test.ts\`.
SENTRY_DSN=off
EOF

echo "==> .env.e2e gerado, apontando para $API_URL (Postgres em $(printf '%s' "$DB_URL" | sed -E 's#^.*@##'))"

# The encryption key goes to the database, which is where `fn_encrypt_oauth` looks
# for it — the same place `install.sh` writes it to a VPS. Without it, every
# screen that keeps an encrypted secret (capture source, WAHA credential) responds 422.
#
# It doesn't crash the script when the bank doesn't respond: generating the
# `.env.e2e` is useful before the stack goes up, and whoever needs the key finds out
# from the refusal explained below — not from a script that dies without saying what it did.
CHAVE_WEBHOOK="$(psql_no_banco "$DB_URL" \
  "select value from private.app_secrets where name = 'nuvemshop_oauth_key'" || true)"
if [ "${#CHAVE_WEBHOOK}" -ge 32 ]; then
  echo "==> chave de cifra já estava em private.app_secrets (nuvemshop_oauth_key) — mantida"
elif psql_no_banco "$DB_URL" \
  "insert into private.app_secrets (name, value) values ('nuvemshop_oauth_key', '$(openssl rand -hex 32)') on conflict (name) do update set value = excluded.value, updated_at = now()" \
  >/dev/null; then
  echo "==> chave de cifra gravada em private.app_secrets (nuvemshop_oauth_key)"
else
  echo "==> AVISO: não gravei a chave de cifra em private.app_secrets (banco fora do ar, ou sem psql e sem docker)." >&2
  echo "    Sem ela, guardar segredo pela tela responde 422 encryption_unavailable." >&2
fi

echo "==> Próximo: pnpm e2e:build && pnpm test:e2e"
