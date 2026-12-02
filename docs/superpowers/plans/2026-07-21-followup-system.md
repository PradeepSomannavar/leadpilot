# Intelligent Follow-up System — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **RAFAEL'S PROTOCOL (non-negotiable):** each wave ends with VISIBLE PROOF (real test output, real curl, screenshot Playwright) + update and commit from `HANDOFF.md`. No wave advances without the acceptance criteria of the previous one being proven. Front measurements by tool, never by eye.

**Goal:** Single follow-up engine (versioned graph + enrollment + single clock) with visual builder React Flow, UI queue and agent selector — spec at `docs/superpowers/specs/2026-07-21-followup-system-design.md`.

**Architecture:** 4 new tables in the harness pattern `*_versions`/`*_pointers`; worker step-per-tick with `FOR UPDATE SKIP LOCKED` in cron route; AI nodes delegate to `job_queue` (`followup_turn`); 100% shipping via existing anti-ban pipeline.

**Tech Stack:** Next.js 16 App Router, strict TS, Supabase/Postgres + RLS, Zod, Vitest (+ vitest.db for testing with real Postgres), Playwright, `@xyflow/react` (new dep, only in the builder).

## Global Constraints

- Every schema change: migration `supabase/migrations/20260721TTTTTT_00NN_<slug>.sql` (next NNNN: **0054**) + idempotent appendage in `supabase/baseline.sql` + line in `MANIFEST.md`.
- `organization_id` + RLS `tenant_isolation_<tabela>_all` via `fn_user_org_ids()` in every new table; workers with admin client filter org manually.
- API: wrappers `ok()`/`fail()` from `lib/api/wrappers.ts` (**no** double nesting `ok({data:...})`), Zod on all input, audit on every mutation, `X-Request-Id`.
- Cron route: auth Bearer `INTERNAL_CRON_SECRET|INTERNAL_SECRET` fail-closed (defaults to `app/api/v1/cron/routing-worker/route.ts`).
- Without `console.log`; no enum Postgres (text + CHECK); money N/A; ISO-8601 UTC timestamps; tz IANA explicit on every wait.
- PII never in `last_error`/logs.
- Design system Sage (tokens in `app/design/lib/`), no raw shadcn.
- Atomic commits per task: `feat(followup): <slug> [onda N]`.

## Execution environment

- Worktree: `.claude/worktrees/followup`, branch `feat/followup-flows` (base `feat/operacao-visivel` — contains spec+mining). Copy `.env.local` and `.e2e-creds.json` from the main checkout.
- DB-real tests: `vitest.db.config.ts` runs against Postgres 17 `baseline.sql` ephemeral (`npm run test:invariants`) — use for SKIP LOCKED/RLS/durability.
- E2E: `npm run test:e2e` (Playwright, `tests/e2e/`, helpers at `tests/e2e/utils`, creds at `scripts/seed-e2e-credentials.ts`).
- Progress ledger: `.superpowers/sdd/progress.md` + **`HANDOFF.md` at root** (commit with each update).

---

## Wave 0 — Setup (without product code)

### Task 0.1: Worktree + branch + HANDOFF

**Files:** Create: `HANDOFF.md` (root, new content); Move: current `HANDOFF.md` → `docs/superpowers/handoffs/2026-07-17-webhooks.md`.

- [ ] `git mv HANDOFF.md docs/superpowers/handoffs/2026-07-17-webhooks.md` in the current branch; commit `chore: arquiva handoff de webhooks`.
- [ ] `git worktree add .claude/worktrees/followup -b feat/followup-flows` (current HEAD base).
- [ ] Copy `.env.local` and `.e2e-creds.json` to the worktree.
- [ ] Write `HANDOFF.md` new (template in Wave 0 of HANDOFF — already created with this plan) and commit.
- [ ] **Proof:** `git worktree list` shows the worktree; `cat HANDOFF.md | head -5` in worktree.

### Task 0.2: Canvas dependency

