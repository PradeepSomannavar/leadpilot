# Webhooks universais + mini motor de regras — Design

**Date:** 2026-07-17 · **Status:** approved by Rafael (brainstorming in 3 blocks) · **Scope:** v1

## 1. Problema

DeskcommCRM is a closed system: leads are only created through internal action (attendant or message WhatsApp via WAHA). There is no gateway for external systems (landing page, newsletter form, Zapier) to create leads, nor mechanism for the system to **act** based on these events (e.g.: new lead → start conversation). And when systems have this, no one finds it or knows how to configure it. Three requirements:

1. **Functionality**: receive data from outside (inbound) and notify external systems (outbound).
2. **Reaction**: mini rules engine trigger → conditions → actions.
3. **Discoverability**: "Webhooks" item in the sidebar, layman-friendly UI with ready-made snippets, built-in testing and visible feedback that it worked.

**Infrastructure restrictions**: open-source project; majority public self-hosts on VPS HostGator. No mandatory dependency on Upstash/Vercel; URLs from `APP_URL`; schema via versioned migration + appendix in `baseline.sql`.

## 2. Product decisions (locked)

- **Direction v1**: Inbound + Outbound.
- **Gatilhos v1**: `lead.created` (via webhook), `lead.stage_changed`, `message.received`, tag adicionada (`lead.tag_added` / `contact.tag_added`).
- **Actions v1**: `create_or_move_lead`, `send_whatsapp_message` (template with variables, anti-ban), `add_tag`, `assign_owner`, `call_webhook` (outbound).
- **Conditions**: simple filters — `[{field, op: eq|neq|contains, value}]` combined with AND. No OR/groups in v1.
- **Combined capture**: same URL accepts `application/json` and `application/x-www-form-urlencoded` (pure HTML form, zero JS). Form hosted by Deskcomm is for v2.
- **Naming/local**: "Webhooks" in the sidebar (universal, not just capture).

## 3. Architecture (Approach A — all about the event_log)

The repo already has `event_log` (status/attempts/next_attempt_at), RPC `emit_event`, and handler registry (`lib/event-log/dispatcher.ts` — `registerHandler`/`dispatchEvent`). The `createLeadHandler` already broadcasts `lead.created`. It lacks the **generic cron drain** that `dispatcher.ts:8-12` itself promises and was never built.

Fluxo:

```
Landing page ──POST──▶ /api/v1/webhooks/in/[token]
                           │ valida token/HMAC/rate-limit, loga em webhook_events_log,
                           │ cria lead via createLeadHandler → emit_event('lead.created')
                           ▼
                       event_log (pending)
                           ▼  (cron event-log-drain, a cada 1min)
                       dispatchEvent() ──▶ automation-rules handler
                           │ carrega automation_rules ativas do tenant p/ o trigger_event
                           │ avalia condições → executa ações em ordem
                           │ grava automation_rule_runs (1 por regra executada)
                           ▼
        ações: create_or_move_lead · send_whatsapp_message · add_tag ·
               assign_owner · call_webhook (outbound)
```

- **Outbound does not have its own subsystem**: an "outbound signature" is a rule `gatilho → call_webhook` (no conditions = pure signature of the event).
- Actions are asynchronous (latency of seconds to drain) — acceptable for automation; inbound response is fast and without synchronous side effects (repo doctrine: trigger never does HTTP; side effect goes to event_log).

## 4. Data model (migration `0038` + baseline appendix + MANIFEST)

Three tables, all with `organization_id uuid not null references organizations(id) on delete cascade` + RLS `tenant_isolation_<tabela>_all` via `fn_user_org_ids()` (repo default).

