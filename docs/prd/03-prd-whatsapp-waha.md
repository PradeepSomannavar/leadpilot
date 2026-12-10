---
title: Sub-PRD 03 — Canal WhatsApp via WAHA Plus
parent: 00-prd-master.md
depends_on: 01-prd-platform-base.md, 02-prd-customer-360.md
version: 0.1
status: under review
date: 2026-04-28
owner: Rafael Melgaço
referencia_arquitetural: docs/research/reference-synthesis.md
---

# Sub-PRD 03 — Canal WhatsApp via WAHA Plus

> Defines how DeskcommCRM connects to WhatsApp via WAHA Plus (unofficial API) — from number connection via QR code, receiving and sending messages, media support, multi-number and multi-attendant, to the anti-ban defenses that underpin the operation. It is the primary channel for the product; without it, the CRM does not operate. Schema depth, exact payloads and handler code are for `docs/specs/03-spec-whatsapp-waha.md`.

---

## 1. Context & Positioning

WhatsApp is the **dominant** channel in Brazilian SME e-commerce — where 80%+ of customer↔store interactions take place. The official API Meta (Cloud API) is restrictive (template approved for proactive messaging outside the 24-hour window, cost per conversation, approval latency), unsuitable for high-volume BPO operations with mostly reactive traffic.

DeskcommCRM adopts **WAHA Plus** (non-Core) as a channel solution: unofficial API based on WhatsApp Web reverse engineering, **native multi-tenant** (1 instance supports N sessions), with auth via SHA512 hash on `WAHA_API_KEY`. Explicit trade-off: WAHA has no contractual SLA with Meta — numbers can be banned at any time if traffic clashes with human behavior. **All engineering of this sub-PRD is ultimately ban defense.**

The architecture defined here governs: (a) sessions (1 session = 1 number WhatsApp per tenant); (b) inbound ingestion via HMAC-protected webhook with strong idempotence; (c) sending with optimistic persistence; (d) anti-ban by throttle + warm-up + spinning + STOP detection; (e) auto-recovery crons; (f) multi-number and multi-attendant support from day 1.

Meta's 24-hour window (proactive submission only with approved template outside the window) **does not apply directly to WAHA Plus** because WAHA does not use Cloud API; but it is maintained as **good operational practice** because WhatsApp detects patterns and punishes. Templates approved via the official API are **outside the scope of the MVP**.

---

## 2. Scope

### Within the scope of this sub-PRD

1. **`channel_sessions`** model (1 session = 1 number WhatsApp per tenant) and its life cycle (STARTING → SCAN_QR_CODE → WORKING → STOPPED → FAILED)
2. Number connection via **QR code** through the UI (frontend polls endpoint `/qr`)
3. Receiving messages via **webhook HMAC-SHA512** with idempotency via `(organization_id, external_id)`
4. **Sending messages** with optimistic UI (status `sending` before dispatching to WAHA)
5. **Tipos de mensagem suportados**: text, image, video, audio, document, sticker, location, contact, reaction, system
6. **Media via Supabase Storage** (NEVER inline base64), with signed URL passed to WAHA
7. **Anti-ban**: throttle, jitter, warm-up, copy spinning, STOP detection, daily limits, time window
8. **Multi-number per tenant** (1-2 numbers in MVP-B), with own health check
9. **Multi-atendente**: assinar `message.any` pra capturar mensagens enviadas por outros devices vinculados; tratamento de `fromMe=true`
10. **Mandatory Crons**: `sync-sessions`, `recover-stuck-messages`, `process-pending-webhooks`
11. **Hosting WAHA** (Railway in MVP, VPS Hostgator in production; BYO documented as Phase 2)
12. Handling of critical **edge cases** (session crashes, QR expires, number banned, message out of order, duplicate message, large media, Safari audio, text >4096, groups)

### Outside the scope of this sub-PRD (cross references)

- Contact model and identity resolution from E.164 telephone → see Sub-PRD 02 §3.1 and §3.3
- Lead Model, polymorphic timeline `crm_lead_activities` (`whatsapp_inbound`, `whatsapp_outbound`) → see Sub-PRD 02 §3.5
- Auth, RLS, audit log, `event_log` consumed by workers, API conventions → see Sub-PRD 01 §3.2, §3.5, §3.8
- Pipeline Kanban, assigning conversations to agents, routing → see Sub-PRD 04
- IA respondendo automaticamente, sentiment detection, handoff → vide Sub-PRD 05
- 24h window Meta with templates approved via official Cloud API → Phase 2, outside of MVP
- Webhooks Nuvemshop e LGPD → vide Sub-PRD 06

