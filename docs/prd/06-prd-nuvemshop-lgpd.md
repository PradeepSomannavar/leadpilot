---
title: Sub-PRD 06 — Integration Nuvemshop + Webhooks LGPD
parent: 00-prd-master.md
depends_on: 01-prd-platform-base.md, 02-prd-customer-360.md
version: 0.1
status: under review
date: 2026-04-28
owner: Rafael Melgaço
referencia_arquitetural: docs/research/reference-synthesis.md
---

# Sub-PRD 06 — Integration Nuvemshop + Webhooks LGPD

> Layer that connects DeskcommCRM to the tenant's e-commerce backend. In MVP, the only provider is Nuvemshop. The entire integration was designed behind an abstract adapter (`EcommercePlatformAdapter`) so that VTEX and Shopify can enter later phases without changing the domain layer (`crm_leads`, `contacts`, `orders`). Here also live the 3 mandatory LGPD webhooks (`customer/redact`, `customer/data_request`, `store/redact`) — first-class regulatory contract, not afterthought.

---

## 1. Context & Positioning

Nuvemshop is the canonical source of tenant orders, customers, and catalog. Without this integration, DeskcommCRM becomes an inbox WhatsApp without order context — which generic B2B competitors already deliver. **Integration is what transforms "service" into "e-commerce-native service"**: each conversation carries visibility of the last order, payment status, tracking and abandoned cart.

Three coupled responsibilities justify living in the same sub-PRD: (a) **operational synchronization** (orders become leads in the "Orders" pipeline; status transitions move the card); (b) **hydration of identity resolution** (Sub-PRD 02 §3.3): clients Nuvemshop feed `contacts`; conflicts with contacts coming from WhatsApp fall into `merge_queue`; (c) **reactive LGPD compliance**: when Nuvemshop issues `customer/redact`, `customer/data_request` or `store/redact`, DeskcommCRM **must** respond within SLA (D+7 / D+15) with dense audit and correct cascade.

The layer needs to be **pluggable** (Nuvemshop is the first impl) and **resilient** (webhook not arriving = silent request loss). It is one of the three surfaces of the product where a defect becomes a direct regulatory incident (along with Base Platform and WhatsApp WAHA).

---

## 2. Scope

### Within the scope of this sub-PRD

1. Abstract interface `EcommercePlatformAdapter` and the first implementation `NuvemshopAdapter`
2. Flow OAuth of tenant connection to Nuvemshop (with encrypted-at-rest tokens)
3. Receiver of 8 webhooks Nuvemshop mandatory in MVP (5 from order/cart + 3 from LGPD)
4. HMAC validation, idempotency and webhook logging
5. Canonical processing pipeline (validate → log → resolve tenant → idempotency → resolve/create contact → apply domain change → emit canonical event → 200 immediate)
6. Initial post-connection sync (products, customers, orders from last 90 days) and manual re-sync
7. Logical model of table `orders` linked to `crm_leads` via polymorphic `crm_lead_links`
8. LGPD-specific regulatory Nuvemshop and SLAs endpoints
9. Configuration UI Nuvemshop in tenant admin (status, re-sync, logs, stage mapping)
10. Quota/rate limit handling of the Nuvemshop API
11. Resilience: retry, dead-letter, manual re-processing

### Outside the scope of this sub-PRD

- Generic modeling of `contacts` and `crm_leads` → Sub-PRD 02
- Generic LGPD framework (consent, endpoints `/api/v1/lgpd/*`) ? Sub-PRD 01 ?3.6
- Catalog Nuvemshop as chatbot RAG source → Sub-PRD 05 (this sub-PRD only delivers the product feed)
- Integration with VTEX and Shopify (Phase 5 of the roadmap)
- Kanban UI where the lead moved by the webhook appears → Sub-PRD 04

---

## 3. Capacidades Funcionais

### 3.1 Adapter pattern `EcommercePlatformAdapter`

**What it provides.** Abstract interface that isolates the domain layer (`crm_leads`, `orders`, `contacts`) of any e-commerce provider. Nuvemshop is the first impl in MVP; VTEX and Shopify enter Phases 5+ implementing the same interface without CRM rewrites.

