---
epic_id: EPIC-03-inbox-messaging
epic_name: Inbox + Messaging (WhatsApp ponta-a-ponta)
priority: P0
estimated_waves: 15
estimated_total_points: 55
depends_on: [EPIC-00, EPIC-01]
exposes_contracts:
  - "route./app/inbox"
  - "route./app/inbox/[id]"
  - "api.POST /api/wa/webhook"
  - "api.POST /api/v1/conversations/[id]/messages"
  - "api.POST /api/v1/conversations/[id]/claim"
  - "api.POST /api/v1/conversations/[id]/resolve"
  - "api.POST /api/v1/upload/sign"
  - "worker.whatsapp-inbound-worker"
  - "worker.whatsapp-send-worker"
  - "realtime.inbox-{org_id}"
  - "realtime.messages-{conv_id}"
  - "realtime.typing-{conv_id}"
  - "hook.useConversationsRealtime"
  - "hook.useMessagesRealtime"
  - "hook.useSendMessage"
  - "hook.useClaimConversation"
  - "hook.useResolveConversation"
  - "hook.useTyping"
  - "hook.useMarkAsRead"
  - "ui.<ConversationList>"
  - "ui.<ChatThread>"
  - "ui.<MessageBubble>"
  - "ui.<Composer>"
  - "ui.<CRMSidePanel>"
  - "event.message.received"
  - "event.message.queued"
  - "event.message.sent"
  - "event.message.failed"
  - "event.conversation.claimed"
  - "event.conversation.resolved"
status: completed (partial: WhatsApp E2E send/receive needs WAHA with session WhatsApp active)
created_at: 2026-04-28
owner: Rafael Melgaço
---

# EPIC-03 — Inbox + Messaging

> **For epic-executor**: read this entire file before any wave. This is the **heart of the product**. Stories 01-04 = channel backbone WhatsApp; 05-07 = APIs of operation; 08-09 = realtime; 10-13 = UI; 14-15 = shortcuts + business rules. Do not skip orders — `Deps:` is the law. Each story = 1 wave.

## 1. Objetivo

Deliver a 3-column Inbox (list of conversations + chat + CRM side-panel) with WhatsApp via WAHA working end-to-end: receive messages via idempotent webhook, send via worker with rate-limit per session, update UI in realtime via Supabase Realtime, with optimistic UI via `client_message_id` and keyboard shortcuts for operator speed.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Operator accesses `/app/inbox`, sees list of org conversations with unread badge, filters (all/unread/open/resolved/mine) and search
- [ ] Customer sends message WhatsApp → appears in inbox in <2s without refresh (realtime)
- [ ] Webhook from WAHA is idempotent (replay 100× = 1 message persisted) and validates HMAC-SHA512 timing-safe
- [ ] Operator clicks "I take care" → conversation atomically assigned to him; second operator clicking receives 409 `conversation_already_claimed`
- [ ] Operator writes in Composer + Enter → bubble appears as `sending` instantly (Pattern A optimistic) → becomes `sent` after WAHA 200, or `failed` with retry button
- [ ] Operator attaches image/audio/doc → direct upload to Storage via signed URL → message sent with media
- [ ] Side-panel mostra Contact + Deal (mover stage inline) + Notes + Timeline
- [ ] Shortcuts `j/k/r/e/a/?/Esc` work in all situations
- [ ] 24h window: red badge when last inbound message > 23h; STOP in inbound text blocks contact (`is_blocked=true`) + emits `system` event
- [ ] Send worker respects rate-limit per session (W-01: 1 msg/s default, configurable)
- [ ] RLS: org A never sees conversation from org B (validated by test cross-tenant)
- [ ] Epic cumulative suite regression = 100% green

## 3. Prerequisites

