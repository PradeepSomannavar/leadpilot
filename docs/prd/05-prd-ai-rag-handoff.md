---
title: Sub-PRD 05 — IA Conversacional + RAG por tenant + Sentiment Detection + Handoff
parent: 00-prd-master.md
depends_on: 01-prd-platform-base.md, 02-prd-customer-360.md, 03-prd-whatsapp-waha.md, 04-prd-pipeline-attendance.md
version: 0.1
status: under review
date: 2026-04-28
owner: Rafael Melgaço
referencia_arquitetural: docs/research/reference-synthesis.md
---

# Sub-PRD 05 — IA Conversacional + RAG por tenant + Sentiment Detection + Handoff

> Operational intelligence layer of DeskcommCRM. Defines how the chatbot responds to inbounds with rich context (profile + last order + tenant knowledge base), how the system detects frustration in real time, and how the product orchestrates the bot→human transition without loss of context. Without this layer, the product becomes conventional CRM with WhatsApp glued on; with it, it is the difference that justifies the AI Sales OS thesis — AI agents operating real sales (see `VISION.md`).

---

## 1. Context & Positioning

PMEs of e-commerce companies receive a volume of service that is not economically comparable to pure humans: 60–70% of conversations are repetitive (tracking, deadline, exchange, shipping). Decorative chatbot (FAQ in tree) is worse than human — frustrates, escalates complaints, undermines reputation. DeskcommCRM's AI layer occupies this middle: bot that reads real context (last 20 messages + profile + last order), knows the tenant (FAQ + policy + catalog Nuvemshop + resolved conversations) and knows when to call a human.

Within the inherited architecture: bot is another producer of activities in the polymorphic timeline of Sub-PRD 02 (`crm_lead_activities` with `type='ai_responded' | 'handoff_triggered' | 'sentiment_alert'`); RAG is a reading layer over tenant-versioned sources; sentiment runs off the critical path via `event_log` (doctrine §2: trigger never does HTTP). Default model comes from PRD-master §6.5 — Vercel AI Gateway with strings `"anthropic/claude-sonnet-4-6"` and fallback Anthropic→OpenAI in the Gateway, without direct SDK import. Invisible layer for the end customer, but it is the biggest lever for the product's operating margin.

---

## 2. Scope

### Within scope
1. AI Agents per tenant (logical model; 1 tenant N agents; MVP 1 default)
2. Model strategy via Vercel AI Gateway (Sonnet 4.6 + Haiku 4.5 screening)
3. RAG per tenant with 4 sources (FAQ + policy + catalog Nuvemshop + opt-in resolved conversations)
4. Ingestion pipeline (chunking + embedding + persistence + incremental re-indexing + versioning)
5. Bot call routing (context + RAG + invocation + persistence)
6. Sentiment detection in real time (Haiku, parallel via event_log)
7. Handoff bot→human with 4 triggers + resumption policy
8. LLM call logs (`ai_invocations`) + usage/cost dashboard
9. AI budget per tenant (alarm 80%, action at 100%)
10. Guardrails (`ai_agents.guardrails` jsonb)
11. Source citations at `messages.metadata.citations[]`
12. "Human always" mode (per tenant or per contact)
13. Logging de prompts/responses (debugability + LGPD)

### Out of scope
- Physical capture/sending WhatsApp → Sub-PRD 03
- Human attendant routing and queue UI → Sub-PRD 04
- Sync and webhooks Nuvemshop that populate the catalog → Sub-PRD 06
- MCP tools-side, A/B testing → Fase 2
- Voice/audio, multi-language, proactive generation, co-pilot → post-MVP

---

## 3. Capacidades Funcionais

### 3.1 AI Agents per tenant

