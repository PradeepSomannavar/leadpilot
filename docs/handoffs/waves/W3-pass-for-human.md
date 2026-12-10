# W3 — Pass to a human (package `escalar`)

**Worktree:** `/Users/rafaelmelgaco/DeskcommCRM-ia360-w3-escalar` (branch `feat/ia-360-w3-escalar`, base `d25cd1c`)
**Target package:** `escalar` — today with **only 1 capacity** (open handoff). The entire lap is missing.

---

## CONTEXT

Read **first of all**, in this order:

1. `docs/handoffs/BRIEFING-ai-360.md` — the entire contract. It is not optional.
2. `docs/doctrine/living-system.md` — **invariant 2 is yours.**
3. `HANDOFF-ia-360.md` — the measured baseline.

### Why does this wave exist

Invariant 2 of the doctrine requires continuity **in both directions**:

> **AI → human:** when the AI stops, the human receives context ready to continue — a summary of the
> what happened and why, not the raw conversation.
> **Human → AI:** when the human stops (responds, assigns, schedules), there is a structured input that
> AI reads to resume with context.

The AI→human direction **is already alive**: `buildHandoffSummary()` in
`lib/agent-engine/agent/human-handoff.ts` puts together a contextual summary and delivers it to your inbox.

It's the way back that's messed up. The agent has **one** ability — `crm_request_human_handoff`, open the
called. After that he becomes blind: he doesn't know how to list cases, he doesn't read what the human decided, he doesn't know
If the case was resolved, you cannot resume it. And on the other side, the agent also doesn't see who
is available** to receive the conversation — there is `attendant_availability`, with load and
capacity, and the agent does not reach it.

Practical result: the agent throws the problem over the wall and disappears. This is not continuity.

## FUNCTION

You close the AI ↔ human cycle. It's not "more handoff tools" — it's getting the agent to participate in the
human service instead of ending up in it.

## DIRECTION

### What already exists and you REUSE (Decision 4: the tool is a thin façade)

- `app/api/v1/ai/cases/`, `.../[id]/`, `.../[id]/reply/` — human cases
- `app/api/v1/ai/inbox/`, `.../[id]/` — the human box
- `app/api/v1/attendants/availability/`, `.../[user_id]/` — availability and capacity
- `app/api/v1/metrics/attendants/` — load and performance
- `app/api/v1/team/assignable/` — who can receive
- `app/api/v1/conversations/[id]/`: `claim`, `release`, `transfer`, `close`, `snooze`,
`reactivate-bot`, `notes`, `notes/[noteId]`
- `lib/agent-engine/agent/human-handoff.ts` (`buildHandoffSummary`), `human-cases.ts`
- `lib/routing/` — the distribution

Tables: `agent_cases`, `agent_case_events`, `agent_inbox_items`, `conversation_notes`,
`attendant_availability`, `conversation_assignment_events`.

**Never duplicate SQL.** Rule inside `route.ts` → extract to `lib/<dominio>/operations.ts` and
the route starts calling. The existing test of the route is the safety net.

### Capabilities to be delivered

Declare in `lib/mcp/tools/catalog/escalation.ts` (your **new** file) and the handlers in
`lib/mcp/tools/escalation.ts`. Register in the aggregator with **an import line and a spread line**.

Expected coverage:

- **See who's available now** — agents online, free capacity, current load. Without this the
  agent escalates into a blind queue.
- **List open tickets** and the status of each one.
- **Read a ticket** — including the continuity summary and what the human decided.
- **Record what happened in a call** (event/internal note), for the next human not
  start from scratch.
- **Close a call** with the outcome recorded.
- **Return the service to the agent** — the human→AI return, with the structured input that the agent
  agent reads to resume. Today there is `conversations/[id]/reactivate-bot`; expose it as
  capability and ensure that the agent **receives the context of what the human did**, not just the control.

Labels in Portuguese for people. Attention: **"handoff" is on the gate's list of prohibited jargon**
(`tests/unit/catalogo-tools-leigo-friendly.test.ts`). For the clinic owner, this is called
**pass to a person**, **called**, **attendant**.

### The live system gate (by capacity)

The 7 checklist answers (briefing §5), focusing on what is yours:

- **Continuity in both directions is the acceptance criterion for this wave**, not a list item.
  When the human returns the conversation, the agent has to resume **knowing what was done**. If he
  comes back blind, you delivered routing, not continuity — and the wave is not ready.
- **Imits visible activity.** Handover is a lead life event. Use
  `lib/leads/activity-emitter.ts` with the shared constant of
  `lib/leads/activity-vocabulary.ts` — **never string literal**.
- **Appears on the screen.** What the agent records in a call must be legible in the inbox/cases.

## OBJECTIVE

May the customer never notice the seam: the AI stops, a person continues where he left off, and when the
person returns, the AI returns knowing what was agreed.

## EXPECTED RESULT

- `pnpm typecheck` clean, `pnpm lint` with no new errors, `pnpm test:unit` green.
- `pnpm test:db` green — you touch activity issue and assignment; `test:unit` **not** includes
  `tests/invariants/**`.
- **E2E on screen with Playwright**, the entire cycle in one race: agent responds → escalates to person
available → human responds and records → returns to agent → **the agent resumes citing what the
human did**. Visual evidence saved. This last step is what proves the wave; without it, it is not
  pronta.
- Schema change (if any): versioned migration + idempotent appendix in `baseline.sql` +
line at `MANIFEST.md`. The three of them, always together.
- `HANDOFF-ia-360.md` fed at each milestone, with SHA.

**Sabotage before trusting.** Break property on purpose, confirm disapprove, undo.

## LIMITES

- Don't touch `lib/mcp/tools/catalog/` other than **your** file + the 2 lines in the aggregator.
- Do not rename `name` from existing tool (wire contract).
- Do not touch RBAC or the sending engine.
- Bug found to be fixed at the root cause.
