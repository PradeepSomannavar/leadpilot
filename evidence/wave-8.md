# Wave 8 — the agent pipeline and the tenant pipeline · 2026-07-25

## Scenarios 25 and 26 — the agent moves the card, in any vocabulary

![the card before, in First Contact](wave8-agente-move-antes.png)
![the card later, in Proposal sent](wave8-agente-move-depois.png)

The agent thinks in seven fixed steps; the tenant names his own. The bridge is
`crm_stages.agent_stage_hint` (migration 0084).

```
ANTES    o card está em "Primeiro contato"
AGENTE   avança o funil dele para "negotiating"  ·  ninguém toca na tela
~8s      o card está em "Proposta enviada"
```

And the same step falls in different places depending on the niche — which is scenario 26:

| niche | agent asks | the card goes to |
|---|---|---|
| clinic | `negotiating` | **Proposal sent** |
| e-commerce | `negotiating` | **Aguardando pagamento** |
| e-commerce | `qualifying` | **does not move** — pipeline did not declare |

### What the resolver refuses to do

- **Without mapping, it does not move, and there is no fallback due to proximity.** Send the
business to "the closest stage" semantic inventory that the tenant does not
declared, and the user would see a card moving on its own to a place that
no one chose. Pipeline without any hint — the state of **every new clone** —
never moves.
- **Archived internship is not destiny**: disappearing from the board is worse than not moving.
- **Contact with two open businesses**: reuse `resolveActiveLeadForContact`, the
wave 4 decision. Ambiguous does not move at all.
- **Hint ambiguity is not handled**, deliberately: 0084 made it
impossible at the bank. Treating it in code would protect against a state that cannot
exist — and would make the next reader believe that it can.

### The lock that was not requested

Writing is conditional on the **stage of origin**. If a human dragged the card
between reading and writing, the agent does not run over: the result becomes
`ja_esta_la`. Without this, a human decision would be undone in silence, and the
person would see their own gesture reversed without explanation.

### A single grammar

The activity uses the **same** `stageChangeReason` as human drag — "Moved by
First contact for Proposal sent" — with `actor_kind = system`. Who moved
is **field**, not text: two sentences for the same event would make each
reader, each filter and each translation carry both forever.

---

# The preview defect that didn't exist — a retraction, and what it teaches

I interrupted wave 8 to investigate a defect that **I invented**. The record remains
here in full because the error cost more than any delivery of the day: it took the
orchestrator approving a schema migration, and crashed a QA scenario.

## What I reported

That `conversations.last_message_preview` was left behind: **11 outdated conversations,
median 0h, maximum 69 days**. I asked for a trigger to stamp the conversation every
message entered, and it was approved — with two stated consequences (doubling the
realtime traffic, since `conversations` is in the publication; and check if any
the optimistic lock depended on `updated_at`).

## What was real

I compared the conversation stamp to `max(messages.created_at)`. **The system stamps
by `max(coalesce(sent_at, created_at))`** — the time of *sending* on WhatsApp, not the time
in which the line entered the bank. Migration 0027 (conversation unification) adds
like that, and you're right: the inbox sorts by when the customer spoke, not by
when the bank found out.

In the messages that 0027 **reposted**, the two times differ by months — `created_at`
is the import instant, `sent_at` is the real instant.

| ruler | outdated |
|---|---|
| send (`coalesce(sent_at, created_at)`) — the one the system uses | **1 of 28** |
| insert (`created_at`) — the one I used | 11 of 28 |

And the only one left on the right ruler has `external_id` null: **direct insertion, probe
my**. It's not the product.

Proof that this was it, and not a coincidence: the 5 "lags behind WAHA" have `updated_at`
= **07/07 00:16, all, to the minute** — the instant in which 0027 ran (14 conversations
played at that time). They didn't forget to update; were recalculated by
migration, using the shipping rule, and they were **right**. My comparator called the right one
wrong.

## The sign that was on your face

**"Median 0h, maximum 69 days" is not the signature of a mechanism that fails sometimes —
it is the signature of two clocks.** Broken mechanism errs everywhere; changed ruler
It only makes mistakes where the two clocks diverge. I had the diagnosis in the number that
I reported it and passed him by.

## The instrument error that came before

Before the retraction I had already made a mistake once in the same case: I stated that
`lib/waha/ingest.ts` "enters message and never rings `conversations`". He plays — for
`markConversation()`, which calls the PRC `fn_mark_conversation_message`. My Scan
looked for `from("conversations")` **inside the file**, and the ingest gets there via RPC,
through a helper. It's the same family: **scan that looks for the resource loses who
arrive at him through the gates.**

Both writing paths are intact and always have been — API by `update`,
ingest by RPC.

## What remains of real repair

No migrations. What the investigation produced that was useful was:

- **`9d5b1f5`** — `useRealtimeChannel` returned `ultimaEntrega.current`, read ref
inside the render: the number was frozen and the consumer only saw the new value if
*something else* would cause it to fail. It worked by accident (the query redraws when
invalidate) and would fail in the window between delivery and redesign — which is exactly
where the security refetch triggers. He would read an old stamp and indicate divergence
in a legitimate change. The ref now **crosses** the hook boundary; whoever reads is
timer, outside of render. It didn't turn `useState` on purpose: the value would enter the
effect dependencies and the channel would re-subscribe with each event.
- **`f2131b3`** — the redundancy probe deletes what it inserts and **checks how many lines
turned off**. Message inserted directly into `messages` does not go through either of the two
paths, so the conversation does not receive a stamp, and the trail receives the signature of a
preview defect. That's what messed up the measurement.

