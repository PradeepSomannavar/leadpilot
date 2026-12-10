# W2 — Don't lose the customer (package `reter`)

**Worktree:** `/Users/rafaelmelgaco/DeskcommCRM-ia360-w2-reter` (branch `feat/ia-360-w2-reter`, base `d25cd1c`)
**Target package:** `reter` — today **empty**. This is the most important wave of the epic.

---

## CONTEXT

Read **first of all**, in this order:

1. `docs/handoffs/BRIEFING-ai-360.md` — the entire contract. It is not optional.
2. `docs/doctrine/living-system.md` — the law of architecture. **Read invariant 4 twice.**
3. `HANDOFF-ia-360.md` — the measured baseline.

### Why does this wave exist

The repo doctrine says, in one sentence:

> A demand has arrived — an interested lead or a user with a problem — and the system is
> responsible for the entire timeline of this demand until resolution or closure
> declared by the lead itself. **Nothing can die in the system due to lack of response.**

And invariant 4 says that follow-up **is not a scheduling feature — it's the anti-death mechanism.**

Baseline Measurement (`687716a`): There are **zero** follow-up capabilities in the MCP catalog.
The agent configured on the screen is **unable to schedule a return**. The follow-up machine exists and
works (`lib/agent-engine/agent/schedule-followup.ts`, `followup-turn.ts`, `cron/scheduler.ts`,
the worker at `app/api/v1/cron/followup-flow-worker/`), but the agent only reaches it via one path
hardcoded in the engine — invisible and not configurable.

In other words: **the most important invariant of the doctrine cannot be fulfilled by the agent who
user configures.** This is what you will fix.

## FUNCTION

You hand over the hands that prevent a demand from dying.

## DIRECTION

### What already exists and you REUSE (Decision 4 of the briefing: the tool is a thin façade)

Routes with the business rule already implemented:

- `app/api/v1/ai/followups/enrollments/` and `.../[id]/cancel/`
- `app/api/v1/ai/followups/queue/`
- `app/api/v1/ai/followup-flows/` (+ `[id]/publish`, `[id]/disable`, `[id]/rollback`)
- `app/api/v1/leads/at-risk/` — the Risk Radar
- `app/api/v1/leads/[id]/reactivation/`, `app/api/v1/leads/reactivations/`
- `app/api/v1/leads/[id]/next-action/`

Already extracted domain libs: `lib/leads/risk-radar.ts`, `lib/leads/reactivation.ts`,
`lib/leads/next-action.ts`, `lib/leads/risk-since.ts`, `lib/followup/`.

**Never duplicate the SQL.** If the rule is within `route.ts`, extract it to
`lib/<dominio>/operations.ts` and have `route.ts` call the extracted function — the existing test of the
route is your safety net. If the AI and the human operate by different rules, the system lies
for one of the two.

### Capacidades a entregar

Declare in `lib/mcp/tools/catalog/retention.ts` (your **new** file; no one else writes to it)
and the handlers at `lib/mcp/tools/retention.ts`. Register at `lib/mcp/tools/index.ts` and the aggregator
`lib/mcp/tools/catalog/index.ts` — **one import line and one spread line**, don't touch the rest.

Expected coverage (reading, writing, updating, closing):

- **Schedule feedback** for a client or opportunity, with deadline and reason.
- **Cancel scheduled return** — when the customer has already responded, insisting is harmful.
- **List scheduled returns** of a client/opportunity, and what's coming up.
- **Check who got cold** — the Risk Radar, with the classification (critical / at risk / in flight).
- **Record demand closure** — the other side of invariant 4: an open demand needs
have *next step* **or** *recorded resolution*. Without this, anti-death is half done.
- **Propose reactivation** of a client that has gone cold.

Technical names: follow the catalog pattern `crm_*`. Portuguese labels for people — the gate
`tests/unit/catalogo-tools-leigo-friendly.test.ts` disapproves of jargon, and the word "follow-up" is in the
list of prohibited jargon: for the clinic owner this is called **return** or **follow-up**.

### The live system gate (by capacity)

None enter without the 7 answers on the checklist (briefing §5). In particular:

- **Imits visible activity.** Scheduling a callback is a lead life event: emit
`crm_lead_activities` via `lib/leads/activity-emitter.ts`. **Do not invent a new transmitter** and **never
  use a string literal** for the type — use the shared constant (`lib/leads/activity-vocabulary.ts`).
Read `tests/invariants/vocabulary-database-x-typescript.test.ts`'s header first: this column is
of OPEN vocabulary and deliberately has no CHECK constraint — understanding why prevents
you "complete" the schema and break the `update.sh` of the clones.
- **Appears on the screen.** The return scheduled by the agent must be visible to the human — the Radar
(`/app/radar`) and the inbox timeline are the natural places. If it doesn't appear, it's an island.
- **Continuity in both directions.** If the human cancels a return, the agent needs to know at the time
  retomar.

### When you get `reter` out of debt

`tests/unit/catalogo-tools-leigo-friendly.test.ts` declara `PACOTES_VAZIOS_CONHECIDOS = ["reter",
"evoluir"]`. Ao entregar, **remova `"reter"` from this list.** There is a second guard who disapproves if
you fill out the packet and forget to take out the debt — it exists to prevent the list
get old and lie to the next person.

## OBJETIVO

That no interested customer dies in the system due to lack of response — and that the agent who owns it
of the clinic sets up on the screen be able to guarantee this yourself.

## RESULTADO ESPERADO

- Clean `pnpm typecheck`, no new errors in `pnpm lint`, green `pnpm test:unit`.
- `pnpm test:db` green — you touch activity broadcast; `test:unit` **not** includes
`tests/invariants/**`, so concluding "all green" with just it is false green.
- **E2E on screen with Playwright**: a lead goes cold, the agent schedules the return, the return appears in the
Radar and timeline, the human cancels, and the agent sees the cancellation. Visual evidence saved.
- Schema change (if any): **versioned migration + idempotent appendix in
`supabase/baseline.sql` + line in `MANIFEST.md`**. All three, always together — the self-host kit
applies only the baseline; migration that doesn't get there doesn't reach the client.
- `HANDOFF-ia-360.md` fed at each milestone, with SHA.

**Sabotage before you trust.** Every new test: break the property on purpose, confirm that
reprove, undo.

## LIMITES

- Don't touch `lib/mcp/tools/catalog/` other than **your** file + the 2 lines in the aggregator.
- Do not rename any existing tool `name`.
- Don't touch the sending / anti-ban engine (`runBeforeSend`) — if necessary, let the Maestro know.
- Bug found is to fix at the root cause, not to return.
