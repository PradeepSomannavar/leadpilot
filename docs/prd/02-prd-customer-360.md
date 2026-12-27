---
title: Sub-PRD 02 — Customer 360° + Identity Resolution
parent: 00-prd-master.md
depends_on: 01-prd-platform-base.md
version: 0.1
status: under review
date: 2026-04-28
owner: Rafael Melgaço
referencia_arquitetural: docs/research/reference-synthesis.md
---

# Sub-PRD 02 — Customer 360° + Identity Resolution

> The heart of DeskcommCRM. Defines how the system sees a person, how it reconciles identities coming from different sources (WhatsApp, Nuvemshop, manual) and how it accumulates cross-channel history in a single timeline. All other product capabilities (service, AI, pipeline) operate on the structures defined here.

---

## 1. Context & Positioning

Customers who arrive at WhatsApp have a telephone. Customer who purchased on e-commerce has email + CPF. Customer who sent DM may be the same. **Without identity resolution, the attendant sees 3 fragmented profiles of a single person**, repeats questions that the system already has an answer to, loses historical context, fails at LGPD (data_request returns partial).

Customer 360° solves this by unifying touchpoints into a **single representation**, with **immutable timeline** that grows with each event (message, order, ticket, agent action, AI event), and **custom fields configurable per tenant** to capture what matters to their business (preferred size, anniversary date, loyalty program).

This layer also defines the **vocabulary** — what each tenant calls their "lead" (Customer / Student / Patient) and their "deal" (Order / Enrollment / Consultation) — without this, the product becomes a generic B2B CRM.

---

## 2. Scope

### Within the scope of this sub-PRD

1. **Contact** model (natural person, canonical source of identity)
2. **Lead** model (card in the pipeline; linked to Contact; 1 contact can have N leads in different pipelines)
3. **Deterministic identity resolution** (email, E.164 phone, CPF) with configurable rules per tenant
4. **Merge of duplicate profiles** (manual and automatic with high confidence)
5. **Timeline event-sourced** (`crm_lead_activities` polymorphic) — append-only
6. **Custom declarative fields** by pipeline (schema → dynamic Zod)
7. **Customizable vocabulary** by pipeline (renamable lead/deal/won/lost)
8. **Lead status and transitions** (open → won / lost; reopening)
9. **Tags and basic targeting**
10. **Search and filters** on leads and contacts

### Outside the scope of this sub-PRD

- Probabilistic Identity resolution (device fingerprint, behavior) → Phase 3 of the roadmap
- Initial sync and Nuvemshop webhooks populating contacts/orders → Sub-PRD 06
- Capture of WhatsApp conversations that populate the timeline → Sub-PRD 03
- Pipeline UI Kanban (drag-drop, board) → Sub-PRD 04
- IA that reads Customer 360 to contextualize response → Sub-PRD 05
- Analytics, advanced targeting, automated NPS → post-MVP

---

## 3. Capacidades Funcionais

### 3.1 Contact Model (individual)

**What it provides.** Unique representation of a real person within the scope of a tenant. It is the source of canonical identity — every lead points to a contact (or explicitly declares `contact_id=null` in rare cases).

**Principles.**
- 1 contact per person per tenant (unique primary key: `(organization_id, phone_number)` when there is a telephone; `(organization_id, email)` as fallback; `(organization_id, cpf)` as strong override)
- Telephones stored in **E.164** (ex: `+5511999998888`); validation on entry
- Email in normalized lowercase
- CPF stored with digits only (without formatting), validated against check digit
- Field `name` separate from `display_name` (display allows nickname/company)
- Status: `is_blocked` (true if client responded STOP or was blocked manually), `is_anonymized` (true after redact LGPD)
- Custom fields **DO NOT** live in the contact — they live in the lead (because they vary by pipeline)
- `consent` jsonb with keys `marketing | transactional | profiling` (governed by Sub-PRD 01)

