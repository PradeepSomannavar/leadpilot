# CRM Automation — Visual Flows — Tasks

**Design:** `.specs/features/crm-automacao-fluxos/design.md`
**Status:** Draft

---

## Execution Plan

### Phase 1: Compile (P1 backend)

```
T1 → T2 → T3
```

### Phase 2: Canvas P1 (UI)

```
T3 ──→ T4 ──→ T5 ──→ T6
```

### Phase 3: Graph in the database + traversal (P2)

```
T6 → T7 → T8 → T9 → T10 → T11
```

### Phase 4: Language + P2 E2E

```
T11 → T12 → T13
```

---

## Task Breakdown

### T1: Zod schema for the automation graph

**What:** Types + `validateAutomationGraph` for a linear DAG (1 trigger, sequential conditions, sequential actions, 1 end).
**Where:** `lib/automation/graph-schema.ts`, `lib/automation/graph-schema.test.ts`
**Depends on:** None
**Reuses:** `TRIGGER_EVENTS`, `actionSchema` in `lib/schemas/webhooks.ts`
**Requirement:** AUTOFLUXO-01, AUTOFLUXO-09

**Tools:** filesystem · Skill: DeskcommCRM

**Done when:**

- [ ] Export the `trigger | condition | action | end` node union
- [ ] Validator rejects 0/2 triggers, cycles, and action types outside the registry
- [ ] Gate: `pnpm exec vitest run lib/automation/graph-schema.test.ts`
- [ ] Test count: ≥8 tests (do not delete existing package tests)

**Tests:** unit
**Gate:** quick

**Commit:** `feat(automation): zod schema for flow graph`

---

### T2: compileLinear / decompileLinear

**What:** Pure graph ⇄ `{ trigger_event, conditions, actions }` functions.
**Where:** `lib/automation/compile-graph.ts`, `lib/automation/compile-graph.test.ts`
**Depends on:** T1
**Reuses:** T1, `conditionSchema`
**Requirement:** AUTOFLUXO-02, AUTOFLUXO-03

**Tools:** filesystem

**Done when:**

- [ ] Round trip: decompile(compile(g)) is equivalent for trigger/conditions/actions
- [ ] A graph with 2 exits from a condition returns fail (non-linear)
- [ ] Gate: `pnpm exec vitest run lib/automation/compile-graph.test.ts`
- [ ] Test count: ≥6

**Tests:** unit
**Gate:** quick

**Commit:** `feat(automation): compile/decompile linear graph`

---

### T3: Revalidate compilation in the API

**What:** For rule POST/PATCH, compile `graph` on the server if it is in the body; otherwise keep the current flow.
**Where:** `app/api/v1/automation-rules/route.ts`, `app/api/v1/automation-rules/[id]/route.ts`, `lib/schemas/webhooks.ts`
**Depends on:** T2
**Reuses:** `ok()`/`fail()`, `requireRole`, `audit`
**Requirement:** AUTOFLUXO-02, AUTOFLUXO-04

**Tools:** filesystem

**Done when:**

- [ ] Accept linear `graph`; persist the compiled columns
- [ ] Invalid `graph` → 422, with no insert
- [ ] No `graph` → v1 contract remains intact
- [ ] Update the existing schema/handler test
- [ ] Gate: `pnpm exec vitest run lib/schemas/webhooks.test.ts` (and a route test if one exists)
- [ ] `pnpm typecheck` passes for this surface

**Tests:** unit
**Gate:** quick

**Commit:** `feat(automation): POST/PATCH accepts linear graph`

---

### T4: React Flow automation nodes

**What:** Visual trigger/condition/action/end components + palette in the `flow/` folder.
**Where:** `app/app/webhooks/_components/flow/`
**Depends on:** T1
**Reuses:** follow-up tokens/handles **without** importing `lib/followup/graph-schema`; `labels.ts`
**Requirement:** AUTOFLUXO-01, AUTOFLUXO-11

**Tools:** filesystem

**Done when:**

