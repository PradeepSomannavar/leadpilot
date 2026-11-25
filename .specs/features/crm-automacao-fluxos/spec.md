# CRM Automation — Visual Flows

**Slug:** `crm-automacao-fluxos`
**Status:** Draft (pending approval)
**Data:** 2026-08-22
**Written baseline (CONFIRMED):** `docs/superpowers/specs/2026-07-17-webhooks-design.md` (v1 approved and implemented), `lib/automation/engine.ts`, `app/app/webhooks/_components/RuleEditor.tsx`, follow-up in `docs/superpowers/specs/2026-07-21-followup-system-design.md`

---

## Problem Statement

Automation v1 is already running in production: `event_log` trigger → AND conditions → ordered actions (`automation_rules`). The editor is a linear sheet ("QUANDO / SE / ENTÃO"). This covers a straight rule, but not what operators describe as a **flow**: branching ("if stage X, otherwise Y"), viewing the path on a canvas, and distinguishing it from follow-up (a cadence with a clock and AI).

Follow-up already has a graph + enrollment + `next_eval_at`. Combining the engines would disguise a third clock — an anti-pattern documented in follow-up ("ONE graph, ONE enrollment, ONE clock" **for that** domain). This feature does **not** merge the engines.

## Goals

- [ ] A manager can build and view an automation as a graph on the canvas without losing the existing `event_log` engine.
- [ ] Linear v1 rules remain valid (round trip: old sheet or 1:1 graph ⇄ same columns).
- [ ] Deterministic branching (condition true/false) executes only one path, with the run visible in the Activity tab.
- [ ] Follow-up (`/app/ai/followups`) and automation (`/app/webhooks`) remain separate screens and engines.

## Out of Scope

| Feature | Reason |
| --- | --- |
| `wait` / `ai_classify` / `ai_message` nodes | Follow-up already uses a clock and LLM. Here, the tick is the event. |
| Subflows, A/B split | Out of scope for the follow-up MVP; not included here. |
| Embeddable hosted form | Out of scope for webhook v1; remains out of scope. |
| `assign_owner` round-robin | Explicitly v2 in the 2026-07-17 design; separate feature. |
| New trigger types beyond the current 5 | Schema/API already define `TRIGGER_EVENTS`; expansion is a separate feature. |
| Dedicated outbound queue / configurable retry | Out of scope for v1. |
| Rewrite `automation_rules` as `followup_flow_pointers` | Two clocks; do not combine them. |
| "Deskcomm" branding in the UI | White-label doctrine. |

---

## User Stories

### P1: 1:1 canvas for linear rules ⭐ MVP

**User Story:** As a manager, I want to view and edit an automation as a flow (trigger → filters → sequential actions → end) so that the path fits on one screen instead of a stacked sheet.

**Why P1:** Vertical slice: new UI, same data contract. The engine, RLS, throttle, and actions **do not change**. Demo requires no migration.

**Acceptance Criteria:**