**ACs main.**
- Import of request Nuvemshop with email already existing in another contact triggers identity resolution flow (see §3.3)
- New phone creates new contact if it does not exist; reuse if even `(org, phone_number)`
- Attempt to create contact with duplicate email in the same tenant returns 409 with `error.code='contact_email_exists'` and `details.existing_contact_id=...`
- Contact with `is_anonymized=true` returns only the ID + anonymization tokens in any GET; never personal data

### 3.2 Lead Model (card in the pipeline)

**What it provides.** Instance of commercial opportunity within a specific pipeline. In e-commerce: 1 order = 1 lead (in the "Orders" pipeline). 1 support ticket = 1 lead (in the "Support" pipeline, if it exists). 1 client can have N leads simultaneously in different pipelines.

**Principles.**
- Canonical table `crm_leads` (not `crm_deals` — see architectural decision in reference)
- `contact_id` is optional FK (`on delete set null`); allows contact anonymization without losing the lead history
- `pipeline_id` is mandatory FK (RESTRICT); lead lives in ONE specific pipeline
- `stage_id` is mandatory FK (RESTRICT); changes as the lead progresses
- `position_in_stage` is `numeric` with fractional indexing (`midpoint(prev, next)`) — **NEVER `int`**
- `value_cents` in bigint + `currency` ISO-4217
- `status` enum text: `open | won | lost`
- `owner_user_id` (soft FK for `auth.users`) defines the responsible attendant
- `source` text: `whatsapp_inbound | nuvemshop_order | web_form | manual | api`
- `source_metadata` jsonb for original source payload
- `custom_fields` jsonb governed by the pipeline's declarative schema (see §3.4)
- `tags` text[] indexed with GIN
- `last_activity_at` denormalized by trigger (DIRC **Integrate path)

**ACs main.**
- Create lead via `POST /api/v1/leads` with `pipeline_id` mandatory and `stage_id` optional (default = first stage of the pipeline)
- Lead created from order Nuvemshop has `source='nuvemshop_order'` and `source_metadata.order_id` filled in
- Lead with `position_in_stage=2.5` dragged up/down receives new value calculated by `midpoint()`, without mass rewriting
- Attempt to move lead to another pipeline stage returns 422 `stage_pipeline_mismatch`

### 3.3 Deterministic Identity resolution

**What it provides.** Mechanism that, given a set of contact points (phone, email, CPF), finds existing contact OR creates a new one, OR signals ambiguity for manual resolution.

**Algorithm (MVP version, sequential):**
1. If `cpf` present AND `cpf` unique in tenant → contact resolved (high confidence)
2. Otherwise, if `phone_e164` present AND unique in the tenant → contact resolved (high confidence)
3. Otherwise, if `email` present AND unique in the tenant → contact resolved (medium confidence)
4. Otherwise, create new contact
5. If a match finds **more than one contact** in the tenant → create with `merge_pending=true`, generate entry in `merge_queue` for manual resolution

**Principles.**
- Configurable rules per tenant: some tenants do not collect CPF — settings `identity_resolution.fields_in_priority_order = ['cpf', 'phone_e164', 'email']`
- Match is **case-insensitive** (`LOWER(email)`)
- Phone standardized to E.164 before matching
- CPF: digits only, check digit validation
- Conflicts go to `merge_queue` (table with `tenant_id, candidates uuid[], status, resolved_by, resolved_at`)
- Manual resolution can: (a) choose an existing one, (b) create separate new one, (c) merge all into one (flow §3.4 below)

**ACs principais.**
- Request Nuvemshop with email = `joao@x.com` (existing) and telephone = `+551199` (existing in another contact) → enter `merge_queue` with 2 candidates
- Message WhatsApp with existing phone number (high confidence) generates activity in the existing contact, without queuing
- Attempt to create contact with `phone='11999998888'` (without +55, local format) returns 422 `phone_must_be_e164`
- A tenant that disables CPF in the rules (`fields_in_priority_order` without 'cpf') skips step 1 of the algorithm

### 3.4 Merge duplicate profiles

