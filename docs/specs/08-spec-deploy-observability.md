---
title: Technical Spec 08 — Deploy, Infrastructure and Observability
parent: 00-prd-master.md
escopo: cross-cutting
version: 0.1
status: under review
date: 2026-04-28
owner: Rafael Melgaço (DevOps/SRE)
referencias:
  - docs/prd/00-prd-master.md
  - docs/prd/01-prd-platform-base.md
  - docs/prd/02-prd-customer-360.md
  - docs/prd/03-prd-whatsapp-waha.md
  - docs/prd/04-prd-pipeline-attendance.md
  - docs/prd/05-prd-ai-rag-handoff.md
  - docs/prd/06-prd-nuvemshop-lgpd.md
  - docs/research/reference-synthesis.md
---

# Technical Spec 08 — Deploy + Infra + Observability

> Transversal document that governs production topology, local environment, secrets, CI/CD, observability, alerts, runbooks, performance targets, disaster recovery and cost. Any architectural decision that conflicts with this document requires explicit justification in the source PRD/Spec.

> **Note dated 2026-09-17.** The infrastructure topology described below is that of the phase in which the CRM
> was hosted on a PaaS. The product is self-host: `app`, `worker` and `scheduler` go up as
> containers in the infrastructure of those who install (`docker-compose.prod.yml`), and what merges it into
> `main` shoots in this repository and publishes the images
> (`.github/workflows/publish-image.yml`), not an application deploy. What is valid today for
> production is in [`docs/runbooks/deploy.md`](../runbooks/deploy.md) and in the "Packaging and
> distribution" of [`CLAUDE.md`](../../CLAUDE.md), with the complete law in
> [`docs/doctrine/packaging.md`](../doctrine/packaging.md). Read as a record of that entire phase
> infrastructure section below that does not say, in the text itself, what is valid today — several have already
> they were brought to the present and they say so where they are. One caveat is one of choice, not of
> hosting: the model provider from §5.4 (Vercel AI Gateway) remains in the canonical Stack of
> [`CLAUDE.md`](../../CLAUDE.md) — it serves the AI, not hosts the CRM.

---

## 1. Overview

### 1.1 Objetivos
- **Deterministic operation** since day 1 in a single-region environment (sa-east-1 and/or eu-central-1) with acceptable latency for Brazil.
- **Predictable cost** for MVP stage (1–3 tenants) with headroom to grow 10× without rearchitecting.
- **Observability dense enough** to debug incidents WAHA, Nuvemshop and LGPD in <30min MTTR.
- **Operational compliance LGPD**: logs with redacted PII, auditable exports, complete audit trail for 5 years.
- **Mean time to recovery (MTTR) ≤ 30 min** pros 6 incidentes mais frequentes documentados em runbooks.

### 1.2 Non-negotiable principles
1. **Stateless app.** No state in the app's filesystem. All persistence goes to Supabase, Storage, Upstash or volume Docker of WAHA.
2. **Trigger NEVER does HTTP.** Workers consume `event_log` via Realtime/cron — inherited from reference.
3. **Service role bypassa RLS — mandatory manual filter.** In every handler that uses admin client, `organization_id` is resolved from the cookie/JWT/path token, NEVER from the body.
4. **Encryption-at-rest separada por contexto.** Chaves distintas pra CPF, OAuth tokens Nuvemshop, e WAHA BYO API keys.
5. **Verified backups.** Restore quarterly drill in staging environment; backup that was not restored is theory.
6. **Logs structured in JSON.** No `console.log("erro: " + e)`.
7. **No manual deployment.** Production only receives what passed through `main`.

### 1.3 States and environments

The original table tied branch, domain and preview deployment per PR to hosting on a PaaS (see the top note). **There is no shared staging environment or preview deployment per PR in this repository:** a PR is validated by CI checks and the local environment.

| Environment | Where it runs | WAHA | Sentry env |
|---|---|---|---|
| Production | VPS installation (`install.sh` / `update.sh`; images published by CI) | installation compose service `waha` | `production` |
| Local dev | `localhost:3000`; `supabase start` (Docker) | `localhost:3030` (`waha` service from `docker-compose.yml`, which publishes `3030:3000`) | `development` |

To find out what checks `main` requires, ask the source rather than a written list:

```bash
gh api repos/<owner>/<repo>/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

---

## 2. Production Topology

### 2.1 Componentes

> **Where this runs today:** the Next.js (frontend, Route Handlers `/api/v1/*` and the webhook receivers) runs on the `app` service; the workers, in the service `worker`; the crons, in the `scheduler` service — the three from `docker-compose.prod.yml`, in the installer's infrastructure. The block below is the hosted phase record.

#### Vercel (Next.js app + API + crons)
- **Plan:** Pro ($20/month/seat).
- **Region:** `gru1` (São Paulo) priority; fallback `iad1`. Edge functions only where latency <50ms is needed (rate-limit middleware).
- **Hospeda:**
  - Next.js 14+ App Router (frontend `/`, super-admin `/admin`)
  - Route Handlers `/api/v1/*`
  - Vercel Crons (ver §5.3)
  - Webhook receivers WAHA (`/api/webhooks/waha/[sessionId]`) e Nuvemshop (`/api/webhooks/nuvemshop/[event]`)
- **Does not host:** long-running workers (>60s on Pro with Fluid Compute), synchronous media processing >25MB, vector base (go to Postgres with pgvector).

#### Supabase (Postgres + Auth + Realtime + Storage)
- **Plan:** Pro ($25/month) + add-ons as needed (compute upgrade `Small → Medium` when p95 DB >100ms; PITR addon $100/month optional).
- **Region:** `sa-east-1` (São Paulo). Same provider as Vercel `gru1` minimizes RTT (~5ms).
- **Componentes ativos:**
  - Postgres 15 (`deskcomm-prod`)
  - Supabase Auth (email/password + OAuth Google opcional + MFA TOTP)
  - Supabase Realtime (postgres_changes enabled in tables listed in §4.5)
  - Supabase Storage (buckets `whatsapp-media` privado, `lgpd-exports` privado)
  - pgvector + pg_cron + pgcrypto + uuid-ossp + pg_stat_statements
- **Does not use Supabase Edge Functions in MVP** (all logic is in Next.js for simple placement). Edge Function only enters if there is a non-replicable processing case within the RLS Postgres in Node.

#### Hostgator VPS (WAHA Plus + Nginx + Let's Encrypt)
- **Type:** Turing (3 vCPU AMD, 4GB RAM, 80GB NVMe) — €8.21/month ≈ $10/month.
- **Location:** `nbg1` (São Paulo). RTT for Brazil ~210ms. Acceptable because WAHA talks to servers WhatsApp (Meta) mostly in US/EU; End client latency is absorbed by the Brazilian POP of WhatsApp.
- **Stack:**
  - Ubuntu 22.04 LTS
  - Docker + docker-compose (version `compose v2` plugin)
  - WAHA Plus (engine NOWEB) — container `devlikeapro/waha-plus:latest`
  - Nginx (reverse proxy + TLS termination)
  - Let's Encrypt via certbot (auto-renewal via systemd timer)
  - UFW firewall + fail2ban
  - Sentry agent optional for host logs
- **Persistent directories:**
  - `/srv/waha/sessions/` → volume `.sessions` do WAHA (multi-tenant)
  - `/srv/waha/media/` → local media cache before upload to Supabase Storage
  - `/srv/waha/logs/` → logs rotacionados via logrotate

#### Upstash Redis (rate limit + cache)
- **Plan:** Pay-as-you-go regional — $0.20 / 100k requests, free tier 10k/day. MVP Estimate $5–15/month.
- **Region:** `sa-east-1` (São Paulo) — optional global database if cross-region latency is a problem.
- **Uso:**
  - Rate limit sliding window by API key and by IP (`@upstash/ratelimit`)
  - Cache de ID resolution Nuvemshop ↔ contact (TTL 1h)
  - Cache of `crm://schema` resource pro MCP (TTL 5min)
  - Idempotency-Key store (TTL 24h)
  - **DO NOT use Redis for the job queue** (it stays in Postgres `event_log` + cron).
- **Fallback in-memory** when Redis is down (rate-limit becomes permissive, log warning, Sentry alert).

#### Sentry (errors + performance)
- **Plan:** Team ($26/month) — 50k errors/month + 100k performance units. Enough for MVP.
- **Project:** `deskcomm-app` (Next.js) + `deskcomm-mcp` (MCP server fase 2).
- **Active features:** Errors, Performance (tracing), Session Replay disabled in the MVP (cost + LGPD), Profiling disabled.
- **PII scrubbing** ativado server-side + `beforeSend` custom (§9.1).

#### Vercel AI Gateway (LLM proxy)
- **Plan:** included in Vercel Pro with ~2% markup on inference costs.
- **Provedores configurados:**
  - Anthropic primary: `anthropic/claude-sonnet-4-6` (service) and `anthropic/claude-haiku-4-5` (sentiment + embeddings).
  - OpenAI fallback: `openai/gpt-4o-mini` (apenas health-check de fallback).
- **Configuration:** zero data retention activated on both providers. Native observability (tokens/latency/cost) per tenant via header `x-tenant-id` in the request.

### 2.2 Diagrama textual

```
┌──────────────────────────────────────────────────────────────────────────┐
│                         CLIENTES (browser, WhatsApp)                      │
└────────────┬───────────────────────────────────────────┬─────────────────┘
             │ HTTPS                                     │ WhatsApp protocol
             ▼                                           ▼
   ┌──────────────────────┐                    ┌─────────────────────────┐
   │   Vercel Edge        │                    │   WhatsApp servers      │
   │   (CDN + middleware) │                    │   (Meta)                │
   └─────────┬────────────┘                    └────────────┬────────────┘
             │                                              │
             ▼                                              ▼
   ┌──────────────────────┐                    ┌─────────────────────────┐
   │  Vercel Functions    │                    │  Hostgator VPS (São Paulo)│
   │  - Next.js App       │                    │  ┌──────────────────┐   │
   │  - /api/v1/*         │                    │  │ Nginx 443/TLS    │   │
   │  - 7 Crons           │                    │  └────────┬─────────┘   │
   │  - Webhook handlers  │                    │           ▼             │
   └──┬────┬────┬────┬────┘                    │  ┌──────────────────┐   │
      │    │    │    │                          │  │ WAHA Plus :3000  │   │
      │    │    │    └──── HTTPS ──────────────►│  │ (NOWEB engine)   │   │
      │    │    │                               │  │ N sessões        │   │
      │    │    │                               │  └────────┬─────────┘   │
      │    │    │                               │           │             │
      │    │    │  ◄────── HTTPS webhooks ──────┼───────────┘             │
      │    │    │  (HMAC SHA512)                │  Volume /srv/waha/      │
      │    │    │                               └─────────────────────────┘
      │    │    │
      │    │    └─────────► Upstash Redis (rate limit, cache, idempotency)
      │    │
      │    └──────────────► Vercel AI Gateway ──► Anthropic / OpenAI
      │
      ▼
   ┌──────────────────────────┐
   │  Supabase (sa-east-1)    │
   │  - Postgres + pgvector   │
   │  - Auth (JWT)            │
   │  - Realtime (WS)         │
   │  - Storage (buckets)     │
   │  - Daily backup + PITR   │
   └──────────────────────────┘
             │
             ▼
   ┌──────────────────────────┐
   │  Sentry (errors + perf)  │
   │  Vercel Analytics        │
   └──────────────────────────┘
```

---

## 3. Local Environment Setup

### 3.1 Prerequisites
| Tool | Minimum version | How to install (macOS) |
|---|---|---|
| Node.js | 20.x LTS | `brew install node@20` or `nvm install 20` |
| pnpm | 9.x | `corepack enable && corepack prepare pnpm@latest --activate` |
| Docker Desktop | 4.30+ | https://www.docker.com/products/docker-desktop |
| Supabase CLI | 1,180+ | `brew install supabase/tap/supabase` |
| ngrok | 3.x | `brew install ngrok` (auth-token required) |
| gh CLI | 2.x | `brew install gh` |
| direnv (optional) | 2.x | `brew install direnv` (loads `.envrc` automatically) |
| pre-commit | 3.x | `brew install pre-commit` |
| gitleaks | 8.x | `brew install gitleaks` |

Linux/WSL: equivalents via official `apt` or Docker. Native Windows is not supported for dev (use WSL2).

### 3.2 Clone + install + .env.local
```bash
git clone git@github.com:deskcomm/deskcommcrm.git
cd deskcommcrm
pnpm install                  # instala root + workspaces (app, mcp futuro)
cp .env.example .env.local    # template versionado; .env.local é gitignored
```

`.env.local` minimum to climb local (exhaustive list in §7.1):
```bash
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=...    # printado por `supabase start`
SUPABASE_SERVICE_ROLE_KEY=...        # idem
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres

WAHA_BASE_URL=http://localhost:3001
WAHA_API_KEY_PLAINTEXT=local-dev-key-change-me
WAHA_WEBHOOK_SECRET=local-dev-secret-32-bytes-min

UPSTASH_REDIS_REST_URL=...           # Upstash dev DB free tier
UPSTASH_REDIS_REST_TOKEN=...

AI_GATEWAY_API_KEY=...               # opcional; sem isso usa MOCK_AI=true
MOCK_AI=true                         # IA local responde com fixtures determinísticas

SENTRY_DSN=                          # vazio em dev; só ativa em staging+
NEXT_PUBLIC_SENTRY_DSN=

# Encryption keys (geradas com `openssl rand -hex 32`)
ENCRYPTION_KEY_CPF=...
ENCRYPTION_KEY_OAUTH=...
ENCRYPTION_KEY_WAHA_BYO=...

NUVEMSHOP_CLIENT_ID=...              # app de teste no dashboard Nuvemshop
NUVEMSHOP_CLIENT_SECRET=...
NUVEMSHOP_WEBHOOK_HMAC_SECRET=...

NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_APP_DOMAIN=localhost:3000
```

### 3.3 Supabase local via CLI
```bash
supabase init                        # 1ª vez apenas (cria supabase/config.toml)
supabase start                       # sobe Postgres + Auth + Storage + Studio em Docker
supabase db reset                    # aplica todas migrations + seed.sql
supabase status                      # imprime URLs e keys pra .env.local
```

`supabase/config.toml` ajustes principais:
```toml
[db]
major_version = 15

[db.extensions]
enabled = ["pgcrypto", "pgvector", "uuid-ossp", "pg_cron", "pg_stat_statements"]

[realtime]
enabled = true

[storage]
enabled = true
file_size_limit = "50MiB"

[auth]
enabled = true
site_url = "http://localhost:3000"
additional_redirect_urls = ["http://localhost:3000/auth/callback"]

[auth.mfa]
max_enrolled_factors = 10

[auth.mfa.totp]
enroll_enabled = true
verify_enabled = true
```

Migrations are at `supabase/migrations/YYYYMMDDHHMMSS_*.sql`. Seed at `supabase/seed.sql` creates 1 organization, 1 user `dev@deskcomm.local`, 1 default pipeline.

### 3.4 WAHA via docker-compose

`docker-compose.dev.yml` (versionado):
```yaml
services:
  waha:
    image: devlikeapro/waha-plus:latest
    container_name: deskcomm-waha-dev
    restart: unless-stopped
    ports:
      - "3001:3000"
    environment:
      WAHA_API_KEY: ${WAHA_API_KEY_HASH}        # SHA512 hex do plaintext
      WAHA_LOG_LEVEL: info
      WAHA_LOG_FORMAT: JSON
      WAHA_PRINT_QR: "false"
      WAHA_DASHBOARD_ENABLED: "true"
      WAHA_DASHBOARD_USERNAME: dev
      WAHA_DASHBOARD_PASSWORD: dev
      # Engine default
      WHATSAPP_DEFAULT_ENGINE: NOWEB
      # Webhook global (override per-session quando criar sessão)
      WHATSAPP_HOOK_URL: ${NGROK_URL}/api/webhooks/waha
      WHATSAPP_HOOK_EVENTS: "message.any,session.status,message.ack,call.received"
      # Storage local em dev
      WAHA_FILES_FOLDER: /app/.media
      WAHA_FILES_LIFETIME: "0"                  # nunca deleta em dev
    volumes:
      - waha_sessions:/app/.sessions
      - waha_media:/app/.media

volumes:
  waha_sessions:
  waha_media:
```

Comandos comuns:
```bash
# Gerar hash pro WAHA_API_KEY (plaintext "local-dev-key-change-me")
echo -n "local-dev-key-change-me" | shasum -a 512 | awk '{print $1}'
export WAHA_API_KEY_HASH=<resultado>

docker compose -f docker-compose.dev.yml up -d
docker compose logs -f waha
docker compose down                  # mantém volumes
docker compose down -v               # apaga volumes (logout total das sessões)
```

### 3.5 ngrok pra expor webhook em dev
WAHA needs to send webhook to public URL even in dev. Standard solution:
```bash
ngrok config add-authtoken <token>
ngrok http 3000 --domain=deskcomm-dev.ngrok.dev   # plano pago dá domínio fixo
```

Fixed domain is important because changing webhook URL every `ngrok` reconnects = reconfigure all WAHA sessions. Without a fixed domain, use the `scripts/dev/update-waha-webhook.sh` script that takes the current URL and updates WAHA via API.

For Nuvemshop in dev: create test app on dashboard Nuvemshop pointing webhook to ngrok URL.

---

## 4. Supabase Configuration

### 4.1 Minimum Pro project for production
- **Plan:** Pro $25/month
- **Compute:** start `Small` ($0), upgrade to `Medium` ($60/month) when p95 DB >100ms or connections saturate
- **Disk:** initial 8GB; auto-scale enabled (up to 100GB without touch ops)
- **Connection pooling:** Supavisor `transaction mode` (porta 6543) pro app Vercel; `session mode` (porta 5432) pra migrations e MCP server
- **PITR:** optional ($100/month). MVP: daily backup is enough. Activate when first tenant reaches >R$50k/month transaction
- **Network restrictions:** allowlist of egress IP of Vercel (public list) + IPs of the dev team. WAHA VPS DOES NOT need direct access to Supabase (all communication goes through Vercel)
- **SSL enforce:** yes (default). `?sslmode=require` in every connection string
- **JWT secret:** rotated **only** at project creation. Scheduled rotation requires revocation of all active sessions (runbook §11.4)

### 4.2 Required Extensions

```sql
-- supabase/migrations/00000000000001_extensions.sql
create extension if not exists pgcrypto       with schema extensions;
create extension if not exists "uuid-ossp"    with schema extensions;
create extension if not exists vector         with schema extensions;  -- pgvector
create extension if not exists pg_cron        with schema extensions;
create extension if not exists pg_stat_statements;
create extension if not exists pg_trgm        with schema extensions;  -- search
create extension if not exists btree_gin      with schema extensions;  -- tags index
```

`pgcrypto` is critical: used for `encrypt(cpf, key)` in column-level encryption of CPF (PRD-02). `pgvector` for RAG (PRD-05). `pg_cron` for light jobs within the DB (cleaning `event_log` >90d). `pg_stat_statements` to detect slow queries in production (§9.4).

### 4.3 Auth providers config
| Provider | MVP | Notas |
|---|---|---|
| Email + Password | yes | Mandatory email confirmation; website URL pointing to the app |
| MagicLink | yes | Default for new signup |
| OAuth Google | yes | Optional; useful for BPO agents without creating an extra password |
| OAuth GitHub | no | No SME use case |
| Phone OTP | no | SMS Brazil cost + abuse; enters Phase 2 if required |
| MFA TOTP | **forced** for `admin` and `super-admin` | Configured in the first session; recovery codes generated |

Configuration via Supabase Dashboard or `supabase/config.toml`:
```toml
[auth]
site_url = "https://<dominio-da-sua-instalacao>"
additional_redirect_urls = [
  "https://<dominio-da-sua-instalacao>/auth/callback",
]
jwt_expiry = 3600                          # 1h, refresh token rotation ativa
refresh_token_rotation_enabled = true
refresh_token_reuse_interval = 10          # segundos

[auth.email]
enable_signup = false                      # signup só via convite no MVP
double_confirm_changes = true
enable_confirmations = true
```

JWT custom claims: hook Postgres `auth.jwt_custom_claims` injeta `tenant_ids` (array) e `is_platform_admin` (bool) lendo de `user_organizations` + `platform_admins`.

### 4.4 Storage buckets

| Bucket | Private? | Max size | Retention | Usage |
|---|---|---|---|---|
| `whatsapp-media` | yes | 50MB | 365d (config per tenant) | Inbound/outbound media WhatsApp |
| `lgpd-exports` | yes | 100MB | 30d (auto-delete) | Exports generated for `data_request` |
| `tenant-assets` | yes | 10MB | no limit | Tenant logo, store policy PDFs (RAG ingestion) |
| `rag-uploads` | yes | 50MB | 7d (after processing) | Staging PDFs/docs before embedding |

RLS policies per bucket:
```sql
-- whatsapp-media: leitura via signed URL apenas; insert via service_role
create policy "wa_media_read_signed_only"
  on storage.objects for select
  using (false);                            -- nunca direto

create policy "wa_media_service_role_insert"
  on storage.objects for insert
  to service_role
  with check (bucket_id = 'whatsapp-media');

-- lgpd-exports: cliente só baixa o seu próprio export via signed URL gerada por endpoint LGPD
```

Signed URL Default TTL: 5 minutes for media WhatsApp (inline in UI), 1 hour for exports LGPD.

### 4.5 Realtime publications

Tables with `postgres_changes` activated:
- `messages` (filter `organization_id=eq.{tenantId}`)
- `conversations` (filter idem)
- `crm_leads` (filter idem)
- `crm_lead_activities` (filter idem)
- `channel_sessions` (filter idem)
- `event_log` (filter idem) — workers consomem aqui

**Unpublished** tables (use polling/cron):
- `api_audit_log` (high volume, no realtime UI case)
- `webhook_deliveries` (idem)
- `embeddings` (RAG; consulta sob demanda)
- `messages_archive` (cold storage)

Configuration via SQL:
```sql
alter publication supabase_realtime add table messages;
alter publication supabase_realtime add table conversations;
-- ... etc
```

Channels broadcast (not postgres_changes, but custom events): `agent-presence:{tenantId}`, `typing:{conversationId}`. RLS authorization configured via `realtime.broadcast_changes()` reading `fn_user_org_ids()`.

### 4.6 Backups
- **Daily backup** of Supabase Pro (automatic, 7 day retention). Accessible via Dashboard.
- **Additional:** daily cron Vercel at 03:00 BRT executes `pg_dump --schema-only` + dump of critical tables (`organizations`, `pipelines`, `stages`, `crm_leads`) and sends it to the external S3 bucket (Wasabi/Cloudflare R2 — $5/month). Retention 30 days.
- **Restore drill** quarterly: restore week's backup in Supabase staging project. Validate (a) row count of the 5 core tables, (b) audit log last month, (c) signed URL of a medium.
- **PITR:** optional. Activate when RPO <24h becomes a customer requirement.
- **WAHA sessions:** snapshot semanal do volume `/srv/waha/sessions/` pra Wasabi (cron systemd no VPS, §6.5).

---

## 5. Vercel Configuration

### 5.1 vercel.ts — deleted 2026-09-17 (hosted phase record)

> **Deleted on 2026-09-17.** The `vercel.ts` of this subsection left the root of the repository, and with
> ele the lock that forced every new cron route to be registered in it: the product is self-host and
> the one who beats the routes is the `crond` of the service `scheduler` (`docker/scheduler/entrypoint.sh`, the source
> only from §5.3). The block below is a record of the phase in which a PaaS hosted the CRM —
> do not recreate the file from it.

`vercel.ts` na raiz do projeto (Next.js 15+ suporta config tipada):
```typescript
import type { VercelConfig } from "@vercel/types";

const config: VercelConfig = {
  buildCommand: "pnpm turbo run build --filter=app",
  installCommand: "pnpm install --frozen-lockfile",
  framework: "nextjs",
  regions: ["gru1"],                       // São Paulo primário
  functions: {
    "app/api/webhooks/waha/[sessionId]/route.ts": {
      maxDuration: 30,                     // webhook precisa responder rápido
      memory: 1024,
    },
    "app/api/webhooks/nuvemshop/[event]/route.ts": {
      maxDuration: 30,
      memory: 1024,
    },
    "app/api/v1/lgpd/data-request/route.ts": {
      maxDuration: 300,                    // export pode demorar
      memory: 3008,
    },
    "app/api/cron/**/route.ts": {
      maxDuration: 300,
      memory: 1024,
    },
  },
  crons: [
    { path: "/api/cron/recover-stuck-messages", schedule: "*/5 * * * *" },
    { path: "/api/cron/sync-waha-sessions",      schedule: "*/2 * * * *" },
    { path: "/api/cron/process-pending-webhooks", schedule: "*/1 * * * *" },
    { path: "/api/cron/lgpd-sla-warning",         schedule: "0 9 * * *" },
    { path: "/api/cron/event-log-cleanup",        schedule: "0 3 * * *" },
    { path: "/api/cron/nuvemshop-sync-incremental", schedule: "*/15 * * * *" },
    { path: "/api/cron/audit-log-archive",         schedule: "0 4 * * 0" },
  ],
  headers: [
    {
      source: "/api/(.*)",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
      ],
    },
  ],
  rewrites: [
    { source: "/admin/:path*", destination: "/admin/:path*" },
  ],
};