- [ ] `npm install @xyflow/react` in worktree (check installed version and register with HANDOFF).
- [ ] `npm run typecheck` clean. Commit `chore(followup): add @xyflow/react`.

---

## Wave 1 — Schema (migration 0054) + RLS

**Wave acceptance criteria:** (1) the 4 tables exist in the ephemeral Postgres built from the baseline (install fresh AND update re-applied); (2) isolation test 2-tenants passes all 4 tables; (3) unique partial prevents 2nd live enrollment of the same lead/flow; (4) unique `(enrollment_id, idempotency_key)` prevents duplicate event. Proof: output from `npm run test:invariants` + psql `\dt`.

### Task 1.1: Migration 0054

**Files:** Create: `supabase/migrations/20260721120000_0054_followup_flows.sql`; Modify: `supabase/baseline.sql` (appendix), `supabase/migrations/MANIFEST.md`.

Full migration content (idempotent, pure psql, without BEGIN/COMMIT):

```sql
-- 0054 — Sistema de follow-up: fluxos versionados + enrollments (spec 2026-07-21)

create table if not exists followup_flow_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  graph jsonb not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists followup_flow_pointers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  status text not null default 'draft' check (status in ('draft','active','disabled')),
  active_version_id uuid references followup_flow_versions(id),
  draft_graph jsonb,
  handoff_policy text not null default 'pause' check (handoff_policy in ('pause','cancel','allow')),
  trigger_config jsonb not null default '{"kind":"manual"}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name)
);

create table if not exists followup_enrollments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  pointer_id uuid not null references followup_flow_pointers(id) on delete cascade,
  version_id uuid not null references followup_flow_versions(id),
  contact_id uuid not null references contacts(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete set null,
  current_node_id text not null,
  status text not null default 'active'
    check (status in ('active','waiting_reply','paused_handoff','completed','cancelled','dead')),
  next_eval_at timestamptz,
  claimed_until timestamptz,
  attempts smallint not null default 0,
  max_attempts smallint not null default 5,
  last_error text,
  steps_taken smallint not null default 0,
  outcome text check (outcome in ('converted','replied','exhausted','opted_out','handoff')),
  cancel_reason text,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  -- estados com relógio TÊM next_eval_at; pausados/terminais NÃO — coerência no schema
  check (
    (status in ('active','waiting_reply') and next_eval_at is not null)
    or (status in ('paused_handoff','completed','cancelled','dead'))
  )
);

create index if not exists idx_followup_enrollments_due
  on followup_enrollments (next_eval_at)
  where status in ('active','waiting_reply');

create unique index if not exists idx_followup_enrollments_one_live
  on followup_enrollments (pointer_id, contact_id)
  where status in ('active','waiting_reply','paused_handoff');

create index if not exists idx_followup_enrollments_contact
  on followup_enrollments (organization_id, contact_id);

create table if not exists followup_enrollment_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  enrollment_id uuid not null references followup_enrollments(id) on delete cascade,
  node_id text,
  event_type text not null,
  payload jsonb not null default '{}',
  idempotency_key text,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_followup_events_idem
  on followup_enrollment_events (enrollment_id, idempotency_key)
  where idempotency_key is not null;

-- RLS (padrão fn_user_org_ids)
alter table followup_flow_versions enable row level security;
alter table followup_flow_pointers enable row level security;
alter table followup_enrollments enable row level security;
alter table followup_enrollment_events enable row level security;

do $$ begin
  create policy tenant_isolation_followup_flow_versions_all on followup_flow_versions
    for all using (organization_id in (select fn_user_org_ids()))
    with check (organization_id in (select fn_user_org_ids()));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy tenant_isolation_followup_flow_pointers_all on followup_flow_pointers
    for all using (organization_id in (select fn_user_org_ids()))
    with check (organization_id in (select fn_user_org_ids()));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy tenant_isolation_followup_enrollments_all on followup_enrollments
    for all using (organization_id in (select fn_user_org_ids()))
    with check (organization_id in (select fn_user_org_ids()));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy tenant_isolation_followup_enrollment_events_all on followup_enrollment_events
    for all using (organization_id in (select fn_user_org_ids()))
    with check (organization_id in (select fn_user_org_ids()));
exception when duplicate_object then null; end $$;

-- Claim atômico do worker (SKIP LOCKED) — service role only
create or replace function fn_claim_due_followup_enrollments(p_limit int, p_lease_seconds int)
returns setof followup_enrollments
language sql
security definer
set search_path = public
as $$
  update followup_enrollments e
  set claimed_until = now() + make_interval(secs => p_lease_seconds),
      updated_at = now()
  where e.id in (
    select id from followup_enrollments
    where status in ('active','waiting_reply')
      and next_eval_at <= now()
      and (claimed_until is null or claimed_until < now())
    order by next_eval_at
    limit p_limit
    for update skip locked
  )
  returning e.*;
$$;
revoke all on function fn_claim_due_followup_enrollments(int, int) from public, anon, authenticated;
```

