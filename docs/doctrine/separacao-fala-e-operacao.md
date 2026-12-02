# The separation between TALKING and OPERATING

> Architecture proposal. It was born from a measured defect, not from a design preference.
> Sister doctrine: [`sistema-vivo.md`](./sistema-vivo.md).
>
> **Execution:** [`docs/specs/16-spec-tres-papeis-do-agente.md`](../specs/16-spec-tres-papeis-do-agente.md)
> — closed product decisions, contract, UI and build order.
>
> **Step 1 is closed with number** (2026-08-05, `gpt-5.6-terra`, 18 shifts, gate disarmed):
> **30.0% leakage with operator prompt · 0.0% with service prompt.** The hypothesis
> central — the leak is conditional on the prompt — it is confirmed.
> Report: [`evidence/ia-360-w4/medicao-vazamento/RELATORIO.md`](../../evidence/ia-360-w4/medicao-vazamento/RELATORIO.md).

---

## The problem, precisely stated

An agent who **talks to the lead** and **operates the CRM** on the same shift suffers contamination that is not
has prompt output:

- If the system text **doesn't teach** how to use the tools, it responds well and **doesn't change anything**.
- If **teach**, he starts moving — and counting: *"Great, I just moved your contact here in our
  CRM"*. It solved one problem and created another.

**The cause is not the model.** It is an **addressing** failure: a single context serves two
recipients. The template reads `crm_move_lead_stage` and reads "talk kindly to the patient" in the same
place and has to guess, token by token, what is speech and what is action. He repeats what he reads - that's the
what a language model does.

**Measured on this basis** (`gpt-5.6-terra`, actual shifts):

| what was in the context | what reached the user |
|---|---|
| `Role 'agent' insufficient (required: 'manager')` | "**your current profile is agent**, and this change requires permission from **manager**" |
| `description: "…entradas automáticas de contatos (webhook_sources)"` | "no automatic contact entry **(webhook)** configured" |
| `name: crm_list_webhook_sources` (after clearing the description) | "no automatic entry/**webhook** registered" |

The third line is the one that decides the design: **I cleaned the text and the leak came back with the NAME of the
tool** — which is a wire contract and cannot be renamed. There is no prompt that closes this; only
closes **not showing**.

### THE THIRD door — found later, and this doctrine underestimated it

The measurement on 2026-08-05 found an origin that is not in the table above and that **does not close
escondendo a ferramenta**:

> "The most recent executions gave an error in the webhook action: `unsafe_url:https_required`"

This didn't come from `description` or `name`. It came from the **DATA that the tool returned**. One
Chatter who doesn't see any tool, but receives raw payload, continues to leak.

In the same response, **UUIDs loads of users** arrived on the client's screen — *data* leak, no
of vocabulary, and that the detector does not pick up by drawing (`uuid` in the list is the word, not the value).

The text below just said *"with return already translated"*, en passant. **Not a detail: it's the third
door, and it requires its own projection layer** (spec 16 §4).

---

## The medicine already exists on this base, in miniature

Before proposing something new: `inbound-turn.ts` **already solves this class of problem** in three
points, and the proposal is to generalize what he does.

**1. Speaking is a deliberate act, not a byproduct.**
`send_message` is tool; **loose text from the model is discarded**. There is already a separation between "the
model thought" and "the customer received".

**2. What cannot depend on model memory is imposed by the runtime.**
The closing shift (`purpose: 'checkpoint'`) runs **always**. The comment of the file itself
says why, and it is the sentence that supports this entire proposal:

> *"tool `update_checkpoint` would depend on the model remembering to call it; the closing call
> always happens"*

**3. The DECLARA model in business language; the TRANSLATE code for operation.**
`update_lead_state`: the model clearly marks progress; the state machine validates and the advance
it is **mirrored** in the CRM. The model doesn't move the card — it says the person moved forward. And the schema is
**wide for the SDK, whitelist `.strict()` in the code**: forged field becomes *teaching the model*, never
strip silencioso.

**The proposal is to apply these three principles to the rest of the ~40 operations.**

---

## O desenho

### Turno 1 — o Conversador

