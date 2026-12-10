# Reference Synthesis — Nichado CRM Class with WhatsApp (WAHA)

**Origin:** `/Users/rafaelmelgaco/Documents/Obsidian Vault/Ecossistema Labs/AutomatikLabs/Treinamentos e Cursos/Aula - CRM Nichado com WhatsApp (WAHA)/`

**Status:** Fully adopted as DeskcommCRM architectural baseline (decision recorded in project memory).

> **The body below is a record, not a state — this file has no date.** It was written when the deploy target was Vercel; Today the CRM is self-hosted on a VPS, and the deploy that counts is at [`docs/runbooks/deploy.md`](../runbooks/deploy.md).

This document extracts only the decisions and patterns from the reference that DeskcommCRM inherits. For literal citations, complete SQL schema and detailed edge cases, consult the original source.

---

## 1. Canonical stack

| Layer | Choose |
|---|---|
| Frontend | Next.js 14+ App Router + TypeScript + Tailwind + shadcn/ui + lucide-icons |
| Backend | Next.js Route Handlers / Server Actions (mesmo repo) |
| DB | Supabase (Postgres gerenciado) |
| Realtime | Supabase Realtime (postgres_changes + broadcast) |
| Auth | Supabase Auth via `@supabase/ssr` (cookie SameSite=Strict) |
| Storage | Supabase Storage (bucket `whatsapp-media` privado, URLs assinadas) |
| WhatsApp | WAHA Plus (multi-tenant); engine NOWEB |
| Hospedagem app | Vercel |
| Hosting WAHA | Railway (MVP) → VPS Hostgator (production) |
| Validation | Zod across input |
| Rate limit | Upstash Redis (sliding window) with an in-memory fallback |
| Cron | Vercel Cron |
| Filas | Inngest / Trigger.dev / pg_boss (a definir) |
| Drag-drop | `@hello-pangea/dnd` |
| MCP server | Node 20+ ESM + `@modelcontextprotocol/sdk` + Express + Zod (projeto separado `/crm-mcp`) |

---

## 2. Architecture

**Style:** monolith Next.js + Supabase + external service only for WAHA. It's not microservices. It's not pure event sourcing — it uses `event_log` + workers (lightweight pub/sub). No CQRS.

```
Frontend (Next.js App Router)
      │ Supabase Realtime
      ▼
Backend (Next.js Route Handlers + Cron)
      │
      ▼
Postgres (Supabase) ── event_log + triggers ──► workers
      ▲
      │ Bearer token
      │
MCP Server (Node ESM, /crm-mcp) ── REST API ──► Postgres
      ▲
      │
WAHA (Docker, 1 instância, N sessões) ── webhooks ──► Backend
```

**Mandatory standards:**
- **Gravitational core**: 5 CRM core tables (pipelines, stages, leads, lead_activities polymorphic, lead_links polymorphic)
- **Event log + workers**: a Postgres trigger NEVER makes HTTP requests. The trigger emits a row in `event_log`; the worker consumes it via Realtime, a pull-loop or LISTEN/NOTIFY
- **Explicit polymorphism**: timeline (`source_module`, `source_id`) and links (`target_kind`, `target_id`, `link_kind`)
- **Idempotence**: `unique (organization_id, external_id)` + capture `code === '23505'`
- **DIRC Doctrine** (Duplicate / Integrate / Reference / Calculate): heuristic before creating any field

---

## 3. Data model (summary)

### 5 core CRM tables
```
crm_pipelines (org → N pipelines)
  └── crm_stages (pipeline → N stages, ordenadas por position)
        └── crm_leads (stage → N leads, ordenados por position_in_stage NUMERIC)
              ├── crm_lead_activities (timeline polimórfica)
              └── crm_lead_links (vínculos polimórficos)
```

### Tables WhatsApp/Chat
```
organizations
└── channel_sessions (1 sessão WAHA = 1 número; webhook_secret por sessão)
    └── contacts (único por org+phone_number)
        └── conversations (thread por contact + channel_session)
            └── messages (idempotente via unique org+external_id)
```

### Critical modeling decisions
- `position_in_stage` is `numeric` (fractional indexing via midpoint) — **do not use `int`**
- `external_id` nullable (outbound message at `sending` does not yet have ID WAHA)
- `type` is text + check constraint, not enum (enum is difficult to extend)
- `tags` is `text[]` + GIN; promotes to the generated column only when it becomes a hot path
- `custom_fields` jsonb with declarative schema in `pipeline.settings.fields` — dynamically built Zod
- `vocabulary` jsonb in `pipeline` allows renaming lead/deal/won/lost by niche

---

## 4. Multi-tenancy via RLS