## Honesty caveat about wave 7 evidence

The safety net evidence was taken **before** `9d5b1f5`. The detector that
they show working is what had the frozen reading. The comparator logic does not
has changed — only the freshness of the data that goes into it — but that is **reasoning, not
observation**, and the difference is precisely the one that should not be blurred.

## Epilogue: the disagreement continued AFTER we settled the column

The orchestrator corrected my retraction: the only one left on the right ruler is not the
my probe (`external_id` null) — is one from WAHA, with **3.317s** of delay. He is
right, and the reason for the disagreement is the topic itself:

**I filtered delay `> 1 minuto`; he measured with zero tolerance.** Her 3s never
could appear on my list, and mine (null stamp, infinite delay) appeared on the
mine by construction. We agreed on *greatness* and continued with different *thresholds* —
**the ruler has two parts, and we had only learned to declare the first.**

And the two measurements were not even on the same bench: when I went to recheck, the orphans of
probe **no longer existed** — someone cleaned them during the break.

### Those 3 seconds are literally two clocks

| origin | clock |
|---|---|
| `ingest.ts:281` — `sent_at = p.timestamp` | device / WhatsApp |
| `ingest.ts:295` — `markConversation(..., now)` | server |
| migration 0027 — recalculates `last_message_at` by `coalesce(sent_at, created_at)` | device |

The **same column** carries different clocks depending on who wrote last:
after a recalculation it is from the device, in normal operation it is from the server. It is not a defect and
I don't propose to change it — the magnitude is irrelevant to the product. It is recorded because
any check that compares these two columns will find seconds of difference that
**they are not a defect**, and failing for that is a false red.

### Repairing the instrument — `98d2222`

`mensagemDeSonda` (in `tests/qa-helpers.ts`, next to `escolherAlvo`) insert **and** call
`fn_mark_conversation_message`, bursting if RPC fails. Returns `apaga()`, which
removes by ID and requires matching exactly one line.

As the probe inserted straight through, **each round planted a false product finding** —
including the "No messages" that QA saw in a conversation that had messages.

### The second retraction came from discipline, not doubt

Investigating why the cleaning of the other probe had failed, I already had the explanation ready and
convincing — "the `LIKE` requires the body to *start* with the brand." I was wrong: the code
in HEAD it already puts the mark at the beginning, I moved it myself during the wave. The orphans were from a
old version. I opened the file due to the moving target law, **not because
doubted** — and it was the same mistake I had just recanted, being reconstructed
from scratch. Discipline caught what doubt would not.

## The eighth lead: identified, and deliberately NOT played

The only suspicious-looking lead left on the board after cleaning:

> **"Title edited by proof 1784986646931"** — org `6e567068`, pipeline CRM Vivo — Clínica

**He is not trash. It's the `Bruno Tavares — protocolo superior` of the seed**, with the title
superscript. The attribution is not a guess — there are three independent signals:

| sign | evidence |
|---|---|
| absence | Of `scripts/seed-crm-vivo.ts`'s 11 titles, **exactly one** is missing from the bench: Bruno Tavares |
| value | the seed defines `valueCents: 4_500_000`; the lead has `4500000` |
| internship | the seed defines `stage: "proposta"`; the lead is in "Proposal sent" |

And the creation hits: `24/07 21:07:32`, the same minute the pipeline was created.

### The title has been restored — and the first version of this section was wrong

**Restored** to `Bruno Tavares — protocolo superior` (lead `10cfabc5`), with the
previous value registered here for reversal: `Título editado pela prova
1784986646931`.

⚠️ **The original version of this section said I would NOT restore**, because the
timeline had `note` today — 17:52 ("poisoned line hunt"), 17:58 and 18:23
— which I classified as "vocabulary from another session." **It was mine.** Both
markers come from `tests/sonda-linha-envenenada.ts` and
`tests/sonda-owner-kind-lote.ts`, probes I wrote myself. QA checked and
gave it back to me.

In other words: I **inferred authorship by style, without running the `grep` that responded** — the
same mistake that the whole day dealt with, committed in the last hour and on my
own work. The caution was right in form and supported by false fact, and
caution on the wrong foundation is not prudence: it is luck with good looks.

What **remains** unknown is the title edition of `13:37`, which passed
via the product path (`source_module=crm`). This doubt is irreducible with the
that exists in the repo — which is why the previous value is written above instead
of lost.

The search that finds the lead **without depending on accentuation**:
`where title like '%1784986646931%'` (ASCII only).

### And the lesson this lead gave for free

The QA reported that he "did not exist at the bank" — and reported in good faith, having
consulted. He didn't find it because **I gave him a broken key**: I write the
Space messages without accents, and the real title has an accent on *í*. Measured in
same bank, at the same time: `like 'Titulo editado%'` → 0; `like 'Título
editado%'` → 1.

**Channel that normalizes text destroys KEY and preserves PROSE.** "Conversion" without useful
it remains readable and no one does anything wrong; identifier without tilde is not *read*, it is
*glued to a query*. And whoever writes doesn't feel the difference, because both
forms remain human-readable — he read an understandable string, it just
it was no longer the same string.

The rule: what the other person will **paste** will be in pure ASCII.