- [ ] Write the above file; add the SAME content as appendix `-- ---- followup flows (migration 0054) ----` at the end of `supabase/baseline.sql`; line in MANIFEST.
- [ ] Apply to the dev database (`supabase db push` or MCP `apply_migration`); regenerate `lib/database.types.ts`.
- [ ] **Proof:** ephemeral psql — `docker run` pgvector:pg17, apply baseline with `ON_ERROR_STOP=1` (fresh) and reapply without the flag (update); `\dt followup*` lists the 4 tables in both runs.
- [ ] Commit `feat(followup): migration 0054 — flow versions/pointers/enrollments/events [onda 1]`.

### Task 1.2: DB invariant tests (RLS + uniques + claim)

**Files:** Create: `tests/db/followup-schema.test.ts` (default of existing `vitest.db` tests — see `tests/db/` for setup helper).

Cases (all running on ephemeral Postgres):
- [ ] `rls: org A não lê pointers/enrollments/events/versions da org B` (2 seeded tenants, client with JWT of A query, expects 0 rows).
- [ ] `unique: segundo enrollment vivo do mesmo (pointer, contact) → 23505`; after `status='completed'` of the 1st, the 2nd inserts ok.
- [ ] `unique: evento com mesmo (enrollment_id, idempotency_key) → 23505`.
- [ ] `check: enrollment active sem next_eval_at → 23514`.
- [ ] `claim: fn_claim_due_followup_enrollments com 2 conexões concorrentes não retorna o mesmo id nas duas` (seed 5 due, each connection requires limit 5, union = 5 without intersection).
- [ ] **Proof:** `npm run test:invariants -- followup-schema` green; paste output in the HANDOFF.
- [ ] Commit.

---

## Wave 2 — Graph: Zod schema + publish validator (pure lib, TDD)

**Acceptance criteria:** validator accepts valid fixture with 6 nodes and rejects, with error anchored per node, each of the violations: no trigger, unreachable node, path without end, class without edge, classify without `no_reply`/`always`, grace < 15min, action ai_message post-24h without fallback, cycle without wait ≥ 5min, wait outside [5min, 90d]. Proof: `npm run test:unit -- flow-graph` green with ~12 cases.

### Task 2.1: Tipos + Zod do grafo

**Files:** Create: `lib/followup/graph-schema.ts`; Test: `lib/followup/graph-schema.test.ts`.

**Produces (contract for all subsequent waves):**