---

## 3. Capacidades Funcionais

### 3.1 `channel_sessions` model and life cycle

**What it provides.** Canonical representation in the DB of each number WhatsApp connected to a tenant. 1 session = 1 number = 1 WAHA instance with unique name (ex: `tenant_<org_id>_<seq>`). Every inbound/outbound is tied to a session.

**Principles.**
- Table `channel_sessions` (tenant-aware, RLS via `fn_user_org_ids()`); key columns: `organization_id`, `session_name` (single), `phone_number` (E.164, populated after pairing), `status` enum-text, `engine` (`NOWEB` default, `WEBJS` optional), `webhook_secret` (session generated), `last_health_check_at`, `metadata` jsonb
- Canonical states: `STARTING`, `SCAN_QR_CODE`, `WORKING`, `STOPPED`, `FAILED`
- **Engine NOWEB by default** (lighter, without Chromium); **WEBJS only for specific features** (animated stickers, interactive lists/buttons) — decision per feature, not per entire session; revisit at Spec
- `webhook_secret` is **unique per session** (not global) — facilitates revocation and rotation
- 1 tenant can have N sessions (MVP-B: 1-2 per tenant; architecture supports more)
- Auth WAHA: `WAHA_API_KEY` stored as plaintext **SHA512 on server WAHA; the backend DeskcommCRM stores the plaintext in `.env` of the installation (permission 600)
- Status change is a timeline event + audit (`channel_session.status_changed`)

**ACs main.**
- Super-admin or tenant admin creates session via UI/API; backend creates record at `channel_sessions` with status `STARTING` and fires `POST /api/sessions` at WAHA
- Newly created session transitions to `SCAN_QR_CODE` in ≤10s (or returns `FAILED` with `metadata.error_code`)
- Session list shows: number, status, last health check, message count in the last 24 hours
- Attempt to create duplicate session (same `session_name`) returns 409 `session_already_exists`
- Status change records activity `channel_session.status_changed` with `metadata.from` and `metadata.to`

### 3.2 Number connection via QR code

**What it provides.** Pairing flow WhatsApp by the user (tenant admin or super-admin) scanning QR code with the phone's WhatsApp app.

**Principles.**
- Frontend opens "Connect number" screen; backend creates session (if not already exists) and exposes proxy endpoint `/api/v1/channel-sessions/:id/qr`
- Frontend does **polling** every 5s on the proxy while status = `SCAN_QR_CODE`; backend does internal fetch for `GET /api/sessions/<name>/auth/qr` from WAHA
- QR code expires in **~60s** (WhatsApp rule); frontend forces **auto-refresh every 30s** even without state change
- Scan completion triggers webhook `session.status` from WAHA → backend updates status to `WORKING` and extracts `phone_number` from `me.id` in the payload
- UI shows states: "Generating QR…", "Scan now" (with QR + countdown), "Connected!" (with phone_number), "Failed" (with retry)
- Polling ends automatically when status changes to `WORKING` or `FAILED`

**ACs main.**
- User initiates connection; sees QR on screen in ≤15s
- QR not scanned in 60s is replaced by new QR without manual reload
- After scanning, status changes to `WORKING` in ≤5s and UI shows confirmation with connected number
- Attempt to get session QR already `WORKING` returns 409 `session_already_connected`
- Webhook `session.status=FAILED` (e.g. user closed WhatsApp Web on phone) transitions session to `FAILED` and UI signals

### 3.3 Receiving messages via webhook

**What it provides.** DeskcommCRM receiving endpoint that validates HMAC, persists inbound message with strong idempotence, and triggers the processing pipeline (Customer 360, IA, automations).

**Principles.**
- Canonical endpoint `/api/v1/webhooks/waha/:session_name` (or equivalent path-token — decision in Spec)
- **HMAC validation-SHA512** with timing-safe compare; read `req.text()` **raw** (before any parse) so that the hash matches; key = session `webhook_secret`
- **Idempotence** via constraint `unique (organization_id, external_id)` on `messages`; in collision Postgres returns `code === '23505'` which is captured and treated as **no-op with 200 OK** (not 4xx, so as not to trigger a retry of WAHA)
- **Every inbound message is logged RAW at `webhook_events_log`** (append-only) **before** parse — source of truth for debug and replay
- Canonical handler string:
  1. Validate HMAC; failure → 401 no body
  2. `INSERT INTO webhook_events_log (...)` raw
  3. Payload parse; resolve tenant via `session_name`
  4. **Upsert contact** via Sub-PRD 02 §3.3 (E.164 phone derived from `from`)
  5. **Upsert conversation** (1 conversation by `(org, contact, channel_session)`)
  6. **INSERT message** (capturing `code === '23505'` in duplicate)
  7. INSERT activity `whatsapp_inbound` into `crm_lead_activities`
  8. Emit `event_log` (`whatsapp.message_received`) — workers consume to trigger AI, automations, sentiment (Sub-PRDs 04 and 05)
  9. Reply 200
