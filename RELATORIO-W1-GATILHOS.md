# W1-TRIGGERS — report

**Worktree:** `/Users/rafaelmelgaco/fv-gatilhos` · **Branch:** `fv/gatilhos` (de `feat/followup-vivo` = `4f89a0da`)
**Autor:** DevGatilhos · **Data:** 2026-08-10

---

## 1. What was already issued in `event_log` (the list raised)

Thirty-five types, extracted from the `p_event_type` of every call to `emit_event`
in `lib/`, `app/` and `workers/` in SHA `4f89a0da` (excluding `*.test.ts`):

```
ai.handoff_resolved            lead.created                   message.failed
ai.handoff_triggered           lead.risk_backlog_seeded       message.received
ai.responded                   lead.stage_changed             message.send_requested
ai.sentiment_alert             lead.tag_added                 message.sent
ai_agent.dispatch_requested    lead.updated                   org.updated
ai_agent.run_started           lgpd.data_request_received     user.profile_updated
contact.anonymized             lgpd.export_delivered          whatsapp.chat_id_not_recognized
contact.created                lgpd.export_generated          whatsapp.conversation_mark_failed
contact.tag_added              lgpd.redact_applied            knowledge_source.updated
contact.updated                lgpd.redact_failed             media.derive_requested
conversation.claimed           lgpd.redact_received           media.persist_requested
conversation.transferred       crm.activity_write_failed
```

Three more issued by **trigger Postgres** (`fn_emit_event_on_lead_change`, via
`fn_log_event` — none makes HTTP calls): `lead.won`, `lead.lost`, `lead.reopened`,
and `lead.assigned` when changing ownership.

Consumidores registrados hoje (`lib/event-log/register-handlers.ts`): resposta de
AI, sentiment, sentiment-based handoff, RAG indexer, LGPD export and redact,
automation rules, follow-up reactivity, persistence and media derivation
— and now the step trigger.

### The finding that changes the design

`lead.stage_changed` leaves **exactly three** HTTP routes:

| Issuer | Line | When |
|---|---|---|
| `app/api/v1/leads/[id]/move/route.ts` | 171 | dragging the card onto the board |
| `app/api/v1/leads/_handler.ts` (`moveLeadHandler`) | 619 | MCP and automation rules |
| `app/api/v1/leads/bulk/route.ts` | 200 | batch movement |

**`lib/leads/agent-stage-sync.ts` is not one of them.** The briefing stated that the
line 220 of this file outputs `stage_changed` in `event_log`; measured, the file
does not have a single occurrence of `event_log`. He writes `crm_leads.stage_id`
direct (line 238) and writes an **activity** to `crm_lead_activities` via
`emitLeadActivity` (line 264). The conductor confirmed by independent measurement and
corrected the briefing at the source.

**Consequence that remains open, and is not just mine:** card moved by the assistant
AI does not set this trigger — and it also does not trigger the **automation rules**,
that consume the same `lead.stage_changed` (`lib/automation/engine.handler.ts:9`).
I didn't fix it because the fix changes existing automation behavior, apart from
from my file border. Reported to the conductor; the place of repair is the
sender, never a second producer reading the activity — this would double the truth
and would trigger two enrollments on the day the first was corrected.

---

## 2. "Case" and "demand": are not the same thing, and the request trigger collides

They are **two distinct entities**, with different owners and life cycles:

| | `demandas` (migrations 0136–0138) | `agent_cases` (migration 0050) |
|---|---|---|
| What is | the customer's problem | the case of **escalation** — the AI got stuck and passed on to the human |
| How to open | **automatic**, on the first `inbound` of every contact without open demand (trigger `trg_demanda_abre_no_inbound` in `messages`) | when the agent triggers handoff |
| Vocabulary | `estado`, `origem`, `proximo_passo`, `desfecho` | `status`, `blocker`, `followup_attempts` |
| Connect the two | `demandas.agent_case_id` — pointer, not copy | |

(The briefing mentioned migration `0119`; the demand one is `0136`.)

This gives rise to two problems with "open case" as a trigger:

1. **About `demandas`, the trigger is meaningless.** Like every first
message from every contact opens demand, "when to open a case" is equivalent to
"when someone writes for the first time" — the follow-up would skyrocket
who just spoke to us.
2. **About `agent_cases`, the trigger collides head-on with what already exists.**
case opening outputs `ai.handoff_triggered`, and `lib/followup/reactivity.ts`
already consume this event to **pause or cancel** all live follow-ups
of contact — because there is a human answering the call. A trigger that creates a
enrollment in the same event would be fighting with the handoff policy within
of the same tick.

**Proposal:** the coherent trigger is **symmetric** — *case closed*, which already
exists in the schema as `conversation_end` and has event (`ai.handoff_resolved`, and the
closure of conversation that `fn_demanda_fecha_com_conversa` already observes). And the
moment when a post-service follow-up makes sense. **I stopped here and
I await Rafael**'s decision before building — building "open case" as
request would literally hand over a control that fights with another.

---

## 3. "Proposal made": there is no table, and there is no need for one

Sweep `lib/`, `app/` and `supabase/`: there is no commercial proposal entity. What
exists is:

- **`crm_stages.agent_stage_hint`** (migration 0084) with the value `negotiating`,
defined in the classifier itself as *"there is a proposal/price/conditions on the table and
the lead is discussing value, discount, installments"*
  (`lib/agent-engine/agent/stage-classifier.ts:55`);
- `lib/leads/next-action.ts`, where "proposal" means something else — the **next
action proposed by AI** to the human. Homonym, not synonym.

In other words: **"proposal made" is already a stage of the pipeline.** At DeskcommCRM the business
that had a proposal is the business that is in the "Proposal sent" column (or the name
that the clone gave her). Applying DIRC, it is a case of **Calculate/Reference**, not
Duplicar: modeling a table `propostas` would create a second truth about a
state that the pipeline already maintains, and whose movement is already audited.

**Therefore trigger 3 is delivered by trigger 1** — the user chooses the step
"Proposal sent" in the same control. Zero new tables, zero new fields.

---

## 4. What was built

| Ask | Archive | Paper |
|---|---|---|
| Producer | `lib/followup/gatilho-etapa.ts` | consumes `lead.stage_changed`, applies the gate, creates the enrollment, records the provenance |
| Adapter | `lib/followup/gatilho-etapa.handler.ts` | plugs into the `event_log` generic dispatcher |
| Registro | `lib/event-log/register-handlers.ts` | +1 linha |
| Publish | `app/api/v1/ai/followup-flows/[id]/publish/route.ts` | libera `stage_change`; recusa etapa ausente, apagada ou arquivada |
| Screen | `.../TriggerConfigControl.tsx` | third trigger type, step selector **by name** |
| Reading | `hooks/followup/useEtapasDeGatilho.ts` | id → stage name, grouped by pipeline |

**Event-driven, not time-driven**, because "the lead entered stage X" is an event
with time and author — unlike silence, which is the absence of an event and therefore
continues to be scanned in the cron tick.

**The three rules of the engine, respected and proven:** the org-wide index
`idx_followup_enrollments_one_live` slashes the second enrollment (23505 is the path
normal, becomes `skipped_existing`); `resolveAgentForAutomaticTrigger` gateia and
returns the pinned `agent_id`; nothing runs within the database transaction.

**No migration.** `0143` remains free: there is no schema change. THE
enrollment origin (from which business, from which stage to which, and by which
`event_log` line) enters as `enrolled_by_stage_change` in
`followup_enrollment_events`, which already exists and is already the timeline that the queue reads. One
column `origem` in `followup_enrollments` would be a second truth about the same
fato.

### Two non-cosmetic screen decisions

- **The stage is chosen by name, grouped by pipeline.** Two stages can be
call "Proposal" in different funnels; without the pipeline header, the operator
I would choose the wrong one without knowing.
- **The label says *when*.** Triggering depends on two one-minute timers (the
`event_log` drain and the engine tick), then the screen promises "a few minutes",
not "on time". Promising instant would be lying control over one's own
function — which is exactly the flaw this mission exists to fix.
- **`conversation_end` remains hidden and remains refused publication**, because
continues without a producer. The honesty of the archive has been preserved.

### A side effect in someone else's test

`tests/e2e/followup-builder.spec.ts` congelava "o seletor oferece exatamente 2
options and none of `stage_change`". She purposely disapproved of the absence of the
producer that this delivery created — I updated it to 3 options, maintaining the assertion of
that `conversation_end` does not appear.
