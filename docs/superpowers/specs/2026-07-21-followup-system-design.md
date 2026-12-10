# Spec — Intelligent Follow-up System (flows + queue + selector on the agent)

> Approved by Rafael on 2026-07-21. Input: `docs/research/followup-reference-mining.md` (mining odysseus/hermes/openclaw/tomikcrm).
> Status: Ready for implementation plan.
>
> **Historical snapshot.** The status and body below records the approved drawing
> on 2026-07-21 and should not be read as the current operational state. The
> implemented presence, silence protection and recovery add-ons
> linked/revised are in
> `docs/architecture/bridge-appointment-followup.md`; selection, identity,
> conflicts and synchronization limits Google are in
> `docs/architecture/calendar-google-sync.architecture.json`.

## 1. Objective

Follow-up is where the sale happens (2nd, 3rd, 4th contact). v1 (TomikCRM) failed in two ways: follow-up due to robotic silence (fixed timing, template) and follow-up due to fragile demand over long deadlines (orphaned jobs, ignored 24-hour window, stuck states). v2 on Deskcomm delivers:

1. **Visual follow-up flow builder** (n8n style) with AI-first nodes.
2. **Follow-up queue** (UI) with context for each schedule.
3. **Flow selector in the AI agent** + handoff policy.
4. Single durable engine on top of existing agent harness primitives.

**Non-objectives (MVP):** sub-flows, A/B split, webhooks like us, official WhatsApp template editor (HSM), multi-channel beyond WhatsApp.

## 2. Architectural thesis