**What it provides.** UI + API to merge 2+ duplicate contacts into a single one, preserving the entire history.

**Principles.**
- **Destructive** operation (irreversible) — requires role `manager` or higher + mandatory audit log
- Merge chooses a "winning" contact (primary) and moves everything from the losers to it:
  - `crm_leads` → reaponta `contact_id` pro primary
  - `crm_lead_activities` → repoints (via `source_id` when applicable) to primary
  - `conversations` → reaponta `contact_id` pro primary
  - `messages` → indireto via `conversations`
- Losing Contacts receive `is_merged_into=<primary_id>` and `is_anonymized=true`; they remain in the table as tombstone (do not delete to maintain audit integrity)
- Conflito de `custom_fields`: primary vence; perdedores guardam diff no audit
- Atomic operation in transaction (with SAVEPOINT per affected table)

**ACs principais.**
- UI shows "merge candidates" with side-by-side diff (field by field) and "keep X / keep Y / manual" button
- Successful merge emits `contact.merged` in `event_log` so workers can update caches/RAG
- Attempt to merge with role `agent` returns 403
- Merge undone (not supported) returns 405 `merge_irreversible`

### 3.5 Timeline event-sourced

**What it provides.** Immutable, chronological history of everything that happened to a lead — every channel input, agent action, status transition, AI event, external integration. It is **append-only**, ordered by `performed_at`.

**Principles.**
- Canonical table `crm_lead_activities` polymorphic with `(source_module text, source_id uuid)`
- `type` canonical text (not enum — evolves without migration). Canonical types for MVP:
  - `whatsapp_inbound`, `whatsapp_outbound`, `whatsapp_call_started`
  - `system` (system notes), `note` (attendant note)
  - `stage_changed`, `assigned`, `unassigned`
  - `won`, `lost`, `reopened`
  - `nuvemshop_order_created`, `nuvemshop_order_paid`, `nuvemshop_order_fulfilled`, `nuvemshop_cart_abandoned`
  - `ai_responded`, `handoff_triggered`, `sentiment_alert`
  - `lgpd_consent_changed`, `lgpd_redact_applied`
- `payload` jsonb with event data (message, change, score sentiment, etc.)
- `metadata` jsonb with context (user_id that executed, external source, request_id)
- `performed_at timestamptz` (canonical ordering) — **different from** `created_at` (when it entered the DB)
- Activities **DO NOT** trigger HTTP trigger Postgres; emit line at `event_log` consumed by workers (Sub-PRD of the Base Platform already governs this)

**ACs main.**
- Message WhatsApp received creates 1 activity `whatsapp_inbound` on the linked lead's timeline in <2s
- Paid order Nuvemshop creates activity `nuvemshop_order_paid` with `payload.order_id` and `payload.value_cents`
- Manual stage change creates activity `stage_changed` with `metadata.from_stage_id` and `metadata.to_stage_id`
- Activity created **cannot be edited or deleted** via API (returns 405)

### 3.6 Declarative custom fields

**What it provides.** Each pipeline defines a schema of custom fields that appear in your leads. Tenant configures without deploying. UI generates dynamic form, validation runs Zod generated from the schema.

**Principles.**
- Schema lives in `pipelines.settings.fields` jsonb as array of `{ key, label, type, required, options?, ... }`
- Types supported in MVP: `text`, `textarea`, `number`, `date`, `boolean`, `select` (with `options`), `multiselect`, `currency` (in cents), `url`, `email`
- Value stored in `crm_leads.custom_fields` jsonb with key equal to `field.key`
- Indexation: GIN in `custom_fields` for filter; hot fields promoted to generated column (`generated always as (...) stored`) **only** when they see a frequent filter (decision in Spec)
- **Rename key** breaks existing leads — UI requires double confirmation; preferred alternative = `deprecated=true` in field
- **Add/remove field** is `manager`+ operation; audited