- EPIC-00 completo: TanStack Query provider, `useApiClient`, `useRealtimeChannel`, sonner toast, phosphor-icons, Playwright MCP
- EPIC-01 completo: `useAuth`, middleware, `(app)/layout.tsx` shell, `useUser`/`usePermission`
- Migrations 0001–0007 applied: tables `organizations`, `users`, `org_members`, `contacts`, `conversations`, `messages`, `event_log`, `whatsapp_sessions`, `webhook_logs`, `notes`, `deals`, `pipeline_stages`, `tenant_storage_buckets`, RLS via `fn_user_org_ids()`
- Env vars: `WAHA_BASE_URL`, `WAHA_WEBHOOK_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `WORKER_QUEUE_URL` (pgmq schema), `STORAGE_BUCKET_PREFIX`
- Dev server running on `localhost:3001`
- Playwright MCP conectado pra QA gate
- WAHA in an accessible dev environment (mock OK for unit; real integration in waves 02 and 04)

## 4. Architecture Contracts

### 4.1 Contracts consumidos (de epics anteriores)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | `useAuth()`; server: `getServerSession()` in route handlers |
| `hook.useApiClient` | hook | EPIC-00 | `apiClient.post(url, body, { idempotencyKey })` |
| `hook.useRealtimeChannel` | hook | EPIC-00 | Subscription primitive (automatic cleanup) |
| `lib.toast` | lib | EPIC-00 | `toast.error()`, `toast.success()` in mutations |
| `db.organizations` | db_table | migration 0001 | RLS via `fn_user_org_ids()` |
| `db.contacts` | db_table | migration 0002 | `unique(org_id, channel, channel_user_id)` |
| `db.conversations` | db_table | migration 0003 | `unique(org_id, channel, channel_thread_id)` |
| `db.messages` | db_table | migration 0003 | `unique(org_id, external_id) WHERE external_id IS NOT NULL`; `unique(org_id, client_message_id) WHERE client_message_id IS NOT NULL` |
| `db.event_log` | db_table | migration 0006 | INSERT-only, partitioned by month |
| `db.webhook_logs` | db_table | migration 0006 | Raw payload + headers, retention 30d |
| `db.whatsapp_sessions` | db_table | migration 0004 | `session_name`, `rate_limit_per_second` |
| `infra.pgmq` | queue | EPIC-00 | `pgmq.send()`, `pgmq.read()`, `pgmq.archive()` |
| `middleware.ts` | middleware | EPIC-01 | Protect `/app/*` |
| `app/(app)/layout.tsx` | layout | EPIC-01 | Sidebar + topbar shell |

### 4.2 Contracts exposed

| Contract ID | Type | Wave exposing | Description |
|---|---|---|---|
| `api.POST /api/wa/webhook` | api_route | S-03.01 | Receiver WAHA. Headers: `X-Webhook-Signature` (HMAC-SHA512 hex). Body: WAHA event JSON. Returns 200 whenever signature valid (idempotent). |
| `worker.whatsapp-inbound-worker` | worker | S-03.02 | Consumes `wa-inbound` queue. Resolve identity → upsert contact + conversation → insert message → emit `message.received`. |
| `api.POST /api/v1/conversations/[id]/messages` | api_route | S-03.03 | Body `{ client_message_id, type, body?, media_storage_path?, reply_to_message_id? }`. Header `Idempotency-Key` (=client_message_id). Returns `{ data: Message }` with `status='sending'`. |
| `worker.whatsapp-send-worker` | worker | S-03.04 | Consumes `wa-outbound`. Rate-limited per session. POST WAHA `/api/sendText`/`/api/sendImage` etc. Update message `status` + `external_id`. |
| `api.POST /api/v1/conversations/[id]/claim` | api_route | S-03.05 | Atomic UPDATE. 200 `{ data: Conversation }` or 409 `conversation_already_claimed`. |
| `api.POST /api/v1/conversations/[id]/resolve` | api_route | S-03.06 | Transition `open→resolved`. 409 if already resolved. Audit. |
| `api.POST /api/v1/upload/sign` | api_route | S-03.07 | Body `{ filename, mime_type, size_bytes, conversation_id }`. Returns `{ upload_url, storage_path, expires_at }`. |
| `realtime.inbox-{org_id}` | realtime_channel | S-03.08 | Broadcast in INSERT/UPDATE from `conversations` of the org. Payload `{ event, conversation }`. |
| `realtime.messages-{conv_id}` | realtime_channel | S-03.09 | Broadcast in INSERT/UPDATE of `messages` of the conversation. Payload `{ event, message }`. |
| `realtime.typing-{conv_id}` | realtime_channel | S-03.11 | Broadcast presence/typing (no persistence). |
| `hook.useConversationsRealtime` | react_hook | S-03.08 | `(filters?) => { conversations, isLoading, error }`. Merge realtime into TanStack cache. |
| `hook.useMessagesRealtime` | react_hook | S-03.09 | `(convId) => { messages, isLoading, hasMore, fetchMore }`. Dedup via `client_message_id`. |
| `hook.useSendMessage` | react_hook | S-03.12 | `(convId) => { sendMessage, isSending }`. Pattern A: optimistic insert → server confirms. |
| `hook.useClaimConversation` | react_hook | S-03.05 | Mutation with toast 409 `Já foi pega por <fulano>`. |
| `hook.useResolveConversation` | react_hook | S-03.06 | Mutation. |
| `hook.useTyping` | react_hook | S-03.11 | `(convId) => { sendTyping, peerTyping }`. Throttle 1s. |
| `hook.useMarkAsRead` | react_hook | S-03.10 | Auto-invoked when conversation comes into focus >1.5s. |
| `ui.<ConversationList>` | react_component | S-03.10 | Virtualized list + filters + search. |
| `ui.<ChatThread>` | react_component | S-03.11 | Header + scrollable bubbles + typing indicator. |
| `ui.<MessageBubble>` | react_component | S-03.11 | By type (text/image/video/audio/document/location/reaction/system). |
| `ui.<Composer>` | react_component | S-03.12 | Paperclip + textarea + send + drag-drop. |
| `ui.<CRMSidePanel>` | react_component | S-03.13 | ContactSection + DealSection + NotesSection + TimelineSection. |
| `event.message.received` | domain_event | S-03.02 | Payload `{ message_id, conversation_id, contact_id, channel }`. |
| `event.message.queued` | domain_event | S-03.03 | Payload `{ message_id, conversation_id }`. |
| `event.message.sent` | domain_event | S-03.04 | Payload `{ message_id, external_id, sent_at }`. |
| `event.message.failed` | domain_event | S-03.04 | Payload `{ message_id, error_code, error_message }`. |
| `event.conversation.claimed` | domain_event | S-03.05 | Payload `{ conversation_id, claimed_by }`. |
| `event.conversation.resolved` | domain_event | S-03.06 | Payload `{ conversation_id, resolved_by }`. |
| `event.contact.blocked` | domain_event | S-03.15 | Payload `{ contact_id, reason: 'stop_keyword' }`. |
| `route./app/inbox` | route | S-03.10 | List + empty thread. |
| `route./app/inbox/[id]` | route | S-03.11 | List + thread + side-panel. |

## 5. Stories (in order of dependence)

> Each story = 1 wave from the epic-executor. Wave 1 = S-03.01.

---

### S-03.01 — Webhook receiver with HMAC + idempotence

**Points**: 4 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 03 §2 webhook receiver, Spec 07 §3 webhook_logs, Business rule W-02 (HMAC), W-03 (idempotency)

#### Context
Gateway to everything. WAHA triggers POST here for each event (message received, ack, presence, typing). Need to: (a) validate HMAC-SHA512 with `crypto.timingSafeEqual` to avoid timing attack, (b) write raw payload in `webhook_logs` BEFORE any processing (for debug + replay), (c) be idempotent — replay 100× = 1 row in `messages`. Idempotence via `unique(org_id, external_id)` in table `messages` + capture from `23505 unique_violation` returning 200 OK as if it were success. Worker is fire-and-forget via `pgmq.send('wa-inbound', payload)` — webhook responds 202 Accepted in <100ms.

#### Files to create
- `app/api/wa/webhook/route.ts` — POST handler
- `lib/security/hmac.ts` — `verifyWahaSignature(rawBody, header, secret): boolean`
- `lib/queue/pgmq.ts` — `enqueue(topic, payload)` thin wrapper
- `lib/db/webhook-logs.ts` — `logWebhook({ source, headers, raw_payload, signature_valid })`
- `tests/api/wa-webhook.spec.ts` — Vitest: HMAC valid/invalid, replay idempotence, malformed payload

#### Files to modify
- `middleware.ts` — add `/api/wa/webhook` to the allowlist without auth (already validated by HMAC)

#### Implementation steps
1. Read raw body with `req.text()` BEFORE parsing JSON (required for HMAC)
2. Extrair `X-Webhook-Signature` (formato `sha512=<hex>`)
3. Resolver `org_id` do header `X-Tenant-Id` (WAHA configurado pra mandar) → fetch `whatsapp_sessions.webhook_secret`
4. `crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received))` — se falhar, 401 + log com `signature_valid=false`
5. Persist em `webhook_logs` (raw payload + headers + signature_valid=true)
6. `pgmq.send('wa-inbound', { webhook_log_id, org_id, payload })` — queue garante durabilidade
7. Return 202 `{ accepted: true }`
8. Errors 5xx only for real DB failures; never for malformed payload (we log + 200 to avoid retry storm)

#### Acceptance Criteria

```gherkin
Given WAHA configurado com secret "abc123" pra org X
When POST /api/wa/webhook com signature válida e payload de mensagem
Then resposta 202 em <100ms
And row criada em webhook_logs com signature_valid=true e raw_payload completo
And mensagem enfileirada em pgmq topic "wa-inbound"
```

```gherkin
Given mesma payload com signature inválida
When POST /api/wa/webhook
Then resposta 401
And row em webhook_logs com signature_valid=false
And nada enfileirado
```

```gherkin
Given mesmo payload (mesmo external_id) enviado 100 vezes em paralelo
When todos os 100 requests chegarem
Then exatamente 1 row em messages depois do worker processar
And os 100 requests retornam 202
And webhook_logs tem 100 rows (todos os payloads são logados, é idempotência só na message)
```

```gherkin
Given header X-Tenant-Id ausente
When POST /api/wa/webhook
Then resposta 400 "missing_tenant_id"
And nada em webhook_logs (não conseguimos atribuir tenant)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Valid signature → 202 + log + queue | curl with correct HMAC, check `webhook_logs` row + `pgmq.read('wa-inbound')` |
| t2 | api | Invalid signature → 401 | curl with wrong HMAC |
| t3 | api | Replay 100× = 1 message (after worker) | bash loop curl 100× same payload, then run worker, query `select count(*) from messages where external_id=...` = 1 |
| t4 | sec | Timing attack resistance | Test with strings of different sizes — indistinguishable response time (within stdev) |
| t5 | rls | webhook_logs visible only to the owner org | Login org B, query `webhook_logs` with filter ID of org A → 0 rows |
| t6 | perf | p95 < 100ms sob load | k6 ou similar, 50 rps por 30s |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/wa/webhook"
    request_schema: "raw WAHA event JSON"
    response_schema: "{ accepted: boolean }"
    error_codes: [invalid_signature, missing_tenant_id, internal_error]
    auth: "HMAC-SHA512 via X-Webhook-Signature, no JWT"
  - type: queue_topic
    id: "wa-inbound"
    payload: "{ webhook_log_id, org_id, payload }"
  - type: db_write
    id: "webhook_logs.insert"
```

#### Decisions to record
- `X-Tenant-Id` mandatory header in WAHA — config at connect time (S-03.04 of EPIC-02)
- `webhook_logs` retains 30d (TTL via cron — outside this epic, registered to EPIC-10)
- Route outside auth middleware (explicit allowlist)

#### Definition of Done
- [ ] All ACs pass
- [ ] Typecheck + lint zero new errors
- [ ] No warnings in dev
- [ ] Commit `feat(EPIC-03): webhook receiver with HMAC + idempotency [wave 1]`
- [ ] Contracts registrados no state file

---

### S-03.02 — Inbound pipeline worker

**Points**: 5 | **Priority**: P0 | **Deps**: S-03.01 | **FR refs**: Spec 03 §3 inbound pipeline, Spec 04 §6 hooks de pipeline, Spec 07 §4 workers

#### Contexto
Consumer of queue `wa-inbound`. By message: (1) resolve identity (channel_user_id = WhatsApp JID) → `upsert contacts ON CONFLICT (org_id, channel, channel_user_id)`; (2) upsert conversations ditto (`channel_thread_id` = JID for 1:1, group_id for groups); (3) insert message with `external_id` = WAHA `message.id` — captures `23505` returning idempotent; (4) emit `message.received` into `event_log`; (5) conversation tag `last_inbound_at = now()`, `unread_count += 1`; (6) ack/archive the queue. Idempotence is the main concern — a failed message insertion can NOT result in duplicate contact/conversation; uses single transaction.

#### Files to create
- `workers/whatsapp-inbound-worker.ts` — main loop consumer
- `lib/messaging/identity-resolver.ts` — `resolveContact({ org_id, channel, channel_user_id, profile_name? })`
- `lib/messaging/conversation-resolver.ts` — `resolveConversation({ org_id, contact_id, channel_thread_id })`
- `lib/messaging/message-persister.ts` — `persistInbound(payload): { message, isDuplicate }`
- `lib/events/emit.ts` — `emitEvent({ org_id, type, payload, actor })`
- `tests/workers/inbound.spec.ts` — Vitest com fixtures WAHA reais

#### Files to modify
- `package.json` — script `worker:inbound`
- `infra/process-manager.config.ts` (ou Procfile) — registrar worker

#### Implementation steps
1. Loop: `pgmq.read('wa-inbound', vt=30, batch_size=10)`
2. Pra cada msg: BEGIN tx
3. Parse WAHA payload (text/image/video/audio/document/location/reaction)
4. `resolveContact`: SELECT WHERE channel_user_id; se NULL → INSERT (capture 23505 → SELECT again, race condition handler)
5. `resolveConversation`: idem
6. `persistInbound`: INSERT messages (org_id, conversation_id, contact_id, direction='inbound', type, body/media_storage_path, external_id, created_at=WAHA timestamp)
   - se 23505 → SELECT existing → return `{ isDuplicate: true }`
7. UPDATE conversations SET last_message_at=now(), last_inbound_at=now(), unread_count=unread_count+1, status=COALESCE(status,'open') WHERE id=...
8. `emitEvent('message.received', { message_id, conversation_id, contact_id, channel: 'whatsapp' })`
9. COMMIT
10. `pgmq.archive(msg_id)` — only after commit (at-least-once semantics)
11. Errors: rollback + `pgmq.set_vt(msg_id, 60s)` for retry; after 5 fails → DLQ `wa-inbound-dlq`

#### Acceptance Criteria

```gherkin
Given queue tem 1 mensagem WAHA inbound texto "oi"
When worker processa
Then row em contacts com channel_user_id=WAHA JID
And row em conversations com status='open', unread_count=1
And row em messages direction='inbound', type='text', body='oi', external_id=WAHA id
And row em event_log type='message.received'
```

```gherkin
Given mesma payload entra na queue 2x (replay)
When worker processa ambas
Then exatamente 1 message persistida
And 2 events 'message.received'? NÃO — só 1 (verificar via dedup do isDuplicate)
And contacts/conversations não duplicaram
```

```gherkin
Given mensagem de imagem com media_url WAHA
When worker processa
Then message.type='image', media_storage_path=NULL (download é S-03.07/04 — aqui só registra media_url temporário em metadata)
And worker enfileira sub-tarefa 'media-download' (out of scope desta story — basta registrar)
```

```gherkin
Given DB indisponível por 5s
When worker tenta processar
Then mensagem volta pra queue com vt=60s
And após 5 fails consecutivos vai pra wa-inbound-dlq
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | worker | Inbound text → consistent DB | Inject fixture into the queue, run worker 1 iteration, query 4 tables |
| t2 | worker | Idempotence via external_id | 2× same payload → count=1 |
| t3 | worker | Race upsert contact | 2 simultaneous workers with the same channel_user_id (new) → 1 contact, no deadlock |
| t4 | worker | Failure → retry | Mock DB throw 1×, depois OK → message persistida na 2ª try |
| t5 | event | event.message.received issued | Query event_log after processing |
| t6 | rls | Worker bypass RLS via service role | Confirm `SUPABASE_SERVICE_ROLE_KEY` in use |

#### Architecture contracts emitted

```yaml
exposes:
  - type: worker
    id: "whatsapp-inbound-worker"
    consumes_queue: "wa-inbound"
    emits_events: ["message.received"]
    writes_tables: ["contacts", "conversations", "messages", "event_log"]
  - type: domain_event
    id: "message.received"
    payload_schema: "{ message_id: uuid, conversation_id: uuid, contact_id: uuid, channel: 'whatsapp' }"
```

#### Decisions to record
- Worker uses service role key (RLS bypass) — all writing includes explicit `org_id` (defense in depth)
- Race condition in upsert resolved with `INSERT ... ON CONFLICT DO NOTHING RETURNING *` + SELECT fallback
- Media: only WAHA metadata persists here; separate download (out of scope of this story; tracking ticket EPIC-03 aux)

#### Definition of Done
- [ ] ACs passam
- [ ] Typecheck + lint OK
- [ ] Worker runs without crashing in a loop for 60s with fixtures
- [ ] Commit `feat(EPIC-03): inbound worker pipeline [wave 2]`

---

### S-03.03 — API send message (enqueue + Idempotency-Key)

**Points**: 4 | **Priority**: P0 | **Deps**: S-03.02 | **FR refs**: Spec 03 §4 outbound, Spec 09 §7 Pattern A, Business rule W-04 (idempotency)

#### Contexto
Endpoint that the frontend calls in Composer. Receives `client_message_id` (UUID generated in the client) → also serves as `Idempotency-Key`. Immediately persists `messages` with `status='sending'`, direction='outbound', and enqueues `wa-outbound`. Returns the synthetic Message to the frontend to confirm the optimistic insertion. RLS validates that user belongs to the org. Permission: needs `messages.send` on `org_member.role`.

#### Files to create
- `app/api/v1/conversations/[id]/messages/route.ts` — POST handler
- `lib/api/idempotency.ts` — `withIdempotency(key, handler)` — uses `unique(org_id, client_message_id)` for deduplication
- `lib/permissions/check.ts` (if EPIC-01 does not exist) — `requirePermission(user, perm)`
- `tests/api/send-message.spec.ts`

#### Implementation steps
1. Auth: `getServerSession()`; 401 if absent
2. Validate body Zod: `{ client_message_id: uuid, type: enum, body?: string, media_storage_path?: string, reply_to_message_id?: uuid }`
3. Header `Idempotency-Key` must === `client_message_id`; 400 if mismatch
4. Permission: `requirePermission(user, 'messages.send')`
5. Verify conversation: SELECT FROM conversations WHERE id=$1 — RLS enforce org; 404 if it doesn't exist
6. INSERT messages (status='sending', direction='outbound', sender_user_id=user.id, ...) — capture 23505 → SELECT existing e retorne (Idempotency Replay)
7. `pgmq.send('wa-outbound', { message_id, conversation_id })`
8. UPDATE conversations.last_message_at=now()
9. emit `message.queued`
10. Return 201 `{ data: message }`

#### Acceptance Criteria

```gherkin
Given operador autenticado em org X com permission messages.send
When POST /api/v1/conversations/<id>/messages com body válido + Idempotency-Key
Then 201 com message status='sending'
And message persistida com client_message_id
And evento 'message.queued' em event_log
And payload em pgmq wa-outbound
```

```gherkin
Given mesmo client_message_id reenviado (retry de network)
When POST chega 2ª vez
Then 201 com a MESMA message (não duplicada)
And nada novo enfileirado
```

```gherkin
Given user de org B tenta enviar em conversation de org A
When POST
Then 404 "conversation_not_found" (RLS oculta)
```

```gherkin
Given header Idempotency-Key != body.client_message_id
When POST
Then 400 "idempotency_key_mismatch"
```

```gherkin
Given user com role 'viewer' (sem messages.send)
When POST
Then 403 "permission_denied"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Happy path 201 + DB row | curl autenticado |
| t2 | api | Replay with the same Idempotency-Key | 2× curl, check 1 row |
| t3 | rls | Cross-tenant 404 | Login org B, POST conv de org A |
| t4 | api | Missing Idempotency-Key → 400 | curl without the header |
| t5 | perm | Viewer → 403 | Login com role viewer |
| t6 | event | message.queued at event_log | Query after POST |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/conversations/[id]/messages"
    request_schema: "{ client_message_id, type, body?, media_storage_path?, reply_to_message_id? }"
    response_schema: "{ data: Message }"
    headers: { Idempotency-Key: "= client_message_id" }
    error_codes: [unauthenticated, permission_denied, conversation_not_found, idempotency_key_mismatch, validation_error]
  - type: domain_event
    id: "message.queued"
```

#### Definition of Done
- [ ] ACs passam (Playwright + curl)
- [ ] Commit `feat(EPIC-03): send message API with idempotency [wave 3]`

---

### S-03.04 — Worker outbound (rate-limited, WAHA POST)

**Points**: 5 | **Priority**: P0 | **Deps**: S-03.03 | **FR refs**: Spec 03 §4-5 send pipeline, Business rule W-01 (rate limit), W-05 (status transitions)

#### Contexto
Consumer of `wa-outbound`. By message: (1) lookup `whatsapp_sessions` of the org to obtain `session_name` and `rate_limit_per_second`; (2) acquire rate-limit token (Redis-based or pgmq + sleep); (3) POST WAHA appropriate endpoint by type (`/api/sendText`, `/api/sendImage`, etc); (4) update message status='sent', external_id=WAHA id, sent_at=now() on success; or status='failed', error_code, error_message on failure (4xx WAHA = without retry; 5xx = retry with backoff up to 3×; after = `failed`); (5) emit `message.sent` or `message.failed`.

#### Files to create
- `workers/whatsapp-send-worker.ts` — main loop
- `lib/rate-limit/session-bucket.ts` — token bucket por session_id (Postgres advisory lock + sleep, ou Redis)
- `lib/messaging/waha-client.ts` — `sendText`, `sendImage`, `sendVideo`, `sendAudio`, `sendDocument`, `sendLocation`
- `lib/messaging/send-handler.ts` — orquestra: lookup → rate-limit → send → update
- `tests/workers/send.spec.ts`

#### Implementation steps
1. Loop `pgmq.read('wa-outbound')`
2. Lookup message + conversation + session
3. Acquire rate-limit token (`SELECT pg_advisory_xact_lock(session_id_hash)` + dynamic sleep based on `rate_limit_per_second`)
4. Build WAHA request por type
5. POST WAHA com timeout 15s
6. Sucesso: UPDATE message SET status='sent', external_id=resp.id, sent_at=now(); emit `message.sent`
7. 4xx failure: UPDATE status='failed', error_code=resp.code (e.g. `not_in_whitelist`, `not_in_24h_window`), error_message; emit `message.failed`; archive (no retry)
8. 5xx failure or timeout: `pgmq.set_vt(msg_id, exp_backoff)`; after 3 fails → status='failed' with `error_code='max_retries_exceeded'`
9. Window 24h pre-check (W-12): if conversation.last_inbound_at < (now - 24h) AND is not a template → fail with `error_code='outside_24h_window'` WITHOUT calling WAHA

#### Acceptance Criteria

```gherkin
Given message status='sending' enfileirada
When worker processa
Then POST WAHA disparado com payload correto
And sucesso → status='sent', external_id preenchido, sent_at preenchido
And event 'message.sent' emitido
```

```gherkin
Given 3 mensagens enfileiradas pra mesma session com rate_limit_per_second=1
When worker processa em paralelo
Then WAHA recebe espaçado (>900ms entre chamadas)
And tempo total >= 2s
```

```gherkin
Given last_inbound_at > 24h atrás e mensagem não é template
When worker tenta enviar
Then NÃO chama WAHA
And status='failed' com error_code='outside_24h_window'
```

```gherkin
Given WAHA retorna 503
When worker tenta enviar
Then primeiro retry após 1s, segundo após 2s, terceiro após 4s
And após 3 falhas → status='failed' error_code='max_retries_exceeded'
```

```gherkin
Given WAHA retorna 400 'invalid_jid'
When worker tenta enviar
Then sem retry, status='failed' error_code='invalid_jid'
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | worker | Happy path send | Mock WAHA 200, verifica status='sent' |
| t2 | worker | Rate limit 1/s | 3 mensagens, verificar timestamps WAHA |
| t3 | worker | 24h window block | Set last_inbound_at -25h, verify failure without a WAHA request |
| t4 | worker | Retry 5xx → success | Mock 503 then 200 |
| t5 | worker | Max retries → failed | Mock 503 always |
| t6 | worker | 4xx no-retry | Mock 400, verifica fail imediato |
| t7 | event | Events emitidos | Query event_log |

#### Architecture contracts emitted

```yaml
exposes:
  - type: worker
    id: "whatsapp-send-worker"
    consumes_queue: "wa-outbound"
    emits_events: ["message.sent", "message.failed"]
    writes_tables: ["messages", "event_log"]
  - type: business_rule
    id: "W-01-rate-limit"
    description: "1 msg/s default per WhatsApp session, configurable"
  - type: business_rule
    id: "W-12-24h-window"
    description: "outbound bloqueado se last_inbound > 24h e não é template"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Worker in stable loop 60s
- [ ] Commit `feat(EPIC-03): outbound worker with rate-limit + 24h window [wave 4]`

---

### S-03.05 — API claim atomic + 409 conflict

**Points**: 3 | **Priority**: P0 | **Deps**: S-03.03 | **FR refs**: Spec 04 §7 atendimento, Business rule AT-01 (claim atomic)

#### Contexto
The operator clicks "Eu cuido". Atomically: `UPDATE conversations SET assigned_to=$user, claimed_at=now() WHERE id=$conv AND assigned_to IS NULL RETURNING *`. If RETURNING is empty → someone else claimed it first → 409 `conversation_already_claimed` with information about who claimed it (`assigned_to_name`). Emit `conversation.claimed`. Audit in event_log.

#### Files to create
- `app/api/v1/conversations/[id]/claim/route.ts`
- `tests/api/claim.spec.ts`

#### Implementation steps
1. Auth + permission `conversations.claim`
2. UPDATE atomic com WHERE assigned_to IS NULL
3. Se 0 rows: SELECT atual → return 409 com `{ error: 'conversation_already_claimed', claimed_by: { user_id, name } }`
4. Se 1 row: emit event + return 200 `{ data: conversation }`

#### Acceptance Criteria

```gherkin
Given conversation com assigned_to=NULL
When operator A faz POST claim
Then 200 com assigned_to=A
And event_log conversation.claimed
```

```gherkin
Given conversation já claimed por A
When operator B faz POST claim
Then 409 conversation_already_claimed
And response inclui { claimed_by: { user_id, name } }
And assigned_to NÃO muda
```

```gherkin
Given 2 operadores fazem claim simultaneamente em conv unclaimed
When ambos POST chegam no mesmo ms
Then exatamente 1 recebe 200 e outro 409
And é race-safe (testar com 50 concurrent)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Claim happy path | curl |
| t2 | api | Claim already claimed → 409 | 2 sequential curls |
| t3 | api | Race condition 50 concurrent | bash xargs -P50 |
| t4 | rls | Claim cross-tenant → 404 | Org B tenta conv de A |
| t5 | event | claimed event no event_log | Query |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/conversations/[id]/claim"
    response_schema: "{ data: Conversation } | { error: 'conversation_already_claimed', claimed_by: User }"
    error_codes: [conversation_already_claimed, conversation_not_found, permission_denied]
  - type: domain_event
    id: "conversation.claimed"
```

#### Definition of Done
- [ ] ACs passam incl race
- [ ] Commit `feat(EPIC-03): atomic claim API [wave 5]`

---

### S-03.06 — API resolve conversation

**Points**: 2 | **Priority**: P0 | **Deps**: S-03.05 | **FR refs**: Spec 04 §7 resolve, Business rule AT-04

#### Contexto
Transition `open → resolved`. Persists `resolved_at`, `resolved_by`. If already resolved → 409 `conversation_already_resolved`. Audit. (Reopen is EPIC-04 or EPIC-10.)

#### Files to create
- `app/api/v1/conversations/[id]/resolve/route.ts`
- `tests/api/resolve.spec.ts`

#### Implementation steps
1. Auth + permission `conversations.resolve`
2. UPDATE conversations SET status='resolved', resolved_at=now(), resolved_by=$user WHERE id=$1 AND status='open' RETURNING *
3. 0 rows → 409
4. emit event

#### Acceptance Criteria

```gherkin
Given conversation status='open'
When POST resolve
Then status='resolved', resolved_at + resolved_by preenchidos
And event conversation.resolved
```

```gherkin
Given já resolved
When POST resolve novamente
Then 409 conversation_already_resolved
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Resolve happy | curl |
| t2 | api | Already resolved → 409 | 2× curl |
| t3 | event | Event emitido | Query |
| t4 | rls | Cross-tenant | Org B tenta |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/conversations/[id]/resolve"
    error_codes: [conversation_already_resolved, conversation_not_found, permission_denied]
  - type: domain_event
    id: "conversation.resolved"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-03): resolve conversation API [wave 6]`

---

### S-03.07 — Storage upload signed URL flow

**Points**: 4 | **Priority**: P0 | **Deps**: S-03.03 | **FR refs**: Spec 03 §6 media, Spec 06 §3 storage tenancy

#### Contexto
Operator clicks paperclip → chooses file → frontend calls `POST /api/v1/upload/sign` with metadata → backend generates signed upload URL in the org bucket (`tenant_storage_buckets.bucket_name`) with path `{org_id}/{conv_id}/{uuid}-{filename}` → returns URL → client does PUT directly to Supabase Storage → frontend calls `POST /messages` with `media_storage_path` returned. Validation: max 16MB, mime-types allowed by type (image/jpeg|png|webp; video/mp4; audio/ogg|mpeg; application/pdf etc).

#### Files to create
- `app/api/v1/upload/sign/route.ts`
- `lib/storage/sign-upload.ts` — `createSignedUploadUrl(orgId, path, mimeType)` via Supabase admin
- `lib/validation/media-types.ts` — allowlist por type
- `hooks/useUpload.ts` — `(file) => { upload, progress, isUploading }` (progress via PUT XHR)
- `tests/api/upload-sign.spec.ts`

#### Implementation steps
1. Validate body: filename (sanitize), mime_type (allowlist), size_bytes (<= 16MB), conversation_id (RLS check)
2. Resolve org bucket (do `tenant_storage_buckets`)
3. Path: `${orgId}/${conversationId}/${randomUuid}-${sanitizedFilename}`
4. `supabaseAdmin.storage.from(bucket).createSignedUploadUrl(path, { upsert: false })`
5. Return `{ upload_url, storage_path, expires_at }`

#### Acceptance Criteria

```gherkin
Given operator com permission messages.send
When POST upload/sign com {filename:'foto.jpg', mime_type:'image/jpeg', size:500000, conversation_id:X}
Then 200 com upload_url válida (expira em 5min)
And storage_path = "{org_id}/{conv_id}/<uuid>-foto.jpg"
```

```gherkin
Given mime_type='application/exe'
When POST upload/sign
Then 400 'mime_type_not_allowed'
```

```gherkin
Given size_bytes=20MB
When POST upload/sign
Then 400 'file_too_large'
```

```gherkin
Given cliente PUT na upload_url
When PUT chega
Then 200 + arquivo no bucket
And storage_path retornado pode ser usado em /messages POST como media_storage_path
```

```gherkin
Given user de org B tenta sign pra conv de org A
When POST
Then 404
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Sign + PUT funciona end-to-end | curl sign → curl PUT na URL |
| t2 | api | Mime denylist | curl com .exe |
| t3 | api | Size limit | curl com 20MB |
| t4 | rls | Cross-tenant | Org B |
| t5 | sec | Path traversal | filename "../../etc/passwd" sanitizado |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/upload/sign"
    request_schema: "{ filename, mime_type, size_bytes, conversation_id }"
    response_schema: "{ upload_url, storage_path, expires_at }"
    error_codes: [mime_type_not_allowed, file_too_large, conversation_not_found]
  - type: react_hook
    id: "useUpload"
    signature: "(file) => { upload(): Promise<{storage_path}>, progress, isUploading }"
```

#### Decisions to record
- Bucket per tenant (`tenant_storage_buckets.bucket_name`) — `tenant-{org_id}` convention defined in EPIC-02
- Signed URL expira em 5min
- Path includes org_id for defense-in-depth (even if bucket leaks config, Storage RLS adds layer)

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-03): storage signed upload flow [wave 7]`

---

### S-03.08 — useConversationsRealtime hook

**Points**: 3 | **Priority**: P0 | **Deps**: S-03.02 | **FR refs**: Spec 09 §6 realtime channels

#### Contexto
Canonical hook for inbox list. Subscribe to channel `inbox-{org_id}` (Postgres Changes filter `organization_id=eq.X` to `conversations`). In INSERT/UPDATE: merge into TanStack cache key `['conversations', orgId, filters]`. Optimistic-friendly: if row is already in the cache (assigned_to changed via API), realtime confirms idempotent. Cleanup: unsubscribe no unmount.

#### Files to create
- `hooks/useConversationsRealtime.ts`
- `lib/realtime/merge.ts` — `mergeRow(cache, row, dedupKey)` helper
- `tests/hooks/useConversationsRealtime.spec.tsx` — Vitest + Testing Library

#### Implementation steps
1. `useEffect` subscribe canal Realtime via `useRealtimeChannel` de EPIC-00
2. Filter: `schema=public, table=conversations, filter=organization_id=eq.{user.activeOrgId}`
3. On INSERT/UPDATE: `queryClient.setQueryData(['conversations', orgId, ...], (old) => mergeRow(old, payload.new, 'id'))`
4. Initial fetch via TanStack `useQuery` paralelo
5. Sort: por `last_message_at desc`
6. Client-side filters: `unread`, `mine`, `open`, `resolved` (server-side filters will come in S-03.10)

#### Acceptance Criteria

```gherkin
Given operador na inbox
When nova mensagem chega via worker → INSERT em conversations
Then conversation aparece no topo da lista em <2s sem refresh
```

```gherkin
Given conversation existente recebe nova mensagem
When UPDATE last_message_at
Then conversation sobe pro topo
And unread_count atualiza no badge
```

```gherkin
Given operador desmonta o componente
When unmount
Then channel é unsubscribed (sem leak)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | realtime | Insert → cache update | Playwright: trigger worker, observa DOM |
| t2 | realtime | Update → reorder | idem |
| t3 | mem | No leak when reassembling 10× | Check subscription count |
| t4 | rls | Org B does not receive channel from A | Login B, check only sees your conversations |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "useConversationsRealtime"
    signature: "(filters?) => { conversations, isLoading, error }"
  - type: realtime_channel
    id: "inbox-{org_id}"
    table: "conversations"
    filter: "organization_id=eq.{org_id}"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-03): useConversationsRealtime hook [wave 8]`

---

### S-03.09 — useMessagesRealtime hook (dedup client_message_id)

**Points**: 3 | **Priority**: P0 | **Deps**: S-03.08 | **FR refs**: Spec 09 §7 Pattern A optimistic

#### Contexto
For open thread. Subscribe `messages-{conv_id}`. Pattern A: optimistic insert local with `client_message_id` before POST; when server INSERT arrives via Realtime, dedup by `client_message_id` (replaces the optimistic row; does not duplicate). Supports reverse pagination (load older); new ones go to the bottom, old ones at the top via fetchMore.

#### Files to create
- `hooks/useMessagesRealtime.ts`
- `lib/realtime/dedup.ts` — `dedupByClientId(cache, row)` — replace if `client_message_id` match, else append
- `tests/hooks/useMessagesRealtime.spec.tsx`

#### Implementation steps
1. Initial fetch: paginated `messages WHERE conversation_id=X ORDER BY created_at DESC LIMIT 50` (newest-first, render reverse)
2. Subscribe canal `messages-{conv_id}`
3. On INSERT: dedupByClientId — if the cache has a row with the same `client_message_id` (optimistic), MERGE (preserve the optimistic row but update id, status, sent_at, external_id)
4. On UPDATE (status sent→failed etc): merge em row existente
5. `fetchMore`: cursor `created_at` do oldest

#### Acceptance Criteria

```gherkin
Given operator envia mensagem (otimista local com client_message_id=X, status='sending')
When server retorna 201 + canal Realtime emite INSERT com client_message_id=X
Then UI mostra exatamente 1 bubble (não duplica)
And bubble agora tem real id + status='sending' (vai virar 'sent' em outro Realtime UPDATE)
```

```gherkin
Given thread com 200 mensagens
When abre conversa
Then carrega últimas 50 (lazy)
And scroll up dispara fetchMore das 50 anteriores
```

```gherkin
Given mensagem inbound chega via worker
When INSERT no DB
Then UI mostra novo bubble no fim em <2s
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | realtime | Dedup otimista vs server | Playwright: send → observa 1 bubble |
| t2 | realtime | Inbound chega | Trigger worker, observa DOM |
| t3 | pagination | fetchMore | Scroll up, verifica chamada |
| t4 | rls | Org B does not receive | ditto |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "useMessagesRealtime"
    signature: "(convId) => { messages, isLoading, hasMore, fetchMore }"
  - type: realtime_channel
    id: "messages-{conv_id}"
    table: "messages"
    filter: "conversation_id=eq.{conv_id}"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-03): useMessagesRealtime hook with dedup [wave 9]`

---

### S-03.10 — `<ConversationList>` component (search + filters + virtualization)

**Points**: 4 | **Priority**: P0 | **Deps**: S-03.08 | **FR refs**: Design system 06 ConversationItem, Screen flow 02 jornada 1

#### Contexto
Left inbox column. Header: search input + dropdown filters (all/unread/open/resolved/mine). Body: virtualized list (`@tanstack/react-virtual`) — designed for 10k items. Each item: `<ConversationItem>` (avatar+name+last_message_preview+timestamp+unread_badge+status_indicator). Click → navigate `/app/inbox/[id]`. `useMarkAsRead` fires after 1.5s focus. Empty state when empty list.

#### Files to create
- `components/inbox/ConversationList.tsx`
- `components/inbox/ConversationItem.tsx`
- `components/inbox/ConversationFilters.tsx`
- `components/inbox/ConversationSearch.tsx`
- `hooks/useMarkAsRead.ts`
- `app/(app)/inbox/page.tsx` — uses ConversationList + an empty thread
- `tests/inbox/list.spec.ts`

#### Implementation steps
1. `useConversationsRealtime({ filter, query })` (search is client-side for now; future migration to server)
2. `useVirtualizer` with itemSize=72px
3. Filter logic:
   - `all`: all
   - `unread`: `unread_count > 0`
   - `open`: `status='open'`
   - `resolved`: `status='resolved'`
   - `mine`: `assigned_to=user.id`
4. Search: debounce 200ms, filter por contact.name OR last_message_text
5. ConversationItem styling conforme design-system 06
6. `useMarkAsRead`: 1500ms timer when `convId` is active; calls `POST /api/v1/conversations/[id]/mark-read` (minimal helper in this wave)

#### Files to modify
- `app/(app)/layout.tsx` — add "Inbox" item to the sidebar (if you don't have it yet)

#### Acceptance Criteria

```gherkin
Given inbox com 5 conversas
When acessa /app/inbox
Then 5 ConversationItem renderizados ordenados por last_message_at desc
```

```gherkin
Given filtro 'unread' selecionado
When 3 conversas têm unread_count > 0
Then mostra apenas as 3
```

```gherkin
Given busca "joão"
When digita
Then filtra após 200ms para conversas com contact.name LIKE %joão% OR last_message_text LIKE %joão%
```

```gherkin
Given lista com 1000 conversas
When abre inbox
Then DOM tem ~15 items renderizados (virtualização)
And scroll é 60fps
```

```gherkin
Given clico em conversation card
When click
Then navega /app/inbox/[id]
And após 1500ms unread_count = 0 (mark-as-read)
```

```gherkin
Given empty state (0 conversas)
When acessa
Then mensagem "Nenhuma conversa ainda" + ilustração
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Lista renderiza | Playwright getByTestId conversation-item count=5 |
| t2 | ui | Filtro funciona | Click filter, verifica count |
| t3 | ui | Search debounced | Type, espera 200ms, verifica filter |
| t4 | perf | Virtualization 1000 items | Inject 1000, snapshot DOM nodes count <30 |
| t5 | flow | Click → navigate | Click, verifica URL |
| t6 | api | Mark-as-read fires | Network tab |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<ConversationList>"
    props: "{ activeId?: string }"
  - type: react_component
    id: "<ConversationItem>"
    props: "{ conversation: Conversation, isActive: boolean }"
  - type: react_hook
    id: "useMarkAsRead"
    signature: "(convId) => void (auto-fires on focus 1.5s)"
  - type: route
    id: "/app/inbox"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-03): ConversationList with filters + virtualization [wave 10]`

---

### S-03.11 — `<ChatThread>` + `<MessageBubble>` por type

**Points**: 5 | **Priority**: P0 | **Deps**: S-03.09, S-03.10 | **FR refs**: Design system 06 ChatThread, MessageBubble; Screen flow 02

#### Contexto
Central column. Header: contact avatar+name+last_seen, buttons `Eu cuido` (if unclaimed) and `Resolver` (if claimed). Scrollable: bubbles sorted ASC by created_at, grouped by day ("Today", "Yesterday", "April 12" tab). Auto-scroll bottom on new msg unless user scrolled up. Typing indicator (from S-03.11 hook) at the bottom. MessageBubble by type:
- `text`: bubble with body
- `image`: thumbnail + lightbox click
- `video`: player inline (HTML5)
- `audio`: player WhatsApp-style (waveform opcional)
- `document`: card com filename + download
- `location`: mini-map ou link
- `reaction`: emoji float anchor to parent message
- `system`: centered gray (ex: "Conversation resolved by Maria")

Status indicator (sending/sent/failed) + timestamp + retry button em failed.

#### Files to create
- `components/inbox/ChatThread.tsx`
- `components/inbox/ChatHeader.tsx`
- `components/inbox/MessageBubble.tsx`
- `components/inbox/bubbles/TextBubble.tsx`
- `components/inbox/bubbles/ImageBubble.tsx`
- `components/inbox/bubbles/VideoBubble.tsx`
- `components/inbox/bubbles/AudioBubble.tsx`
- `components/inbox/bubbles/DocumentBubble.tsx`
- `components/inbox/bubbles/LocationBubble.tsx`
- `components/inbox/bubbles/ReactionBubble.tsx`
- `components/inbox/bubbles/SystemBubble.tsx`
- `components/inbox/TypingIndicator.tsx`
- `components/inbox/DaySeparator.tsx`
- `hooks/useTyping.ts` — broadcast presence + listen
- `app/(app)/inbox/[id]/page.tsx`
- `tests/inbox/thread.spec.ts`

#### Implementation steps
1. Page `[id]`: layout 3 colunas (List | Thread | SidePanel) — SidePanel placeholder pra S-03.13
2. ChatHeader: useConversation, useClaimConversation, useResolveConversation
3. ChatThread: useMessagesRealtime → group por day → render bubbles
4. MessageBubble switch por type, despacha pra subcomponent
5. Auto-scroll: ref in the container, scrollTop=scrollHeight in new msg, but only if it was at the bottom (threshold 100px)
6. useTyping: presence channel, broadcast `{ user_id, isTyping }` debounced 1s; listen shows "Client is typing..."
7. Failed bubble: click "try again" button → re-enqueue (POST /messages with same client_message_id, idempotent)

#### Acceptance Criteria

```gherkin
Given conversation com 3 mensagens (text, image, audio)
When abre
Then 3 bubbles render corretos por type
And ordem cronológica ASC
```

```gherkin
Given mensagens de hoje e ontem
When render
Then separators "Hoje" e "Ontem" aparecem
```

```gherkin
Given conversation unclaimed
When abre
Then header mostra botão "Eu cuido"
And clicar dispara claim → vira "Resolver"
```

```gherkin
Given mensagem failed
When click "tentar novamente"
Then re-POST com mesmo client_message_id
And status volta a 'sending'
```

```gherkin
Given outro user/cliente está digitando
When typing presence chega
Then "Está digitando..." aparece
```

```gherkin
Given user scrollou pra cima
When nova msg chega
Then NÃO auto-scroll (preserva contexto leitura)
And badge "↓ 1 nova" aparece
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | 8 types render | Fixture with 1 of each type, snapshot |
| t2 | ui | Day separator | Mensagens de 2 dias, verificar separator |
| t3 | ui | Auto-scroll bottom | Send msg, verificar scrolled to bottom |
| t4 | ui | Preserva scroll | Scroll up, nova msg, verifica position |
| t5 | flow | Claim button | Click, verify API + UI change |
| t6 | flow | Retry failed | Click, verifica POST |
| t7 | realtime | Typing indicator | Trigger presence, observa DOM |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<ChatThread>"
    props: "{ conversationId: string }"
  - type: react_component
    id: "<MessageBubble>"
    props: "{ message: Message, isOwn: boolean }"
  - type: react_hook
    id: "useTyping"
    signature: "(convId) => { sendTyping, peerTyping }"
  - type: realtime_channel
    id: "typing-{conv_id}"
    transport: "presence"
  - type: route
    id: "/app/inbox/[id]"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-03): ChatThread + 8 bubble types + typing [wave 11]`

---

### S-03.12 — `<Composer>` + useSendMessage (Pattern A optimistic)

**Points**: 4 | **Priority**: P0 | **Deps**: S-03.07, S-03.11 | **FR refs**: Spec 09 Pattern A, Design system 06 Composer

#### Contexto
Operator input. Layout: paperclip (opens file picker) + textarea autosize + send button (Enter sends, Shift+Enter breaks line). Supports file drag-drop. Pattern A: when submitting, generates `client_message_id=crypto.randomUUID()`, optimistic insertion into the cache `useMessagesRealtime` with status='sending', POST /messages with Idempotency-Key. Server INSERT arrives via Realtime → dedup by client_message_id replaces the row maintaining position. In error 4xx/5xx → mark location as 'failed' with retry.

Anexos: 1) calls `useUpload` → receives storage_path, 2) creates optimistic bubble with file preview (URL.createObjectURL), 3) POST /messages with `media_storage_path`.

#### Files to create
- `components/inbox/Composer.tsx`
- `components/inbox/AttachmentPreview.tsx`
- `hooks/useSendMessage.ts`
- `tests/inbox/send.spec.ts`

#### Implementation steps
1. Composer state: `body`, `attachments[]`, `isSending`
2. Send flow:
   - Build `client_message_id`
   - Optimistic insert via `queryClient.setQueryData` em `messages-{conv_id}` cache
   - Pra cada attachment: useUpload → storage_path
   - POST /messages com Idempotency-Key=client_message_id
   - Success: nothing (Realtime confirms)
   - Error: setQueryData → mark status='failed' with error_message
3. Enter sends, Shift+Enter newline
4. Drag-drop: handle `onDrop` → adicionar a attachments
5. Paperclip → input file hidden → onChange adiciona

#### Acceptance Criteria

```gherkin
Given Composer com texto "olá"
When pressiono Enter
Then bubble aparece imediatamente (status sending) em <50ms
And POST /messages disparado com Idempotency-Key
And quando worker confirma → bubble vira 'sent' (sem flicker, sem duplicar)
```

```gherkin
Given network offline
When pressiono Enter
Then bubble vira 'failed' com retry button
And clicar retry re-POST com mesmo client_message_id (idempotente)
```

```gherkin
Given drag-drop arquivo .jpg
When solto na área
Then thumbnail preview aparece
And ao Enter: upload-sign → PUT → POST /messages com media_storage_path
And bubble image aparece otimista com URL.createObjectURL
And quando real chega via Realtime, substitui sem flicker
```

```gherkin
Given Shift+Enter
When pressiono
Then quebra linha no textarea (não envia)
```

```gherkin
Given textarea vazio
When pressiono Enter
Then nada acontece (não envia mensagem em branco)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Optimistic <50ms | Playwright: type+Enter, measure DOM update |
| t2 | flow | Send + confirm | Type+Enter, espera worker, verifica status sent |
| t3 | flow | Failed + retry | Disconnect, send, reconnect, retry |
| t4 | flow | Image attachment | Drop file, verify upload+send |
| t5 | ui | Shift+Enter newline | keyboard test |
| t6 | ui | Empty Enter no-op | keyboard test |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<Composer>"
    props: "{ conversationId: string, disabled?: boolean }"
  - type: react_hook
    id: "useSendMessage"
    signature: "(convId) => { sendMessage(input), isSending }"
    pattern: "Pattern A optimistic via client_message_id"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-03): Composer + optimistic send (Pattern A) [wave 12]`

---

### S-03.13 — `<CRMSidePanel>` (Contact + Deal + Notes + Timeline)

**Points**: 4 | **Priority**: P0 | **Deps**: S-03.11 | **FR refs**: Design system 06 CRMSidePanel; Screen flow 02

#### Contexto
Right column. 4 collapsible sections:
- **ContactSection**: avatar, name (inline edit), tags, phone, email, custom fields, "ver perfil completo" (link futuro EPIC-05)
- **DealSection**: list of open deals for the contact; each with inline stage selector (move stage with optimistic — EPIC-04 feedback)
- **NotesSection**: list of notes (operator private) + textarea for new note → POST /api/v1/notes
- **TimelineSection**: last N entries from `event_log` filtered by contact_id (type, author, timestamp)

This wave makes the UI consuming APIs minimal — full APIs in EPIC-04/EPIC-05. Here we create:
- `GET /api/v1/contacts/[id]` (minimal — full em EPIC-05)
- `GET /api/v1/contacts/[id]/deals` (minimal)
- `GET /api/v1/contacts/[id]/notes`, `POST /api/v1/notes`
- `GET /api/v1/contacts/[id]/timeline` (reads event_log)
- `POST /api/v1/deals/[id]/move` (minimal — full in EPIC-04)

#### Files to create
- `components/inbox/CRMSidePanel.tsx`
- `components/inbox/sections/ContactSection.tsx`
- `components/inbox/sections/DealSection.tsx`
- `components/inbox/sections/NotesSection.tsx`
- `components/inbox/sections/TimelineSection.tsx`
- `app/api/v1/contacts/[id]/route.ts`
- `app/api/v1/contacts/[id]/deals/route.ts`
- `app/api/v1/contacts/[id]/notes/route.ts`
- `app/api/v1/notes/route.ts`
- `app/api/v1/contacts/[id]/timeline/route.ts`
- `app/api/v1/deals/[id]/move/route.ts`
- `hooks/useContact.ts`, `useDealsByContact.ts`, `useNotes.ts`, `useTimeline.ts`
- `tests/inbox/sidepanel.spec.ts`

#### Implementation steps
1. Sections collapsible com state localStorage `sidepanel-{section}-collapsed`
2. ContactSection inline edit name: PATCH /api/v1/contacts/[id]
3. DealSection: select de stage → optimistic UI → POST /deals/[id]/move (registra `event.deal.stage_changed`, full handler em EPIC-04)
4. NotesSection: textarea → Cmd+Enter envia → optimistic insert
5. TimelineSection: simple pagination, reads event_log

#### Acceptance Criteria

```gherkin
Given conversation aberta
When carregada
Then sidepanel mostra contact info, deals, notes, timeline
```

```gherkin
Given operator edita name do contact
When salva
Then PATCH dispara, UI atualiza otimista
```

```gherkin
Given deal "Lead → Qualified"
When operator muda dropdown pra "Qualified"
Then UI updated
And POST /deals/[id]/move com from='Lead' to='Qualified'
```

```gherkin
Given operator adiciona nota
When Cmd+Enter
Then POST /notes
And nota aparece imediatamente no topo da lista
```

```gherkin
Given event_log com 20 events do contact
When TimelineSection render
Then mostra últimos 10
And "ver mais" carrega próximos 10
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | 4 sections render | Playwright |
| t2 | flow | Edit name | Click edit, type, save, verify PATCH |
| t3 | flow | Move deal | Click select, choose, verify POST |
| t4 | flow | Add note | Type+Cmd+Enter, verify in DOM + DB |
| t5 | flow | Timeline pagination | Click "ver mais" |
| t6 | rls | Cross-tenant | Org B contact ID → 404 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<CRMSidePanel>"
    props: "{ contactId: string }"
  - type: api_route
    id: "GET /api/v1/contacts/[id]"
  - type: api_route
    id: "POST /api/v1/notes"
  - type: api_route
    id: "POST /api/v1/deals/[id]/move"
    note: "Minimal handler; full impl em EPIC-04"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-03): CRMSidePanel with 4 sections [wave 13]`

---

### S-03.14 — Keyboard shortcuts (j/k/r/e/a/?/Esc)

**Points**: 3 | **Priority**: P0 | **Deps**: S-03.12, S-03.13 | **FR refs**: Design system 06; Screen flow 02 jornada 1; AT-08 (atalhos)

#### Contexto
Operator speed. Global bindings in the inbox (do not fire when inside input/textarea except where explicitly ok):
- `j` — next conversation in list
- `k` — previous
- `r` — reply (foca textarea do Composer)
- `e` — resolves (calls mutation)
- `a` — claim (assigna pra mim)
- `?` — opens cheatsheet modal
- `Esc` — closes an open modal / leaves the input

Implementation via `useHotkeys` (lib `react-hotkeys-hook` or custom). Out of inputs (`input,textarea,[contenteditable]`) by default.

#### Files to create
- `hooks/useInboxShortcuts.ts`
- `components/inbox/ShortcutsModal.tsx`
- `tests/inbox/shortcuts.spec.ts`

#### Implementation steps
1. `useInboxShortcuts({ conversations, activeId })` registra os bindings
2. j/k: calcula prev/next index → router.push(`/app/inbox/${nextId}`)
3. r: ref no Composer textarea → focus()
4. e: call useResolveConversation
5. a: call useClaimConversation
6. ?: setModalOpen(true)
7. Esc: setModalOpen(false) ou blur active input

#### Acceptance Criteria

```gherkin
Given inbox com 5 conversations, activeId=conversa[2]
When pressiono j
Then activeId vira conversa[3], URL atualiza
```

```gherkin
Given foco fora de input
When pressiono r
Then Composer textarea recebe focus
```

```gherkin
Given conversation aberta unclaimed
When pressiono a
Then claim dispara
And se 200 → header atualiza
```

```gherkin
Given conversation claimed
When pressiono e
Then resolve dispara
```

```gherkin
Given pressiono ?
When
Then modal "Atalhos" abre listando todos
And Esc fecha
```

```gherkin
Given foco em textarea do Composer
When pressiono j
Then NADA acontece (não trapped)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | kbd | j/k navega | Playwright keyboard |
| t2 | kbd | r foca composer | keyboard + check activeElement |
| t3 | kbd | a claim | keyboard, verify API |
| t4 | kbd | e resolve | keyboard, verify API |
| t5 | kbd | ? modal | keyboard, verify modal visible |
| t6 | kbd | Esc closes | open modal, Esc, verify closed |
| t7 | kbd | Does not fire on input | focus textarea, j → no nav |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "useInboxShortcuts"
    signature: "({ conversations, activeId }) => void"
  - type: react_component
    id: "<ShortcutsModal>"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-03): keyboard shortcuts [wave 14]`

---

### S-03.15 — Janela 24h badge + STOP detection

**Points**: 2 | **Priority**: P0 | **Deps**: S-03.11 | **FR refs**: Business rule W-12 (24h), W-08 (STOP), AT-06

#### Contexto
Duas regras de compliance/UX:

**(A) 24h Window**: WhatsApp Business allows free outbound reply if there was inbound in the last 24h. If `last_inbound_at < now - 23h` → red badge "⚠ Window closing" in the conversation header (warn BEFORE closing). If it has already closed (>24h), Composer shows the warning "Outside the 24h window — template only" and the worker (S-03.04) already blocks. Badge calculated client-side from `last_inbound_at`.

**(B) STOP detection**: regex `^(STOP|SAIR|PARAR|CANCELAR)$` (case-insensitive, trim) in inbound messages (worker S-03.02 already has the hook). When match: UPDATE contacts SET is_blocked=true, blocked_reason='stop_keyword', blocked_at=now(); INSERT system message in the conversation ("Customer requested opt-out"); emit `contact.blocked`. UI: bubble system in thread + Composer disabled with warning "Contact blocked by opt-out (LGPD/GDPR)".

#### Files to create
- `lib/messaging/stop-detector.ts` — `isStopKeyword(text): boolean`
- `components/inbox/Window24hBadge.tsx`
- `components/inbox/BlockedBanner.tsx`
- `tests/messaging/stop.spec.ts`
- `tests/ui/window-24h.spec.ts`

#### Files to modify
- `workers/whatsapp-inbound-worker.ts` (from S-03.02) — after persist message inbound, run stop detector → if match → block contact + emit
- `components/inbox/ChatHeader.tsx` (de S-03.11) — montar Window24hBadge
- `components/inbox/Composer.tsx` (de S-03.12) — desabilitar se contact.is_blocked

#### Implementation steps
1. `isStopKeyword`: regex `/^\s*(STOP|SAIR|PARAR|CANCELAR)\s*$/i`
2. Worker hook: after persisting inbound text, if match → tx: UPDATE contacts is_blocked, INSERT system message ("Client requested opt-out — conversation blocked"), emit event
3. Window24hBadge: calcula minutos desde last_inbound_at, mostra se 23h≤Δ<24h amarelo "⚠ Janela 24h fechando em Xm"; se Δ≥24h vermelho "Janela 24h fechada"
4. Composer: if `contact.is_blocked` → disabled + tooltip "Contact blocked"
5. BlockedBanner top of thread when blocked

#### Acceptance Criteria

```gherkin
Given conversation com last_inbound_at = now - 23h30min
When abre conversa
Then Window24hBadge mostra "Janela fechando em 30m" amarelo
```

```gherkin
Given last_inbound_at = now - 25h
When abre
Then badge vermelho "Janela 24h fechada"
And Composer warning "Fora da janela — só template"
```

```gherkin
Given inbound message body="STOP"
When worker processa
Then contact.is_blocked = true
And blocked_reason = 'stop_keyword'
And system message inserida ("Cliente solicitou opt-out")
And event 'contact.blocked' emitido
```

```gherkin
Given inbound "stop  " (lowercase + trailing spaces)
When worker processa
Then também detecta (case-insensitive + trim)
```

```gherkin
Given inbound "Eu quero parar de receber esses cupons"
When worker processa
Then NÃO bloqueia (não é match exato; só palavra única)
```

```gherkin
Given contact is_blocked=true
When operator abre conversa
Then BlockedBanner topo + Composer disabled
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | regex | 4 variantes match | Unit test stop-detector |
| t2 | regex | Non-match phrases | Unit |
| t3 | worker | Bloqueio + system msg | Inject inbound STOP, run worker, verify DB |
| t4 | event | contact.blocked emitido | Query event_log |
| t5 | ui | Window24hBadge amarelo @23h30 | Mock data, snapshot |
| t6 | ui | Window24hBadge vermelho @25h | Mock data |
| t7 | ui | Composer disabled if blocked | Mock contact, verify |

#### Architecture contracts emitted

```yaml
exposes:
  - type: business_rule
    id: "W-08-stop-detection"
  - type: business_rule
    id: "W-12-24h-window-ui"
  - type: domain_event
    id: "contact.blocked"
    payload: "{ contact_id, reason: 'stop_keyword' }"
  - type: react_component
    id: "<Window24hBadge>"
  - type: react_component
    id: "<BlockedBanner>"
```

#### Decisions to record
- STOP regex is exact match (isolated word). Free phrases DO NOT block — prevents false positives. LGPD opt-out for free phrase is in EPIC-08 with manual flow.
- 24h window is UX warning; real blocking is in worker S-03.04 (defense in depth).

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-03): 24h window badge + STOP detection [wave 15]`

---

## 6. Regression Suite Cumulative (expected at the end)

| Category | # of tests | Origin |
|---|---|---|
| API contracts | 18 | S-03.01, .03, .05, .06, .07, .13 |
| Idempotence Webhook + HMAC | 6 | S-03.01 |
| Workers (inbound + outbound + rate-limit + 24h + retries) | 14 | S-03.02, .04 |
| RLS cross-tenant | 8 | whole story |
| Realtime (inbox + messages + typing + dedup) | 10 | S-03.08, .09, .11 |
| Optimistic UI + Pattern A rollback | 6 | S-03.12 |
| UI rendering (List + Thread + Bubbles + SidePanel + Composer) | 18 | S-03.10, .11, .12, .13 |
| Keyboard shortcuts | 7 | S-03.14 |
| Compliance (24h + STOP + UX blocking) | 7 | S-03.15 |
| **Total** | **94** | |

## 7. Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Inbound worker doubles contact in race condition | High | Insert ON CONFLICT DO NOTHING + SELECT fallback; test concurrent (S-03.02 t3) |
| WAHA changes webhook contract between versions | Medium | Adapter `lib/messaging/waha-client.ts` isolated; pin version WAHA |
| Realtime loses subscription and UI becomes stale | High | Reconnect logic at `useRealtimeChannel` (EPIC-00); fallback polling every 60s as safety net |
| Pattern A dedup fails → bubbles double | High | Test with 50 concurrent sends (S-03.09 t1); canonical key `client_message_id` on both sides |
| Rate limit per-session leaks tokens between orgs | Critical | Token bucket by `session_id` (not global); test cross-tenant in S-03.04 |
| HMAC timing attack | Medium | `crypto.timingSafeEqual` required; test t4 on S-03.01 |
| Storage signed leaked URL allows arbitrary upload | Medium | Path includes org_id; expiration 5min; mime allowlist no sign |
| Shortcuts break accessibility (screen readers) | Medium | Bindings only outside input/textarea; modal `?` lists all |
| 24h badge wrongly calculated in timezones | Bass | Uses `last_inbound_at` UTC; client converts to display only |

## 8. New architectural decisions

- **ADR-EPIC03-01**: Idempotency of messages via `unique(org_id, external_id)` (inbound) and `unique(org_id, client_message_id)` (outbound). Capture 23505 returns OK.
- **ADR-EPIC03-02**: Pattern A optimistic — frontend generates `client_message_id` (UUID v4) which is also `Idempotency-Key` HTTP. Realtime dedup replaces optimistic row.
- **ADR-EPIC03-03**: HMAC-SHA512 with `crypto.timingSafeEqual`; secret per-tenant at `whatsapp_sessions.webhook_secret`.
- **ADR-EPIC03-04**: Workers via pgmq (not BullMQ/Redis) — alignment with Spec 07.
- **ADR-EPIC03-05**: Storage path convention `{org_id}/{conversation_id}/{uuid}-{filename}` in bucket `tenant-{org_id}`.
- **ADR-EPIC03-06**: Canonical `j/k/r/e/a/?/Esc` shortcuts for inbox; other screens can be reused but must be documented.
- **ADR-EPIC03-07**: ~~STOP detection is exact regex match (isolated word). Free sentences DO NOT block.~~
  **Superseded on 2026-08-21 by ADR-EPIC03-07b.** The original decision protected against false
  positive, and the intention was right — but the implementation was not exact match: the regex hunted
  the word in ANY position, then it produced the false positive that ADR wanted to avoid
  (12 in a corpus of 32 clinical sentences) And it let 21 out of 33 real requests pass. In other words: the
  written decision and the code never coincided.
- **ADR-EPIC03-07b** (2026-08-21): opt-out is **ISOLATED word** (whole message = the word)
  **or** cessation verb with **object of communication**. Free phrases block YES when the
  object is communication ("I don't want to receive it anymore", "take me off the list") — which 07 prohibited —,
  and DO NOT block when the object is something else ("stop the pain", "leave early"). Rule in
  `lib/opt-out/detection.ts`, measurement at `tests/unit/opt-out-detection.test.ts`, context at PR #295.
  **Why reversing is the right thing:** leaving 21 out of 33 actual orders ineffective is half
  expensive in a product that is sold as LGPD-native — opt-out is a right, not a UX preference.
- **ADR-EPIC03-08**: Realtime channels named `{resource}-{scope_id}` (`inbox-{org}`, `messages-{conv}`, `typing-{conv}`).

## 9. Attachments

- Specs: 03 (whole), 04 §5-8, 07 (whole), 09 §6-7
- Design system: 06 (ConversationItem, ChatThread, MessageBubble, Composer, CRMSidePanel)
- Screen flow: 02 journey 1 (Operator answers)
- Business rules: W-01, W-02, W-03, W-04, W-05, W-08, W-12; AT-01, AT-04, AT-06, AT-08
- Reconciliation log: applies new ADRs above to the log at the end of the epic

## 10. Wave Completion Log

| Wave | Scope | Commits |
|---|---|---|
| 1-6 | Schema migrations (conversations, messages, channel_sessions, RLS, triggers); Combo-A | EPIC-03 Combo-A commits |
| 7-12 | API endpoints (list/get/patch, claim/release/close, messages send/list, WAHA webhook) + components (`InboxLayout`, `ConversationList`, `ChatThread`, `Composer`, `ConversationHeader`, `CRMSidePanel`, `InboxKeyboardShortcuts`) + hooks (`useConversationsRealtime`, `useMessagesRealtime`, `useSendMessage`, `useClaimConversation`, `useReleaseConversation`, `useCloseConversation`); Combo-B | EPIC-03 Combo-B commits |
| 13 | Page wiring: `app/app/inbox/page.tsx` (server) + `[id]/page.tsx` (deep-link redirect) + `initialSelectedId` prop em `InboxLayout` | feat(EPIC-03): inbox page wiring + seed mock conversations [waves 13-15] |
| 14 | Seed 4 mock conversations + 14 messages covering `open` (not assigned João), `open` assigned (Maria), `pending` (Pedro AI), `resolved` (Ana) — link with 5 EPIC-05 contacts + existing channel_session | same commit |
| 15 | Sidebar nav already pointing to `/app/inbox` (no change); typecheck/lint/test:unit green; smokes 307 OK | same commit |

**Deferred**: Send/receive WhatsApp end-to-end requires WAHA Plus running + number WhatsApp authenticated in session `74ca5a45-181a-4f74-8da4-7144bf4cfe65`. UI/API/seed are ready; just plug the real session.

**Seed adaptations**: the current check constraint of `conversations.status` only accepts `open|pending|resolved` (not `claimed|ai_handling|closed`) and `messages.sent_via` accepts `crm|external_device|automation|ai` (not `system|user`). Mapping adopted: `claimed→open` with `assigned_to_user_id` set, `ai_handling→pending`, `closed→resolved`; `system→external_device`, `user→crm`. There is a pre-existing divergence between the DB constraint and the claim API code — outside the scope of this combo, register for hardening.