Logical table `ai_agents` with `(organization_id, name, system_prompt, knowledge_base_id, is_active, model_config jsonb, guardrails jsonb)`. 1 tenant can have N agents (e.g. "Sales Service" + "After-Sales Support"); MVP seeds 1 default on onboarding. Advanced routing (which agent serves which conversation per pipeline/stage/tag) deferred — MVP uses active default. `system_prompt` editable by admin via UI; audited change (Sub-PRD 01 §3.5). `model_config` controls `model` (default `"anthropic/claude-sonnet-4-6"`), `temperature`, `max_tokens`, `top_k_rag`. `is_active=false` falls into human mode every time (§3.12).

**ACs.** Onboarding creates 1 default agent. System prompt edit applies to the next inbound. Tenant with 0 active agents always falls to human with banner. Audit captures `ai_agent.created|updated|deactivated`.

### 3.2 Model strategy

Adherence to PRD-master §6.5. Top answer: Sonnet 4.6 via Gateway, string `"anthropic/claude-sonnet-4-6"`. Sentiment: Haiku 4.5 via Gateway. Fallback Anthropic→OpenAI configured on the Gateway, transparent to the app. Zero data retention configurable per tenant. Upstream version update is not automatic: version pin, smoke test in staging before promoting (A6 risk).

**ACs.** Code uses template string, never import directly from SDK. Gateway failover maintains p95 <3s. `zero_data_retention=true` propagates to calls.

### 3.3 RAG per tenant — ingestion sources

Base vectorized per tenant, isolated via `organization_id`. **4 sources**:

1. **Manual FAQ** — editable markdown via admin UI. Item = question + answer + tags. Editing triggers incremental re-indexing.
2. **Store Policy** — PDF/markdown upload (exchange, shipping, warranty, privacy). Parsing PDF→text, chunking, embedding. Registered version (rollback possible).
3. **Synchronized catalog Nuvemshop** — products coming from Sub-PRD 06 (name, description, price, category, availability). Incremental sync via webhook `product/created|updated`.
4. **Conversations resolved as few-shot** — opt-in + mandatory anonymization (name/phone/email/CPF replaced by tokens). Only conversations `status='resolved'` with flag `usable_for_rag=true` marked by a human attendant.

Principles: strong isolation (filter `organization_id` on every query); versioning by `kb_version` with rollback; incremental, not bulk, re-indexing; asynchronous pipeline via `event_log` (`kb_source.changed` → worker `kb-reindex`); Individually disableable fonts.

**ACs.** FAQ edit → bot uses new content in ≤30s. PDF upload generates embedding and notifies admin. `product/updated` reindexes only the affected product. Conversation only enters as a few-shot after validated anonymization. Query without `organization_id` filter is blocked with warning.

### 3.4 RAG per tenant — technical pipeline

**Vector store**: pgvector vs Supabase Vector — **deferred to Spec** (§9). Trade-off: pgvector gives fine control and runs on the same Postgres as CRM (simplifies RLS); Supabase Vector has managed APIs and better DX. Mandatory benchmark. **Embeddings**: OpenAI `text-embedding-3-small` vs Voyage — granted. **Chunking**: fixed-size with overlap vs semantic — deferred; initial default 512 tokens overlap 64. **Retrieval**: top-K=5 default, configurable per tenant (range 1–10). Persistence on `kb_chunks` (`organization_id, source_type, source_id, kb_version, content, embedding, metadata`). Atomic activation (active version swap); rollback = reactivate previous version.

**ACs.** Total re-indexing of 1k items in ≤5min. Retrieval top-K=5 in <300ms p95. Rollback in <2s. Filter `organization_id` mandatory in the retrieval layer.

### 3.5 Bot call routing

When inbound arrives in a conversation whose default agent is active (and `force_human` is not set), bot sets context + RAG + invokes + persists response as activity + triggers outbound (Sub-PRD 03).

**Assembled context**: last 20 messages of the conversation; contact profile (`name`, `tags`, `custom_fields` relevant); last order linked via `crm_lead_links` (number, status, value, date); top-K=5 RAG hits; system prompt + agent guardrails.