```ts
export const NODE_TYPES = ['trigger','wait','condition','ai_classify','action','end'] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export const waitConfigSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('fixed'), duration_ms: z.number().int().min(300_000).max(7_776_000_000) }),
  z.strictObject({ mode: z.literal('smart'), min_ms: z.number().int().min(300_000), max_ms: z.number().int().max(7_776_000_000), guidance: z.string().max(500).optional() }).refine(c => c.min_ms <= c.max_ms),
]);
export const aiClassifyConfigSchema = z.strictObject({
  classes: z.array(z.string().min(1).max(40)).min(1).max(8),
  grace_timeout_ms: z.number().int().min(900_000),
  target: z.enum(['last_reply','summary']).default('last_reply'),
  hint: z.string().max(500).optional(),
});
export const actionConfigSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('ai_message'), prompt_hint: z.string().min(1).max(1000), fallback_template_id: z.string().uuid().optional() }),
  z.strictObject({ mode: z.literal('template'), template_id: z.string().uuid() }),
]);
export const conditionConfigSchema = z.strictObject({
  combinator: z.enum(['and','or']).default('and'),
  checks: z.array(z.strictObject({ field: z.enum(['lead_stage','tag','steps_taken','last_outcome']), op: z.enum(['eq','neq','gte','lte','contains']), value: z.union([z.string(), z.number()]) })).min(1).max(10),
});
export const endConfigSchema = z.strictObject({ outcome: z.enum(['converted','exhausted','custom']), note: z.string().max(200).optional() });

export const flowNodeSchema = /* discriminatedUnion por type com {id, type, label, position:{x,y}, config} */;
export const flowEdgeSchema = z.strictObject({
  id: z.string(), source: z.string(), target: z.string(), priority: z.number().int().default(0),
  condition: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('always') }),
    z.strictObject({ type: z.literal('class_match'), value: z.string() }),   // inclui 'no_reply'
    z.strictObject({ type: z.literal('cond_result'), value: z.boolean() }),
  ]),
});
export const flowGraphSchema = z.strictObject({ nodes: z.array(flowNodeSchema).min(2).max(60), edges: z.array(flowEdgeSchema).max(120) });
export type FlowGraph = z.infer<typeof flowGraphSchema>;
```

- [ ] TDD: test each invalid config (extra key → reject by strict; duration < 5min; empty classes; grace < 15min) → implement → green → commit.

### Task 2.2: Validador estrutural de publish

**Files:** Create: `lib/followup/validate-publish.ts`; Test: `lib/followup/validate-publish.test.ts`.

**Produces:** `validateFlowForPublish(graph: FlowGraph): { ok: true } | { ok: false; errors: { node_id: string | null; code: string; message: string }[] }` with codes: `no_trigger|multiple_triggers|unreachable_node|no_end_path|missing_class_edge|missing_no_reply_edge|missing_always_fallback|grace_too_short|long_wait_needs_template|cycle_without_wait|max_steps_exceeded`.

Rules (from spec §6): BFS reachability from the trigger; DFS from path to end; sum of `max` of the waits on the path to each `action` `ai_message` (≥24h ⇒ requires `fallback_template_id`; cycles count 1 iteration); cycle detection without `wait ≥ 5min`.

- [ ] TDD per rule (1 minimum fixture per code, +1 valid fixture complete with 6 nodes) → implement → green → commit.

---

## Onda 3 — API de fluxos (CRUD + publish/disable/rollback)

**Acceptance criteria (curl, test org):** `POST /followup-flows` creates draft → `PATCH` saves `draft_graph` → `POST :id/publish` of invalid graph returns **422 with errors per node** → publish of valid graph returns 200, creates version, pointer `active` → `POST :id/rollback` returns version → `POST :id/disable` deactivates. Every mutation generates a line in `api_audit_log`. Proof: transcript curl + `select action from api_audit_log order by created_at desc limit 6`.

### Task 3.1: Routes

**Files:** Create: `app/api/v1/ai/followup-flows/route.ts` (GET list/POST creates), `app/api/v1/ai/followup-flows/[id]/route.ts` (GET/PATCH), `app/api/v1/ai/followup-flows/[id]/publish/route.ts`, `.../disable/route.ts`, `.../rollback/route.ts`; Test: `tests/api/followup-flows.test.ts` (default of existing route tests).