- [ ] Dynamic import is possible (canvas is not bundled with the Sources tab)
- [ ] Portuguese palette labels (no raw `trigger_event`)
- [ ] Gate: `pnpm typecheck` (new files)

**Tests:** unit (mapper smoke test if extracted; otherwise typecheck)
**Gate:** quick

**Commit:** `feat(automation): flow canvas nodes`

---

### T5: Replace RuleEditor with the canvas

**What:** Create/edit rules on the canvas; save calls compile + the existing mutation.
**Where:** `RuleEditor.tsx` or successor `FlowEditor.tsx`; `RulesTab.tsx`
**Depends on:** T3, T4
**Reuses:** `ActionConfigForm`, hooks `useCreateAutomationRule` / `useUpdateAutomationRule`
**Requirement:** AUTOFLUXO-01, AUTOFLUXO-03, AUTOFLUXO-05

**Tools:** filesystem

**Done when:**

- [ ] Opening an old rule decompiles it onto the canvas
- [ ] Agent still has no access to the route (unchanged)
- [ ] List empty state (AUTOFLUXO-12 can remain in T12 if T5 only covers the editor)
- [ ] Gate: `pnpm lint` on changed files

**Tests:** UI mapper unit test if one exists (`*.test.tsx`)
**Gate:** quick

**Commit:** `feat(automation): flow editor replaces the sheet`

---

### T6: Canvas P1 E2E

**What:** Update `tests/e2e/webhooks.spec.ts` for the canvas (create a linear flow + drain + Activity).
**Where:** `tests/e2e/webhooks.spec.ts`
**Depends on:** T5
**Reuses:** credential helpers from the current spec
**Requirement:** AUTOFLUXO-01, AUTOFLUXO-04

**Tools:** filesystem · Playwright

**Done when:**

- [ ] Spec passes against the app + seeded database
- [ ] Canvas + Activity screenshots (evidence)
- [ ] Gate: Playwright spec for this file

**Tests:** e2e
**Gate:** full

**Commit:** `test(e2e): webhooks uses automation canvas`

---

### T7: `graph` column + baseline + MANIFEST

**What:** Idempotent migration, `baseline.sql` appendix, MANIFEST line. Do not edit old migrations.
**Where:** `supabase/migrations/YYYYMMDDHHMMSS_0xxx_automation_graph.sql`, `supabase/baseline.sql`, `supabase/migrations/MANIFEST.md`
**Depends on:** T6 (P1 shippable without this; P2 blocks)
**Reuses:** pattern 0038; RLS is already on the table
**Requirement:** AUTOFLUXO-06

**Tools:** filesystem

**Done when:**

- [ ] `add column if not exists graph jsonb`
- [ ] Three artifacts together
- [ ] Gate: `pnpm test:db` (install+update do baseline)

**Tests:** integration (invariants harness)
**Gate:** full

**Commit:** `feat(db): automation_rules.graph`

---

### T8: walkGraph + unit tests

**What:** Walk the DAG along one path; fail closed if an edge is missing.
**Where:** `lib/automation/walk-graph.ts`, `lib/automation/walk-graph.test.ts`
**Depends on:** T1, T7
**Reuses:** `evaluateConditions`, `getAction` (mock executors in tests)
**Requirement:** AUTOFLUXO-06, AUTOFLUXO-07, AUTOFLUXO-10

**Tools:** filesystem

**Done when:**

- [ ] True branch executes only true-branch actions
- [ ] Missing edge → results failed; execute nothing on the other branch
- [ ] `caused_by_rule` is not handled here (engine)
- [ ] Gate: `pnpm exec vitest run lib/automation/walk-graph.test.ts`
- [ ] Test count: ≥5

**Tests:** unit
**Gate:** quick

**Commit:** `feat(automation): walk branching graph`

---

### T9: Engine selects graph traversal or linear loop

