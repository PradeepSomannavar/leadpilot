---
title: Technical Spec 10 — AI Agents Module (Runtime, Schema, Endpoints)
parent: docs/research/pre-development/ai-agent-framework-deskcomm-whatsapp/09-handoff.md
extends: 05-spec-ai-rag-handoff.md
depends_on: 01-spec-platform-base.md, 03-spec-whatsapp-waha.md, 05-spec-ai-rag-handoff.md, 07-spec-events-workers.md
related: 11-spec-mcp-server-internal.md, 12-spec-ai-agents-ui.md
version: 0.1
status: draft (pre-implementation)
date: 2026-05-05
owner: Rafael Melgaço
---

# Spec 10 — AI Agents Module (Runtime, Schema, Endpoints)

> Layer of **configurable agents per tenant** that process WhatsApp inbound messages using LLM + tools MCP. Extends the existing IA-RAG module (Spec 05): where Spec 05 defines **a single-tenant bot with RAG over KB**, this spec defines **N agents per tenant with tool-calling over MCP internal server** (Spec 11), Save/Publish versioning, configurable triggers, priority, and management UI (Spec 12).
>
> Spec 05 and Spec 10 **coexist**: 05's RAG bot is a specialized form (with KB) of what 10 generalizes. The dispatcher decides which path to activate — if there is a published agent matching the trigger, use Spec 10; otherwise, fallback Spec 05 if `ai_agents.is_default` still points to the legacy bot.

---

## 1. Overview

### 1.1 What changes in relation to Spec 05

| Appearance | Spec 05 (current) | Spec 10 (new) |
|---|---|---|
| Cardinality | 1 default bot per tenant | N agents published per tenant, ranked by `priority` |
| Tools | RAG retrieval (internal) only | Complete MCP catalog selectable by agent (Spec 11) |
| Provider key | Platform (AI Gateway pooled) | Tenant BYO (AES-GCM encrypted tenant key) |
| Versioning | Direct editing (no versioning) | Save (create draft) → Publish (atomic switch) |
| Trigger | Always runs at `message.received` | `trigger_config jsonb` per agent (events + filters) |
| WhatsApp session | Implicit (any session) | Explicit (`channel_session_id` by agent) |
| Multi-provider | String AI Gateway, but single model | Tenant chooses provider+model per agent, with 3 providers (Anthropic, OpenAI, Google) |
| Competition | 1 default | N published per session; dispatcher chooses top-priority match |
| Handoff | Deterministic (G1-G4) + sentiment | Maintains G1-G4 + tool MCP `request_human_handoff` that the agent calls by intent |
| Test mode | Only in production | Inline panel with dry-run and complete trace |

### 1.2 Non-negotiable principles (legacy + new)

Inherited (do not repeat):
- Template strings via AI Gateway (Spec 05 rule §2.1) — **now accepting tenant provider keys via Gateway header injection**
- strict RLS + `organization_id` in every query (T-01 rule)
- Trigger Postgres never does HTTP (Spec 07) — agent runs on `event_log` worker
- Idempotence by `external_id` in inbound (Spec 03)
- Audit mandatory log on sensitive mutations (Spec 01)

New (this module):
- **`ToolLoopAgent` of Vercel AI SDK v6** is the canonical runtime (pre-dev research decision). No Mastra, no LangGraph, no OpenAI Agents SDK.
- **MCP HTTP transport remote** (Spec 11) — no stdio in production.
- **Loop budget is a three-layer defense**: `stepCountIs(max_steps)` + token budget per-run + cost budget per-run + monthly cap per-tenant (already existing in `ai_budget_*`, reuse).
- **Tenant provider key never in a URL/log/breadcrumb** — header only, AES-GCM at rest, decrypt just-in-time.
- **Priority between agents**: dispatcher chooses **1 and only 1** agent per inbound message (`ORDER BY priority DESC, created_at ASC LIMIT 1`). No two agents respond to the same message.

---

## 2. Stack & Decisions

### 2.1 New packages

```json
{
  "ai": "^6",                                  // Vercel AI SDK v6 — ToolLoopAgent
  "@ai-sdk/gateway": "^1",                     // Gateway routing + BYO keys
  "@modelcontextprotocol/sdk": "^1",           // MCP client (Spec 11 server side)
  "@noble/ciphers": "^1"                       // AES-GCM para credentials (já em uso? confirmar)
}
```

No new infrastructure workers — reuse `event_log` + cron Spec 07.

### 2.2 Supported models (curated in table `ai_models`)

