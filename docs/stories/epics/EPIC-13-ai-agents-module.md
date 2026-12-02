---
epic_id: EPIC-13-ai-agents-module
epic_name: AI Agents Module (Configurable WhatsApp Agents + Internal MCP)
priority: P0
estimated_waves: 12
estimated_total_points: 44
depends_on: [EPIC-00, EPIC-01, EPIC-03, EPIC-04, EPIC-05, EPIC-06]
exposes_contracts:
  - "db.ai_agent_versions"
  - "db.ai_provider_credentials"
  - "db.ai_agent_runs"
  - "db.ai_models"
  - "api.GET /api/v1/ai/providers/:p/models"
  - "api.POST /api/v1/ai/credentials"
  - "api.POST /api/v1/ai/agents (kind=mcp_agent)"
  - "api.POST /api/v1/ai/agents/:id/versions"
  - "api.POST /api/v1/ai/agents/:id:publish"
  - "api.POST /api/v1/ai/agents/:id/versions/:vid:test"
  - "api.POST /api/v1/ai/agents/:id/runs"
  - "mcp.endpoint /api/mcp"
  - "mcp.tool.crm_search_contacts"
  - "mcp.tool.crm_get_conversation_history"
  - "mcp.tool.crm_send_whatsapp_message"
  - "mcp.tool.crm_create_lead"
  - "mcp.tool.crm_move_lead_stage"
  - "mcp.tool.crm_request_human_handoff"
  - "worker.agent-dispatcher"
  - "endpoint.internal /api/internal/agents/run"
  - "event.ai_agent.dispatch_requested"
  - "event.ai_agent.run_started"
  - "event.ai_agent.run_completed"
  - "event.ai_agent.handoff_triggered"
  - "event.ai_agent.published"
  - "realtime.ai_agent_runs-{org_id}"
status: pending
created_at: 2026-05-05
owner: Rafael Melgaço
research_dossier: ~/tino-ai/Tino/research/pre-development/ai-agent-framework-deskcomm-whatsapp/
specs:
  - docs/specs/10-spec-ai-agents-runtime.md
  - docs/specs/11-spec-mcp-server-internal.md
  - docs/specs/12-spec-ai-agents-ui.md
---

# EPIC-13 — AI Agents Module (Configurable WhatsApp Agents + Internal MCP)

> **For epic-executor**: read this entire file before any wave. The stories are in order of dependency. Each story = 1 wave. Don't skip orders even if they seem independent — `Deps:` is the law.
>
> **Canonical documents** (required reading before any wave):
> - **Spec 10** (`docs/specs/10-spec-ai-agents-runtime.md`) — schema + endpoints + worker + runtime
> - **Spec 11** (`docs/specs/11-spec-mcp-server-internal.md`) — catalog MCP + auth + transport
> - **Spec 12** (`docs/specs/12-spec-ai-agents-ui.md`) — screens, flows, wireframes
> - **Research dossier** (`~/tino-ai/Tino/research/pre-development/ai-agent-framework-deskcomm-whatsapp/`) — stack decision and tradeoffs
>
> **Locked dossier decisions (do not revisit)**:
> 1. Vercel AI SDK v6 direct. In Mastra, in LangGraph, in OpenAI Agents SDK.
> 2. MCP HTTP transport (Streamable HTTP / SSE) — no stdio in production.
> 3. Multi-provider via AI Gateway com strings `"provider/model"` aceitando BYO keys do tenant.
> 4. Tenant BYO API keys encrypted AES-GCM. Platform does not pool.
> 5. Multi-agent per session WAHA, configurable priority, but dispatcher chooses **1 and only 1** per message (`ORDER BY priority DESC, created_at ASC LIMIT 1`).
> 6. Human handoff: tool MCP `crm_request_human_handoff` (intent) + deterministic sentinel by keywords (LLM bypass).
> 7. Save/Publish: versionamento atomic via `ai_agents.published_version_id`.
>
> **Coexistence with EPIC-06**: Spec 05 agents earn `kind='rag_bot'` (legacy, maintained). New agents in this epic are born with `kind='mcp_agent'`. The two paths coexist; dispatcher decides which one to activate per trigger match.
>
> **Anti-patterns proibidos** (PR rejeitado):
> - `import Anthropic from "@anthropic-ai/sdk"` — always use AI Gateway with a string
> - Trigger Postgres fazendo HTTP — usar `event_log` + worker (regra Spec 07)
> - Service role in handler without filtering `organization_id` manually
> - API key (provider OU bearer) em URL/log/Sentry breadcrumb
> - `getSession()` in the backend — always `getUser()`
> - Tool MCP that makes custom SQL queries — always via extracted core handler (`_handler.ts`)

> **Record 2026-05-05.** Written when the deploy target was Vercel; Today CRM is self-hosted on VPS (see [`docs/runbooks/deploy.md`](../../runbooks/deploy.md)). The body has not been rewritten — but `vercel.json` does not exist in this repository, and crons are scheduled by `docker-compose.prod.yml`'s `scheduler` service.

## 1. Objetivo