**ONE graph, ONE enrollment, ONE clock.** Silence, demand ("call me in X days") and campaign are triggers of the same engine — never parallel engines (Tomik's anti-root pattern). The engine promotes the only robust v1 default (inline state + `next_eval_at` absolute + polling by cron) and fixes the 3 root causes:

| Root Cause v1 | Structural rule v2 |
|---|---|
| 24-hour window ignored in scheduling → infinite retry | Validation in **publish**: wait that can exceed 24 hours requires declared fallback; retry with ceiling + dead-letter + inbox |
| AI Classifies at time zero | Grace period built into node (response OR timeout) |
| Pause due to handoff without resumption | Every paused state has a resume consumer via `event_log` |

Harness reuse (migration 0050): `job_queue` (kind `followup_turn`), `cron_jobs`, `runAgentTurn` + before-send guardrails + pacing + `send_ledger`, tool `schedule_followup`, `agent_inbox_items`, flywheel.

## 3. Data model (migrations 0054+; baseline; MANIFEST)

Harness versioned default: `*_versions` append-only + `*_pointers`.

### `followup_flow_versions` (immutable)
- `id uuid pk`, `organization_id` (FK, RLS), `graph jsonb not null`, `created_by`, `created_at`.
- `graph` = `{ nodes: FlowNode[], edges: FlowEdge[] }`, validated by Zod **no publish** (see §6). Never free text.

### `followup_flow_pointers` (flow identity)
- `id uuid pk`, `organization_id`, `name text not null`, `status text check (draft|active|disabled)`,
- `active_version_id` FK → versions (null while draft),
- `draft_graph jsonb` (editable draft; publish validates and freezes in version),
- `handoff_policy text check (pause|cancel|allow) default 'pause'`,
- `trigger_config jsonb` (see §5 Trigger), timestamps.
- Unique `(organization_id, name)`.

### `followup_enrollments` (lead within the flow)
- `id`, `organization_id`, `pointer_id` FK, `version_id` FK (**pinned** — lead in flight remains in the version in which it entered),
- `contact_id` FK, `conversation_id` FK nullable,
- `current_node_id text` (node id in the graph),
- `status text check (active|waiting_reply|paused_handoff|completed|cancelled|dead)`,
- `next_eval_at timestamptz` (**the only clock**; null only in terminal/paused-with-consumer states),
- `attempts smallint default 0`, `max_attempts smallint default 5`, `last_error text` (no PII),
- `outcome text check (converted|replied|exhausted|opted_out|handoff|null)`, `cancel_reason text`,
- timestamps. Indexes: `(status, next_eval_at) where status in ('active','waiting_reply')` for the worker; **unique partial `(pointer_id, contact_id) where status in ('active','waiting_reply','paused_handoff')`** — 1 live enrollment per lead/flow.

### `followup_enrollment_events` (append-only)
- `id`, `organization_id`, `enrollment_id` FK, `node_id`, `event_type text`, `payload jsonb`, `idempotency_key text`, `created_at`.
- **Unique `(enrollment_id, idempotency_key)`** — action idempotence by constraint, not by SELECT.

### Agent connection ⇄ flow
- Agent Config (existing versioned agent structure) gets `followup: { flow_pointer_ids: uuid[], enabled: boolean }`. No new table.

RLS `tenant_isolation_*_all` via `fn_user_org_ids()` in all. Service role on workers filters `organization_id` manually.

## 4. Execution engine

**Worker step-per-tick** — cron route `app/api/v1/cron/followup-flow-worker` (auth by secret, same pattern as the others), tick 1/min:

1. Claim of expired enrollments with **`FOR UPDATE SKIP LOCKED`** (SQL function `fn_claim_due_enrollments(org?, limit)`), small batch (e.g.: 20).
2. Processes **one node per enrollment per tick**; persists `current_node_id` + `next_eval_at` in the same claim transaction.
3. Nodes that need LLM **do not call model in the worker**: enqueue `followup_turn` in `job_queue` with payload `{enrollment_id, node_id, purpose}`; the existing handler (`lib/agent-engine/agent/followup-turn.ts`) is extended to, at the end of the turn, report the result to enrollment (node advancement via event).
4. **Sending is at-most-once**: the event `action_sent` (with `idempotency_key = enrollment_id:node_id:attempt`) is recorded by constraint BEFORE the side-effect is confirmed as necessary; shift retry only before `executionStarted` (openclaw lesson). Sending goes 100% through the existing pipeline (before-send, anti-ban pacing, window 7am-10pm, STOP, `send_ledger`).
5. **Fail**: backoff `[30s, 1m, 5m, 15m, 1h]` indexed by `attempts`; sold out → `status='dead'` + `agent_inbox_items` (new kind `followup_dead`). Never infinite retry; never silence.
6. **Boot/tick repair** (in the tick itself): enrollment `active` with expired claim returns to the queue as an explicit failure (`attempts+1`); expired backlog triggers 1× and re-anchors (collapse, no burst).

**Reactive cancellation** (consumer from `event_log`, on the same tick as the worker):
- Inbound message from contact → enrollments `waiting_reply` from this contact advance along the response edge; flows with `cancel_on_reply` cancel (`outcome='replied'`).
- STOP/opt-out → cancels everything from the contact (`outcome='opted_out'`).
- Handoff human initiated → applies `handoff_policy` from pointer (`pause` → `paused_handoff`, no clock). **Handoff closed (closing event already issued on `event_log`) → resume**: `paused_handoff` returns to `active` with `next_eval_at = now() + grace` (grace configurable, default 30min). Orphan state is impossible by construction: `paused_handoff` only exists with active resume consumer.

**Timezone**: all wait/window in explicit IANA tz (inherits from channel/org); server-side conversions (date-fns-tz or Intl, never delegated to the model; never re-implemented by hand).

## 5. MVP nodes (contracts)

All with `id`, `type`, `label`, `position {x,y}`, `config` typed by Zod. Edges: `{source, target, condition: {type: 'always'|'class_match'|'cond_result', value?}, priority}`.

- **`trigger`** (1 per flow, mandatory). `trigger_config` in pointer: `{ kind: 'manual' | 'stage_change' | 'silence' | 'conversation_end', params }`. Silence: `{ threshold_minutes, segments? }` — replaces the silence engine as a separate system.
- **`wait`**: `{ mode: 'fixed', duration_ms }` (min 5min, max 90d) **or** `{ mode: 'smart', min_ms, max_ms, guidance? }`. The `smart` mode does not decide anything on its own: it reads the instant that the **time plan** of the enrollment (`followup_enrollments.timing_plan`, migration 0144) reserved for this node, and falls to `max_ms` when there is no readable plan for it (enrollment before the feature, flow without adaptive wait, `jsonb` corrupted). What decides is the **drive**: upon entering `trigger`, the engine queues `followup_turn` with purpose `plan_timing` taking ALL the graph's adaptive waits, and the AI proposes the intervals at once — pacing the sequence is the point; Deciding on each wait in isolation is not a plan. The bridge (`turn-bridge.ts`) **clamps** each proposal in `[min_ms, max_ms]` against the pinned graph, saves the original `proposto_ms` and a `motivo` in pt-br (this is what the screen shows to the operator), and records it. The clamp is redone in READING (`node-handlers.ts`), because "the node decides the interval" is only invariant if it applies where the number is used.
  - Previous design, **discarded**: one shift `decide_timing` per waiting node. It would create a third state in `resolveWaitPhase` — indistinguishable from "I just joined" and "the wait is over" —, it would cost N model calls per follow-up instead of one, and there would be no way to pace the sequence. The code existed without a living producer (the engine treated `smart` as a fixed `max_ms`) until 2026-08-10.
- **`condition`**: deterministic, without LLM. `{ checks: [{field, op, value}], combinator }` about enrollment lead/status/counters. Edges `cond_result: true|false`.
- **`ai_classify`**: `{ classes: string[], grace_timeout_ms (obrigatório, min 15min), target: 'last_reply'|'summary', hint? }`. Semantics: enter → `status='waiting_reply'`; classifies when (a) inbound arrives or (b) timeout expires (therefore implicit class `no_reply`). Edges `class_match` per class + `no_reply` + fallback `always` (required in publish). Classification via `followup_turn` purpose `classify` (structured output).
- **`action`**: `{ mode: 'ai_message', prompt_hint, fallback_template_id? } | { mode: 'template', template_id, template_values? }`. `template_values` tells where each variable (`{{1}}`, `{{2}}`…) of an approved model comes from — contact name or business field, resolved at the time of sending; variable without origin or empty skips the step with the reason (`lib/channels/meta/variaveis-do-fluxo.ts`). `ai_message` runs the complete `followup_turn` (with temporal re-entry block: "N days have passed, you promised X…"). If the 24-hour window is closed and without a fallback template → explicit failure of the node (goes to backoff/dead), **never** silent discard or eternal hold.
- **`end`**: `{ outcome: 'converted'|'exhausted'|'custom', note? }` — closes and saves outcome.

## 6. Publish (structural validation)

`POST /api/v1/ai/followup-flows/:id/publish` Zod wheel + graph rules; any violation = 422 with list of errors per node:
1. Exactly 1 `trigger`; every node reachable from it; every path ends in `end`.
2. `ai_classify`: every declared class has an edge; `no_reply` and fallback `always` present; `grace_timeout_ms >= 15min`.
3. **24h window rule**: `action` `ai_message` reachable after accumulated waiting ≥ 24h requires `fallback_template_id` (static analysis of the graph adding the `max` of the waits on the path).
4. Cycles allowed only if they contain `wait` ≥ 5min (anti-burst loop) and the flow has a ceiling `max_steps` (default 30) per enrollment.
5. Publish freezes `draft_graph` → new line at `followup_flow_versions` + points `active_version_id`. Rollback = point to previous version.

## 7. API (default `/api/v1`, ok/fail wrappers, audit log, Zod)

- `GET/POST /api/v1/ai/followup-flows` — list/create pointer (draft).
- `GET/PATCH /api/v1/ai/followup-flows/:id` — read/edit draft (`draft_graph`, name, policies).
- `POST .../publish`, `POST .../disable`, `POST .../rollback`.
- `GET /api/v1/ai/followups/queue` — unified queue: enrollments (+ node, next trigger, state, error) **and** promises `cron_jobs` from the tool `schedule_followup` (kind `at`, with reason/promise) — pagination cursor.
- `POST /api/v1/ai/followups/enrollments/:id/cancel` — manual cancellation (audit).
- Mutation → `api_audit_log`. RBAC: manager+ edits flows; agent sees queue.

## 8. UI (Sage design system; React Flow `@xyflow/react`)

Route `/app/ai/followups`, 2 tabs + integration in the agent editor:
1. **Flows**: list of pointers (status, version, in-flight leads) + full-screen builder: palette of 6 nodes, React Flow canvas, config panel per node (Zod-driven forms), inline publish validation (errors anchored to the node), handoff policy selector, save draft / publish / deactivate / rollback. Sage aesthetic (no raw shadcn/generic dark-node-editor).
2. **Queue**: unified table (contact, flow/promise, current node, next relative+absolute trigger, status with badge, reason/promise, error) with filters (flow, status, period) and cancel action. Optional post-MVP realtime; MVP = refresh by polling client-side.
3. **Selector on the agent** (`AgentEditor`): "Follow-up" section — toggle + multi-select of active flows; persists at `followup` in the agent's versioned config. Dispatcher only initiates automatic trigger enrollment if the linked agent is published with the flow enabled.

## 9. Integrations

- **Tool `schedule_followup`** (demand): unchanged; promises appear in the queue (source `cron_jobs`). Post-MVP: option for the promise to enter a flow instead of a single shot.
- **Flywheel**: `end`/cancel write `outcome` to enrollment; existing job `flywheel` starts reading outcomes by flow/version → judge/distiller propose copy/cadence adjustment with human gate (existing proposals tab).
- **LGPD**: Contact anonymization cancels enrollments (`opted_out`) and leaves no PII in `last_error`/events.

## 10. Tests (Definition of Done)

1. Unit (Vitest, TDD): each node type (forward, edges, smart wait clamp, classify grace); publish validator (all rules §6); backoff/dead; claim SKIP LOCKED (competition with 2 simulated workers).
2. Durability: enrollment with `wait` of 30 days — simulate restart (new worker process) and advanced clock → triggers 1× without burst; expired claim becomes explicit failure.
3. RLS: 2-tenant isolation test on the 4 new tables (CI gate).
4. E2E (Playwright, visible execution protocol): create flow in builder → publish (see validation error and correct) → lead enters via trigger → wait expires (controlled clock) → message exits (WAHA mock/Core) → inbound response classifies and routes → queue shows each transition → handoff pauses and closes resumes. Screenshots as proof.
5. `typecheck`/`lint` zero; migrations + appendix in `baseline.sql` + MANIFEST; baseline validation in disposable Postgres (install fresh + update).

## 11. Risks and mitigation

- **React Flow bundle**: import only in the builder route (dynamic import), measure with build-and-size.
- **Static analysis of the 24h rule** (§6.3) in cycle graphs: use the sum of `max` on the shortest path to `action`; cycles count 1 iteration (conservative; documented in the UI).
- **Extension of `followup-turn.ts`**: changes to ported harness code — minimal changes, behind a new purpose in the payload, covered by existing + new tests.