**Canonical methods.** `fetchOrders(since)`, `fetchCustomers(since)`, `fetchProducts()`, `subscribeWebhooks(events[], url, secret)`, `redactCustomer(customer_id)`, `exportCustomerData(customer_id)`.

**Principles.**
- Adapter is **stateless** (state lives in `nuvemshop_connections`, `webhook_events_log`, `event_log`)
- Every outgoing call respects the provider's rate limit (see §3.11)
- Provider errors normalized for internal catalog (`platform_token_expired`, `platform_rate_limited`, `platform_not_found`); the caller does not need to know whether they came from Nuvemshop or VTEX
- **YAGNI**: no capabilities that VTEX/Shopify would need but Nuvemshop would not — comes in when the second adapter is implemented (see Master §6.6)

**ACs principais.**
- `NuvemshopAdapter implements EcommercePlatformAdapter` covers 100% of methods
- Domain layer **doesn't matter** `NuvemshopAdapter` directly; only receives data via canonical events in `event_log`
- Adding a second adapter (mock for testing) does not require touching domain code

### 3.2 OAuth Nuvemshop

**What it provides.** Standard OAuth 2.0 flow from Nuvemshop to authorize DeskcommCRM to operate the store. App embedded vs External **deferred to Spec**.

**Principles.**
- Tokens encrypted at rest via `pgcrypto`, **separate** key (`NUVEMSHOP_OAUTH_ENCRYPTION_KEY`) to reduce blast radius
- Refresh token rotation (each refresh invalidates the previous one)
- Connection status (`saudável | token_expirado | sem_permissão | desconectado`) visible in admin
- Token expired triggers transparent refresh; if it fails, connection becomes `token_expirado` and admin is notified
- Plaintext of tokens never in log or API response
- Minimum scopes displayed to admin before consent

**ACs principais.**
- Token is unreadable by plain SQL (encrypted bytea)
- Disconnection by retailer on panel Nuvemshop detected in <1h via healthcheck
- Reconnection preserves `connection_id` (does not create duplicate)

### 3.3 Tenant connection to Nuvemshop

**What it provides.** UI flow in the admin for the retailer (or super-admin on his behalf) to plug into Nuvemshop.

**Canonical sequence.** Admin clicks "Connect Nuvemshop" → redirect pro consent screen Nuvemshop with minimal scopes → callback OAuth receives `code` → adapter exchanges for tokens → persists encrypted (§3.2) → healthcheck (`/store/info`) confirms live connection → registers webhooks from §3.4 + triggers initial sync (§3.7). Failure shows actionable error ("invalid token", "insufficient scopes") + log.

**Principles.**
- Reconnection is first class case (not error), with identical flow
- Visual warnings when minimum scopes are missing
- 1 tenant = 1 connection Nuvemshop active in MVP (multi-store deferred)

**ACs principais.**
- Retailer connects in ≤4 clicks
- Healthcheck periodic detects token expired in <1h and updates status
- Connection displays `last_synced_at`, `webhook_count_received_24h`, `last_webhook_at`

### 3.4 Webhooks Nuvemshop (8 required in MVP)

**What it provides.** HTTP Receiver at `/api/v1/webhooks/nuvemshop/...` that receives events from the provider and converts them into changes in the domain.

**Events covered in MVP.**

| Event Nuvemshop | Action at DeskcommCRM |
|---|---|
| `order/created` | Creates lead in pipeline "Orders", stage "Awaiting payment"; create/resolve contact via §3.6; activity `nuvemshop_order_created` |
| `order/paid` | Move lead to "Paid" stage (default; configurable §3.10); activity `nuvemshop_order_paid`; automatic transition from `status` follows Sub-PRD 02 §3.8 |
| `order/cancelled` | Move lead to "Canceled" stage; status `lost`; `lost_reason='cancelled_by_customer'` or `'cancelled_by_store'` (mapping Nuvemshop → CRM deferred to Spec) |
| `order/fulfilled` | Move lead to "Sent" or "Delivered" stage depending on payload; activity `nuvemshop_order_fulfilled` |
| `cart/abandoned` | Creates lead in "Orders" pipeline, "Abandoned cart" stage (chatbot and operator recovery target) |
| `customer/redact` | LGPD: anonymizes contact + cascade (see §3.9) |
| `customer/data_request` | LGPD: generates structured export (delegated to the Sub-PRD 01 §3.6 flow) |
| `store/redact` | LGPD: retailer canceled account Nuvemshop; mass redact of entire tenant with flag `emergency=true` (see §3.9) |

