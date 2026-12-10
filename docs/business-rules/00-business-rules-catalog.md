---
title: DeskcommCRM — Business Rules Catalog
version: 0.1
status: under review
date: 2026-04-28
owner: Rafael Melgaço
---

# DeskcommCRM — Business Rules Catalog

> Standardized business rules with IDs lookup-able. Each rule documents GIVEN/WHEN/THEN/EXCEPT, enforcement layer and override policy. Technical specifications (SQL schema, payloads) are in Specs (Phase 3); This is where business logic lives.

## Notation

- **ID** prefixed by domain: `T` (Tenancy), `L` (LGPD), `W` (WhatsApp), `P` (Pipeline), `AT` (Service), `IA` (IA), `B` (Billing).
- **Source**: link to the PRD/sub-PRD defining the underlying capability.
- **Type of commitment**:
  - **Hard constraint** — violation = bug. System refuses.
  - **Soft policy** — default behavior. Globally configurable.
  - **Default with override** — default behavior. Appropriate role can jump punctually, with audit.
- **Enforcement** — layer where the rule lives: `DB` / `API` / `UI` / `Worker` / `Cron` / `RAG` / `LLM-guardrail`.

---

## 1. Tenancy & Isolamento (T)

### T-01 — Every tenant-aware table has `organization_id` + RLS enabled
- **Origin**: Sub-PRD 01 §3.2
- **Type**: Hard constraint
- **Rule**: GIVEN any table that stores tenant data; WHEN is created via migration; THEN must have `organization_id uuid not null references organizations(id) on delete cascade` + policy `tenant_isolation_<tabela>_all` applied.
- **Enforcement**: DB (RLS) + SQL linter in CI + mandatory isolation test per table.
- **Exception**: Global tables (`provider_catalogs`, `system_config`, `feature_flags`) — explicitly without `organization_id`, read-only for users, written only by DBA.
- **Override**: None at runtime. Change requires migration reviewed by 2 engineers.

### T-02 — Service role bypass requires manual `organization_id` filter
- **Origin**: Sub-PRD 01 §3.2
- **Type**: Hard constraint
- **Rule**: GIVEN handler using admin client (webhook receiver, cron); WHEN executes any query on the tenant-aware table; THEN must filter `organization_id` resolved from a trusted source (validated cookie, JWT, `webhook_secret`, path token) — **NEVER from the request body**.
- **Enforcement**: Code review + custom linter + audit log with the `bypassed_rls=true` flag.
- **Exception**: Public endpoints without tenant data (`/api/v1/health`).

### T-03 — JWT loads `tenant_id` claim on each authenticated request
- **Origin**: Sub-PRD 01 §3.1
- **Type**: Hard constraint
- **Rule**: GIVEN logged in user; WHEN makes any API call; THEN the JWT contains `tenant_id` claim and the middleware injects it into the request context before any query.
- **Enforcement**: API (middleware Next.js) + DB (RLS reads via `auth.uid()` → `fn_user_org_ids()`).
- **Exception**: Endpoints without auth (`/api/v1/health`, `/api/v1/oauth/callback`).

### T-04 — Platform super-admin is the only cross-tenant role
- **Origin**: Sub-PRD 01 §3.4
- **Type**: Hard constraint
- **Rule**: GIVEN a user without flag `is_platform_admin`; WHEN tries to access tenant data to which it does not belong; THEN RLS returns empty set (404 or 403 depending on the endpoint).
- **Enforcement**: DB (RLS helper returns TRUE for platform_admin in any tenant-aware table) + audit log with flag `acting_as_platform_admin=true`.
- **Override**: None at runtime. Inclusion/removal in `platform_admins` is a manual DBA process with double-confirmation.

### T-05 — Roteamento de API usa subdomain OU header `X-Tenant-ID`
- **Origin**: Sub-PRD 01 §3.2 (decision granted in §9 thereof)
- **Type**: Soft policy
- **Rule**: GIVEN request entered via the API; WHEN arrives at the edge; THEN tenant is resolved via subdomain (`<tenant>.api.deskcomm.com`) OR header `X-Tenant-ID` (globally configurable). API key does NOT determine tenant — JWT/Bearer does.
- **Enforcement**: Edge function / middleware.
- **Exception**: External webhooks (Nuvemshop) use single path token per tenant instead of subdomain.

### T-06 — Tenant created comes with default pipeline seeded
- **Origin**: Sub-PRD 01 §3.7 + Sub-PRD 04 §3.3
- **Type**: Hard constraint
- **Rule**: GIVEN new organization created; WHEN commit creation transaction; THEN trigger `fn_seed_default_pipeline_for_org` creates "Orders" pipeline with 7 canonical e-commerce stages in order.
- **Enforcement**: DB trigger.
- **Exception**: Tenant created via import migration (legacy client data lift) — migration can skip the seed and populate pipelines manually.

### T-07 — `webhook_path_token` is globally unique
- **Origin**: Sub-PRD 03 §3.3
- **Type**: Hard constraint
- **Rule**: GIVEN tenant creates new `channel_session` or connects external integration; WHEN generate `webhook_path_token`; THEN the value is UUID v4 + globally unique (not per tenant) — `unique(webhook_path_token)`. Webhook URL includes the token in the path.
- **Enforcement**: DB unique constraint + check on service.
- **Exception**: None.

### T-08 — Every query, log and metric is tenant-scoped
- **Source**: Legacy Doctrine (project memory, `project_tenancy_model`)
- **Type**: Hard constraint
- **Rule**: GIVEN any query, structured log or metric issued by the backend; WHEN does not involve global data; THEN has `organization_id` as a mandatory tag/column.
- **Enforcement**: Linter custom + PR review.
- **Exception**: Logs from the system itself without domain data (startup, shutdown, health check).

---

## 2. LGPD (L)

### L-01 — Anonymization preferred over physical delete
- **Source**: PRD-Master §7.1, Sub-PRD 01 §3.6, Sub-PRD 06 §3.9
- **Type**: Hard constraint
- **Rule**: GIVEN redact request LGPD; WHEN the contact has **any** reference in `crm_leads`, `orders`, `crm_lead_activities`, `messages` (that is, it is practically always); THEN perform **anonymization** (do not delete). Physical delete only if contact has no dependencies (rare: contact created and never used).
- **Enforcement**: API (`POST /api/v1/lgpd/redact`) + worker LGPD.
- **Exception**: Tenant can request forced delete via manual process with double approval (admin + super-admin) — audited.