- **Context:** brand voice, product knowledge, service rules. **Zero name of
tool, zero table names, zero system vocabulary.** He doesn't know that a CRM exists.
- **Tools:** only those that answer customer questions (knowledge, conversation history), and
**with already translated return** — no `last_change_actor_kind` in the payload it reads.
- **Output:** two separate things — the **message** to the lead, and a **statement of intent in
business language**: "want to reschedule", "withdrew due to price", "I promised to return on Tuesday".

### Turno 2 — o Operador

- **Trigger:** imposed by the runtime, such as checkpoint. **Always runs**, even when the
Conversador didn't think that was the case.
- **Context:** the lead's state + the statement + the history. Knows ~40 operations.
- **Output:** tool and registry calls. **Do not write a line that goes to the lead** — there is no
channel for this.
- **Where they live:** move stage, schedule, open case, schedule return, request handoff, and capabilities
of W4 operation.

### The contract between them

**JSON validated by Zod, never prose.** Prose contaminates; scheme no. The contract already exists
half at `lead_checkpoints` (commitments, objections, `next_action`, rolling summary) and
`lead_state` (internship). What remains is to declare it as **the border** between the two shifts, instead of
of by-product from a single shift.

---

## The mistake almost everyone makes here

**Let the Conversator call the Operator.** This returns the entire problem: it depends again on the
model remember, and a turn in which he "didn't think it was necessary" is a lead that didn't go through the pipeline, in
silence.

The Operator is triggered by **event** (`event_log` + worker, the pattern that this base already uses throughout
place), not by decision of the previous round.

---

## The network, which is not the cure

A new gate in `lib/agent-engine/guardrails/before-send.ts`: **internal vocabulary leak**.
Fail message containing tool name (`crm_*`), table name, or system term
(`role`, `manager`, `pipeline`, `webhook`…), with **instructive veto** back to the template — the default
that the chain already uses.

⚠️ **This is a network, not a solution.** The cure is for the Conversator to never have seen that vocabulary. But the
gate has an immediate and independent value: **transforms "I think it leaks" into a number**, measured in
production, before any refactoring. That's where we start.

---

## How does this stay alive (the invariants)

| invariant | how this architecture fulfills it |
|---|---|
| **1 · nothing is an island** | Conversator → Operator → CRM → timeline → human → next shift context. Each piece with input and output. |
| **2 · continuity in both directions** | the Conversator's statement is the structured input that the human reads in the handoff **and** what the Operator consumes. One artifact, two readers. |
| **3 · visible log** | every Operator decision issues `crm_lead_activities` — appears on the timeline, not just in the bank. |
| **4 · nothing dies without a next step** | the Operator runs **always**; a turn without action is a recorded decision, not an oblivion. |
| **5 · information with purpose** | the leak gate doesn't just stop: it gives the model what to do instead. |
| **6 · configuration has surface** | Operator unable to act (paper, data missing) → inbox/case item, never `return` muted. |

**Metrics that do not exist today and now exist:** action rate per turn, vetoes per gate,
shifts in which the Operator wanted to act and was unable to. If he stops acting, someone will see.

---

## Build order — each step counts on its own

**1. Gate de vazamento no before-send.** ✅ **FEITO** (`internal_vocabulary`, cadeia v6). Entregou o
number: **30% with operator prompt, 0% with service prompt**. *Sign of success accomplished.*

**2. Explicit state contract.** Promote the checkpoint to the declared border between the two
roles, with Zod and test. Still just one shift. *Signal: the contract exists and is validated.*

**3. Operation shift imposed, consuming event.** The Operator starts running in parallel to what already
exists, without taking anything away from the Conversator — comparable side by side. *Signal: the Operator acts in cases where
that the single shift did not work.*

**4. Remove CRM tools from Conversador.** Only after step 3 is covered.
*Signal: the leak measured in step 1 goes to zero due to absence, not due to filter.*

Reverse order breaks the product in half.

---

## What does this solve for W4

The 15 capabilities of "organizing the operation" gain **hand**: the Operator is the one who uses them. And the question
that was left without an owner — *"who talks to the agent so he can organize the house?"* — ceases to exist:
the answer is not "someone talks", it is **"the system operates alone, by event, and records everything"**.