**Bot output**: `response_text`, `confidence_score` (0.0–1.0; deferred algorithm), `citations[]`, `should_handoff` + `handoff_reason` (when the model itself decides to scale — trigger 3).

Target latency <3s p95 between inbound (after HMAC ok) and outbound `sending`. Bot respects 24h window Meta (§3.10) and `contacts.is_blocked=true`. Activity `ai_responded` registers `metadata.tokens|latency_ms|confidence_score|citations[]`. Optimistic persistence like `messages.status='sending'` (same pattern as Sub-PRD 03).

**ACs.** Contextual answer in <3s p95. Bot quotes correct order number (from context, not hallucinated). Confidence persisted in metadata. Inbound after a 24-hour window does not generate outbound; creates activity `system.window_24h_expired`.

### 3.6 Real-time Sentiment detection

Each inbound runs binary analysis (high/low frustration) with Haiku 4.5, off the critical path. Webhook from WAHA issues `message.received`; dedicated worker consumes via `event_log` — does not block the response time of the channel or the bot. Output: `sentiment_score` float 0.0–1.0 (1.0=neutral/positive; 0.0=highly frustrated), persisted at `messages.metadata.sentiment_score`. Latency 1–2s. Threshold per tenant (default 0.3); below triggers handoff (G2). Activity `sentiment_alert` created only when score < threshold.

**ACs.** Score in ≤2s p95 without affecting bot. Score < threshold triggers `sentiment_alert` + handoff. Threshold adjustment applies to future messages. Worker failure degrades graceful.

### 3.7 Handoff bot→humano (4 gatilhos)

- **G1 — Explicit request.** Regex in inbound type `/humano|atendente|pessoa|gente real|falar com algu[eé]m/i` (deferred list). Synchronous match.
- **G2 — Low sentiment.** `sentiment_score` < tenant threshold. Evaluated when worker writes score.
- **G3 — AI uncertainty.** Response contains markers ("I don't know", "I'll check") OR `confidence_score` < threshold (default deferred). Evaluated post-response, **before dispatch** — bot holds message and triggers handoff.
- **G4 — Critical stage.** Conversation enters stage marked `requires_human=true` (configurable by manager); or context detects mention of fraud/legal/out-of-stock product (guardrails §3.10).

When activating: create activity `handoff_triggered` with `metadata.trigger_reason` (`'explicit_request'|'low_sentiment'|'ai_uncertainty'|'critical_stage'`) + `metadata.sentiment_score`/`confidence_score` when applicable; change `conversation.status='pending'` (Sub-PRD 04); notify agents online via Realtime + push. Bot is silent until reactivation (§3.8).

**ACs.** "I want to talk to a human" → handoff in ≤500ms; bot does not respond. Sentiment 0.15 (threshold 0.3) → `handoff_triggered` in ≤2s. Bot that was going to respond "I don't know" intercepts it, triggers a handoff, does not send the "I don't know". Stage `requires_human=true` triggers handoff at the stage entrance.

### 3.8 Resumption policy after handoff

Default: bot **does not resume**. Human is responsible until `conversation.status='resolved'`. Attendant can reactivate bot via “Pass to AI” button; audited action (`ai_reactivated_by_agent` activity). After `resolved`, the next conversation that opens in that contact starts with bot (default), except `contacts.force_human=true` (§3.12). No automatic resumption due to “customer re-engaged well” in MVP — risk of fluctuation confuses customers.

**ACs.** Handoff → silent bot until reactivated or resolved. "Pass to AI" → next inbound with bot. Conversation resolved + new conversation 7 days later in the same contact → bot responds. Contact `force_human=true` → bot never responds.

### 3.9 LLM call logs

Logical table `ai_invocations` per tenant: `agent_id`, `conversation_id`, `message_id`, `model`, `tokens_prompt`, `tokens_completion`, `latency_ms`, `cost_cents`, `finish_reason`, `kb_version_used`, `created_at`. Cost calculated from pricing table per model (updatable without deployment). Insert fire-and-forget. Admin dashboard: monthly cost, messages processed, handoff rate, average latency, confidence distribution.

