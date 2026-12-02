# Setup Guide — DeskcommCRM

> **Who is this doc for?** You just cloned the repo, copied `.env.example` to `.env.local`, opened the file and despaired: "what are each of these keys and where do I get them?". This guide solves that. No skipping steps, no assuming you've already configured anything before.
>
> **Estimated time:** 60–90 minutes to complete everything from scratch. You can do it in parts — the app loads with some empty keys (see [Recommended order](#ordem-recomendada)).
>
> **Cost:** R$0 to run in dev. All services listed have a generous free tier. We mark with 💳 where the platform asks for a card (even on the free plan) just to validate identity.

---

## Local installation on Ubuntu/VM (PostgreSQL + services on Docker)

On a fresh Ubuntu VM, run the installer once from the clone root:

```bash
chmod +x ubuntu-local-installer.sh
./ubuntu-local-installer.sh
```

O instalador sobe o Supabase local em Docker (PostgreSQL com `pgvector`, Auth,
PostgREST, Storage e Realtime), aplica `supabase/baseline.sql`, e inicia o app,
worker, scheduler, WAHA and Redis/SRH by `docker-compose.local.yml`. The keys
they are only in `.env.local`, which is not versioned. The first build may take
a few minutes and you need space for the Supabase and WAHA images.

The installer also creates the initial user and chooses a free port for the app.
You don't need to run it again every restart.

### Daily use

After the initial installation, use:

```bash
pnpm local:up
pnpm local:status
pnpm local:logs          # ou: bash scripts/local-stack.sh logs worker
pnpm local:down
```

`pnpm local:up` checks if local Supabase is active and checks `.env.local`.
If the file is missing or incomplete, it automatically generates URLs and
Local keys of PostgreSQL/Supabase, WAHA, Redis/SRH and the application. It is
If there is a `.env.local` from another environment, it is preserved as
`.env.local.cloud-backup` before local generation.

To update the code and apply the new version:

```bash
git pull --ff-only
pnpm local:up
```

To apply a manual change to `.env.local`, also use `pnpm local:up`,
because the application needs to be recreated and recompiled to load the new
variables. `docker compose restart` alone does not update the environment
container.

The address and port are shown at the end of the installer. If port 3000 is already
is busy, it chooses the next free port. The Supabase local panel
is at `http://127.0.0.1:54323` and WAHA is at `http://127.0.0.1:3030`.

> The owner's password and WAHA's API key are created **randomly** each time
> installation and are printed at the end. They are not in this repository, and the
> WAHA panel only answers `127.0.0.1` — from another machine on the network, only the app
> replies. Anyone who wants to choose the password exports `OWNER_PASSWORD` first.

> Historical migration chain contains old dependencies and is not used
> for a fresh installation. The helper starts the infrastructure without applying it and
> loads the versioned baseline, which is the self-host installation artifact.

## Index

1. [Before you start](#antes-de-começar)
2. [Recommended order](#ordem-recomendada)
3. [Supabase — bank + auth + storage](#1-supabase--banco--auth--storage)
4. [Upstash Redis — rate limit + idempotence](#2-upstash-redis--rate-limit--idempotência)
5. [WAHA — WhatsApp](#3-waha--whatsapp)
6. [Anthropic + Vercel AI Gateway — IA](#4-anthropic--vercel-ai-gateway--ia)
7. [OpenAI ou OpenRouter — embeddings do RAG](#5-openai-ou-openrouter--embeddings-do-rag)
8. [Sentry — error monitoring](#6-sentry--monitoramento-de-erros)
9. [E-mail transacional — SMTP ou Resend](#7-e-mail-transacional--smtp-ou-resend)
10. [Nuvemshop — e-commerce integration](#8-nuvemshop--integração-e-commerce)
11. [Chaves geradas localmente](#9-chaves-geradas-localmente--encryption--secrets)
12. [Final check](#verificação-final)
13. [Troubleshooting](#troubleshooting)
14. [Next steps](#próximos-passos)

---

## Before you start

**What you need to have installed:**
- **Node.js 22** — we recommend via [nvm](https://github.com/nvm-sh/nvm). In the repo, run `nvm use` and it pulls the right version. The `pnpm test:db` suite requires Node 22+: the tests instantiate the Supabase client, which needs the global `WebSocket` (native only from 22 onwards).
- **Docker Desktop** — to run WAHA locally. [Download](https://www.docker.com/products/docker-desktop/).
- **pnpm** — `npm install -g pnpm` (package manager we use).
- **Git** — you have already cloned the repo.
- **Main email account** — will use to create accounts on multiple SaaS.
- **Credit card** 💳 — some services just ask to "prove identity" even on the free plan (Supabase, Sentry). If you stay within the free tier, **they don't charge anything**.

**Como o `.env.local` funciona:**
- It is at the **root of the project**: `/seu-caminho/DeskcommCRM/.env.local`.
- Each line is `NOME_DA_VARIAVEL=valor` — no space before/after `=`.
- Strings with special characters: wrap in double quotes (`"valor com espaço"`).
- Variables with `NEXT_PUBLIC_` in the name are **exposed in the browser** — never put secret there.
- The rest is server-only.

**Rule of thumb:** never commit `.env.local`. It's already on `.gitignore`, but check with `git status` before any push.

---

## Recommended order

If you want to run the app as quickly as possible with the minimum possible:

**🟢 Minimum to `pnpm dev` climb without fatal error (~15 min):**
1. [Supabase](#1-supabase--banco--auth--storage) — without this nothing works (auth + DB).
2. [Locally generated keys](#9-chaves-geradas-localmente--encryption--secrets) — `INTERNAL_SECRET`, encryption keys.
3. [Upstash Redis](#2-upstash-redis--rate-limit--idempotência) — rate limit is gate for multiple routes.

**🟡 To test AI features (+10 min):**
4. [Anthropic](#4-anthropic--vercel-ai-gateway--ia) or Vercel AI Gateway.
5. [OpenAI or OpenRouter](#5-openai-ou-openrouter--embeddings-do-rag) — RAG embeddings.

**🟡 To test WhatsApp (+15 min):**
6. [WAHA](#3-waha--whatsapp) (runs Docker and calls the app via the local network).

**⚪ May be empty in dev (degrade gracefully):**
- [Sentry](#6-sentry--monitoramento-de-erros) — does not monitor errors, but app goes up.
- [E-mail](#7-e-mail-transacional--smtp-ou-resend) — without SMTP and without Resend, the invitation becomes a link on the screen and the export from LGPD is pending review; the app goes up the same way.
- [Nuvemshop](#8-nuvemshop--integração-e-commerce) — UI shows "Integration not configured".

---

## 1. Supabase — bank + auth + storage

**What it is:** Backend-as-a-service. Here lives your Postgres, authentication, media storage and realtime. Without this, nothing works. **Free tier:** 500MB DB + 1GB storage + 50k MAU. Enough for dev and prototypes.

> **Did you hit the ceiling?** What each quota does when it is exceeded (what appears on the screen and in the log), how to measure it in the panel and the outputs in order of cost — clean up, upgrade, self-host — are in the runbook [`runbooks/custo-e-cota-do-supabase.md`](runbooks/custo-e-cota-do-supabase.md), section 0.

### Step by step

1. Go to <https://supabase.com> → **Start your project** → login with GitHub.
2. On the dashboard, click **New project**.
   - **Name:** `deskcomm-dev` (or whatever you want).
   - **Database password:** click on the data icon to generate. **Save this password in a manager (1Password, Bitwarden)** — you will need it to run migrations and you will never see it again on the dashboard.
   - **Region:** the **closest to the VPS where the CRM runs** — VPS in Brazil → `South America (São Paulo)`; VPS in the US or Europe → the Supabase region closest to it (`us-east-1`, `eu-central-1`). Each screen and each agent's turn makes several queries to the bank, and each round trip crosses the distance between the two: bank on one continent and app on another add up to tens of milliseconds per query, across the entire page. **The region does not change after the project is created** — switching requires creating another project and migrating the data.
   - **Pricing plan:** Free.
3. Click **Create new project**. Wait ~2 minutes while provisioning.
4. When it loads, go to **Project Settings** (gear in the side menu) → **API**.

### Where to get the 3 keys

On the **Project Settings → API** screen:

| Field at Supabase | Variable in `.env.local` | Detail |
|---|---|---|
| **Project URL** (e.g. `https://abc123.supabase.co`) | `NEXT_PUBLIC_SUPABASE_URL` | Public URL, you can go to the browser |
| **Project API keys → `anon` `public`** | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public key. RLS protects data |
| **Project API keys → `service_role` `secret`** | `SUPABASE_SERVICE_ROLE_KEY` | **CRITICISM**. Bypasses RLS. Never expose. Never commits. |

> ⚠️ **Security warning:** `service_role` is the equivalent of the bank's root password. If it leaks, anyone can read/write everything. In prod, configure quarterly rotation.

### Run migrations

After filling in the 3 variables above:

```bash
# Instale o CLI do Supabase
brew install supabase/tap/supabase   # macOS
# Ou siga https://supabase.com/docs/guides/cli/getting-started pra Windows/Linux

# Login (abre o browser)
supabase login

# Conecte ao seu projeto (project-ref está na URL do dashboard)
supabase link --project-ref <seu-project-ref>

# Num projeto Supabase NOVO, habilite antes as extensões que o schema usa —
# sem elas o baseline para em `type public.vector does not exist`.
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -c \
  'create extension if not exists vector with schema public;
   create extension if not exists citext with schema public;
   create extension if not exists pg_trgm with schema public;'

# Aplica o SCHEMA — o baseline, não a cadeia de migrations.
# Re-aplicar é seguro e não erra: o arquivo é idempotente (issue #184).
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/baseline.sql
```

> ⚠️ **Do not use `supabase db push` in a new database.** The migrations `0001`–`0009` and `0013`
> are stubs `SELECT 1;` — the foundational schema is not in them, and the chain does not go up from
> zero. `db push` **passes without error** and leaves you with an empty bench, and you only find out
> much later, in an error that doesn't point here. The `supabase/baseline.sql` is the real schema
> e is exactly what `hostgator-setup-kit/install.sh` applies on VPS.
>
> Migrations continue to be the source of truth for those who **already** have a bank and are
> updating — is the baseline used to create from scratch.

If you cannot use the CLI, open **SQL Editor → New query** in the dashboard and paste the content
from `supabase/baseline.sql`.

### Storage bucket

No menu lateral → **Storage** → **New bucket**:
- **Name:** `whatsapp-media`
- **Public bucket:** **NO** (leave unchecked — we use signed URLs)

---

## 2. Upstash Redis — rate limit + idempotence

**What is it:** Redis serverless. Used for API rate limiting and idempotency key caching. **Free tier:** 10k commands/day, 256MB. More than enough for dev.

### Step by step

1. Go to <https://upstash.com> → **Sign up** with GitHub.
2. No dashboard, clique **Create Database**.
   - **Name:** `deskcomm-dev`
   - **Type:** Regional (cheaper than Global for dev)
   - **Region:** `sa-east-1` (São Paulo) — or `us-east-1` if SP is not available in the free tier.
   - **Eviction:** habilitado (default).
3. Clique **Create**.
4. On the created database screen, scroll to the **REST API** section. You will see:

| Field at Upstash | Variable in `.env.local` |
|---|---|
| **UPSTASH_REDIS_REST_URL** (copy button) | `UPSTASH_REDIS_REST_URL` |
| **UPSTASH_REDIS_REST_TOKEN** (clique no olhinho pra revelar) | `UPSTASH_REDIS_REST_TOKEN` |

> 💡 Upstash shows ready-made snippets in various formats. Use the **`.env`** tab and it already formats it correctly — just paste it.

---

## 3. WAHA — WhatsApp

**What it is:** Server that connects to WhatsApp and exposes HTTP API. The installer fixes the NOWEB image by architecture: `devlikeapro/waha:latest-2026.7.2` on x86 and `devlikeapro/waha:noweb-arm-2026.7.2` on ARM64. The local test of this version created two simultaneous CORE sessions up to `SCAN_QR_CODE`; there was no pairing or actual sending. Version/engine and post-operation condition determine compatibility; the tier alone does not block a second number.

### Step 1 — generate the API key (plaintext + hash)

WAHA has a particular auth scheme: the **container** stores the SHA512 hash of the key; **app** sends the plaintext in each request. That's why you need both.

```bash
# 1. Gere uma string aleatória forte (no terminal)
openssl rand -hex 32
# → cola algo tipo: 7a3f9b2c1d4e5f...
```

This is the **plaintext**. Copy. Now generate its **hash SHA512 hex**:

```bash
# 2. Hash do plaintext
echo -n "7a3f9b2c1d4e5f..." | shasum -a 512 | awk '{print $1}'
# → cola algo tipo (longão, ~128 chars): 9f8e7d6c...
```

> ⚠️ **Error #1 from those who clone the project:** confusing plaintext with hash. Memorize:
> - The **container WAHA** receives the **HASH** → goes to `WAHA_API_KEY_SHA512`.
> - O **app Next.js** envia o **PLAINTEXT** no header `X-Api-Key` → vai em `WAHA_API_KEY`.

### Step 2 — generate the HMAC secret for the webhook

WAHA signs each webhook with HMAC SHA512. We generate a second secret for this:

```bash
openssl rand -hex 32
# → cola em WAHA_HMAC_SECRET
```

### Step 3 — fill in .env.local

```env
# Plaintext que a app Next envia no header X-Api-Key
WAHA_API_KEY=<plaintext-do-passo-1>

# Hash SHA512 do plaintext acima — usado pelo docker-compose pra configurar o container
WAHA_API_KEY_SHA512=<hash-do-passo-1>

# HMAC do webhook
WAHA_HMAC_SECRET=<plaintext-do-passo-2>

# WAHA roda em localhost:3030 (mapeamento do docker-compose, host:3030 → container:3000)
WAHA_API_BASE_URL=http://localhost:3030

# Endereço que o WAHA chama de volta — ver Passo 4
WAHA_WEBHOOK_BASE_URL=http://host.docker.internal:3000
```

### Step 4 — the webhook address

WAHA needs to call our app back when a message arrives. It runs on Docker and the
`pnpm dev` runs on your computer, so it calls the app `host.docker.internal` —
over the local network, without public URL. The webhook global route only serves the internal network:
a public tunnel (ngrok, Cloudflare) gets 404 on it.

The variable `WAHA_HOOK_BASE_URL` of `docker-compose.yml` defines the address
(default `http://host.docker.internal:3003`). If your `pnpm dev` runs on port 3000, go up the
WAHA in Step 5 like this:

```bash
WAHA_HOOK_BASE_URL=http://host.docker.internal:3000 docker compose up -d
```

### Step 5 — start WAHA

```bash
docker compose up -d
```

Check <http://localhost:3030/dashboard/> that WAHA is responding (WAHA panel). To create a session and scan QR, see the official doc: <https://waha.devlikeapro.com/docs/overview/quick-start/>.

---

## 4. Anthropic + Vercel AI Gateway — IA

**What it is:** The conversational AI brain (Claude). We use **Vercel AI Gateway** preferentially (automatic fallback between providers, observability, zero data retention) and direct Anthropic as fallback. **Cost:** pay-per-use. Anthropic gives you $5 free credit when you sign up.

### Option A — Vercel AI Gateway (recommended)

1. Go to <https://vercel.com> → log in.
2. No dashboard → **AI** (no menu lateral) → **Get started with AI Gateway**.
3. Click **Create API Key** → name `deskcomm-dev` → copy the key.

```env
AI_GATEWAY_API_KEY=<chave-do-gateway>
AI_GATEWAY_BASE_URL=https://ai-gateway.vercel.sh/v1
VERCEL_AI_GATEWAY_URL=https://ai-gateway.vercel.sh/v1
```

> 💡 With the Gateway, the code uses strings like `"anthropic/claude-sonnet-4-6"` — the Gateway decides which provider to call. If Anthropic is out, it automatically tries the backup.

### Option B — Anthropic direct (fallback or if you prefer)

1. Acesse <https://console.anthropic.com> → **Sign Up**. 💳
2. Add payment method (they give $5 free credit).
3. **Settings → API Keys → Create Key** → nome `deskcomm-dev` → copie.

```env
ANTHROPIC_API_KEY=sk-ant-api03-...
```

> ⚠️ If both keys are empty, the worker `ai-response-worker` jumps with `skip="ai_gateway_key_missing"` — the app goes up normally, it just doesn't respond with AI. In dev it's ok. In prod, configure at least one of the two.

---

## 5. OpenAI ou OpenRouter — embeddings do RAG

The collection uses `openai/text-embedding-3-small` with 1536 dimensions to index and search. The key can come from OpenAI or OpenRouter; do not change the model on just one side, because the agent would no longer find the material.

Register the key in **IA → Credentials** or in the collection itself, choosing the provider. You can also set `OPENAI_API_KEY` or `OPENROUTER_API_KEY` at installation. The OpenAI comes first: the OpenRouter key is only used when there is no OpenAI key (from the organization or facility) and no AI gateway configured. Thus, those who already indexed with OpenAI continue with it after registering OpenRouter for the conversation. Between the two OpenRouter, the organization's wins over the installation's. The OpenAI key is still required to transcribe audio, even if the collection uses OpenRouter.

---

## 6. Sentry — error monitoring

**What it is:** Captures errors, stack traces and performance. Without this, you only know that the app is broken when the customer complains. **Free tier:** 5k errors/month, 10k performance units/month.

1. Acesse <https://sentry.io> → **Sign up** com GitHub. 💳
2. Crie um workspace (ou use o pessoal) → **Create Project**.
   - **Platform:** `Next.js`
   - **Alert frequency:** "Alert me on every new issue"
   - **Project name:** `deskcomm-dev`
3. After creating, Sentry shows the **DSN** on a quickstart screen. It's a URL like `https://abc123@o456.ingest.sentry.io/789`.
4. If you closed the screen: **Project Settings → Client Keys (DSN)** → copy the public "DSN".

```env
SENTRY_DSN=https://abc123@o456.ingest.sentry.io/789
```

> 💡 The DSN is considered "public enough" — it can go on the client. But keep it as server var by default (it's already at `.env.local`).

---

## 7. E-mail transacional — SMTP **ou** Resend

**What it is:** the path through which team invitations, exports from LGPD, SLA alarms are sent
and the like. There are **two**, and they coexist: you choose ONE, you don't need both, and neither
of them is mandatory for the app to upload.

| | **SMTP** (own server) | **Resend** (external service) |
|---|---|---|
| when to choose | you already have an email server, or you don't want to open an account with another service | want to go up quickly without touching the email server |
| where is it configured | **Admin › E-mail** screen, or `SMTP_*` of `.env` | the two keys `RESEND_*` of `.env` |
| cost | that of your server | free tier of 3k emails/month, 100/day |

**How the system chooses:** if SMTP is configured (server address **and**
sender), the delivery goes through him; If there isn't one, leave via Resend. The decision is for
configuration, not by failure — the system doesn't try one and fall to the other, for the same
invitation does not go out twice. Those who already run with Resend **do not need to change anything**:
as long as SMTP is empty, everything continues as before. The rule lives in
`lib/email/roteador.ts`.

**Without either** the app goes up normally: the invitation shows the acceptance link in the
own screen (for you to copy and send as you wish) and the export of LGPD is in
pending review, instead of disappearing.

---

### 7a. SMTP — by your own server

From the screen, which is the recommended path: enter **Admin › Email** (you need to be
the owner of the installation), fill in the fields, use **Test connection** and save. The password is
saved encrypted and the screen never shows it back.

By `.env`, to provision a VPS without opening the interface:

```env
SMTP_HOST=smtp.seudominio.com
SMTP_PORT=587
SMTP_SECURITY=starttls
SMTP_USERNAME=nao-responda@seudominio.com
SMTP_PASSWORD=...
SMTP_FROM_EMAIL=nao-responda@seudominio.com
SMTP_FROM_NAME=Minha Empresa
```

> 💡 Port **587** with `starttls`, or **465** with `tls`. In `SMTP_HOST` only the
> address: without `smtp://` in front and without `:porta` at the end.
>
> ℹ️ Whatever is recorded on the screen **is above** `.env`. The variables look like
> rollback floor and as an automated installation path.

---

### 7b. Resend — by external service

**What it is:** Email sending service. Used for magic links, password reset, exports LGPD, notifications. **Free tier:** 3k emails/month, 100/day. Enough for dev and MVP.

1. Go to <https://resend.com> → **Sign up** with GitHub.
2. **API Keys → Create API Key**:
   - **Name:** `deskcomm-dev`
   - **Permission:** `Sending access` (not `Full access`).
   - **Domain:** `All domains` (in dev) — in prod, restrict to verified domain.
3. Copy the key (starts with `re_...`). **She only appears once.**

```env
RESEND_API_KEY=re_...
RESEND_FROM_EMAIL=onboarding@resend.dev
```

> 💡 The domain `onboarding@resend.dev` is shared and works on the free plan for testing. In prod, **check your own domain** in Resend (DNS records SPF + DKIM) and use `noreply@seudominio.com`.
>
> ℹ️ If you don't configure Resend, the app loads normally — it just does `console.log` instead of actually sending emails. Good for dev without needing to spend quota.

---

## 8. Nuvemshop — e-commerce integration

**What it is:** Brazilian e-commerce platform. Our OAuth integration imports orders and customers, and indexes the products in the agent's knowledge base, in the source **"Product Catalog"** (AI Agent › Knowledge — `/app/ai/knowledge/sources`). Products **do not** appear in CRM › Products: this screen reads `catalog_products`, which only receives manual or spreadsheet registration. The integration screen itself shows the status of this source — prepared sections, last preparation and the error, if any — with the shortcut **"Prepare again"**.

> ℹ️ **Can jump into dev.** If these vars are left empty, the UI shows "Integration not configured" and you play the rest of the normal app.

### Step by step

1. Go to <https://partners.tiendanube.com/> → **Sign up** as a partner (free).
2. In the partner dashboard → **Apps → Create new app**.
   - **App name:** `DeskcommCRM Dev`.
   - **Redirect URI:** `https://<sua-url-ngrok>.ngrok-free.app/api/v1/integrations/nuvemshop/callback` (the Nuvemshop callback needs a public URL: install [ngrok](https://ngrok.com), run `ngrok http 3000` and use the URL `https://` it shows).
   - **Scopes:** marque tudo relacionado a `read_orders`, `read_customers`, `read_products`, `write_orders` (pra atualizar status).
3. After creating, the app screen shows:

| Field on the portal | Variable in `.env.local` |
|---|---|
| **App ID** (na URL: `partners.tiendanube.com/apps/12345`) | `NUVEMSHOP_APP_ID` (= `12345`) |
| **Client ID** | `NUVEMSHOP_CLIENT_ID` |
| **Client Secret** (clique pra revelar) | `NUVEMSHOP_CLIENT_SECRET` |

```env
NUVEMSHOP_APP_ID=12345
NUVEMSHOP_CLIENT_ID=...
NUVEMSHOP_CLIENT_SECRET=...
```

4. Also configure the app's public URL:

```env
NEXT_PUBLIC_APP_URL=https://<sua-url-ngrok>.ngrok-free.app
```

The callback URL OAuth must match **exactly** with the `Redirect URI` registered on the portal — including `https`, without a trailing slash.

---

## 9. Chaves geradas localmente — encryption + secrets

You **generate these yourself** — there’s no dashboard, there’s no login. These are random strings used for internal encryption and app secrets.

```bash
# Rode 6x e cole cada saída numa variável diferente
openssl rand -hex 32
```

Distribute in the variables:

```env
# Bearer secret pros endpoints /api/v1/cron/* (DIFERENTE do service role key)
INTERNAL_SECRET=<saída-1>

# Criptografia de PII (LGPD)
CPF_ENCRYPTION_KEY=<saída-2>

# Criptografia de tokens OAuth Nuvemshop
NUVEMSHOP_OAUTH_ENCRYPTION_KEY=<saída-3>

# Criptografia de credenciais BYO-WAHA (cliente que roda WAHA próprio)
WAHA_BYO_ENCRYPTION_KEY=<saída-4>

# HMAC do cookie de impersonate (super-admin) — mínimo 32 chars
IMPERSONATE_COOKIE_SECRET=<saída-5>

# Assinatura de URLs de export LGPD
LGPD_SIGNING_KEY=<saída-6>
```

> ⚠️ **NEVER reuse** the same string in production. Each one encrypts something different — if one leaks, we want a limited blast radius.
>
> ⚠️ **NEVER change `CPF_ENCRYPTION_KEY` or `NUVEMSHOP_OAUTH_ENCRYPTION_KEY` once you have data in prod** — you can no longer decrypt what was saved. Rotation of these keys requires re-encryption migration.
>
> ⚠️ **CPF's key needs to get to the BANK**: `encrypt_cpf`/`decrypt_cpf`
> (migration 0597) reads `private.app_secrets` on line `cpf_key`. THE
> `install.sh`/`update.sh` sows alone; in a hand-assembled installation:
>
> ```sql
> insert into private.app_secrets (name, value)
> values ('cpf_key', '<valor de CPF_ENCRYPTION_KEY>')
> on conflict (name) do update set value = excluded.value, updated_at = now();
> ```
>
> Without this line, contact with CPF is saved **without CPF** — the line enters, but the
> searches for CPF and finds no one (#2522).

### Other optional vars

```env
# DPO oficial (LGPD) — vai como reply-to em emails de data request
LGPD_DPO_EMAIL=dpo@seudominio.com

# Validade dos links de export LGPD (default 72h)
LGPD_EXPORT_EXPIRES_HOURS=72

# URLs canônicas (em dev geralmente localhost; em prod aponta pra domínio)
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_ADMIN_URL=http://localhost:3000

# Workers — ritmo com que o worker roda os handlers do event_log. Vazio = os
# defaults (2s com trabalho, 10s ocioso, 50 por lote). Não há mais opt-in: o
# `EVENT_LOG_WORKER_ENABLED` que ficava aqui nunca teve leitor e saiu em
# 2026-08-25, junto com a chegada do laço de verdade no worker.
EVENT_LOG_DRAIN_INTERVAL_MS=2000
EVENT_LOG_DRAIN_IDLE_INTERVAL_MS=10000
EVENT_LOG_DRAIN_IDLE_MAX_INTERVAL_MS=30000
EVENT_LOG_DRAIN_STALE_SWEEP_MS=60000
EVENT_LOG_DRAIN_BATCH_SIZE=50
```

---

## Final check

After filling everything out, validate:

```bash
# 1. Type-check (vai reclamar de env faltando)
pnpm typecheck

# 2. Sobe o app
pnpm dev

# 3. Em outro terminal, bate no health check
curl http://localhost:3000/api/v1/health
```

The answer should be like:

```json
{
  "data": {
    "supabase": "ok",
    "redis": "ok",
    "waha": "ok"
  }
}
```

If any service comes `"degraded"` or `"down"`, open the `pnpm dev` terminal and see the error — usually it is a missing variable or typo in the value.

---

## Troubleshooting

### `Variáveis de ambiente inválidas` at boot
Zod (`lib/env.ts`) validates at startup. Look at the list of errors it prints — it tells you exactly which var is missing or in the wrong format.

### `Error: supabaseUrl is required`
You forgot to fill in `NEXT_PUBLIC_SUPABASE_URL` or you have the wrong space/quote. Check that the line is exactly `NEXT_PUBLIC_SUPABASE_URL=https://abc.supabase.co` (no quotes, no space before `=`).

### `Invalid JWT` ao chamar Supabase
The `anon key` or `service role key` was glued wrong (cut in the middle). JWTs and Supabase are long (~200 chars). Go back to the dashboard and use the **Copy** button instead of selecting manually.

### WAHA returns 401 `Unauthorized`
Probable: you put the **hash** in `WAHA_API_KEY` instead of **plaintext**. Check it out: the app sends what is in `.env.local` in the header — the container WAHA is the one with the hash (in `WAHA_API_KEY_SHA512`). Redo step 1 of WAHA.

### Webhook from WAHA is not enough
- Does the `WAHA_HOOK_BASE_URL` with which you climbed WAHA point to the door of `pnpm dev`? (see Step 4 of WAHA).
- Did you reset `pnpm dev` after changing `.env.local`? Environment variables are read at boot.
- Confira logs do container: `docker logs deskcomm-waha`.

### Port 3000 already in use
Some other process running. Kill with `lsof -ti:3000 | xargs kill -9` or run Next on another door: `pnpm dev -- -p 3001` (and go up WAHA with `WAHA_HOOK_BASE_URL` pointing to the new door).

### `RESEND_API_KEY is undefined` (mas o app sobe)
Expected in dev if you have configured **neither** of the two email paths (neither SMTP nor Resend). Emails go to `console.log`. Only configure this if you are going to test email flows (LGPD export, magic link).

### Migrations do not run
Check if you are logged in: `supabase login` — will open the browser to authorize. Then `supabase link --project-ref <ref>` again.

### I forgot Supabase's bank password
**Project Settings → Database → Reset database password**. Remembering that this invalidates existing connections.

### Docker compose does not increase WAHA
- Docker Desktop is running? Icon in the menu bar.
- On Mac M1/M2/M3, `platform: linux/amd64` in docker-compose may give a warning — it's normal, it just runs slower via emulation. It works.

---

## Next steps

With everything green at `/api/v1/health`:

1. Create test users running `pnpm tsx scripts/seed-e2e-credentials.ts` — generates `.e2e-creds.json` with admin/manager/agent.
2. Read [`README.md`](../README.md) for flow to create session WAHA + scan QR.
3. Read [`CLAUDE.md`](../CLAUDE.md) for project conventions.
4. See [`tasks/todo.md`](../tasks/todo.md) to understand the current backlog.

Welcome to DeskcommCRM. 🛠️

---

> **Did you find an error in this guide?** Open an [issue](https://github.com/melgarafael/DeskcommCRM/issues) or send a PR — this doc lives on community contributions.