**Principles.**
- Nuvemshop subscribes to each webhook; we check HMAC with the tenant's own secret (generated during onboarding, see Sub-PRD 01 §3.7)
- 200 returned **immediate** after validation + logging (downstream processing is asynchronous via `event_log`)
- Mapping "Nuvemshop status → stage CRM" has canonical default but is **customizable** per tenant (§3.10)

**ACs main.**
- 8 listed events are processed without loss in 24h window under normal load (5k requests/month = ~7 webhooks/h peak)
- Webhook with invalid HMAC returns 401 but is logged into `webhook_events_log` with `valid_signature=false`
- Duplicate Webhook (same `external_event_id`) returns 200 without processing 2x (see §3.5)

### 3.5 Webhooks validation

**What it provides.** Guarantee that every request is authentic, unique, and auditable — regardless of whether processing is successful.

**Principles.**
- HMAC validation with own secret per tenant; rotatable secret via UI
- **Audit log of each receipt** (even invalid) with flag `valid_signature=false` — vital to detect spoof
- Idempotency via `unique (provider='nuvemshop', external_event_id)` in `webhook_events_log`
- Log sanitization: never HMAC signature, tokens OAuth, CPF, payment data
- Replay protection: timestamp >5min skew rejected (`error.code='webhook_timestamp_skew'`)

**ACs main.**
- Webhook replay 1h later returns 200 (idempotence) without reprocessing
- Webhook with wrong signature is logged but not processed; operational alert if rate >1%/h
- Logs in `webhook_events_log` contain neither tokens nor CPF

### 3.6 Canonical processing pipeline

**What it provides.** Fixed sequence that **every** webhook Nuvemshop goes through, guaranteeing audit invariants and idempotence before any change in the domain.

**Sequence.** (1) validate HMAC — 401 if invalid but logs; (2) raw log at `webhook_events_log` (payload + sanitized headers + timestamp); (3) resolve tenant via `webhook_path_token` or subdomain (Spec decision); (4) idempotence check (if `(provider, external_event_id)` already processed, returns 200); (5) resolve/create contact via deterministic identity resolution (Sub-PRD 02 §3.3); conflict → `merge_queue` (Sub-PRD 02 §3.4); (6) apply changes to the domain (create lead, move stage, update `orders`); (7) issue canonical event at `event_log` (`nuvemshop.order_paid`, etc.) to downstream workers; (8) return 200 immediate.

**Principles.**
- No trigger Postgres does HTTP (legacy rule — `event_log` is the fan-out point)
- Failure **after** raw log goes to internal retry (§3.12), does not return error to Nuvemshop (avoids duplicate retry)
- Error **before** raw log (invalid HMAC, corrupt payload) yes returns error

**ACs main.**
- p95 of the receiver (validation + log + 200) <300ms
- 200 returned before workers finish; admin sees "pending" in logs (§3.10)
- Failure to create lead after raw log DOES NOT return error to Nuvemshop

### 3.7 Initial sync after connection

**What it provides.** When the tenant connects (or requests re-sync), DeskcommCRM pulls relevant state from Nuvemshop to hydrate the CRM.

**Synced domains.**
- **Products** — feed for RAG (Sub-PRD 05); cursor pagination; throttle to rate limit
- **Customers** — feeds identity resolution; conflicts with WhatsApp contacts generate `merge_queue`
- **Historical orders (last 90 days)** — creates leads + retroactive activities; **idempotent**

**Principles.**
- Sync can take hours in large stores (50k orders); runs in worker background
- UI shows progress: % complete, ETA, partial counters per domain
- Idempotence via `unique (provider, external_id)` in `orders` and `(organization_id, email)` in `contacts`
- Manual re-sync with 4 modes: **all / only customers / only products / only orders from the last 7 days** (last one is the case "webhook crashed over the weekend, I want to recover")