export default config;
```

### 5.2 Env vars production vs preview

Strategy:
- **Production:** vars setadas no Dashboard Vercel scope `Production` apenas. Encryption keys reais. Tokens Nuvemshop reais.
- **Preview:** variables set in scope `Preview` pointing to the shared Supabase project `deskcomm-preview`, mock or staging WAHA, AI Gateway with `MOCK_AI=true` by default.
- **Development (Vercel CLI):** `vercel env pull .env.local` pulls Preview variables to run locally with remote infrastructure when needed.

Variables NEVER committed: everything matching `*_KEY`, `*_SECRET`, `*_TOKEN`, `DATABASE_URL`, `*_DSN`. Pre-commit gitleaks blocks them (§7.5).

### 5.3 Crons — the current list does not live in this document

The source is one: `docker/scheduler/entrypoint.sh` — the crontab of the compose service `scheduler`, which is the one that handles the routes on the self-host. `tests/unit/cron-routes-scheduled.test.ts` checks this list against the `app/api/v1/cron/` directory in both directions: disapproves cron route without scheduling and scheduling pointing to route that does not exist. To see today's list:

```bash
grep -oE 'api/v1/cron/[a-z0-9-]+' docker/scheduler/entrypoint.sh | sort -u
```

Every cron route accepts `Authorization: Bearer <segredo>`, checked against `INTERNAL_CRON_SECRET` and
`INTERNAL_SECRET` — whichever of the two is filled in will do. Some of them use the helper
`autorizaCron()` (`lib/auth/cron-auth.ts`), which also accepts `x-cron-secret`; to see which ones,
`grep -rl autorizaCron app/api/v1/cron/`. In production, if there is `CRON_SECRET` in the environment, `lib/env.ts` copies it to
`INTERNAL_CRON_SECRET` — **not** for `INTERNAL_SECRET`, which is never overwritten; It's in the first two
which debugs a cron 403.

Each cron handler:
1. Validates the above header before any work — anyone passing `autorizaCron()` fails closed when no secrets are configured.
2. Loga `event_log` row `cron.{name}.started` at the beginning and `cron.{name}.completed` at the end, with `metadata.duration_ms` and `metadata.rows_processed`.
3. If failed: Sentry capture + `cron.{name}.failed` at event_log + return 500.

### 5.4 AI Gateway integration

Setup via Vercel Marketplace → AI Gateway. After installation, env var `AI_GATEWAY_API_KEY` injected automatically.

UNIQUE wrapper on `lib/ai/client.ts`:
```typescript
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

