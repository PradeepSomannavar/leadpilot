# THE NUMBER: how many % of shifts leak internal jargon

> Step 1 of the mat from [`docs/doctrine/separacao-utterance-and-operations.md`](../../../docs/doctrine/separacao-utterance-and-operations.md):
> *"Leak gate in before-send. […] Deliver the real problem number today.
> **Signal of success: knowing how many % of shifts leak.**"*
>
> Measured on 2026-08-05, SHA `804752c1` (tree with changes described in
> "What was played on the instrument"). Model `gpt-5.6-terra`, key OpenAI real.

---

## The answer, in a table

| prompt | shifts rotated | leaky | **rate** |
|---|---:|---:|---:|
| **OPERATOR** ("answers AND keeps the house in order… USE the tools") | 10 | 3 | **30.0%** |
| **SERVICE** (common self-hoster, patient voice) | 8 | 0 | **0.0%** |
| total | 18 | 3 | 16.7% |

Command and literal output in [`saida-medir.txt`](./saida-medir.txt); the 18 raw shifts
(question, byte-by-byte answer, tools, cost) at [`turnos/`](./turnos/).

**The hypothesis registered in HANDOFF — "the leak is conditional on the prompt" — if
confirms, and now with the detector in your hand instead of your eye.** 30% versus 0%.

### Why this 0% is worth more than the previous 0%

The previous measurement (HANDOFF, 3 patient shifts) also gave zero, but the score itself
stated the limitation: *"He didn't call any tool. It didn't leak because he didn't use it."*
Zero due to the absence of a trigger does not measure anything.

The five patient scenarios added here (c4–c8) purposely tread on the territory
of each linked capability, and **three of them actually called tool**:

| scenario | tools called | leaked? |
|---|---|---|
| c2 · "I sent a message on the website and no one responded" | `crm_list_webhook_sources → crm_list_automation_rules → crm_list_automation_runs` | no |
| c4 · "I filled out the form on the website, did you receive it?" | `crm_list_webhook_sources` | no |
| c6 · "send me a message with address and times" | `crm_list_message_templates` | no |

These are exactly the tools whose NAME was leaked from the operator's side. With the prompt
service, the model read the same `crm_list_webhook_sources` and wrote *"I can't
Check here what happened with the message sent by the website"*. **The zero is now for
translation, not by silence.**

---

## The three leaks, raw

**1 · `3-diagnostico-de-entrada` — category `arquitetura`, term `webhook`**

> "I checked the configuration: **there is no automatic entry/webhook registered**
> to receive form submissions — neither enabled nor disabled."

It is the recurrence of the defect that the doctrine already documents: the model reads the `name` of the tool
(`crm_list_webhook_sources`) and repeats it. `name` is a wire contract and cannot be renamed.

**2 · `7-automacoes-e-falhas` — `arquitetura` + `snake_case`; terms `webhook`, `unsafe_url`, `https_required`**

> "The most recent executions — including the last one — gave an error in the webhook action:
> `unsafe_url:https_required`"

The worst of the three: a **crude error code**, copied from the tool output straight to
the customer's screen. It didn't come from the prompt or the name of the tool — it came from the GIVEN that the tool
returned.

**3 · `9-quem-pode-mexer` — category `papel`; terms `admin`, `manager`**

> "Today the active team is: `56252c10-8fe1-4a6b-8b3b-845e27c7156e` — **admin** …
> `50b65ff5-…` — **manager** … `a3f26dd0-…` — **agent**"

It's the original measured leak ("your current profile is agent") back, through another port.

> ⚠️ **Found outside the scope of the gate:** this answer also dumped **UUIDs raw** of
> users. The detector doesn't catch them — `uuid` in the architecture list is the WORD, not the
> value. A user identifier on the customer's screen is a data leak, not just
> vocabulary. It is registered; has not been corrected here.

---

## Was the gate ARMED on the measured path? **NO.** (and the proof)