**What:** Use `walkGraph` if `rule.graph` branches; otherwise use the current loop. Anti-loop behavior is unchanged.
**Where:** `lib/automation/engine.ts` + tests in `tests/invariants/automation-engine.test.ts` and/or unit tests for the engine
**Depends on:** T8
**Reuses:** `buildContext`, `AUTOMATION_CONSUMER_KEY`
**Requirement:** AUTOFLUXO-04, AUTOFLUXO-06, AUTOFLUXO-10

**Tools:** filesystem

**Done when:**

- [ ] Column-only rule (graph null) behaves identically
- [ ] Depth-1 anti-loop remains
- [ ] Gate: engine unit tests + `pnpm test:db` for automation invariants

**Tests:** unit + integration
**Gate:** full

**Commit:** `feat(automation): engine executes branching graph`

---

### T10: Pause before editing an active graph

**What:** PATCH `graph` with `is_active=true` → 409 `rule_must_pause_to_edit_graph`, unless the same PATCH sets `is_active: false`.
**Where:** `app/api/v1/automation-rules/[id]/route.ts` + teste
**Depends on:** T7, T3
**Reuses:** `fail(code, message, status)`
**Requirement:** AUTOFLUXO-08

**Tools:** filesystem

**Done when:**

- [ ] 409 documented in the route/schema test
- [ ] Re-enabling still uses PATCH `{ is_active: true }`
- [ ] Gate: handler/schema Vitest

**Tests:** unit
**Gate:** quick

**Commit:** `fix(automation): require pause to edit graph`

---

### T11: P2 invariants (branching + isolation)

**What:** True/false branch case and unchanged RLS with the graph column.
**Where:** `tests/invariants/automation-engine.test.ts` (extend) or a sibling file
**Depends on:** T9
**Reuses:** org A/B invariant fixtures
**Requirement:** AUTOFLUXO-06, AUTOFLUXO-07

**Tools:** filesystem · Docker

**Done when:**

- [ ] Two stages → two distinct tags
- [ ] Tenant B cannot read tenant A's graph
- [ ] Gate: `pnpm test:db` (automation subset if the script supports it; otherwise the full job)

**Tests:** integration
**Gate:** full

**Commit:** `test(db): branching automation and graph RLS`

---

### T12: Empty state and palette jargon

**What:** Empty state for the Automations tab + copy review (P3).
**Where:** `RulesTab.tsx`, `flow/` labels
**Depends on:** T5
**Reuses:** W4 doctrine (pipeline/stage/tag)
**Requirement:** AUTOFLUXO-11, AUTOFLUXO-12

**Tools:** filesystem

**Done when:**

- [ ] Empty state explains the first flow in operational Portuguese
- [ ] No brand strings
- [ ] Gate: `pnpm exec vitest run tests/unit/branding.test.ts` (and jargon test if the MCP palette is included)

**Tests:** unit
**Gate:** quick

**Commit:** `feat(automation): canvas empty state`

---

### T13: Branching E2E

**What:** Playwright: flow with a condition node with 2 exits, move a lead, verify the branch tag.
**Where:** `tests/e2e/webhooks.spec.ts` or `tests/e2e/automation-fluxo.spec.ts`
**Depends on:** T11, T12
**Reuses:** E2E seed and drain from the current spec
**Requirement:** AUTOFLUXO-06

**Tools:** Playwright

**Done when:**

- [ ] Visual evidence: branching canvas + Activity + kanban
- [ ] Gate: Playwright spec

**Tests:** e2e
**Gate:** full

**Commit:** `test(e2e): automation with yes/no branch`

---

## Parallel Execution Map

```
Phase 1: T1 → T2 → T3
Phase 2: T4 can start after T1 [not P with T3 — T5 needs both]
         T4 → T5 → T6
Phase 3: T7 → T8 → T9 → T10 → T11
         T10 depends on T7+T3 (T3 already done)
Phase 4: T12 after T5; T13 after T11+T12
```

No task marked `[P]` with an e2e/db test is parallel-safe.