**ACs.** Every LLM call generates 1 line at `ai_invocations` in ≤500ms p99. Dashboard shows cost of the month with diff vs previous. Total cost exceeds ±2% with the Gateway invoice at the end of the month.

### 3.10 Guardrails

In `ai_agents.guardrails` jsonb. Applied in two layers: instructions at system prompt + post-response programmatic validation (defense in depth — model can ignore prompt; validator intercepts).

**Guardrails default MVP:**
- Never promise reimbursement (chargeback, refund) without human confirmation → handoff
- Never talk about a product outside the catalog Nuvemshop — no RAG hit on a question about a product → handoff
- Always escalate if customer mentions `fraude | jur[ií]dico | ANPD | pol[ií]cia | processo | advogado`
- Always escalate if customer requests sensitive data (CPF third party, complete bank details)
- Respect 24h window Meta — does not send outbound if >24 hours have passed since the last inbound; attendant alert
- Respect `contacts.is_blocked=true` — does not respond

Guardrails versioned together with the agent (audited change). Declarative jsonb format deferred to Spec.

**ACs.** "I want my money back" → handoff. "Do you have product X?" without X in the catalog → handoff. "I'm going to sue you" → immediate handoff with tag `legal_mention`. Outbound in expired window → blocked; activity `system.guardrail_blocked`.

### 3.11 Source citations (internal debug)

Response with RAG hit persists `messages.metadata.citations[]` with `{chunk_id, source_type, source_id, score, kb_version}`. In MVP, quotes **do not** go to the end client (response is cleared by WhatsApp); are available for internal debugging (attendant UI in debug mode, logs). Post-MVP: explore optional exposure ("As per our exchange policy...").

**ACs.** Response with RAG hit → ≥1 citation. Without RAG → `citations=[]`. UI debug shows cited sources. Quote points `kb_version` correct (post-rollback traceability).

### 3.12 "Human always" mode

Override that shuts down bot completely or punctually. **Per tenant**: admin turns off entire bot (`is_active=false` on all agents OR `organizations.settings.ai_disabled=true`); inbounds go straight to the human queue with `conversation.status='pending'`. **By contact**: `contacts.force_human=true` (VIP customer, sensitive account, in dispute) — bot never responds even with an active agent. Audited change. UI shows "Human forced" badge. Reset from `force_human=false` requires `manager+`.

**ACs.** Admin turns off AI → inbounds do not trigger bot. Contact `force_human=true` → status='pending' direct. UI shows badge + button "Reactivate AI for this contact" (manager+).

### 3.13 AI budget per tenant

> **Rewritten on 2026-08-15 (migrations 0159/0160).** Previous version described
> `action_at_100pct: 'throttle'|'disable'`, email alarm and `platform_max_per_tenant`.
> None of the three existed in the product: the dropdown recorded a field that no one read, the email
> there was no caller, and the ceiling that the screen edited (`ai_budgets.monthly_limit_cents`) was NOT
> the field read by enforcement (`organizations.settings.llm.monthly_budget_cents`) —
> in other words, whoever filled in the screen believed they were protected and they were not.

**The three-state ladder, chosen by `admin` in AI Usage › Budget**
(`ai_budgets.enforcement_mode`, default `off` — no installation is born armed):

- `off` — **just follow along**. AI never stops at expense. It is the state of 100% of organizations
on the day the migration is applied, and the only day the migration writes.
- `avisar` — opens a `agent_inbox_items` kind `budget_warning` in the Central when passing
`alarm_threshold_pct` (50..99, default 80) from the ceiling, and **continues responding**.
- `bloquear` — refuses the LLM call when the monthly expense reaches the ceiling.

**Rules that protect the step `bloquear`,** all validated on the server
(`PATCH /api/v1/ai/budget`) and not just on the screen:

1. **The ladder cannot be jumped.** `off → bloquear` is `422 invalid_state_transition`.
2. **Grace of 72h.** Arm records `enforcement_effective_at = now() + 72h`; until then the way
is `bloquear` and the effect is that of `avisar`. `confirmar_imediato: true` renounces it.
3. **US$1.00 floor** (`monthly_limit_cents >= 100`) to leave `off`, resolved on the
post-writing state. Ceiling `0` means **no limit**, never "blocks everything".
4. **No one is blocked without being notified in the current month** — the first call that
   cruza o teto avisa e segue; a segunda bloqueia.
5. **Installation kill switch:** `AI_BUDGET_ENFORCEMENT` (`on` | `avisar` | `off`). Just know
LOOSEN; `on` just respects what each organization chose.

**The expense has only one ruler:** `public.fn_gasto_de_ia_do_mes(uuid)`, which adds up to `llm_calls` of the
current month. It is the same function as the gate, the client card and the health panel per tenant
consult. **Values in cents of DOLLARS** — `pricing.ts` quotes the provider in USD.

**When the ceiling stops the AI, the conversation does NOT remain without an owner:** it goes to the service queue
human (`performHumanHandoff` in engine, `triggerHandoff` in pre-engine path), with item in
Central and reason `orcamento_de_ia`. Return to automatic **one by one**, using the "Return to automatic" button in the conversation header — raising the ceiling avoids NEW stops, no
undo what has already happened.

**Not implemented, declared:** `platform_max_per_tenant` (platform ceiling for the
super-admin) does not exist. Email alarm does not exist — `lib/email/templates/ai-budget-alarm.tsx`
is without a caller since the dead cron was deleted (D1 debt on `tests/unit/branding.test.ts`).
The notice today is the Center, not the email.

**ACs.** Newly installed organization has `enforcement_mode='off'` and AI never stops at expense.
`off → bloquear` in a single PATCH → 422. Arming without `confirmar_imediato` → the stop is not valid
before 72h. Spending crosses the threshold at `avisar` → 1 `budget_warning` open, without doubling, and the
SAI response. Spending reaches the ceiling at `bloquear`, with notice already opened in the month → call refused
before leaving byte, `budget_exceeded` in Central, line `orcamento_esgotado` in `llm_calls`, and
the conversation at `status='pending'`. Spending returns below the threshold (the month has turned, or the ceiling has risen) →
Items are pictured alone.

### 3.14 Logging of prompts and responses

Every invocation writes complete prompt + response + tools called (Phase 2). Retention: 90 days hot + cold storage (S3) with lifecycle (audit doctrine Sub-PRD 01). Optional PII sanitization by tenant (CPF, phone, email, first name masked before submission to template — LGPD Sub-PRD 01 §3.6). Access restricted to `admin` of tenant + super-admin; all reading audited. Stored as compressed blob (gzip/zstd), not raw jsonb.

**ACs.** Admin opens invocation X and sees prompt+response. CPF sanitization active → next prompt writes `***********`. Logs >90d migrate to cold storage. Cross-tenant access attempt returns 403 + alert.

---

## 4. Non-Functional Requirements

**Performance.** Bot inbound→outbound `sending` <3s p95. Sentiment <2s p95 (parallel). Retrieval RAG top-K=5 <300ms p95. Incremental re-indexing of 1 item <5s p95. Insert in `ai_invocations` <500ms p99.

**Cost.** Average cost per conversation resolved by the bot target <R$ 0.50 (revisited monthly). AI Gateway with per-tenant observability is mandatory.

**Reliability.** Primary provider failure → transparent fallback on Gateway. Failed sentiment worker does not take down bot (degrades graceful). Vector store down → bot continues without RAG (higher chance of handoff due to uncertainty).

**Security & Compliance.** Strong cross-tenant isolation in the vector store (A5). Prompt logs respect LGPD. Zero data retention configurable per tenant. Changes of `system_prompt`, `guardrails`, `is_active`, `force_human`, `monthly_limit_cents` are audited (Sub-PRD 01 §3.5).