**Interfaces:** Consumes `validateFlowForPublish` (Task 2.2), `requireAuth` from `lib/auth/server.ts` (manager+ for mutation), `ok/fail`, `audit`. Publish: transaction — insert at `followup_flow_versions` with `draft_graph` validated + pointer update (`active_version_id`, `status='active'`).

- [ ] TDD route by route (draft CRUD → invalid publish 422 → valid publish → rollback → disable) → green → commit by route or by cohesive pair.
- [ ] **Visible proof:** real curl sequence against local `npm run dev` pasted into HANDOFF.

---

## Wave 4 — Engine: worker + deterministic nodes (wait fixed / condition / end)

**Acceptance criteria:** with a published flow `trigger → wait(fixed 5min) → condition → end`, an enrollment seeded with `next_eval_at=now()` advances 1 node per tick: tick 1 processes trigger→wait (schedule `next_eval_at=+5min`); manipulating the clock (SQL update from `next_eval_at`), tick 2 evaluates condition and routes to the correct edge; tick 3 completes with outcome. Each transition becomes an event in `followup_enrollment_events`. **Durability:** enrollment with 30-day wait: restarting the process (new `npm run dev`) loses nothing; defeated fires 1× (no burst). **Failed:** node throwing error → backoff `[30s,1m,5m,15m,1h]` by `attempts`; 6th failure → `status='dead'` + item in `agent_inbox_items` kind `followup_dead`. Proof: outputs vitest.db + tick curl transcript + event selects.

### Task 4.1: Engine core

**Files:** Create: `lib/followup/engine.ts`, `lib/followup/node-handlers.ts`; Test: `lib/followup/engine.test.ts` (unit, pure handlers) + `tests/db/followup-engine.test.ts` (tick versus ephemeral Postgres).

**Produces:**

```ts
// engine.ts
export interface TickDeps { db: AdminClient; clock: () => Date; enqueueJob: (job: FollowupJobRequest) => Promise<void>; }
export interface TickSummary { claimed: number; advanced: number; scheduled: number; failed: number; dead: number; }
export async function runFollowupTick(deps: TickDeps, opts?: { limit?: number }): Promise<TickSummary>;

// node-handlers.ts — puros, testáveis sem DB
export type NodeResult =
  | { kind: 'advance'; next_node_id: string; next_eval_at: Date }
  | { kind: 'wait'; next_eval_at: Date }                       // permanece no nó
  | { kind: 'enqueue_turn'; purpose: 'send_message'|'classify'|'decide_timing'; wake_status: 'active'|'waiting_reply' }
  | { kind: 'complete'; outcome: EnrollmentOutcome }
  | { kind: 'fail'; error: string };
export function processNode(input: { node: FlowNode; edges: FlowEdge[]; enrollment: EnrollmentRow; lead: LeadFacts; clock: () => Date }): NodeResult;
export const BACKOFF_MS = [30_000, 60_000, 300_000, 900_000, 3_600_000] as const;
export function selectEdge(edges: FlowEdge[], from: string, match: EdgeMatch): FlowEdge | null; // priority desc, always como fallback
```

Tick semantics: claim via `fn_claim_due_followup_enrollments(limit, lease=120s)` → for each row: load pinned graph (`version_id`), lead facts, `processNode`; persists transition + event (`idempotency_key = `${node_id}:${steps_taken}``) in the same transaction; `steps_taken+1`; `steps_taken > 30` ⇒ definitive fail `max_steps`. Error → `attempts+1`, `next_eval_at = now + BACKOFF_MS[attempts-1]`; `attempts > max_attempts` ⇒ `dead` + inbox item.

- [ ] TDD for pure handlers (fixed wait schedules; condition evaluates each op; end completes; selectEdge by priority/fallback) → green.
- [ ] TDD tick DB-real (advance 1 node/tick; idempotent event; backoff; dead+inbox) → green.
- [ ] Commit by test+impl pair.

### Task 4.2: Cron route + enrollment via manual trigger

