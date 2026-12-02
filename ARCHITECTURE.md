# Architecture — DeskcommCRM

> 1 page view. Depth lives in `docs/specs/` and `docs/stories/epics/MASTER.md`.
> Map of all documentation: [`docs/index.md`](docs/index.md).
> Actual implementation state (what is ready vs. incomplete): [`docs/current-state.md`](docs/current-state.md).

## Camadas

- **App (Next.js 16 App Router)**: UI + Route Handlers in the same repo. Server Components by default, Client where state is needed. Edge middleware at `proxy.ts` (Next 16 renamed `middleware.ts` → `proxy.ts`).
- **DB (Supabase Postgres)**: RLS on every tenant-aware table via `fn_user_org_ids()`. Migrations versioned at `supabase/migrations/`.
- **Auth (Supabase Auth + `@supabase/ssr`)**: cookie SameSite=Strict. Always `getUser()` on the server, never `getSession()`. **MFA TOTP is optional and switched on by the administrator** — two independent policies that add up to (`platform_admins.mfa_required` and `organizations.settings.security.mfa_required`), both with a **not require** default; pure rule in `lib/auth/politica-mfa.ts`. This line said "forced to admin/super-admin", which was the old rule: as `install.sh` creates the owner as platform admin, every self-host installation received a full screen blocker right after onboarding. Registering and proving are different things — those who HAVE a factor always prove it in the session, regardless of the policy.
- **Realtime (Supabase Realtime)**: `postgres_changes` for inbox/kanban; `broadcast` for lightweight signals.
- **Storage (Supabase Storage)**: bucket `whatsapp-media` privado, URLs assinadas.
- **WhatsApp (WAHA Plus / engine NOWEB)**: HMAC-SHA512 webhooks; throttle anti-banimento; STOP detection.
- **Queues (lightweight event sourcing)**: `event_log` table + workers via cron. Postgres triggers NEVER make HTTP calls.
- **Rate limit (Upstash Redis)**: **fixed window counter** (`INCR` + `EXPIRE`) at `lib/ai/dispatcher/rate-limit.ts`, with in-memory fallback when Redis is missing. Whoever calls him today — recount, don't quote: `grep -rln 'checkRateLimit(' app lib --include='*.ts' | grep -v '\.test\.'`. See [`docs/threat-model.md`](docs/threat-model.md) §T1.
- **AI (Vercel AI Gateway)**: Anthropic primary, OpenAI backup for embeddings.
- **Observability (Sentry)**: `beforeSend` PII scrubs (CPF/email/phone) and sensitive headers.

## Multi-tenancy

`organization_id uuid not null` in every tenant-aware table. RLS via helper. Service role bypassa RLS — admin handlers **MUST** filter `organization_id` manually, resolved from a trusted source (cookie/JWT/webhook secret/path token), never from the body.

Detalhes: [`docs/specs/01-spec-platform-base.md`](docs/specs/01-spec-platform-base.md).

## API REST `/api/v1/`

- JSON snake_case. UUID v4. ISO-8601 UTC. Dinheiro `_cents` + `currency`.
- Wrappers `ok()` / `fail()` em `lib/api/wrappers.ts`.
- Auth dual: cookie session (frontend) ou `Authorization: Bearer tok_...` (server-to-server).
- `X-Request-Id` in every response, injected into `proxy.ts` and correlated with the audit log.
- `Idempotency-Key` is the contract for creation POSTs; two routes record their own receipt (`lgpd/requests/[id]/approve` and `admin/tenants`), and the helper `lib/api/idempotency.ts` (reserves the key before the effect, with a 60s window; 24h receipt in `idempotency_keys`) serves the others that have already adopted it, including the creation of schedules, where REST and MCP reach the same handler and the agent runtime derives the key from `sourceJobId` + hash of the validated input. If the process dies between the effect and the receipt, a new run after the reserve expires may still repeat the effect. It **doesn't** cover other creation routes yet. Measure instead of quoting: `grep -rln 'comIdempotencia' app --include='*.ts' | grep -v '\.test\.'`.
- Detalhes: [`docs/specs/01-spec-platform-base.md`](docs/specs/01-spec-platform-base.md) §API.

## Flow of a request

**Tenant authenticated route** (`/api/v1/*`, 166 handlers):

```
request → proxy.ts (X-Request-Id, x-pathname; isPublicPath? → bypass;
                    senão valida sessão Supabase via cookie sb-deskcomm-auth)
        → route handler:
             1. Zod valida o input externo
             2. guard: requireRole() | requirePlatformAdmin() | secret/HMAC
             3. resolveActiveOrg() → organization_id de fonte confiável (nunca do body)
             4. query (RLS pelo client de sessão, ou filtro manual de org com service role)
             5. audit() fire-and-forget se houve mutação
             6. ok(data, meta) | fail(code, message, status)
```

**Non-cookie surfaces:** `/api/v1/cron/*` (Bearer `INTERNAL_CRON_SECRET`, fail-closed),
`/api/mcp` (Bearer `tok_...` contra `api_tokens`),
`/api/v1/webhooks/*` (HMAC + path token). Complete inventory in
[`docs/threat-model.md`](docs/threat-model.md) §1.

**AI agent shift:** inbound WhatsApp → HMAC + idempotence → `event_log` →
worker → `runAgentTurn` (RAG + tools MCP) → guardrails before-send → adapter WAHA →
handoff humano se gatilho. Diagrama: [`docs/architecture/agent-turn.html`](docs/architecture/agent-turn.html).

## Event log + workers

Triggers Postgres emit lines at `event_log`. Workers (cron / Realtime listener) consume and trigger side effects. Idempotence via `unique (organization_id, external_id)` + capture `code === '23505'`.

Workers vivem em `workers/` (`ai-response`, `ai-sentiment`, `rag-indexer`, `media-persist`,
`media-derive`, `lgpd-export`, `lgpd-redact`, `storage-cleanup`, `agent-worker`), drenados
pelos 10 endpoints em `app/api/v1/cron/`. Contrato: [`docs/specs/07-spec-events-workers.md`](docs/specs/07-spec-events-workers.md).

## External integrations

| Service | Usage | Where | Missing ⇒ |
|---|---|---|---|
| **Supabase** | Postgres + Auth + Realtime + Storage | `lib/supabase/{browser,server,admin}.ts` | app does not load (always required) |
| **WAHA Plus** (NOWEB) | WhatsApp: sending, receiving, multi-number sessions | `lib/waha/` | channel unavailable; mandatory in production |
| **Upstash Redis** | rate limit + RAG debounce | `lib/ai/dispatcher/rate-limit.ts`, `lib/ai/rag/debounce.ts` | degrades to memory with `warn` |
| **Vercel AI Gateway** | LLM + embeddings (`@ai-sdk/anthropic\|openai\|google`) | `lib/ai/` | agent does not respond |
| **Nuvemshop** | e-commerce: orders, products, webhooks LGPD | `lib/nuvemshop/` | optional (`NUVEMSHOP_ENABLED`) |
| **Sentry** | erros + performance, `beforeSend` higieniza PII | `sentry.*.config.ts`, `instrumentation*.ts` | opcional |
| **Resend** | transactional email (team invitation) | `lib/email/` | optional — the invitation appears in copy-to-clipboard |
| **MCP** | CRM exposed as tools for agents | `app/api/mcp/`, `lib/mcp/` | — |

## Hardening

- Error boundaries at `app/error.tsx`, `app/app/error.tsx`, `app/(public)/error.tsx`, `app/global-error.tsx` (Sentry capture + eventId visible).
- Customized pages 404/403/500/503 with canonical PT-BR copy.
- Loading skeletons on P0 routes.
- E2E Playwright + axe-core.
- Detalhes: [`docs/stories/epics/EPIC-12-hardening.md`](docs/stories/epics/EPIC-12-hardening.md).

## Where to look in depth

- [`docs/prd/`](docs/prd/) — PRDs (vision, MVP scope, KPIs, base platform, customer 360, WhatsApp, pipeline, IA-RAG, Nuvemshop).
- [`docs/specs/`](docs/specs/) — technical specs with SQL schema and payloads.
- [`docs/business-rules/`](docs/business-rules/) — business rules outside the code.
- [`docs/stories/epics/MASTER.md`](docs/stories/epics/MASTER.md) — execution plan per epic/wave.
- [`CLAUDE.md`](CLAUDE.md) — non-negotiable conventions (multi-tenancy, idempotence, RBAC, LGPD, WAHA, anti-patterns).
- [`AGENTS.md`](AGENTS.md) — portable contract for code agents (any tool).
- [`docs/index.md`](docs/index.md) — index of all documentation.
- [`docs/harness-audit.md`](docs/harness-audit.md) — harness maturity and verification gaps.
- [`docs/threat-model.md`](docs/threat-model.md) — self-host attack surface.