| Provider | Model ID | Display | Notas |
|---|---|---|---|
| anthropic | `claude-opus-4-7` | Claude Opus 4.7 | Flagship, complex reasoning |
| anthropic | `claude-sonnet-4-6` | Claude Sonnet 4.6 | **Default recomendado** |
| anthropic | `claude-haiku-4-5` | Claude Haiku 4.5 | Cheap/fast |
| openai | `gpt-5` | GPT-5 | Flagship OpenAI |
| openai | `gpt-5-mini` | GPT-5 Mini | Cheap/fast |
| openai | `gpt-4o` | GPT-4o (legacy) | Compat |
| google | `gemini-2.5-pro` | Gemini 2.5 Pro | Flagship Google |
| google | `gemini-2.5-flash` | Gemini 2.5 Flash | Cheap/fast |
| google | `gemini-3.5-flash-lite` | Gemini 3.5 Flash-Lite | Tools and vision; 1,048,576 input tokens |

The `ai_models` table is populated via seed. UI queries `GET /api/v1/ai/providers/{p}/models` which returns list filtered by `deprecated_at IS NULL`.

### 2.3 Locked decisions (from the research dossier)

- **D1**: Vercel AI SDK v6 directly. No wrapper.
- **D2**: Tenant BYO API keys, encrypted with AES-GCM using a KMS-managed key.
- **D3**: Multi-agent per session, configurable priority, but **1 triggers per message** (top match).
- **D4**: Human handoff via tool MCP `request_human_handoff(reason, urgency)` + deterministic sentinel on `prepareStep` for critical keywords (`/falar com humano|atendente|pessoa real/i`).
- **D5**: Test mode inline (UI Spec 12) with `dry_run=true` — does not send to WAHA, returns trace.
- **D6**: No streaming for WhatsApp (not supported). Internal streaming only for recording steps at `ai_agent_runs`.
- **D7**: Rate limit per-agent (1 reply/conv/5s) + per-tenant (default 60 runs/min, configurable).

---

## 3. SQL Schema (delta over Spec 05)

### 3.1 Estende `ai_agents` (existing)

```sql
-- Adiciona colunas necessárias ao módulo de agentes configuráveis.
alter table public.ai_agents
  add column if not exists published_version_id uuid,
  add column if not exists priority integer not null default 0,
  add column if not exists archived_at timestamptz,
  add column if not exists kind text not null default 'rag_bot'
    check (kind in ('rag_bot', 'mcp_agent'));

-- 'rag_bot' = comportamento Spec 05 (legado). 'mcp_agent' = comportamento Spec 10 (novo).
-- Migration de dados: agents existentes recebem kind='rag_bot', priority=0.

create index if not exists ai_agents_published_idx
  on public.ai_agents (organization_id, priority desc)
  where published_version_id is not null and archived_at is null;
```

**Critical notes**:
- `published_version_id` NULL = agent in paused/draft mode (does not respond to triggers).
- `priority` tie broken by `created_at ASC` in dispatcher.
- `kind='rag_bot'` maintains legacy behavior (Spec 05). New agents created in UI Spec 12 are born with `kind='mcp_agent'`.

### 3.2 New table `ai_agent_versions`

```sql
create table public.ai_agent_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid not null references public.ai_agents(id) on delete cascade,
  version_number integer not null,

  -- Configuração do agente nesta versão
  system_prompt text not null,
  provider text not null check (provider in ('anthropic', 'openai', 'google')),
  model text not null,                           -- ex: 'claude-sonnet-4-6'
  credential_id uuid references public.ai_provider_credentials(id) on delete restrict,

  -- Tools MCP selecionadas (subset do catálogo Spec 11)
  tool_ids text[] not null default '{}',         -- ex: ['crm_search_contacts', 'crm_send_whatsapp_message']

  -- Configuração de gatilho
  trigger_config jsonb not null default jsonb_build_object(
    'events', jsonb_build_array('message'),
    'filters', jsonb_build_object(
      'ignore_groups', true,
      'ignore_self', true,
      'keyword_regex', null,
      'business_hours', null
    ),
    'concurrency', 'one_per_conversation'
  ),

  -- WhatsApp binding
  channel_session_id uuid not null references public.channel_sessions(id) on delete restrict,

  -- Limites operacionais
  max_steps integer not null default 10 check (max_steps between 1 and 25),
  token_budget integer not null default 50000 check (token_budget between 1000 and 500000),
  cost_budget_cents integer not null default 50 check (cost_budget_cents between 1 and 10000),
  history_message_window integer not null default 20,
  history_token_window integer not null default 8000,

  -- Handoff
  handoff_keywords text[] not null default array['falar com humano', 'atendente', 'pessoa real'],
  handoff_tool_enabled boolean not null default true,

  -- Estado
  status text not null default 'draft' check (status in ('draft', 'published', 'superseded', 'archived')),
  published_at timestamptz,
  superseded_at timestamptz,

  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),

  constraint ai_agent_versions_unique_number unique (agent_id, version_number)
);

create index ai_agent_versions_agent_idx on public.ai_agent_versions (agent_id, version_number desc);

alter table public.ai_agent_versions enable row level security;
create policy tenant_isolation_ai_agent_versions_all on public.ai_agent_versions for all
  using (organization_id in (select organization_id from public.fn_user_org_ids()))
  with check (organization_id in (select organization_id from public.fn_user_org_ids()));

create trigger trg_ai_agent_versions_audit
  after insert or update or delete on public.ai_agent_versions
  for each row execute function public.fn_audit_log_row();
```