Deliver the DeskcommCRM **AI configurable agents module**: each tenant configures N agents with prompt + provider/model + BYO key + tools MCP + session WhatsApp + triggers + priority. An WAHA inbound webhook triggers the dispatcher that selects the top-priority agent whose trigger matches, runs the `ToolLoopAgent` (Vercel AI SDK v6) against the MCP internal server (which exposes the CRM's existing REST endpoints), and returns the response via `WAHA sendText` in the same session. UI allows Save/Publish with atomic versioning, test mode with trace, realtime execution log.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Tenant creates credential Anthropic/OpenAI/Google via UI; AES-GCM encrypted key; async validation ping `/v1/models` from provider; `last4` exposed, plaintext never returns from DB
- [ ] Tenant creates agent `kind='mcp_agent'` with prompt + provider+model + tools + session + triggers; save as draft v1
- [ ] Test mode renders step-by-step trace (tool calls, tokens, cost, latency) without sending to the real WAHA
- [ ] Atomic publish: previous version → `superseded`, new version → `published`, `ai_agents.published_version_id` points new version; audit log entry `ai_agent.published`
- [ ] Webhook WAHA inbound (non-group, non-fromMe) issues `event_log` `ai_agent.dispatch_requested`
- [ ] Worker `agent-dispatcher` (cron) reads events, chooses top-priority agent match, validates budget, creates `ai_agent_runs` row and triggers `/api/internal/agents/run`
- [ ] Runtime loads version + decrypt credential + history + MCP selected tools, runs `ToolLoopAgent` with `stopWhen: stepCountIs(N)` + token/cost budget guards, sends final response via `WAHA sendText` in the same session and `chat_id`
- [ ] Deterministic sentinel: keyword `falar com humano|atendente|pessoa real` in inbound bypass LLM, triggers direct handoff, run.status='handoff'
- [ ] Tool `crm_request_human_handoff` invoked by the agent assigns conversation to available user, emits event `ai_agent.handoff_triggered`, run.status='handoff'
- [ ] Competition: 2 simultaneous dispatches for the same `conversation_id` → only 1 becomes `running` (partial unique index `ai_agent_runs_one_running_per_conv`)
- [ ] Multi-agent: 2 agents published in the same session with priorities 10 and 5 → dispatcher always chooses priority=10
- [ ] MCP server `/api/mcp` returns 13 tools via `tools/list`; agent ephemeral token bearer authorizes `actor_type='ai_agent'`
- [ ] Audit log entries with `actor_type='ai_agent'` appear for each tool call (mutations) and for REST mutations of the module
- [ ] UI: list, edit, test, runs (realtime), history, credentials — all functional with RBAC (viewer read-only, manager full-read, admin write)
- [ ] Cross-tenant isolation audited: tenant A does not see agents/versions/runs/credentials/tool_calls from tenant B (RLS + programmatic filter in admin client handlers)
- [ ] Sentry `beforeSend` strippa `authorization`, `x-api-key`, `*_key`, `*_secret` — smoke test on CI confirms 0 occurrences in runs
- [ ] Regression suite covers 12 stories: schema, MCP, REST endpoints, worker, runtime, webhook hook, UI 4 screens

## 3. Prerequisites

- Complete previous Epics: `EPIC-00` (foundation), `EPIC-01` (auth/RBAC/api_tokens), `EPIC-03` (WAHA + channel_sessions + webhook + messages), `EPIC-04` (pipelines + lead activities + assignment), `EPIC-05` (customer 360 + contacts), `EPIC-06` (ai_agents/ai_budgets — same base schema, this epic extends)
- Migrations Supabase 0001-0022 applied
- New env variables:
  - `AI_CRED_AES_KEY` — 32 bytes base64 (encryption key for `ai_provider_credentials`)
  - `INTERNAL_SECRET` — bearer for `/api/internal/agents/run`
  - `INTERNAL_MCP_URL` — `/api/mcp` URL (same origin in prod, override in dev)
  - `AI_GATEWAY_API_KEY` — already existing (EPIC-06), reused
- New npm packages: `ai@^6`, `@ai-sdk/gateway@latest`, `@modelcontextprotocol/sdk@latest`, `@noble/ciphers@latest`
- Dev server running on `localhost:3001`
- Playwright MCP connected to QA
- Upstash Redis configured (rate limit already in use)

## 4. Architecture Contracts

### 4.1 Contracts consumed (from previous epics)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | `useAuth()` in `/app/ai/agents/*` |
| `db.organizations` | db_table | EPIC-00 | FK in all new tables |
| `db.fn_user_org_ids` | db_function | EPIC-00 | Base of RLS policies |
| `db.fn_audit_log_row` | db_function | EPIC-01 | Trigger audit on all mutable tables |
| `db.event_log` | db_table | EPIC-00 | Worker consumes `ai_agent.dispatch_requested`; emits 4 other events |
| `db.api_tokens` | db_table | EPIC-01 | Auth bearer reused for MCP |
| `db.ai_agents` | db_table | EPIC-06 | **Extended** with `published_version_id`, `priority`, `archived_at`, `kind` |
| `db.ai_budgets` | db_table | EPIC-06 | Worker validates budget before dispatch |
| `db.channel_sessions` | db_table | EPIC-03 | FK at `ai_agent_versions.channel_session_id` |
| `db.conversations` | db_table | EPIC-03 | Run reference + handoff updates `assigned_user_id` |
| `db.messages` | db_table | EPIC-03 | Inbound triggers dispatch; outbound created by the runtime |
| `db.contacts` | db_table | EPIC-05 | Tool `crm_search_contacts` reads |
| `db.crm_leads` + stages | db_table | EPIC-04 | Tools `crm_*_lead*` |
| `db.crm_lead_activities` | db_table | EPIC-04 | Activity `handoff` polymorphic |
| `event.message.received` | domain_event | EPIC-03 | Webhook handler issues BEFORE `ai_agent.dispatch_requested` (maintained) |
| `realtime.org-{org_id}` | realtime_channel | EPIC-01 | Broadcast run states |
| `lib.api.wrappers` | shared_lib | EPIC-00 | `ok()`/`fail()` on all new endpoints |
| `lib.supabase.{server,admin}` | shared_lib | EPIC-00 | Canonical clients |
| `lib.upstash.rateLimit` | shared_lib | EPIC-01 | Per-tenant rate limit on dispatcher |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `db.ai_agent_versions` | db_table | S-13.01 | Versioning Save/Publish |
| `db.ai_provider_credentials` | db_table | S-13.01 | AES-GCM encrypted BYO keys |
| `db.ai_agent_runs` | db_table | S-13.01 | Log of executions with trace jsonb |
| `db.ai_models` | db_table | S-13.01 | Read-only curated catalog |
| `view.ai_provider_credentials_safe` | db_view | S-13.01 | SELECT without encrypted fields |
| `lib.crypto.aes_gcm` | shared_lib | S-13.05 | `encryptKey()`/`decryptKey()` |
| `lib.api.handlers.contacts` | shared_lib | S-13.02 | Handler core extracted from `_handler.ts` |
| `lib.api.handlers.conversations` | shared_lib | S-13.02 | ditto |
| `lib.api.handlers.messages` | shared_lib | S-13.02 | ditto |
| `lib.api.handlers.leads` | shared_lib | S-13.02 | ditto |
| `lib.api.handlers.pipelines` | shared_lib | S-13.02 | ditto |
| `mcp.endpoint /api/mcp` | mcp_server | S-13.03 | Streamable HTTP transport |
| `mcp.tool.crm_search_contacts` | mcp_tool | S-13.03 | Spec 11 §3.1 |
| `mcp.tool.crm_get_contact` | mcp_tool | S-13.03 | ditto |
| `mcp.tool.crm_list_conversations` | mcp_tool | S-13.03 | ditto |
| `mcp.tool.crm_get_conversation` | mcp_tool | S-13.03 | ditto |
| `mcp.tool.crm_get_conversation_history` | mcp_tool | S-13.03 | ditto |
| `mcp.tool.crm_list_leads` | mcp_tool | S-13.04 | Spec 11 §3.1 |
| `mcp.tool.crm_get_lead` | mcp_tool | S-13.04 | ditto |
| `mcp.tool.crm_list_pipelines` | mcp_tool | S-13.04 | ditto |
| `mcp.tool.crm_send_whatsapp_message` | mcp_tool | S-13.04 | Spec 11 §3.2 |
| `mcp.tool.crm_create_lead` | mcp_tool | S-13.04 | ditto |
| `mcp.tool.crm_update_lead` | mcp_tool | S-13.04 | ditto |
| `mcp.tool.crm_move_lead_stage` | mcp_tool | S-13.04 | ditto |
| `mcp.tool.crm_request_human_handoff` | mcp_tool | S-13.04 | Spec 11 §3.3 |
| `api.GET /api/v1/ai/providers/:p/models` | api_route | S-13.01 | Curated catalog |
| `api.GET /api/v1/mcp/tools` | api_route | S-13.04 | List of popular UI tools checklist |
| `api.* /api/v1/ai/credentials` | api_route | S-13.05 | CRUD credentials BYO |
| `api.* /api/v1/ai/agents` | api_route | S-13.06 | CRUD agents + versions |
| `api.POST /api/v1/ai/agents/:id:publish` | api_route | S-13.06 | Atomic version flip |
| `api.POST /api/v1/ai/agents/:id/versions/:vid:test` | api_route | S-13.06 | Dry-run with trace |
| `api.GET /api/v1/ai/agents/:id/runs` | api_route | S-13.06 | Paginated log |
| `worker.agent-dispatcher` | worker | S-13.07 | Cron consumer of `event_log` |
| `endpoint.internal /api/internal/agents/run` | internal_endpoint | S-13.08 | ToolLoopAgent runtime |
| `event.ai_agent.dispatch_requested` | domain_event | S-13.09 | Webhook hook issues |
| `event.ai_agent.run_started` | domain_event | S-13.08 | Runtime issues |
| `event.ai_agent.run_completed` | domain_event | S-13.08 | Runtime issues |
| `event.ai_agent.handoff_triggered` | domain_event | S-13.08 | Runtime issues (tool or sentinel) |
| `event.ai_agent.published` | domain_event | S-13.06 | Endpoint :publish issues |
| `realtime.ai_agent_runs-{org_id}` | realtime_channel | S-13.12 | UI tab Runs subscribe |
| `hook.useAgents` | react_hook | S-13.10 | List + filters |
| `hook.useAgent` | react_hook | S-13.11 | Detail + versions |
| `hook.useAgentRuns` | react_hook | S-13.12 | Realtime runs |
| `hook.useCredentials` | react_hook | S-13.10 | Credentials (safe view) |
| `ui.<AgentForm>` | react_component | S-13.11 | Main configuration form |
| `ui.<ToolPicker>` | react_component | S-13.11 | Checklist of MCP tools |
| `ui.<RunTrace>` | react_component | S-13.12 | Render step-by-step |
| `ui.<VersionDiff>` | react_component | S-13.12 | Side-by-side versions |

## 5. Stories (in order of dependence)

> Each story below becomes ONE wave of the epic-executor. Wave 1 = first story; wave 12 = last. Internal deps respected by order.

---

### S-13.01 — Schema delta + RLS + seed `ai_models`

**Points**: 3 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 10 §3

#### Contexto
Module foundation. Extends `ai_agents` (does not recreate) and adds 4 new tables with RLS via `fn_user_org_ids()` and audit triggers via `fn_audit_log_row()`. No RLS = guaranteed cross-tenant leakage — IC gate blocks. Initial seed of `ai_models` with 8 curated models (Spec 10 §2.2). Migration must be idempotent.

#### Files to create
- `supabase/migrations/20260505_0023_ai_agents_module.sql` — migration completa

#### Files to modify
- `supabase/migrations/MANIFEST.md` — add entry of the new migration

#### Implementation steps (sequential)
1. Create migration with:
   - `alter table ai_agents add column published_version_id uuid, priority int default 0, archived_at timestamptz, kind text default 'rag_bot' check (...)`
   - Backfill: existing agents receive `kind='rag_bot'`, `priority=0`
   - `create table ai_agent_versions ...` (Spec 10 §3.2)
   - `create table ai_provider_credentials ...` (Spec 10 §3.3)
   - `create view ai_provider_credentials_safe as select (sem campos cifrados)` (Spec 10 §3.3)
   - `create table ai_agent_runs ...` com partial unique index `one_running_per_conv` (Spec 10 §3.4)
   - `create table ai_models ...` (Spec 10 §3.5)
   - RLS on all tenant-aware tables via `fn_user_org_ids()`
   - Audit triggers `trg_<tabela>_audit` via `fn_audit_log_row()`
   - INSERT with 8 rows in `ai_models` (Spec 10 §2.2)
2. Aplicar migration no Supabase remoto via `supabase db push`
3. Check `mcp__plugin_supabase_supabase__list_tables` returns the 4 new tables with RLS enabled

#### Acceptance Criteria

```gherkin
Given a fresh database
When migration 0023 is applied
Then tables ai_agent_versions, ai_provider_credentials, ai_agent_runs, ai_models exist
And ai_provider_credentials_safe view exists
And ai_agents has new columns published_version_id, priority, archived_at, kind
And RLS is enabled on all 4 tenant-aware tables
And audit triggers exist on the 3 mutable tables (not ai_models which is global)
And ai_models has 8 rows seeded
```

```gherkin
Given organization A and B exist
When user from org A queries ai_agent_versions
Then they see only versions belonging to org A
And service role admin client can read all but handler must filter org_id
```

```gherkin
Given two ai_agent_runs are inserted with same conversation_id, status='running'
When the second insert is attempted
Then it fails with unique violation 23505
And the partial index ai_agent_runs_one_running_per_conv guards correctness
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | db | Migration applies clean | `mcp__plugin_supabase_supabase__list_migrations` mostra 0023 success |
| t2 | rls | Tenant isolation works | SQL as user A → 0 rows of B in all 4 tables |
| t3 | db | ai_models seed presente | `select count(*) from ai_models where deprecated_at is null` >= 8 |
| t4 | db | Partial unique index enforced | parallel inserts for the same conversation → 1 OK, 1 failure 23505 |
| t5 | db | Audit trigger captures | `update ai_agent_versions ... ; select * from api_audit_log where resource_type='ai_agent_versions'` returns an entry |

#### Architecture contracts emitted

```yaml
exposes:
  - type: db_table
    id: "ai_agent_versions"
    columns: [id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id, tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents, history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, status, published_at, superseded_at, created_at, created_by]
    rls_policy: "tenant_isolation_ai_agent_versions_all"
  - type: db_table
    id: "ai_provider_credentials"
    rls_policy: "tenant_isolation_ai_provider_credentials_*"
    notes: "API key plaintext NEVER returned. Use ai_provider_credentials_safe view for SELECT."
  - type: db_table
    id: "ai_agent_runs"
    indexes: ["one_running_per_conv (partial unique)", "org_started_idx", "agent_idx", "status_idx"]
  - type: db_table
    id: "ai_models"
    notes: "GLOBAL (not tenant-aware). Read-all, write-via-migration only."
  - type: db_view
    id: "ai_provider_credentials_safe"
    columns: [id, organization_id, provider, label, api_key_last4, validated_at, validation_error, models_available, is_active, created_by, created_at, updated_at]
```

#### Decisions to record
- Migration adopts timestamp `20260505_0023`. Next epic migrations follow 0024+.
- `ai_models.is_default_for_provider` partial unique — apenas 1 default por provider.

#### Definition of Done
- [ ] All ACs pass
- [ ] Migration runs on dev + remote idempotent (rerun = no-op)
- [ ] Typecheck zero, lint zero
- [ ] Commit `feat(EPIC-13): schema delta + ai_models seed [wave 1]`
- [ ] Contracts registrados

---

### S-13.02 — Refactor REST handlers for `_handler.ts` extracted

**Points**: 4 | **Priority**: P0 | **Deps**: S-13.01 | **FR refs**: Spec 11 §5.2

#### Contexto
MCP server prerequisite (S-13.03/04). Each Route Handler in `app/api/v1/<resource>/route.ts` needs to have its core logic extracted to reusable `_handler.ts`. Keeps audit, RLS, Zod validation centralized — MCP tools will call the same handlers as REST endpoints. Without this, MCP tools would duplicate logic and diverge from REST.

#### Files to create
- `app/api/v1/contacts/_handler.ts` — `listContactsHandler`, `getContactHandler`
- `app/api/v1/conversations/_handler.ts` — `listConversationsHandler`, `getConversationHandler`
- `app/api/v1/messages/_handler.ts` — `listMessagesHandler`, `sendMessageHandler`
- `app/api/v1/leads/_handler.ts` — `listLeadsHandler`, `getLeadHandler`, `createLeadHandler`, `updateLeadHandler`
- `app/api/v1/pipelines/_handler.ts` — `listPipelinesHandler`

#### Files to modify
- `app/api/v1/contacts/route.ts` — Route Handler calls `listContactsHandler`
- `app/api/v1/contacts/[id]/route.ts` — calls `getContactHandler`
- `app/api/v1/conversations/route.ts` + `[id]/route.ts`
- `app/api/v1/messages/route.ts`
- `app/api/v1/leads/route.ts` + `[id]/route.ts` + `bulk/route.ts`
- `app/api/v1/pipelines/route.ts`

#### Implementation steps (sequential)
1. For each resource, create `_handler.ts` by exporting pure functions:
   ```ts
   export async function listContactsHandler(input: {
     organization_id: string,
     query?: string,
     limit?: number,
     cursor?: string,
     actor: { type: 'user' | 'ai_agent', id: string, role: string }
   }): Promise<{ contacts: Contact[], has_more: boolean, cursor?: string }>
   ```
2. Move query/audit/Zod logic from the Route Handler into the handler
3. Route Handler becomes thin wrapper: parse req → call handler → wrap in `ok()`/`fail()`
4. Audit log inside handler uses `actor.type` and `actor.id` (no longer hardcoded `auth.users.id`)
5. Ensure all existing REST tests continue to pass

#### Acceptance Criteria

```gherkin
Given a Route Handler /api/v1/contacts/route.ts before refactor
When the refactor is done
Then the file is now < 60 LOC (thin wrapper)
And the listContactsHandler in _handler.ts contains the actual logic
And calling listContactsHandler with actor={type:'ai_agent', id:'run_x', role:'admin'} works identically to user
```

```gherkin
Given existing E2E tests of /api/v1/contacts, /api/v1/leads, /api/v1/messages
When the refactor is done
Then all tests still pass without modification
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | GET /api/v1/contacts returns paginated list | curl with session cookie + validates shape |
| t2 | api | POST /api/v1/leads cria lead | curl POST + valida 201 + audit log entry |
| t3 | unit | Testable handlers without Route Handler | Vitest imports `_handler.ts` directly, mocks supabase, validates output |
| t4 | rls | Handler with `actor.type='ai_agent'` respects RLS | DB query with authenticated client returns only actor org |
| t5 | api | Audit log entry has `actor_type='ai_agent'` when supplied | curl + select api_audit_log |

#### Architecture contracts emitted

```yaml
exposes:
  - type: shared_lib
    id: "lib.api.handlers.contacts"
    file: "app/api/v1/contacts/_handler.ts"
    exports: ["listContactsHandler", "getContactHandler"]
    actor_aware: true  # accepts { type: 'user' | 'ai_agent', id, role }
  - type: shared_lib
    id: "lib.api.handlers.conversations"
    exports: ["listConversationsHandler", "getConversationHandler"]
  - type: shared_lib
    id: "lib.api.handlers.messages"
    exports: ["listMessagesHandler", "sendMessageHandler"]
  - type: shared_lib
    id: "lib.api.handlers.leads"
    exports: ["listLeadsHandler", "getLeadHandler", "createLeadHandler", "updateLeadHandler"]
  - type: shared_lib
    id: "lib.api.handlers.pipelines"
    exports: ["listPipelinesHandler"]
```

#### Definition of Done
- [ ] All ACs pass
- [ ] Existing REST test suite passes without change
- [ ] Typecheck/lint zero
- [ ] Commit `feat(EPIC-13): extract REST handlers to _handler.ts [wave 2]`

---

### S-13.03 — MCP server scaffold + auth bearer + 5 read tools

**Points**: 5 | **Priority**: P0 | **Deps**: S-13.02 | **FR refs**: Spec 11 §2, §3.1, §5

#### Contexto
Create the MCP server in `app/api/mcp/route.ts` using `@modelcontextprotocol/sdk`. Streamable HTTP transport. Bearer auth reuses `api_tokens` (EPIC-01), accepting `actor_type='ai_agent'`. Implement the 5 safe read tools: `crm_search_contacts`, `crm_get_contact`, `crm_list_conversations`, `crm_get_conversation`, `crm_get_conversation_history`. Each tool wraps the `_handler.ts` from S-13.02.

#### Files to create
- `app/api/mcp/route.ts` — entrypoint POST/GET (Streamable HTTP)
- `lib/mcp/server.ts` — `createMcpServer()` que registra tools
- `lib/mcp/auth.ts` — `validateBearerToken()` returns `{ organization_id, role, actor }`
- `lib/mcp/types.ts` — `McpToolHandler`, `McpContext`
- `lib/mcp/tools/index.ts` — agrega + `VALID_TOOL_IDS`
- `lib/mcp/tools/contacts.ts` — `crm_search_contacts`, `crm_get_contact`
- `lib/mcp/tools/conversations.ts` — 3 tools
- `lib/mcp/audit.ts` — `auditMcpToolCall()` insere em `api_audit_log` com `action='mcp.tool_called'`

#### Implementation steps (sequential)
1. Instalar `@modelcontextprotocol/sdk`
2. Implement `lib/mcp/auth.ts`: SHA256 hash of the bearer → lookup in `api_tokens`, return the actor (user or ai_agent)
3. Implementar `createMcpServer()` que registra tools via `server.tool(name, desc, schema, handler)`
4. Each tool handler calls the corresponding `_handler.ts` passing `ctx.organization_id` and `ctx.actor`
5. `app/api/mcp/route.ts`: validate bearer, create transport, connect server, `transport.handleRequest()`
6. Audit log per call at `api_audit_log` with `actor_type='ai_agent'` when applicable
7. Endpoint `GET /api/v1/mcp/tools` (separately, in `app/api/v1/mcp/tools/route.ts`) returns catalog with serialized Zod schemas for UI to consume

#### Acceptance Criteria

```gherkin
Given a valid bearer token tok_abc with actor_type='user', role='manager'
When client calls POST /api/mcp with method=tools/list
Then response includes 5 tools: crm_search_contacts, crm_get_contact, crm_list_conversations, crm_get_conversation, crm_get_conversation_history
And each tool has inputSchema and description
```

```gherkin
Given a valid bearer token
When client calls tools/call with name=crm_search_contacts, args={query:"joao"}
Then response returns matching contacts (RLS-scoped to token's organization_id)
And api_audit_log has new entry with action='mcp.tool_called', resource_id='crm_search_contacts'
```

```gherkin
Given an invalid bearer token
When client calls POST /api/mcp
Then response is 401 with MCP error code -32001
```

```gherkin
Given GET /api/v1/mcp/tools as authenticated manager
When request is made
Then response is { data: { tools: [{ id, description, input_schema, category, requires_role }, ...] } }
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | tools/list returns 5 tools | curl POST /api/mcp + parse JSON-RPC response |
| t2 | api | tools/call with valid bearer returns data | curl + validate shape |
| t3 | rls | Tool respects org isolation | bearer from org A, query contact name that only exists in B → 0 results |
| t4 | api | Invalid Bearer → 401 -32001 | curl without header → error |
| t5 | audit | Audit log entry created with actor_type | select api_audit_log where actor_type='ai_agent' |
| t6 | api | GET /mcp/tools returns serialized catalog | Playwright network capture |

#### Architecture contracts emitted

```yaml
exposes:
  - type: mcp_server
    id: "mcp.endpoint /api/mcp"
    transport: "streamable-http"
    auth: "Bearer (api_tokens)"
  - type: mcp_tool
    id: "mcp.tool.crm_search_contacts"
    backed_by: "lib.api.handlers.contacts.listContactsHandler"
  - type: mcp_tool
    id: "mcp.tool.crm_get_contact"
  - type: mcp_tool
    id: "mcp.tool.crm_list_conversations"
  - type: mcp_tool
    id: "mcp.tool.crm_get_conversation"
  - type: mcp_tool
    id: "mcp.tool.crm_get_conversation_history"
  - type: api_route
    id: "api.GET /api/v1/mcp/tools"
    response_schema: "{ tools: [{ id, description, input_schema, category, requires_role }] }"
```

#### Definition of Done
- [ ] All ACs pass
- [ ] MCP Inspector (`npx @modelcontextprotocol/inspector`) connects successfully using bearer and list tools
- [ ] Audit log entries appear with `actor_type='ai_agent'` when token is given to agent
- [ ] Typecheck/lint zero
- [ ] Sentry beforeSend strippa `authorization` (smoke test)
- [ ] Commit `feat(EPIC-13): MCP server scaffold + 5 read tools [wave 3]`

---

### S-13.04 — MCP write tools + handoff tool + tools catalog endpoint

**Points**: 4 | **Priority**: P0 | **Deps**: S-13.03 | **FR refs**: Spec 11 §3.1, §3.2, §3.3

#### Contexto
Complete the MCP catalogue. Adds 4 remaining read tools (`crm_list_leads`, `crm_get_lead`, `crm_list_pipelines`) + 4 write tools (`crm_send_whatsapp_message`, `crm_create_lead`, `crm_update_lead`, `crm_move_lead_stage`) + 1 special tool without mirror REST (`crm_request_human_handoff`). Final total: 13 tools. Write tools require `role >= manager` in the token. Handoff tool has side effects (assign user, activity, event_log).

#### Files to create
- `lib/mcp/tools/leads.ts` — 4 tools
- `lib/mcp/tools/pipelines.ts` — 1 tool
- `lib/mcp/tools/messages.ts` — `crm_send_whatsapp_message`
- `lib/mcp/tools/handoff.ts` — `crm_request_human_handoff` (logic completa)

#### Files to modify
- `lib/mcp/tools/index.ts` — adds 8 tools, updates `VALID_TOOL_IDS`
- `app/api/v1/mcp/tools/route.ts` — categoriza tools (read/write/special)

#### Implementation steps (sequential)
1. Leads/pipelines/messages tools: wrappers over `_handler.ts`
2. `crm_send_whatsapp_message`: calls `sendMessageHandler` that already exists (S-13.02), idempotence via `Idempotency-Key` derived from `run_id+step`
3. `crm_request_human_handoff`:
   - Round-robin between users with role >= `suggested_assignee_role` and `presence='online'` in the org
   - `update conversations set assigned_user_id=..., status='pending'`
   - `insert crm_lead_activities (type='handoff', metadata={reason, urgency, source:'ai_agent', run_id})`
   - `insert event_log (event_type='ai_agent.handoff_triggered', payload={...})`
   - Audit log
   - Returns `next_action` string suggesting final message
4. Validation on MCP server: write tools check `ctx.role >= manager`; else MCP error -32002

#### Acceptance Criteria

```gherkin
Given a bearer with role='viewer'
When tools/call name=crm_create_lead is invoked
Then response is MCP error -32002 (Forbidden)
```

```gherkin
Given a bearer with role='manager' and an open conversation
When tools/call name=crm_request_human_handoff with reason="cliente solicitou", urgency='normal' is invoked
Then conversations.assigned_user_id is set to an online user with role >= agent
And conversations.status='pending'
And crm_lead_activities has new row type='handoff' with metadata.source='ai_agent'
And event_log has new row event_type='ai_agent.handoff_triggered'
And response includes { handoff_recorded: true, conversation_id, next_action }
```

```gherkin
Given a bearer with role='manager'
When tools/call name=crm_move_lead_stage with lead_id and to_stage_id is invoked
Then crm_leads.stage_id is updated
And api_audit_log has entry with metadata.from_stage_id and metadata.to_stage_id
```

```gherkin
Given GET /api/v1/mcp/tools
When request is made
Then response includes 13 tools categorized: read (8), write (4), special (1)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | 13 tools no tools/list | curl + count |
| t2 | api | Write tool with viewer → 403 | curl with viewer bearer |
| t3 | api | Atomic handoff side effects | exec + select 4 tables: conversations, activities, event_log, audit |
| t4 | api | Round-robin handoff distribui | exec 5x → users diferentes (com mocks) |
| t5 | api | Idempotency-Key dedupe send_whatsapp | call 2x mesmo key → 1 message inserted |
| t6 | api | move_lead_stage audit metadata | select api_audit_log → from_stage_id presente |

#### Architecture contracts emitted

```yaml
exposes:
  - type: mcp_tool
    id: "mcp.tool.crm_list_leads"
  - type: mcp_tool
    id: "mcp.tool.crm_get_lead"
  - type: mcp_tool
    id: "mcp.tool.crm_list_pipelines"
  - type: mcp_tool
    id: "mcp.tool.crm_send_whatsapp_message"
    requires_role: "manager"
    idempotency: "Idempotency-Key header (24h TTL Upstash)"
  - type: mcp_tool
    id: "mcp.tool.crm_create_lead"
    requires_role: "manager"
  - type: mcp_tool
    id: "mcp.tool.crm_update_lead"
    requires_role: "manager"
  - type: mcp_tool
    id: "mcp.tool.crm_move_lead_stage"
    requires_role: "manager"
    audit_metadata: ["from_stage_id", "to_stage_id", "reason"]
  - type: mcp_tool
    id: "mcp.tool.crm_request_human_handoff"
    side_effects: ["conversations.assigned_user_id", "crm_lead_activities INSERT", "event_log INSERT"]
    no_rest_mirror: true
```

#### Definition of Done
- [ ] All ACs pass
- [ ] 13 tools registradas
- [ ] Write tools rate-limited a 30/min/token (Upstash)
- [ ] Commit `feat(EPIC-13): MCP write tools + handoff [wave 4]`

---

### S-13.05 — Endpoints `/ai/credentials` + AES-GCM encryption

**Points**: 4 | **Priority**: P0 | **Deps**: S-13.01 | **FR refs**: Spec 10 §4.2, §7

#### Contexto
BYO credentials CRUD. Plaintext only received at POST. AES-GCM cipher with key at `process.env.AI_CRED_AES_KEY`. Async validation ping to provider `/v1/models`. View `_safe` hides encrypted fields. Audit captures events without key value. Sentry beforeSend strips `api_key` of the bodysuit.

#### Files to create
- `lib/crypto/aes_gcm.ts` — `encryptKey()`, `decryptKey()` usando `@noble/ciphers`
- `lib/ai/provider-validators.ts` — `validateAnthropicKey()`, `validateOpenAIKey()`, `validateGoogleKey()` (ping `/v1/models`)
- `app/api/v1/ai/credentials/route.ts` — GET list, POST create
- `app/api/v1/ai/credentials/[id]/route.ts` — DELETE
- `app/api/v1/ai/credentials/[id]/revalidate/route.ts` — POST revalidate
- `app/api/v1/ai/providers/route.ts` — GET list providers
- `app/api/v1/ai/providers/[provider]/models/route.ts` — GET models
- `lib/ai/credentials.ts` — `loadCredential(id, organization_id): Promise<{ apiKey, provider, label }>` (decrypt just-in-time)

#### Implementation steps (sequential)
1. `lib/crypto/aes_gcm.ts`: AES-256-GCM, IV 12 bytes random, tag 16 bytes
2. Endpoint POST `/credentials`:
   - Zod validate body
   - Encrypt → bytea fields + last4
   - Insert via admin client (RLS skip; manual `organization_id` filter)
   - Spawn async validation (does not block response)
   - Audit `ai_credential.created`
3. Endpoint DELETE: block if referenced by `ai_agent_versions.credential_id` in version `published`
4. Validators: timeout 5s, capturar erros de auth (401) vs network (timeout)
5. `loadCredential()`: used by the runtime (S-13.08); throws error if `is_active=false` or `validated_at IS NULL`

#### Acceptance Criteria

```gherkin
Given an admin user
When POST /api/v1/ai/credentials with provider=anthropic, label="Prod", api_key="sk-ant-real-key"
Then response 201 with safe view (last4='real', no api_key)
And ai_provider_credentials row has api_key_encrypted, api_key_iv, api_key_tag (bytea, non-null)
And api_key_last4 = 'real'
And async validation eventually sets validated_at OR validation_error
And audit log entry ai_credential.created (without plaintext)
```

```gherkin
Given a credential is referenced by a published agent version
When DELETE /api/v1/ai/credentials/:id
Then response is 409 conflict with code "credential_in_use"
And the row is not deleted
```

```gherkin
Given an admin
When loadCredential(id, organization_id) is called
Then it returns { apiKey: 'sk-ant-real-key', provider, label }
And the plaintext is never logged or in Sentry breadcrumb
```

```gherkin
Given a viewer or manager
When POST /api/v1/ai/credentials
Then response is 403 forbidden_role
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | POST cifra corretamente | inserir + manualmente decifrar com AES_KEY → match |
| t2 | api | Validation async funciona | mock provider 200 → validated_at set; 401 → validation_error |
| t3 | api | DELETE blocked if in use | 409 + row preserved |
| t4 | adversarial | Plaintext never logged | Sentry capture run, search breadcrumbs for 'sk-' → 0 |
| t5 | rls | Tenant isolation | org A doesn't see B's credentials |
| t6 | api | Revalidate endpoint resets validated_at and retests | POST + check updated validated_at |

#### Architecture contracts emitted

```yaml
exposes:
  - type: shared_lib
    id: "lib.crypto.aes_gcm"
    exports: ["encryptKey", "decryptKey"]
    env_required: ["AI_CRED_AES_KEY"]
  - type: shared_lib
    id: "lib.ai.credentials"
    exports: ["loadCredential"]
    notes: "decrypts just-in-time, plaintext only in returned object scope"
  - type: api_route
    id: "api.POST /api/v1/ai/credentials"
    request_schema: "{ provider: 'anthropic'|'openai'|'google', label: string, api_key: string }"
    response_schema: "ai_provider_credentials_safe row"
    requires_role: "admin"
  - type: api_route
    id: "api.DELETE /api/v1/ai/credentials/:id"
    requires_role: "admin"
    error_codes: ["credential_in_use", "not_found"]
  - type: api_route
    id: "api.GET /api/v1/ai/providers/:p/models"
    response_schema: "{ models: [{ model_id, display_name, context_window, prices }] }"
```

#### Definition of Done
- [ ] All ACs pass
- [ ] AES_KEY env var validada no startup (`lib/env.ts`)
- [ ] Rotation playbook documentado em `docs/runbooks/ai-credentials-rotation.md`
- [ ] Commit `feat(EPIC-13): AI credentials BYO + AES-GCM [wave 5]`

---

### S-13.06 — Endpoints `/ai/agents` + versions + publish + test

**Points**: 5 | **Priority**: P0 | **Deps**: S-13.01, S-13.05 | **FR refs**: Spec 10 §4.3, §4.4, §4.5

#### Contexto
Full CRUD of agents of type `mcp_agent`, atomic Save/Publish versioning, endpoint `:test` (which uses the runtime partially — preview before S-13.08 wires it fully). Every mutation validates cross-references (credential exists+validated, channel_session working, tools valid in catalog MCP, model exists in `ai_models`).

#### Files to create
- `app/api/v1/ai/agents/[id]/route.ts` — GET detail, PATCH, DELETE (soft archive)
- `app/api/v1/ai/agents/[id]/versions/route.ts` — GET list, POST create draft
- `app/api/v1/ai/agents/[id]/versions/[vid]/route.ts` — GET, PATCH (only draft)
- `app/api/v1/ai/agents/[id]/versions/[vid]/test/route.ts` — POST :test
- `app/api/v1/ai/agents/[id]/publish/route.ts` — POST :publish
- `app/api/v1/ai/agents/[id]/duplicate/route.ts` — POST :duplicate
- `app/api/v1/ai/agents/[id]/pause/route.ts` — POST :pause
- `app/api/v1/ai/agents/[id]/runs/route.ts` — GET paginated runs
- `lib/ai/agents/validation.ts` — Zod schemas + cross-reference validators
- `lib/ai/agents/publish.ts` — atomic transaction logic

#### Files to modify
- `app/api/v1/ai/agents/route.ts` — POST agora aceita `kind='mcp_agent'` + nested first version draft

#### Implementation steps (sequential)
1. Zod schemas in `lib/ai/agents/validation.ts` mirror Spec 10 §3.2 and §4.3
2. POST `/agents` cria agent + version v1 atomicamente
3. POST `/agents/:id/versions`:
   - Calculates next `version_number` (max+1)
   - Create with `status='draft'`
4. POST `:publish`:
   - Validar version belongs to agent, status in (draft, superseded)
   - Validar credential.is_active && validated_at != NULL && credential.provider == version.provider
   - Validar channel_sessions.status='working'
   - Validar tool_ids ⊂ VALID_TOOL_IDS (Spec 11 §4)
   - Validate model exists in ai_models for provider
   - SQL transaction: old version superseded + new version published + update `ai_agents.published_version_id`
   - Insert event_log `ai_agent.published`
   - Audit
5. POST `:test`:
   - Create `ai_agent_runs` with `is_dry_run=true`
   - Flame `/api/internal/agents/run` (S-13.08 — stub now, real later — uses flag `__test_stub` that returns fake trace; when S-13.08 is ready, removes stub)
6. POST `:duplicate`: clone agent + current draft version, new name `${name} (cópia)`
7. POST `:pause`: clear `published_version_id`, audit
8. DELETE: soft (`archived_at=now()`), audit `ai_agent.archived`
9. GET `/runs`: cursor pagination via `lib/api/cursor.ts`

#### Acceptance Criteria

```gherkin
Given an admin user with valid credential and channel_session
When POST /api/v1/ai/agents with body { name, version: {...} }
Then response 201 with { agent: { kind: 'mcp_agent', published_version_id: null }, version: { version_number: 1, status: 'draft' } }
```

```gherkin
Given agent with v3 published and v4 draft
When POST /api/v1/ai/agents/:id:publish with version_id=v4
Then in single transaction:
  v3 → status='superseded', superseded_at=now()
  v4 → status='published', published_at=now()
  ai_agents.published_version_id=v4.id
And event_log has ai_agent.published with payload.previous_version_id=v3.id
And audit log entry ai_agent.published
```

```gherkin
Given a credential is invalid (validated_at=null)
When POST /api/v1/ai/agents/:id:publish referencing it
Then response 422 with code 'credential_not_validated'
And no transaction commits
```

```gherkin
Given a published agent
When PATCH /api/v1/ai/agents/:id/versions/:vid
Then response 409 with code 'version_immutable'
And the version is unchanged
```

```gherkin
Given an admin
When POST /api/v1/ai/agents/:id/versions/:vid:test with sample_message
Then response includes run_id, trace, final_text
And ai_agent_runs row has is_dry_run=true
And no outbound message is created
And no WAHA call is made
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Atomic agent + first version creation | POST + select 2 tables |
| t2 | api | Publish atomic transition | POST + select 3 states in order |
| t3 | api | Cross-ref validation fails | publish with credential.validated_at=null → 422 |
| t4 | api | Edit published version blocked | PATCH version published → 409 |
| t5 | api | Test mode dry_run flag | POST :test + select ai_agent_runs.is_dry_run=true |
| t6 | api | Duplicate creates new agent | POST :duplicate + count agents +1 |
| t7 | api | Pause clears published_version_id | POST :pause + select ai_agents |
| t8 | api | Archive soft deletes | DELETE + select archived_at NOT NULL |
| t9 | rls | Cross-tenant version access blocked | bearer A query version de B → 404 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "api.GET /api/v1/ai/agents"
    response_schema: "{ agents: [...], cursor }"
  - type: api_route
    id: "api.POST /api/v1/ai/agents"
    creates: ["ai_agents row (kind='mcp_agent')", "ai_agent_versions v1 draft"]
  - type: api_route
    id: "api.POST /api/v1/ai/agents/:id/versions"
  - type: api_route
    id: "api.POST /api/v1/ai/agents/:id:publish"
    body: "{ version_id }"
    error_codes: ["credential_not_validated", "channel_session_offline", "tool_id_invalid", "model_not_found"]
  - type: api_route
    id: "api.POST /api/v1/ai/agents/:id/versions/:vid:test"
    body: "{ sample_message: string, sample_contact?: {...} }"
  - type: api_route
    id: "api.POST /api/v1/ai/agents/:id:duplicate"
  - type: api_route
    id: "api.POST /api/v1/ai/agents/:id:pause"
  - type: api_route
    id: "api.GET /api/v1/ai/agents/:id/runs"
  - type: domain_event
    id: "event.ai_agent.published"
    payload_schema: "{ agent_id, version_id, previous_version_id }"
```

#### Definition of Done
- [ ] All ACs pass
- [ ] Test mode uses temporary stub until S-13.08 (flag `INTERNAL_AGENT_RUN_STUB=true`)
- [ ] Commit `feat(EPIC-13): agents CRUD + versions + publish [wave 6]`

---

### S-13.07 — Worker `agent-dispatcher` (cron + matching + concurrency)

**Points**: 4 | **Priority**: P0 | **Deps**: S-13.06 | **FR refs**: Spec 10 §5

#### Contexto
Cron worker that consumes `event_log` `ai_agent.dispatch_requested`, chooses top-priority match agent, validates budget + rate limit, creates `ai_agent_runs` row and triggers `/api/internal/agents/run`. Competition guaranteed by partial unique index. Multi-agent: N published in the same session; dispatcher chooses 1 via priority + created_at.

#### Files to create
- `app/api/v1/cron/agent-dispatcher/route.ts` — cron handler
- `lib/ai/dispatcher/index.ts` — `dispatchAgents()` algoritmo principal
- `lib/ai/dispatcher/triggers.ts` — `triggerMatches()` (events, ignore_groups, ignore_self, keyword_regex, business_hours)
- `lib/ai/dispatcher/budget.ts` — `checkTenantBudget()` reusing ai_budgets

#### Files to modify
- `vercel.json` — add cron `*/1 * * * *` to dispatcher (Vercel does not support sub-minute, processes batch)

#### Implementation steps (sequential)
1. Cron entrypoint valida `X-Cron-Secret`
2. Pull events `is null processed_at`, limit 100, lock with `for update skip locked`
3. For each event:
   - Load message + conversation
   - Query candidatos: `JOIN ai_agent_versions ON published_version_id WHERE channel_session_id=$ AND archived_at IS NULL ORDER BY priority DESC, created_at ASC`
   - Filter via `triggerMatches()`
   - Top match (LIMIT 1) — or skip if empty
   - Concurrency guard: `INSERT INTO ai_agent_runs ... ON CONFLICT (conversation_id) WHERE status='running' DO NOTHING` — se 0 rows affected, skip
   - Budget check via `ai_budgets`
   - Rate limit Upstash: `ai-runs:${org_id}` 60/min default
   - Fire-and-forget POST `/api/internal/agents/run` com `INTERNAL_SECRET`
4. Mark event `processed_at` com `metadata.outcome` (dispatched, no_match, conv_busy, budget_exceeded, rate_limited)

#### Acceptance Criteria

```gherkin
Given event_log has ai_agent.dispatch_requested unprocessed
And 2 agents are published on the same channel_session: A (priority=10), B (priority=5)
When dispatcher runs
Then exactly 1 ai_agent_runs row is created with agent_id=A
And event is marked processed_at with outcome='dispatched'
```

```gherkin
Given a conversation with active running run
When a new dispatch event arrives for same conversation
Then no new run is created
And event marked outcome='conv_busy'
```

```gherkin
Given organization budget is exhausted (current_month_consumed_cents >= max)
When dispatcher processes event
Then no run is created
And event marked outcome='budget_exceeded'
And Sentry warn 'ai_budget_exceeded' captured
```

```gherkin
Given trigger_config { filters: { ignore_groups: true } }
When inbound is from chat_id ending with @g.us
Then triggerMatches returns false
And event marked outcome='no_match'
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | worker | Multi-agent priority | seed 2 agents, run dispatcher, assert agent_id |
| t2 | worker | Concurrency guard | seed running run + dispatch → 1 ainda |
| t3 | worker | Group filter | inbound @g.us → no_match |
| t4 | worker | Self filter | inbound fromMe=true → no_match |
| t5 | worker | Keyword regex | inbound matching/not matching → match/no_match |
| t6 | worker | Business hours | mock now() outside window → no_match |
| t7 | worker | Budget block | budget exhausted → outcome budget_exceeded |
| t8 | worker | Rate limit | 70 events same org/min → 60 dispatch + 10 requeue |

#### Architecture contracts emitted

```yaml
exposes:
  - type: worker
    id: "worker.agent-dispatcher"
    schedule: "*/1 * * * *"
    consumes: "event.ai_agent.dispatch_requested"
    produces:
      - "ai_agent_runs row (status='pending')"
      - "POST /api/internal/agents/run (fire-and-forget)"
  - type: shared_lib
    id: "lib.ai.dispatcher.triggers"
    exports: ["triggerMatches"]
```

#### Definition of Done
- [ ] All ACs pass
- ~~Cron registered at `vercel.json`~~ — **outdated**: `vercel.json` does not exist in this repository; scheduling is from the service `scheduler` of `docker-compose.prod.yml`
- [ ] Sentry monitors `ai_dispatcher.no_match` if ratio > 30% (alarm info)
- [ ] Commit `feat(EPIC-13): agent-dispatcher worker [wave 7]`

---

### S-13.08 — Endpoint `/api/internal/agents/run` (ToolLoopAgent runtime)

**Points**: 6 | **Priority**: P0 | **Deps**: S-13.04, S-13.05, S-13.07 | **FR refs**: Spec 10 §6

#### Contexto
Epic heart. Runs `ToolLoopAgent` of Vercel AI SDK v6 with tools MCP. Manages budgets in 3 layers (`stepCountIs`, `prepareStep` token+cost), sends response via WAHA, detects handoff (tool or sentinel), persists trace, emits events. Not in `/api/v1/` — internal, authenticated by `INTERNAL_SECRET`.

#### Files to create
- `app/api/internal/agents/run/route.ts` — endpoint runtime
- `lib/ai/runtime/agent.ts` — `runAgent(run_id)` main function
- `lib/ai/runtime/history.ts` — `loadHistoryWithBudget(conv, msgWindow, tokenWindow)`
- `lib/ai/runtime/cost.ts` — `computeCost(provider, model, usage)` lookup `ai_models`
- `lib/ai/runtime/tools.ts` — `pickToolsFromMcp(client, tool_ids)` + handoff tool injection
- `lib/ai/runtime/mcp_token.ts` — `mintEphemeralToken(org_id, run_id, ttl=300)`
- `lib/ai/runtime/handoff.ts` — `finalizeHandoff(run, reason, urgency, result?)`
- `lib/ai/runtime/finalize.ts` — `finalizeRun(run, status, error?, result?)`
- `lib/ai/runtime/serialize.ts` — `serializeStep(step)` para `tool_calls` jsonb
- `lib/waha/send.ts` — `sendWAHA(session_id, chat_id, text)` (if it doesn't already exist from EPIC-03)

#### Files to modify
- `app/api/v1/ai/agents/[id]/versions/[vid]/test/route.ts` — remover stub, chamar runtime real com `is_dry_run=true`

#### Implementation steps (sequential)
1. Endpoint valida `X-Internal-Secret`
2. Load run + version + decrypt credential
3. Update run status → 'running'
4. Setup MCP client with ephemeral bearer (S-13.04 token mint)
5. Carregar history sliding window (msg + token aware)
6. Load inbound message
7. **Deterministic sentinel**: regex match on `version.handoff_keywords` in inbound.body → call `finalizeHandoff('keyword_match')`, return
8. Build `ToolLoopAgent`:
   - `model: gateway('${provider}/${model}', { apiKey })`
   - `system: version.system_prompt`
   - `tools: { ...mcpTools, [handoff_tool_enabled && 'crm_request_human_handoff']: ... }`
   - `stopWhen: [stepCountIs(version.max_steps)]`
   - `prepareStep`: enforce token+cost budget, persist trace incremental
9. `agent.generate({ messages: [...history, { role: 'user', content: inbound.body }] })`
10. Detectar tool call de handoff em `result.steps` → `finalizeHandoff('agent_invoked_tool')`
11. Otherwise: if `!is_dry_run` → `sendWAHA(session_id, chat_id, result.text)`
12. `finalizeRun(run, 'completed', null, result)`:
    - Update metricas (tokens, cost, latency, steps_count)
    - `tool_calls: result.steps.map(serializeStep)` (limpar PII em args)
    - Insert outbound message (se !dry_run)
    - Insert event_log `ai_agent.run_completed`
    - Audit log
13. Try/catch global: erros → `finalizeRun(run, 'failed', err)`

#### Acceptance Criteria

```gherkin
Given a run with version that has tool_ids=['crm_search_contacts', 'crm_get_conversation_history', 'crm_request_human_handoff']
And inbound message "Quanto é X?"
When POST /api/internal/agents/run with run_id
Then ToolLoopAgent runs the loop with those 3 tools available
And final text is sent via WAHA sendText to inbound.chat_id with version.channel_session_id
And ai_agent_runs row updated to status='completed' with tokens_in, tokens_out, cost_cents, latency_ms, tool_calls jsonb
And messages has new outbound row with body=result.text, sent_by='ai_agent', metadata.run_id
And event_log has ai_agent.run_completed
```

```gherkin
Given a run with inbound "falar com humano agora"
When runtime starts
Then sentinela bypasses LLM
And conversations.assigned_user_id is set
And run.status='handoff' with abort_reason='keyword_match'
And no LLM call was made (cost_cents=0 in run)
```

```gherkin
Given an agent that gets stuck calling tools
When step count exceeds version.max_steps
Then run aborts with status='aborted', abort_reason='max_steps_reached'
And final response was NOT sent
```

```gherkin
Given budget cost_budget_cents=10
When prepareStep callback detects total cost > 10
Then run aborts with status='aborted', abort_reason='cost_budget_exceeded'
```

```gherkin
Given is_dry_run=true (test mode)
When run completes
Then no WAHA sendText call is made
And no outbound message row is created
And response includes full trace
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | runtime | Happy path | seed run + inbound, exec, assert outbound + event |
| t2 | runtime | Sentinel handoff | inbound matching keyword → handoff without LLM |
| t3 | runtime | Tool handoff | mock LLM call tool → conversation assigned |
| t4 | runtime | Max steps abort | mock LLM forever-loop → abort step_count_reached |
| t5 | runtime | Token budget abort | mock huge prompts → abort token_budget_exceeded |
| t6 | runtime | Cost budget abort | model expensive → abort cost_budget_exceeded |
| t7 | runtime | Dry run no WAHA | is_dry_run=true → 0 WAHA calls captured |
| t8 | adversarial | API key leak | Sentry capture → 0 occurrences plaintext |
| t9 | runtime | Invalid credential aborts | credential.validated_at=null → run.status='failed', error_code='credential_invalid' |

#### Architecture contracts emitted

```yaml
exposes:
  - type: internal_endpoint
    id: "endpoint.internal /api/internal/agents/run"
    auth: "X-Internal-Secret header"
    body: "{ run_id }"
    timeout: 300s
  - type: shared_lib
    id: "lib.ai.runtime.agent"
    exports: ["runAgent"]
  - type: shared_lib
    id: "lib.ai.runtime.cost"
    exports: ["computeCost"]
  - type: shared_lib
    id: "lib.ai.runtime.history"
    exports: ["loadHistoryWithBudget"]
  - type: domain_event
    id: "event.ai_agent.run_started"
  - type: domain_event
    id: "event.ai_agent.run_completed"
    payload: "{ run_id, status, tokens_in, tokens_out, cost_cents, latency_ms, steps_count }"
  - type: domain_event
    id: "event.ai_agent.handoff_triggered"
    payload: "{ run_id, conversation_id, reason, urgency, source: 'tool'|'keyword' }"
```

#### Definition of Done
- [ ] All ACs pass
- ~~`vercel.json` sets `maxDuration: 300` to `/api/internal/agents/run`~~ — **outdated**: `vercel.json` does not exist in this repository, and the route runs inside the `app` compose container, not in a serverless function with a duration ceiling
- [ ] Sentry structured breadcrumbs (without full tool args — just name+latency+error)
- [ ] Smoke test on CI: run real with fake provider mock → 0 plaintext leaks
- [ ] Commit `feat(EPIC-13): agent runtime ToolLoopAgent [wave 8]`

---

### S-13.09 — Webhook WAHA hook → event_log dispatch

**Points**: 1 | **Priority**: P0 | **Deps**: S-13.07 | **FR refs**: Spec 10 §4.6

#### Contexto
Tiny wave: extends the existing WAHA webhook (EPIC-03) to issue `event_log` `ai_agent.dispatch_requested` after inserting inbound message. Non-group, non-fromMe messages only. Does not block the webhook (handler returns 200 < 500ms).

#### Files to modify
- `app/api/v1/webhooks/waha/route.ts` — add emission after insert message

#### Implementation steps (sequential)
1. After successful inbound message INSERT (without 23505 conflict)
2. Validar `kind='inbound'`, `!chat_id.endsWith('@g.us')`, `!from_me`
3. Insert `event_log` in fire-and-forget batched with the main transaction:
   ```ts
   await admin.from('event_log').insert({
     organization_id, event_type: 'ai_agent.dispatch_requested',
     payload: { conversation_id, contact_id, channel_session_id, inbound_message_id }
   })
   ```
4. Do not fail webhook if event_log insert fails (Sentry capture, return 200)

#### Acceptance Criteria

```gherkin
Given a WAHA webhook POST with inbound message (non-group, non-self)
When the webhook handler processes successfully
Then a new event_log row exists with event_type='ai_agent.dispatch_requested'
And payload includes conversation_id, contact_id, channel_session_id, inbound_message_id
And response was 200 OK in under 500ms
```

```gherkin
Given a WAHA webhook from a group chat (chat_id ending @g.us)
When processed
Then NO event_log row is created
And the existing message.received event is still emitted (legacy)
```

```gherkin
Given event_log INSERT fails (e.g. transient DB issue)
When webhook is processed
Then webhook still returns 200 (fire-and-forget)
And Sentry captures the failure
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Inbound non-group emits event | POST webhook + select event_log |
| t2 | api | Group inbound skipped | POST webhook chat_id @g.us + assert no event |
| t3 | api | fromMe skipped | POST webhook fromMe=true + assert no event |
| t4 | api | Latency p99 < 500ms | k6 load test 100 webhooks |
| t5 | api | Event_log fail doesn't fail webhook | mock insert fail → 200 + Sentry |

#### Architecture contracts emitted

```yaml
exposes:
  - type: domain_event
    id: "event.ai_agent.dispatch_requested"
    emitted_by: "POST /api/v1/webhooks/waha"
    payload_schema: "{ conversation_id, contact_id, channel_session_id, inbound_message_id }"
    filters: ["non-group", "non-fromMe", "kind=inbound"]
```

#### Definition of Done
- [ ] All ACs pass
- [ ] Webhook latency did not regress (k6 baseline)
- [ ] Commit `feat(EPIC-13): WAHA webhook emits dispatch event [wave 9]`

---

### S-13.10 — UI Lista agentes + Credentials

**Points**: 4 | **Priority**: P0 | **Deps**: S-13.05, S-13.06 | **FR refs**: Spec 12 §2, §7

#### Contexto
First screens: `/ai/agents` (list with cards, filters, actions menu) and `/ai/credentials` (BYO keys management, creation modal). Adds "AI Agents" item to the sidebar. Server Components for fetch, Client Components for interactivity. Server Actions for mutations.

#### Files to create
- `app/(app)/ai/agents/page.tsx` — Server Component lista
- `app/(app)/ai/agents/_components/AgentsList.tsx`
- `app/(app)/ai/agents/_components/AgentCard.tsx`
- `app/(app)/ai/agents/_components/AgentRowMenu.tsx` (Client)
- `app/(app)/ai/agents/_components/AgentsListFilters.tsx` (Client)
- `app/(app)/ai/agents/_components/AgentStatusBadge.tsx`
- `app/(app)/ai/agents/_actions.ts` — Server Actions duplicateAgent, pauseAgent, archiveAgent, renameAgent
- `app/(app)/ai/credentials/page.tsx` — Server Component
- `app/(app)/ai/credentials/_components/CredentialsList.tsx`
- `app/(app)/ai/credentials/_components/CredentialCard.tsx`
- `app/(app)/ai/credentials/_components/AddCredentialDialog.tsx` (Client, modal)
- `app/(app)/ai/credentials/_actions.ts` — addCredentialAction, deleteCredentialAction, revalidateCredentialAction
- `hooks/useAgents.ts`, `hooks/useCredentials.ts`

#### Files to modify
- `components/Sidebar.tsx` (or equivalent) — add "AI Agents" item between Pipelines and Settings

#### Implementation steps (sequential)
1. Sidebar entry com Phosphor icon `Robot`
2. Page `/ai/agents` Server Component fetch via `GET /api/v1/ai/agents`
3. AgentCard shows: name, status badge, priority, session, model, metrics today (counts), trigger summary
4. Empty state with CTA "+ New agent"
5. Filters via `useQueryState` (status, session, search)
6. Menu actions: Edit (link), Duplicate, Rename (inline modal), Pause/Unpause, Archive (confirmation modal)
7. Page `/ai/credentials` list by provider in sections
8. Modal Add: form validado Zod, "Salvar e validar" feedback
9. Delete blocked if in use (UI disabled + tooltip "In use by X agents")
10. RBAC: viewer read-only (no CTAs), manager full-read, admin write

#### Acceptance Criteria

```gherkin
Given an admin with no agents
When navigating to /ai/agents
Then page shows empty state with CTA "+ Novo agente"
```

```gherkin
Given an admin with 3 agents (1 published, 1 paused, 1 draft)
When navigating to /ai/agents
Then 3 cards render with correct status badges (🟢, ⚪, 🟡)
And filters work (filter by status='published' shows 1)
```

```gherkin
Given an admin
When clicking menu > Duplicar on an agent
Then a new agent appears in the list with name "{original} (cópia)"
And status is draft
```

```gherkin
Given a viewer
When navigating to /ai/agents
Then list renders read-only
And no "+ Novo" button is visible
And menu actions (duplicate, archive) are not visible
```

```gherkin
Given an admin
When navigating to /ai/credentials and clicking "+ Adicionar credencial" with provider=anthropic, label="Prod", api_key="sk-ant-..."
Then POST /api/v1/ai/credentials is called
And toast shows "Credencial salva. Validando..."
And after async validation toast updates to "Validada — N modelos disponíveis"
And row appears with last4
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Lista renderiza | Playwright /ai/agents + assert cards |
| t2 | ui | Filtros funcionam | click filtro + assert count |
| t3 | ui | Duplicate funciona | click + reload + assert +1 |
| t4 | ui | RBAC viewer read-only | login viewer + assert no CTAs |
| t5 | ui | Modal credential add → toast | exec + assert toast |
| t6 | ui | Delete blocked if in use | UI shows disabled + tooltip |
| t7 | ui | Empty state | agentless user → empty CTA |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "hook.useAgents"
    signature: "(filters?) => { agents, isLoading, error, refetch }"
  - type: react_hook
    id: "hook.useCredentials"
    signature: "() => { credentials, isLoading, error }"
  - type: react_component
    id: "ui.<AgentCard>"
  - type: react_component
    id: "ui.<AgentStatusBadge>"
    props: "{ status: 'published'|'draft'|'paused'|'invalid' }"
  - type: page_route
    id: "/app/ai/agents"
  - type: page_route
    id: "/app/ai/credentials"
```

#### Definition of Done
- [ ] All ACs pass
- [ ] Sidebar entry visible com role-aware
- [ ] Empty/loading/error states implementados
- [ ] Mobile responsivo (single column < 768px)
- [ ] Commit `feat(EPIC-13): UI lista agentes + credentials [wave 10]`

---

### S-13.11 — UI Edit agent (main configuration form)

**Points**: 5 | **Priority**: P0 | **Deps**: S-13.10, S-13.04 | **FR refs**: Spec 12 §3

#### Contexto
Full configuration screen with two-column form, all sections: Identification, Provider+Model, Credential, Limits, Prompt (with token counter), Tools (checklist via `GET /api/v1/mcp/tools`), WhatsApp session, Triggers (events + filters + time), Handoff. Save/publish states (clean/dirty/draft saved/invalid). Confirmation modal for publish with diff vs current version.

#### Files to create
- `app/(app)/ai/agents/[id]/page.tsx` — Server Component com tabs
- `app/(app)/ai/agents/new/page.tsx` — wrapper que reutiliza AgentForm vazio
- `app/(app)/ai/agents/[id]/_components/AgentTabs.tsx` (Client) — Configuration | Test | Runs | History
- `app/(app)/ai/agents/[id]/_components/AgentForm.tsx` (Client, react-hook-form)
- `app/(app)/ai/agents/[id]/_components/ModelPicker.tsx`
- `app/(app)/ai/agents/[id]/_components/CredentialPicker.tsx`
- `app/(app)/ai/agents/[id]/_components/ToolPicker.tsx`
- `app/(app)/ai/agents/[id]/_components/TriggerEditor.tsx`
- `app/(app)/ai/agents/[id]/_components/HandoffKeywordsInput.tsx`
- `app/(app)/ai/agents/[id]/_components/PublishConfirmDialog.tsx`
- `app/(app)/ai/agents/[id]/_actions.ts` — saveAgentDraftAction, publishAgentAction
- `lib/ui/TokenCounter.tsx` — gpt-tokenizer reativo
- `hooks/useAgent.ts`

#### Implementation steps (sequential)
1. Page `[id]/page.tsx` Server Component fetch agent + last draft + published version
2. Tabs Component (Client): maintains state locally, first tab = Configuration
3. AgentForm with react-hook-form + Zod resolver (same Spec 10 schema)
4. ModelPicker fetch `/ai/providers/{p}/models` quando provider muda
5. CredentialPicker filters by provider, shows status (validated/invalid)
6. ToolPicker groups by category (Reading, Writing, Specials), checklist
7. TriggerEditor: events checklist + filtros (groups/self/keyword/business hours)
8. HandoffKeywordsInput: input chips with default autocomplete
9. TokenCounter on system_prompt (debounce 200ms, gpt-tokenizer on client)
10. Estados:
    - Track form.formState.isDirty
    - Compare current values with published version → habilita Publish
    - Cross-ref validations: credential validated, channel session working — block publish with tooltip
11. PublishConfirmDialog: mostra diff (modelo, tools added/removed, prompt token delta)
12. saveAgentDraftAction → POST `/versions` (creates new draft) or PATCH if existing draft of the same number
13. publishAgentAction → POST `:publish`

#### Acceptance Criteria

```gherkin
Given an admin in /ai/agents/new
When all required fields are filled and "Salvar rascunho" is clicked
Then a new agent is created with kind='mcp_agent' and version v1 status='draft'
And page redirects to /ai/agents/:id with toast success
```

```gherkin
Given an admin editing an agent with v3 published, no draft yet
When changes are made and "Salvar rascunho" is clicked
Then version v4 status='draft' is created
And badge shows "Publicado v3 + Rascunho v4"
And "Publicar v4" button is enabled
```

```gherkin
Given a draft v4 with credential whose validated_at IS NULL
When clicking "Publicar v4"
Then publish button shows tooltip "Credencial Anthropic não validada"
And button is disabled
```

```gherkin
Given a valid draft
When clicking "Publicar v4" and confirming in dialog
Then POST :publish is called
And badge updates to "Publicado v4" without draft
And toast "v4 publicada e ativa"
```

```gherkin
Given an admin editing prompt
When typing in the textarea
Then token counter updates with debounce 200ms
And shows token count vs context window with warning at >80%
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Form valid required | submit without name → error |
| t2 | ui | ModelPicker muda com provider | switch anthropic → openai, models updated |
| t3 | ui | CredentialPicker filters | provider=openai → only shows credentials openai |
| t4 | ui | Save creates draft | save + reload + assert v existe |
| t5 | ui | Atomic publish | publish + assert badge published_version_id changed |
| t6 | ui | Token counter | type a long prompt → count updates |
| t7 | ui | Publish blocked invalid | credential invalid → button disabled tooltip |
| t8 | ui | Publish dialog diff | mostra diff visual |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "hook.useAgent"
    signature: "(id) => { agent, publishedVersion, draftVersion, mutate }"
  - type: react_component
    id: "ui.<AgentForm>"
  - type: react_component
    id: "ui.<ToolPicker>"
    props: "{ availableTools: McpToolMeta[], value: string[], onChange }"
  - type: react_component
    id: "ui.<ModelPicker>"
  - type: react_component
    id: "ui.<TriggerEditor>"
  - type: server_action
    id: "saveAgentDraftAction"
  - type: server_action
    id: "publishAgentAction"
```

#### Definition of Done
- [ ] All ACs pass
- [ ] Form keyboard-accessible (Tab nav, Esc dismisses dialogs)
- [ ] Skeleton durante save/publish
- [ ] Commit `feat(EPIC-13): UI agent edit form [wave 11]`

---

### S-13.12 — UI Test mode + Runs (realtime) + History

**Points**: 4 | **Priority**: P0 | **Deps**: S-13.08, S-13.11 | **FR refs**: Spec 12 §4, §5, §6

#### Contexto
Last 3 tabs of the detail. Test panel sends sample message via `:test` and renders trace step-by-step. Runs tab shows log paginated with Supabase Realtime (toast in new run). History tab compares versions side-by-side.

#### Files to create
- `app/(app)/ai/agents/[id]/_components/TestPanel.tsx` (Client)
- `app/(app)/ai/agents/[id]/_components/RunTrace.tsx` (recursive, expandable by step)
- `app/(app)/ai/agents/[id]/_components/RunsTable.tsx` (Client, com Realtime)
- `app/(app)/ai/agents/[id]/_components/RunDetailDrawer.tsx`
- `app/(app)/ai/agents/[id]/_components/VersionHistory.tsx`
- `app/(app)/ai/agents/[id]/_components/VersionDiff.tsx`
- `hooks/useAgentRuns.ts` — TanStack Query + Realtime channel
- `app/(app)/ai/agents/[id]/_actions.ts` — testAgentAction (already extended), revertToVersionAction

#### Implementation steps (sequential)
1. TestPanel: textarea sample message + optional contact data + "Run test" button
2. testAgentAction → `:test` endpoint + returns run with trace
3. RunTrace: render list of steps; each step expandable with tool_name, args (JSON syntax highlight), result (truncated), latency, error
4. Show "Message that WOULD be sent" at the end
5. RunsTable: TanStack Query with `useAgentRuns(agentId)` + Supabase Realtime channel `ai_agent_runs:agent_id=eq.X` (subscribe while the tab is open, unsubscribe when switching)
6. Toast on insert/update event
7. RunDetailDrawer: mesma RunTrace UI + links "Ver conversa", "Ver inbound"
8. VersionHistory: timeline visual das versions
9. VersionDiff: react-diff-viewer for system_prompt, tabs adds/removes, provider/model/limits change table
10. Revert: creates a new version identical to the selected one and publishes

#### Acceptance Criteria

```gherkin
Given an admin on tab Test
When entering "Oi, quanto custa X?" and clicking Executar
Then loader shows during ~3s
And trace renders with 2-3 steps showing tool calls
And "Mensagem que SERIA enviada" shows the final text
And no actual WAHA send was made (verified via lack of new outbound message in DB)
```

```gherkin
Given an admin on tab Runs
When a new run completes (simulated via DB insert event)
Then a toast appears
And the table top row updates without page reload
```

```gherkin
Given an admin on tab History with v3 published, v4 draft
When clicking "Diff vs v4" on v3 row
Then a side-by-side diff renders showing prompt changes, tools added/removed, model changes
```

```gherkin
Given an admin
When clicking "Reverter" on v2
Then a new version v5 is created identical to v2 and published
And toast "Revertido para versão equivalente a v2 (publicada como v5)"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Test panel run | submit + assert trace visible + final text |
| t2 | ui | Expandable Trace | click step → expanded |
| t3 | ui | Realtime update | insert run via SQL → toast aparece |
| t4 | ui | Run drawer | click row → drawer opens with full trace |
| t5 | ui | Version diff | click → side-by-side render |
| t6 | ui | Revert flow | click revert v2 → v5 created and published |
| t7 | ui | Test mode has warning cost | UI shows "consumes provider credits" |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "hook.useAgentRuns"
    realtime_channel: "ai_agent_runs:agent_id=eq.X"
  - type: react_component
    id: "ui.<RunTrace>"
    props: "{ run: AiAgentRun, expandable?: boolean }"
  - type: react_component
    id: "ui.<RunsTable>"
  - type: react_component
    id: "ui.<VersionDiff>"
    props: "{ versionA, versionB }"
  - type: realtime_channel
    id: "realtime.ai_agent_runs-{org_id}"
```

#### Definition of Done
- [ ] All ACs pass
- [ ] Realtime subscribe/unsubscribe without leaks
- [ ] Run drawer keyboard accessible
- [ ] Trace renderiza JSON highlight
- [ ] Performance: table with 100 rows does not crash
- [ ] Commit `feat(EPIC-13): UI test + runs + history [wave 12]`
- [ ] **Final wave** — full epic regression suite passes

---

## 6. Regression Suite Cumulative (expected at the end)

| Category | # of tests | Origin |
|---|---|---|
| DB schema + RLS | 9 | S-13.01 |
| REST handlers refactored | 5 | S-13.02 |
| MCP server + read tools | 6 | S-13.03 |
| MCP write + handoff tools | 6 | S-13.04 |
| BYO + AES Credentials | 6 | S-13.05 |
| Agents CRUD + versions + publish | 9 | S-13.06 |
| Worker dispatcher | 8 | S-13.07 |
| Runtime ToolLoopAgent | 9 | S-13.08 |
| Web Hook | 5 | S-13.09 |
| UI list + credentials | 7 | S-13.10 |
| UI edit form | 8 | S-13.11 |
| UI test + runs + history | 7 | S-13.12 |
| **Total** | **85** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| API key leaks in log/Sentry | CRITICAL | Smoke test on IC; Sentry beforeSend strip; refusal in PR review |
| Tool loop infinito custa $$$ | ALTO | stepCountIs + token + cost budget per-run + monthly cap |
| Two agents responding to the same message | CRITICAL | partial unique index + LIMIT 1 dispatcher + adversarial test |
| Mastra/AI SDK function size > 250 MB | MEDIUM | HTTP MCP (in SDK bundle per server); monitor `vercel inspect` |
| Provider deprecated model breaks prod | MEDIUM | `ai_models.deprecated_at`; alert when agent uses deprecated; documented fallback |
| Refactor of S-13.02 breaks existing REST | HIGH | Existing REST suite as gate; rollback plan |
| Realtime subscribe leaks memory | DOWN | unsubscribe explicit no useEffect cleanup; manual testing |
| Webhook latency regresses with new event_log insert | MEDIUM | k6 baseline before/after; fire-and-forget pattern |

## 8. New architectural decisions this epic introduces

- **ADR-14**: `_handler.ts` extracted by resource — Route Handlers become thin wrappers; MCP tools call handlers via the same function (DRY audit/RLS/Zod). Convention: `app/api/v1/<resource>/_handler.ts` exports `<verb><Resource>Handler({input, actor})`.
- **ADR-15**: `actor_type='ai_agent'` in audit log + handlers; api_audit_log captures origin of mutation (human vs automatic).
- **ADR-16**: Versioning Save/Publish — `published_version_id` pointer atomic; never edit version `published`.
- **ADR-17**: Provider keys BYO cifradas AES-GCM com `AI_CRED_AES_KEY` em env; rotation playbook anual.
- **ADR-18**: Coexistence `kind` in `ai_agents` — `rag_bot` (legacy) vs `mcp_agent` (new) in the same schema.
- **ADR-19**: Ephemeral token bearer (TTL 5min) minted by agent run for MCP — `actor_type='ai_agent'`, `agent_run_id` in scope.

## 9. Anexos

- **Canonical Specs** (required reading):
  - `docs/specs/10-spec-ai-agents-runtime.md` — schema, endpoints, runtime
  - `docs/specs/11-spec-mcp-server-internal.md` — catalog MCP, transport, auth
  - `docs/specs/12-spec-ai-agents-ui.md` — screens, flows, wireframes
- **Research dossier** (stack decision):
  - `~/tino-ai/Tino/research/pre-development/ai-agent-framework-deskcomm-whatsapp/00-brief.md` ... `09-handoff.md`
- **Reference Specs** (consumed):
  - Spec 01 (auth/RBAC/api_tokens)
  - Spec 03 (WAHA + channel_sessions + webhook)
  - Spec 04 (pipelines + lead activities)
  - Spec 05 (legacy IA-RAG — `ai_agents` base)
  - Spec 07 (default events/workers)
  - Spec 09 (frontend-backend integration)
- **Reconciliation log**: new R-XX entries will be created for ADR-14 to ADR-19 at the end of the epic
- **Relevant memory**: `feedback_subagent_atomic_commits` (1 commit per wave), `project_design_system_locked` (Sage + Atkinson), `feedback_admin_mfa` (admin requires MFA for sensitive actions)