T4 is sequenced after T1, and is **conceptually** parallel to T2/T3 if another agent does not touch `lib/schemas/webhooks.ts`. In practice, T4 follows T1, and T2/T3 can run on the backend at the same time **only if** T4 does not edit schemas — T4 is UI work. So T2+T4 `[P]` after T1.

Adjustment: T2 and T4 are `[P]` after T1.

---

## Task granularity check

| Task | Scope | Status |
| --- | --- | --- |
| T1 schema | 1 module + test | ✅ |
| T2 compile | 1 module + test | ✅ |
| T3 linear graph API | 2 routes + schema | ⚠️ cohesive |
| T4 UI nodes | flow folder | ⚠️ folder, one concept |
| T5 wire editor | 2 UI files | ⚠️ |
| T6 P1 e2e | 1 spec | ✅ |
| T7 migration | 3 doctrine files | ⚠️ must ship together |
| T8 traversal | 1 module | ✅ |
| T9 engine | 1 function | ✅ |
| T10 409 | 1 route | ✅ |
| T11 invariants | 1 test file | ✅ |
| T12 copy | UI | ✅ |
| T13 P2 e2e | 1 spec | ✅ |

T3/T4/T5/T7 touch 2–3 files within one concept — OK.

---

## Diagram-definition cross-check

| Task | Depends On (body) | Diagram | Status |
| --- | --- | --- | --- |
| T1 | None | start | ✅ |
| T2 | T1 | T1→T2 | ✅ |
| T3 | T2 | T2→T3 | ✅ |
| T4 | T1 | T1→T4 (paralelo a T2) | ✅ |
| T5 | T3, T4 | T3+T4→T5 | ✅ |
| T6 | T5 | T5→T6 | ✅ |
| T7 | T6 | T6→T7 | ✅ |
| T8 | T1, T7 | T7→T8 (T1 already) | ✅ |
| T9 | T8 | T8→T9 | ✅ |
| T10 | T7, T3 | T3 already; T7→…→T10 | ✅ |
| T11 | T9 | T9→T11 | ✅ |
| T12 | T5 | T5→T12 (can come after T6) | ✅ |
| T13 | T11, T12 | T11+T12→T13 | ✅ |

T10 in the Phase 3 diagram sits after T9; the body says T7+T3. **Align:** T10 can run in parallel with T8 after T7 (it does not need the walk). Phase 3 diagram corrected:

```
T7 ─┬→ T8 → T9 → T11
    └→ T10
T10 does not depend on T8.
```

---

## Test Co-location Validation

| Task | Layer | Matrix | Task Tests | Status |
| --- | --- | --- | --- | --- |
| T1 | lib | unit | unit | ✅ |
| T2 | lib | unit | unit | ✅ |
| T3 | API | unit | unit | ✅ |
| T4 | UI nodes | unit/typecheck | unit | ✅ |
| T5 | UI | unit | unit | ✅ |
| T6 | UI journey | e2e | e2e | ✅ |
| T7 | schema | integration | integration | ✅ |
| T8 | lib | unit | unit | ✅ |
| T9 | engine | unit+invariants | unit+integration | ✅ |
| T10 | API | unit | unit | ✅ |
| T11 | db | integration | integration | ✅ |
| T12 | UI | unit | unit | ✅ |
| T13 | UI | e2e | e2e | ✅ |

---

## Requirement mapping

| ID | Tasks |
| --- | --- |
| AUTOFLUXO-01 | T1, T4, T5, T6 |
| AUTOFLUXO-02 | T2, T3 |
| AUTOFLUXO-03 | T2, T5 |
| AUTOFLUXO-04 | T3, T6, T9 |
| AUTOFLUXO-05 | T5 |
| AUTOFLUXO-06 | T7, T8, T9, T11, T13 |
| AUTOFLUXO-07 | T8, T11 |
| AUTOFLUXO-08 | T10 |
| AUTOFLUXO-09 | T1 |
| AUTOFLUXO-10 | T8, T9 |
| AUTOFLUXO-11 | T4, T12 |
| AUTOFLUXO-12 | T12 |

Coverage: 12/12 mapped.
