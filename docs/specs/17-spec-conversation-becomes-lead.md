# Spec 17 — The conversation becomes a lead

> Doctrine: [`sistema-vivo.md`](../doctrine/living-system.md) (invariants 1, 3, 4 and 7) and
> [`separacao-fala-e-operacao.md`](../doctrine/separacao-utterance-and-operations.md) (the operator is the operator).
> Depends on [spec 16](16-spec-three-roles-agent.md): the Operator role is the one who moves the pipeline.
>
> Base measurement: `a9ac78e9`, project production on 2026-08-06.

---

## 1. The problem is just ONE

Conversation and CRM are **two worlds that don't touch**. WhatsApp creates contact; CRM has leads;
and nothing connects with each other. Empty Kanban, agent without rules and contact without data are **symptoms of this**,
not separate problems.

### Measured in production

| measure | value | what does it mean |
|---|---:|---|
| contacts **no phone** | **49 / 58 · 84%** | ingest cannot record the number |
| contacts without email | 52 / 58 · 90% | no path to capture |
| leads **no linked contact** | **13 / 15 · 87%** | the link exists and is empty |
| conversations × leads | **32 × 15** | almost every conversation dies outside the pipeline |
| steps mapped to the agent | **6 / 36 · 17%** | he doesn't know where to move |

### The causes, one by one

**Phone.** The field exists (`contacts.phone_number`). WhatsApp delivers **`@lid`** — identifier
opaque — and `fn_upsert_wa_contact` only records the phone when the type is `phone`. Side effect
medido: `display_name` becomes **`Contato 543134@lid`**. Technical vocabulary on the customer’s screen — the
same disease that spec 16 measured in 30% of shifts.

**Conversation lead.** Does not exist. Repo-wide scan: **no code inserts into `crm_leads` a
start conversation**.

**Kanban "without link".** ⚠️ **The link EXISTS** — `crm_leads.contact_id` is in the schema and the UI already has it
use (`LeadDossier` opens timeline by contact; `NewLeadDialog` allows you to call). It is **empty**,
because nothing fills it. It's not building: it's popular. The distinction changes the size of the work.

**Agent scope.** `crm_move_lead_stage` moves any lead into any pipeline. The production has 6
funnels, including "Commercial - Andrea", "Commercial - Julia", and "Support - IA" — nothing stops the agent
to touch Andrea's pipeline.

**Movement rules.** There is half: `lib/leads/agent-mapping.ts` translates the 7 stages of
agent for the tenant pipeline steps, with screen at `settings/tenant/pipelines`. But **6 of 36
mapped steps**, and the Commercial/Support funnels have **zero** — in these, the agent does not know where
move.

---

## 2. Closed decisions

| # | decision | consequence |
|---|---|---|
| **a** | **The lead is always born**, at the entry stage | pipeline is full of curiosity — and it’s true: invariant 4 says that nothing stays off the radar. Anyone who doesn't advance dies in the first stage, **visibly** |
| **b** | **Input pipeline is CONFIGURABLE**, never fixed | It applies to the product, not to an org. See §3 |
| **c** | **The system creates; the agent creates and moves** | input creation is deterministic (not model dependent); the agent can open a new opportunity and move, **within the marked scope** |

### About (b), which is the structuring decision

No “the pipeline is the Orders”. The product is self-host, multi-tenant and the pipeline belongs to the business owner —
a clinic, a real estate agency and an info producer do not have the same design.

**The input pipeline reuses `crm_pipelines.is_default`**, which already exists, already has a screen and already has a
exclusivity (`lib/pipelines/pipeline-editing.ts`). No new field is created for the same concept
(DIRC — *Duplicate?* no: already lives here).

**The input stage is the lowest `position`** among the non-archived ones. Flag is not created
`is_entry`: the order of the pipeline **already** tells you which is the first, and a second place for the same truth
This is where divergence is born.

---

## 3. The missing link

```
mensagem chega → contato (existe) → [LEAD]  ← a peça nova
                                      ↓
                              kanban · timeline · Operador · follow-up
```

**When:** first **inbound** message from a contact that does not have an open lead.
**Where:** organization pipeline `is_default`, lowest stage `position`.
**Who:** the runtime, deterministic — not the model (same reason as the checkpoint imposed in spec 16).

**No lead is born** when: it is a group (`@g.us`), the contact is blocked/opt-out, or there is already a lead
open to him. Each refusal is recorded — silence does not distinguish "shouldn't" from "failed."

---

## 4. The contact stops being born anonymous

1. **`@lid`**'s telephone number when WAHA provides it in any field of the payload; when not,
`phone_number` is null — but **`display_name` never displays technical identifier**.
2. **The Operator gains the ability to save given what the customer says** (email, real name). It's like this
that a CRM is fulfilled in a real business: someone says the email in the conversation, and it stays.

---

## 4b. The data that the customer says in the conversation — queue, not direct writing

> Decided by Rafael on 2026-08-06, after the measurement showed that there was no policy.

**By default, the PROPOSE Operator; a human CONFIRMS.** The AI does not overwrite the data in the form. The problem is not
hypothetical: `contactPatchSchema` accepts free email, the handler does not read the previous value before
overwrite, and the audit only records the NAMES of the changed fields — an email said as a joke
would replace the correct one and **the old value would not exist anywhere**.

Note the asymmetry that would be left without this decision: the `pushName` of WhatsApp is FROZEN by
`coalesce` of the upsert, and the email said to the robot would be overwriteable at will.