**ACs principais.**
- 5k requests: sync ≤30min; 50k orders: ≤6h without blocking admin
- Re-sync "last 7 days" in active store does not duplicate leads
- Sync interrupted (deploy, network) resumes from where it left off

### 3.8 Table `orders` (logical model)

**What it provides.** Structured snapshot of the request as it came from Nuvemshop. It does not replace the corresponding lead — it coexists with it.

**DIRC principles applied.**
- Linked to `crm_leads` via `crm_lead_links` polymorphic (`target_kind='order'`, `target_id=<order.id>`) — path **R**reference
- Keeps `external_id`, `external_provider='nuvemshop'`, `payload jsonb` with full snapshot of Nuvemshop
- **DOES NOT duplicate** `value_cents`, `currency`, `status` that already live natively in `crm_leads` — these are accessed via FK when needed (DIRC: use Reference when Calculate is not enough)
- `orders`'s own fields: items (product line), shipping_address, payment_method, tracking_code, fulfillment_status — things that **don't** make sense in `crm_leads` (lead is generic cross-pipeline; orders is specific to e-commerce)

**Operating principles.**
- 1 pedido Nuvemshop = 1 row em `orders` + 1 lead em `crm_leads` linkados via `crm_lead_links`
- Order update (ex: `order/fulfilled`) updates `orders.payload` (new snapshot) **and** triggers change in the corresponding `crm_leads.stage_id`
- Complete schema structure is deferred to Spec

**ACs principais.**
- Lead created by `order/created` is linked to a row in `orders` via `crm_lead_links`
- Order update (paid → fulfilled) updates `orders.payload` and moves the lead, **without creating duplicate lead**
- Query "all requests from contact X with their pipeline status" uses join via `crm_lead_links` + `crm_leads` + `orders` (final decision in Spec)

### 3.9 LGPD-specific deste sub-PRD

**What it provides.** Nuvemshop's 3 webhooks LGPD are first class regulatory contract. The generic framework (consent, audit, endpoints `/api/v1/lgpd/*`) is in Sub-PRD 01 §3.6 — here we only describe the specific one for the receiver Nuvemshop.

**Endpoints.** `POST /api/v1/webhooks/nuvemshop/customer-redact`, `.../customer-data-request`, `.../store-redact`.

**LGPD pipeline.** Validate HMAC → raw log with flag `is_lgpd=true` → resolve tenant → execute redact/export (cascade by type) → confirm with Nuvemshop via callback → detailed audit.

**SLAs and alarms.**
- `customer/data_request` delivered in **D+7 working days**, alarm in **D+5**
- `customer/redact` applied in **D+15 working days**, alarm in **D+10**
- `store/redact` is large operation (all tenant); SLA D+15 with flag `emergency=true` in the audit and immediate notification to the super-admin

**Dense audit required.** `who_initiated`, `which_customer`, `mode` (anonymize/delete/export), `cascaded_to` (`[contacts:1, conversations:N, messages:M, activities:K, orders:O]`), `confirmed_at`.

**Anonymization cascade (`customer/redact`).** `contact` → `is_anonymized=true`, PII becomes "Anonymized Client #N"; `conversations` → preserve timestamps; anonymized name; clean metadata; `messages` → text content preserved if tenant configured retention; **media removed from storage always**; `activities` → types preserved, payload sensitive redacted.

**Immutability.** Anonymized data **cannot be reversed** (final decision, Sub-PRD 01 §3.6). Attempt returns 405.

**ACs main.**
- `customer/redact` → audit records start; cascade applied at ≤D+15; confirmation at Nuvemshop with timestamp
- `customer/data_request` → export generated via Sub-PRD 01 flow; SLA D+7 met in ≥99% of cases
- `store/redact` → super-admin notified; scheduled massive redact; `emergency=true` no audit
- Alarm on D+5/D+10 triggers operational notification if job has not yet been executed

### 3.10 Nuvemshop configuration in tenant admin

**Capabilities.**
- **Connection status** (healthy / token_expirado / no_permission / disconnected)
- **Manual re-sync** with 4 options (all / customers / products / orders last 7 days)
- **Recent webhooks logs** (last 50, processed/pending/failed status, link to sanitized detail)
- **Customizable stage mapping** (default: `order/paid` → "Paid"; `order/cancelled` → "Cancelled")
- **Mapping from `payment_method`** Nuvemshop → lead tag/custom_field