**Use cases for e-commerce MVP:**
- `tamanho_preferido` (select)
- `data_aniversario` (date)
- `ltv_cents` (currency, calculated by trigger)
- `categoria_preferida` (multiselect)
- `programa_fidelidade_pontos` (number)
- `nps_ultima_avaliacao` (number 0-10)

**ACs main.**
- Manager adds field "data_aniversario" via UI; new pipeline leads show field on the form; old leads have `null`
- Attempt to save lead with `custom_fields.tamanho_preferido='XXXL'` when schema lists options `['P','M','G','GG']` returns 422 `field_value_not_in_options`
- Field marked `deprecated=true` disappears from new forms but maintains values in old leads
- API filter `?custom_field[tamanho_preferido]=GG` returns matching leads via JSONB `@>`

### 3.7 Vocabulary customizable per pipeline

**What it provides.** Each pipeline can rename the canonical terms to reflect the tenant's business. UI reads vocabulary; database maintains invariant schema.

**Principles.**
- `pipelines.vocabulary` jsonb: `{ lead, deal, won, lost, stage }` (and pluralization variations: `lead_plural`, etc.)
- Defaults for the e-commerce pipeline: `lead='Cliente'`, `deal='Pedido'`, `won='Pago'`, `lost='Cancelado'`
- Other niches (future): health (`Paciente / Consulta / Agendado / Cancelado`), education (`Aluno / Matrícula / Matriculado / Desistente`)
- Change of vocabulary is an audited event, **does not** change data, only UI/export labels
- Vocabulary is referenced by every UI component via hook `usePipelineVocabulary(pipelineId)`

**ACs main.**
- Pipeline created with default vocabulary (e-commerce) shows "Customer" / "Order" / "Paid" / "Cancelled" in the UI
- Manager edits vocabulary for `lead='Comprador'`; UI updates in <5s without manual refresh
- Report export uses pipeline vocabulary (not canonical)

### 3.8 Lead status and life cycle

**What it provides.** Explicit and audited transitions between states `open`, `won`, `lost`, and controlled reopening.

**Principles.**
- Status `open` is the default
- Change to `won` or `lost` requires corresponding stage marked `is_won=true` or `is_lost=true`. Automatic trigger `fn_crm_lead_close_on_stage` applies (see reference)
- `closed_at` automatically filled in when going to won/lost; `null` when reopened
- Reopening allowed (status returns to `open`) with explicit audit; may be restricted by role (manager+)
- `lost_reason` mandatory text field when going to `lost` (`reason='requested_by_customer'`, `'price'`, `'no_response'`, `'product_unavailable'`, `'other'`)

**ACs main.**
- Moving lead to stage with `is_won=true` changes status to `won` automatically
- Attempt to mark lead `won` without going through a stage `is_won` returns 422 `must_transition_via_stage`
- Reopen lead `won` records activity `reopened` with `metadata.previous_status='won'` and `metadata.reason`

### 3.9 Tags and basic segmentation

**What it provides.** Free markers in leads and contacts to group/filter. In MVP: simple text[].

**Principles.**
- Column `tags text[] not null default '{}'` in `crm_leads` and in `contacts`
- GIN Indexing
- Tag promoted to tenant's "official tag" via `pipelines.settings.canonical_tags` (whitelist) — optional; without it it becomes free-form
- API: `POST /api/v1/leads/:id/tags/add { tags: ['vip', 'recompra'] }` and `.../tags/remove`
- **idempotent** operation (adding an existing tag is no-op)

**ACs main.**
- Lead receives tag `'vip'`; filter `?tag=vip` returns it
- Tag `'VIP'` (capital letter) and `'vip'` are treated as **different** in MVP (case-sensitive); decision to normalize granted
- Adding 100 simultaneous tags in 1 request returns 422 `tags_max_per_request_exceeded`

### 3.10 Search and filters

**What it provides.** API to search for leads and contacts with combined filters, cursor pagination, configurable ordering.