**Chosen model:** `organization_id uuid not null` in every tenant-aware table + RLS in all. NOT schema-per-tenant.

```sql
create or replace function public.fn_user_org_ids()
returns table(organization_id uuid)
language sql stable security definer set search_path = public as $$
  select organization_id from public.user_organizations where user_id = auth.uid()
$$;

-- Aplicado a TODA tabela tenant-aware:
create policy "tenant_isolation_X_all" on public.<tabela> for all
  using (organization_id in (select organization_id from public.fn_user_org_ids()))
  with check (organization_id in (select organization_id from public.fn_user_org_ids()));
```

**Service role bypasses RLS** — webhook handlers and cron use admin client, and must **manually filter** `organization_id` resolved from a trusted source (cookie, JWT, webhook secret or path token), never from the body.

---

## 5. WAHA (WhatsApp) — critical points

- **Plus mandatory in multi-tenant** (Core only supports 1 session; no webhook retry; no S3 storage)
- **Engine NOWEB** by default (lightest, ~150MB; stable). WEBJS only when you need animated stickers or lists/buttons
- **Auth Plus**: `WAHA_API_KEY` in the env is the SHA512 hex hash; client sends plaintext at `X-Api-Key`
- **HMAC SHA512** in webhooks with `crypto.timingSafeEqual`
- **Rate limit anti-ban**: 1 msg/1.2s + jitter ≤800ms (campaign: 1 msg/5s); warm-up 7-14d; copy spinning; limits 200-500/day on new numbers; window 7am-10pm, avoid Sunday
- **Automatic STOP detection**: was regex `/STOP|PARAR|SAIR|UNSUBSCRIBE/i` in inbound → `is_blocked=true`.
**Exceeded on 2026-08-21** (PR #295): the rule in force is `lib/opt-out/detection.ts` — word
ISOLATED or cessation verb with object of communication. This document records what was
INHERITED from the reference course, so the original line is marked.
- **Media**: goes up to Storage first, passes URL to WAHA (not inline base64)
- **Cron `recover-stuck-messages`**: marks `status='sending'` more than 5 minutes ago as `failed`
- **Multi-device sync**: subscribe `message.any` (not just `message`), handle `fromMe=true` without duplication
- **Groups**: SKIP CRM binding if `chatId.endsWith('@g.us')` (avoids infinite deal); sender is `p.author`, not `p.from`

---

## 6. Canonical REST API

- **Base path** `/api/v1/` (versioning by path)
- **JSON snake_case**, IDs UUID v4, ISO-8601 UTC, dinheiro em `_cents`
- **Cursor pagination by default** (opaque base64 cursor with HMAC to prevent tampering)
- **Dual auth**: session cookie (frontend) OR `Authorization: Bearer tok_...` (server-to-server). API keys NEVER in query strings
- **Idempotency-Key** header in creation POST (TTL 24h)
- **Rate limit**: Upstash Redis sliding window; headers `X-RateLimit-*` + `Retry-After`
- **Wrapper**: `{ data, meta }` successful; `{ error: { code, message, details } }` failed
- **Audit log** dense (`api_audit_log`) on every mutation; fire-and-forget

### Status codes mapeados
200 / 201 / 204 / 400 (malformed body) / 401 / 403 / 404 / 409 (conflicting state) / 422 (Zod failed) / 429 / 500.

### Outbound webhooks
`webhook_subscriptions` + `webhook_deliveries` (queue pending/delivering/success/failed/dead). Exponential backoff 30s→1m→2m→5m→10m→30m→1h (8 attempts). Auto-disable after 10 failures. Payload signed with `X-Webhook-Signature: sha256=<hex>`. Worker dispatcher ALWAYS outside the transaction.

---

## 7. RBAC (4 roles)

| Scroll | Can |
|---|---|
| `viewer` (1) | GET all |
| `agent` (2) | + POST/PATCH on assigned leads/activities. Do not delete |
| `manager` (3) | + DELETE leads. Create/edit pipelines |
| `admin` (4) | All. Create tokens, manage webhooks, see audit |

**Pipeline permission:** start WITHOUT this table; add when real customer ask.

**MFA TOTP forced to admin.** Session timeout 1h with refresh rotation.

---

## 8. MCP server (post-MVP)

- **Separate project** `/crm-mcp/` (Node 20+ ESM)
- **Stack**: `@modelcontextprotocol/sdk` ^1.29 + Express + Zod
- **Two entry points** in the same code: `src/index.ts` (stdio) + `src/index-http.ts` (Streamable HTTP)
- **MCP → REST API → DB**, NEVER direct to the bank. Reuse all validation/RLS/logic
- **Auth Bearer** validated via `GET /api/me` of the REST API; MCP DOES NOT store permanent credentials
- **1 session = 1 McpServer + 1 Transport + 1 AuthContext** (do not share between clients)
- **DNS rebinding protection enabled** + CORS with explicit allowlist
- **Nginx for SSE**: `proxy_buffering off`

### 19 canonical tools
Read: `list_pipelines`, `get_pipeline`, `list_stages`, `list_leads`, `get_lead`, `search_leads`, `list_activities`, `get_lead_metrics`.
Write: `create_lead`, `update_lead`, `move_lead_to_stage`, `delete_lead`, `mark_lead_won`, `mark_lead_lost`, `assign_lead`, `add_activity`, `link_lead_to_resource`, `add_tags` / `remove_tags`, `bulk_update_leads`.

### Resources and Prompts
- Resource `crm://schema` (live snapshot of pipelines/stages/vocabulary/custom_fields/tags) — LLM reads first for grounding
- Prompt `analyze_stuck_leads(days, pipeline_id)` — quick action template

### Tool design principles
- 1 tool = 1 human intent
- Descriptions written for LLM (verb + object + constraints)
- IDs always UUID (LLM alludes names, not UUIDs)
- Idempotent mutations (`add_tags` instead of `set_tags`)
- Compact Outputs (does not return entire row)

---

## 9. Named anti-patterns (prohibited)

1. String that should be FK (e.g. `owner_email text` instead of `owner_user_id uuid`)
2. Duplication without source of truth (snapshot without trigger or comment)
3. Event without consumer (issues and no one listens)
4. FK missing which becomes inference by name (search by string in title)
5. Field synchronized by cron when it should be realtime/trigger
6. jsonb lock-in (UI reads direct path without central schema)
7. Phantom cascade (deleting contact cascade in messages loses history)
8. Polymorphic without standardization (`target_kind` each place records differently)
9. **Trigger does HTTP** (lethal anti-pattern — wait for network within transaction)

---

## 10. Naming convention de eventos (event_log)

`{entity}.{action}` into snake_case. Canonical list:
- `lead.created`, `lead.stage_changed`, `lead.won`, `lead.lost`, `lead.assigned`
- `lead_activity.recorded`
- `message.received`, `message.sent`, `message.failed`
- `contact.created`, `contact.blocked`
- `appointment.scheduled`, `invoice.paid`
- `webhook.delivery_failed`

---

## 11. Gaps to be drawn from DeskcommCRM (not covered by the reference)

1. **Integration Nuvemshop** — OAuth, webhooks `order/created|paid|cancelled|fulfilled|cart_abandoned|customer/redact|customer/data_request`, initial sync, table `orders` linked to `crm_leads`
2. **LGPD webhooks Nuvemshop specific** — pseudonymization vs delete, audit trail, structured export
3. **Sentiment detection + bot→human handoff** — where to run, threshold, timeline marker, resumption policy
4. **Chatbot RAG per tenant** — vector store (pgvector? Supabase Vector?), ingestion (FAQ + policy + catalog Nuvemshop), routing context+RAG
5. **Platform super-admin** — column `is_platform_admin` or separate table; helper RLS returns TRUE for this role; Separate UI (`admin.deskcomm.com`)
6. **AI provider strategy** — Vercel AI Gateway recomendado (model fallback, observability, zero data retention)
7. **E-commerce adapter pattern** — `EcommercePlatformAdapter` interface; Nuvemshop is first impl; VTEX/Shopify becomes pluggable

---

## 12. Legacy implementation order (from checklist `12-checklist-implementacao.md`)

| Phase | Estimated time | Focus |
|---|---|---|
| 0 — Preparation | 1-2h | Next.js scaffold, deps, Supabase setup, .env |
| 1 — DB | 30 min | Run schema.sql + RLS + bucket |
| 2 — WAHA up | 30 min | docker-compose Core + ngrok |
| 3 — WAHA client + session | 1h | Endpoints + UI connection via QR |
| 4 — Webhook handler | 1.5h | HMAC + dispatcher + handlers + media |
| 5 — Realtime frontend | 1h | Hooks Supabase Realtime |
| 6 — UI Chat Live | 2-3h | Layout 3 colunas + composer |
| 7 — Envio de mensagens | 1h | Endpoints + rate limit |
| 8 — Binding CRM | 1.5h | Schemas CRM + sidepanel |
| 9 — Robustez | 1-2h | Crons + audit + Sentry + MFA |
| 10 — Production | 1h | Deploy Vercel + WAHA VPS + Nginx |

**Total WAHA foundation timeline: ~16h focused, 1 week.** CRM-core (REST API + Kanban) and MCP server come in additional phases.
