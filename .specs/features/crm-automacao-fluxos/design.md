# CRM Automation — Visual Flows (Design)

**Spec:** `.specs/features/crm-automacao-fluxos/spec.md`
**Status:** Draft

---

## Architecture Overview

Two products, two clocks:

| | CRM automation | Follow-up |
| --- | --- | --- |
| Clock | Event in `event_log` (drain) | `next_eval_at` + enrollment cron |
| Persistence | `automation_rules` (+ `graph` in P2) | pointers/versions/enrollments |
| AI | No | `followup_turn` |

The automation canvas **reuses React Flow and the Sage visual style** from the follow-up builder. It does **not** reuse `followup_enrollments`, the wait/classify `node-handlers`, or immutable version publishing (automation rules remain mutable via a toggle; no in-flight lead is pinned to a version).

```mermaid
flowchart TD
  subgraph ui [UI /app/webhooks]
    Canvas[AutomationFlowCanvas]
    Compile[compileGraph]
  end
  subgraph api [API existente]
    CRUD["/api/v1/automation-rules"]
  end
  subgraph db [Postgres]
    Rules[automation_rules]
  end
  subgraph motor [Já existe]
    Drain[event-log-drain]
    Eng[engine.ts]
    Exec[actions/*]
  end
  Canvas --> Compile
  Compile --> CRUD
  CRUD --> Rules
  Drain --> Eng
  Eng --> Rules
  Eng --> Exec
```

P1: canvas → `compileGraph` → `trigger_event` + `conditions` + `actions` (existing columns). The engine **does not change**.

P2: `graph jsonb` column (the graph is authoritative for branching). The engine gains `walkGraph(graph, context)` in place of the linear loop **only** when `graph` branches; otherwise the current loop remains (one function, two modes).

---

## Code Reuse Analysis

### Existing components to reuse

| Component | Location | How to Use |
| --- | --- | --- |
| Engine + context | `lib/automation/engine.ts` `buildContext` | Single hydration of lead/contact/event |
| Conditions | `lib/automation/conditions.ts` | Same `evaluateConditions` in nodes |
| Actions | `lib/automation/actions/*` + `register-all.ts` | No new executors |
| Rule Zod schemas | `lib/schemas/webhooks.ts` | P1: remains the API contract; P2: separate graph Zod schema + compile |
| Linear editor | `RuleEditor.tsx` | Replaced by canvas; action forms reuse `ActionConfigForm` |
| Portuguese labels | `app/app/webhooks/_components/labels.ts` | Palette and nodes |
| React Flow mappers | `lib/followup/graph-mappers.ts` | **Pattern only**, not the follow-up node schema |
| Node visuals | `app/app/ai/followups/[id]/_components/nodes/` | Copy Sage tokens (colors, handles); add new types under webhooks |
| CRUD + audit | `app/api/v1/automation-rules/` | Extend PATCH body; audit actions already exist |
| E2E | `tests/e2e/webhooks.spec.ts` | Extend to open the canvas instead of the sheet |
| Invariants | `tests/invariants/automation-*.test.ts` | P2: branching + fail-closed case |

### Integration points

| System | Integration method |
| --- | --- |
| `event_log` drain | Unchanged |
| WhatsApp throttle | `postponeUntil` in the executor — the whole event, not a node |
| MCP operations | Tools to enable/list rules already exist; canvas is the human UI |
| Follow-up builder | CSS/tokens only; no imports from the follow-up `graph-schema` |

### Concerns

There is no `.specs/codebase/CONCERNS.md`. A fragile point **CONFIRMED** in the engine itself: duplicate `entity_kind` values for lead vs crm_lead — any graph walk **reuses** the same filter; do not reimplement it.

---

## Components

### `lib/automation/graph-schema.ts`

- **Purpose:** Zod schema for the automation graph (nodes `trigger` \| `condition` \| `action` \| `end`).
- **Location:** `lib/automation/graph-schema.ts` + `graph-schema.test.ts`
- **Interfaces:**
  - `AutomationGraph` — `{ nodes, edges }`
  - `validateAutomationGraph(graph): ValidationError[]` — 1 trigger, DAG, paths to `end`, action types ∈ registry
- **Dependencies:** Zod 4, executor `type` list
- **Reuses:** Idea from `lib/followup` graph-schema; **own schema** (no wait/ai)

### `lib/automation/compile-graph.ts`