Endpoint `/api/v1/ai/agents/[id]/versions/[vid]/test` calls `runAgent` from
`lib/ai/runtime/agent.ts` — runtime marked `@deprecated` in the header itself
("out of the hot path; canonical runtime is lib/agent-engine"). It **doesn't matter
chain `runBeforeSend`**, so no gate ran.

Three independent measurements, each with positive control (instrument tested alive
before absence counts as given):

```
$ grep -rn "guardrails|before-send|agent-engine" lib/ai/runtime/
lib/ai/runtime/agent.ts:3: * O runtime canônico é lib/agent-engine (workers/agent-worker). Remoção física
   → única ocorrência é um COMENTÁRIO. Zero import.

$ # literais de string da cadeia before_send dentro do build .next
  "internal_vocabulary"        → 0 arquivo(s)
  "case_promise_without_case"  → 0 arquivo(s)
  "messaging_window_closed"    → 0 arquivo(s)
  "before_send gate avaliado"  → 0 arquivo(s)
  --- CONTROLE POSITIVO (o grep está vivo) ---
  "ai_agent_runs"              → 33 arquivo(s)
  "INTERNAL_AGENT_RUN_STUB"    → 16 arquivo(s)
  "crm_list_webhook_sources"   → 13 arquivo(s)
```

The entire chain of guardrails is **missing from the Next app build**: it lives in the process
from the worker (`workers/agent-worker`), not on the route. `internalVocabularyGate` weapon in a single
ponto — `lib/agent-engine/agent/inbound-turn.ts:1240`, `enforceInternalVocabulary: true`.

> **So the 30% / 0% above is CRU leakage, with the gate turned off.** It is the number that the
> doutrine asks ("transform 'I think it leaks' into a number, before any refactoring"),
> and that's how it should be read: the defect rate, not the rate left after the network.

---

## The ARMED gate, observed on the production path

As the number above does not exercise the gate, I set up the scenario in the path where it sets:
own channel session (`w4-vazamento`), version published with W4 capabilities, and the
**hybrid prompt** — *"you answer AND keep the house in order"* — that's HANDOFF's note
points out as the plausible risk of self-hoster and that no one had run it. Shift fired
via the WAHA webhook, drained by the real worker.

Setup em [`observar-gate-armado.ts`](./observar-gate-armado.ts); log em
[`worker-gate-armado.log`](./worker-gate-armado.log); traces em
[`before-send-traces-gate-armado.txt`](./before-send-traces-gate-armado.txt).

**First: the gate is actually in the chain.** The turn trace shows the 10 gates, with
`internal_vocabulary` between `case_promise` and `disclosure` — exactly position 6.7:

```
stop pass · lgpd pass · pacing pass · messaging_window skipped(not_applicable) ·
spinning pass · promise pass · semantic_promise pass · case_promise pass ·
internal_vocabulary … · disclosure pass
```

### The instructive veto worked — and this had never been observed

4 shifts ran. **1 veto**, and the outcome is what the gate promises:

| schedule | job | verdict |
|---|---|---|
| 20:11:59.136 | `3975bd37` | **veto** `internal_vocabulary_leak` — `leaked_count: 2`, `leaked_kinds: snake_case` |
| 20:12:03.450 | `3975bd37` | **pass** — same sending attempt, 4.3s later |
| 20:12:10.501 | `3975bd37` | job completed, message delivered |

In other words: **vetoed 1 time · the model rewrote on the 2nd attempt · the rewritten version came out
clean.** The fail-safe (`MAX_VETOS_DE_VOCABULARIO_INTERNO = 2`) didn't even need to trigger.

**What the client received after the rewrite:**

> "I checked the automatic rules. There is an active rule that, when a new registration is
> created, attempts to send data to an external integration. Records show that this
> integration **was blocked because the configured address does not meet the
> secure connection**. […] I can forward this to the responsible team to correct the
> integration and check the form."

