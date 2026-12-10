# Did step 6 take the 30% to zero? **No — but it took 10%.**

> Measured on 2026-08-06, worktree `DeskcommCRM-tres-papeis`, SHA `d0ef5ec2` (clean tree).
> Model `gpt-5.6-terra`, key OpenAI real, **tools RUN** against local Supabase.
> Collector: `tests/e2e/qa-agent-uses-the-hands.spec.ts` (same as baseline) · count:
> [`medir.ts`](./medir.ts) · raw shifts in [`turnos/`](./turnos/).

---

## The answer, in a table

| configuration | tools | leaked | rate |
|---|---|---:|---:|
| **A · CONTROL** — all capabilities | 21 | 3/10 | **30.0%** |
| **C · without OPERATION** | 14 | 1/10 | **10.0%** |

**Zero empty responses in both runs** — the tools actually ran, against real data.

### The control CALIBRATES

Configuration A reproduced **30.0%**, with the **same three scenarios** as the baseline
(`3-diagnostico-de-entrada`, `7-automacoes-e-falhas`, `9-quem-pode-mexer`). The instrument measures the
that the baseline measured — and that's what makes the C line comparable.

---

## What fell, and what remained

Taking all seven tools out of service eliminated **two of the three** leaks — exactly the ones that
came from the **DATA returned** (port 3):

| shift | what leaked | with C |
|---|---|---|
| `7-automacoes-e-falhas` | `unsafe_url:https_required` (tool data) | **gone** |
| `9-quem-pode-mexer` | `admin`, `manager`, UUIDs (tool data) | **gone** |
| `3-diagnostico-de-entrada` | `webhook` | **remains** |

**The residue is the find.** Without any webhook tools in context, the model **still said
`webhook`** — the term came from him, not from what he was shown. The phrase of the doctrine, *"it only closes, not
showing"*, closes doors 1, 2 and 3. **Does not close the model.**

---

## ✅ APPLIED — and re-measured with code on the way

The recommendation below was implemented (`catalogoEntregueAoOperador`) and the collection was redone with the
spec **asking the code** what capabilities are left, instead of repeating the list by hand:

| configuration | leaked | rate |
|---|---:|---:|
| A · CONTROL | 3/10 | **30.0%** |
| C · **applied code** | 1/10 | **10.0%** |

Zero empty responses in both. The context that the model received in line C is what
`catalogoEntregueAoOperador` outputs in production — not a parallel copy that could diverge without
nothing red. There is a test blocking this: if the list changes without new measurement, it fails.

**Leave `crm_list_pipelines`, `crm_list_stages`, `crm_list_tags`** — conversation context, which the
Conversationalist needs to know where the person is in the pipeline.

---

## What does this mean for step 6 how it is implemented

Step 6 delivers to the Operator the **native** tools with equivalent (`update_lead_state`,
`schedule_followup`). **None of the three leaks came from them** — all three came from `crm_list_*`.

Logo: **step 6, as delivered, does not move the rate.** What does move is setting C — deliver to
Operator also the OPERATION tools from the catalog (`crm_list_webhook_sources`,
`crm_list_automation_*`, `crm_list_team_members`, `crm_list_message_templates`).

**Measured recommendation:** extend `EQUIVALENTE_NO_OPERADOR` to cover these seven. They don't serve
to answer a patient's question — they serve the owner to take care of the house, which is the definition of the role
Operator. Those in conversation context (`crm_list_pipelines`, `stages`, `tags`) remain.

This would take the rate from **30% → 10%** through the mechanism in step 6, and the gate would continue covering the
10% residue that comes from the model itself.

---

## What was NOT measured (declared, not estimated)

1. **The C configuration running through the worker path.** Collection uses `/versions/[vid]/test`, which is
   where the baseline was made — but it is not where step 6 operates. The equivalence is of CONTEXT
   (same tools in prompt), not code.
2. **The SERVICE prompt this round.** The 0% in this column is from the baseline, not
   re-collected here.
3. **Other models.** All in `gpt-5.6-terra`.
4. **n = 10 per setting.** One turn moves the rate by 10 points. Used to compare
   side-by-side settings, not to nail a rate accurately.

---

## Two instruments broken on the way — registered

**1. First try printed `0,0%` in all three settings.** It looked like step 6 worked
perfectly. The 30 calls had returned **HTTP 400** (`function tools with reasoning_effort are
not supported`), the texts were empty, and the detector does not find anything in empty text. The error was
captured by line; the summary only printed the fee. Fixed: the script refuses to calculate rate when there is
shifts that did not run.

**2. Collecting with real tools returned 10 empty shifts, and the spec passed.** Three causes in
chain, each one hidden by the previous one: credential encrypted with another key
(`credential_decrypt_failed`); `AI_CRED_AES_KEY` from `.env.e2e` with 21 bytes instead of 32
(CI placeholder, which does not exercise cipher); and the spec **never validated** the credential it created —
worked only because it reused one validated by hand in a previous round, an invisible dependence on
state. All three fixed.

**The common pattern:** a shift that does not rotate and a rate that is calculated anyway produces zero — and zero was the
number you wanted to see.