export const aiGateway = createOpenAICompatible({
  baseURL: "https://gateway.ai.vercel.app/v1",
  apiKey: process.env.AI_GATEWAY_API_KEY!,
  headers: () => ({
    "x-tenant-id": currentTenantId(),       // injeta pra observability per-tenant
  }),
});

// Modelos como STRINGS — nunca importar SDKs diretos.
export const MODELS = {
  ATTENDANCE: "anthropic/claude-sonnet-4-6",
  SENTIMENT:  "anthropic/claude-haiku-4-5",
  EMBEDDING:  "openai/text-embedding-3-small",
  FALLBACK:   "openai/gpt-4o-mini",
} as const;
```

Config in the Gateway dashboard:
- **Failover policy:** primary `anthropic`, on 5xx or a 30s timeout → `openai/gpt-4o-mini` (ATTENDANCE/SENTIMENT models only; embeddings remain on OpenAI).
- **Zero data retention:** ativado nos 2 provedores.
- **Budget alerts:** $300/month per tenant Slack alert; $500/month cuts requests with 503.
- **Prompt caching:** enabled for Anthropic (bot system prompt per tenant is stable; gain 50–70% in token cost).

### 5.5 Edge config
Not used in MVP. Rate limit is at Upstash, feature flags are at `tenant_settings.feature_flags` (JSONB). Edge Config comes in if you need cross-tenant global killswitch <50ms.

---

## 6. WAHA Plus Configuration

### 6.1 docker-compose.yml complete (VPS production)

`/srv/deskcomm/docker-compose.yml`:
```yaml
services:
  waha:
    image: devlikeapro/waha-plus:latest
    container_name: deskcomm-waha
    restart: always
    networks:
      - waha-net
    expose:
      - "3000"                            # apenas interno; Nginx proxa
    environment:
      WAHA_API_KEY: ${WAHA_API_KEY_HASH}
      WAHA_LOG_LEVEL: info
      WAHA_LOG_FORMAT: JSON
      WAHA_PRINT_QR: "false"
      WAHA_DASHBOARD_ENABLED: "false"     # desabilita em prod
      WAHA_SWAGGER_ENABLED: "false"
      WHATSAPP_DEFAULT_ENGINE: NOWEB
      WHATSAPP_HOOK_URL: https://<dominio-da-sua-instalacao>/api/webhooks/waha
      WHATSAPP_HOOK_EVENTS: "message.any,session.status,message.ack,call.received,group.v2.join,group.v2.leave"
      WHATSAPP_HOOK_HMAC_ALGORITHM: SHA512
      WHATSAPP_HOOK_HMAC_KEY: ${WAHA_WEBHOOK_HMAC_KEY}
      WAHA_FILES_FOLDER: /app/.media
      WAHA_FILES_LIFETIME: "604800"       # 7 dias; após isso WAHA limpa
      WAHA_MEDIA_STORAGE: "S3"
      WAHA_S3_REGION: ${SUPABASE_S3_REGION}
      WAHA_S3_BUCKET: whatsapp-media
      WAHA_S3_ACCESS_KEY_ID: ${SUPABASE_S3_ACCESS_KEY}
      WAHA_S3_SECRET_ACCESS_KEY: ${SUPABASE_S3_SECRET_KEY}
      WAHA_S3_ENDPOINT: ${SUPABASE_S3_ENDPOINT}
      WAHA_S3_FORCE_PATH_STYLE: "true"
      # Worker concurrency (NOWEB)
      WHATSAPP_RESTART_ALL_SESSIONS: "false"
      WAHA_WORKERS: "4"
    volumes:
      - waha_sessions:/app/.sessions
      - waha_media_cache:/app/.media
      - /etc/timezone:/etc/timezone:ro
      - /etc/localtime:/etc/localtime:ro
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:3000/api/server/status"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 60s
    deploy:
      resources:
        limits:
          memory: 3G
          cpus: "2.5"

  nginx:
    image: nginx:alpine
    container_name: deskcomm-nginx
    restart: always
    networks:
      - waha-net
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./nginx/conf.d:/etc/nginx/conf.d:ro
      - ./nginx/snippets:/etc/nginx/snippets:ro
      - /etc/letsencrypt:/etc/letsencrypt:ro
      - certbot_webroot:/var/www/certbot:ro
      - nginx_logs:/var/log/nginx
    depends_on:
      - waha

  certbot:
    image: certbot/certbot:latest
    container_name: deskcomm-certbot
    volumes:
      - /etc/letsencrypt:/etc/letsencrypt
      - certbot_webroot:/var/www/certbot
    entrypoint: |
      sh -c 'trap exit TERM;
      while :; do
        certbot renew --webroot -w /var/www/certbot --quiet;
        sleep 12h & wait $${!};
      done'

networks:
  waha-net:
    driver: bridge

volumes:
  waha_sessions:
    driver: local
    driver_opts:
      type: none
      o: bind
      device: /srv/waha/sessions
  waha_media_cache:
    driver: local
    driver_opts:
      type: none
      o: bind
      device: /srv/waha/media
  certbot_webroot:
  nginx_logs:
```

`.env` on VPS (mode 0600, owner root):
```bash
WAHA_API_KEY_HASH=<sha512 hex do plaintext>
WAHA_WEBHOOK_HMAC_KEY=<32+ bytes hex>
SUPABASE_S3_ACCESS_KEY=...
SUPABASE_S3_SECRET_KEY=...
SUPABASE_S3_ENDPOINT=https://<project>.supabase.co/storage/v1/s3
SUPABASE_S3_REGION=sa-east-1
```

### 6.2 Volumes (.sessions persistente)
- **`/srv/waha/sessions/`** → critical volume. Each subdir is a session (= 1 number WhatsApp). Loss = all numbers disconnect, attendants need to re-scan QR. Mandatory weekly backup.
- **`/srv/waha/media/`** → local cache before uploading to S3. Can be lost without impact (WAHA redo fetch).
- **Owner:** `root:root`, mode `0700`. WAHA runs as UID 1000 inside the container; UID map via Docker user namespace (optional, complicates permissions — start without).

Backup script `/srv/deskcomm/scripts/backup-sessions.sh`:
```bash
#!/usr/bin/env bash
set -euo pipefail
TS=$(date +%Y%m%d_%H%M%S)
BACKUP_DIR=/srv/waha/backups
mkdir -p "$BACKUP_DIR"
# Pause WAHA briefly pra consistência
docker compose -f /srv/deskcomm/docker-compose.yml stop waha
tar czf "$BACKUP_DIR/sessions-$TS.tar.gz" -C /srv/waha sessions
docker compose -f /srv/deskcomm/docker-compose.yml start waha
# Upload pro Wasabi/R2
aws s3 cp "$BACKUP_DIR/sessions-$TS.tar.gz" \
  "s3://deskcomm-backups/waha-sessions/sessions-$TS.tar.gz" \
  --endpoint-url=https://s3.wasabisys.com
# Limpar locais >7d
find "$BACKUP_DIR" -name 'sessions-*.tar.gz' -mtime +7 -delete
```

Systemd timer `waha-backup.timer` weekly Sunday 04:00 BRT.

### 6.3 Nginx reverse proxy + Let's Encrypt

`nginx/conf.d/waha.conf`:
```nginx
upstream waha_upstream {
    server waha:3000;
    keepalive 32;
}

# HTTP → HTTPS redirect + ACME challenge
server {
    listen 80;
    server_name waha.deskcomm.com.br;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }
    location / {
        return 301 https://$host$request_uri;
    }
}

server {
    listen 443 ssl http2;
    server_name waha.deskcomm.com.br;

    ssl_certificate     /etc/letsencrypt/live/waha.deskcomm.com.br/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/waha.deskcomm.com.br/privkey.pem;
    include             /etc/nginx/snippets/ssl-hardening.conf;

    # Apenas Vercel egress IPs + IPs do dev team
    include             /etc/nginx/snippets/vercel-allowlist.conf;
    deny all;

    # Limites de body pra mídia
    client_max_body_size 60M;
    client_body_buffer_size 1M;

    # Logs estruturados
    access_log /var/log/nginx/waha-access.log json_combined;
    error_log  /var/log/nginx/waha-error.log warn;

    # Auth Header passthrough
    proxy_set_header X-Api-Key       $http_x_api_key;
    proxy_set_header Host            $host;
    proxy_set_header X-Real-IP       $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;

    # Streaming (mídia, SSE)
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_http_version 1.1;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;

    location / {
        proxy_pass http://waha_upstream;
    }

    # Bloqueia rotas de management que não devem ser públicas
    location ~ ^/(swagger|dashboard) {
        return 404;
    }
}
```

Bootstrap initial certbot (1st time, outside of compose):
```bash
docker run --rm -v /etc/letsencrypt:/etc/letsencrypt -v /var/www/certbot:/var/www/certbot \
  -p 80:80 certbot/certbot certonly --standalone \
  -d waha.deskcomm.com.br --email ops@deskcomm.com.br --agree-tos --no-eff-email
```

### 6.4 Firewall

**Decision:** allowlist only Vercel egress IPs + dev IPs. Path token + HMAC are **logically** enough (defense in depth), but IP allowlist:
1. Reduces bruteforce surface at `/api/server/start` etc.
2. Reduces logging cost (95% less noise).
3. Vercel publishes list of IPs stable egress (https://vercel.com/docs/edge-network/regions). Update via monthly cron pull + reload Nginx.

UFW config:
```bash
ufw default deny incoming
ufw default allow outgoing
ufw allow from <admin-ip> to any port 22 proto tcp
ufw allow 80/tcp                          # ACME challenge
ufw allow 443/tcp                         # HTTPS — Nginx aplica allowlist app-level
ufw enable
```

fail2ban with a filter for Nginx 403/401 (ban IPs that attempt blocked paths).

### 6.5 Session backup
Covered in §6.2. Quarterly check: restore on staging VPS, check which session returns `WORKING` without re-QR.

---

## 7. Secrets Management

### 7.1 Exhaustive list of env vars

| Var | Scope | Type | Rotation | Where is it born |
|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | public | URL | never | Supabase Dashboard |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public | JWT | never (rotation = recreate project) | Supabase Dashboard |
| `SUPABASE_SERVICE_ROLE_KEY` | server | JWT | never | Supabase Dashboard |
| `DATABASE_URL` | server | URI | never | Supabase Dashboard |
| `DIRECT_DATABASE_URL` | server (migrations) | URI | never | Supabase Dashboard (port 5432) |
| `SUPABASE_JWT_SECRET` | server | hex | rotation = blackout | Supabase Dashboard |
| `WAHA_BASE_URL` | server | URL | never | below |
| `WAHA_API_KEY_PLAINTEXT` | server | string | quarterly | generated `openssl rand -hex 32` |
| `WAHA_WEBHOOK_HMAC_KEY` | server | hex | quarterly | generated `openssl rand -hex 32` |
| `UPSTASH_REDIS_REST_URL` | server | URL | never | Upstash Dashboard |
| `UPSTASH_REDIS_REST_TOKEN` | server | string | quarterly | Upstash Dashboard |
| `AI_GATEWAY_API_KEY` | server | string | quarterly | Vercel AI Gateway |
| `SENTRY_DSN` | server | URL | never | Sentry Dashboard |
| `NEXT_PUBLIC_SENTRY_DSN` | public | URL | never | Sentry Dashboard |
| `SENTRY_AUTH_TOKEN` | CI | string | quarterly | Sentry → CLI Auth Tokens |
| `ENCRYPTION_KEY_CPF` | server | hex 32B | annual + on-incident | generated |
| `ENCRYPTION_KEY_OAUTH` | server | hex 32B | annual | generated |
| `ENCRYPTION_KEY_WAHA_BYO` | server | hex 32B | annual | generated |
| `NUVEMSHOP_CLIENT_ID` | server | string | never | Nuvemshop Partner Dashboard |
| `NUVEMSHOP_CLIENT_SECRET` | server | string | when leaked | Nuvemshop Partner Dashboard |
| `NUVEMSHOP_WEBHOOK_HMAC_SECRET` | server | string | when leaked | Nuvemshop Partner Dashboard |
| `CRON_SECRET` | server | hex | quarterly | Vercel auto-gen |
| `INTERNAL_API_TOKEN` | server (MCP phase 2) | string | quarterly | generated |
| `SUPABASE_S3_ACCESS_KEY` | WAHA VPS | string | quarterly | Supabase Storage S3 creds |
| `SUPABASE_S3_SECRET_KEY` | WAHA VPS | string | quarterly | ditto |
| `WASABI_ACCESS_KEY` / `WASABI_SECRET` | WAHA VPS + cron | string | annual | Wasabi |
| `NEXT_PUBLIC_APP_URL` | public | URL | never | below |
| `RESEND_API_KEY` (notifs email) | server | string | quarterly | Resend |
| `SLACK_WEBHOOK_ALERTS_URL` | server | URL | when leaked | Slack admin |
| `PAGERDUTY_INTEGRATION_KEY` | server | string | when leaked | PagerDuty |

### 7.2 Vercel env (production / preview / development)
- **Production:** scope `Production` only. Visible only to team owners.
- **Preview:** scope `Preview`. Points to Supabase/WAHA staging.
- **Development:** empty (devs use `.env.local` themselves pulled from 1Password Family vault).

Never: a production variable in scope `Preview`. CI checks via `vercel env ls --environment=preview` + grep for known prod keys.

### 7.3 Separate encryption keys
3 different keys because rotation is different:
- `ENCRYPTION_KEY_CPF` — column-level encryption of CPF in `contacts` (LGPD). Annual or incident rotation. Re-encrypt in background with dual-read window 30d.
- `ENCRYPTION_KEY_OAUTH` — tokens Nuvemshop (`oauth_credentials.encrypted_access_token`). Annual rotation. Re-encrypt on next refresh OAuth.
- `ENCRYPTION_KEY_WAHA_BYO` — future tenant BYO WAHA feature. Keep it separate so that a leak from one key does not compromise the others.

Implementation: `pgp_sym_encrypt(plaintext, key)` from `pgcrypto`. TS wrapper in `lib/crypto/encrypt.ts` validates that the key comes from env, never hardcoded.

### 7.4 Quarterly rotation
Fixed calendar: 1st business day of Jan/Apr/Jul/Oct.
- Issue tracker template `chore/secrets-rotation-Q{n}` automatically opened via GitHub Actions cron.
- Checklist by var (generate new → update Vercel/Upstash/etc → deploy → invalidate old one after 24h grace period).
- Audit log: `event_log.type='secret.rotated'` with hash of the last 4 chars of the old vs new key (not the key).

### 7.5 .gitleaks pre-commit
`.gitleaks.toml` with Brazil-aware rules (CPF, OAB, etc) + default extends. Pre-commit hook blocks commit if detected. CI also runs `gitleaks detect --source . --redact` in PR.

```yaml
# .pre-commit-config.yaml
repos:
  - repo: https://github.com/gitleaks/gitleaks
    rev: v8.18.0
    hooks:
      - id: gitleaks
  - repo: https://github.com/pre-commit/pre-commit-hooks
    rev: v4.5.0
    hooks:
      - id: detect-private-key
      - id: check-added-large-files
        args: [--maxkb=500]