**Transition rules**:
- `draft` → `published` when calling `:publish` endpoint (atomic with `ai_agents.published_version_id` update)
- Publish version B → previous version A becomes `superseded`, `superseded_at = now()`
- Cannot edit version `published` (creates new version)
- `archived` only via manual DBA (preserves history even after agent deletion — soft delete)

### 3.3 New table `ai_provider_credentials`

```sql
create table public.ai_provider_credentials (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,

  provider text not null check (provider in ('anthropic', 'openai', 'google')),
  label text not null,                           -- "Produção", "Testes", etc

  -- API key cifrada (AES-GCM, chave no `.env` da instalação)
  api_key_encrypted bytea not null,
  api_key_iv bytea not null,                     -- 12 bytes IV
  api_key_tag bytea not null,                    -- 16 bytes auth tag
  api_key_last4 text not null,                   -- '••••abcd' display

  -- Validação
  validated_at timestamptz,
  validation_error text,
  models_available text[],                       -- snapshot de models do provider no save

  is_active boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint ai_provider_credentials_unique unique (organization_id, provider, label)
);

create index ai_provider_credentials_org_provider_idx
  on public.ai_provider_credentials (organization_id, provider)
  where is_active;

alter table public.ai_provider_credentials enable row level security;

-- Policy: SELECT só campos não-secretos via view; write via RPC
create policy tenant_isolation_ai_provider_credentials_select on public.ai_provider_credentials for select
  using (organization_id in (select organization_id from public.fn_user_org_ids()));

create policy tenant_isolation_ai_provider_credentials_modify on public.ai_provider_credentials for all
  using (organization_id in (select organization_id from public.fn_user_org_ids()))
  with check (organization_id in (select organization_id from public.fn_user_org_ids()));

-- View segura para SELECT no app (esconde campos cifrados)
create view public.ai_provider_credentials_safe as
  select id, organization_id, provider, label, api_key_last4,
         validated_at, validation_error, models_available, is_active,
         created_by, created_at, updated_at
  from public.ai_provider_credentials;

create trigger trg_ai_provider_credentials_audit
  after insert or update or delete on public.ai_provider_credentials
  for each row execute function public.fn_audit_log_row();
```

**Regras**:
- API key plaintext **never** returns from DB. Decrypt only at runtime, out-of-band of the query result.
- Audit log captures **events** (created/deleted/validated) without the key value.
- `last4` lets the UI show "•••• abcd" without exposing the key.

### 3.4 New table `ai_agent_runs`

```sql
create table public.ai_agent_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid not null references public.ai_agents(id) on delete restrict,
  agent_version_id uuid not null references public.ai_agent_versions(id) on delete restrict,

  -- Contexto da execução
  conversation_id uuid references public.conversations(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  channel_session_id uuid references public.channel_sessions(id) on delete set null,
  inbound_message_id uuid references public.messages(id) on delete set null,
  outbound_message_id uuid references public.messages(id) on delete set null,

  -- Status
  status text not null default 'pending'
    check (status in ('pending', 'running', 'completed', 'failed', 'aborted', 'handoff')),
  abort_reason text,                             -- ex: 'token_budget_exceeded', 'max_steps_reached'
  error_code text,
  error_message text,

  -- Métricas
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  cost_cents numeric(10, 4) not null default 0,
  latency_ms integer,
  steps_count integer not null default 0,

  -- Trace (para debug/test mode)
  tool_calls jsonb not null default '[]'::jsonb,
  -- shape: [{ step, tool_name, args, result, started_at, ended_at, error? }]

  -- Modo
  is_dry_run boolean not null default false,

  started_at timestamptz not null default now(),
  completed_at timestamptz,

  created_at timestamptz not null default now()
);

-- Concurrency guard: 1 run "running" por conversation (anti-double-reply)
create unique index ai_agent_runs_one_running_per_conv
  on public.ai_agent_runs (conversation_id)
  where status = 'running' and is_dry_run = false;

create index ai_agent_runs_org_started_idx
  on public.ai_agent_runs (organization_id, started_at desc);

create index ai_agent_runs_agent_idx
  on public.ai_agent_runs (agent_id, started_at desc);

create index ai_agent_runs_status_idx
  on public.ai_agent_runs (status, started_at)
  where status in ('pending', 'running');

alter table public.ai_agent_runs enable row level security;
create policy tenant_isolation_ai_agent_runs_all on public.ai_agent_runs for all
  using (organization_id in (select organization_id from public.fn_user_org_ids()))
  with check (organization_id in (select organization_id from public.fn_user_org_ids()));
```