**Principles.**
- Mapping change is audited and applies **as of the change** (past events are not retroactively reprocessed)
- Manual re-sync is idempotent (§3.7)

**ACs main.**
- Re-map `order/paid` to stage "Invoiced" → next event goes to "Invoiced"
- Admin can manually reprocess webhook in state `failed`
- Connection status updates in ≤1min after actual change

### 3.11 Quota / rate limit Nuvemshop

**Principles.**
- Exponential backoff on outgoing calls (exact parameters deferred to Spec)
- Worker respects headers `X-RateLimit-Remaining` and `Retry-After`
- Operational alarm if rate limit exceeded >3x in 1h
- Healthcheck at low frequency (every 30min) to avoid consuming quota

**ACs main.**
- Sync of 50k requests does not exceed rate limit (workers respect `Retry-After`)
- Alarm goes off if 3+ calls in 1h return 429

### 3.12 Resilience

**Principles.**
- Retry worker for webhooks that failed to process (separate from Nuvemshop retry)
- **Dead-letter queue after 8 attempts** with exponential backoff; event is `dead_letter` at `webhook_events_log`
- Manual re-processing via admin UI (§3.10): admin chooses to "try again" → runs pipeline §3.6 from step 5 onwards (raw log already exists, idempotence protects)
- Exact backoff policy deferred for Spec

**ACs main.**
- Temporary failure (DB unavailable 30s) absorbed without loss
- Persistent failure (mapping bug) leaves webhook in DLQ after 8 attempts; admin notified
- Webhook in DLQ reprocessed after fix applies change normally

---

## 4. Non-Functional Requirements

### 4.1 Performance
- p95 of webhook receiver (validation + raw log + 200): <300ms
- p95 of the downstream pipeline (resolve contact + create lead + emit event): <2s
- Initial sync: 5k requests in ≤30min; 50k orders in ≤6h
- Healthcheck Nuvemshop every 30min per connected tenant

### 4.2 Security
- Tokens OAuth encrypted-at-rest with separate key (`NUVEMSHOP_OAUTH_ENCRYPTION_KEY`)
- HMAC mandatory on **every** webhook (never accept insecure even on tenant dev)
- Log sanitization: never CPF, never token, never log payment data
- Webhook secret rotatable by UI without losing history
- DNS rebinding protection on the receiver

### 4.3 Compliance
- SLA `data_request` D+7; `redact`D+15; `store/redact` D+15 with `emergency=true`
- Operational alarm on D+5 and D+10 respectively
- Dense audit of each run LGPD with `who/which/mode/cascaded_to/confirmed_at`
- Immutable anonymization (irreversible by design)

### 4.4 Observability
- Metrics: webhook_count_received_24h, webhook_count_failed_24h, webhook_processing_lag_p95, sync_progress_pct, oauth_health_status, lgpd_pending_jobs
- Sentry for adapter and receiver errors
- Audit log of each webhook receipt (even invalid ones)

### 4.5 Resilience
- Exponential Retry (8 attempts) before DLQ
- Strong idempotence via `unique (provider, external_event_id)`
- Idempotent manual re-sync
- Dead-letter visible and re-processable via UI

---

## 5. Sub-PRD Acceptance Criteria

The Nuvemshop + LGPD integration is considered **MVP-complete** when:

1. ✅ Tenant connects Nuvemshop in ≤4 clicks; status becomes "healthy"; webhooks are self-registered; initial sync fires
2. ✅ Initial store sync with 5k orders completed in ≤30min, populating `contacts`, `orders`, `crm_leads` and RAG feed without duplication
3. ✅ The 8 webhooks (5 operational + 3 LGPD) are received, validated, idempotent and processed without loss in a 24-hour window under normal load
4. ✅ `order/paid` received moves the corresponding lead to the "Paid" (or customized) stage and generates activity `nuvemshop_order_paid` in <2s p95
5. ✅ `cart/abandoned` creates lead in "Abandoned cart" ready for chatbot/operator recovery
6. ✅ Identity resolution conflict (customer Nuvemshop vs contact WhatsApp) generates entry at `merge_queue` instead of duplicating or wrongly merging
7. ✅ Webhook with invalid HMAC returns 401 and is logged in with `valid_signature=false`
8. ✅ `customer/redact` applies cascade (contact + conversations + messages media + activities) with dense audit and confirmation to Nuvemshop in ≤D+15
9. ✅ `customer/data_request` triggers flow from Sub-PRD 01 §3.6 and delivers export in ≤D+7
10. ✅ `store/redact` notifies immediate super-admin and runs massive tenant redact with flag `emergency=true`
11. ✅ Manual re-sync ("last 7 days") in active store does not duplicate leads
12. ✅ Webhook that failed 8x falls into DLQ visible in the UI and can be re-processed manually
13. ✅ Expired OAuth token detected in <1h, tenant status updates, admin notified
14. ✅ Alarms on D+5 (data_request) and D+10 (redact) trigger if SLA was not met

---

## 6. Dependencies

### Internal
- **Sub-PRD 01 (Base Platform)** — auth, RLS, audit log, event_log, generic LGPD framework, API conventions, onboarding (generates webhook_secret). Blocking.
- **Sub-PRD 02 (Customer 360)** — `contacts`, `crm_leads`, identity resolution, `merge_queue`, `crm_lead_activities`, `crm_lead_links`. Blocking.

### External
- **Account Nuvemshop developer** + registered app (production) with defined minimum scopes
- **Access to OAuth endpoints from Nuvemshop** (production and sandbox)
- **`pgcrypto` active** on Postgres (Supabase) — see Sub-PRD 01 §4.1
- **Worker runtime** for background jobs — decided after this PRD; see item 13 of §9

### Decisions granted to Spec
- App embedded vs External from Nuvemshop
- Schema of `orders` and `webhook_events_log` (including partitioning)
- Official lib Nuvemshop (Node SDK) vs own wrapper
- Exact export format LGPD (JSON structure, PDF layout)
- Exact webhook retry policy (backoff intervals, jitter, final number of retries)
- Partitioning of `webhook_events_log` (per month? per tenant?)
- Canonical mapping of status Nuvemshop → stage CRM (especially nuance of `order/paid` arriving before `order/created` in rare cases)
- Support for `cancellation_reason` Nuvemshop → `lost_reason` CRM (mapping table)
- Receiver routing (`webhook_path_token` vs subdomain) — inherited from Sub-PRD 01 Spec

---

## 7. Sub-PRD Specific Risks

| # | Risk | Mitigation |
|---|---|---|
| N1 | **Token OAuth expired and tenant does not reconnect** (silently loses sync) | Healthcheck every 30 minutes; status visible in admin; notification to admin via email/in-app; operational alarm after 24 hours without reconnection |
| N2 | **Contractual change from Nuvemshop** (webhook deprecation, auth change, new payload format) | Adapter pattern isolates; subscribe to Nuvemshop release notes feed; contract testing at CI; payload version registered at `webhook_events_log` to help with migrations |
| N3 | **Webhook Nuvemshop does not arrive** (network, configuration, deploy) — silent loss | Manual re-sync "last 7 days" covers gaps; alarm if webhooks rate drops >50% versus moving average; periodic healthcheck |
| N4 | **LGPD redact applied wrong** (wrong client anonymized due to bug in identity resolution) | Conservative identity resolution (prefer `merge_queue` which is the wrong automatic merge); dense audit enables forensics; post-redact review process in the first week of each tenant in production |
| N5 | **LGPD data_request not delivered on D+7** → ANPD fine | Asynchronous job with its own queue + alarm on D+5; escalation runbook for super-admin; SLA monitored on the platform dashboard |
| N6 | **Initial sync takes days and blocks admin** | Worker in background; UI shows progress and ETA; chunking + cursor to resume after interruption; throttle to respect rate limit Nuvemshop |
| N7 | **Conflict identity resolution generates huge `merge_queue`** (store with 50k historical customers vs existing WhatsApp) | batch merge UI; option to "auto-accept" merges with high confidence after human review of the first 100; clear documentation for retailers in onboarding |
| N8 | **Re-sync corrupts state** (idempotence fails due to bug) | Idempotence tested with production fixture (re-running sync 3x should result in zero new lines); rollback procedure documented |
| N9 | **`pgcrypto` encryption key leaked** → all OAuth tokens exposed | Separate key (`NUVEMSHOP_OAUTH_ENCRYPTION_KEY`) from the others; planned quarterly rotation; background re-encryption process; key in installation `.env` (permission 600) — **no read audit** |
| N10 | **Rate limit Nuvemshop exceeded** during incident blocks other tenants | Worker pool per tenant (not global); circuit breaker if 429 persistent; alarm in 3+ attempts in 1h |