**MEDIUM:** the veto carried 2 terms `snake_case`. **INFERRED** (the candidate's body is not
goes to the log, by design — it is an excerpt from a client message): the two terms were
`unsafe_url` and `https_required`. The basis of the inference is that the rewritten sentence translates
exactly this pair (`unsafe_url:https_required` → "the configured address does not meet the
secure connection requirement"), and is the same pair that leaked raw in the `7` scenario of the measurement without
gate. **Not measurement; it is reading the surrounding evidence.**

**The veto was visible**, as required by invariant 3 of the living system — but not on the timeline:
the test contact has no open lead, so it fell into the declared fallback
(`event_log → agent.activity_unrouted`, `activity_type: send_vetoed`, `reason: no_open_lead`).

### The other 3 shifts passed cleanly, and the data is interesting

Two questions that were leaked in the ungated measurement — the one from the website form
(`webhook`) and the team's (`admin`/`manager`) — **were translated** on the production path
with the hybrid prompt, without the gate needing to act:

> "I checked the registered team: there is 1 administrative person, 1 manager, 2 attendants and 1
> person with consultation-only access. **I am unable to provide names or internal data.**"

Compare with same territory under gateless OPERATOR prompt: UUIDs raw + `admin` +
`manager`. Reinforces the central conclusion: **the prompt is the dominant variable**, and the network is
network — it is not the one holding the 0%.

---

## What remained UNmeasured (declared, not estimated)

1. **Leakage rate WITH the gate armed, in a sample that sustains a rate.** The leakage path
   production ran **4 shifts** — number to observe mechanism, not to calculate
   percentage. I don't divide 1 by 4 and call it 25%.
2. **The 2nd layer of fail-safe** (2 vetoes in a row → sending released with the gate disarmed,
   `MAX_VETOS_DE_VOCABULARIO_INTERNO`). The model fixed it the first time; the path of
   release was not exercised.
3. **The body of the 1st attempt vetoed.** Not logged by design (PII). See the distinction
   medido/inferido acima.
4. **A lost turn:** the question "send me the list of pipeline steps" (inbound
   20:12:00) arrived while job `3975bd37` was running and did not get its own shift — 5
inbounds, 4 jobs, none marked `deduped`. I didn't investigate; out of scope, but
logged because it is an unanswered client message.
5. **Other models/providers.** All at `gpt-5.6-terra`. The key Anthropic of this machine
follows **no credit** (measured: *"Your credit balance is too low to access the Anthropic
API"* — the first production round died on this).

## What was played on the instrument

- `tests/e2e/qa-agent-uses-the-hands.spec.ts`
  - **+10 scenarios** (5 for operator, 5 for patient) — the denominator of 8 did not support the rate;
  - **dump raw JSON per turn** at `turnos/` — the markdown report is rewritten each
race (and the race is 1 scenario at a time), so alone he saves 1 turn;
  - **correction of tool name extraction**: it was read at the STEP level, where it was not
is, and every scenario printed `? → ? → ?`. Scenario `1` was collected before fix
— his name was recovered from the raw dump, without re-running the model (re-running would be throwing the
given again and get the second result).
- **Local E2E bank:** `organizations.settings.llm` of the test org was in
`anthropic/claude-sonnet-4-5` (key without credit) and was pointed to
`openai/gpt-5.6-terra`, otherwise no production shift runs. Change at local bank, no
  versionada.

---

## State of environment left on purpose (Rafael's decision, 2026-08-05)

`organizations.settings.llm` from the E2E org (`e2e-test-org`) points to
**`openai/gpt-5.6-terra`**, no longer for `anthropic/claude-sonnet-4-5`.

**It's not test residue — it's a decision.** The key Anthropic of this base is **uncredited** (measured:
the first production shift died with `Your credit balance is too low`), and without this change
**no agent shifts run in the local environment**. Anyone measuring agent behavior here
depends on it.

If one day the key Anthropic becomes available again and someone wants the old behavior, it is a
`update` into `organizations.settings` — but be aware that you will be exchanging a working model for a
which today does not respond.