**Observability.** Dashboard per tenant (cost, messages, handoff rate, latency, confidence distribution). Global metrics (super-admin) with top consumers and tenant alerts at 80%/100%. Sentry on workers with sanitization before send.

---

## 5. Sub-PRD Acceptance Criteria

The layer is **MVP-complete** when:

1. Tenant created has 1 active default `ai_agent`; bot responds in <3s p95 to standard inbound
2. RAG ingests the 4 sources (FAQ via UI + 1 PDF + catalog Nuvemshop ≥10 products + ≥5 anonymized resolved conversations) and retrieval returns top-5 relevant
3. FAQ Edit → bot uses new content in ≤30s; version rollback in <2s
4. Sentiment writes `messages.metadata.sentiment_score` in ≤2s p95 without affecting main bot
5. 4 handoff triggers work with `metadata.trigger_reason` correct; after handoff bot is silent until "Pass to AI" or `resolved`
6. `ai_invocations` records all calls; dashboard shows monthly cost with diff <2% vs Gateway invoice
7. Budget: alarm 80%, action configurable at 100%; reset on day 1
8. Guardrail blocks refund promises (handoff) and product out of catalog (handoff)
9. Human mode always works on 2 levels (tenant and contact via `force_human`)
10. `messages.metadata.citations[]` with correct chunk_id + kb_version
11. Prompt+response logs retained 90d hot; configurable PII sanitization
12. Cross-tenant isolation tested: query forcing another `organization_id` is blocked and generates alert
13. Bot respects 24h window Meta and `contacts.is_blocked=true`

---

## 6. Dependencies

### Internal
- **Sub-PRD 01** — auth, RLS, audit, event_log, API conventions
- **Sub-PRD 02** — `crm_lead_activities` polymorphic (types `ai_responded`, `handoff_triggered`, `sentiment_alert`); `contacts` (`is_blocked`, `is_anonymized`); `crm_lead_links` for last order
- **Sub-PRD 03** — inbound webhook, outbound sending, 24-hour window, idempotence
- **Sub-PRD 04** — `conversation.status='pending'`, routing, Realtime/push notification, stages `requires_human=true`
- **Sub-PRD 06** — catalog sync (RAG source 3); webhooks `product/created|updated` (blocking for full RAG; functional bot without catalog if 3 other sources exist)

### External
- Vercel AI Gateway with fallback Anthropic→OpenAI
- Anthropic API (Sonnet 4.6 + Haiku 4.5)
- OpenAI API (fallback + potentially embeddings)
- Voyage AI optional (deferred decision)
- pgvector or Supabase Vector
- S3 (cold log storage >90d)

---

## 7. Sub-PRD Specific Risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| **A1** | AI cost explodes (high top-K + Sonnet on everyone) | Critical | Conservative Top-K (5); budget per tenant with alarm 80% / throttle 100%; observability via Gateway; fallback Haiku in throttle |
| **A2** | Bot hallucinates without RAG (catalog miss) | Critical | Guardrail "out of catalogue" + post-response validator; without RAG hit on product question → handoff |
| **A3** | Bot scales too human (false positive sentiment) | High | Threshold per tenant; weekly review in the first 30d; human mark "unnecessary handoff" feeding adjustment |
| **A4** | Bot scales less human (false negative) | High | 4 redundant triggers; explicit request regex as safety net; NPS sample review |
| **A5** | Vector store cross-tenant leak | Critical | Filter `organization_id` on every query (programmatic + RLS when feasible); IC insulation test; alert if query without filter |
| **A6** | Upstream model changes behavior without warning | Medium | Version Pin via Gateway; smoke test in staging; weekly regression monitoring; fast rollback |
| **A7** | High peak latency (>5s p95) | High | Gateway with regional fallback; context size control; alert in p95 >3.5s sustained; graceful degradation |
| **A8** | Stale RAG (FAQ edited but the bot gives old answers) | High | Synchronous incremental re-indexing; SLA <30s; UI shows "última indexação"; alert if lag >5min |
| **A9** | Bot sends outside the 24h window and tenant is banned | Critical | 24-hour hard window guardrail; pre-dispatch validation; activity `system.window_24h_expired` instead of trying to send |
| **A10** | Cost of embeddings in initial large catalog sync | Medium | Aggressive batching; smaller embedding model for initial load; sync spread in hours |
| **A11** | Anonymized conversations leak residual PII in few-shot | High | Automatic validator (regex CPF/email/phone/first name); explicit opt-in; sample review |
| **A12** | Prompt logging stores PII and becomes a problem LGPD | Medium | Optional sanitation per tenant; 90d hot + cold retention; restricted access; audited |

