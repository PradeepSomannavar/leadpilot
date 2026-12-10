# W4 — Organize the operation (package `organizar`)

**Worktree:** `/Users/rafaelmelgaco/DeskcommCRM-ia360-w4-organizar` (branch `feat/ia-360-w4-organizar`, base `d25cd1c`)
**Target package:** `organizar` — today with **1 capacity** (markers). Webhooks and automations: **zero**.

---

## CONTEXT

Read **first of all**, in this order:

1. `docs/handoffs/BRIEFING-ai-360.md` — the entire contract. It is not optional.
2. `docs/doctrine/living-system.md` — the law of architecture.
3. `HANDOFF-ia-360.md` — the measured baseline.

### Why does this wave exist

The system has an entire **automatic entry and exit** machine that the agent cannot reach:

- `webhook_sources` + `webhook_events_log` — how the outside world enters CRM
  (`app/api/v1/webhook-sources/`, `app/api/v1/webhooks/in/[token]/`)
- `automation_rules` + `automation_rule_runs` — which fires on its own when something happens
  (`app/api/v1/automation-rules/`, `lib/automation/engine.ts`)
- `crm_pipelines` + `crm_stages` — the shape of the pipeline (`app/api/v1/pipelines/[id]/stages/`)
- `message_templates` — ready answers (`app/api/v1/message-templates/`)
- `user_organizations` — who is the team (`app/api/v1/team/`)

Measurement at baseline (`687716a`): the agent has **zero** capabilities regarding webhooks and
automations, and **cannot even create a pipeline stage**. It operates within a framework that
You can’t adjust it and you can’t even explain it.

This is pillar 1 in half: the AI serves, but does not organize the house where it serves.

## FUNCTION

You give the agent the ability to keep the operation in order — and the human, the visibility of the
what automation is doing.

## DIRECTION

### What already exists and you REUSE (Decision 4: the tool is a thin façade)

Routes with the rule already implemented:

- `app/api/v1/webhook-sources/`, `.../[id]/`, `.../[id]/events/`
- `app/api/v1/automation-rules/`, `.../[id]/`, `.../[id]/runs/`, `.../runs/`, `.../runs/[runId]/resend/`
- `app/api/v1/pipelines/`, `.../[id]/stages/`, `.../[id]/stages/[stageId]`, `.../[id]/agent-mapping/`
- `app/api/v1/message-templates/`, `.../[id]/`
- `app/api/v1/team/`, `.../assignable/`, `.../[user_id]/role/`
- `app/api/v1/conversation-tags/`

Libs: `lib/automation/` (engine, conditions, template, throttle, outbound-url),
`lib/webhooks/inbound.ts`, `lib/webhooks/secrets.ts`, `lib/leads/stage-editing.ts`.

**Never duplicate SQL.** Rule inside `route.ts` → extract to `lib/<dominio>/operations.ts` and
the route starts calling. The route test is the safety net.

### Capacidades a entregar

Declare in `lib/mcp/tools/catalog/operations.ts` (your **new** file) and the handlers in
`lib/mcp/tools/operations.ts`. Register in the aggregator with **an import line and a spread line**.

Expected coverage:

- **Funnels and steps:** list, create, rename, reorder, archive step. `position_in_stage` is
`numeric` with fractional indexing (`midpoint()`) — **never `int`**; read `CLAUDE.md`.
- **Markers:** list existing ones and create a new one (today there is only apply/remove).
- **Ready responses:** list and use a message template.
- **Automatic incoming notices** (`webhook_sources`): list active sources, see what has arrived
for them, create and deactivate.
- **Automatic rules** (`automation_rules`): list, see what each triggers, see executions
recent and failed, on/off.
- **Time:** list who works here and their role (reading). **Don't** touch paper/RBAC.

### Special attention to risk

This wave is the one that plays the most capacity **`critico`** (briefing §4). Rate honestly:

- Creating/disabling an automatic warning source and turning on/off a rule that runs alone are
`critico` — change the system's behavior **when no one is looking**.
- Archive pipeline stage is `critico` — moves where business is stuck.
- List anything is `seguro`.

The `tests/unit/catalogo-tools-leigo-friendly.test.ts` gate checks coherence between categories
technique and announced risk, but **doesn't know how to distinguish `atencao` from `critico`** — that's your
judgment responsibility. To err downwards here is to give the agent power that the human does not know
which he granted.

Labels in Portuguese for people. **"webhook", "pipeline", "stage" and "tag" are in the jargon list
forbidden** of the gate: use **automatic warning**, **pipeline**, **step**, **marker**.

### The live system gate (by capacity)

The 7 checklist answers (briefing §5), focusing on what is yours:

- **Emits visible activity.** Changing the operation structure is an auditable event: `audit()` de
`lib/audit/` to `api_audit_log`. If the change affects a lead, it also
  `crm_lead_activities` via `lib/leads/activity-emitter.ts` with the shared constant for
  `lib/leads/activity-vocabulary.ts` — **never a string literal**.
- **Appears on the screen.** Screens exist (`/app/webhooks`, `/app/pipelines`, `/app/templates`,
`/app/team`). A change made by the agent must be visible there, with **who made it** — the human
needs to distinguish what he himself changed from what the agent changed. If you can't tell, it's an island.
- **No external effects without registration.** Triggering warning outside the system is irreversible.

## OBJETIVO

That the agent can keep the house in order alone, and that the human always knows what the automation
did while he wasn't looking.

## RESULTADO ESPERADO

- Clean `pnpm typecheck`, no new errors in `pnpm lint`, green `pnpm test:unit`.
- `pnpm test:db` green — you tap schema/automation; `test:unit` **does not** include `tests/invariants/**`.
- **E2E on screen with Playwright**: the agent creates a stage, it appears in the pipeline; the agent calls a
automatic rule, it appears on the screen with his authorship. Visual evidence saved.
- **External effect tested with real receiver.** If testing warning trigger to the outside, go up one
real HTTP receiver and prove what arrived (or what was blocked). Mock does not stress the graduate
real — anti-SSRF, payload projection, https in production.
- Schema change (if any): versioned migration + idempotent appendix in `baseline.sql` +
line at `MANIFEST.md`. The three of them, always together.
- `HANDOFF-ia-360.md` fed at each milestone, with SHA.

**Sabotage before trusting.** Break property on purpose, confirm disapprove, undo.

## LIMITES

- Don't touch `lib/mcp/tools/catalog/` other than **your** file + the 2 lines in the aggregator.
- Do not rename `name` from existing tool (wire contract).
- **Don't touch RBAC** — listing the team is reading; changing someone's role is out of scope.
- Don't touch the sending/anti-ban engine.
- Bug found to be fixed at the root cause.
