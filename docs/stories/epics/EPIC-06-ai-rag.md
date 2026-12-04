---
epic_id: EPIC-06-ai-rag
epic_name: AI Agent + RAG + Sentiment + Handoff
priority: P0
estimated_waves: 12
estimated_total_points: 42
depends_on: [EPIC-00, EPIC-01, EPIC-03]
exposes_contracts:
  - "worker.ai-response-worker"
  - "worker.ai-sentiment-worker"
  - "worker.rag-indexer"
  - "worker.handoff-orchestrator"
  - "api.POST /api/v1/ai/agents"
  - "api.POST /api/v1/ai/knowledge/sources"
  - "api.GET /api/v1/ai/usage"
  - "api.GET /api/v1/ai/budget"
  - "realtime.ai-budget-{org_id}"
  - "event.ai.responded"
  - "event.ai.handoff_triggered"
  - "event.ai.sentiment_alert"
  - "event.ai.budget_warning"
  - "event.ai.budget_throttled"
status: pending
created_at: 2026-04-28
owner: Rafael Melgaço
---

# EPIC-06 — AI Agent + RAG + Sentiment + Handoff

> **For epic-executor**: read this entire file before any wave. The stories are in order of dependency. Each story = 1 wave. Don't skip orders even if they seem independent — `Deps:` is the law. Every LLM call goes through **Vercel AI Gateway with template strings** (Spec 05 §2.1) — never import `@anthropic-ai/sdk`. Every query in `pgvector` filters `organization_id` in programmatic layer **and** RLS (defense in depth — Spec 05 §5.3).

## 1. Objetivo

Deliver the DeskcommCRM conversational AI layer: bot that responds inbounds via Sonnet 4.6 with RAG context (4 sources), parallel sentiment classifier via Haiku 4.5, handoff orchestrator with 4 OR-logical triggers (IA-05), versioned ingestion pipeline for FAQ/Policy/Catalog Nuvemshop/Resolved conversations, agents/knowledge/usage configuration UI and monthly budget enforcement per tenant (alarm 80%, throttle 100%). In the end, an inbound conversation with an active bot receives an AI response in <3s p95 or a handoff registered in activity, with a cost prorated per tenant at `ai_invocations`.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Inbound in conversation with `force_human=false`, `is_blocked=false`, within the 24h window, active agent and budget OK → bot responds via WhatsApp with `messages.metadata.ai_generated=true` and `citations[]` populated when RAG hit
- [ ] Sentiment score persisted at `messages.metadata.sentiment_score` (0-1) for all inbound with body text
- [ ] G1 (human request regex), G2 (`sentiment_score < threshold`), G3 (`confidence < threshold` or uncertainty marker), G4 (legal regex OR `stage.requires_human=true`) trigger handoff: `conversations.status='pending'`, activity `handoff_triggered`, event `ai.handoff_triggered`, broadcast realtime
- [ ] Bot **does not resume** after handoff (IA-06) until attendant clicks "Pass to IA"
- [ ] Automatic re-indexing <30s p95 after `nuvemshop.product_synced` (IA-11) or `knowledge_source.updated`
- [ ] Ingestion pipelines working: FAQ markdown via UI, Policy PDF/MD via upload, Catalog Nuvemshop via event consumer, Conversations resolved opt-in with anonymizer (CPF/email/phone/CEP/name) — all versioned in `ai_knowledge_versions` with atomic swap
- [ ] Pages `/app/ai/agents`, `/app/ai/agents/[id]`, `/app/ai/knowledge/sources`, `/app/ai/usage` funcionais
- [ ] Trigger at `ai_invocations` keeps `ai_budgets.current_month_consumed_cents` updated; cron emits `ai.budget_warning` at 80% and `ai.budget_throttled` at 100% with `is_throttled=true`
- [ ] Citations debug toggle displays `metadata.citations[]` in `ChatThread` for AI-generated messages
- [ ] Cross-tenant isolation audited: tenant A never receives chunk/invocation/budget from B (RLS + programmatic filter on `retrieve_top_k_chunks`)
- [ ] Regression suite cobre 4 workers + 5 API routes + UI + budget enforcement

## 3. Prerequisites

- Epics anteriores completos: `EPIC-00`, `EPIC-01`, `EPIC-03`
- Supabase migrations applied: 0001-0007 + a new migration for this epic with tables `ai_agents`, `ai_knowledge_sources`, `ai_chunks`, `ai_knowledge_versions`, `ai_invocations`, `ai_pricing`, `ai_budgets` (Spec 05 §3)
- Postgres extensions: `vector`, `pg_trgm`, `pgcrypto` enabled
- Env variables: `AI_GATEWAY_API_KEY`, `AI_GATEWAY_BASE_URL`, `OPENAI_API_KEY` (fallback embedding), `SUPABASE_SERVICE_ROLE_KEY` (the `EVENT_LOG_WORKER_ENABLED` that this line requested was removed on 2026-08-25 — it never had a reader, and the handlers loop today lives in the worker, with rhythm at `EVENT_LOG_DRAIN_*`)
- Buckets Storage: `ai-policy/` (privado), `ai-logs/` (privado, 90d hot)
- Dev server running on `localhost:3001`
- Playwright MCP connected for QA
- Vercel AI SDK v6 installed (`ai`, `@ai-sdk/openai` optional for embeddings)

## 4. Architecture Contracts

### 4.1 Contracts consumidos (de epics anteriores)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | `useAuth()` in pages /app/ai/* |
| `db.organizations` | db_table | EPIC-00 mig 0001 | FK on all tables `ai_*` |
| `db.fn_user_org_ids` | db_function | EPIC-00 | Base of RLS policies `ai_*` |
| `db.event_log` | db_table | EPIC-00 | Workers consume `message.received`, `nuvemshop.product_synced`, `knowledge_source.updated` |
| `db.conversations` | db_table | EPIC-03 | Worker updates `status`, `last_handoff_at`, `bot_silenced_until` |
| `db.messages` | db_table | EPIC-03 | Worker inserts outbound bot + writes `metadata.sentiment_score`/`citations` |
| `db.contacts` | db_table | EPIC-05 (lookup via EPIC-03) | Bot reads `is_blocked`, `force_human`, `tags` |
| `db.crm_lead_activities` | db_table | EPIC-04 | Polymorphic Activity `ai_responded`, `handoff_triggered` |
| `db.crm_stages` | db_table | EPIC-04 | G4 reads `stage.requires_human` |
| `event.message.received` | domain_event | EPIC-03 | Bot main trigger + sentiment |
| `event.message.send_requested` | domain_event | EPIC-03 | Bot sends dispatcher WAHA to send |
| `event.nuvemshop.product_synced` | domain_event | EPIC-07 (stub on MVP-B if not ready yet) | Re-indexes catalog |
| `realtime.org-{org_id}` | realtime_channel | EPIC-01 | Broadcast `handoff_pending` |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `db.ai_agents` | db_table | S-06.01 | Bot config per tenant |
| `db.ai_knowledge_sources` | db_table | S-06.04 | 4 RAG fonts |
| `db.ai_chunks` | db_table | S-06.04 | Vectors pgvector(1536) |
| `db.ai_invocations` | db_table | S-06.01 | Log of every LLM call |
| `db.ai_budgets` | db_table | S-06.11 | Budget + runtime status |
| `worker.ai-response-worker` | worker | S-06.01 | Consumes `message.received`, produces outbound |
| `worker.ai-sentiment-worker` | worker | S-06.02 | Consumes `message.received`, writes score |
| `worker.handoff-orchestrator` | worker | S-06.03 | 4 OR-logical triggers |
| `worker.rag-indexer` | worker | S-06.04 | Consumes `nuvemshop.product_synced`, `knowledge_source.updated` |
| `api.POST /api/v1/ai/agents` | api_route | S-06.08 | CRUD agents |
| `api.POST /api/v1/ai/knowledge/sources` | api_route | S-06.05/06/07 | Upload FAQ/Policy/conversations opt-in |
| `api.POST /api/v1/ai/knowledge/sources/:id/reindex` | api_route | S-06.09 | Manual re-indexing |
| `api.GET /api/v1/ai/usage` | api_route | S-06.10 | Cost/tokens/latency/handoff metrics |
| `api.GET /api/v1/ai/budget` | api_route | S-06.11 | Status budget |
| `realtime.ai-budget-{org_id}` | realtime_channel | S-06.11 | Alarms 80%/100% |
| `event.ai.responded` | domain_event | S-06.01 | Bot sent response |
| `event.ai.handoff_triggered` | domain_event | S-06.03 | Handoff occurred (any trigger) |
| `event.ai.sentiment_alert` | domain_event | S-06.02 | Low sentiment detected |
| `event.ai.budget_warning` | domain_event | S-06.11 | 80% achieved |
| `event.ai.budget_throttled` | domain_event | S-06.11 | 100% — bot paused |
| `hook.useAgent` | react_hook | S-06.08 | Load/edit agent config |
| `hook.useKnowledgeSources` | react_hook | S-06.09 | Source list + indexing status |
| `hook.useAiUsage` | react_hook | S-06.10 | Cost/token time series |
| `hook.useAiBudget` | react_hook | S-06.11 | Subscribe to `realtime.ai-budget-{org_id}` |
| `ui.<GuardrailsEditor>` | react_component | S-06.08 | jsonb editor with schema |
| `ui.<KnowledgeSourceCard>` | react_component | S-06.09 | Status + reindex |
| `ui.<UsageChart>` | react_component | S-06.10 | Recharts cost/day |
| `ui.<CitationsPanel>` | react_component | S-06.12 | Debug toggle on ChatThread |