**Filters supported in MVP** (in `GET /api/v1/leads`):
- `pipeline_id`, `stage_id`, `owner_user_id`, `contact_id`, `status`
- `source` (whatsapp_inbound, nuvemshop_order, etc.)
- `tag` (one tag)
- `search` (ILIKE in `title`)
- `value_min` / `value_max`
- `created_after` / `created_before`
- `last_activity_after` / `last_activity_before`
- `expected_close_after` / `expected_close_before`
- `custom_field[KEY]=value` (JSONB containment)
- `is_overdue` (computed: lead `open` with `expected_close_date < today`)
- `order_by`: `created_at | last_activity_at | value_cents | position_in_stage`
- `order_dir`: `asc | desc`

**Principles.**
- Cursor pagination by default (HMAC-protected to prevent tampering)
- Default limit 50; max 200 per request
- Search ILIKE at `title` (no full-text in MVP; enters post-MVP phase if necessary)
- Filters ANDed (all must match)
- Notation `?campo[op]=valor` optional (gt/lt/gte/lte/in/contains/ilike) — decision in Spec

**ACs main.**
- `GET /api/v1/leads?pipeline_id=X&status=open&owner_user_id=ME&order_by=last_activity_at&order_dir=desc` returns filtered, ordered leads, with cursor to the next page
- Cursor manipulated returns 400 `cursor_invalid_signature`
- Invalid filter (unknown field) returns 422 `unknown_filter`

---

## 4. Non-Functional Requirements

### 4.1 Performance
- p95 lead creation via API: <300ms
- p95 deterministic identity resolution (3 fields): <100ms (indexed queries)
- p95 lead listing with 5 filters + cursor: <500ms up to 1M leads/tenant
- p95 of activity timeline insertion: <150ms
- Partitioning of `crm_lead_activities` by `(organization_id, performed_at)` when tenant exceeds 5M activities (decision in Spec)

### 4.2 Consistency
- Identity resolution and merge are transaction operations (strong consistency)
- Timeline is eventually consistent with event_log → workers (target latency <2s p95)
- Custom fields validated at application level (Zod dynamically generated); database accepts any jsonb (double validation is overkill in MVP)

### 4.3 Scalability
- Tenant target MVP: ~5k orders/month × 12 months × 5 years = ~300k leads in the long term (small to Postgres)
- Activities: ~5M/year per average tenant (see sizing in Sub-PRD 03)
- Essential indexes: `(org, contact_id)`, `(org, pipeline_id, status)`, `(org, owner_user_id, status)`, `(org, last_activity_at desc)`, GIN at `custom_fields` and `tags`

---

## 5. Sub-PRD Acceptance Criteria

Customer 360° is considered **MVP-complete** when:

1. ✅ Request Nuvemshop synchronizes to `crm_leads` in the "Orders" pipeline with correctly resolved contact (existing or created)
2. ✅ Message WhatsApp inbound from new phone creates contact + default lead; existing phone number reuses contact and creates activity
3. ✅ Deterministic Identity resolution passes in ≥95% of cases without needing `merge_queue`; remaining 5% fall in line with 2+ candidates visible
4. ✅ Manual merge of 2 duplicate contacts moves 100% of references (leads, conversations, activities) to primary; losers stay like tombstone
5. ✅ Timeline of a lead with request + 5 messages + 2 stage changes shows 8 activities ordered by `performed_at`
6. ✅ Custom field `data_aniversario` added to the pipeline appears in the new lead form in <5s; value is validated and persisted
7. ✅ Vocabulary of the "Orders" pipeline shows "Customer / Order / Paid / Canceled" in the UI; change propagates in <5s
8. ✅ Lead moved to stage marked `is_won=true` automatically becomes `status='won'` with `closed_at` filled in
9. ✅ 5 criteria combined filter (`pipeline_id`, `status`, `owner`, `tag`, `last_activity_after`) returns correct result in <500ms
10. ✅ Audit log capture: `contact.created`, `contact.merged`, `lead.created`, `lead.stage_changed`, `lead.won`, `lead.lost`, `custom_field.added`, `vocabulary.changed`

---

## 6. Dependencies