```

---

## 8. CI/CD

### 8.1 Integration with GitHub
- **There is no PaaS project linked to this repository:** push and PR do not trigger application deployment.
- What the merge at `main` triggers is `.github/workflows/publish-image.yml`, which builds and publishes the images `app`, `worker` and `scheduler` to GHCR; each installation pulls the image onto the server itself.
- Deploy protection: `main` requires PR with green checks. To see which ones are mandatory today:

```bash
gh api repos/<owner>/<repo>/branches/main/protection --jq '.required_status_checks.contexts'
```

### 8.2 Preview deployments

They do not exist in this repository: there is no preview URL per commit, no branch Supabase per PR, nor automatic comment with the link. A PR is validated by CI checks and the local environment — the recipe for a fresh environment is in [`CLAUDE.md`](../../CLAUDE.md), in the Visual QA doctrine. (A fork that connects the hosting project itself returns to preview; this is its configuration, not this repository.)

### 8.3 Update and rollback

Refresh changes the app container. **No skew protection on self-host:** nothing in this repository
forces the client to reload when the image changes, so an already opened tab continues with the old bundle
until the next load — old bundle calling new API remains a release risk here,
not a hypothesis covered by the platform. The rollback is for **image**, not for deploy — go back `APP_IMAGE` (and `WORKER_IMAGE`/`SCHEDULER_IMAGE`) to the previous version at `.env` and upload again; This is what the kit's `agent.sh` does on its own when the new version doesn't go up, rewriting the `.env` so that the lap isn't undone in the next `up -d`. Non-rollback database — every migration is forward-compatible (rule of thumb: never DROP COLUMN in the same PR that adds new use; spread in 2 PRs with 1 release in between).

### 8.4 Migrations runner (Supabase CLI no CI)

`.github/workflows/db-migrations.yml`:
```yaml
name: DB Migrations
on:
  push:
    branches: [main]
    paths: ["supabase/migrations/**"]
  workflow_dispatch:

jobs:
  migrate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: supabase/setup-cli@v1
        with: { version: latest }
      - name: Apply migrations to production
        env:
          SUPABASE_ACCESS_TOKEN: ${{ secrets.SUPABASE_ACCESS_TOKEN }}
          SUPABASE_DB_PASSWORD: ${{ secrets.SUPABASE_DB_PASSWORD }}
        run: |
          supabase link --project-ref ${{ secrets.SUPABASE_PROJECT_REF }}
          supabase db push --include-all
      - name: Notify Slack on success
        if: success()
        run: curl -X POST -H 'Content-Type: application/json' \
          --data "{\"text\":\"✅ Migrations applied to production: ${{ github.sha }}\"}" \
          ${{ secrets.SLACK_WEBHOOK_ALERTS_URL }}
      - name: Notify Slack on failure
        if: failure()
        run: curl -X POST -H 'Content-Type: application/json' \
          --data "{\"text\":\"🚨 Migration FAILED on production: ${{ github.sha }}\"}" \
          ${{ secrets.SLACK_WEBHOOK_ALERTS_URL }}
```

Fluxo: PR adds migration → Preview creates branch Supabase + applies → merges into `main` applies in production. Failure aborts deployment Vercel via deployment status check.

CI lint suite (separate): `pnpm typecheck && pnpm lint && pnpm test && pnpm test:rls && pnpm test:e2e`. RLS test mandatory (creates 2 tenants, ensures A doesn't see B).

---

## 9. Observability

### 9.1 Sentry config (with beforeSend for PII sanitization)

`sentry.server.config.ts`:
```typescript
import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.VERCEL_ENV ?? "development",
  release: process.env.VERCEL_GIT_COMMIT_SHA,
  tracesSampleRate: process.env.VERCEL_ENV === "production" ? 0.1 : 1.0,
  profilesSampleRate: 0,                       // desligado MVP
  sendDefaultPii: false,
  beforeSend(event, hint) {
    // 1. Drop em paths de health (noise)
    if (event.request?.url?.includes("/api/v1/health")) return null;

    // 2. Redact CPF, telefone, email, tokens em qualquer string profunda
    const PATTERNS = [
      { re: /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, label: "[CPF_REDACTED]" },
      { re: /\b\+?55\s?\(?\d{2}\)?\s?\d{4,5}-?\d{4}\b/g, label: "[PHONE_REDACTED]" },
      { re: /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, label: "[EMAIL_REDACTED]" },
      { re: /Bearer\s+[A-Za-z0-9._-]+/g, label: "Bearer [TOKEN_REDACTED]" },
      { re: /sk_[A-Za-z0-9]{20,}/g, label: "[SECRET_REDACTED]" },
    ];
    const redact = (s: string) =>
      PATTERNS.reduce((acc, p) => acc.replace(p.re, p.label), s);
    const walk = (obj: any): any => {
      if (typeof obj === "string") return redact(obj);
      if (Array.isArray(obj)) return obj.map(walk);
      if (obj && typeof obj === "object") {
        return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, walk(v)]));
      }
      return obj;
    };
    return walk(event);
  },
  integrations: [
    Sentry.httpIntegration({ breadcrumbs: true }),
    Sentry.postgresIntegration(),
  ],
  ignoreErrors: [
    "AbortError",                              // cancellations não são bug
    "ResizeObserver loop limit exceeded",
  ],
});
```

Useful tags injected via `Sentry.setTag()` in middleware:
- `tenant_id` (organization id; **not** the name — privacy)
- `user_role` (`viewer|agent|manager|admin|platform_admin`)
- `route` (rota Next normalizada)

### 9.2 Structured logs (formato JSON; logger wrapper)

`lib/log/logger.ts`:
```typescript
import pino from "pino";

export const log = pino({
  level: process.env.LOG_LEVEL ?? "info",
  formatters: {
    level: (label) => ({ level: label }),
  },
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "req.headers['x-api-key']",
      "*.password", "*.cpf", "*.phone_number",
      "*.access_token", "*.refresh_token",
    ],
    censor: "[REDACTED]",
  },
  base: {
    service: "deskcomm-app",
    env: process.env.VERCEL_ENV,
    region: process.env.VERCEL_REGION,
    commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
  },
});