**Files:** Create: `app/api/v1/cron/followup-flow-worker/route.ts` (clone of the routing-worker pattern, calls `runFollowupTick`), `app/api/v1/ai/followups/enrollments/route.ts` (POST creates manual enrollment: validates active pointer, contact, respects unique; GET N/A here).

- [ ] Implement + fail-closed auth test (without secret → 403) + tick smoke via curl.
- [ ] **Visible proof:** curl transcript of the complete acceptance criteria scenario (create flow → publish → enroll → 3 ticks with manipulated clock → events) in HANDOFF.
- [ ] Commit.

---

## Wave 5 — AI nodes (action / ai_classify / wait smart) via job_queue

**Acceptance criteria:** (1) enrollment on node `action ai_message` enqueues `followup_turn` with payload `{followup_enrollment_id, node_id, purpose:'send_message', prompt_hint}` and waits; completion of the turn (simulated in test with the real handler and fake LLM) records event `action_sent` (idempotent) and the worker moves forward; (2) `ai_classify` enrolls `waiting_reply` with `next_eval_at = now + grace_timeout_ms`; timeout wins without inbound ⇒ class `no_reply`; (3) `wait smart` receives a proposal from the AI and **clamps** on `[min_ms, max_ms]` (test with a proposal outside both sides); (4) 24h window closed + no template ⇒ explicit node failure (backoff), NEVER infinite hold. Proof: vitest + vitest.db green; transcript of a real shift with adapted `scripts/smoke-llm.ts` OR documented fake LLM.

### Task 5.1: Ponte engine ⇄ job_queue

**Files:** Modify: `lib/agent-engine/agent/followup-turn.ts` (accept enrollment payload: new optional fields `followup_enrollment_id`, `followup_node_id`, `purpose`; when finished, record event on enrollment via injected callback — minimal change behind guard `if (payload.followup_enrollment_id)`); Create: `lib/followup/turn-bridge.ts` (constructs job payload; receives result and translates into `NodeResult`); Tests: expand `tests/db/followup-engine.test.ts` + bridge unit.

**Interfaces:** Consumes `processNode` returning `enqueue_turn`; produces `completeTurnForEnrollment(db, enrollmentId, result: { kind:'sent'|'classified'|'timing'; class?: string; proposed_at?: string })`.

- [ ] TDD: bridge unit (correct payload per purpose; decide_timing clamp; classify saves the class) → implementation → green.
- [ ] TDD DB: complete action cycle with fake → green shift. Commit.

### Task 5.2: Reatividade de resposta (inbound acorda classify)

**Files:** Create: `lib/followup/reactivity.ts` — consumer in the tick itself: searches for new `event_log` (cursor at `watchdog_cursors`, existing pattern) of inbound/STOP/handoff types; Modify: `lib/followup/engine.ts` (calls reactivity before claim).

Semantics: contact inbound with enrollment `waiting_reply` ⇒ `next_eval_at=now()` (classifies immediately with the response); with `cancel_on_reply` on trigger_config ⇒ cancel `outcome='replied'`. STOP ⇒ cancels everything from contact `opted_out`. Open handoff ⇒ pointer policy (`pause` ⇒ `paused_handoff`, `next_eval_at=null`). Handoff closed ⇒ `paused_handoff` → `active`, `next_eval_at = now + 30min`.

- [ ] TDD DB per scenario (4 cases above; in particular: **pause for handoff resumes when close event arrives** — the anti-Tomik) → green → commit.
- [ ] **Visible proof:** transcript SQL/curl in HANDOFF.

---

## Onda 6 — UI Builder (React Flow)

**Acceptance criteria (Playwright, `tests/e2e/followup-builder.spec.ts`):** logged in as manager: (1) `/app/ai/followups` → click "New flow" → name → screen opens; (2) drag from the palette: trigger + wait + action + end; connect edges; configure wait 10min and action with prompt_hint in the side panel; (3) click "Publish" with incomplete graph (no connected end) → errors appear anchored in the offending node; (4) fix → "Publish" → "Active" badge + toast; (5) reload page → graph persists identical (positions included); (6) "Rollback" disabled with 1 version. Screenshots of each step saved by Playwright. Bundle: builder route with dynamic import; `npm run build` + build-and-size without relevant regression (register delta in HANDOFF).