### Internal
- **Sub-PRD 01 (Base Platform)** — auth, RLS, audit log, event_log, API conventions. Blocking.

### External
- No direct. Identity resolution and timeline are internal layers.

### Decisions granted to Spec
- Partitioning of `crm_lead_activities` (exact partition strategy per month or per tenant)
- Generated column strategy vs JSONB index for custom fields hot
- Exact algorithm for "which contact wins in automatic merge" (oldest timestamp? most complete?)
- Tag deduplication policy (case-insensitive normalize? canonical_tags whitelist?)
- Future support for full-text search (Postgres `tsvector` or external service like Algolia/Meilisearch)

---

## 7. Sub-PRD Specific Risks

| # | Risk | Mitigation |
|---|---|---|
| C1 | **Identity resolution mismatch** (creates a duplicate when it should merge, or merges when it should separate) | Conservative algorithm in MVP (rather create and leave at `merge_queue` than merge wrong); Clear manual review UI; test with realistic dataset before production |
| C2 | **Merge of contacts loses data** | Atomic operation + savepoint per table; merge generates snapshot of the previous state in audit `metadata.before_state`; post-merge review process in the first week |
| C3 | **Timeline at very high volumes becomes slow** | Partitioning by `(org, performed_at)`; composite index; cleanup of very old `system` events (>2 years) with cold storage archive |
| C4 | **Custom fields explode schema** (tenant adds 50 fields, performance degrades) | MVP limit of 30 active fields per pipeline; UX warning at 20+; `deprecated=true` fields do not count |
| C5 | **Vocabulary causes confusion in UI** (attendant in BPO mode changes tenant and sees different vocabularies) | Hook `usePipelineVocabulary` always injects; never hardcoded strings in UI; visual cross-vocabulary tests |
| C6 | **Free-form tags turn into semantic chaos** ("vip" vs "VIP" vs "Vip" vs "cliente_vip") | Convention documentation; canonical_tags whitelist as optional feature; possible case-insensitive normalization in the post-MVP phase |
| C7 | **CPF captured but LGPD-protected not encrypted at-rest** | CPF in column with pgcrypto encrypted-at-rest; always query via function `decrypt_cpf()` that validates access; never log from CPF even in debug |

---

## 8. Out of Scope (of this sub-PRD)

- Probabilistic Identity resolution (Phase 3)
- Automatic merge with high confidence without review (deferred for post-MVP)
- Full-text search with semantic ranking (post-MVP)
- Saved segments / smart lists (post-MVP)
- Native integrated loyalty program (post-MVP)
- Automated post-conversation NPS (Sub-PRD 05 covers trigger; aggregate calculation is post-MVP)
- LTV calculator in real time (computed by trigger in MVP, but dashboard analytics is post-MVP)

---

## 9. Decisions granted for Spec (Phase 3)

A serem decididas no spec correspondente (`docs/specs/02-spec-customer-360.md`):

1. Complete SQL schema: `contacts`, `crm_pipelines`, `crm_stages`, `crm_leads`, `crm_lead_activities`, `crm_lead_links`, `merge_queue`
2. RLS policies per table
3. Triggers: `fn_crm_lead_close_on_stage`, `fn_update_last_activity_at`, `fn_emit_event_on_lead_change`
4. Exact identity resolution algorithm (including tiebreaker criteria when >1 candidate with the same confidence)
5. Schematic of the declarative custom fields schema (including all supported types and their validations)
6. Exact layout of the merge UI (mockups)
7. Partitioning and archive strategy for `crm_lead_activities`
8. Final catalog of activity canonical `type` (definitive names)
9. Policy of canonical_tags vs free-form
10. Canonical list of `lost_reason` allowed (with tenant extensibility?)

---

## Anexos

- `docs/research/reference-synthesis.md` (especialmente §3 Data model, §9 Anti-patterns, §10 Naming convention)
- `docs/prd/00-prd-master.md`
- `docs/prd/01-prd-platform-base.md`
- `tasks/todo.md`