**Notas**:
- Table is **append-mostly**. Update only on `status`, `completed_at`, metrics, `tool_calls`, `error_*`.
- `is_dry_run=true` bypasses idempotence and partial unique index — multiple simultaneous test runs OK.
- `tool_calls` jsonb is the trace shown in UI Spec 12 §4.3.

### 3.5 New table `ai_models` (curated catalog)

```sql
create table public.ai_models (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('anthropic', 'openai', 'google')),
  model_id text not null,                        -- 'claude-sonnet-4-6'
  display_name text not null,                    -- 'Claude Sonnet 4.6'
  description text,
  context_window integer,
  input_price_per_million_cents integer,         -- ex: 300 = $3.00/1M tokens
  output_price_per_million_cents integer,
  supports_tools boolean not null default true,
  is_default_for_provider boolean not null default false,
  deprecated_at timestamptz,
  released_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,

  constraint ai_models_unique unique (provider, model_id)
);

-- Tabela é GLOBAL (não tenant-aware). Acesso público read-only.
alter table public.ai_models enable row level security;
create policy ai_models_read_all on public.ai_models for select using (true);
-- Write apenas via service role (seed/migration).

create unique index ai_models_one_default_per_provider
  on public.ai_models (provider) where is_default_for_provider;
```

Initial seed: see §2.2 above. Quarterly refresh via migration (not cron).

### 3.6 Estende `event_log` (Spec 07)

New `event_type` that the module emits/consumes:

| Event Type | Producer | Consumer | Payload Shape |
|---|---|---|---|
| `ai_agent.dispatch_requested` | webhook WAHA (after insert message inbound) | worker `agent-dispatcher` | `{conversation_id, contact_id, channel_session_id, inbound_message_id, organization_id}` |
| `ai_agent.run_started` | worker `agent-runner` | observability sink | `{run_id, agent_id, version_id, conversation_id}` |
| `ai_agent.run_completed` | worker `agent-runner` | observability sink, billing | `{run_id, status, tokens_in, tokens_out, cost_cents, latency_ms, steps_count}` |
| `ai_agent.handoff_triggered` | runtime (tool or sentinel) | worker pipeline (human assignment) | `{run_id, conversation_id, reason, urgency}` |
| `ai_agent.published` | endpoint `:publish` | audit sink | `{agent_id, version_id, previous_version_id}` |

---

## 4. Endpoints REST

All under `/api/v1/ai/...`, dual auth (session cookie OR bearer), `ok()`/`fail()` wrappers, `X-Request-Id` in every response.

### 4.1 Model catalog

```
GET /api/v1/ai/providers
  → 200 { data: [{ provider: 'anthropic', display_name, models_count }] }

GET /api/v1/ai/providers/:provider/models
  → 200 { data: [{ model_id, display_name, context_window, input_price_per_million_cents, ... }] }
```

Auth: any authenticated role (`viewer+`).

### 4.2 Provider credentials (BYO keys)

```
GET    /api/v1/ai/credentials                    [manager+]
POST   /api/v1/ai/credentials                    [admin]
DELETE /api/v1/ai/credentials/:id                [admin]
POST   /api/v1/ai/credentials/:id:revalidate     [manager+]
```

**POST body**:
```json
{
  "provider": "anthropic",
  "label": "Produção",
  "api_key": "sk-ant-..."  // plaintext, NEVER stored, encrypted on receipt
}
```

**POST side effects**:
1. Validate format (regex per provider)
2. Encrypt AES-GCM, derive `last4`
3. Insert row
4. Async fire-and-forget: ping the provider's `/v1/models` to validate the key
5. Update `validated_at` or `validation_error` in the row
6. Audit log entry `ai_credential.created`

Response returns `*_safe` view (no encrypted fields).

### 4.3 Agentes (CRUD)

```
GET    /api/v1/ai/agents                         [manager+]
POST   /api/v1/ai/agents                         [admin]   (kind='mcp_agent')
GET    /api/v1/ai/agents/:id                     [manager+]
PATCH  /api/v1/ai/agents/:id                     [admin]   (name, description, priority)
DELETE /api/v1/ai/agents/:id                     [admin]   (soft delete: archived_at)
POST   /api/v1/ai/agents/:id:duplicate           [admin]   (cria novo agent com mesmo current draft)
POST   /api/v1/ai/agents/:id:pause               [admin]   (clear published_version_id)
POST   /api/v1/ai/agents/:id:publish             [admin]   body: { version_id }
GET    /api/v1/ai/agents/:id/runs                [manager+] paginated
```

**POST `/api/v1/ai/agents`** body (creates agent + first draft version):
```json
{
  "name": "Suporte Pré-venda",
  "description": "Tira dúvidas sobre catálogo",
  "priority": 10,
  "version": {
    "system_prompt": "Você é...",
    "provider": "anthropic",
    "model": "claude-sonnet-4-6",
    "credential_id": "uuid",
    "tool_ids": ["crm_search_contacts", "crm_get_conversation_history", "crm_send_whatsapp_message", "crm_request_human_handoff"],
    "trigger_config": { "events": ["message"], "filters": { "ignore_groups": true } },
    "channel_session_id": "uuid",
    "max_steps": 10,
    "token_budget": 50000,
    "cost_budget_cents": 50
  }
}
```