1. WHEN a manager opens `/app/webhooks` on the Automations tab and clicks create/edit, THEN the system SHALL open a canvas (React Flow, using the follow-up builder's Sage visual style) with `trigger` nodes, zero or more sequential `condition` nodes (AND), one or more sequential `action` nodes, and `end`.
2. WHEN the manager saves a 1:1 graph (no branching), THEN the system SHALL persist it in the existing `trigger_event`, `conditions`, and `actions` columns (compile/decompile) and SHALL reject graphs that cannot be compiled (422 with errors anchored to the node).
3. WHEN a rule created in the old linear sheet is reopened, THEN the system SHALL draw the equivalent graph without losing fields.
4. WHEN the manager activates the rule, THEN the existing engine SHALL execute as before (same runs in Activity).
5. WHEN the role is `agent`, THEN the system SHALL continue to hide the section (existing RBAC, manager+).

**Independent Test:** Create a "lead.created → add_tag" flow, enable it, POST to the capture source, drain `event_log`, and verify a successful run and tag on the lead. Capture screenshots of the canvas and Activity.

---

### P2: Deterministic branching

**User Story:** As a manager, I want a condition node with two exits (sim/não) so that I don't have to duplicate a rule for the other case.

**Why P2:** The first behavior the linear model **cannot** express. Requires a persisted `graph`.

**Acceptance Criteria:**

1. WHEN the graph has a `condition` node with `cond_result: true` and `false` edges, THEN on the event the engine SHALL evaluate the checks (using the same `evaluateConditions` evaluator) and SHALL follow only the matching edge.
2. WHEN a path has no edge for its result, THEN the system SHALL fail the run (`failed`, with an explicit node error) and SHALL **not** execute actions on the other branch.
3. WHEN a branching rule is saved, THEN `is_active` SHALL start or remain paused until the manager enables it (v1 behavior).
4. WHEN a branching graph is published/saved, THEN the validator SHALL require: 1 reachable trigger, every path ends at `end`, no cycles, and `action` nodes use only registered types.
5. WHEN the event contains `metadata.caused_by_rule`, THEN the engine SHALL continue to skip it (depth-1 anti-loop — **CONFIRMED** in v1; rule→rule chaining remains out of scope).

**Independent Test:** Rule `lead.stage_changed`: if the destination stage is X, add tag A; otherwise, add tag B. Move a lead to X and Y; verify two runs with distinct tags and no tag from the other branch.

---

### P3: Canvas language and empty state

**User Story:** As a manager, I want operational Portuguese labels (not `trigger_event`) so that the screen avoids webhook jargon.

**Why P3:** This is already required in wave W4 (`aviso automático`, `funil`, `etapa`, `marcador`). The new canvas must not reintroduce API English.

**Acceptance Criteria:**

1. WHEN the palette lists nodes, THEN labels SHALL use the vocabulary already in `labels.ts` / the plain-language doctrine.
2. WHEN the automation list is empty, THEN the empty state SHALL explain the first flow in operational language, without requiring n8n.

**Independent Test:** The existing jargon gate (`catalogo-tools-leigo-friendly` and/or UI grep) does not flag the new palette strings.

---

## Edge cases

- WHEN the graph has a `send_whatsapp_message` action outside the 7am–10pm window, THEN the system SHALL postpone the **event** (existing `postponeUntil`), not the node — v1 is all-or-nothing.
- WHEN the contact has `is_blocked`, THEN `send_whatsapp_message` SHALL skip with a reason in the run (already implemented).
- WHEN the graph contains an unknown action, THEN compile/publish SHALL return 422; the run SHALL not start.
- WHEN two active rules match the same event, THEN both SHALL run (v1 behavior: N rules per trigger).
- WHEN a branching graph cannot be compiled into linear columns, THEN the system SHALL persist `graph` and SHALL **not** delete `actions` until the branching engine is live (see design: new column only in P2).
- WHEN tenant B lists rules, THEN it sees 0 rows from tenant A (existing RLS).

---

## Requirement traceability

| Requirement ID | Story | Phase | Status |
| --- | --- | --- | --- |
| AUTOFLUXO-01 | P1: canvas 1:1 | Tasks | In Tasks |
| AUTOFLUXO-02 | P1: compile ⇄ colunas v1 | Tasks | In Tasks |
| AUTOFLUXO-03 | P1: round-trip regra antiga | Tasks | In Tasks |
| AUTOFLUXO-04 | P1: motor inalterado no linear | Tasks | In Tasks |
| AUTOFLUXO-05 | P1: RBAC manager+ | Tasks | In Tasks |
| AUTOFLUXO-06 | P2: arestas true/false | Tasks | In Tasks |
| AUTOFLUXO-07 | P2: fail-closed sem aresta | Tasks | In Tasks |
| AUTOFLUXO-08 | P2: regra nasce/fica pausada | Tasks | In Tasks |
| AUTOFLUXO-09 | P2: validador de grafo | Tasks | In Tasks |
| AUTOFLUXO-10 | P2: anti-loop profundidade 1 | Tasks | In Tasks |
| AUTOFLUXO-11 | P3: vocabulário PT | Tasks | In Tasks |
| AUTOFLUXO-12 | P3: empty state | Tasks | In Tasks |

**Coverage:** 12 total, 12 mapped to tasks.

---

## Success Criteria

- [ ] P1 demo: canvas → save → drain → Activity, no migration.
- [ ] P2 demo: one event, one branch, run with actions from that branch only.
- [ ] `pnpm typecheck` / `lint` / unit tests for compile + validator + branching engine pass.
- [ ] P2: `pnpm test:db` if a column/`baseline` is added; Playwright E2E with visual evidence of the canvas.
- [ ] No white-label brand references in the new DOM.

## CONFIRMED vs. INFERRED notes

- **CONFIRMED:** 5 triggers, 5 actions, AND conditions, depth-1 anti-loop, rule paused on creation, UI at `/app/webhooks`, follow-up is a separate product.
- **INFERRED (product):** "flows" means a canvas + branching on the rules engine, not a second follow-up. If the intent was only a 1:1 canvas, P2 is removed from the MVP.