### Task 6.1: Page + flow list

**Files:** Create: `app/app/ai/followups/page.tsx` (server component: fetch pointers), `app/app/ai/followups/_components/FlowsList.tsx`, `app/app/ai/followups/_components/NewFlowDialog.tsx`; hooks `hooks/followup/useFollowupFlows.ts` (default `hooks/ai/useAgent.ts` + `apiClient`).

- [ ] Implement list (name, status badge, version, count of live enrollments — GET endpoint already exists) + creation. Sage Aesthetics.
- [ ] Playwright: case (1) of the criteria. Commit.

### Task 6.2: Builder Canvas

**Files:** Create: `app/app/ai/followups/[id]/page.tsx`, `_components/FlowBuilder.tsx` (React Flow with custom `nodeTypes`), `_components/nodes/{TriggerNode,WaitNode,ConditionNode,ClassifyNode,ActionNode,EndNode}.tsx`, `_components/NodeConfigPanel.tsx` (Zod-driven forms by type), `_components/PublishBar.tsx` (draft dirty state, save, publish, deactivate, rollback, handoff policy select).

**Interfaces:** graph React Flow ⇄ `FlowGraph` (Task 2.1) via mappers `toFlowGraph`/`fromFlowGraph` in `lib/followup/graph-mappers.ts` (Create; round-trip unit test). Save = `PATCH draft_graph`; Publish = `POST publish`, errors 422 mapped to `node_id` → red highlight + tooltip on node.

- [ ] Implement in increments with Playwright following: palette+drop → connections → config panel → save/reload → publish with error → publish ok.
- [ ] **Visible proof:** run entire spec headed once, screenshots in HANDOFF. Commit by increment.

### Task 6.3: Edge Condition Editor (unlocks ai_classify/condition)

**Reason:** 6.2 cut edge condition editing — every edge is born `always`. With no UI to change, a node `ai_classify` NEVER passes `validateFlowForPublish` (requires `class_match` per class + `no_reply` + fallback `always`), and a `condition` does not route `true`/`false`. The Wave 8 E2E journey publishes a flow with classify through the builder → **this is a Wave 8 prerequisite**, not backlog.

**Files:** Create: `app/app/ai/followups/[id]/_components/EdgeConfigPanel.tsx`; Modify: `_components/FlowCanvas.tsx` (onEdgeClick → select edge + open panel; render label on edge reflecting condition), `_components/FlowBuilder.tsx` (state of selected edge). `graph-mappers.ts` ALREADY preserves `condition` in the round-trip (proven in review 6.2) — no mapper changes.

**Interfaces:** the panel reads the edge node `source`: if `source.type==='ai_classify'` → condition options = `class_match` with value ∈ (node classes + `no_reply`) OR `always`; if `source.type==='condition'` → `cond_result` true|false OR `always`; otherwise → just `always`. Edit writes `edge.data.condition`; dirty-state marks the draft. Edge label shows the value (e.g. "positive", "no_reply", "yes/no", "always").

- [ ] TDD of the options mapper by type of source (unit) → UI → Playwright: flow trigger→classify(2 classes)→[2 actions]→end, edit the edges to `class_match`+`no_reply`+`always`, publish with SUCCESS (which previously gave `missing_class_edge`). Screenshot of the published classify flow.
- [ ] **Visible proof:** screenshot in HANDOFF of the classified branch published "Active".

---

## Wave 7 — Queue UI + selector on agent