---

## 8. Out of Scope (of this sub-PRD)

- Integration with VTEX, Shopify, or other platforms — Phase 5 of the roadmap
- Multi-store per tenant (1 tenant connecting to N stores Nuvemshop) — post-MVP
- Webhooks Nuvemshop in addition to the 8 listed (e.g. `category/created`, `coupon/used`) — add when real demand arises
- Order analytical dashboard (top products, conversion rate, etc.) — post-MVP, possibly future Sub-PRD
- Two-way sync (DeskcommCRM updating orders on Nuvemshop) — post-MVP
- Sandbox support Nuvemshop in production (each tenant prod uses only prod) — sandbox restricted to CI/dev
- Authorship of recovery campaigns from `cart/abandoned` — Sub-PRD 05 covers IA handoff; structured campaign is post-MVP
- Advanced metrics LGPD (dashboard of pending jobs per tenant, detailed SLA tracking) — post-MVP
- BYO Nuvemshop credentials (retailer brings own tokens without OAuth) — post-MVP

---

## 9. Decisions granted to Spec

A serem decididas no spec correspondente (`docs/specs/06-spec-nuvemshop-lgpd.md`):

1. **App embedded vs External** from Nuvemshop (impact on onboarding UX and available scopes)
2. **Schema SQL completo** de `nuvemshop_connections`, `orders`, `webhook_events_log` (incluindo particionamento)
3. **Lib Nuvemshop**: official SDK vs own wrapper (evaluate SDK maturity in PT-BR)
4. **Exact export format LGPD**: JSON structure and signed PDF layout
5. **Retry policy**: exact backoff intervals, jitter, final number of retries before DLQ
6. **Partitioning of `webhook_events_log`**: per month, per tenant, or both
7. **Receiver routing**: `webhook_path_token` vs subdomain (decision aligned with Sub-PRD 01)
8. **Mapping status Nuvemshop → stage CRM**: canonical table + nuance of `order/paid` arriving before `order/created` (rare race condition)
9. **`cancellation_reason` Nuvemshop → `lost_reason` CRM**: mapping table (extensible by tenant?)
10. **Specific rate limit backoff Nuvemshop**: exact parameters based on testing
11. **`webhook_events_log`** retention policy: hot 90 days, cold after (S3?)
12. **Admin notification structure** about expired token, store/redact, DLQ (in-app, email, both)
13. ~~**Worker runtime**: Vercel Functions, external service (Render, Railway), or managed queue (Inngest, Trigger.dev)~~ — **decided, and out of this list since then**: own runtime, in the service `worker` of `docker-compose.prod.yml`, in the installer's infrastructure. The two execution paths (the entrypoint of `worker` and the handlers of `event_log`) are in [`docs/specs/07-spec-events-workers.md`](../specs/07-spec-events-workers.md) §6
14. **Contract testing strategy** with sandbox Nuvemshop in CI

---

## Anexos

- `docs/research/reference-synthesis.md` — pontos herdados (especialmente §6 webhooks, §11 LGPD, §13 anti-patterns de trigger HTTP)
- `docs/prd/00-prd-master.md` (especialmente §6.1 Adapter pattern, §6.6 LGPD, §7 Conformidade)
- `docs/prd/01-prd-platform-base.md` (especialmente §3.6 LGPD framework, §3.8 API conventions)
- `docs/prd/02-prd-customer-360.md` (especialmente §3.1 Contact, §3.2 Lead, §3.3 Identity resolution, §3.4 Merge)
- `tasks/todo.md`