Resposta 201:
```json
{
  "data": {
    "agent": { "id", "name", "kind": "mcp_agent", "published_version_id": null, ... },
    "version": { "id", "version_number": 1, "status": "draft", ... }
  }
}
```

### 4.4 Versions

```
GET   /api/v1/ai/agents/:id/versions             [manager+]
POST  /api/v1/ai/agents/:id/versions             [admin]   (Save = nova versão draft)
GET   /api/v1/ai/agents/:id/versions/:vid        [manager+]
PATCH /api/v1/ai/agents/:id/versions/:vid        [admin]   (apenas se status='draft')
POST  /api/v1/ai/agents/:id/versions/:vid:test   [admin]   (dry-run)
```

**POST `/versions:test`** body:
```json
{
  "sample_message": "Oi, quanto custa o produto X?",
  "sample_contact": { "name": "Cliente Teste", "phone": "+5511..." }   // opcional
}
```

Resposta:
```json
{
  "data": {
    "run_id": "uuid",
    "status": "completed",
    "final_text": "...",
    "tool_calls": [...trace...],
    "tokens_in": 1234, "tokens_out": 567, "cost_cents": 0.4, "latency_ms": 3200,
    "would_send_to": { "session": "...", "chat_id": "..." }   // mostra mas não envia
  }
}
```

#### Follow-up configured by version

`ai_agent_versions.followup` is the versioned JSONB configuration. `enabled` and
`flow_pointer_ids` only control published flows subscribed by the agent.
`callback_enabled` is independent: it controls the creation of a point return
promised by the agent (`schedule_followup` native and `crm_schedule_followup` in
catalog MCP). Missing field keeps legacy behavior enabled.

When `callback_enabled=false`, the runtime does not offer both
creation, including the Operator role. Tools to consult and cancel
returns, enroll a customer in a configured flow and schedule appointments
remain available. PATCH from `followup` merges only the properties
sent; turning off callbacks does not change `enabled` nor `flow_pointer_ids`.

### 4.5 Publish / lifecycle

**POST `/api/v1/ai/agents/:id:publish`** body `{ version_id }`:
1. Validate version belongs to the agent and is `draft` or `superseded`
2. Validate `credential_id` still exists and `is_active`
3. Validate `channel_session_id` still exists and `status='working'`
4. Validate all `tool_ids` exist in catalog MCP (Spec 11)
5. **Atomic transaction**:
   ```sql
   begin;
     update ai_agent_versions set status='superseded', superseded_at=now()
       where id = (select published_version_id from ai_agents where id=$agent_id);
     update ai_agent_versions set status='published', published_at=now()
       where id=$version_id;
     update ai_agents set published_version_id=$version_id, updated_at=now()
       where id=$agent_id;
     insert into event_log (event_type, payload) values ('ai_agent.published', ...);
   commit;
   ```
6. Audit log entry `ai_agent.published`

### 4.6 Webhook hook (estende Spec 03 §webhook)

Add to the end of the handler `POST /api/v1/webhooks/waha`, **after** insertion of the inbound message:

```ts
if (!isGroup && !fromMe && message.kind === 'inbound') {
  await admin.from('event_log').insert({
    organization_id,
    event_type: 'ai_agent.dispatch_requested',
    payload: {
      conversation_id, contact_id, channel_session_id,
      inbound_message_id: message.id
    }
  })
}
```

---

### 4.7 Conversational configuration and voice assistant (contract confirmed in code)

`GET/PATCH /api/v1/prospecting/agents/session` persiste a conversa administrativa
at `prospecting_campaigns.agent_setup`, with `revision` to reject overwrites
late (409). Does not change `campaign.config`. `attempt` and `attempt_action`
preserve the difference between preparing a draft and publishing, including after
timeout. `POST /prospecting/agents/prepare` creates a paused draft; the test uses
`POST /ai/agents/:id/versions/:vid/test`, via the canonical sandbox, without sending to contacts.
`POST /prospecting/agents` remains the explicit publication.

`GET /api/v1/ai/agents/:id/voice` returns public status and available voices.
`POST` on the same resource accepts `action: credential | configure | test`. Administrator,
authenticated organization, support guard, and MFA protect the writing. The key uses
AES-GCM em `ai_provider_credentials`, provider `elevenlabs`, label `Assistentes de voz`;
is not a text provider in the LLM catalog. `ai_agents.config.voice_assistant`
only stores configuration and remote connection. Audit uses `ai_agent.updated` or
`ai_agent.tested`, with module/operation, without key or signed URL.