**Acceptance criteria (Playwright `tests/e2e/followup-queue.spec.ts`):** (1) "Queue" tab lists real enrollment created via API in the test setup: contact, flow, current node, next trigger (relative + absolute), status badge; (2) filter by status/flow works; (3) "Cancel" button asks for confirmation and the enrollment disappears from the "assets" filter (and event `cancelled` exists via API); (4) promise created via `schedule_followup` (direct seed in `cron_jobs`) appears in the same queue with reason/promise; (5) in `AgentEditor`, "Follow-up" section: link published flow + save → GET from agent returns `followup.flow_pointer_ids` with id.

### Task 7.1: Endpoint queue + page

**Files:** Create: `app/api/v1/ai/followups/queue/route.ts` (GET: union enrollments + cron_jobs kind at/followup_turn, cursor, filters `status|pointer_id|q`), `app/app/ai/followups/_components/QueueTab.tsx`, `POST enrollments/[id]/cancel` route.

- [ ] TDD route (union format, cursor, filters) → UI → Playwright cases 1-4. Commit.

### Task 7.2: Selector on the agent

**Files:** Modify: `lib/ai/guardrails-schema.ts` or agent config schema (field `followup: { enabled: boolean; flow_pointer_ids: string[] }` — check where the versioned config validates, `lib/ai/agents/validation.ts`), `app/app/ai/agents/[id]/_components/AgentForm.tsx` (new section), dispatcher (`lib/ai/dispatcher/index.ts`): automatic triggers (silence/stage) only enroll if any published agent has the pointer enabled.

- [ ] TDD config validation → UI → Playwright case 5. Commit.

---

## Wave 8 — Automatic triggers + flywheel + E2E full journey

**Final acceptance criteria (the test that proves the system):** `tests/e2e/followup-journey.spec.ts` — single journey: create flow in the builder (trigger silence 1min for test, wait 1min, action ai_message with LLM fake/Core, classify with short grace, end) → publish → link to agent → simulate lead inbound (fixture WAHA existing) → silence wins (manual cron tick via request authenticated) → message goes out (check `messages` + in conversation UI) → simulate response → classify routes → queue showed each state along the way → end with outcome `replied`/`converted` → outcome visible. Turn `npm run typecheck && npm run lint && npm run test:unit && npm run test:invariants && npm run test:e2e` ALL green and paste into HANDOFF. Baseline validated fresh+update again.

### Task 8.1: Silence Trigger

**Files:** Modify: `lib/followup/reactivity.ts` (scans conversations without inbound there are `threshold_minutes` whose pointer with trigger silence is linked to active agent → creates enrollment respecting unique; incremental cursor). Test: vitest.db.

- [ ] TDD → impl → verde → commit.

### Task 8.2: Outcomes → flywheel

**Files:** Modify: existing job `flywheel` (aggregation by pointer/version of `followup_enrollments` outcomes) — minimal change: include counters in the material that judge/distiller already read. Test: aggregator unit.

- [ ] TDD → impl → verde → commit.

### Task 8.3: E2E journey + DoD

- [ ] Write and run `followup-journey.spec.ts`; screenshots.
- [ ] CLAUDE.md DoD Checklist item by item (audit, rate-limit where public, new env at `.env.example`+`lib/env.ts` if any, MANIFEST, baseline, no console.log).
- [ ] Update `docs/prd/05-prd-ai-rag-handoff.md` (or relevant PRD) with the new contract.
- [ ] HANDOFF final + commit.

---

## Self-review of the plan (done)

- Spec coverage: §3→Wave 1; §5-6→Wave 2; §7→Waves 3/7; §4→Waves 4/5/6 (reactivity in 5.2); §8→Waves 6/7; §9→Waves 7.2/8.2 (LGPD: cancel by anonymization enters STOP-like reactivity — covered in 5.2 with event `lgpd`); §10→distributed + 8.3.
- Consistent types across tasks (NodeResult/FlowGraph/TickDeps defined once, consumed by reference).
- No functional placeholders: load-bearing code (SQL, TS contracts) is inline; UI has contracts + criteria verifiable by Playwright.