**Current contract opt-in exceptions:** Organization may allow fill in empty phone number
and, in this contribution, empty name in **Settings → Service distribution**. The name
requires selection by capacity `crm_propose_contact_field`, actual inbound message from own
contact, context and runtime review, text matching and CAS that preserves editing
human. The options are turned off; different existing name, email and birth continue
awaiting review. The route and its limits are in
[`Aviso de transferência humana e nome informado`](../features/customer-service-human-alert-provided-name.md).
The automatic application of the name registers the audit, changes the record and leaves a line on the timeline
of the contact (such as the applied telephone number); does not record consent. The section below describes human confirmation, does not transform the
self-application in confirmation or consent of the holder.

### Legal basis — applied, not invented

The rule **L-05** already exists in the catalog and already defines the vocabulary: categories `marketing` /
`transactional` / `profiling`, field `contacts.consent.<categoria>.granted_at`. And her exception says
that communication **`transactional` originated by the client itself** is exempt from verification.

A piece of data that a person enters spontaneously during a service **that they initiated** is exactly this
case. Therefore: scope `transactional`, `granted_at` = the instant of human confirmation, `source` =
who confirmed it and where it came from.

**None of this is a new format.** `lib/lgpd/export-collector.ts:197-215` already READ
`{escopo: {granted, granted_at, source}}` from `contacts.consent` — the reader has existed for a long time and the
writer has never been written. Filling in what is already read is the opposite of creating a second place for
same truth.

### What confirmation closes, for free

| requirement | how the queue solves |
|---|---|
| **L-06** — audit with `from/to` mutated from `contacts.email` (exception: "None") | the proposal keeps the previous value; confirmation has both sides |
| **L-04** — anonymization is irreversible | pending proposal on anonymized contact is discarded, not applied |
| invariant 3 (visible log) | the pending issue appears at the Central, not just at the database |
| invariant 7 (every loop closes) | rejecting is a sign: what the human refuses tells us where the AI goes wrong |

---

## 5. Agent scope and rules

**Scope:** the agent only operates on the marked funnels. No flag, **none** — failed closed: one
New agent doesn't move anyone's card.

**Rules:** the CRM area in the agent configuration is Rafael's idea, with a course correction
declarada: **is not a prose field for "training"**. Prose becomes the defect of spec 16 — instruction that
the model forgets, or repeats to the client. It's a **translation table**: for each stage of the pipeline, the
which needs to be true for the agent to move there. It is the `agent_stage_hint` that already exists, with
good surface and completeness charge.

---

## 6. Living System Checklist

| # | question | reply |
|---|---|---|
| 1 | who feeds me? | ingest from WAHA (`lib/waha/`), in the first inbound |
| 2 | Who do I feed? | kanban, lead timeline, Operator (spec 16), follow-up engine, Risk Radar |
| 3 | What registration do I issue? | `crm_lead_activities` (birth and each movement, with evidence) |
| 4 | Where do I appear on screen? | card in kanban + line in the contact's timeline |
| 5 | which door? | `/app/kanban` (already registered) |
| 6 | anti-death? | the lead enters the pipeline ⇒ starts to be seen by Radar and follow-up. **It's the anti-death that doesn't exist today: conversations outside the pipeline are not charged for by anyone** |
| 7 | where is it configured? | input pipeline (`is_default`, funnels screen) · agent scope (Operator tab) · step translation (`settings/tenant/pipelines`) |
| 8 | AI↔human continuity? | the lead carries the contact ⇒ the handoff delivers history **and** position in the pipeline |
| 9 | loopback? | movement of the agent that the human **undoes** becomes a signal — without it, he makes the same mistake tomorrow (invariant 7) |
| 10 | updated map? | `docs/architecture/` wins the edge conversation→lead |

---

## 7. Construction order

| # | step | success sign | status |
|---|---|---|---|
| 1 | **conversation becomes lead** (missing link) | new conversation ⇒ card in kanban linked to the contact | ✅ proven on screen |
| 2 | **contact is no longer anonymous** | zero `display_name` with `@lid`; phone when the payload brings | ✅ proven on screen |
| 3 | **scope per pipeline** | unmarked agent doesn't move anything | ✅ code + screen; ⏳ screen proof |
| 4 | **translation of steps with surface** | the 36 mapped steps, or the visible lack | ✅ the gap appears where it costs |
| 5 | **the bond** | undoing the agent's movement becomes a signal | ✅ detected, registered and aggregated |

### What each step turned into, in practice

**1.** The lead is born in the `is_default` pipeline, in the first open stage, with the linked contact — and
with activity on the timeline saying where it came from. Found on the way: every organization is born with a
**e-commerce** pipeline (`Pedidos`, with *Abandoned cart*), so in a clinic the lead is born there.

**2.** The phone **always arrived** at `_data.key.remoteJidAlt` (76 of 76 payloads `@lid`) and never
was read. Recording it required `contacts.wa_lid`, because filling in `phone_number` changed the identity
generated and duplicated the contact. And the sending channel DOES NOT change: conversation that came from `@lid` continues
leaving for `@lid`.

**3.** `ai_agent_versions.pipeline_ids`, with backfill derived from actual history (without it, all
agent would stop touching the card on the day of deployment). The gate is a pure function called where we know
that the agent is the one who acts — not the handlers, which are shared with people and automations.

**4.** The translation gap appears **next to the pipeline marking**, at the time of decision — and only
for marked pipeline, because outside the scope it costs nothing.

**5.** A human moving a card that the AI last moved becomes its own activity, with the step that the AI
AI chose — the data that answers “where it makes the most mistakes”.

**Step 1 comes first because without it the others have nothing to move.**

---

## 8. Non-goals

- **No** create field `is_entry_pipeline`: `is_default` that's it.
- **No** create first stage flag: `position` already orders.
- **Don't** give the agent a prose field to "learn CRM" (§5).
- **Don't** let the agent create a lead without a scope marked.
- **No** resolve probabilistic identity (join contacts that may be the same person) —
outside of MVP, and spec 02 already deals with deterministic.
