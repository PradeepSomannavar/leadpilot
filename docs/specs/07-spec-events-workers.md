---
title: "Technical Spec 07 — Event Log + Workers + Crons (transversal)"
parent: 00-prd-master.md
type: spec
scope: transversal
status: draft
version: 1.0.0
owner: arquitetura
created_at: 2026-04-28
related:
  - 01-prd-platform-base.md
  - 02-prd-customer-360.md
  - 03-prd-whatsapp-waha.md
  - 04-prd-pipeline-attendance.md
  - 05-prd-ai-rag-handoff.md
  - 06-prd-nuvemshop-lgpd.md
  - research/reference-synthesis.md
---

# Spec 07 — Event Log + Workers + Crons (transversal)

> This spec defines the **internal bus** of DeskcommCRM: how modules publish events in the database, how workers consume them, which crons run (in the `scheduler` service of `docker-compose.prod.yml`, in the installer's infrastructure), how we handle retries, dead-letter, idempotence and observability. It is **transversal** — all other sub-PRDs (02–06) emit or consume from this bus.

---

## 1. Overview & Principles

### 1.1 Why does it exist

The system is multi-module, with heavy asynchronous side-effects:
- received messages need to trigger AI, sentiment, automations, CRM updates;
- paid orders need to update lead, create tag, register sale;
- requests LGPD need to orchestrate export D+7 and redact D+15;
- external webhooks need retry with backoff;
- RAG reindexing occurs when products change.

Coupling everything into synchronous ServerActions would be fragile: high latency, cascading failures, no retry, no auditing. Coupling into **triggers that do HTTP** is the anti-pattern explicitly prohibited by `reference-synthesis.md` ("trigger does HTTP" → blocks transaction, silent failure, potential deadlock at high load).

The solution adopted:

> **Triggers and ServerActions only write to `event_log` (local transaction). Workers read `event_log` and do the rest outside of the transaction.**

### 1.2 Canonical principles

1. **Trigger NEVER does HTTP.** Trigger can: `INSERT INTO event_log`, `UPDATE` other table, `RAISE NOTICE`. You cannot: `pg_net.http_post`, call Edge Function, talk to external queue.
2. **Event log is the internal bus.** All asynchronous integration between modules goes through `event_log`. We do not create N queue tables per module.
3. **Naming `{entity}.{action}` snake_case.** Always. `lead.stage_changed`, never `LeadStageChanged` or `lead-stage-changed`.
4. **First-class idempotence.** Workers can be invoked N times for the same event; side-effects must be idempotent.
5. **Retry with exponential backoff + DLQ.** Transient failure ≠ permanent failure. After N attempts, it goes to DLQ for human inspection.
6. **Observability mandatory.** Each event has `event_id` correlated to `request_id` (audit_log) and `trace_id` (Sentry).
7. **Idempotent and stateless workers.** Can be killed and restarted at any time without loss.
8. **Pull > Push.** We prefer pull-loop (`FOR UPDATE SKIP LOCKED`) over Realtime for critical paths. Realtime is for UI.

### 1.3 Topologia

```
                         ┌──────────────────────────┐
   ServerAction / RPC ───▶│  event_log (Postgres)   │◀── Trigger SQL
                         └──────────────┬───────────┘
                                        │
                ┌───────────────────────┼────────────────────────┐
                │                       │                        │
        pg_boss queue            Pull-loop workers        Realtime (UI)
        (specialized jobs)       (FOR UPDATE SKIP         (live updates,
                                  LOCKED, batch)           não crítico)
                │                       │
                ▼                       ▼
        Cron / worker                 Side-effects:
        Functions                     - WAHA send
                                      - AI bot
                                      - Webhooks out
                                      - Nuvemshop sync
                                      - LGPD cascade
                                      - RAG reindex
```

---

## 2. SQL schema

### 2.1 Table `event_log`

```sql
create table public.event_log (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,

  event_type      text not null,                 -- ex: "lead.stage_changed"
  entity_kind     text not null,                 -- ex: "lead", "message", "order"
  entity_id       uuid,                          -- nullable (eventos system.* podem não ter)

  payload         jsonb not null default '{}'::jsonb,
  metadata        jsonb not null default '{}'::jsonb,
  -- metadata padrão: { request_id, actor_id, source, trace_id, idempotency_key, schema_version }

  consumed_by     text[] not null default '{}',  -- nomes de workers que já processaram
  attempts        smallint not null default 0,
  last_error      text,
  next_attempt_at timestamptz,                   -- backoff scheduling
  status          text not null default 'pending'
                  check (status in ('pending','processing','done','dead')),

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint event_type_format
    check (event_type ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$')
);

comment on table public.event_log is
  'Bus interno do CRM. Triggers e ServerActions inserem aqui. Workers consomem.';
```

**Design Notes:**
- `consumed_by text[]` instead of join table: events typically have 1–5 consumers; array is cheaper to read/write. If you exceed ~20 consumers per event, refactor to `event_consumption(event_id, worker, consumed_at)`.
- `status` is redundant to `consumed_by` but facilitates DLQ queries (`status = 'dead'`).
- `next_attempt_at` allows scheduling retries without an external job: the worker filters `where next_attempt_at <= now()`.

In drain `lib/event-log/drain.ts`, eligibility (`pending` and missing deadline or
expired) is revalidated in the `UPDATE` that claims the line. Filter only on
batch reading allows another drain to reschedule the event and an old reading
ignore this postponement. Executable regression:
`pnpm test:unit tests/unit/dreno-concorrente-nao-roda-gatilho-em-dobro.test.ts`.

### 2.2 Indexes

```sql
-- 1. Pull principal (workers): pendentes por org, ordem de criação
create index event_log_pending_idx
  on public.event_log (organization_id, created_at)
  where status = 'pending' and (next_attempt_at is null or next_attempt_at <= now());

-- 2. Por tipo de evento (filtro de worker específico)
create index event_log_org_type_idx
  on public.event_log (organization_id, event_type, created_at desc);

-- 3. DLQ inspection
create index event_log_dead_idx
  on public.event_log (organization_id, created_at desc)
  where status = 'dead';

-- 4. Lookup por entidade (debug, audit)
create index event_log_entity_idx
  on public.event_log (entity_kind, entity_id, created_at desc);

-- 5. Consumed_by GIN (raro mas útil pra "quais eventos worker X processou")
create index event_log_consumed_by_gin
  on public.event_log using gin (consumed_by);
```

### 2.3 Partitioning and retention

**Strategy:** partition **monthly by `created_at`** + hot retention of **90 days**.

```sql
-- Tabela mãe partitioned (alternativa: criar desde o início particionada)
-- Para MVP: começamos não-particionado e migramos quando volume > 5M rows.

-- Trigger de retenção: archive worker move > 90d pra cold storage (S3/Storage)
-- e DELETE da tabela quente. Detalhado em §6.9 (audit-archive-worker, mesmo padrão).
```

**Heuristic:** if `count(*) from event_log > 10M` or `pg_total_relation_size > 20GB`, migrate to `partition by range (created_at)` with monthly partition.

### 2.4 RLS

```sql
alter table public.event_log enable row level security;

-- Tenant isolation: usuário só vê eventos da sua org
create policy event_log_select_own_org on public.event_log
  for select using (organization_id = auth.organization_id());

-- INSERT: apenas service role (workers) ou via funções SECURITY DEFINER
-- ServerActions e triggers usam RPC `emit_event(...)` SECURITY DEFINER
revoke insert, update, delete on public.event_log from authenticated, anon;

-- Workers acessam via service_role key (bypass RLS) → ver §4
```

**Canonical emission function:**

```sql
create or replace function public.emit_event(
  p_event_type     text,
  p_entity_kind    text,
  p_entity_id      uuid,
  p_payload        jsonb default '{}'::jsonb,
  p_metadata       jsonb default '{}'::jsonb,
  p_organization_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_id uuid;
  v_event_id uuid;
begin
  v_org_id := coalesce(p_organization_id, auth.organization_id());
  if v_org_id is null then
    raise exception 'emit_event: organization_id obrigatório';
  end if;

  insert into public.event_log
    (organization_id, event_type, entity_kind, entity_id, payload, metadata)
  values
    (v_org_id, p_event_type, p_entity_kind, p_entity_id,
     coalesce(p_payload, '{}'::jsonb),
     coalesce(p_metadata, '{}'::jsonb)
       || jsonb_build_object('emitted_at', extract(epoch from now())))
  returning id into v_event_id;

  return v_event_id;
end $$;
```

---

## 3. Canonical Event Catalog

> **Rules:** every event has `event_type` snake_case `{entity}.{action}`, `entity_kind`, `entity_id` (when applicable), `payload` documented, `schema_version` in metadata. Breaking change → `schema_version++` and support for the old schema for 30 days.

### 3.1 `lead.*`

| event_type | minimum payload | issued by | consumed by |
|---|---|---|---|
| `lead.created` | `{ name, source, owner_id?, pipeline_id, stage_id }` | ServerAction `createLead` | webhook-dispatch, audit |
| `lead.updated` | `{ changes: { field: { from, to } } }` | trigger `lead_updated_emit` | webhook-dispatch, audit |
| `lead.stage_changed` | `{ from_stage_id, to_stage_id, automation_run? }` | trigger | automation engine, webhook, audit |
| `lead.won` | `{ value, won_at, reason? }` | RPC `mark_lead_won` | webhook, automation, analytics |
| `lead.lost` | `{ reason, lost_at }` | RPC `mark_lead_lost` | webhook, automation |
| `lead.assigned` | `{ from_owner_id?, to_owner_id }` | trigger `lead_assigned_emit` | notification, webhook |
| `lead.deleted` | `{ soft: true, deleted_by }` | trigger | webhook, audit |

### 3.2 `lead_activity.*`

| event_type | payload | consumed by |
|---|---|---|
| `lead_activity.recorded` | `{ activity_type, lead_id, content_excerpt }` | analytics-aggregator, webhook |

### 3.3 `contact.*`

| event_type | payload | consumed by |
|---|---|---|
| `contact.created` | `{ phone, name?, source }` | rag-indexer (perfil), webhook |
| `contact.merged` | `{ from_contact_id, into_contact_id, merged_fields }` | rag-indexer, audit, webhook |
| `contact.blocked` | `{ reason: 'stop'\|'manual', actor_id? }` | system.send-blocker, webhook |
| `contact.anonymized` | `{ lgpd_request_id, anonymized_fields }` | webhook, audit |

### 3.4 `message.*`

| event_type | payload | consumed by |
|---|---|---|
| `message.received` | `{ direction:'in', conversation_id, contact_id, body, media_urls?, waha_message_id }` | ai-response, ai-sentiment, automation, webhook |
| `message.sent` | `{ direction:'out', conversation_id, contact_id, channel:'whatsapp', body, message_id }` | webhook, analytics |
| `message.delivered` | `{ message_id, delivered_at }` | analytics, webhook |
| `message.read` | `{ message_id, read_at }` | analytics, webhook |
| `message.failed` | `{ message_id, error_code, error_message, retryable: bool }` | recovery worker, alert, webhook |

### 3.5 `conversation.*`

| event_type | payload | consumed by |
|---|---|---|
| `conversation.opened` | `{ conversation_id, contact_id, channel }` | sla-tracker, webhook |
| `conversation.assigned` | `{ from_user_id?, to_user_id, mode:'manual'\|'round_robin' }` | notification, webhook |
| `conversation.resolved` | `{ resolved_by, resolution_note?, duration_s }` | csat-trigger, analytics, webhook |
| `conversation.reopened` | `{ reopened_by, reason? }` | analytics, webhook |

### 3.6 `ai.*`

| event_type | payload | consumed by |
|---|---|---|
| `ai.responded` | `{ conversation_id, message_id, model, tokens_in, tokens_out, cost_cents, latency_ms }` | budget-tracker, analytics |
| `ai.handoff_triggered` | `{ conversation_id, reason, from:'bot', to_user_id? }` | notification, audit, webhook |
| `ai.sentiment_alert` | `{ conversation_id, sentiment:'angry'\|'frustrated', score }` | notification, webhook |
| `ai.budget_warning` | `{ pct_used, daily_budget_cents, current_cents }` | notification (admin), alert |
| `ai.budget_throttled` | `{ daily_budget_cents, current_cents, throttle_until }` | ai-response-worker (skip), alert |

### 3.7 `nuvemshop.*`

| event_type | payload | consumed by |
|---|---|---|
| `nuvemshop.order_created` | `{ order_id, ns_order_id, contact_id?, total_cents }` | crm-sync, webhook |
| `nuvemshop.order_paid` | `{ order_id, paid_at, amount_cents }` | crm-sync (lead.won?), automation, webhook |
| `nuvemshop.order_cancelled` | `{ order_id, cancelled_at, reason? }` | webhook |
| `nuvemshop.order_fulfilled` | `{ order_id, fulfilled_at, tracking? }` | webhook, csat-trigger |
| `nuvemshop.cart_abandoned` | `{ cart_id, contact_id?, value_cents, abandoned_at }` | automation (recovery), webhook |
| `nuvemshop.customer_redact_received` | `{ ns_customer_id, ns_request_id }` | lgpd-redact-worker |
| `nuvemshop.product_synced` | `{ product_id, action:'created'\|'updated'\|'deleted' }` | rag-indexer, webhook |

### 3.8 `lgpd.*`

| event_type | payload | consumed by |
|---|---|---|
| `lgpd.consent_changed` | `{ contact_id, consent_type, granted, source }` | webhook, audit |
| `lgpd.data_request_received` | `{ request_id, request_type:'access'\|'redact', contact_id, channel }` | lgpd-export or lgpd-redact, audit |
| `lgpd.export_generated` | `{ request_id, export_url_signed, expires_at }` | notification (sends to owner), webhook |
| `lgpd.redact_applied` | `{ request_id, contact_id, scope:'crm_only'\|'crm_and_nuvemshop' }` | webhook, audit |

### 3.9 `system.*`

Infra/runtime events, without entity_id mandatory.

| event_type | payload | consumed by |
|---|---|---|
| `system.contact_blocked_by_stop` | `{ contact_id, keyword:'STOP'\|'SAIR' }` | send-blocker (cache invalidate), audit |
| `system.send_blocked` | `{ contact_id, reason, attempted_message_id? }` | analytics, alert |
| `system.window_24h_expired` | `{ conversation_id, contact_id, expired_at }` | template-suggester, automation |

### 3.10 `webhook.*`

| event_type | payload | consumed by |
|---|---|---|
| `webhook.delivery_failed` | `{ subscription_id, event_id, attempt, error, status_code? }` | webhook-dispatch (retry), alert |
| `webhook.subscription_disabled` | `{ subscription_id, reason:'10_consecutive_failures', last_error }` | notification (admin), audit |

---

## 4. Worker Patterns

Three patterns; use the right one for the right case.

### 4.1 Pull-loop with `FOR UPDATE SKIP LOCKED` (DEFAULT)

**When to use:** all critical workers (messages, AI, webhooks, LGPD). It's the default.

```typescript
// workers/lib/pull-loop.ts
import { createClient } from '@supabase/supabase-js';

type WorkerHandler<T = unknown> = (event: EventRow) => Promise<void>;

export async function runPullLoop(opts: {
  workerName: string;        // ex: 'whatsapp-send-worker'
  eventTypes: string[];      // ex: ['message.queued']
  batchSize?: number;        // default 25
  pollIntervalMs?: number;   // default 1000
  handler: WorkerHandler;
}) {
  const sb = createClient(URL, SERVICE_ROLE);
  const batch = opts.batchSize ?? 25;

  while (!shutdownRequested()) {
    const { data: events, error } = await sb.rpc('claim_events', {
      p_worker: opts.workerName,
      p_event_types: opts.eventTypes,
      p_limit: batch,
    });

    if (error) { reportError(error); await sleep(5000); continue; }
    if (!events?.length) { await sleep(opts.pollIntervalMs ?? 1000); continue; }

    await Promise.allSettled(events.map(async (ev) => {
      try {
        await opts.handler(ev);
        await sb.rpc('ack_event', { p_event_id: ev.id, p_worker: opts.workerName });
      } catch (err) {
        await sb.rpc('nack_event', {
          p_event_id: ev.id, p_worker: opts.workerName,
          p_error: serializeError(err),
        });
        reportError(err, { event_id: ev.id });
      }
    }));
  }
}
```

**RPC `claim_events` (server-side, atomic):**

```sql
create or replace function public.claim_events(
  p_worker text,
  p_event_types text[],
  p_limit int default 25
) returns setof public.event_log
language plpgsql
security definer
as $$
begin
  return query
  with picked as (
    select id from public.event_log
    where status = 'pending'
      and event_type = any(p_event_types)
      and not (p_worker = any(consumed_by))
      and (next_attempt_at is null or next_attempt_at <= now())
    order by created_at
    limit p_limit
    for update skip locked
  )
  update public.event_log e
     set status = 'processing',
         attempts = attempts + 1,
         updated_at = now()
    from picked
   where e.id = picked.id
  returning e.*;
end $$;
```

**RPCs `ack_event` and `nack_event`:** update `consumed_by`, `status`, calculate `next_attempt_at` with backoff (§8).

### 4.2 Realtime consumer (Supabase Realtime)

**When to use:** only for **UI** (live updates of pipeline, conversation, dashboard). NEVER for critical side-effect.

```typescript
// app/(authenticated)/inbox/realtime.ts (client)
const channel = sb.channel('inbox')
  .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'event_log',
        filter: `event_type=eq.message.received` },
      (payload) => updateLocalCache(payload.new))
  .subscribe();
```

**Why not for critics:** Realtime has no ack, no retry, no guarantee of delivery in reconnect. UI can revalidate via React Query; critical worker cannot "miss" event.

### 4.3 LISTEN/NOTIFY

**When to use:** rare. Cases where we want **immediate wakeup** of a worker already running, without waiting for the next poll. Useful for sub-second latency at low volume.

```sql
-- Trigger emite NOTIFY após INSERT em event_log de tipos high-priority
create or replace function notify_high_priority_event() returns trigger as $$
begin
  if NEW.event_type in ('message.received', 'ai.handoff_triggered') then
    perform pg_notify('event_log_high', NEW.id::text);
  end if;
  return NEW;
end $$ language plpgsql;

create trigger event_log_notify_high_priority
  after insert on public.event_log
  for each row execute function notify_high_priority_event();
```

Worker does `LISTEN event_log_high_priority` and uses NOTIFY as **wakeup hint**, but still needs pull-loop as fallback (NOTIFY is not durable).

### 4.4 Decision

| Scenario | Recommended pattern |
|---|---|
| Send WhatsApp, AI bot, webhooks out, LGPD cascade, NS sync | **Pull-loop** |
| UI: inbox live, kanban pipeline live, dashboard | **Realtime** |
| Critical sub-second latency at low frequency | **LISTEN/NOTIFY as wakeup** + pull-loop |
| Anything that needs retry | **Pull-loop** (Realtime not retry) |

---

## 5. Queue / Queue Choice

### 5.1 Trade-off

| Option | Pros | Cons |
|---|---|---|
| **Inngest** | Excellent DX, built-in observability, step-functions | Paid SaaS, vendor lock-in, overhead for MVP |
| **Trigger.dev v3** | Self-hostable, durable, rich SDK | Infra extra (workers Node 24/7), custo |
| **pg_boss** | Postgres-only, zero extra infra, ACID transactions with app data, free | Limited throughput (~10k jobs/s), without native step-functions |
| **BullMQ + Redis** | High throughput, mature ecosystem | Redis extra, outside the transaction Postgres |

### 5.2 Recommendation

> **MVP → pg_boss.** Uses the Postgres we already have, atomic transaction with `event_log` (emit + enqueue in the same TX), zero extra infra, built-in retry/DLQ. Migrate to Inngest if: (a) volume > 100k jobs/day consistently, or (b) we need complex step-functions (saga patterns), or (c) timer-jobs with precise cron > 1min.

### 5.3 Schema pg_boss

`pg_boss` creates its own schema (`pgboss`) with tables `job`, `archive`, `schedule`, `version`. Init via:

```typescript
// workers/lib/queue.ts
import PgBoss from 'pg-boss';
export const boss = new PgBoss({
  connectionString: process.env.SUPABASE_DB_URL,
  schema: 'pgboss',
  retentionDays: 7,
  archiveCompletedAfterSeconds: 60 * 60 * 24,   // 1d
});
await boss.start();
```

**When to use pg_boss vs pure event_log:**
- **event_log:** internal pub/sub bus, fan-out for multiple consumers, audit trail.
- **pg_boss:** specific queues with retry/scheduled (`boss.schedule`, `boss.send`). Useful for "execute this function X exactly once", "retry 3x with backoff 30s".

**Hybrid pattern (recommended):** workers read `event_log` and, when they need to perform retry-aware work, queue at `pg_boss`. Ex: `whatsapp-send-worker` reads `message.queued`, enqueues `boss.send('whatsapp-send', payload)`.

---

## 6. Worker Implementations

> Default: each worker = TS file at `workers/`, and the file header says which path it runs on.
> `workers/agent-worker/main.ts` is the entrypoint of the `worker` service of `docker-compose.prod.yml`
> (is the `CMD` of `Dockerfile.worker`). The `workers/*.handler.ts` are consumers of `event_log`:
> registered to `lib/event-log/register-handlers.ts` and drained by two processes in parallel — the
> own loop `worker` (`lib/event-log/drain-loop.ts`) and the cron `app/api/v1/cron/event-log-drain`,
> in the `app` process. There is also a worker with a dedicated cron route — `workers/storage-cleanup-worker.ts`
> is drained by `app/api/v1/cron/storage-redaction`. Images are published by CI and containers go up in the infrastructure
> quem instala; ver [`docs/doctrine/packaging.md`](../doctrine/packaging.md).

### 6.1 `whatsapp-send-worker`

- **Consumes:** `message.queued` (emitted by ServerAction `sendMessage`).
- **Does:** calls WAHA's `POST /api/sendText`, updates `messages.status='sent'|'failed'`, emits `message.sent` or `message.failed`.
- **Retry:** 8 attempts with backoff (§8). After DLQ, admin alert.
- **Idempotence:** key = `messages.id` (unique). If WAHA returned 200 but worker crashed before marking `sent`, next attempt detects `messages.waha_message_id IS NOT NULL` and skip-only emits it.

### 6.2 `ai-response-worker`

- **Consumes:** `message.received` where `conversation.bot_active = true`.
- **Does:** calls pipeline bot (RAG + LLM), generates response, issues `message.queued` (out) and `ai.responded`. Check budget first (`ai.budget_throttled` → skip).
- **Idempotence:** if `message` already exists with `metadata->>'reply_to' = event.payload.message_id`, skip.

### 6.3 `ai-sentiment-worker`

- **Consumes:** `message.received` (in).
- **Does:** classifies sentiment (inexpensive model: Haiku/local). If `angry|frustrated`, emits `ai.sentiment_alert`. Persists in `messages.sentiment`.
- **Idempotence:** `messages.sentiment IS NOT NULL` → skip.
- **Non-critical:** non-fatal failure, logs `last_error` but does not block other workers.

### 6.4 `nuvemshop-sync-worker`

- **Consumes:** `nuvemshop.product_synced`, `nuvemshop.order_*`, and manual job `nuvemshop.full_resync` (via pg_boss).
- **Does:** initial sync (paginated GET of products/customers/orders) + incremental sync via NS webhook.
- **Idempotence:** upsert by `ns_id`.
- **Rate limit:** respeita NS API (300 req/min). Usa `bottleneck` ou similar.

### 6.5 `lgpd-export-worker`

- **Consumes:** `lgpd.data_request_received` with `request_type='access'`, **scheduled for D+7** (via `next_attempt_at = created_at + interval '7 days'`).
- **Does:** runs export pipeline (signed JSON bundle + media URLs), uploads to Supabase Storage with signed URL 30d, outputs `lgpd.export_generated`.
- **Idempotence:** `lgpd_requests.export_url IS NOT NULL` → skip.

### 6.6 `lgpd-redact-worker`

- **Consumes:** `lgpd.data_request_received` with `request_type='redact'`, **scheduled for D+15**.
- **Does:** anonymization cascade (CRM contact_id → null, messages → keeps with PII removed, orders → keeps financial but anonymizes identification). If Nuvemshop integrated, propagates via NS API. Outputs `lgpd.redact_applied` + `contact.anonymized`.
- **Idempotence:** `contacts.anonymized_at IS NOT NULL` → skip.
- **Critical:** failure here is compliance issue → goes to DLQ after 3 attempts (not 8) and alerts DPO.

### 6.7 `webhook-dispatch-worker`

- **Consumes:** **all** events whose org has `webhook_subscriptions` configured for this `event_type`.
- **Does:** POST with an HMAC SHA-256 signature, `X-Deskcomm-Signature` header, 10s timeout. Success = 2xx.
- **Retry:** backoff (§8). After 8 failures → DLQ. After **10 consecutive failures** in a subscription → `webhook.subscription_disabled` + disables `webhook_subscriptions.enabled = false`.
- **Idempotency:** header `X-Deskcomm-Idempotency-Key = event.id`.

> **Actual state (#1529).** Neither `webhook-dispatch-worker` nor header exists
> `X-Deskcomm-Idempotency-Key`. Sending is the `call_webhook` action of automations
> (`lib/automation/actions/call-webhook.ts`), and the deduplication key is the
> `X-Webhook-Delivery` — stable between retries and on Resend —, alongside
> `X-Webhook-Attempt`, `X-Webhook-Timestamp` e `X-Webhook-Signature`. O
> contract for the recipient is in
> [`docs/integration/webhooks-de-saida.md`](../integracao/webhooks-de-saida.md).

### 6.8 `rag-indexer-worker`

- **Consumes:** `nuvemshop.product_synced`, `contact.created/merged`, `lead.created/updated`, KB-edit events.
- **Does:** chunking + embedding + upsert in `pgvector`. Background, non-critical.
- **Idempotence:** chunk_id deterministic (content hash).

### 6.9 `audit-archive-worker`

- **Wheel:** journal (cron).
- **Does:** move `audit_log` and `event_log` rows with `created_at < now() - interval '90 days'` to Supabase Storage (NDJSON gzip), then `DELETE` of the hot table.
- **Idempotence:** chunks per day (`audit-2026-01-15.ndjson.gz`); If the file already exists, skip it to that day.

---

## 7. Crons

The current list does not live in this document: it lives in `docker/scheduler/entrypoint.sh` — the crontab of the compose service `scheduler`, which is the one that handles the routes in the self-host and is the only scheduling list under gate. `tests/unit/cron-routes-scheduled.test.ts` checks this list against the `app/api/v1/cron/` directory in both directions: disapproves cron route without scheduling and scheduling pointing to route that does not exist. To see today's:

```bash
grep -oE 'api/v1/cron/[a-z0-9-]+' docker/scheduler/entrypoint.sh | sort -u
```

What this command returns are the current crons. **The subsections below are planning, and not all
route named in them exists** — check each name against `ls app/api/v1/cron`. Every cron route accepts `Authorization: Bearer <segredo>`, checked against `INTERNAL_CRON_SECRET` and `INTERNAL_SECRET`; some of them use the helper `autorizaCron()` (`lib/auth/cron-auth.ts`), which also accepts `x-cron-secret` — to see which ones, `grep -rl autorizaCron app/api/v1/cron/`.

> Note: the scheduler's `crond` runs in **UTC** (`TZ=UTC` in `Dockerfile.scheduler`). `0 3 * * *` ≈ 00:00 BRT (UTC-3).

### 7.1 `sync-sessions` (1min)
Checks active WAHA sessions against `whatsapp_sessions` in the DB, synchronizes status (`WORKING`, `STOPPED`, `FAILED`), emits `system.session_changed` when status differs.

### 7.2 `recover-stuck-messages` (1min)
Looks for `messages.status='sending'` with `created_at < now() - interval '2 minutes'`. Reprocesses (re-enqueues in `whatsapp-send-worker` or marks `failed` if attempts are exhausted).

### 7.3 `process-pending-webhooks` (1min)
Wakeup for `webhook-dispatch-worker` (if it is idle). Also processes `next_attempt_at <= now()` webhooks.

### 7.4 `prune-old-media` (daily)
Removes message attachments > 365d (configurable per org), cleans Supabase Storage, updates references.

### 7.5 `oauth-refresh-tokens` (hourly)
Proactive refresh of Nuvemshop tokens / other OAuth integrations that expire in <24h. Failure issues alert.

### 7.6 `daily-budget-reset` (00:00 BRT)
Reset `ai_budget_daily` by org. Issues snapshot of the previous day's usage for analytics.

### 7.7 `health-check-integrations` (15min)
Ping on critical dependencies: WAHA `/api/sessions`, Nuvemshop `/v1/{store}/store`, LLM provider. Faults registered at `integration_health` and alert after 2 consecutive faults.

---

## 8. Dead-Letter Queue & Retry

### 8.1 Backoff exponencial

```typescript
// workers/lib/backoff.ts
const BACKOFF_SECONDS = [30, 60, 120, 300, 600, 1800, 3600, 7200];
//                      30s  1m  2m   5m   10m  30m   1h    2h
export function nextAttemptAt(attempts: number): Date {
  const idx = Math.min(attempts - 1, BACKOFF_SECONDS.length - 1);
  const base = BACKOFF_SECONDS[idx] * 1000;
  const jitter = Math.random() * 0.3 * base; // 0-30% jitter
  return new Date(Date.now() + base + jitter);
}
```

Implementado dentro de `nack_event(...)`:

```sql
create or replace function public.nack_event(
  p_event_id uuid, p_worker text, p_error text
) returns void language plpgsql security definer as $$
declare
  v_attempts smallint;
  v_max_attempts smallint := 8;
  v_backoff interval;
begin
  select attempts into v_attempts from public.event_log where id = p_event_id;

  if v_attempts >= v_max_attempts then
    update public.event_log
       set status = 'dead', last_error = p_error, updated_at = now()
     where id = p_event_id;
  else
    v_backoff := (case v_attempts
      when 1 then '30 seconds' when 2 then '1 minute' when 3 then '2 minutes'
      when 4 then '5 minutes'  when 5 then '10 minutes' when 6 then '30 minutes'
      when 7 then '1 hour'     else '2 hours' end)::interval;
    update public.event_log
       set status = 'pending', last_error = p_error,
           next_attempt_at = now() + v_backoff
                            + (random() * 0.3 * v_backoff),
           updated_at = now()
     where id = p_event_id;
  end if;
end $$;
```

### 8.2 Max attempts → DLQ

Default 8 (`status='dead'`). Critical workers like `lgpd-redact-worker` reduce to 3 (compliance prefers human alert over blind retry).

### 8.3 Auto-disable webhook after 10 consecutive failures

```sql
-- Em webhook_subscriptions:
alter table webhook_subscriptions
  add column consecutive_failures int not null default 0,
  add column enabled boolean not null default true;

-- worker incrementa em falha, zera em sucesso, e quando atinge 10:
update webhook_subscriptions
   set enabled = false, consecutive_failures = 0
 where id = $1;
-- + emit webhook.subscription_disabled
```

### 8.4 Admin UI for reprocessing

Screen `/admin/dlq`:
- Lists `status='dead'` events filtered by `event_type`, `entity_kind`, period.
- "Reprocess" button → `update event_log set status='pending', attempts=0, next_attempt_at=now(), last_error=null, consumed_by = consumed_by - $worker where id = $1`.
- "Discard" button → `delete from event_log where id = $1` (soft? for now hard delete + audit).

---

## 9. Idempotence

### 9.1 Event ID + `consumed_by`

Each event has a unique `id uuid`. Worker checks `not ($worker = any(consumed_by))` on `claim_events`. Guarantees that worker X does not process the same event twice (even if invoked in parallel).

### 9.2 Worker checks first

Before doing side-effect, worker re-validates state via `select ... for update`. Ex: `whatsapp-send-worker` before calling WAHA:

```typescript
const { data: msg } = await sb.from('messages').select('id, status, waha_message_id')
  .eq('id', payload.message_id).single();
if (msg.status === 'sent' || msg.waha_message_id) {
  // já enviado, só re-emit message.sent (idempotente)
  return;
}
```

### 9.3 Idempotence in side-effects

- **DB:** `unique constraint` em `(messages.organization_id, waha_message_id)`, `(orders.organization_id, ns_order_id)`.
- **HTTP outbound (webhooks):** header `X-Deskcomm-Idempotency-Key = event_id`.
  > **Actual state (#1529):** the key is `X-Webhook-Delivery` (uuid v5 of
  > event + rule + action position + rule action list), not the
  > `event_id` — see §6.7 and
  > [`docs/integration/webhooks-de-saida.md`](../integracao/webhooks-de-saida.md).
- **WAHA send:** WAHA accepts `idempotency_key` in `sendText` (if not, use `clientMessageId`).
- **Embeddings:** chunk_id = `sha256(content + version)`; upsert idempotente.

---

## 10. Observability

### 10.1 Custom metrics

Exportar via OpenTelemetry → Sentry / Vercel Observability:

| Metric | Type | Labels | Alert |
|---|---|---|---|
| `event_log.emitted` | counter | `event_type`, `org_id` | — |
| `event_log.consumed` | counter | `event_type`, `worker` | — |
| `event_log.lag_seconds` | gauge | `event_type` | > 60s sustained |
| `event_log.fail_rate` | gauge (5min window) | `worker` | > 5% |
| `event_log.dlq_size` | gauge | `event_type` | > 100 |
| `worker.processing_duration_ms` | histogram | `worker`, `event_type` | p95 > 5s |
| `pg_boss.queue_size` | gauge | `queue` | > 1000 |

Query exemplo (lag):

```sql
select event_type,
       extract(epoch from (now() - min(created_at))) as lag_seconds
  from event_log
 where status = 'pending'
 group by event_type;
```

### 10.2 Sentry breadcrumbs

Each worker, when processing event:

```typescript
Sentry.addBreadcrumb({
  category: 'event_log',
  message: `consume ${event.event_type}`,
  data: { event_id: event.id, attempts: event.attempts, org_id: event.organization_id },
  level: 'info',
});
Sentry.setContext('event', { id: event.id, type: event.event_type });
```

Erros automaticamente carregam contexto do evento.

### 10.3 Audit cross-correlation

Em `audit_log` e `event_log`, ambos carregam `metadata.request_id`. Permite query:

```sql
-- "tudo que aconteceu na request X"
select 'audit' as src, * from audit_log where metadata->>'request_id' = $1
union all
select 'event' as src, * from event_log where metadata->>'request_id' = $1
order by created_at;
```

`trace_id` (Sentry) also propagated in metadata.

---

## 11. Validation Plan

### 11.1 Unit tests

- `emit_event` validates org_id required.
- `emit_event` rejects `event_type` outside the regex.
- `nextAttemptAt(n)` returns correct range for n=1..10.
- Workers idempotent handlers: call 2x with the same event → 1 side-effect.

### 11.2 Integration tests

- Insert 1000 events `message.received`, run 3 workers in parallel, guarantee each event processed by each worker exactly 1x (`consumed_by` consistent, without duplication of side-effects).
- Force error in handler → check backoff and DLQ after 8 attempts.
- Webhook 10 falhas consecutivas → verificar `webhook_subscriptions.enabled = false`.

### 11.3 Load Tests

- 10k events/min sustained for 10min: verify lag < 30s, no loss.
- Kill worker mid-processing: check event returns to `pending` (via `status='processing'` + timeout reaper) or is re-claimed.

### 11.4 Orphan processing reaper

```sql
-- Cron auxiliar: marca como pending eventos 'processing' há > 5min (worker crashou)
update event_log
   set status = 'pending', updated_at = now()
 where status = 'processing'
   and updated_at < now() - interval '5 minutes';
```

### 11.5 Chaos checks

- Drop connection Postgres mid-claim → worker recovers in next loop.
- Latency WAHA 30s → backoff scales correctly.
- pg_boss schema corrupt → worker boot fails loud, alert.

---

## 12. Migrations

Ordem recomendada (sob `supabase/migrations/`):

1. `2026XX01_event_log_table.sql` — tabela, constraint, comments.
2. `2026XX02_event_log_indexes.sql` — all 5 indexes.
3. `2026XX03_event_log_rls.sql` — policies + revokes.
4. `2026XX04_emit_event_function.sql` — RPC `emit_event`.
5. `2026XX05_claim_ack_nack_functions.sql` — RPCs `claim_events`, `ack_event`, `nack_event`.
6. `2026XX06_event_log_notify_trigger.sql` — LISTEN/NOTIFY for high priority.
7. `2026XX07_pgboss_schema.sql` — `create schema pgboss;` + grants (pg_boss creates tables in init runtime).
8. `2026XX08_event_archive_storage_bucket.sql` — bucket Storage `event-archive` private.
9. `2026XX09_webhook_subscriptions_columns.sql` — `consecutive_failures`, `enabled`.
10. `2026XX10_event_log_reaper_cron.sql` — `pg_cron` (if available) or equivalent cron route.

Each migration is **rollback** (`down.sql`) tested on branch Supabase before merging.

---

## Appendix A — Quick Conventions

- **Event_type:** `lower_snake.lower_snake`. Regex: `^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$`.
- **Schema versioning:** `metadata.schema_version` (semver). Change breaking = bump major.
- **Worker name:** kebab-case sufixado `-worker`. Ex: `whatsapp-send-worker`.
- **Cron path:** `/api/cron/{kebab-name}`.
- **DLQ inspection:** `select * from event_log where status='dead' order by created_at desc limit 50;`.
- **Reprocess single:** `update event_log set status='pending', attempts=0, next_attempt_at=now(), last_error=null, consumed_by='{}' where id=$1;`.

## Appendix B — Prohibited anti-patterns

1. ❌ Trigger SQL chamando `pg_net.http_post`.
2. ❌ ServerAction doing critical synchronous HTTP side-effect (no queue/event).
3. ❌ Worker processing without checking `consumed_by`.
4. ❌ Retry without backoff (upstream DDoS).
5. ❌ DLQ without human alert.
6. ❌ Realtime as critical bus (not retry, not durable).
7. ❌ Outbound webhook without HMAC + idempotency-key.
8. ❌ Event_type CamelCase ou kebab.
9. ❌ Worker that silences error with `try { ... } catch { /* ignore */ }`.
10. ❌ Change existing event payload without bump `schema_version`.