// Helpers tipados
export const logEvent = (
  type: string,
  payload: { tenant_id?: string; user_id?: string; [k: string]: unknown },
) => log.info({ event: type, ...payload }, type);
```

Every log call must go through this wrapper. ESLint rule custom `no-console` enforce.

Sample event:
```json
{
  "level":"info","time":"2026-04-28T14:32:11.234Z",
  "service":"deskcomm-app","env":"production","commit":"a1b2c3d",
  "event":"waha.message.received",
  "tenant_id":"3f1e...","conversation_id":"...", "external_id":"...",
  "duration_ms":42,
  "msg":"waha.message.received"
}
```

Log ingestion: Vercel Log Drains → Logflare or Axiom (pending decision — Axiom $25/month 0.5TB; Logflare free tier sufficient for up to 10M events/month). Search and dashboard on this provider; critical alerts go to Sentry+Slack.

### 9.3 Custom metrics

**Without installing Prometheus/Grafana on MVP.** Use:
- **Sentry Metrics** (beta) pra contadores essenciais.
- **Vercel Analytics** pra Web Vitals e edge metrics.
- **AI Gateway dashboard** for tokens/latency/per-tenant cost.
- **Postgres `pg_stat_statements`** pra DB perf, query via SQL ad-hoc + view materializada `dba.slow_queries_top20`.

Custom metrics in Sentry (via SDK):
```typescript
Sentry.metrics.increment("waha.message.received", 1, {
  tags: { tenant_id, direction: "inbound", status: "delivered" },
});
Sentry.metrics.distribution("waha.message.send_latency_ms", duration, {
  tags: { tenant_id },
});
Sentry.metrics.gauge("waha.session.health", session.status === "WORKING" ? 1 : 0, {
  tags: { tenant_id, session_id },
});
```

Canonical list of metrics:
| Name | Type | Tags | Owner |
|---|---|---|---|
| `waha.message.received` | counter | tenant, direction, status | 03 |
| `waha.message.send_latency_ms` | distribution | tenant | 03 |
| `waha.session.health` | gauge | tenant, session_id | 03 |
| `api.request.duration_ms` | distribution | route, method, status | 01 |
| `api.rate_limit.exceeded` | counter | tenant, route | 01 |
| `lgpd.request.received` | counter | tenant, type | 06 |
| `lgpd.request.sla_lag_hours` | gauge | tenant | 06 |
| `ai.token.cost_usd` | distribution | tenant, model, purpose | 05 |
| `nuvemshop.sync.lag_seconds` | gauge | tenant | 06 |
| `event_log.consume_lag_seconds` | gauge | event_type | 01 |

### 9.4 Essential Dashboards

**Sentry Dashboard "DeskcommCRM Oops":**
- Errors per hour by environment
- p50/p95/p99 latency per top-20 endpoint
- Top issues last 7d
- Crash-free sessions

**Vercel Analytics:**
- TTFB, LCP, CLS, INP by country (Brazil only filter)
- Top routes
- Cron success rate

**Axiom/Logflare Dashboard:**
- WAHA inbound/outbound per tenant
- LGPD pending requests
- Events `event_log` by type (24h heatmap)

**Postgres (ad-hoc SQL query, saved in views):**
```sql
create or replace view dba.slow_queries_top20 as
select substring(query, 1, 120) as q, calls, mean_exec_time, total_exec_time
from pg_stat_statements
where query not ilike '%pg_stat_statements%'
order by mean_exec_time desc
limit 20;
```

### 9.5 Health check endpoint `/api/v1/health`

```typescript
// app/api/v1/health/route.ts
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const started = Date.now();
  const checks = await Promise.allSettled([
    checkSupabase(),    // SELECT 1
    checkRedis(),       // PING
    checkWAHA(),        // GET /api/server/status
    checkAIGateway(),   // models list (cached 60s)
  ]);

  const result = {
    status: checks.every(c => c.status === "fulfilled" && c.value.ok) ? "ok" : "degraded",
    checks: {
      supabase: serializeCheck(checks[0]),
      redis:    serializeCheck(checks[1]),
      waha:     serializeCheck(checks[2]),
      ai_gateway: serializeCheck(checks[3]),
    },
    duration_ms: Date.now() - started,
    commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "dev",
    region: process.env.VERCEL_REGION ?? "local",
  };

  return NextResponse.json(result, {
    status: result.status === "ok" ? 200 : 503,
  });
}
```

External UptimeRobot (free tier) pings `/api/v1/health` every 1min. 2 consecutive failures → PagerDuty.

---

## 10. Alertas

| # | Sinal | Threshold | Canal | Severidade | Owner |
|---|---|---|---|---|---|
| A1 | Sentry new issue (unhandled exception in prod) | 1st occurrence | Slack #deskcomm-alerts | warn | dev on-call |
| A2 | Sentry issue volume spike | >50 events/h | Slack + PagerDuty | crit | dev on-call |
| A3 | WAHA session FAILED | any | Slack #deskcomm-ops + email tenant | crit | DevOps |
| A4 | WAHA session STARTING >5min | sustained | Slack #deskcomm-ops | warn | DevOps |
| A5 | LGPD `data_request` SLA D+5 | daily cron | Slack #deskcomm-lgpd + email DPO | warn | LGPD owner |
| A6 | LGPD `data_request` SLA D+6 | daily cron | PagerDuty | crit | LGPD owner |
| A7 | Rate limit Nuvemshop exceeded | >5 429s/min | Slack #deskcomm-ops | warn | dev on-call |
| A8 | Audit log lag (event_log unconsumed) >5min | gauge | Slack | crit | dev on-call |
| A9 | API p95 >300ms (rolling 15min) | sustained 30min | Slack | warn | dev on-call |
| A10 | API p99 >2s | sustained 15min | Slack + PagerDuty | crit | dev on-call |
| A11 | DB query p95 >100ms | sustained 30min | Slack | warn | DBA/DevOps |
| A12 | Realtime lag >500ms | gauge | Slack | warn | dev on-call |
| A13 | Health check `/api/v1/health` failing | 2 consecutive | PagerDuty | crit | on-call rotation |
| A14 | Cron run failed | any | Slack | warn | dev on-call |
| A15 | Cron `recover-stuck-messages` reprocessed >100 msgs | spike | Slack | warn | dev on-call (something stuck upstream) |
| A16 | AI cost per tenant >$300/month | budget alert | Slack + email tenant | warn | finaps |
| A17 | AI cost per tenant >$500/month | budget alert | Slack + automatic cutting | crit | finaps |
| A18 | Disk WAHA VPS >80% | gauge | Slack | warn | DevOps |
| A19 | Sessions WAHA banned (any) | 1 event | PagerDuty + mandatory post-mortem meeting | crit | DevOps + product |
| A20 | Backup daily Supabase failed | dashboard check | Slack | crit | DevOps |

Configuration: Sentry → Slack via native integration. Slack → PagerDuty via Slack workflow. Crons monitor their own alerts by issuing Sentry messages with `level=error`.

---

## 11. Runbooks

> Convention: each runbook has **Symptom → Diagnosis → Action → Verification → Postmortem**. Also saved at `/srv/deskcomm/runbooks/` on VPS for offline access.

### 11.1 Number WAHA banned — exchange flow

**Symptom.** Alert A19 triggered. Session `FAILED`, logs WAHA with error `phone_banned` or `not_authorized`.

**Diagnosis.**
1. Confirm via WAHA internal dashboard (port-forward ssh) or `docker exec deskcomm-waha curl localhost:3000/api/sessions`.
2. Validate that it is not a false positive (network glitch). Try to reconnect via UI: if it fails immediately after QR scan, it's a ban.
3. Search last 7d logs: sent >500 msgs/day? unwarmed campaign? many STOP received?

**Action.**
1. **Immediate (<10min):** dial `channel_sessions.status='banned'` + `is_active=false`. Trigger UI: tenant sees "Number out of operation" banner.
2. **Communication:** email to tenant admin + Slack #deskcomm-ops with root-cause hypothesis.
3. **Replacement:** activate pre-warmed backup number (every tenant must have 2nd number in continuous warm-up). Tenant UI: "Connect backup number" → re-QR in new.
4. **Conversation migration:** new messages go to the new number; history remains linked to the old session (read-only).

**Verification.**
- New session `WORKING` in <30min.
- Next 24h without ban on new number.
- End customer did not notice friction (check via post-conversation NPS).

**Post-mortem.** Mandatory meeting ≤72h. Register at `docs/postmortems/YYYY-MM-DD-tenant-X-ban.md`. Action items review anti-ban thresholds.

### 11.2 STARTING session stuck — docker volume rm

**Symptom.** A4 fires. UI shows infinite spinner after QR scan.

**Diagnosis.**
```bash
ssh ops@waha.deskcomm.com.br
docker logs deskcomm-waha --tail 200 | grep -i "session-{id}"
docker exec deskcomm-waha ls /app/.sessions/{sessionId}
```
Geralmente: file `creds.json` or directory `.sessions/{sessionId}` corrupted (timeout during init).

**Action.**
1. Stop session via WAHA API: `POST /api/sessions/{id}/stop`.
2. Remove directory:
   ```bash
   docker compose stop waha
   rm -rf /srv/waha/sessions/{sessionId}
   docker compose start waha
   ```
3. Re-QR in UI (status returns to `SCAN_QR_CODE`).

**Verification.** `GET /api/sessions/{id}` returns `WORKING` in ≤2min after scan.

### 11.3 Tenant report data_request — manual fallback execution

**Symptom.** A6 triggers D+6 (1 day before SLA). Cron `lgpd-data-request-runner` failed repeatedly.

**Diagnosis.**
1. Sentry: see worker exception.
2. SQL: `select * from lgpd_requests where id='...';` — check `status` and `error_log`.

**Manual action.**
1. Run script `scripts/lgpd/manual-export.ts <request_id>` which:
   - Collects all data from the holder (contacts, conversations, messages, lead_activities, orders).
   - Generates canonical JSON + PDF render via Puppeteer.
   - Goes up to `lgpd-exports` bucket with TTL 7d.
   - Updates `lgpd_requests.status='completed'` + `delivered_at=now()`.
2. Notifies holder via channel informed in the webhook (email).
3. Audit log entry type `lgpd.data_request.manual_fallback` with `metadata.operator_id`.

**Verification.** SLA D+7 does not exceed. Next audit reviews reason for fallback.

### 11.4 Rotation of encryption keys

**When.** Quarterly calendar OR leak detected.

**Procedure (CPF as an example):**
1. Generate new: `NEW_KEY=$(openssl rand -hex 32)`.
2. Add `ENCRYPTION_KEY_CPF_NEW` to Vercel env (Production).
3. Deploy: app starts to do **dual-read** (tries again; if it fails, reads with the old one).
4. Background job `lib/jobs/reencrypt-cpf.ts` loops through `contacts` in 1k batches:
   - Decrypt with old
   - Encrypt with new
   - Update + audit
5. After job completes (ETA per volume): rename env vars (NEW becomes current, old removed).
6. Audit log: `secret.rotated` per tenant.

**Check.** Sample 100 rows: reads CPF correct. Job completed 100% without errors. Old key removed from Vercel + 1Password.

### 11.5 Restore from backup

**Symptom.** Corruption, accidental deletion, doubt about integrity.

**Procedure (full restore Supabase):**
1. **DO NOT restore in direct prod.** Always go through staging.
2. Supabase Dashboard → Project Settings → Backups → "Restore to new project". Wait ~30min.
3. Point staging app to restored project.
4. Validate: row counts, audit log last month, signed media URL.
5. Decision: if OK and restore is necessary in prod, open change-request (RTO target 4h) and:
   - Pause production ("Maintenance 30min" banner).
   - `pg_dump` of the current prod (backup paranoia).
   - Promote restore as new prod or apply selective diff.
6. Audit log: `dr.restore.executed` with `metadata.backup_timestamp`.

**Verification.** Smoke test E2E post-restore (create lead, send message WAHA, make LGPD export dummy).

### 11.6 LGPD ANPD audit trail extraction

**Demand.** Auditor requests evidence of operation X in holder Y.

**Procedure.**
1. Identify holder: `select id from contacts where cpf = pgp_sym_decrypt(...) or email = '...';`
2. Consolidated Query:
   ```sql
   select a.*, u.email as actor_email
   from api_audit_log a
   left join auth.users u on u.id = a.actor_user_id
   where a.target_id::text = ANY(ARRAY[
     <contact_id>, <conversation_ids>, <lead_ids>
   ]) order by a.created_at;
   ```
3. Export as CSV + sign SHA256.
4. Deliver via secure channel (PGP email or portal).
5. Audit log: `lgpd.audit_extraction` records the operation.

**Verification.** Hash checked with auditor. Temporal range covers request.

---

## 12. Performance Targets

| Metric | Target | Alert warn | Crit alert | How to measure |
|---|---|---|---|---|
| p95 API (routes `/api/v1/*` excluding `/lgpd/*` and `/health`) | <300ms | >300ms 30min | >500ms 15min | Vercel Analytics + Sentry |
| p99 API | <2s | >1s 30min | >2s 15min | ditto |
| Webhook handler p99 (WAHA + Nuvemshop) | <2s | >2s | >5s | custom log + Sentry |
| DB query p95 (`pg_stat_statements`) | <100ms | >100ms | >300ms | view `dba.slow_queries_top20` |
| Realtime lag (postgres_changes inbound→client) | <500ms | >500ms | >2s | measurement client injects `client_received_at` |
| TTFB Brazil | <500ms | >800ms | >1.5s | Vercel Web Vitals |
| LCP (UI main service) | <2.5s | >2.5s | >4s | Vercel Web Vitals |
| WAHA send latency (POST → ack) | <1.5s p95 | >2s | >5s | metric custom |
| Cron success rate | 100% | <99% (7d rolling) | <95% | dashboard Vercel |
| Health endpoint uptime | 99.95% | <99.9% | <99% | UptimeRobot |

Error budget: 0.05% / month ≈ 21min downtime tolerated. Exceeded? Freeze of new features, hardening focus.

---

## 13. Disaster Recovery

### 13.1 RPO / RTO targets

| Scenario | RPO | RTO | Strategy |
|---|---|---|---|
| Failed Vercel region (gru1) | 0 | 5min | Auto-failover Vercel to `iad1`; latency increases ~120ms but functional |
| Supabase down (total DB) | 24h (without PITR) / 5min (with PITR) | 4h | Restore daily backup in new project; DNS swap |
| Hostgator VPS down (WAHA) | 7d (weekly snapshot) | 2h | Upload docker-compose on reserve VPS (restic restore + cloud-init); re-QR all sessions NOT affected if sessions restored |
| Upstash Redis down | 0 (critical non-persistent) | 1min | In-memory fallback; rate limit becomes permissive, idempotency becomes best-effort |
| AI Gateway down | 0 | 1min | Automatic failover Anthropic→OpenAI via Gateway; if entire Gateway goes down, "human-only" mode (UI banner) |

### 13.2 Read-only mode when Supabase down

Feature flag `READ_ONLY_MODE` in Edge Config. When activated:
- Frontend shows banner "Maintenance; new messages will be processed soon".
- Webhook receivers WAHA/Nuvemshop persist **raw payload** in Upstash Redis (key TTL 24h) and respond 200 (idempotence via external_id).
- Background queue, when restoring DB, drains Redis in order by `received_at`.
- Message sending blocked (`POST /api/v1/messages` returns 503).

Trigger: manual via super-admin. Auto-trigger off (risk of flap).

### 13.3 Additional fallback strategies
- **WAHA widespread account ban DeskcommCRM (BPO model):** migration plan to official API Meta documented in PRD-03 (Phase 2.5).
- **Nuvemshop webhook deprecation:** adapter pattern + subscribe to release notes feed; contract tests in CI give warning.

---

## 14. Estimated Cost (MVP, 1–3 tenants)

| Item | Plan | Monthly cost | Notes |
|---|---|---|---|
| Vercel Pro | 1 seat | $20 | seats adicionais $20/dev. Frontend + API + crons |
| Supabase Pro | base | $25 | + ~$10 compute upgrade when p95 >100ms |
| Supabase PITR (optional) | addon | $0 (MVP) → $100 | activate when first tenant >R$50k/month |
| VPS Hostgator Turing | monthly | ~R$140 (~$28) | WAHA Plus + Nginx; São Paulo datacenter (low latency for WhatsAppBR) |
| WAHA Plus license | mensal | $30 | https://waha.devlike.pro pricing |
| Upstash Redis | pay-as-you-go | $5–15 | rate limit + idempotency |
| Sentry Team | base | $26 | 50k errors / 100k perf |
| AI Gateway markup (~2%) | variable | included | Vercel Pro |
| Anthropic via Gateway | variable | $50–300/tenant | depends on volume; Sonnet $3/1M in, $15/1M out |
| Wasabi/R2 backup storage | mensal | $5 | <1TB |
| Resend (transactional email) | free tier | $0 | 3k emails/month free |
| UptimeRobot | free tier | $0 | 50 monitors |
| Logflare/Axiom | free tier | $0–25 | choose after 30d use |
| Domain + DNS Cloudflare | annual | ~$1/month | |

**Total fixed infrastructure (without AI):** ~$120–145/month for 1–3 tenants.
**Total with AI (3 active tenants average usage):** ~$270–550/month.
**Total with AI (3 high usage tenants):** $1k+/month — trigger budget alerts.

Minimum viable revenue per tenant (60% margin): R$600–1,000/month. ROI closes in the 2nd tenant.

---

## Anexos

- `scripts/dev/update-waha-webhook.sh` — updates the ngrok URL in local WAHA
- `scripts/lgpd/manual-export.ts` — fallback manual data_request
- `scripts/ops/rotate-encryption-key.ts` — dual-read key rotation runner
- `nginx/snippets/ssl-hardening.conf` — TLS config Mozilla intermediate
- `nginx/snippets/vercel-allowlist.conf` — gerado por cron mensal pull dos IPs Vercel
- `docs/postmortems/` — postmortems directory (1 file per incident A19/A20)