- **Trigger Postgres NEVER does HTTP** (inherited rule): all external integration goes through a worker that reads `event_log`
- Ordering by `sent_at` (coming from payload WAHA), **not** by `created_at` from DB — messages may arrive out of order (see Risks §7)
- Messages in **groups** (`chatId.endsWith('@g.us')`) are persisted but **DO NOT** trigger lead/deal binding (avoids "infinite deal" in groups)

**ACs main.**
- Webhook with invalid HMAC returns 401 and nothing is written to `webhook_events_log`
- Webhook with valid HMAC writes raw to `webhook_events_log` even if parse fails later
- Message with already existing `external_id` returns 200 without inserting duplicates (idempotence)
- Inbound message from new phone creates contact + conversation + message + activity in <2s p95
- Group message (`@g.us`) is written to `messages` with `is_group=true`, without creating/updating lead
- Load of 100 webhooks/s sustained for 1min without loss or duplication

### 3.4 Sending messages (outbound)

**What it provides.** Attendant (or AI worker) triggers message; system persists immediately with `status='sending'`, dispatches to WAHA, and updates status according to acks (`sent`, `delivered`, `read`, `failed`).

**Principles.**
- **Optimistic UI**: backend does `INSERT INTO messages (..., status='sending')` **before** calling WAHA; UI shows message immediately with sending indicator
- Endpoints WAHA used: `POST /api/sendText`, `/api/sendImage`, `/api/sendFile`, `/api/sendVoice`, `/api/sendLocation` (canonical MVP list)
- `chatId` format `<phone_e164_sem_+>@c.us` (ex: `5511999998888@c.us`)
- Response WAHA successfully → backend updates `external_id` and `status='sent'`
- Response WAHA with error → `status='failed'` + `metadata.error_code` + activity on timeline
- Subsequent acks (delivered/read) arrive via webhook `message.ack` and update `status` + `delivered_at` / `read_at`
- Respects **anti-ban** (see §3.7): every send call goes through a queue with throttle per session
- **24h window**: UI alerts attendant when the last inbound contact was >23h ago (red badge); sending is not blocked (WAHA does not require a template), but is discouraged outside the window

**ACs main.**
- Attendant clicks "Send"; message appears in the thread in <200ms with "sending" indicator
- Successful dispatch to WAHA updates status to `sent` in <2s p95
- Dispatch failure marks `status='failed'`, shows retry in the UI, and creates activity `whatsapp_send_failed`
- Text >4096 chars is **chunked** into N messages preserving order (algorithm in Spec)
- Send to `chatId` in invalid format returns 422 `invalid_chat_id`
- Sending outside the 24h window is NOT blocked but UI shows warning "last interaction Xh ago"

### 3.5 Supported message types

**What it provides.** Multi-type support in MVP, covering real-world e-commerce usage.

| Type | Inbound | Outbound | Notes |
|---|---|---|---|
| `text` | yes | yes | UTF-8; chunking in >4096 chars in outbound |
| `image` | sim | sim | jpeg/png/webp; max 16MB no outbound |
| `video` | sim | sim | mp4 preferido; max 16MB |
| `audio` | yes | yes | OGG inbound (default WhatsApp); see §3.6 on Safari |
| `document` | sim | sim | PDF, DOCX, XLSX; max 16MB |
| `sticker` | sim | sim | requer engine WEBJS pra animados |
| `location` | sim | sim | lat/lng + label opcional |
| `contact` | yes | yes | vCard; card and reply/quote previews show name, and phone accepts properties `TEL` with group (`item1.TEL`) |
| `reaction` | yes | yes | emoji in specific message |
| `system` | yes | no | WhatsApp events (revocation, edit) — records in timeline |