### `webhook_sources` — inbound fundraising sources
| Column | Type/note |
|---|---|
| `id` | uuid pk |
| `organization_id` | fk org |
| `name` | text not null ("Landing Black Friday") |
| `path_token` | text unique not null — generated (32 bytes url-safe), goes to URL |
| `secret` | text null — optional HMAC (SHA-256 from raw body, header `X-Deskcomm-Signature`) |
| `kind` | text check, v1 only `'lead_capture'` (text+check, not enum — doctrine) |
| `default_pipeline_id` / `default_stage_id` | fk `crm_pipelines`/`crm_stages`, not null |
| `field_map` | jsonb — maps payload→lead; default understands `nome/name`, `telefone/phone/whatsapp`, `email`; extra fields → `custom_fields` + UTMs → `source_metadata` |
| `redirect_to` | text null — "Thank you" URL for form-post response |
| `is_active` | boolean default true |
| `last_received_at` | timestamptz null — "live font" feedback in UI |
| `created_by_user_id`, `created_at`, `updated_at` | default |

### `automation_rules` — engine rules
| Column | Type/note |
|---|---|
| `id`, `organization_id` | default |
| `name` | text not null |
| `trigger_event` | text not null, check regex `^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$` (same format as `event_log.event_type`) |
| `conditions` | jsonb default `'[]'` — array `{field, op, value}`, AND |
| `actions` | jsonb not null — sorted array `{type, config}`; `type` ∈ {`create_or_move_lead`,`send_whatsapp_message`,`add_tag`,`assign_owner`,`call_webhook`} (validated by Zod in the API, not by constraint) |
| `is_active` | boolean **default false** — rule is born paused |
| `last_run_at`, `run_count` | cheap observability |
| `created_by_user_id`, `created_at`, `updated_at` | default |

### `automation_rule_runs` — 1 line per rule execution
| Column | Type/note |
|---|---|
| `id`, `organization_id` | default |
| `rule_id` | fk `automation_rules` on delete cascade |
| `event_id` | fk `event_log` null (set null on delete) |
| `status` | text check `'success'|'partial'|'failed'` |
| `actions_result` | jsonb — by action: `{type, status, error?, detail?}`; p/ `call_webhook` includes `response_status` and truncated body |
| `error` | text null (error outside of actions, e.g. malformed condition) |
| `created_at` | timestamptz |

No separate deliveries table: the outbound result lives in `actions_result`. Manual resubmission (UI) re-executes only the `call_webhook` action of the run and writes a new run.

**Inbound log**: reuse existing `webhook_events_log` with `provider = 'lead_capture'` (idempotence + UI feed). Nothing new.

## 5. Inbound endpoint

`POST /api/v1/webhooks/in/[token]` (public route, without cookie/bearer):

1. Resolve `webhook_sources` by `path_token` (trusted `organization_id` source — **never body**). Nonexistent token or inactive source → `404` generic (does not leak existence).
2. Rate limit: `checkRateLimit('webhook_in:'+token, 60, 60)` — existing lib (`lib/ai/dispatcher/rate-limit.ts`), with in-memory fallback when Upstash missing (VPS).
3. Parse by content-type: JSON or form-urlencoded → flat object.
4. HMAC: if the source has `secret`, validates `X-Deskcomm-Signature` (SHA-256, `crypto.timingSafeEqual`); invalid → audit + `401`.
5. Logs to `webhook_events_log` (raw body, headers, valid_signature).
6. Applies `field_map` → normalizes phone to E.164 → creates lead via existing `createLeadHandler` with `ctx.actor` type `webhook_source` (`source='webhook'`, `source_metadata` with source token + UTMs + extra payload). `lead.created` is issued by the handler itself.
7. Response: JSON `ok()` with `{lead_id}`; if request came from form (`Accept: text/html` or content-type form) and the source has `redirect_to` → `303` there.
8. `audit()` with new action `webhook.lead_received`.

Invalid payload (without any mappable fields) → `400` `fail()` default. Duplicate (even external_id if provided) → `200` idempotent.

## 6. Generic cron drain

`app/api/v1/cron/event-log-drain/route.ts` (protected by `CRON_SECRET`, default for existing crons):