## 5. Stories (in order of dependence)

> Each story below becomes ONE wave of the epic-executor. Wave 1 = first story; wave 12 = last. Internal deps respected by order.

---

### S-06.01 — Worker `ai-response-worker` (base pipeline bot)

**Points**: 6 | **Priority**: P0 | **Deps**: (none — first) | **FR refs**: Spec 05 §5, IA-01, IA-02, IA-03

#### Context

Epic story-heart. Creates the complete migration of the tables `ai_*` (Spec 05 §3.1–3.8), the RPC `retrieve_top_k_chunks` (Spec 05 §5.3), the table `ai_pricing` with seed prices Apr/2026, and the worker that consumes `message.received` from `event_log` (push handler, Spec 07). For each inbound: sets up context (last 20 msgs + contact profile + lead vocabulary + RAG top-K=5 with threshold 0.72), invokes Sonnet 4.6 via Vercel AI Gateway with `streamText`, detects mid-stream violation, computes confidence, persists outbound `status='sending'` with `metadata.ai_generated=true`, issues `message.send_requested` to the dispatcher WAHA (EPIC-03). Insert in `ai_invocations` is fire-and-forget. **Decisions already locked**: pgvector (not Supabase Vector), text-embedding-3-small 1536-dim, ivfflat lists=100. Handoff cases (G1/G3/G4 base) are stubs in this wave; logic detailed in S-06.03.

#### Files to create

- `supabase/migrations/0008_ai_rag_schema.sql` — all tables `ai_*`, indexes, RLS policies, RPC `retrieve_top_k_chunks`, RPC `activate_kb_version`, seeds `ai_pricing`
- `lib/ai/gateway.ts` — wrapper over `streamText`/`generateText`/`generateObject`/`embed` with headers `X-AI-Gateway-Tenant-Id`, `X-AI-Gateway-Zero-Retention`
- `lib/ai/embed.ts` — `embedText(content)` via `openai/text-embedding-3-small`, batched
- `lib/ai/cost.ts` — `computeCost(model, promptTokens, completionTokens)` reading `ai_pricing`
- `lib/ai/log-invocation.ts` — fire-and-forget insert into `ai_invocations`
- `workers/ai-response-worker.ts` — handler principal (`buildContext`, `invokeBot`, `postProcess` parcial, `persistAndDispatch`)
- `workers/ai-response-worker.handler.ts` — registro do consumer no event-log dispatcher (EPIC-00 contract)
- `lib/ai/render-system-prompt.ts` — template renderer with placeholders (Spec 05 §11.1)
- `lib/ai/types.ts` — `BotContext`, `BotResponse`, `RagHit`, `Citation`, `PostProcessResult`

#### Files to modify

- `lib/event-log/dispatcher.ts` — registrar `message.received` → `ai-response-worker.handler`
- `package.json` — add `ai@^6`, `@ai-sdk/openai` (embeddings), `gpt-tokenizer`, `zod`

#### Implementation steps (sequential)