**Principles.**
- Each type has `messages.type` canonical enum-text
- `payload` jsonb by type (structure defined in Spec)
- Messages **edited** or **revoked** (deleted by the client) arrive as `system` and update the original record (keeping history at `metadata.previous_text`)

**ACs principais.**
- Receipt of each of the 10 types is persisted with correct `type` and parsed payload
- Outbound image with upload + signed URL passes through WAHA and arrives at the client in <10s p95
- Revoked message is marked (`revoked_at`) in the thread, with the original timestamp preserved; the bubble turns gray and says who deleted it. The **text** follows the `lib/messaging/deleted.ts` rule: the one revoked **by contact** does not show the text; the one revoked **by the attendant** remains visible to the team, marked "Only visible here in the CRM". Search, citation and PDF of the conversation do not show the deleted text. Whoever deletes it via the WhatsApp** app (the contact, or the number itself on the cell phone) leaves an audit trail (`message.revoked_in_channel`: the event, never the body); the erase made by the CRM screen is audited as `message.revoked`, with the actor, and the echo that the WhatsApp returns from it does not generate a double track when it arrives after the route stamps `revoked_at`, nor in a re-delivery of the same event (the ingest only records the line that was not yet erased). If the echo arrives before the stamp — the route stamps after the WAHA responds, and the order is not guaranteed or measured —, an extra `message.revoked_in_channel` comes out next to the `message.revoked`

### 3.6 Media via Supabase Storage

**What it provides.** Media pipeline that **NEVER** passes base64 inline to WAHA (avoids timeouts, OOM, bandwidth costs); uses Supabase Storage as intermediate CDN.

**Principles.**
- **Outbound**: the attendant uploads through the frontend → Supabase Storage (per-tenant bucket) → the backend generates a **signed URL** with a short TTL (≤30min) → the URL is passed to WAHA through `file.url`
- **Inbound**: WAHA delivers temporary URL from WAHA OR base64 (depends on config); backend fetches and **persists in Supabase Storage** with canonical path `<org>/<conversation>/<message_id>.<ext>`; Signed public URL used in the UI
- **Size limit**: UI rejects files >**16MB** in outbound (limit WhatsApp); files >**50MB** in inbound use alternative strategy (S3 of WAHA Plus or stream in chunks — Spec)
- **OGG audio on Safari**: re-encode server-side to MP4/AAC OR UI uses `<audio preload="none">` with download fallback (spec decision)
- Media anonymized via LGPD (Sub-PRD 01 §3.6) is deleted from Storage; metadata looks like tombstone

**ACs principais.**
- 5MB image upload via frontend persists in Storage and generates signed URL in <3s
- WAHA receives URL (not base64) and sends to client successfully
- Attempt to upload file >16MB in outbound is rejected in the UI with a clear message
- Inbound OGG audio is playable in Chrome/Firefox/Safari (some of the paths work)
- Persisted inbound media does not leak cross-tenant (path includes `organization_id` + RLS in bucket)

### 3.7 Anti-ban (CRITICAL)

**What it provides.** Set of defenses that reduces the probability of WhatsApp banning the number. **This is the most important capability of the sub-PRD** — loss of number is the worst possible operational incident and has no technical fix (see Risks §7).

**Mandatory principles for MVP:**

1. **Send Throttle**:
   - 1:1 conversation: **1 message every 1.2s** + random jitter of up to **800ms** per session
   - Campaign (batch sending): **1 message every 5s** + jitter
   - Implementation via per-session queue (Inngest, Trigger.dev, or pg_boss — decision in Spec)

2. **New number warm-up**:
   - Newly connected number has **7-14 day warm-up period** with "human" traffic (low volume, real conversations with existing customers) **before** going into campaign or high volume
   - Daily limits during warm-up: 50 → 100 → 200 messages/day (gradual escalation)
   - UI/runbook documents the protocol

3. **Daily post-warm-up limits**:
   - New number (warm-up completed): **200-500 msgs/day**
   - Mature number (>3 months active, low blocking rate): **1000+/day**
   - Soft-cap configurable per tenant; hard-cap in the product (block with error `daily_limit_exceeded`)

4. **Copy Spinning** (for batch sends):
   - Min **5 copy variations** per campaign
   - Support for placeholders `{{var}}` (variable replacement: name, order, etc.)
   - Support inline toggles `{opt1|opt2|opt3}` (random choice)
   - Validation when creating a campaign: rejects campaigns with <5 variations

5. **Time window**:
   - Automatic sending/campaign **only between 7am and 10pm** (tenant timezone)
   - **Sunday avoided** by default (configurable)
   - Human attendant can send outside the window (with warning)