The remote agent requires authentication and does not receive writing tools. Before the
test, the server checks link, prompt, voice, language, openness, duration and privacy
remote. Unrecorded audio and transcription retention of up to seven days are conditions
checked, not just interface text. The browser uses the official SDK with a
Temporary signed URL. There is no automatic connection of this assistant to the transport
WhatsApp, customer calls or CRM tools.

Erros: `prospecting_agent_session_failed`, `prospecting_agent_prepare_failed`,
`prospecting_agent_chat_failed`, `prospecting_agent_setup_failed` e
`voice_assistant_unavailable`; status distinguishes validation (422), absence (404),
conflict/pending recovery (409) and unavailability (502/503).

## 5. Runtime — Worker `agent-dispatcher`

### 5.1 Cron (Spec 07)

```
schedule: "*/5 * * * * *"   (a cada 5s; cron de minuto não faz sub-minute, então roda a cada 1min e processa batch)
endpoint: POST /api/v1/cron/agent-dispatcher
auth: header X-Cron-Secret
```

### 5.2 Algoritmo

```ts
async function dispatchAgents() {
  const events = await admin
    .from('event_log')
    .select('*')
    .eq('event_type', 'ai_agent.dispatch_requested')
    .is('processed_at', null)
    .order('created_at')
    .limit(100)

  for (const evt of events) {
    const { organization_id, conversation_id, channel_session_id, inbound_message_id } = evt.payload

    // 1. Find candidate agents
    const { data: candidates } = await admin
      .from('ai_agents')
      .select(`
        id, priority,
        version:ai_agent_versions!published_version_id (*)
      `)
      .eq('organization_id', organization_id)
      .is('archived_at', null)
      .not('published_version_id', 'is', null)
      .eq('version.channel_session_id', channel_session_id)
      .order('priority', { ascending: false })
      .order('created_at', { ascending: true })

    // 2. Filter by trigger_config (events match + filters match)
    const message = await loadMessage(inbound_message_id)
    const matched = candidates.filter(a => triggerMatches(a.version.trigger_config, message))

    if (matched.length === 0) {
      await markEventProcessed(evt.id, 'no_match')
      continue
    }

    // 3. Pick the top one
    const agent = matched[0]

    // 4. Concurrency guard: skip if there's a running run for this conversation
    const { data: existing } = await admin
      .from('ai_agent_runs')
      .select('id')
      .eq('conversation_id', conversation_id)
      .eq('status', 'running')
      .eq('is_dry_run', false)
      .maybeSingle()

    if (existing) {
      await markEventProcessed(evt.id, 'conv_busy')
      continue
    }

    // 5. Tenant budget guard (reuse ai_budget_*)
    const budgetOk = await checkTenantBudget(organization_id)
    if (!budgetOk) {
      await markEventProcessed(evt.id, 'budget_exceeded')
      await sentryWarn('ai_budget_exceeded', { organization_id })
      continue
    }

    // 6. Per-tenant rate limit (Upstash)
    const rateOk = await rateLimit(`ai-runs:${organization_id}`, 60, '1m')
    if (!rateOk) {
      // requeue with delay
      await requeueEvent(evt.id, 5000)
      continue
    }

    // 7. Create run + dispatch to runner
    const { data: run } = await admin
      .from('ai_agent_runs')
      .insert({
        organization_id,
        agent_id: agent.id,
        agent_version_id: agent.version.id,
        conversation_id,
        contact_id: message.contact_id,
        channel_session_id,
        inbound_message_id,
        status: 'pending'
      })
      .select()
      .single()

    // 8. Invoke runner (fire-and-forget; runner is its own route handler)
    await fetch(internalUrl('/api/internal/agents/run'), {
      method: 'POST',
      headers: { 'X-Internal-Secret': process.env.INTERNAL_SECRET },
      body: JSON.stringify({ run_id: run.id })
    })

    await markEventProcessed(evt.id, 'dispatched')
  }
}
```

### 5.3 Trigger matching helper

```ts
function triggerMatches(config: TriggerConfig, msg: Message): boolean {
  // Event type
  if (!config.events.includes('message') && !config.events.includes('message.any')) return false

  const f = config.filters
  if (f.ignore_groups && msg.chat_id.endsWith('@g.us')) return false
  if (f.ignore_self && msg.from_me) return false
  if (f.keyword_regex && !new RegExp(f.keyword_regex, 'i').test(msg.body)) return false
  if (f.business_hours && !inBusinessHours(f.business_hours, msg.received_at)) return false

  return true
}
```

---

## 6. Runtime — Endpoint `/api/internal/agents/run`

It is not part of `/api/v1/`. It is **internal-only**, authenticated by `X-Internal-Secret` (env var). Route with `maxDuration = 300`.

### 6.1 Algoritmo