---

## 8. Out of Scope (of this sub-PRD)

- MCP tools-side (bot change CRM via tools) — Phase 2
- A/B prompt testing — Phase 2
- Multi-language (tenant in ES/EN) — post-MVP
- Voice/audio (audio transcription) — post-MVP
- Proactive generation (AI cart recovery) — post-MVP
- Automated NPS with aggregate calculation — post-MVP
- Advanced agent routing (1 default in MVP) — post-MVP
- Fine-tuning custom per tenant — not expected
- "Co-pilot" mode (suggestion to human instead of sending) — post-MVP
- Online learning (bot improves with feedback) — post-MVP

---

## 9. Decisions granted for Spec (Phase 3)

To be decided at `docs/specs/05-spec-ai-rag-handoff.md`:

1. **Vector store**: pgvector vs Supabase Vector — benchmark (latency, cost, DX, RLS)
2. **Embeddings**: OpenAI `text-embedding-3-small` vs Voyage — benchmark in PT-BR
3. **Chunking**: fixed-size with overlap vs semantics; great size/overlap
4. **Complete SQL Schema** of `ai_agents`, `ai_invocations`, `kb_chunks`, `kb_versions`, `kb_sources`
5. **Re-indexing policy**: debounce and batching (sync of 10k products in how many batches?)
6. **Declarative format of jsonb guardrails** (regex? JSON schema with operators? hybrid?)
7. **Template prompt system with variables** (Handlebars-like? Mustache? minimal custom?)
8. **Default threshold of `confidence_score`** to trigger G3
9. **Canonical lists**: explicit human ordering regex (PT-BR), uncertainty markers, mandatory escalation terms
10. **Algorithm for calculating `confidence_score`** (heuristics + self-evaluation or just heuristics)
11. **Throttle mode policy at 100%**: degrades to Haiku or rejects excess inbounds?
12. **Anonymization strategy** of resolved conversations for few-shot (validator + sample review)
13. **A/B testing framework** (deferred for Phase 2, spec must consider fit)
14. **Usage dashboard layout** + UI flow to edit FAQ, upload policy, tag `usable_for_rag`

---

## Anexos

- `docs/research/reference-synthesis.md` (especialmente §2 Arquitetura, §3 Data model, §11 Gaps a desenhar — pontos 3 e 4)
- `docs/prd/00-prd-master.md` (especialmente §6.2, §6.3, §6.5)
- `docs/prd/01-prd-platform-base.md` (audit log, event_log, LGPD framework)
- `docs/prd/02-prd-customer-360.md` (polymorphic timeline, contacts, crm_lead_links)
- `docs/prd/03-prd-whatsapp-waha.md` (inbound webhook, outbound dispatch, janela 24h)
- `docs/prd/04-prd-pipeline-attendance.md` (conversation.status, roteamento, stages)
- `tasks/todo.md`

---

## Annex — Intelligent Follow-up System (2026-07)