1. Migration 0008: create 7 tables + extensions (`vector`, `pg_trgm`, `pgcrypto`) + indexes (including ivfflat) + RLS policies + RPCs + seed pricing + private `ai-logs` bucket
2. `lib/ai/gateway.ts`: factory that reads `AI_GATEWAY_API_KEY`/`AI_GATEWAY_BASE_URL` and injects tenant headers
3. `lib/ai/embed.ts`: `embedText` chamando `embed({ model: "openai/text-embedding-3-small", value })`
4. Worker: implement `buildContext` with guards (`is_blocked`, `force_human`, `isOutsideWindow24h`, `isBudgetExhausted`, recent `last_handoff_at` → skip per IA-06)
5. Retrieval: calls RPC `retrieve_top_k_chunks(p_organization_id, p_kb_version_id, p_embedding, p_k, p_threshold)` — **programmatic filter of `organization_id` is mandatory**
6. `invokeBot` with `streamText`, abort on mid-stream guardrail violation (agent's regex output block)
7. `postProcess` partial: extracts citations from RAG hits, computes confidence (Spec 05 §7.3 composite heuristic); flag `low_confidence` returns stub `action: "handoff"` that will be connected to S-06.03
8. `persistAndDispatch`: insert into `messages` with `status='sending'` + `metadata.ai_generated=true`, activity `ai_responded`, emit `message.send_requested` and `ai.responded`
9. `logInvocation` in `queueMicrotask` — never blocks critical path
10. Smoke test local: enviar inbound mock via SQL `event_log` insert → verificar outbound message inserida + `ai_invocations` row

#### Acceptance Criteria

```gherkin
Given um agent ativo com is_default=true e knowledge version ativa em tenant A
And contact.is_blocked=false e force_human=false
When event_log recebe `message.received` com body "qual o prazo de entrega?"
Then ai-response-worker monta contexto com últimas <=20 msgs e top-K=5 chunks com score >= 0.72
And invoca anthropic/claude-sonnet-4-6 via AI Gateway
And insere outbound em messages com status='sending' e metadata.ai_generated=true
And emite event message.send_requested
And insere row em ai_invocations com invocation_kind='bot_respond' e cost_cents > 0
```

```gherkin
Given um contact com is_blocked=true
When event_log recebe `message.received` desse contact
Then ai-response-worker pula com skip="contact_blocked"
And NÃO insere outbound nem ai_invocations.kind='bot_respond'
```

```gherkin
Given conversa fora da janela 24h (last_inbound_at > 24h)
When ai-response-worker tenta processar
Then aborta com skip="window_24h_expired" (IA-01)
And NÃO chama LLM
```

```gherkin
Given tenant A tem chunk em ai_chunks com organization_id=A
And user logado em tenant B chama RPC retrieve_top_k_chunks com p_organization_id=A
Then retorno é vazio (RLS bloqueia leitura cross-tenant)
And nenhum vector de A vaza para B
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | db | Migration 0008 applies + `vector` extension enabled | `mcp__plugin_supabase_supabase__list_extensions` shows vector |
| t2 | rls | `ai_chunks` RLS blocks cross-tenant access | SQL as user A: `select * from ai_chunks where organization_id = 'B-uuid'` returns 0 |
| t3 | worker | Inbound with active agent generates outbound in <3s | Insert mock in `event_log` + poll `messages` table |
| t4 | api | `ai_invocations` records cost_cents calculated from `ai_pricing` | Verify `cost_cents = (prompt_tokens * 300 + completion_tokens * 1500) / 1e6` for Sonnet |
| t5 | guard | `is_blocked=true` skipa bot | SQL set `contacts.is_blocked=true`, emit event, verificar zero outbounds |
| t6 | rag | Top-K respeita `rag_top_k` do agent.config | Set `rag_top_k=3`, verificar `ai_invocations.citations.length <= 3` |

#### Architecture contracts emitted

```yaml
exposes:
  - type: db_table
    id: "ai_agents"
    columns: [id, organization_id, name, is_active, is_default, model, system_prompt, config, guardrails, active_kb_version_id]
  - type: db_table
    id: "ai_chunks"
    columns: [id, organization_id, knowledge_source_id, kb_version_id, content, embedding, metadata]
    notes: "vector(1536), ivfflat lists=100, RLS via fn_user_org_ids"
  - type: db_table
    id: "ai_invocations"
    columns: [id, organization_id, agent_id, conversation_id, message_id, invocation_kind, model, prompt_tokens, completion_tokens, latency_ms, cost_cents, citations, finish_reason]
  - type: db_function
    id: "retrieve_top_k_chunks"
    signature: "(p_organization_id uuid, p_kb_version_id uuid, p_embedding vector(1536), p_k int, p_threshold real) → table"
    notes: "security definer + filtro programático de org_id"
  - type: worker
    id: "ai-response-worker"
    consumes: ["message.received"]
    emits: ["message.send_requested", "ai.responded"]
  - type: domain_event
    id: "ai.responded"
    payload: "{ message_id, conversation_id, agent_id, confidence, citations[] }"
```

#### Decisions to record

- **Template strings, never imports**: `"anthropic/claude-sonnet-4-6"` resolves via Gateway. PR with `import Anthropic from "@anthropic-ai/sdk"` is rejected.
- **Programmatic `organization_id` filter on every retrieval** even when RLS applied (defense in depth).
- `ivfflat lists=100` is an MVP decision; revisit HNSW when some tenant passes 100k chunks.

#### Definition of Done

- [ ] All ACs pass
- [ ] Migration 0008 aplicada no Supabase remote
- [ ] Typecheck/lint zero novos erros
- [ ] Smoke test: inbound mock → outbound IA gerado em <3s p95 local
- [ ] Commit `feat(EPIC-06): ai-response-worker base + schema [wave 1]`
- [ ] Architecture contracts no state file

---

### S-06.02 — Worker `ai-sentiment-worker` (paralelo)

**Points**: 3 | **Priority**: P0 | **Deps**: S-06.01 | **FR refs**: Spec 05 §6, IA-04

#### Contexto

Second consumer of the same `message.received`, parallel to the bot. Uses `generateObject` from the AI SDK with Zod schema `{ sentiment_score: z.number().min(0).max(1), reasoning_short: z.string().max(100) }` calling `anthropic/claude-haiku-4-5`. Persists `messages.metadata.sentiment_score` (merges with existing metadata). Cost ~10× lower than Sonnet, latency <1s p95. Graceful failure: timeout/error logs warning and continues (G2 simply does not trigger that inbound). G2 trigger is stub here — orchestration in S-06.03.

#### Files to create

- `workers/ai-sentiment-worker.ts` — handler do consumer
- `lib/ai/prompts/sentiment.ts` — `SENTIMENT_SYSTEM_PROMPT` em PT-BR
- `workers/ai-sentiment-worker.handler.ts` — registro no dispatcher

#### Files to modify

- `lib/event-log/dispatcher.ts` — registrar segundo handler `message.received` → `ai-sentiment-worker`

#### Implementation steps (sequential)

1. Prompt PT-BR retornando 0 (muito negativo) a 1 (muito positivo); 0.5 neutro
2. Worker calls `generateObject({ model: "anthropic/claude-haiku-4-5", schema, system, prompt: msg.body, temperature: 0, maxTokens: 80 })`
3. Update `messages.metadata = jsonb_set(metadata, '{sentiment_score}', $1) || jsonb_build_object('sentiment_latency_ms', $2)`
4. `logInvocation` with `invocation_kind='sentiment_classify'`
5. If score < `agent.config.sentiment_threshold` (default 0.3, IA-04) → emit `ai.sentiment_alert` (consumed by handoff in S-06.03)
6. Try/catch global: error only logs warn

#### Acceptance Criteria

```gherkin
Given inbound com body "isso é uma palhaçada, vocês são incompetentes"
When ai-sentiment-worker processa
Then messages.metadata.sentiment_score < 0.3
And ai_invocations row com invocation_kind='sentiment_classify' e model='anthropic/claude-haiku-4-5'
And event ai.sentiment_alert emitido
```

```gherkin
Given AI Gateway timeout (mock)
When ai-sentiment-worker processa
Then bot path principal continua funcionando normalmente
And worker loga warning sentiment_classify_failed
```

```gherkin
Given inbound sem body (apenas mídia)
When ai-sentiment-worker processa
Then retorna early sem chamar LLM
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | worker | Score <0.3 em mensagem hostil | Insert mock + poll `messages.metadata->>'sentiment_score'` |
| t2 | worker | Gateway failure does not break bot | Mock fetch 500, check bot still responded |
| t3 | api | `ai_invocations.invocation_kind='sentiment_classify'` | DB query |

#### Architecture contracts emitted

```yaml
exposes:
  - type: worker
    id: "ai-sentiment-worker"
    consumes: ["message.received"]
    emits: ["ai.sentiment_alert"]
  - type: domain_event
    id: "ai.sentiment_alert"
    payload: "{ message_id, conversation_id, sentiment_score }"
```

#### Definition of Done

- [ ] ACs passam
- [ ] Gateway failure does not resolve S-06.01
- [ ] Commit `feat(EPIC-06): sentiment classifier worker [wave 2]`

---

### S-06.03 — Handoff orchestrator (4 OR-logical triggers)

**Points**: 4 | **Priority**: P0 | **Deps**: S-06.01, S-06.02 | **FR refs**: Spec 05 §7, IA-05, IA-06, IA-07, IA-08, IA-09

#### Contexto

Centralizes the 4 triggers in a single orchestrator called by: (a) pre-bot synchronous triage (G1, G4 legal) — adds step before `ai-response-worker.invokeBot`; (b) bot post-response (G3 confidence/uncertainty markers, G4 stage.requires_human); (c) consumer of `ai.sentiment_alert` (G2). Canonical action: `conversations.status='pending'` + `last_handoff_at=now()` + `bot_silenced_until='infinity'` (IA-06) + activity `handoff_triggered` + emit `ai.handoff_triggered` + broadcast realtime `org:{org_id}:queue` event `handoff_pending`. Triggers do not cancel each other (IA-05); G1/G3 always-on, G2/G4 can be disabled via `agent.config`.

#### Files to create

- `lib/ai/handoff/orchestrator.ts` — `triggerHandoff({ conversation_id, reason, metadata, organization_id, lead_id })`
- `lib/ai/handoff/triggers.ts` — `checkG1`, `checkG3` (uncertainty markers + confidence threshold), `checkG4` (legal regex + stage.requires_human)
- `lib/ai/handoff/regex.ts` — `G1_REGEX`, `G4_LEGAL_REGEX`, `UNCERTAINTY_MARKERS`
- `workers/ai-handoff-from-sentiment.handler.ts` — consumer de `ai.sentiment_alert`
- `app/api/v1/conversations/[id]/reactivate-bot/route.ts` — endpoint for a human agent to hand back to AI (audit + reset `bot_silenced_until`)

#### Files to modify

- `workers/ai-response-worker.ts` — call `checkG1`/`checkG4` at the beginning of `buildContext`; call `checkG3` on `postProcess`; call `triggerHandoff` on all handoff paths
- `supabase/migrations/0008_ai_rag_schema.sql` — add column `conversations.bot_silenced_until timestamptz` and `last_handoff_at timestamptz`, `last_handoff_reason text` if they do not exist in EPIC-03 (validate)

#### Implementation steps (sequential)

1. Implement `triggerHandoff` idempotent (guard: if `last_handoff_at` was <5s ago with the same reason, skip — avoids duplicates in race between G2 and G3)
2. `checkG1` in synchronous triage (local regex <50ms) — bypassa bot
3. `checkG4 jurídico` in synchronous triage (regex Spec 05 §7.4)
4. `checkG4 stage`: query `crm_leads → crm_stages` before invoking the LLM
5. `checkG3`: called `postProcess` after response — `containsUncertaintyMarkers` + `computeConfidence < threshold`
6. Consumer `ai.sentiment_alert` calls `triggerHandoff(reason='low_sentiment')`
7. `bot_silenced_until='infinity'` — em `buildContext` checar `if (conv.bot_silenced_until > now()) skip="bot_silenced"`
8. Endpoint `POST /api/v1/conversations/:id/reactivate-bot`: requer role >= agent, audita `ai_reactivated_by_agent`, set `bot_silenced_until=null`
9. Realtime broadcast on `org:{org_id}:queue` with `event: 'handoff_pending'`

#### Acceptance Criteria

```gherkin
Given inbound "quero falar com humano"
When ai-response-worker processa
Then triage síncrono detecta G1 (regex)
And NÃO invoca Sonnet
And conversations.status='pending', activity handoff_triggered com trigger_reason='requested_human'
And evento ai.handoff_triggered emitido
And broadcast realtime org:{org_id}:queue recebe handoff_pending
```

```gherkin
Given inbound mencionando "vou processar vocês no procon"
When triagem síncrona processa
Then G4 jurídico dispara handoff_immediate (IA-09)
And NÃO chama LLM principal
```

```gherkin
Given resposta do bot contém "não tenho certeza"
When postProcess avalia
Then G3 (uncertainty marker) dispara handoff
And outbound NÃO é enviado pro WhatsApp
```

```gherkin
Given handoff foi triggered (bot_silenced_until=infinity)
When cliente envia novo inbound 1h depois
Then bot NÃO reassume (IA-06)
And outbound não é gerado
```

```gherkin
Given atendente clica "Passar pra IA" via POST /api/v1/conversations/:id/reactivate-bot
Then bot_silenced_until=null
And próximo inbound é processado pelo bot
And audit log registra ai_reactivated_by_agent
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | worker | G1 regex in PT-BR | Inbound "quero atendimento humano" → handoff without an LLM call |
| t2 | worker | G2 soars after sentiment | Mock score=0.1 → poll activities |
| t3 | worker | G3 confidence | Mock RAG score baixo → handoff |
| t4 | worker | G4 stage critical | Lead in a stage with `requires_human=true` → handoff |
| t5 | rt | Broadcast handoff_pending recebido | Subscribe channel, emit event, verificar |
| t6 | save | Bot does not resume | 2 inbounds followed post-handoff, second is skipped |
| t7 | api | Reactivate endpoint requer role agent+ | curl como `viewer` → 403 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: worker
    id: "handoff-orchestrator"
    consumes: ["ai.sentiment_alert", "(invocação direta de ai-response-worker)"]
    emits: ["ai.handoff_triggered"]
  - type: api_route
    id: "POST /api/v1/conversations/:id/reactivate-bot"
    auth: "role >= agent"
  - type: domain_event
    id: "ai.handoff_triggered"
    payload: "{ conversation_id, organization_id, reason: 'requested_human'|'low_sentiment'|'low_confidence'|'critical_stage'|'legal_mention'|'refund_mention', metadata }"
  - type: realtime_channel
    id: "org:{org_id}:queue"
    events: ["handoff_pending"]
```

#### Definition of Done

- [ ] All 4 triggers tested in isolation and in combination
- [ ] IA-06 verified (bot does not resume without human action)
- [ ] Commit `feat(EPIC-06): handoff orchestrator 4 triggers [wave 3]`

---

### S-06.04 — Worker `rag-indexer` (consumer event-driven)

**Points**: 4 | **Priority**: P0 | **Deps**: S-06.01 | **FR refs**: Spec 05 §4, IA-11

#### Contexto

Idempotent worker that consumes `nuvemshop.product_synced` and `knowledge_source.updated` (generic). Creates a new `ai_knowledge_versions` (staging), processes it in batches, makes `upsert` into `ai_chunks` with `content_hash` for dedup, and at the end calls RPC `activate_kb_version` (atomic swap). Debounce 30s via Redis SET with TTL — coalesces multiple events from the same source. Batch failure marks version as `failed`, keeps previous version active. IA-11 requires re-indexing ≤30s p95 after `nuvemshop.product_synced`.

#### Files to create

- `workers/rag-indexer.ts` — handler principal
- `workers/rag-indexer.handler.ts` — registro no dispatcher
- `lib/ai/rag/chunker.ts` — `chunkText` semantic-aware (Spec 05 §4.5)
- `lib/ai/rag/version.ts` — `createKnowledgeVersion`, `activateVersion` (calls RPC)
- `lib/ai/rag/debounce.ts` — Redis-backed debouncer
- `lib/ai/rag/format-product.ts` — catalog template (1 product = 1 chunk)

#### Files to modify

- `lib/event-log/dispatcher.ts` — registrar `nuvemshop.product_synced`, `knowledge_source.updated` → `rag-indexer.handler`

#### Implementation steps (sequential)

1. Debouncer: `SET rag:debounce:{agent_id}:{source_type} 1 EX 30 NX` — if it already exists, skip; processes after TTL
2. For `nuvemshop.product_synced`: fetch product via API, format via `formatProductForRag`, embed, upsert on `ai_chunks` with `metadata.product_id` on onConflict key
3. To `knowledge_source.updated`: re-index entire source (calls story-specific pipelines from S-06.05/06/07)
4. `createKnowledgeVersion` with `version_number = max + 1` per agent
5. `activateVersion` via RPC `activate_kb_version` — atomic swap
6. In error: `markVersionFailed`, keeps previous version active, issues Sentry
7. Lag monitor: Sentry alarm if lag between event and indexing >5min (IA-11)

#### Acceptance Criteria

```gherkin
Given evento nuvemshop.product_synced no event_log
When rag-indexer consome após debounce 30s
Then ai_chunks tem chunk com metadata->>'product_id' atualizado em <30s p95
And nova ai_knowledge_versions criada e ativada via activate_kb_version
And ai_knowledge_versions.is_active=true só pra a nova versão
```

```gherkin
Given embedding falha mid-batch
When rag-indexer processa
Then versão é marcada failed
And versão anterior continua is_active=true (rollback automático)
```

```gherkin
Given 5 eventos product_synced em 10s pro mesmo agent
When debouncer atua
Then apenas 1 ciclo de indexação roda (após TTL 30s)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | worker | Re-index <30s p95 | Bench script emit 100 events, mede p95 |
| t2 | db | Atomic swap has no inconsistent window | Race test: query `is_active` during swap, always exactly 1 |
| t3 | worker | Debouncer coalesce eventos | Emit 5 events, verificar 1 ciclo |
| t4 | worker | Failure keeps previous version | Mock embedding 500, check rollback |

#### Architecture contracts emitted

```yaml
exposes:
  - type: worker
    id: "rag-indexer"
    consumes: ["nuvemshop.product_synced", "knowledge_source.updated"]
    emits: []
  - type: db_function
    id: "activate_kb_version"
    signature: "(p_agent_id uuid, p_version_id uuid) → void"
    notes: "security definer, swap atômico"
```

#### Definition of Done

- [ ] IA-11 SLA verificado (re-index <30s p95)
- [ ] Commit `feat(EPIC-06): rag-indexer worker [wave 4]`

---

### S-06.05 — Pipeline ingestion FAQ markdown

**Points**: 3 | **Priority**: P0 | **Deps**: S-06.04 | **FR refs**: Spec 05 §4.1

#### Contexto

Admin pastes structured markdown (each item delimited by `## Pergunta` / `## Resposta` or YAML frontmatter). Endpoint `POST /api/v1/ai/knowledge/sources` with `source_type='faq'` persists in `ai_knowledge_sources` + auxiliary table `ai_faq_items`, emits `knowledge_source.updated` (consumed by S-06.04). Chunker: 1 item = 1 chunk in the format `Pergunta: ...\nResposta: ...\nTags: ...` (no overlap, FAQ is self-contained).

#### Files to create

- `app/api/v1/ai/knowledge/sources/route.ts` — generic POST/GET
- `app/api/v1/ai/knowledge/sources/[id]/route.ts` — PATCH/DELETE
- `lib/ai/rag/ingest/faq.ts` — parser markdown + chunker FAQ
- `supabase/migrations/0008_ai_rag_schema.sql` — extend with `ai_faq_items` (id, source_id, question, answer, tags[], locale, position)

#### Implementation steps (sequential)

1. Migration extends with `ai_faq_items` + RLS
2. Endpoint POST aceita `{ agent_id, source_type:'faq', items: [{question, answer, tags, locale}] }` ou `markdown_blob`
3. Markdown parser: split by `## Pergunta:`/`## Resposta:` or YAML front matter
4. Persist items + emit `knowledge_source.updated`
5. `ingest/faq.ts` loads items, generates chunks 1:1, returns them to rag-indexer

#### Acceptance Criteria

```gherkin
Given admin cola markdown com 10 items FAQ via POST /api/v1/ai/knowledge/sources
When endpoint persiste
Then ai_faq_items tem 10 rows
And evento knowledge_source.updated emitido
And rag-indexer (S-06.04) cria 10 chunks em <60s
```

```gherkin
Given markdown malformado (sem ## Pergunta)
When endpoint processa
Then retorna 400 com schema error
And nada é persistido
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | POST valid FAQ creates source + items | curl + check db |
| t2 | rls | FAQ items isolated cross-tenant | Tenant A does not see items from B |
| t3 | worker | RAG retrieval finds a FAQ chunk | embed a similar query, verify top-K includes faq |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/ai/knowledge/sources"
    request_schema: "{ agent_id, source_type, items? | markdown_blob?, source_metadata }"
  - type: db_table
    id: "ai_faq_items"
```

#### Definition of Done

- [ ] AC passam
- [ ] Commit `feat(EPIC-06): faq ingestion pipeline [wave 5]`

---

### S-06.06 — Pipeline ingestion policy PDF/Markdown

**Points**: 3 | **Priority**: P0 | **Deps**: S-06.05 | **FR refs**: Spec 05 §4.2

#### Contexto

Admin upload PDF/MD via UI (multipart), file goes to Storage `ai-policy/{org}/{uuid}.pdf` (private). `pdfjs-dist` extracts text — single engine since issue #238, no fallback: if it fails, the extraction fails. Chunker 400 tokens overlap 50, semantic-aware by heading markdown (`#`, `##`). Outputs `knowledge_source.updated`. Version registered to `source_metadata.version` + `uploaded_by`.

#### Files to create

- `app/api/v1/ai/knowledge/sources/upload/route.ts` — multipart handler
- `lib/ai/rag/ingest/policy.ts` — extract + chunk
- `lib/ai/rag/extractors/pdf.ts` — `pdfjs-dist` (single engine since issue #238)
- `lib/ai/rag/extractors/markdown.ts` — leitura raw

#### Files to modify

- `package.json` — `pdfjs-dist` (`pdf-parse` was REMOVED in issue #238; `unified`/`remark-parse` from this list was never installed — the markdown extractor reads raw). To find out what is installed today: `grep pdf package.json`

#### Implementation steps (sequential)

1. Endpoint multipart valida `Content-Type` (pdf/md), max 20MB
2. Upload to private `ai-policy/{org_id}/{uuid}.{ext}`
3. Extract: `extractPdfText(buffer)` — one try, pdfjs-dist; if it fails, cast `PdfExtractError` (→ 422). There is no second engine (issue #238)
4. Chunker 400/50 with `splitOnHeadings=true`
5. Insert `ai_knowledge_sources` with `source_metadata={filename, version, uploaded_by, blob_path}`
6. Emit `knowledge_source.updated`

#### Acceptance Criteria

```gherkin
Given admin faz upload de policy.pdf 5 páginas
When endpoint processa
Then arquivo persistido em ai-policy/ bucket privado
And ai_knowledge_sources row criada com source_type='policy'
And rag-indexer cria N chunks 400-token com overlap 50
```

```gherkin
Given PDF com layout corrompido
When a extração pelo pdfjs-dist falha
Then retorna 422 + mensagem clara
# Havia aqui um "fallback pdf-parse é tentado". Removido na issue #238: o
# pdf-parse@1 embute o próprio pdf.js de 2018 — era a mesma engine duas vezes.
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Upload PDF cria source | curl multipart |
| t2 | storage | Bucket `ai-policy` is private | unauthenticated GET returns 403 |
| t3 | rls | Tenant A policy not accessible by B | Signed URL generated by B fails |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/ai/knowledge/sources/upload"
    request_schema: "multipart { agent_id, file, source_type:'policy' }"
  - type: storage_bucket
    id: "ai-policy"
    visibility: "private"
```

#### Definition of Done

- [ ] AC passam
- [ ] Commit `feat(EPIC-06): policy pdf ingestion [wave 6]`

---

### S-06.07 — Conversation ingestion pipeline resolved (opt-in + anonymizer)

**Points**: 3 | **Priority**: P0 | **Deps**: S-06.06 | **FR refs**: Spec 05 §4.4, A11

#### Contexto

Attendant dials `conversations.usable_for_rag=true` on the UI. Cron `kb-conversations-batch` (daily 03h) processes new appointments. Anonymizer with regex CPF/phone/email/CEP + PT-BR first name heuristic (~5k names). Automatic validator: if `hits.length===0` in a conversation of 10+ msgs → flag for manual review. Chunker groups shifts into ~400 token windows. **Critical LGPD** (L-08): no CPF/email/phone goes to embedding.

#### Files to create

- `lib/ai/rag/ingest/conversations.ts` — batch processor
- `lib/ai/anonymize/index.ts` — `anonymize(text)` + `PII_PATTERNS`
- `lib/ai/anonymize/pt-br-first-names.ts` — `FIRST_NAMES_PT_BR` Set
- `workers/kb-conversations-batch.cron.ts` — cron handler
- `app/api/v1/conversations/[id]/usable-for-rag/route.ts` — toggle endpoint (audit)

#### Files to modify

- `supabase/migrations/0008_ai_rag_schema.sql` — add `conversations.usable_for_rag boolean default false` and `usable_for_rag_marked_at`, `usable_for_rag_marked_by`

#### Implementation steps (sequential)

1. Migration: 3 columns in conversations + audit trigger
2. Endpoint toggle: requer role >= agent, audita
3. Anonymizer with 4 regex + names dictionary
4. Validator: `hits.length===0 && msgs >=10` → flag for `pending_review`, DO NOT ingest
5. Daily Cron: select marked conversations + anonymize + chunkerize + embed + upsert
6. `ai_chunks.metadata.anonymized=true, conversation_id, resolved_at`

#### Acceptance Criteria

```gherkin
Given conversa contendo "meu CPF é 123.456.789-00 e meu email é joao@x.com"
When anonymizer processa
Then chunk contém [CPF] e [EMAIL] (zero PII residual)
And ai_chunks.metadata.anonymized=true
```

```gherkin
Given conversa de 15 msgs sem nenhum match de regex
When validador atua
Then conversa é marcada pending_review
And NÃO entra em ai_chunks
```

```gherkin
Given conversation.usable_for_rag=true marcada
When cron noturno roda
Then chunks da conversa anonimizada aparecem em ai_chunks
And evento knowledge_source.updated emitido
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | unit | Anonymizer covers 4 PII types + name | snapshot test with fixtures |
| t2 | lgpd | Zero CPF residual in chunks | grep regex CPF in `ai_chunks.content` returns 0 |
| t3 | cron | Cron processes only checked | Insert mix marked/unmarked, check |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/conversations/:id/usable-for-rag"
    auth: "role >= agent"
  - type: cron
    id: "kb-conversations-batch"
    schedule: "0 3 * * *"
```

#### Definition of Done

- [ ] LGPD validator zero PII residual confirmado
- [ ] Commit `feat(EPIC-06): conversations rag ingestion + anonymizer [wave 7]`

---

### S-06.08 — Pages `/app/ai/agents` (lista + editor)

**Points**: 4 | **Priority**: P0 | **Deps**: S-06.01 | **FR refs**: Spec 05 §3.1, §8

#### Contexto

Agent configuration UI. List in `/app/ai/agents` shows tenant agents (in MVP only 1 default). Editor `/app/ai/agents/[id]` has 4 tabs: **General** (name, description, is_active), **Model** (model dropdown, system_prompt textarea with placeholders helper, temperature/max_tokens/context_message_window), **RAG** (rag_top_k, rag_similarity_threshold, confidence_threshold), **Guardrails** (jsonb editor with schema validation Zod of Spec 05 §8.1 format). Save is optimistic (TanStack Query mutation) with rollback. Changes are audited via `trg_ai_agents_audit`.

#### Files to create

- `app/(app)/ai/agents/page.tsx` — lista
- `app/(app)/ai/agents/[id]/page.tsx` — editor with tabs
- `app/api/v1/ai/agents/route.ts` — GET/POST
- `app/api/v1/ai/agents/[id]/route.ts` — GET/PATCH/DELETE
- `hooks/useAgent.ts` — query + mutation
- `components/ai/AgentEditor.tsx` — shell tabs
- `components/ai/GuardrailsEditor.tsx` — jsonb editor with Zod schema visual
- `components/ai/SystemPromptEditor.tsx` — textarea with a placeholder helper sidebar
- `lib/ai/guardrails-schema.ts` — Zod schema for the 5 kinds (regex_output_block, rag_must_hit, regex_input_block, window_check, contact_flag)

#### Implementation steps (sequential)

1. CRUD APIs with Zod validation
2. `useAgent` hook with TanStack Query
3. `GuardrailsEditor` with array editor + Zod runtime validation before save
4. `SystemPromptEditor` with side list of available placeholders (`{tenant_name}`, `{vocabulary}`, `{rag_chunks}`, etc)
5. Save triggers optimistic mutation; rollback toast in error
6. Audit checked: changing `system_prompt` creates row in audit log

#### Acceptance Criteria

```gherkin
Given user role admin em /app/ai/agents
When clica no agent default
Then é redirecionado pra /app/ai/agents/[id] com 4 abas
```

```gherkin
Given user edita system_prompt e salva
When mutation completa
Then ai_agents.system_prompt atualizado
And audit_log tem entrada com diff
And toast "Salvo" aparece
```

```gherkin
Given user adiciona guardrail inválido (kind desconhecido)
When tenta salvar
Then Zod bloqueia, toast erro com path do campo
And nada é persistido
```

```gherkin
Given user role agent (não admin)
When acessa /app/ai/agents/[id]
Then 403 ou view-only mode
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Tabs renderizam | Playwright getByRole tab |
| t2 | api | PATCH agent validates guardrails with Zod | curl with a malformed guardrail → 400 |
| t3 | rls | User from tenant A does not see agent from B | login B, GET id from A → 404/403 |
| t4 | audit | Change in system_prompt audit | check audit_log |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "GET /api/v1/ai/agents"
  - type: api_route
    id: "PATCH /api/v1/ai/agents/:id"
  - type: react_hook
    id: "useAgent"
    signature: "(id) => { data, isLoading, mutate }"
  - type: route
    id: "/app/ai/agents/[id]"
  - type: react_component
    id: "GuardrailsEditor"
```

#### Definition of Done

- [ ] AC passam
- [ ] Commit `feat(EPIC-06): agents config UI [wave 8]`

---

### S-06.09 — Page `/app/ai/knowledge/sources`

**Points**: 3 | **Priority**: P0 | **Deps**: S-06.05, S-06.06, S-06.07, S-06.08 | **FR refs**: Spec 05 §4

#### Contexto

Lists the 4 active agent sources: FAQ, Policy, Catalog Nuvemshop, Opt-in conversations. Each source shows `last_indexed_at`, `last_index_status` (success/partial/failed), `chunks_count`, status badge, **"Re-index"** button (calls `POST /api/v1/ai/knowledge/sources/:id/reindex` which outputs `knowledge_source.updated`). FAQ has "Edit markdown" button; Policy has "Upload new file" + version list; Catalog shows "Connected to Nuvemshop store X" + lag indicator; Conversations shows "X pending opt-in conversations".

#### Files to create

- `app/(app)/ai/knowledge/sources/page.tsx` — lista
- `app/api/v1/ai/knowledge/sources/[id]/reindex/route.ts` — POST trigger
- `hooks/useKnowledgeSources.ts` — query
- `components/ai/KnowledgeSourceCard.tsx` — card with status + actions

#### Implementation steps (sequential)

1. Page aggregates 4 sources of the default agent; if source does not exist yet, show CTA "Configure"
2. `KnowledgeSourceCard` shows type icon + status badge + metrics + buttons
3. Reindex endpoint emits `knowledge_source.updated` (consumed by S-06.04)
4. Realtime indexing status via subscribe to updates at `ai_knowledge_sources`

#### Acceptance Criteria

```gherkin
Given page /app/ai/knowledge/sources com 4 sources
Then exibe 4 cards com status atualizado
And para FAQ: botão "Editar" + chunks_count visível
```

```gherkin
Given user clica "Re-indexar" em policy
When endpoint emite knowledge_source.updated
Then rag-indexer processa
And status do card muda pra "Indexando..." → "Sucesso" em <60s
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | 4 cards renderizam | Playwright |
| t2 | api | Reindex endpoint emits an event | poll event_log |
| t3 | rt | Status updates in realtime | subscribe + emit |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/ai/knowledge/sources"
  - type: api_route
    id: "POST /api/v1/ai/knowledge/sources/:id/reindex"
  - type: react_hook
    id: "useKnowledgeSources"
```

#### Definition of Done

- [ ] AC passam
- [ ] Commit `feat(EPIC-06): knowledge sources UI [wave 9]`

---

### S-06.10 — Page `/app/ai/usage`

**Points**: 3 | **Priority**: P0 | **Deps**: S-06.01, S-06.02 | **FR refs**: Spec 05 §10

#### Contexto

Observability dashboard. Time-series with Recharts: cost R$/day (last 30d), tokens/day, p50/p95 latency, handoff rate (handoffs / inbounds), top-K usage histogram. Filters: agent, invocation_kind, date range. Endpoint `GET /api/v1/ai/usage` adds `ai_invocations` per day.

#### Files to create

- `app/(app)/ai/usage/page.tsx` — dashboard
- `app/api/v1/ai/usage/route.ts` — GET with filters
- `hooks/useAiUsage.ts` — query
- `components/ai/UsageChart.tsx` — Recharts wrapper
- `lib/ai/usage/aggregate.ts` — SQL aggregator (date_trunc + sum)

#### Implementation steps (sequential)

1. SQL aggregator groups by `date_trunc('day', created_at)` + filters
2. Endpoint returns `{ series: { cost_cents[], total_tokens[], p50_latency[], p95_latency[], handoff_rate[] } }`
3. UsageChart with 4 sub-charts (Recharts AreaChart/BarChart)
4. Filtros via URL search params

#### Acceptance Criteria

```gherkin
Given /app/ai/usage com 30 dias de dados
Then 4 charts renderizam (custo, tokens, latência, handoff rate)
And total custo do mês exibido em card de topo
```

```gherkin
Given filtro invocation_kind=bot_respond
When user aplica
Then charts atualizam mostrando só bot (sem sentiment)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Charts renderizam | Playwright |
| t2 | api | Aggregator groups by day correctly | seed 100 rows, verify buckets |
| t3 | rls | Tenant A sees no use for B | API call cross-tenant returns empty |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/ai/usage"
  - type: api_route
    id: "GET /api/v1/ai/usage"
    query_params: "agent_id?, invocation_kind?, from?, to?"
  - type: react_hook
    id: "useAiUsage"
```

#### Definition of Done

- [ ] AC passam
- [ ] Commit `feat(EPIC-06): ai usage dashboard [wave 10]`

---

### S-06.11 — Budget enforcement (alarme 80% + throttle 100%)

**Points**: 4 | **Priority**: P0 | **Deps**: S-06.01, S-06.10 | **FR refs**: Spec 05 §10.3, IA-10

#### Contexto

Trigger Postgres `trg_ai_invocations_budget` after insert in `ai_invocations` does `update ai_budgets set current_month_consumed_cents = current_month_consumed_cents + NEW.cost_cents` (atomic transaction). Cron time `ai-budget-checker`: for each tenant, calculates `pct = consumed / monthly_limit`. If `pct >= alarm_threshold_pct` (default 80) and `last_alarm_sent_at` >24h → send `ai.budget_warning` + send admin email. If `pct >= 100`: if `action_at_100pct='throttle'` → set `is_throttled=true`, output `ai.budget_throttled`; if `disable` → `is_disabled=true`. Bot worker (S-06.01) already checks `isBudgetExhausted` before invoking. Monthly reset: monthly cron resets to `current_month_consumed_cents` on day 1. Realtime: channel `realtime.ai-budget-{org_id}` receives broadcast on status changes. **Important**: throttle pauses bot but **handoff continues to work** (client always has human — IA-10).

#### Files to create

- `supabase/migrations/0008_ai_rag_schema.sql` — extend with trigger `trg_ai_invocations_budget` + function `fn_update_budget_consumption`
- `workers/ai-budget-checker.cron.ts` — time clock
- `workers/ai-budget-reset.cron.ts` — cron mensal (dia 1, 00:05)
- `lib/ai/budget/check.ts` — `isBudgetExhausted(org_id)`, `currentBudgetStatus(org_id)`
- `app/api/v1/ai/budget/route.ts` — GET status + PATCH config (monthly_limit_cents, action_at_100pct, alarm_threshold_pct)
- `hooks/useAiBudget.ts` — query + realtime subscribe
- `components/ai/BudgetCard.tsx` — card with gauge + edit modal
- `lib/email/templates/ai-budget-alarm.tsx` — react-email template

#### Files to modify

- `app/(app)/ai/usage/page.tsx` — add `<BudgetCard>` at the top
- `workers/ai-response-worker.ts` — `isBudgetExhausted` guard before invoking (already stub in S-06.01, now real)

#### Implementation steps (sequential)

1. Migration: trigger after insert ai_invocations updates ai_budgets atomically
2. Time schedule: scan ai_budgets, calculates pct, triggers warning/throttle according to thresholds; debounce alarm via `last_alarm_sent_at >24h`
3. Monthly cron: reset `current_month_consumed_cents=0`, `current_period_start=current_date`, `is_throttled=false` (keeps `is_disabled` if admin set)
4. Email template react-email; sending via Resend/SES (legacy decision EPIC-00)
5. Realtime broadcast on `realtime.ai-budget-{org_id}` when status changes
6. GET endpoint returns runtime state; PATCH validates (admin only) and audits
7. `BudgetCard` displays gauge + status + "Edit limit" button
8. Bot real guard: `isBudgetExhausted` returns `is_throttled || is_disabled`

#### Acceptance Criteria

```gherkin
Given tenant com monthly_limit=5000 cents e consumed=4001
When trigger ai_invocations soma cost
Then pct=80.02% e cron emite ai.budget_warning
And email admin enviado uma vez (next 24h debounced)
And realtime broadcast em ai-budget-{org_id}
```

```gherkin
Given tenant atinge consumed >= monthly_limit
When cron processa
Then ai_budgets.is_throttled=true
And evento ai.budget_throttled emitido
And próximo inbound: bot worker skip="budget_exhausted"
And handoff continua funcionando (cliente vê atendente humano)
```

```gherkin
Given dia 1 do mês 00:05
When cron reset roda
Then ai_budgets.current_month_consumed_cents=0
And is_throttled=false
And bot volta a responder
```

```gherkin
Given user admin acessa /app/ai/usage
Then BudgetCard mostra gauge atual (ex: 67% de R$50)
And é o único role que vê botão "Editar limite"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | db | Trigger updates ai_budgets atomically | insert ai_invocations, verify delta |
| t2 | cron | 80% emits a warning once/24h | seed 80%, run cron 2× in 1h, verify 1 alarm |
| t3 | worker | Throttle skips the bot but handoff works | set is_throttled=true, emit message.received with G1 → handoff still triggers |
| t4 | cron | Monthly reset clears the value | mock the date as day 1, verify reset |
| t5 | rt | Realtime broadcast received | subscribe + simulate change |
| t6 | email | Email admin enviado | mock Resend, verificar payload |

#### Architecture contracts emitted

```yaml
exposes:
  - type: db_table
    id: "ai_budgets"
  - type: db_trigger
    id: "trg_ai_invocations_budget"
  - type: cron
    id: "ai-budget-checker"
    schedule: "0 * * * *"
  - type: cron
    id: "ai-budget-reset"
    schedule: "5 0 1 * *"
  - type: api_route
    id: "GET /api/v1/ai/budget"
  - type: api_route
    id: "PATCH /api/v1/ai/budget"
    auth: "role admin"
  - type: realtime_channel
    id: "ai-budget-{org_id}"
    events: ["budget_warning", "budget_throttled", "budget_reset"]
  - type: domain_event
    id: "ai.budget_warning"
  - type: domain_event
    id: "ai.budget_throttled"
  - type: react_hook
    id: "useAiBudget"
```

#### Decisions to record

- Throttle pauses bot but **never pauses handoff** — client always has path to human (IA-10).
- 24-hour alarm debounce to prevent email spam.

#### Definition of Done

- [ ] IA-10 verificado (handoff funciona em estado throttled)
- [ ] Commit `feat(EPIC-06): budget enforcement [wave 11]`

---

### S-06.12 — Citations capture + UI debug toggle

**Points**: 2 | **Priority**: P0 | **Deps**: S-06.01, EPIC-03 ChatThread | **FR refs**: Spec 05 §9

#### Contexto

Citations are already extracted in `postProcess` (S-06.01) and persisted in `messages.metadata.citations[]` + `ai_invocations.citations`. This story connects the UI: in `ChatThread` (EPIC-03), messages with `metadata.ai_generated=true` get an "i" button that opens `<CitationsPanel>` on the side showing a list of chunks with `score`, `source_type`, `source_anchor`, link to the source. Global debug toggle in user preferences (`/app/settings/preferences`) controls whether the icon appears (default: visible only to admin/agent).

#### Files to create

- `components/ai/CitationsPanel.tsx` — side drawer with list
- `components/ai/CitationButton.tsx` — "i" button on MessageBubble
- `hooks/useDebugToggle.ts` — reading user preferences

#### Files to modify

- `components/inbox/MessageBubble.tsx` (EPIC-03) — renderizar `<CitationButton>` se `message.metadata.ai_generated && debugToggle && metadata.citations?.length`
- `app/(app)/settings/preferences/page.tsx` (EPIC-10 or stub if it doesn't exist yet) — toggle "Show IA citations"

#### Implementation steps (sequential)

1. `CitationButton` Phosphor icon `Info` discreet in the corner of the bubble
2. Click opens `CitationsPanel` (Sheet shadcn) with list of chunks
3. Each item: type badge (FAQ/Policy/Catalog/Conv), score (%), `metadata.source_anchor`, 200-char snippet, "Ver fonte" link
4. `useDebugToggle` reads from `user_preferences.show_ai_citations` (default true for admin/agent, false for viewer)

#### Acceptance Criteria

```gherkin
Given mensagem outbound com metadata.ai_generated=true e 3 citations
When user (admin) com show_ai_citations=true abre conversa
Then ícone "i" aparece na bubble
And clique abre painel com 3 chunks listados
And cada chunk mostra score, source_type, snippet
```

```gherkin
Given user role viewer com show_ai_citations=false
Then ícone "i" NÃO aparece nas bubbles
```

```gherkin
Given mensagem do bot sem citations (ex: resposta sem RAG hit)
Then ícone "i" também aparece mas painel mostra "Resposta sem RAG hits"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Icon appears in IA-generated bubble | Playwright |
| t2 | ui | Panel displays N citations | seed message with citations |
| t3 | ui | Toggle off hide icon | preferences false → 0 icons |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "CitationsPanel"
    props: "{ citations: Citation[], onClose }"
  - type: react_hook
    id: "useDebugToggle"
```

#### Definition of Done

- [ ] AC passam
- [ ] Does not regress EPIC-03 (ChatThread continues to work without flag)
- [ ] Commit `feat(EPIC-06): citations capture + debug toggle [wave 12]`

---

## 6. Regression Suite Cumulative (expected at the end)

| Category | # of tests | Origin |
|---|---|---|
| UI rendering (4 pages + components) | 12 | S-06.08, S-06.09, S-06.10, S-06.11, S-06.12 |
| API contracts (5 routes + reindex + reactivate-bot + budget) | 14 | S-06.01, S-06.05, S-06.06, S-06.08, S-06.09, S-06.10, S-06.11 |
| Worker behavior (4 workers + 2 crons) | 18 | all |
| RLS isolation (7 tabelas ai_*) | 7 | S-06.01 |
| Realtime (handoff_pending + budget alarms) | 4 | S-06.03, S-06.11 |
| Guardrails (5 kinds + post-process) | 6 | S-06.01, S-06.03, S-06.08 |
| Handoff triggers G1-G4 + reactivate-bot | 6 | S-06.03 |
| Anonymizer (4 PII types + nome) | 5 | S-06.07 |
| Budget enforcement (warning/throttle/reset) | 5 | S-06.11 |
| **Total** | **~77** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Bot p95 latency > 3s overflows SLA | High | streamText with early-detect guardrail; AI Gateway fallback Anthropic→OpenAI; measure in S-06.10; prompt size budget at context_message_window |
| Vector store returns chunks from another tenant | Critical | Programmatic filter `organization_id` in RPC + RLS policy + test t2 in S-06.01 |
| PII leaks for embedding in opt-in conversations | Critic (LGPD) | Mandatory anonymizer + validator `hits.length===0` flagga review |
| Re-indexing crashes with mid-batch error | Average | Atomic versioning; failure keeps previous version active |
| Bot promises refund (IA-07) | High | Guardrail dual: prompt + post-response regex; test in S-06.03 |
| AI cost explodes without alarm | High | Trigger DB + time cron + email + realtime broadcast |
| Tenant at 100% loses access to human | Critical | Throttle pauses bot but handoff continues (IA-10 + test t3 S-06.11) |
| Customer gets stuck with bad bot with no option | High | G1 regex always-on + handoff always available |
| Mid-stream guardrail violation wastes tokens | Low | `result.controller.abort()` at the time of detect |
| Re-indexing lag >5min (IA-11) | Average | Sentry alarm; debouncer 30s; measure p95 |

## 8. New architectural decisions this epic introduces

- **ADR-EPIC06-01**: pgvector (not Supabase Vector) — Unified RLS, trivial joins, no lock-in
- **ADR-EPIC06-02**: Strings de modelo via Vercel AI Gateway — `"anthropic/claude-sonnet-4-6"`, nunca `import Anthropic`
- **ADR-EPIC06-03**: Embeddings text-embedding-3-small 1536-dim — fixed by migration; change requires total re-embed
- **ADR-EPIC06-04**: Defense in depth — guardrails as prompt + programmatic validator; org_id programmatic filter + RLS
- **ADR-EPIC06-05**: Atomic KB versioning with RPC swap — rollback in <2s
- **ADR-EPIC06-06**: Bot does not resume after handoff (IA-06) — `bot_silenced_until='infinity'` until endpoint reactivate
- **ADR-EPIC06-07**: Throttle pauses bot but never handoff — client always has human path (IA-10)
- **ADR-EPIC06-08**: Citations are snapshot (jsonb), not FK — preserves history after purging chunks from old versions
- **ADR-EPIC06-09**: Insert in `ai_invocations` is fire-and-forget via `queueMicrotask` — log never blocks critical path
- **ADR-EPIC06-10**: ivfflat lists=100 default — migrate to HNSW when any tenant exceeds 100k chunks

## 9. Anexos

- Spec main ref: `docs/specs/05-spec-ai-rag-handoff.md` (all sections §1–§11)
- Spec eventos/workers: `docs/specs/07-spec-events-workers.md` (push handler pattern, dispatcher)
- Business rules: IA-01 a IA-11, L-08 (PII em logs/embeddings), L-09 (token Nuvemshop), B-02 (custo rateado)
- Reconciliation log: R-04 (RAG cross-tenant filter), R-08 (model strings) if applicable
- Screen flow: `docs/design-system/screen-flow/03-screen-inventory.md` rotas `/app/ai/agents`, `/app/ai/agents/[id]`, `/app/ai/knowledge/sources`, `/app/ai/usage`
- Design system: `docs/design-system/components/` (cards, tabs, drawer/sheet, charts wrappers)