- Batch: `status='pending' and next_attempt_at <= now()` (limit ~50), dial `processing`, call `dispatchEvent(row)` from existing dispatcher.
- Success → `done` (+`consumed_by`). Failure → `attempts+1`, exponential backoff at `next_attempt_at`, `dead` after 5 attempts with `last_error`.
- Does not collide with existing specific crons (`agent-dispatcher` etc.): the drain only dispatches event_types that have a registered handler and not yet consumed (`consumed_by`), a behavior already implemented in `dispatchEvent`.
- **Self-host**: kit HostGator adds crontab `* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP_URL/api/v1/cron/event-log-drain` (documented in kit install/update). Vercel: entry in crons.

## 7. Rules engine (handler `automation-rules`)

Registered at `lib/event-log/register-handlers.ts`; `events`: the 4 triggers. By event:

1. Loads `automation_rules` tenant assets with equal `trigger_event` (admin client, `organization_id` manual filter — service-role doctrine).
2. **Anti-loop**: if `event.metadata.caused_by_rule` present, skip (depth 1 in v1; documented ceiling — rule→rule chains are for v2).
3. Evaluates conditions: field resolution by path with points on the event payload (`lead.custom_fields.utm_source`); `eq`/`neq` with coercion to string, `contains` to string and array (tags). Condition referencing missing field = false (not error).
4. Executes actions **in order**; error in an action registers at `actions_result` and **continues** the others (final status `partial`). Every emission caused by action carries `metadata.caused_by_rule = rule_id`.
5. Write `automation_rule_runs`, update `last_run_at`/`run_count`.

**Emissions to be guaranteed in existing flows** (specific addition of `emit_event`, without refactoring):
- `lead.stage_changed` — in the lead handler update when `stage_id` changes (payload: lead + from_stage + to_stage).
- `message.received` — on ingestion WAHA (`lib/waha/ingest.ts`), only contact inbound (not group, not fromMe).
- `lead.tag_added` / `contact.tag_added` — in the update handlers when `tags` gets a new item (payload includes `added_tags`).

## 8. Actions

Executors on `lib/automation/actions/` (one file per action, common interface `execute(ctx, config, eventPayload) → ActionResult`):