```ts
import { ToolLoopAgent, stepCountIs } from 'ai'
import { createMCPClient } from '@modelcontextprotocol/sdk/client'
import { gateway } from '@ai-sdk/gateway'

export async function POST(req: NextRequest) {
  const { run_id } = await req.json()
  const run = await loadRun(run_id)
  const version = await loadVersion(run.agent_version_id)
  const apiKey = await decryptCredential(version.credential_id)

  // Update to running
  await admin.from('ai_agent_runs').update({ status: 'running' }).eq('id', run_id)

  // Setup MCP client (Spec 11)
  const mcpClient = await createMCPClient({
    transport: { type: 'sse', url: process.env.INTERNAL_MCP_URL! },
    headers: { 'Authorization': `Bearer ${await mintMCPTokenFor(run.organization_id)}` }
  })
  const allTools = await mcpClient.tools()
  const tools = pickTools(allTools, version.tool_ids)
  if (version.handoff_tool_enabled) {
    tools.crm_request_human_handoff = allTools.crm_request_human_handoff
  }

  // Load conversation history
  const history = await loadHistoryWithBudget(
    run.conversation_id,
    version.history_message_window,
    version.history_token_window
  )

  // Determinístico: handoff por keyword antes do LLM
  const inbound = await loadMessage(run.inbound_message_id)
  if (matchesHandoffKeyword(inbound.body, version.handoff_keywords)) {
    return await finalizeHandoff(run, 'keyword_match', 'normal')
  }

  // Build agent
  const agent = new ToolLoopAgent({
    model: gateway(`${version.provider}/${version.model}`, { apiKey }),
    system: version.system_prompt,
    tools,
    stopWhen: [stepCountIs(version.max_steps)],
    prepareStep: async ({ steps, totalUsage }) => {
      const totalTokens = (totalUsage.inputTokens ?? 0) + (totalUsage.outputTokens ?? 0)
      if (totalTokens > version.token_budget) {
        throw new BudgetExceeded('token_budget_exceeded')
      }
      const cost = computeCost(version.provider, version.model, totalUsage)
      if (cost > version.cost_budget_cents) {
        throw new BudgetExceeded('cost_budget_exceeded')
      }
      // Persist intermediate trace every step
      await admin.from('ai_agent_runs').update({
        steps_count: steps.length,
        tool_calls: steps.map(serializeStep)
      }).eq('id', run.id)
      return {}
    }
  })

  let result
  try {
    result = await agent.generate({
      messages: [
        ...history.map(toModelMessage),
        { role: 'user', content: inbound.body }
      ]
    })
  } catch (err) {
    return await finalizeRun(run, 'failed', err)
  }

  // Detecta handoff via tool call
  if (result.steps.some(s => s.toolCalls?.some(tc => tc.toolName === 'crm_request_human_handoff'))) {
    return await finalizeHandoff(run, 'agent_invoked_tool', 'normal', result)
  }

  // Send out via WAHA (skip if dry_run)
  if (!run.is_dry_run) {
    await sendWAHA(version.channel_session_id, inbound.chat_id, result.text)
  }

  return await finalizeRun(run, 'completed', null, result)
}
```

### 6.2 `finalizeRun` / `finalizeHandoff`

Updates `ai_agent_runs` with final metrics, inserts outbound `messages` row (if sent), issues event_log `ai_agent.run_completed` or `ai_agent.handoff_triggered`. Audit log if relevant mutation.

### 6.3 Cost computation

```ts
function computeCost(provider: string, model: string, usage: Usage): number {
  const m = AI_MODELS[`${provider}/${model}`]
  return (
    (usage.inputTokens ?? 0) * m.inputPricePerToken +
    (usage.outputTokens ?? 0) * m.outputPricePerToken
  )
}
```

Prices come from seed `ai_models`. No hardcode.

---

## 7. Security & RBAC

| Operation | Minimum role | Notes |
|---|---|---|
| List agents | `manager` | RLS does scoping |
| List runs | `manager` | |
| List credentials (safe view) | `manager` | No encrypted field |
| View run trace | `manager` | |
| Create/edit/publish agent | `admin` | Forced MFA |
| Add/delete credential | `admin` | Forced MFA |
| Test agent (dry-run) | `admin` | Cost counts in the budget but is highlighted in UI |
| Pause/archive agent | `admin` | |

**Provider key handling — defense in depth**:
1. Plaintext received only in POST `/credentials` (HTTPS, body)
2. AES-GCM encrypted on server before hitting DB
3. Encryption key at `process.env.AI_CRED_AES_KEY` — at `.env` of the installation (mode 0600), required at `lib/env.ts`; annual rotation
4. Decrypt only in `/api/internal/agents/run`, key is only in a function variable
5. Sentry `beforeSend` strip: `authorization`, `x-api-key`, `api_key`, `*_key`, `*_secret`
6. Structured logs (lib/logger) already strip these fields

---

## 8. Observability

### 8.1 Metrics

Collected in `ai_agent_runs` + aggregated in `ai_usage` (already exists from Spec 05):