> Detailed contract: `docs/superpowers/specs/2026-07-21-followup-system-design.md`.
> Search reference (odysseus/hermes/openclaw + autopsy TomikCRM): `docs/research/followup-reference-mining.md`.
>
> **Existing contract (Tasks 6–7, 2026-09):** operational extension is in
> `docs/architecture/bridge-appointment-followup.md` e
> `docs/architecture/calendar-google-sync.architecture.json`. O desenho de 2026-07
> below remains engine reference, subject to current contracts.

An appointment is linked to the contact and, optionally, the conversation, or is scheduled
explicitly as personal. Attendance and absence are outcomes confirmed by
one person after the start; clock and Google never infer them. Living commitment or
unknown presence protect the contact from proactive follow-up until the
configured horizon. Beating him only removes this protection: no foul is registered
It doesn't even start recovery. Confirmed miss can start published flow
configured, linked to the commitment and its review; new canonical inbound
invalidates the receipt or interrupts the recovery already started, preserving the
original result for human review.

In the Google integration, the person selects busy source calendars and a
destination writable between the connections themselves. Publication and reconciliation preserve
the stable identity of organization, connection, calendar and event; change the
destination does not move already published event. Incompatible changes to the same aspect
shared or overwriting a remote edit require explicit resolution;
compatible changes are reconciled while preserving unchanged fields. THE
cache roof has local window and coolness, without promising full view outside
them. The transport proof used an HTTP receiver
controlled and does not prove real Google account, OAuth consent or delivery of
convite.

The agent gained a follow-up subsystem with **an engine, an enrollment, a clock** (`followup_enrollments.next_eval_at`) — silence, demand ("call me in X days") and campaign are triggers from the SAME graph, never parallel engines (the root anti-pattern of the previous CRM).

**Data model** (migrations 0054/0056/0057/0061, all in baseline + MANIFEST):
- `followup_flow_versions` (immutable graph) + `followup_flow_pointers` (identity, `draft_graph`, `handoff_policy`, `trigger_config`) — harness pattern `*_versions`/`*_pointers`; lead in flight is pinned to the version in which it entered.
- `followup_enrollments` (lead in flow: status active/waiting_reply/paused_handoff/completed/cancelled/dead, `next_eval_at`, `outcome`) + `followup_enrollment_events` (append-only, idempotence by `(enrollment_id, idempotency_key)`).
- `ai_agent_versions.followup jsonb` (`{enabled, flow_pointer_ids}`) — flow selector per agent, with version immutability veto.

**Engine** (`lib/followup/engine.ts`, cron `followup-flow-worker` 1/min): claim `FOR UPDATE SKIP LOCKED`, 1 node/tick, send **at-most-once** (duplicate follow-up message = ban), backoff `[30s,1m,5m,15m,1h]` → dead-letter at `agent_inbox_items`. AI nodes delegate to `job_queue` (kind `followup_turn`).

**6 nodes** (Zod + exact structural validator on publish, `lib/followup/validate-publish.ts`): Trigger (silence/stage/end-of-conversation), Wait (fixed/smart with clamp), Condition, AI Classifies (required grace ≥15min), Action (ai_message/template), End. Visual builder React Flow in `/app/ai/followups`.

**The 3 root causes of the previous CRM became structural rules:** (1) 24-hour window validated in PUBLISH (long wait requires template fallback); (2) `ai_classify` with mandatory grace (never classifies at time zero); (3) `paused_handoff` with resumption by event (`ai.handoff_resolved`) — impossible orphan state.

**Reactivity** (`lib/followup/reactivity.ts`, via event_log dispatcher): inbound wake classify; STOP cancels everything (`opted_out`); handoff pause/resume. **Silence trigger** (`lib/followup/silence-sweep.ts`) only enrolls if a published agent has the flow enabled (org-wide gate). **Flywheel**: `lib/followup/outcome-stats.ts` aggregates outcomes by flow/version (`conversion_rate`) in the flywheel run.

**Queue** (`/app/ai/followups` Fila tab): union of live enrollments + promises from `schedule_followup`, with manager+ cancellation.