### L-02 — data_request SLA: D+7 business days
- **Source**: Sub-PRD 01 §3.6, Sub-PRD 06 §3.9
- **Type**: Hard constraint
- **Rule**: GIVEN data_request received (via UI or webhook Nuvemshop); WHEN timer starts at `request.received_at`; THEN structured export (JSON + PDF) must be delivered in ≤7 business days (America/Sao_Paulo timezone).
- **Enforcement**: Worker LGPD + alarm on D+5 (Sentry/PagerDuty).
- **Exception**: Cases with exceptional volume (>1M activities) may request an extension in writing from the holder, but the extension request is also audited.

### L-03 — Redact SLA: D+15 business days
- **Source**: Sub-PRD 01 §3.6, Sub-PRD 06 §3.9
- **Type**: Hard constraint
- **Rule**: GIVEN redact approved (including cascade for messages, activities, media in Storage); WHEN timer starts at `redact.approved_at`; THEN full cascade applied in ≤15 business days.
- **Enforcement**: Worker LGPD + alarm on D+10.
- **Exception**: Same as L-02.

### L-04 — Anonymization is irreversible
- **Origem**: Sub-PRD 02 §3.4 (merge), Sub-PRD 01 §3.6
- **Type**: Hard constraint
- **Rule**: GIVEN contact with `is_anonymized=true`; WHEN any endpoint attempts to update personal data; THEN returns 403 `lgpd_anonymization_irreversible`.
- **Enforcement**: API + DB (check constraint).
- **Exception**: None. Deliberate decision (LGPD provides the holder's right to be forgotten as definitive).

### L-05 — Granular consent by purpose
- **Source**: PRD-Master §7.1, Sub-PRD 01 §3.6
- **Type**: Hard constraint
- **Rule**: GIVEN any communication action (sending WhatsApp, email, push); WHEN communication has a categorized purpose; THEN the system checks `contacts.consent.<categoria>.granted_at` before dispatching. Categories: `marketing` / `transactional` / `profiling`.
- **Enforcement**: API (pre-send interceptor) + UI (send button blocked if without consent).
- **Exception**: Communication `transactional` originated by the customer itself (response to the customer's inbound) is exempt from verification — Meta's 24-hour window covers.

### L-06 — Audit of all operations on sensitive data
- **Origem**: Sub-PRD 01 §3.5, Sub-PRD 06 §3.9
- **Type**: Hard constraint
- **Rule**: GIVEN any create/update/delete in `contacts.email`, `contacts.phone_number`, `contacts.cpf`, `contacts.consent`; WHEN the mutation commits; THEN entry at `api_audit_log` with `who/what/which/when/from/to`.
- **Enforcement**: DB trigger + middleware API.
- **Exception**: None.

### L-07 — CPF criptografado at-rest
- **Origem**: Sub-PRD 02 §3.1 (Risco C7)
- **Type**: Hard constraint
- **Rule**: GIVEN contact with CPF; WHEN persisted; THEN column uses `pgcrypto` with separate key `CPF_ENCRYPTION_KEY` (env-only, quarterly rotation).
- **Enforcement**: DB (column `cpf_encrypted bytea`; function `decrypt_cpf()` with role check).
- **Exception**: Tenants who explicitly disable CPF collection in identity resolution rules (Sub-PRD 02 §3.3) do not have the column populated.

### L-08 — Logs never contain CPF, even in debug
- **Origem**: Sub-PRD 02 Risco C7
- **Type**: Hard constraint
- **Rule**: GIVEN any structured log, Sentry event, request body dump; WHEN the payload contains CPF (regex `\d{3}\.?\d{3}\.?\d{3}-?\d{2}`); THEN the value is masked to `***.***.***-**` before the log persists.
- **Enforcement**: Sentry `beforeSend` + logger middleware + sanitizador de webhook log.
- **Exception**: None.

### L-09 — Token OAuth Nuvemshop criptografado at-rest
- **Origin**: Sub-PRD 06 §3.2
- **Type**: Hard constraint
- **Rule**: GIVEN OAuth e-commerce platform token; WHEN persisted in `tenants.<provider>_oauth`; THEN column uses `pgcrypto` with separate key `NUVEMSHOP_OAUTH_ENCRYPTION_KEY`.
- **Enforcement**: DB.
- **Exception**: None.

### L-10 — Audit log is append-only and retains 5 years by default
- **Origin**: Sub-PRD 01 §3.5
- **Type**: Hard constraint
- **Rule**: GIVEN table `api_audit_log`; WHEN any UPDATE/DELETE operation is attempted via API or ORM; THEN is rejected — no role has the GRANT (not `service_role`). **default retention of 5 years**, expunged at the border; the installation operator can shorten it by `AUDIT_LOG_RETENTION_DAYS`, **never below 90 days** (floor within the database's function).
- **Enforcement**: DB (without UPDATE/DELETE GRANT; RLS only with INSERT/SELECT policy) + `public.fn_expurgar_auditoria_vencida` (`security definer`, without row selector, revoked from anon/authenticated, granted only to `service_role`) batch call by cron `app/api/v1/cron/data-retention`. Each round that erases something records `retention.sweep_run` with the count — the track records the erosion itself.
- **There is no cold/S3 layer.** This line promised "hot 90 days + S3 cold storage with lifecycle" and **none of this was ever built** (2026-08-14 audit: zero instances of archiving linked to the audit log; the only trace was a `COMMENT ON TABLE`). In a self-host product there is nowhere to archive: the customer's Storage is the same quota of 1 GB, already divided with `whatsapp-media`.
- **Exception**: DBA can delete manually only with double-confirmation and double audit (rare: PII collection error that needs to be purged).

---

## 3. WhatsApp via WAHA (W)

### W-01 — Throttle 1msg/1.2s + jitter ≤800ms per session
- **Origem**: Sub-PRD 03 §3.7 (Anti-banimento)
- **Type**: Hard constraint
- **Rule**: GIVEN outbound message sending; WHEN the current WAHA session has already sent a message in the last 1.2s; THEN the send awaits `(last_send_ts + 1200ms + random(0..800)ms) - now`.
- **Enforcement**: Worker de envio (acquireSendLock).
- **Exception**: None. It is even valid for "manual" sending by the attendant.

### W-02 — Unsubscribe request blocks the contact (was: "STOP detection by regex")
- **Origin**: Sub-PRD 03 §3.7
- **Type**: Hard constraint
- **Rule**: GIVEN message inbound text; WHEN `ehPedidoDeOptOut(body)` — **ISOLATED word** (entire message = the word) **or** cessation verb with **object of communication** ("stop sending me", "unsubscribe from the list", "unsubscribe from messages"); THEN `contacts.is_blocked=true` + emit activity `system.contact_blocked_by_stop`. The NO object way — "unsubscribe", like "unsubscribe" from #2886 — **scales** to a human instead of blocking (#4579): in a course, it's enrollment, and `is_blocked` would leave the student unresponsive.
- **Why it stopped being a loose word regex** (2026-08-21): hunting for the WORD in any position blocked innocent phrase in INGESTION, before the model — and the blocking removes the person from the conversation without anyone knowing, with `blocked_reason='stop_keyword'` looking legitimate. Measured on a corpus of 79 sentences: the old rule produced **12 niche false positives** ("is there a way to stop the pain?", "can I leave before 3pm?", "I need to leave my appointment early") and missed **21 out of 33 real requests** ("I don't want to receive anything anymore", "take me off the list", "unsubscribe"). The new rule: 0 false positives, 33 of 33 requests.
- **Where she lives, so she doesn't grow old here**: `lib/opt-out/detection.ts`. The current vocabulary is `sed -n '/PALAVRAS_DE_OPT_OUT/,/^]/p' lib/opt-out/detection.ts | grep -E '^ *"'`; the control phrases, from `tests/unit/opt-out-detection.test.ts`.
- **Two levels, and the difference matters**: `ehPedidoDeOptOut` (unambiguous) authorizes recording `is_blocked`, which only one person can undo. `ehOptOutProvavel` adds the ambiguous ones ("leave me alone") and is the runtime signal — stop responding and climb to Central, **without** blocking.
- **Spanish is covered, at both levels** (unambiguous vocabulary in PR #275; ambiguous layer and constructions with stuck pronoun — `escribirme`, `mandarme` — in PR #416, from @JowaniOrantes).

⚠️ This line said *"known gap: Spanish is not covered (`baja`, `salir`, `no quiero recibir`). Measured: 0 of 9"*, and **it was already false before #416** — it didn't become false with him. Measured at `main` on 2026-08-30, by the real path: the **three words that the sentence itself cited as not covered** return `bloqueia=true ambiguo=true`. #275 covered them and no one updated the prose; the same sentence was wrong in two documents for weeks. Found by `@Assistente e Testes` when checking #416's screening using its own ruler, and confirmed here before writing.

The old sentence mixed two things that needed to be separated: the unambiguous vocabulary (already covered since #275) and the ambiguous layer plus pronoun constructions (which only #416 brought). Saying "Spanish is not covered" was false for the first and true for the second.

The number leaves here on purpose — number gets old, command doesn’t:
`grep -cE 'deja de|dejen de|no quiero|dame de baja' tests/unit/opt-out-detection.test.ts` counts the Spanish phrases under test.
- **Enforcement**: Webhook worker (after message persist), via `lib/channels/post-entry.ts`.
- **Override**: Tenant admin can manually unlock; audited action.

### W-03 — Blocked contact never receives automated outbound
- **Origin**: Sub-PRD 03 §3.7
- **Type**: Hard constraint
- **Rule**: GIVEN contact with `is_blocked=true`; WHEN any automated flow (campaign, AI, cart recovery) tries to send; THEN the send is aborted and activity `system.send_blocked` is logged.
- **Enforcement**: API send (interceptor) + IA guardrail.
- **Exception**: Human attendant can send manually (with double confirmation in the UI) — records `manual_override_blocked` in the audit.

### W-04 — 24-hour window respected by automation
- **Origin**: Sub-PRD 03 §3.13
- **Type**: Hard constraint
- **Rule**: GIVEN automation trying to send outbound message; WHEN time since contact `last_inbound_at` > 24h; THEN the sending is aborted, alert is logged and attendant is notified.
- **Enforcement**: API send (interceptor).
- **Exception**: Approved templates (Phase 2 — outside of MVP). Human attendant can try manually; risk stays with him.

### W-05 — Inbound webhook idempotence via `unique (org, external_id)`
- **Origin**: Sub-PRD 03 §3.3
- **Type**: Hard constraint
- **Rule**: GIVEN inbound webhook from WAHA; WHEN insert in `messages` with `external_id` already existing in the tenant; THEN captures `code === '23505'` and returns 200 without duplicating side effects.
- **Enforcement**: DB unique constraint + handler.
- **Exception**: None.

### W-06 — Daily limit on new number: 200-500 msgs/day
- **Origin**: Sub-PRD 03 §3.7
- **Type**: Default with override
- **Rule**: GIVEN `channel_session` with `created_at` < 30 days; WHEN the day's outbound sending attempt exceeds the limit (default 300); THEN next send is aborted with error `daily_limit_exceeded`.
- **What counts**: only what the number STARTS — first message, follow-up, prospecting and campaign. The response to the person who wrote (response shift, case response, response approved in assisted mode, response escalation notice and out-of-hours notice) does not count and is not barred by the limit; it remains tied to the response window and the interval between messages. Owner's decision on 10/31/2026 (doc 246, option A; migration 9061, `pacing_ledger.resposta`). Prospecting prevails: cold approach is never treated as an answer.
- **Enforcement**: `decidePacing` (`lib/agent-engine/pacing/engine.ts`) on the count of `pacing_ledger` where `resposta = false`.
- **Override**: Tenant admin with super-admin approval can increase limit — audited action with justification.

### W-07 — Default time window 7am-10pm, Sunday RELEASED
- **Origin**: Sub-PRD 03 §3.7; Sunday reviewed by product owner on 2026-08-20
- **Type**: Default with override
- **Rule**: GIVEN automation trying outbound sending; WHEN tenant's local time is outside 7am-10pm; THEN the shipment is queued for the next valid time. **Domingo does not veto** by default (`allowSunday: true`).
- **Why Sunday was removed from the veto**: the hourly window is COURTESY, not anti-ban — the distinction is in `lib/agent-engine/pacing/engine.ts` (the `banRisk` disables warm-up, cap and throttle; the window applies to every channel). Shutting up the ENTIRE Sunday in a customer service CRM means that anyone who writes on Sunday is only responded to on Monday: the cost falls on the end customer, not on the risk of blocking. Those who do active prospecting and prefer not to be bothered on the weekend turn off the knob.
- **Enforcement**: Worker de envio (`decidePacing`).
- **Configuration**: per channel, in Connections → anti-ban (`components/connections/AntiBanSheet.tsx` → `POST /api/v1/ai/pacing`), column `channel_knobs.allow_sunday`. `null` = default.
- **Override**: Human attendant sends manually without restriction (the rule is for mass automations).

### W-08 — Outbound media goes to Storage, NEVER inline base64
- **Origin**: Sub-PRD 03 §3.6
- **Type**: Hard constraint
- **Rule**: GIVEN sending an outbound message with media; WHEN media size > 1MB; THEN the file is uploaded to Supabase Storage (bucket `whatsapp-media`) first, and the signed URL is passed to WAHA.
- **Enforcement**: API send + WAHA client wrapper.
- **Exception**: Media <1MB can be inline (acceptable performance). Media >16MB is rejected in the UI before uploading.

### W-09 — Group messages do not create leads
- **Origem**: Sub-PRD 03 §3.10 (edge cases)
- **Type**: Hard constraint
- **Rule**: GIVEN inbound webhook with `chatId.endsWith('@g.us')`; WHEN the handler would process CRM binding; THEN binding is aborted, message is persisted as `messages.metadata.is_group=true` but NO lead created.
- **Enforcement**: Webhook worker.
- **Exception**: Tenant can opt-in at a future stage for "group service" (outside the MVP).

### W-10 — Multi-device sync requer `message.any`
- **Origin**: Sub-PRD 03 §3.9
- **Type**: Hard constraint
- **Rule**: GIVEN webhook configuration in session WAHA; WHEN defining `events`; THEN must include `message.any` (not just `message`) to capture messages sent by linked devices — and handle `fromMe=true` without duplication.
- **Enforcement**: WAHA client wrapper + handler checking `fromMe + already_persisted`.
- **Exception**: None.

### W-11 — Session WAHA with corrupted volumes is re-created, not recovered
- **Origem**: Sub-PRD 03 §3.10 (edge case `STARTING` indefinido)
- **Type**: Soft policy
- **Rule**: GIVEN session WAHA stuck in state `STARTING` for >5 min; WHEN cron health-check detects; THEN registers alert + escalates to super-admin (does not attempt auto-recovery — losing silent session is worse than asking for a rescan).
- **Enforcement**: Cron `sync-sessions` + alerta.
- **Exception**: Super-admin with runbook can force `docker volume rm` + rescan.

### W-12 — Cron `recover-stuck-messages` marks `sending` >5min as `failed`
- **Origin**: Sub-PRD 03 §3.10
- **Type**: Hard constraint
- **Rule**: GIVEN a message with `status='sending'`; WHEN `created_at < now() - 5 min`; THEN the cron changes it to `status='failed'`, emits event `message.failed` and notifies the attendant in interactive mode.
- **Enforcement**: Cron of 5 min (`*/5`, `docker/scheduler/entrypoint.sh`; worst case of about 10 min between the message crashing and turning `failed`) — `app/api/v1/cron/recover-stuck-messages/route.ts`, scheduled in the service `scheduler` of `docker-compose.prod.yml`. Implemented on 2026-08-05 (issue #129); Before that the rule only existed in this catalogue. The notification is an item `message_send_stuck` in the Notice Center, **one per organization per round** (one per message would bury the Center on the day it needs to be read). Saved by `tests/unit/recover-stuck-messages.test.ts`.
- **Exception**: `status='queued'` does not enter. This state has an owner, and failing it within 5 minutes would lose the message that was going to go out: in the QR channel, the watchdog rescue (`redriveQueued`, `lib/agent-engine/edge/crm/session-reconciler.ts`) resends it when the session returns to WORKING; the message from the person or agent that the channel told to SLOW DOWN (`queued_reason` = the adapter's `throttled`) returns via slowed forwarding (`lib/messaging/retry-desacelerado.handler.ts`, event `message.throttled_resend_requested`); the campaign, automation or integration one doesn't even reach `queued` for this reason — it follows `failed`, which is what its own loop reads (`reenvioDesaceleradoAtende` in `lib/messaging/retry-desacelerado.ts`). `sending` is that it doesn't have any owner. (This line said "agent-engine reschedules sending by `SEND_QUEUED_RETRY_MS`"; measured on 10/27/2026, the `queued` branch of `applySendOutcome` has no caller on the agent's shift — check with `grep -n "applySendOutcome(" -r lib/agent-engine/agent`.)
- **Standby network**: `queued` does not change its status, but it also does not become invisible. Outbound `queued` expired on a connection that has ALREADY RETURNED to WORKING becomes a warning `message_send_stuck` in the Central: 15 min (`ESPERA_ESQUECIDA_MS`) for the one that was waiting for the connection (`channel_session_not_working`), 50 min (`ESPERA_COM_TENTATIVA_MS`) for any other, which may have a new attempt scheduled, and none over 24 hours (`ESPERA_TETO_MS`). One notice per organization while it is open; resolved, only message that expires after it reopens. It's the network of those who don't have an owner — the message from a person who was waiting for the connection to return on a channel that the watchdog rescue doesn't reach — and the slowed forwarding whose request was lost. While the connection is still out, it does not warn (it would repeat the drop alert). Do not resend. Saved by `tests/unit/wait-forgotten-becomes-notice.test.ts`.

---

## 4. Pipeline & Lead (P)

### P-01 — Lead lives in ONE pipeline; moving between pipelines is not supported
- **Origin**: Sub-PRD 02 §3.2
- **Type**: Hard constraint
- **Rule**: GIVEN lead created; WHEN any endpoint tries to change `pipeline_id` of the line; THEN returns 422 `pipeline_immutable_use_clone`. To "move" between funnels, the path is `POST /api/v1/leads/[id]/clone`: create the business in the destination pipeline (informed open stage, or the first) with the origin data and close the origin as `lost`.
- **Reason for loss of origin**: the closure goes through the trigger `fn_validate_lost_reason_required` (baseline.sql), which rejects any `lost_reason` outside the canonical (`CANONICAL_LOST_REASONS`) and `crm_pipelines.settings.lost_reasons`. `moved_to_pipeline_X` is NOT accepted — the origin would close with `lost_reason_invalid` and the deal would remain open in both funnels. The exchange uses the reason informed by the caller (`lost_reason`, canonical or extended by the pipeline) and, without it, `moved_to_another_pipeline`: the OWN canonical reason for the transfer (migration 0266, `lib/leads/loss-reason.ts`), which `fn_attendant_metrics` EXCLUDES from the loss count — changing the pipeline is not losing the business, and no one loses weight with an administrative move. The destination pipeline goes at `crm_leads.source_metadata.movido_para` (`{lead_id, pipeline_id, stage_id}`), and the copy source goes at `source_metadata.clonado_de` of the clone.
- **Automation (issue #992)**: the `create_or_move_lead` action of a rule with a CONTACT trigger, when finding OPEN business from the contact in ANOTHER pipeline, TRANSFERS it via the same path — clones to the rule pipeline and closes the origin as `lost` with `moved_to_another_pipeline` — instead of creating a second business. Business opened in the SAME pipeline continues to be moved through stages (nothing is closed, nothing is created) and, without an open business, the action creates, as before. Saved by `tests/unit/automation-switch-of-pipeline-transfers-the-deal.test.ts`.
- **Required source state**: only `status = 'open'` is cloned (422 `lead_not_open`); cloning a deal `won` would rewrite the origin as `lost`, erasing the outcome.
- **Enforcement**: API (interceptor) + DB check constraint.
- **Exception**: None. Deliberate decision (moving between pipelines is semantically different — cloning makes it explicit).

### P-02 — Status `won/lost` derived from stage with flag
- **Origin**: Sub-PRD 02 §3.8
- **Type**: Hard constraint
- **Rule**: GIVEN lead moved to stage with `is_won=true`; WHEN the move commits; THEN trigger `fn_crm_lead_close_on_stage` changes `lead.status='won'` + `closed_at=now()`. Ditto for `is_lost=true → status='lost'`.
- **Enforcement**: DB trigger.
- **Exception**: Reopening (switch to stage without flag) returns `status='open'` + `closed_at=null`.

### P-03 — `lost_reason` mandatory in transition to `lost`
- **Origin**: Sub-PRD 02 §3.8
- **Type**: Hard constraint
- **Rule**: GIVEN lead transitioning to `status='lost'`; WHEN `lost_reason` is null; THEN trigger reverses the transition and returns error 422 `lost_reason_required`.
- **Enforcement**: DB trigger.
- **Exception**: None. Canonical list of reasons: `requested_by_customer`, `price`, `no_response`, `product_unavailable`, `cancelled_by_store`, `cancelled_by_customer`, `payment_failed`, `other`.

### P-04 — Reopening is an audited event
- **Origin**: Sub-PRD 02 §3.8
- **Type**: Hard constraint
- **Rule**: GIVEN lead with `status` in (`won`, `lost`); WHEN moved to stage without flags `is_won/is_lost`; THEN registers activity `reopened` with `metadata.previous_status` and `metadata.reason`.
- **Enforcement**: DB trigger + worker.
- **Exception**: None.

### P-05 — Card reordering uses fractional indexing (numeric)
- **Origin**: Sub-PRD 02 §3.2
- **Type**: Hard constraint
- **Rule**: GIVEN card drag-drop in Kanban; WHEN card is dropped between `prev` and `next`; THEN `position_in_stage = midpoint(prev.position, next.position)`. If there is no `prev`, `position = next.position - 1`. If there is no `next`, `position = prev.position + 1`.
- **Enforcement**: API (`POST /leads/:id/move`) + UI lib `@hello-pangea/dnd`.
- **Exception**: Global repositioning ("compress positions") allowed for `manager+` when decimal precision degrades (e.g. 30+ subdivision levels).

### P-06 — Pipeline duplication is deep clone with preserved vocabulary
- **Origin**: Sub-PRD 04 §3.2
- **Type**: Default
- **Rule**: GIVEN existing pipeline; WHEN admin clicks "duplicate"; THEN creates new pipeline with same stages (in order), same `vocabulary`, same `custom_fields` schema. Leads are NOT cloned.
- **Enforcement**: API.
- **Exception**: None.

### P-07 — Pipeline vocabulary governs UI labels, not data
- **Origin**: Sub-PRD 02 §3.7
- **Type**: Hard constraint
- **Rule**: GIVEN UI displaying lead/deal/stage data; WHEN component renders label; THEN uses `vocabulary[lead]`, `vocabulary[deal]`, etc., NEVER hardcoded strings in PT.
- **Enforcement**: Hook `usePipelineVocabulary` + custom linter in PR.
- **Exception**: Technical error strings (message 422) can be hardcoded — they are not aimed at the end customer.

### P-08 — Duplicate lead linked to the same contact is allowed
- **Origin**: Sub-PRD 02 §3.2
- **Type**: Soft policy
- **Rule**: GIVEN the same contact has multiple requests; WHEN each order creates 1 lead in "Orders"; THEN N leads are allowed, distinguished by `source_metadata.order_id`. But two leads in the SAME stage with the SAME `source_metadata.order_id` must be detected and merged.
- **Enforcement**: Nuvemshop sync worker (idempotence).
- **Exception**: None.

---

## 5. Service & Routing (AT)

### AT-01 — Conversation and demand have distinct and revised cycles
- **Origin**: Sub-PRD 04 §3.4
- **Type**: Hard constraint
- **Rule**: Accepted vocabulary is `open`, `pending`, `ai_handling`, `claimed`, `closed`, `resolved` and `archived`; the last three are compatible terminals, and the Close UI writes `closed`. `service_revision` advances when the previous or new state is terminal, not between two non-terminal states. Closing the conversation preserves the demand and does not infer an outcome; the outcome is an explicit command with CAS, increment `demandas.revision` and the border captures it as `demanda_revision`. Inbound valid after terminal state creates new frontier and new demand, preserves the previous one as history and does not choose another demand from the contact based on recency. Async job captures `ServiceBoundary` and revalidates it before mutable tooling or submission.
- **Enforcement**: DB (organization lock + contact, terminal vocabulary and specific revisions) + API/worker (CAS and `ServiceBoundary`) + transport guard.
- **Exception**: Effect already accepted by transport cannot be undone; This does not renew the job's authority or allow for a new effect.

### AT-02 — "I care" is an atomic claim
- **Origin**: Sub-PRD 04 §3.8
- **Type**: Hard constraint
- **Rule**: GIVEN conversation without `assigned_to_user_id`; WHEN attendant clicks “I care”; THEN UPDATE atomically `assigned_to=ME` only if `assigned_to IS NULL`. If it has already been claim'ed (race), it returns 409 `already_assigned` with `details.assigned_to=<user>`.
- **Enforcement**: DB (`UPDATE ... WHERE assigned_to IS NULL`).
- **Exception**: Manager can force reassign, even already assigned, with audit.

### AT-03 — Round-robin distributes between online agents
- **Origin**: Sub-PRD 04 §3.9
- **Type**: Default with override
- **Rule**: GIVEN new conversation without `assigned_to`; WHEN tenant has auto-assignment enabled; THEN rounds the attendants with `status='online'` in order (last_assigned_at ASC) and assigns it to the next one.
- **Enforcement**: Self-assignment worker.
- **Exception**: Tenant can disable auto-assignment globally. Busy attendant doesn't get paid (even if it's their turn); jump.

### AT-04 — Supervisor reads conversations in real time, but does not modify
- **Origin**: Sub-PRD 04 §3.8
- **Type**: Hard constraint
- **Rule**: GIVEN role `manager+` or super-admin; WHEN opens conversation that is NOT `assigned_to=ME`; THEN UI goes into read-only mode (composer disabled, "resolve"/"I care" buttons available); opening is audited as `conversation.observed_by_supervisor`.
- **Enforcement**: UI + API (interceptor that blocks `POST /messages` if `assigned_to != caller`).
- **Exception**: Manager+ can force reassign for itself with audit.

### AT-05 — Internal notes never go to WhatsApp
- **Origin**: Sub-PRD 04 §3.8
- **Type**: Hard constraint
- **Rule**: GIVEN attendant creates activity type `note`; WHEN the event enters `event_log`; THEN no outbound workers consume. Notes are exclusively internal.
- **Enforcement**: Outbound worker checks `activity.type` and ignores `note`.
- **Exception**: None.

### AT-06 — Bulk action limited to 50 cards per request
- **Origin**: Sub-PRD 04 §3.12
- **Type**: Hard constraint
- **Rule**: GIVEN attendant selects N cards in Kanban; WHEN N > 50 and try to perform bulk; THEN returns 422 `bulk_too_large`. UI shows error with suggestion "select up to 50 or use filter + script".
- **Enforcement**: API + UI.
- **Exception**: None in MVP.

### AT-07 — Message >4096 chars is automatically chunked
- **Source**: Sub-PRD 03 §3.10 (edge case)
- **Type**: Hard constraint
- **Rule**: GIVEN composer receives text with `length > 4096`; WHEN attendant clicks send; THEN the text is partitioned into chunks ≤4000 chars (preferring `\n\n` > ` ` > fixed size). Each chunk is a separate `message` with the same `conversation_id` and `metadata.chunk_of=<original_uuid>`.
- **Enforcement**: API send (pre-dispatch worker).
- **Exception**: None.

### AT-08 — Attendant status: idle due to inactivity turns offline in 15 min
- **Origin**: Sub-PRD 04 §3.8
- **Type**: Default with override
- **Rule**: GIVEN attendant with status `online`; WHEN without IU activity for 15 min; THEN status automatically changes to `offline`.
- **Enforcement**: Worker (UI heartbeat every 60s).
- **Exception**: Attendant can pin status `online` permanently in session (with UX warning).

---

## 6. AI & Bot (AI)

### IA-01 — Bot respects Meta's 24-hour window
- **Origin**: Sub-PRD 05 §3.10 (guardrails)
- **Type**: Hard constraint (LLM-guardrail)
- **Rule**: GIVEN bot trying to send outbound; WHEN time since `last_inbound_at` > 24h; THEN the send is aborted, activity `system.window_24h_expired` is registered and attendant is notified.
- **Enforcement**: API send + IA guardrail pre-dispatch.
- **Exception**: None. Approved templates (Phase 2) eventually.

### IA-02 — Bot respects `is_blocked=true` of the contact
- **Origin**: Sub-PRD 05 §3.10
- **Type**: Hard constraint
- **Rule**: GIVEN contact with `is_blocked=true`; WHEN bot receives inbound signal (which came before blocking) or tries proactively; THEN never responds. Conversation remains open to human attendants.
- **Enforcement**: AI guardrail.
- **Exception**: None.

### IA-03 — Top-K of RAG default 5, configurable per tenant
- **Origin**: Sub-PRD 05 §3.5
- **Type**: Default with override
- **Rule**: GIVEN bot building context to respond; WHEN query vector store; THEN returns top-5 most similar chunks (configurable `ai_agents.config.rag_top_k` between 1-20).
- **Enforcement**: AI worker (prompt constructor).
- **Exception**: None.

### IA-04 — Sentiment threshold default 0.3, configurable
- **Origin**: Sub-PRD 05 §3.6
- **Type**: Default with override
- **Rule**: GIVEN sentiment analysis returns score; WHEN `score < tenant.sentiment_threshold` (default 0.3); THEN handoff trigger is triggered.
- **Enforcement**: Sentiment worker.
- **Exception**: Tenant can disable handoff by sentiment (only keep the other 3 triggers).

### IA-05 — 4 handoff triggers are redundant (OR-logical)
- **Origin**: Sub-PRD 05 §3.7
- **Type**: Hard constraint
- **Rule**: GIVEN bot processing inbound; WHEN any of the 4 triggers fire (G1=explicit request, G2=low sentiment, G3=IA uncertainty, G4=critical stage); THEN handoff is triggered. Triggers do not cancel each other.
- **Enforcement**: Worker IA.
- **Exception**: Tenant can deactivate G2 (sentiment) or G4 (stage) individually; G1 and G3 are always-on.

### IA-06 — Bot does not resume after handoff (default)
- **Origin**: Sub-PRD 05 §3.8
- **Type**: Default with override
- **Rule**: GIVEN handoff was triggered in a conversation; WHEN client continues to respond; THEN bot DOES NOT resume. Human is responsible until `conversation.status='resolved'`.
- **Enforcement**: Worker IA (checks `last_handoff_at` before processing).
- **Override**: Attendant clicks "pass to AI" button → audit + bot resumes.

### IA-07 — Bot never promises reimbursement without human confirmation
- **Origin**: Sub-PRD 05 §3.10
- **Type**: Hard constraint (LLM-guardrail)
- **Rule**: GIVEN bot response; WHEN contains financial commitment keywords (regex `/(reembols|estorn|devolv|ressarc|crédit)/i`); THEN bot scales to human instead of sending.
- **Enforcement**: Post-processing of the LLM response.
- **Exception**: None.

### IA-08 — Bot only talks about products in the Nuvemshop synchronized catalog
- **Origin**: Sub-PRD 05 §3.10
- **Type**: Hard constraint (LLM-guardrail)
- **Rule**: GIVEN customer asks about product X; WHEN RAG does not return a match in the catalog; THEN bot responds "I will check with our team" and escalates (trigger G3).
- **Enforcement**: Response post-processing + RAG hits check.
- **Exception**: None.

### IA-09 — Mention of fraud/immediate legal escalation
- **Origin**: Sub-PRD 05 §3.10
- **Type**: Hard constraint (LLM-guardrail)
- **Rule**: GIVEN inbound matches regex `/(fraude|estelionato|polícia|justiça|processo|advogad|ANPD|procon|jurídic)/i`; WHEN the handler processes; THEN immediate handoff (G4 trigger) without the bot trying to respond.
- **Enforcement**: Worker IA (inbound pre-processing).
- **Exception**: None.

### IA-10 — Tenant AI budget: alarm at 80%, throttle at 100%
- **Origin**: Sub-PRD 05 §3.11
- **Type**: Default with override
- **Rule**: GIVEN tenant with `ai_budget_cents` configured; WHEN monthly consumption reaches 80%; THEN alarm + email to admin. At 100%; THEN bot is throttled (default: pause); 4 handoff triggers continue to work (client always has a human).
- **Enforcement**: Worker IA + billing cron.
- **Override**: Tenant can choose behavior at 100%: pause bot vs continue (pays overage). Default: pause.
- **Status**: the budget that the organization chooses lives in table `ai_budgets` (`app/api/v1/ai/budget/route.ts`), not in `organizations.ai_budget_cents` — this column never had a reader and came out in migration 0583 (`grep -c "drop column if exists ai_budget_cents" supabase/baseline.sql` returns 1 while the removal is in the baseline). The AI ceiling that the dealer puts on the plan is another ruler: `cobranca_planos.teto_ia_usd_cents`.

### IA-11 — Catalog embeddings Nuvemshop are re-indexed on change
- **Origin**: Sub-PRD 05 §3.5
- **Type**: Hard constraint
- **Rule**: GIVEN event `nuvemshop.product_updated` on event_log; WHEN worker RAG consumes; THEN the corresponding product has embedding re-generated and index updated in ≤30s p95.
- **Enforcement**: Worker RAG (pull-loop) + Sentry alerts if lag >5min.
- **Exception**: None.

---

## 7. Billing & Usage (B)

### B-01 — Usage metrics per tenant are collected in MVP (even without billing)
- **Source**: PRD-Master §1 (billing-ready), memory `project_tenancy_model`
- **Type**: Hard constraint
- **Rule**: GIVEN any action that consumes resources (message sent/received, LLM call, storage usage); WHEN occurs; THEN entry at `usage_events` with `tenant_id`, `metric_type`, `quantity`, `cost_cents` (calculated), `recorded_at`.
- **Enforcement**: Workers for each subsystem (WhatsApp send/recv, IA invocation, storage upload).
- **Exception**: None.
- **Status**: **not built.** Table `usage_events` does not exist (`grep -c usage_events supabase/baseline.sql`). The cost per organization that exists is that of AI, at `llm_calls.cost_cents` (B-02). The reseller charge ([ADR-0004](../adr/0004-cobranca-do-revendedor.md)) charges a fixed plan, not consumption, and does not depend on this rule; for the agent operator, the decided unit is retainer, not consumption (`docs/doctrine/agents-operations.md` §0).

### B-02 — AI cost is prorated per tenant
- **Origin**: Sub-PRD 05 §3.9 + IA-10
- **Type**: Hard constraint
- **Rule**: GIVEN LLM invocation via Vercel AI Gateway; WHEN the billing event arrives from the Gateway; THEN the cost is assigned to the `tenant_id` of the agent that originated the call.
- **Enforcement**: AI billing worker.
- **Exception**: Platform administrative costs (super-admin testing, support) are charged to tenant `internal_deskcomm`.
- **Status**: fulfilled by another mechanism. There is no billing event coming from the Gateway or billing worker: the runtime itself records the cost of each call in `llm_calls.cost_cents`, with the `organization_id` from where it runs (`lib/agent-engine/edge/llm/run-model-call.ts`, `lib/ai/log-invocation.ts`), in **dollar cents**, and `fn_gasto_de_ia_do_mes` is the only sum (watched by `tests/unit/budget-one-gasto-dunning-schedule.test.ts`). The exception does not exist: there is no tenant `internal_deskcomm` (`grep -rn internal_deskcomm lib app workers supabase/baseline.sql`). It is this sum that the reseller plan's AI cap consumes ([ADR-0004](../adr/0004-cobranca-do-revendedor.md)).

### B-03 — Media storage has configurable retention per tenant
- **Source**: PRD-Master §7.3
- **Type**: Default with override
- **Rule**: GIVEN media in `whatsapp-media` bucket; WHEN `created_at < now() - tenant.media_retention_days` (default 365); THEN cron `prune-old-media` moves to cold storage S3 (or deletes if `tenant.cold_storage_disabled=true`).
- **Enforcement**: Daily cron.
- **Override**: Tenant can increase retention (pay extra storage) or decrease (min 90d in BPO mode; no min in future SaaS mode).
- **Status**: fulfilled since migration 0432, **without cold/S3 layer** — the expired file is removed (the message remains, with «Media unavailable»), with a minimum of 30 days, the same as the form. Along comes the orphaned conversation file that was deleted. The queueer is `fn_enfileirar_midia_vencida`, called by cron `media-retention`; `storage-redaction` is the one who removes it, by `storage_redaction_queue`. To see the current time: `grep -n media-retention docker/scheduler/entrypoint.sh`.

### B-04 — API call quota per tenant: 100 RPS on MVP
- **Origin**: Sub-PRD 01 §4.2
- **Type**: Default with override
- **Rule**: GIVEN tenant making calls via API; WHEN exceeds 100 RPS; THEN next call returns 429 with `Retry-After` and `X-RateLimit-*` headers.
- **Enforcement**: Upstash Redis sliding window.
- **Override**: Enterprise customers can purchase a plan with a higher RPS; set to `tenants.rate_limit_config`.
- **Status**: **not fulfilled as written.** Column `organizations.rate_limit_rps` (default 100) never had a reader and was left in migration 0583; `tenants.rate_limit_config` does not exist; no cap of 100 RPS per organization is applied. The real ceiling of the API is writing, per token and per organization, in a fixed window (`grep -n 'TETO_\|JANELA_' lib/mcp/rate-limit.ts`), applied route by route by whoever calls `tetoDeEscritaDoToken` (`lib/api/auth-dual.ts`) or the `/api/v1/messages` counter; not every route with Bearer calls for it (`grep -rlE 'tetoDeEscritaDoToken|TETO_DE_ESCRITA' app/api`). Reseller billing ([ADR-0004](../adr/0004-cobranca-do-revendedor.md)) does not sell or limit RPS; the column without a reader left with it (`grep -c "drop column if exists rate_limit_rps" supabase/baseline.sql` returns 1 while the removal is in the baseline; the `CREATE TABLE` in the dump continues to quote the name).

### B-05 — Initial sync Nuvemshop respects upstream rate limit
- **Origin**: Sub-PRD 06 §3.11
- **Type**: Hard constraint
- **Rule**: GIVEN initial sync running; WHEN response from Nuvemshop API returns `X-Rate-Limit-Remaining: 0`; THEN worker pauses for `Retry-After` (or default 60s) before continuing.
- **Enforcement**: Sync worker.
- **Exception**: None.

---

## Annex A — Map of rules by sub-PRD origin

| Sub-PRD | Associated rules |
|---|---|
| `00-prd-master` | (overview; no direct rules) |
| `01-prd-platform-base` | T-01, T-02, T-03, T-04, T-05, T-06, T-08; L-06, L-10; B-04 |
| `02-prd-customer-360` | P-01, P-02, P-03, P-04, P-05, P-08; L-04, L-07, L-08 |
| `03-prd-whatsapp-waha` | T-07; W-01 to W-12; AT-07 |
| `04-prd-pipeline-attendance` | P-06, P-07; AT-01 to AT-08 |
| `05-prd-ai-rag-handoff` | IA-01 to IA-11; B-02 |
| `06-prd-nuvemshop-lgpd` | L-01, L-02, L-03, L-05, L-09; B-05 |

## Annex B — Enforcement layer map

| Layer | Rules |
|---|---|
| **DB** (RLS, trigger, check constraint) | T-01, T-04, T-06, T-07, T-08; L-04, L-06, L-07, L-09, L-10; W-05; P-01, P-02, P-03, P-04, P-05; AT-01, AT-02 |
| **API** (middleware, interceptor) | T-02, T-03, T-05; L-05, L-08; W-04, W-08; P-06, P-07, P-08; AT-04, AT-06; B-04 |
| **UI** (frontend) | P-07; AT-04, AT-06 |
| **Worker** (cron, queue consumer, event_log) | W-01, W-02, W-03, W-06, W-07, W-09, W-10, W-12; AT-03, AT-05, AT-07, AT-08; IA-03, IA-04, IA-05, IA-06, IA-10, IA-11; B-01, B-02, B-03, B-05 |
| **LLM-guardrail** (IA response post-processing) | IA-01, IA-02, IA-07, IA-08, IA-09 |
| **Cron** | W-11, W-12; B-03 |

## Annex C — Rules with override allowed

| ID | Who can override | Mandatory audit |
|---|---|---|
| W-02 | Tenant admin | Sim |
| W-03 | Human attendant (manual with double confirmation) | Yes |
| W-06 | Tenant admin + super-admin (double approval) | Yes |
| W-07 | Human attendant (manual) | No (rule is for automation) |
| AT-03 | Tenant admin (desativar global) | Sim |
| AT-04 | Manager+ (force reassign) | Yes |
| AT-08 | Attendant (online pin in session) | No |
| IA-04 | Tenant admin | Sim |
| IA-05 | Tenant admin (desativar G2/G4) | Sim |
| IA-06 | Human agent (hand back to AI) | Yes |
| IA-10 | Tenant admin (continuar em throttle) | Sim |
| B-03 | Tenant (retention config) | No |
| B-04 | Contractual plan | Yes |
| L-01 | Admin + super-admin (forced delete) | Yes |
| P-05 | Manager+ (reposicionamento global) | Sim |

## Appendix D — Statistics

- **Total rules**: 60
- **By domain**: Tenancy (8) · LGPD (10) · WhatsApp (12) · Pipeline (8) · Service (8) · IA (11) · Billing (5)
- **By type**: Hard constraint (38) · Default with override (15) · Soft policy (7)
- **With override allowed**: 15