- **`create_or_move_lead`** — config `{pipeline_id, stage_id}`. If the event already references a lead, move (reuse update handler, recalculate `position_in_stage`); otherwise, create it via `createLeadHandler` from the event contact.
- **`add_tag`** — config `{tags: string[]}`; idempotent merge into the event lead/contact.
- **`assign_owner`** — config `{user_id}`; validates membership in the tenant. Round-robin is for v2. *(Update, #2041: rotation exists — config `{ modo: "rodizio", fila: [{ user_id, pausado }] }`, chosen by `fn_automation_rodizio_atribuir`, migration 0692; map at `docs/architecture/attendants-round-robin.architecture.json`.)*
- **`call_webhook`** — config `{url, secret?}`. POST JSON, envelope `{event, occurred_at, data}` (without `organization_id` in the body outside), header `X-Deskcomm-Signature` (HMAC SHA-256 in the body with the secret, if any) + `X-Deskcomm-Event`. Timeout 10s. 3 attempts with short backoff (1s/5s) within the worker; final failure → run `partial`/`failed` visible in UI with "Resubmit". Validated URL: https required in production, private IPs/loopback blocking (anti-SSRF).
- **`send_whatsapp_message`** — config `{channel_session_id, template}` with variables `{{nome}}`, `{{lead.campo}}`, `{{custom_fields.x}}`. New service `lib/automation/start-conversation.ts`: E.164 phone contact upsert → create/find `conversation` (contact + session) → send via existing production path (`sendMessageHandler`). Contact `is_blocked` (STOP) → action skipped with no-run reason.

### Throttle anti-ban (new — currently non-existent in the repo)
Aplicado ao envio automatizado (`send_whatsapp_message`):
- Respects `channel_sessions.daily_message_limit` (existing column) via day count in `channel_session_warmup`.
- Window 7am-10pm (server time; configurable in action config in v2).
- Space ≥1.2s + jitter ≤800ms between automated sends per session within the same drain batch.
- **Outside the window/limit: does not fail or lose** — the event returns to `pending` with `next_attempt_at` = next valid window (the `event_log` is the queue; no new scheduler).

## 9. UI — `/app/webhooks`

**Sidebar**: "Webhooks" item (`WebhooksLogo` of Phosphor) in `NAV_ITEMS` (`components/shell/Sidebar.tsx`), visible to `manager+` (existing gate pattern by `usePermission`). Locked design system (Sage + Atkinson Hyperlegible + Phosphor + airbrushed aesthetics).

**Tab 1 — Receive data** (sources):
- Empty-state didactic: "Connect your landing page in 2 minutes" with 3 steps.
- Create source = modal (name + destination pipeline/stage) → source screen with: full URL (from `APP_URL`) with copy; snippet `<form>` HTML ready; example `curl` JSON; instructions per scenario (WordPress/Elementor, own form, Zapier/n8n).
- Button **"Send test lead"** — real POST on the URL itself, shows the created lead (closes the trust loop).
- Feed of latest receipts (from `webhook_events_log`) with green/red status.

**Tab 2 — Automations** (rules):
- Builder in natural language, 3 vertical blocks: **WHEN** (dropdown 4 triggers) → **IF** (field/operator/value lines, optional) → **THEN** (ordered actions, mini-form per action).
- Rule is born **paused**; switch activates after review.

**Tab 3 — Activity**:
- Timeline of `automation_rule_runs` + receipts: "Rule X ran for lead João — ✓ moved, ✓ message sent, ✗ external webhook failed (500) [Resend]".

**Management API** (`/api/v1/webhook-sources`, `/api/v1/automation-rules`, `/api/v1/automation-rules/[id]/runs`): standard CRUD with `requireRole('manager')`, Zod on every input, `ok()`/`fail()`, audit on every mutation (new actions: `webhook.source_created/updated/deleted`, `automation.rule_created/updated/deleted/toggled`, `webhook.lead_received`, `automation.rule_executed` — the latter only on failure, to not inflate audit).

## 10. Security (summary)

- RLS in the 3 new tables; Mandatory 2-tenant isolation test (CI gate).
- `organization_id` of the inbound resolved only by `path_token`; handlers with admin client filter org manually.
- Rate limit on inbound (in-memory fallback); Optional inbound and outbound HMAC; `timingSafeEqual` always.
- Anti-SSRF on `call_webhook` (https in prod, private IP/loopback/link-local blocking).
- `secret` of source shown once and stored as hash? **No** — you need plaintext to validate inbound HMAC and sign outbound; stored in a common column (same approach as `channel_sessions.webhook_secret_encrypted`: if encrypted, via existing `fn_encrypt_oauth`/`fn_decrypt_oauth` — decision: encrypt with existing RPCs, low cost).
- Regra nasce pausada; MFA/roles inalterados.

## 11. Tests

- **Invariants** (`tests/invariants/`): RLS isolation of the 3 tables; source token from tenant A does not create lead in tenant B; anti-loop (event `caused_by_rule` does not reprocess); throttle postpones (`next_attempt_at` future) instead of losing/failing.
- **Unit** (Vitest): condition evaluator (eq/neq/contains, missing field, nested path); `field_map` with dirty payloads (form-urlencoded, field aliases, BR phone in various formats → E.164); variable template; anti-SSRF validator.
- **E2E** (Playwright): create source in the UI → POST in the webhook → lead in Kanban → rule (paused→active) runs in the drain → green run in the Activity tab; "test lead" button.

## 12. Out of scope v1 (explicit)

Embeddable hosted form; condition builder with OR/groups; round-robin assignment; rule→rule chains (depth >1); configurable outbound retry; sending window configurable per rule; triggers beyond the 4; dedicated persistent outbound queue.

## 13. Schema deliverables (open-source doctrine)

Migration `<timestamp-da-implementação>_0038_webhooks_automation.sql` (timestamp `YYYYMMDDHHMMSS` generated on the day; idempotent, pure psql) + idempotent appendix at the end of `supabase/baseline.sql` (blocks labeled `-- ---- webhooks/automation (migration 0038) ----`, with grants in the file pattern) + line in `supabase/migrations/MANIFEST.md` + regenerate `lib/database.types.ts` + drain crontab documented in kit HostGator.