- **Purpose:** P1: linear graph ⇄ v1 columns. P2: detect branching (`isLinear`).
- **Interfaces:**
  - `compileLinear(graph): { trigger_event, conditions, actions } | fail`
  - `decompileLinear(rule): AutomationGraph`
- **Reuses:** `TRIGGER_EVENTS`, `actionSchema`

### `lib/automation/walk-graph.ts` (P2)

- **Purpose:** Walk the DAG in the event context; call `getAction().execute` in path order.
- **Interfaces:** `walkGraph(ctx, graph): ActionResultDetail[]`
- **Dependencies:** `evaluateConditions`, `getAction`
- **Reuses:** the same `ActionCtx`

### `AutomationFlowCanvas`

- **Purpose:** Builder in the Automations tab.
- **Location:** `app/app/webhooks/_components/flow/`
- **Reuses:** `@xyflow/react` (already in the follow-up bundle), `ActionConfigForm`, `TriggerConfig` via labels, dynamic import of the canvas (same bundle consideration as follow-up)

### API

- P1: POST/PATCH body **unchanged** (columns). The canvas compiles on the client **and** revalidates on the server (do not trust the client alone).
- P2: optional `graph` in PATCH. For a branching `graph`, `conditions`/`actions` columns become a linear projection of the "always" path **or** `[]` and the engine reads `graph`. **Decision:** the engine reads `graph` when `graph.nodes` has a `condition` with 2 exits; otherwise it reads the columns. On save, compilation populates both columns for linear graphs (compatibility with listings/MCP).

---

## Data Models

### P1 (no migration)

Existing columns. The graph exists only in UI memory.

### P2

```sql
-- idempotent baseline appendix + new migration + MANIFEST
alter table public.automation_rules
  add column if not exists graph jsonb;
```

```typescript
type NodeType = "trigger" | "condition" | "action" | "end";

interface AutomationNode {
  id: string;
  type: NodeType;
  label: string;
  position: { x: number; y: number };
  config:
    | { event: typeof TRIGGER_EVENTS[number] } // trigger
    | { checks: RuleCondition[]; combinator: "and" } // condition
    | { type: ActionType; config: Record<string, unknown> } // action
    | Record<string, never>; // end
}

interface AutomationEdge {
  id: string;
  source: string;
  target: string;
  condition: { type: "always" } | { type: "cond_result"; value: boolean };
}
```

**Relationships:** 1 `automation_rules` row : 1 `graph`. Runs remain 1:1 with rule execution for an event. No enrollment.

There is no immutable versioning: editing the graph of an **active** rule is risky. **Decision:** PATCH on `graph` for a rule with `is_active=true` requires `is_active: false` in the same request **or** returns 409 `rule_must_pause_to_edit_graph`. Enable it again afterward. (Consistent with "created paused".)

---

## Error Handling Strategy

| Error scenario | Handling | User impact |
| --- | --- | --- |
| Non-linear graph on P1 save | 422 with errors by node | Toast + canvas anchor |
| Branch has no edge (P2) | run `failed`, no actions from the other branch | Activity shows the node error |
| Action fails mid-path | As in v1: continue remaining actions **on that path**; status `partial` | Activity |
| WhatsApp postponement | event returns to pending | Run does not record premature success |
| SSRF in call_webhook | Existing executor | Run failed/partial |

---

## Tech Decisions

| Decision | Choice | Rationale |
| --- | --- | --- |
| Do not merge with follow-up | Two engines | Different clocks; the follow-up spec already prohibited webhook-as-node in that product's MVP |
| P1 without migration | Compile to columns | Lower risk; schema DoD applies only in P2 |
| Pause to edit a branching graph | 409 if active | Prevents changing the path while drain events are in flight |
| No rule→rule chain | Depth 1 | Specified in v1; do not invent |
| AND only inside a condition node | Combinator `"and"` | Product OR = two nodes/two branches, not nested groups (v1 excluded OR/groups; branching is the structural OR) |
| Validate on client + server | Zod in PATCH | The boundary must not trust the canvas |

---

## Test strategy (replaces missing TESTING.md)

| Layer | Gate | Parallel-safe |
| --- | --- | --- |
| `lib/automation/*.ts` | `pnpm exec vitest run <file>` | Yes |
| Route automation-rules | Route unit test if one exists; otherwise schema test | Yes |
| RLS/engine invariants | `pnpm test:db` | No (Docker Postgres) |
| UI canvas | `pnpm test:e2e` spec webhooks | No |