6. **Automatic STOP detection**:
   - Inbound recognized by `ehPedidoDeOptOut` (`lib/opt-out/detection.ts`) → brand
     `contacts.is_blocked=true` automatically + blocks automatic submissions (campaigns, AI)
     for this contact. **The rule is no longer the single word in the sentence** (2026-08-21, PR #295):
     It is an ISOLATED word or verb of cessation with the object of COMMUNICATION. The old regex blocked
     "Is there any way to stop the pain?" and let it go "I don't want to receive anything anymore". See W-02 at
     `docs/business-rules/00-business-rules-catalog.md`.
   - Human attendant can still respond (conscious decision to remove from the block is manual)
   - Activity `whatsapp_stop_detected` on timeline

7. **Health monitoring**: cron `sync-sessions` (see §3.10) detects session outside `WORKING` and alerts before it escalates

**ACs main.**
- Batching 100 messages takes at least `100 × (1.2s + jitter médio 0.4s)` ≈ 160s, no less
- Attempt to create campaign with 3 copy variations returns 422 `min_5_variations_required`
- Inbound "STOP" marks contact as blocked in <2s and blocks future automatic sending attempts
- Automatic sending outside of a window (e.g. 11pm on any day) is queued for the next valid window, not sent. **Domingo does not veto by default** since 2026-08-20 — see W-07 at `docs/business-rules/00-business-rules-catalog.md`
- New campaign number blocked for 7 days after connection (configurable up to 14)

### 3.8 Multi-number per tenant

**What it provides.** Tenant can operate **2+ numbers** simultaneously (e.g. 1 sales, 1 support). MVP-B supports 1-2 per tenant; scale architecture.

**Principles.**
- Each number = 1 row in `channel_sessions` with distinct `phone_number`
- Conversation ties `channel_session_id` (not just `organization_id`) — we know which number the customer spoke with
- UI shows "outgoing number" selection dropdown when sending (default = same number that received last inbound)
- Each session has its own **health check** (cron §3.10)
- Automatic inbound routing for attendant (Sub-PRD 04) considers the receiving number
- Daily limits, warm-up status, and metrics are **per session**

**ACs main.**
- Tenant with 2 numbers receives inbound on each one and keeps them separated by `channel_session_id` in the conversation
- Attendant sends a response using the same number he received (default); you can choose another one via dropdown
- Health check fails in 1 session without affecting the other; operational alert only triggers for the affected session

### 3.9 Multi-attendant (subscription `message.any`)

**What it provides.** Support for multiple human attendants responding to the same number, including cases where the message was sent by a linked device (manager's cell phone, WhatsApp Web opened on another machine) and not by the CRM.

**Principles.**
- WAHA allows you to subscribe to event `message` (inbound only) or `message.any` (inbound + outbound from any device, including `fromMe=true`)
- DeskcommCRM **sign `message.any`** so as not to lose context when the agent responds outside of the CRM
- Messages with `fromMe=true` are treated as outbound:
  - If `external_id` corresponds to a message that the CRM itself sent → no-op (we already have it)
  - If `external_id` is new → INSERT as outbound with `metadata.sent_via='external_device'`
- Avoids **duplication** via `unique (organization_id, external_id)`
- Attribution of the conversation to a human attendant (Sub-PRD 04) is done by routing, not by whoever responds outside the CRM

**ACs main.**
- Manager sends message via cell phone → CRM receives it via `message.any` and displays it in the thread in <2s, marked as `sent_via='external_device'`
- CRM sends message → webhook `message.any` gets back with `fromMe=true` same `external_id` → no-op (idempotency)
- Conversation with messages sent via CRM and via cell phone shows unified history in chronological order

### 3.10 Mandatory Crons

**What it provides.** Scheduled tasks — on the self-host, by the `scheduler` service from `docker-compose.prod.yml` — that support consistency and self-recovery. The table below is the requirement of this PRD, not the current crontab: this comes from `grep -oE 'api/v1/cron/[a-z0-9-]+' docker/scheduler/entrypoint.sh | sort -u`.

| Cron | Frequency | Responsibility |
|---|---|---|
| `sync-sessions` | every 1 min | Health check of all sessions; do `GET /api/sessions/<name>` at WAHA; synchronize status DB ↔ WAHA; alert if >5min in non-`WORKING` status |
| `recover-stuck-messages` | every 1 min | Mark messages with `status='sending'` >5min ago as `failed` + activity on the timeline; allows manual retry |
| `process-pending-webhooks` (in code: `webhook-replay`) | every 1 min | Re-processes webhooks that entered `webhook_events_log` but were not fully processed (fallback if WAHA Plus has a retry failure) |

**Principles.**
- Crons are authenticated via `INTERNAL_SECRET` (header) — distinct from `SUPABASE_SERVICE_ROLE_KEY` (Sub-PRD 01 §4.1)
- Each execution is logged to `cron_runs` (started_at, finished_at, items_processed, errors)
- Failure in individual cron does not take down others (isolation)
- Strong idempotence: re-rolling 2x does not double the effect

**ACs main.**
- Session dropped manually (stop at WAHA) is detected by cron and marked as `STOPPED` in <2min
- Message in `sending` 6min ago is marked as `failed` in the next cron round
- Webhook whose ingestion failed due to an unavailable bank responds 503 + `Retry-After` (the WAHA redelivers) and gets `error` with `transitoria:`; cron `webhook-replay` re-tries up to 20x; then it goes to the dead-letter `webhook_events_log.status='dead'` with notice in the Central

---

## 4. Non-Functional Requirements

### 4.1 Performance
- p95 of inbound webhook processing (from receipt to event_log issued): <1s
- p95 for sending a simple text message (from click to `status='sent'`): <2s
- p95 listing the last 50 messages of a conversation: <300ms
- Sustained throughput per session: 1 msg/1.2s ± jitter (anti-ban; product technical floor)
- Aggregated throughput per tenant (with 2 sessions): ~50-100 msgs/min

### 4.2 Reliability
- Strong inbound idempotency: zero duplicates observable in 30 days of operation
- Automatic session recovery `STOPPED` due to crash WAHA: <5min via cron
- Zero message loss: all inbound goes to `webhook_events_log` raw before any processing
- SLA WAHA upstream: 99% (Railway/Hostgator do not give strong SLA; accepted as tradeoff)

### 4.3 Security
- `WAHA_API_KEY` plaintext stored only in `.env` of the installation (permission 600); SHA512 on server WAHA
- `webhook_secret` per session (not global); rotation supported
- HMAC-SHA512 with timing-safe compare; never naive string comparison
- Media in Supabase Storage with RLS per bucket; URLs signed with TTL ≤30min
- Logs sanitize `webhook_secret`, `WAHA_API_KEY`, and binary media payloads (see Sub-PRD 01 §4.1)

### 4.4 Compliance
- Anti-ban as critical non-functional requirement (see §3.7) — ban metric in product KPIs (PRD-Master §8)
- STOP detection is **mandatory** to adapt to LGPD (revocable consent; Sub-PRD 01 §3.6)
- Audit log capture: session creation/deletion, QR reconnection, status change, batch send (campaign), STOP detection

### 4.5 Observability
- Custom metrics per session: messages sent/day, messages received/day, error rate, sending latency, current status
- Health dashboard per tenant + cross-tenant (super-admin) — visual definition in Spec
- Alerts (Sentry/PagerDuty): session `FAILED`, session >5min without health, dead-letter of webhooks, dead-letter of stuck messages

---

## 5. Acceptance Criteria do sub-PRD

Channel WhatsApp is considered **MVP-complete** when:

1. ✅ Tenant creates session, scans QR, and number becomes `WORKING` in ≤2min, with `phone_number` extracted correctly
2. ✅ Inbound from new phone creates contact + conversation + message + activity `whatsapp_inbound` in <2s p95, with validated HMAC
3. ✅ Duplicate inbound (even `external_id`) does not duplicate records; webhook responds 200
4. ✅ Webhook with invalid HMAC returns 401 and nothing is written to `messages`; `webhook_events_log` logs only if HMAC is valid
5. ✅ Attendant sends text, image, audio, document; each one appears with `status='sending'` immediately and updates to `sent` after dispatch
6. ✅ Outbound media goes through Supabase Storage (not base64 inline); upload >16MB is rejected in the UI
7. ✅ Throttle of 1 msg/1.2s + jitter is respected in batch sending (measurable: 100 msgs takes ≥160s)
8. ✅ Inbound "STOP" marks contact as `is_blocked=true` automatically and blocks subsequent automatic sends
9. ✅ Tenant with 2 numbers receives and responds for each one separately, with `channel_session_id` correct in the conversation
10. ✅ Message sent from the manager's cell phone (outside the CRM) appears in the thread via `message.any` in <2s, without duplication
11. ✅ Cron `sync-sessions` detects session dropped manually in <2min and updates status in DB
12. ✅ Cron `recover-stuck-messages` marks messages `sending` >5min ago as `failed`
13. ✅ Group message (`@g.us`) is recorded but DOES NOT create/update lead (no "infinite deal")
14. ✅ Audit log capture: session creation/deletion, status change, STOP detection, campaign creation
15. ✅ Number-change (ban) runbook documented and validated in dry-run

---

## 6. Dependencies

### Internas (outros sub-PRDs)
- **Sub-PRD 01 (Base Platform)** — auth, RLS via `fn_user_org_ids()`, `event_log`, `webhook_events_log`, audit log, API conventions. Blocking.
- **Sub-PRD 02 (Customer 360°)** — modelo de Contact, identity resolution por telefone E.164, timeline `crm_lead_activities`. Bloqueante.

### Consumers of this sub-PRD
- **Sub-PRD 04 (Pipeline + Service)** consumes `event_log:whatsapp.message_received` for routing and assignment
- **Sub-PRD 05 (IA + RAG + Handoff)** consumes the same event to run sentiment + automatic response

### Externas
- **WAHA Plus** — hosted instance (Railway $5-10/month on MVP; VPS Hostgator Turing plan ~R$140/month in production with Nginx + Let's Encrypt; São Paulo datacenter)
- **Supabase Storage** (bucket per tenant for media)
- **Crons scheduling** — 3 scheduled jobs (sync-sessions, recover-stuck-messages, process-pending-webhooks) in `scheduler` service `docker-compose.prod.yml`. Expected: not every job in this line is in today's crontab, which comes from `grep -oE 'api/v1/cron/[a-z0-9-]+' docker/scheduler/entrypoint.sh | sort -u`
- **Send queue**: Inngest, Trigger.dev, or pg_boss (spec decision)

### Decisions granted to Spec
1. Schema SQL completo de `channel_sessions`, `webhook_events_log`, `messages`, `conversations`
2. Exact QR refresh flow (polling proxy vs Server-Sent Events vs Realtime channel)
3. Exact payload of each message type handler (text, image, audio, etc.)
4. Fila escolhida pra outbound (Inngest? Trigger.dev? pg_boss?)
5. Exact text chunking algorithm >4096 chars (word-boundary? sentence-boundary?)
6. OGG audio re-encode strategy for Safari (ffmpeg server-side? `<audio preload="none">`?)
7. Copy spinning structure (DSL, parser, validation)
8. Roteamento (header vs path) do webhook receiver
9. Auxiliary table `channel_session_warmup` (track of days + accumulated volumes) or on-demand calculation
10. Rotation of `webhook_secret` (manual vs automated procedure)

---

## 7. Sub-PRD Specific Risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| W1 | **Ban number WhatsApp** (detected as unofficial API; traffic does not match human) | Critical | Anti-ban §3.7 mandatory (throttle, warm-up, spinning, STOP, time window, daily limits); number of pre-warmed backups per tenant; number-change runbook; **There is NO post-ban technical fix** — just prevention |
| W2 | **Session loss without warning** (WAHA crash, container restarted, volume `/app/.sessions` corrupted, `STARTING` undefined) | High | Cron `sync-sessions` with alert in >5min outside of `WORKING`; volume `/app/.sessions` rebuild runbook; periodic session state backup (spec decision) |
| W3 | **Webhook failure** (WAHA down, network partition, handler crash) | High | `webhook_events_log` raw as source of truth; the route returns 503 on transient bank failure for WAHA to redeliver, and cron `webhook-replay` re-processes what the redeliveries did not save; dead-letter with warning at Central after 20 attempts |
| W4 | **Multi-device inconsistency** (message sent by cell phone does not appear in the CRM, or appears duplicated) | Medium | Subscribe `message.any` (not `message`); idempotence by `(org, external_id)`; regression test simulating cross-device shipping |
| W5 | **Abuse of campaign sending** (attendant blasts 1000 msgs without warm-up) | High | Daily hard-cap per session; validation of min 5 copy variations; campaign blocking during warm-up; manual review of campaigns >500 msgs in MVP |
| W6 | **Leak of credentials WAHA** (`WAHA_API_KEY` in log, repo, or exposed env) | Critical | Plaintext only on `.env` of the installation (permission 600); aggressive sanitization on logs; `gitleaks` pre-commit (Sub-PRD 01 §4.1); quarterly rotation; SHA512 on server WAHA ensures that server compromise does not leak plaintext |
| W7 | **Upstream dependency WAHA Plus** (policy change, deprecation, ban from WAHA by WhatsApp) | High | Documented BYO variant (client runs WAHA own) as Phase 2; future consideration of migration to official Cloud API Meta as Phase 2.5; monitoring release notes WAHA; explicit support contract with WAHA Plus maintainer |
| W8 | **Message out of order** (webhook arrives after newer message) | Medium | Sort timeline by `sent_at` (from the payload), not `created_at` from the DB; UI re-renders when receiving out-of-order |
| W9 | **Media >50MB unfeasible** (WhatsApp accepts up to 100MB for some types, but WAHA may fail) | Medium | UI rejects >16MB in outbound (limit WhatsApp for most types); inbound >50MB uses S3 from WAHA Plus or stream in chunks; download fallback |
| W10 | **OGG inbound audio does not play in Safari** | Bass | Re-encode server-side to MP4/AAC OR `<audio preload="none">` with download fallback; documented in UX |
| W11 | **"Infinite Deal" in groups** (each group message creates a new lead) | Medium | CRM binding SKIP if `chatId.endsWith('@g.us')`; message is recorded but does not become lead activity |
| W12 | **Text >4096 chars** (limit WhatsApp) | Bass | Chunkar via function before sending; preserves order; UI shows "Message divided into N parts" |

---

## 8. Out of Scope (of this sub-PRD)

- **Approved templates Official Cloud API Meta** (proactive message outside the 24h window via official API) — Phase 2
- **WhatsApp Official Business API Meta** as alternate channel — Phase 2.5 (migration consideration if WAHA Plus is no longer viable)
- **Voice/Video Calls** WhatsApp — out of permanent MVP scope
- **WhatsApp Pay / Cart** — outside of MVP
- **BYO variant** (client runs WAHA own on their own infrastructure) — documented but implemented in Phase 2
- **Multi-channel plus WhatsApp** (Instagram DM, email, web chat) — Phase 4 (PRD-Master §9)
- **Advanced campaigns with SQL/RAG segmentation** — post-MVP; MVP only has a simple campaign with spinning + basic filters
- **Auto-response by keyword** without LLM — AI sub-feature (Sub-PRD 05)
- **End-to-end encryption of messages within CRM** (in addition to TLS) — outside of MVP

---

## 9. Decisions granted for Spec (Phase 3)

To be decided in the corresponding spec (`docs/specs/03-spec-whatsapp-waha.md`):

1. **Complete SQL Schema** of `channel_sessions`, `webhook_events_log`, `messages`, `conversations`, `cron_runs`
2. **Outbound queue**: choose between Inngest, Trigger.dev, pg_boss (with documented pros/cons)
3. **Receiver webhook routing**: path with `:session_name` vs header vs signed path-token
4. **Text chunking algorithm** >4096 chars (word-boundary preferred)
5. **OGG audio strategy in Safari**: ffmpeg server-side vs preload=none + download
6. **Copy spinning DSL structure** (placeholders and alternations format; parser; validation)
7. **Table `channel_session_warmup`** (track of days + volumes) vs on-demand calculation from `messages`
8. **Engine WEBJS vs NOWEB**: exact policy on when to upload a WEBJS session (only if feature requires? or dedicated session?)
9. **Health check granularity**: in addition to status WAHA, validate pairing (test call) vs just status?
10. **Rotation of `webhook_secret`**: manual procedure with overlap window vs automated by cron
11. **`webhook_events_log`** (raw) retention policy: 30 days hot + cold storage S3 vs 90 days hot
12. **Migration strategy between Railway (MVP) and Hostgator VPS (production)** without session downtime
13. **Exact daily hard-cap limit** per warm-up status (50/100/200/500/1000)
14. **Canonical list of STOP detection regex** (include regional variations? Brazilian Portuguese)
15. **Specific super-admin UI for cross-tenant session management** (mockups)

---

## Anexos

- `docs/research/reference-synthesis.md` — pontos herdados (especialmente §5 WAHA, §8 Webhooks, §11 Anti-banimento)
- `docs/prd/00-prd-master.md` — overview
- `docs/prd/01-prd-platform-base.md` — auth, RLS, audit, event_log, API conventions
- `docs/prd/02-prd-customer-360.md` — Contact, identity resolution, polymorphic timeline
- `tasks/todo.md` — build flow