- `runs_total` per agent / per day / per tenant
- `runs_failed` (status='failed')
- `runs_handoff` (status='handoff')
- `latency_ms` p50/p95/p99
- `tokens_in/out` total
- `cost_cents` total
- `tool_call_count` average per run

Dashboard added at `/admin/ai-usage` (extends existing).

### 8.2 Sentry

- `ai_agent_run.failed` — capture with tags `{agent_id, version_id, error_code}`
- `ai_agent_run.budget_exceeded` — warning level
- `ai_agent_run.tool_loop_suspicious` — when >5 identical tool calls in a row (heuristic)
- `ai_agent.dispatcher.no_match` — info level if rate > 30% (invalid config)

### 8.3 Structured logs

Each run outputs, in JSON:
```json
{ "ts", "level": "info", "module": "ai_agent_runner",
  "run_id", "agent_id", "version_id", "organization_id",
  "step_index", "event": "tool_called", "tool_name", "tokens_in", "tokens_out", "cost_cents" }
```

---

## 9. Tests (CI gates)

- **Unit**: `triggerMatches()`, `matchesHandoffKeyword()`, `computeCost()`, `pickTools()`, `loadHistoryWithBudget()` — Vitest
- **Integration**:
  - End-to-end dispatch with a WAHA event fixture → run row created
  - Publish atomic switch → previous version goes to superseded
  - Test mode dry-run → `ai_agent_runs.is_dry_run=true`, no outbound message
  - Concurrency guard → 2 simultaneous dispatches for the same conversation → only 1 becomes `running`
- **RLS isolation** (gate mandatory):
  - Org A doesn't see agents/versions/runs/credentials from Org B
  - Service role bypassa mas handlers filtram `organization_id` manualmente
- **E2E (Playwright)**:
  - Create agent via UI Spec 12, save, test with sample message, publish, see run in log
- **Adversarial**:
  - Provider key leak: scan logs/Sentry breadcrumbs after run, guarantee 0 occurrences
  - Tool simulated infinite loop: agent that always resumes → stops at `stepCountIs`
  - Cost budget breach: simulate a slow provider → stop at `cost_budget_cents`

---

## 10. Definition of Done (module)

1. Migrations applied in dev + staging, RLS policies tested
2. Endpoints `/api/v1/ai/credentials`, `/agents`, `/agents/.../versions`, `/agents/...:publish`, `/agents/.../runs` cobertos por testes
3. MCP server (Spec 11) deployado e endpoint `/api/mcp` retornando tools list
4. Worker `agent-dispatcher` running in cron, processing event_log
5. Endpoint `/api/internal/agents/run` deployed with `maxDuration: 300`
6. Spec 12 UI implemented (all 4 screens)
7. `ai_models` seed applied with 8 models
8. Provider keys: encryption key configurada em env, rotation playbook documentado
9. Sentry `beforeSend` validado contra leak de api keys
10. Audit log captura: `ai_agent.created`, `ai_agent.published`, `ai_agent.paused`, `ai_agent.archived`, `ai_credential.created`, `ai_credential.deleted`
11. RGE of RLS isolation passes in CI
12. Written tenant-facing documentation (how to generate API key Anthropic, OpenAI, Google and plug in)

---

## 11. Risks & mitigations

| ID | Risk | Severity | Mitigation |
|---|---|---|---|
| R1 | Provider key leaks in logs/Sentry | CRITICAL | beforeSend strip + smoke test on CI |
| R2 | Tool loop infinito custa $$$ | ALTO | stepCountIs hard cap + token/cost budget per-run + monthly cap |
| R3 | Dispatcher chooses wrong agent due to timing | MEDIUM | priority + created_at deterministic ASC; test with multi-agent fixture |
| R4 | Published version references credential deleted | MEDIUM | FK on delete restrict; UI blocks delete if in use |
| R5 | Two agents responding to same message | CRITICAL | partial unique index `one_running_per_conv`; LIMIT 1 in dispatcher |
| R6 | MCP server down takes down all agents | HIGH | health check on the dispatcher; circuit breaker; fallback for automatic human handoff |
| R7 | Provider deprecated model breaks production | MEDIUM | `ai_models.deprecated_at`; alert when agent uses deprecated model |
| R8 | Concurrency: dispatcher fires before WAHA confirms idempotence | DOWN | webhook handler inserts event_log only after `code !== '23505'` in the insert message |

---

## 12. Cross-references

- Spec 11 — Internal MCP Server: catalog of tools that `version.tool_ids` references
- Spec 12 — AI Agents UI: implementation of the screens that consume these endpoints
- Spec 05 — legacy AI-RAG: `kind='rag_bot'` agents continue using that route; new `kind='mcp_agent'` agents use this one
- Spec 03 — WAHA: `channel_sessions`, webhook handler estendido em §4.6
- Spec 07 — Events/Workers: new cron `agent-dispatcher` follows existing pattern
- Spec 01 — Platform Base: RLS via `fn_user_org_ids()`, audit log via `fn_audit_log_row()`
