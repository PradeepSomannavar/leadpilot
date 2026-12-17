# Spec 16 — The three roles of the agent

> Executes [`docs/doctrine/separacao-utterance-and-operations.md`](../doctrine/separacao-utterance-and-operations.md),
> now with the number measured and product decisions closed.
> Sister doctrine: [`sistema-vivo.md`](../doctrine/living-system.md).
>
> Base measurement: `origin/main` = `0a85d251`, clean tree.

---

## 1. The problem, with number

An agent who **talks to the lead** and **operates the CRM** in the same context suffers contamination that is not
has prompt output. The cycle is known and reproducible:

- the prompt **doesn't teach** how to operate → it responds well and doesn't change anything;
- the prompt **teaches** → he moves, and tells the lead that he moved.

**This is no longer a hypothesis on 2026-08-05.** 18 shifts with `gpt-5.6-terra`, one per race,
gate disarmed (raw leak), report in
[`evidence/ai-360-w4/measurement-leak/REPORT.md`](../../evidence/ai-360-w4/measurement-leak/REPORT.md):

| prompt | shifts | leaky | rate |
|---|---:|---:|---:|
| **OPERATOR** ("answers AND keeps the house in order… USE the tools") | 10 | 3 | **30.0%** |
| **SERVICE** (patient voice, common self-hoster) | 8 | 0 | **0.0%** |

Zero counts: five of the eight scenarios intentionally step into the territory of capabilities and **three
they called it a real tool**. Zero for translation, not for silence.

**The conclusion driving this spec: the prompt is the dominant variable.** It's not the model that's bad,
it is not the network that holds the 0%. It's just that teaching how to operate and asking not to talk about it are orders
contradictory data given in the same place.

### 1.1 There are THREE leak ports, not one

The doctrine provided for two. The measurement found the third one, and it changes the design:

| # | door | measured evidence | closes as |
|---|---|---|---|
| 1 | **`description` da tool** | `"…(webhook_sources)"` → *"no automatic contact entry (webhook)"* | do not show the tool |
| 2 | **`name` da tool** | after cleaning the description, it returned to `crm_list_webhook_sources` | do not show the tool — `name` is a wire contract, it is not renamed |
| 3 | **the DATA that the tool returned** | *"there was an error in the webhook action: `unsafe_url:https_required`"* | **return projection** — hiding the tool is not enough |

> **Port 3 is the one that the doctrine underestimated.** It said "with feedback already translated"; the measurement
> showed that raw return is an independent and equally powerful source. A conversationalist who doesn't
> sees no tool but receives raw payload continues to leak.

**Adjacent find, same family:** the answer `9-quem-pede-mexer` poured **UUIDs raw
users** on the customer screen. It's not vocabulary — it's **internal data**. The leak detector CATCHES uuid by SHAPE (the E2 rule of
> `vazamento-interno.ts`, since 2026-08-05) — but this is NETWORK, it does not cure: it blocks the
> message already written and uses a veto, while projection (§4) prevents the data
> get to the model. The previous sentence in this line said that the detector does not pick up uuid
> "by design", and instructed the reader not to rely on a network that exists.
---

## 2. Closed decisions

Approved by Rafael on 2026-08-05. Each one with what it excludes.

| # | decision | consequence |
|---|---|---|
| **a** | **One unit, three roles** | there are not 3 agents on the list. "The clinic's SDR" is one thing; Intent Router Keeps Choosing Drive |
| **b** | **Operator runs AFTER sending** | the lead never waits for the CRM. The promise becomes a registered obligation that the Operator discharges; failure becomes an item at Central, never silence |
| **c** | **Operator off ≠ registration off** | see §2.1 |
| **d** | **2 correction attempts, then human handoff** | silence is never an option |
| **and** | **Cost accepted** | +1 call per shift with Operator on. This Is Why Disconnecting Really Exists |
| **f** | **Context projection layer** | own work, not a gift from another task (§4) |
| **g** | **UI can be rearranged** | today's 6 tabs saw the structure of §6 |

### 2.1 What does "disconnect the Operator" mean (decision c)

The Conversator's statement **is already business language** — "I promised to return on Tuesday", "he gave up
for price." Turn `update_lead_state`, schedule the promised follow-up and issue the activity in the
timeline is **deterministic translation of the contract, without LLM**.

Portanto:

| with Operator **on** | with Operator **off** |
|---|---|
| basic record (status, follow-up, timeline) | **idem** — by code, not by model |
| judgment on the 51 capabilities of the catalog: open case, distribute attendant, mark, create stage, change automation | **absent** |
| cost: +1 model call per turn | cost: zero additional |

**Turning off the Operator cannot produce a mute agent for the system.** An agent that chats and
leaves no trace violates invariant 4 of the living system (nothing dies without a next step). The screen will say
exactly this, without jargon: *"it continues recording the basics alone; what you turn off is the
ability to change the operation."*

---

## 3. The three roles

### 3.1 Conversationalist — talks, and that's all

- **See:** brand voice, product knowledge, service rules, history **projected**
  (§4), lead memory.
- **Does not see:** tool name, table/column name, access role, error code, UUID.
  He doesn't know there is a CRM.
- **Tools:** `send_message`, `get_lead_context`, `search_knowledge`, `get_lead_note`,
  `read_skill_reference`. Reading and speaking — **no writing**.
- **Output:** two separate things — the **message** and the **statement** (§5).

### 3.2 Operator — operates, never speaks

- **Trigger:** event (`event_log` + worker), imposed by the runtime. **Runs whenever** the shift has CLOSED (the checkpoint exists) and the paper is
  connected, even when the Conversator has not declared anything. Turn that dies before
  closing does not generate Operator in that attempt; if the job dies for good, the loop closes
  by `job_dead` critic at Central.
- **See:** lead status, statement, history, 51 catalog capabilities.
- **Tools:** those for writing the catalog MCP + the native ones for operation (`update_lead_state`,
  `schedule_followup`, `save_lead_note`, `open_human_case`, `provide_case_update`).
- `followup.callback_enabled=false` hides return creation only (`schedule_followup` /
  `crm_schedule_followup`) in both roles. Consultation, cancellation and registration in flow
  configured maintain their own rules; Appointment scheduling is not a callback.
- **There is no channel.** `send_message` does not exist in his toolset. It's not a prompt rule — it's an absence.
- **Output:** tool calls + registration. A turn with no action is **"nothing to do" recorded**,
  never a silent `return`.

> **The Conversator NEVER calls the Operator.** This would return the entire problem: it would again depend on
> the model remembers, and a turn where he "didn't think it was necessary" would be a lead standing silently.
> It's the same reason why the closing checkpoint is imposed by the runtime and not by tool.

### 3.3 Security — check before leaving

**It's not a generic third LLM reviewing everything.** It's the configuration surface of the chain that already
exists, plus classifiers where the rule does not reach.

| layer | nature | cost | status |
|---|---|---|---|
| 10 gates of `BEFORE_SEND_GATES` (v6) | deterministic | zero | **ready** |
| semantic promise | LLM auxiliary | 1 call/send | **ready**, opt-in; considers [evidence consulted in shift](promises-with-evidence-queried.md) |
| jailbreak (inbound) | LLM auxiliar | 1 chamada/turno | **pronto**, opt-in |
| vocabulary leak | deterministic | zero | **ready** (`internal_vocabulary`) |

What's missing is **surface**: today the business owner doesn't know that he has 10 gates, and the model knobs
auxiliaries come from `.env`, not the screen.

> **Why not a generic LLM reviewer:** a deterministic gate is auditable, costs zero, has
> trace per line and doesn't hallucinate. An LLM reviewer on every message doubles cost and latency and can
> himself makes mistakes. Model call only where rule does not reach — which is exactly where the two
> semantic layers are already in place.

---

## 4. Projection — what closes the door 3

Pure layer between the return of any reading and the Conversator's eyes. Input: raw payload.
Output: facts in business language.

**Regras:**

1. **Allowlist, never denylist.** What is not declared as projectable does not pass. A denylist
ages with each new column; an allowlist fails closed.
2. **No identifiers pass through.** UUID, numeric id, `external_id` — Chatter does not need
them to talk to, and that's exactly where the UUIDs reached the client.
3. **Error becomes a consequence, not code.** `unsafe_url:https_required` → *"integration is
configured with an address that is not secure"*. The map lives in code, with testing.
4. **Tenant label expires.** Step called "Awaiting payment" is customer vocabulary and passes
whole; `stage='qualifying'` does not pass.

What the **Operator** sees is not designed — he needs raw data to operate, and has no channel to
vazar.

---

## 5. The contract between the roles

**JSON validated by Zod, never prose.** Prose contaminates; scheme no.

The contract already exists in half: `lead_checkpoints` (commitments, objections, `next_action`, rolling
summary) and `lead_state` (stage). This spec **promotes the stated boundary** and adds the
missing field: the turn's **declaration of intent**.

```
DeclaracaoDoTurno {
  intencoes: Array<{
    o_que: string          // linguagem de NEGÓCIO: "quer remarcar", "desistiu por preço"
    evidencia: string      // trecho da conversa que sustenta
  }>
  promessas: Array<{
    o_que: string          // "vou verificar com a equipe e te retorno"
    prazo: string | null   // ISO-8601 quando houver
  }>
  nada_a_declarar: boolean // explícito: o turno não teve intenção nem promessa
}
```

**`nada_a_declarar` is field, not absence.** The difference between "the Conversator evaluated and there was no
nothing" and "the Talker forgot" is the difference between a living system and a silence — and a field
optional with default (`false`) is the default of this repo for wire which now distinguishes new state.

**Every declared promise is an obligation.** The Operator pays it off or records why he was unable to do so.
Promise without payment and without registration is the defect that this spec exists to kill.

---

## 6. A UI

Reorganization of the current 6 tabs. The axis is **information discipline**: nothing goes unnoticed, and each
control tells you where it impacts.

```
┌─ Identidade ──────────── quem é, por qual número atende
├─ 🗣  Conversador ──────── voz, instruções, modelo, estilo de resposta
│                          "o que o cliente vê"
├─ 🔧  Operador ─────────── [liga/desliga] modelo, capacidades por pacote
│                          "o que acontece no sistema depois"
├─ 🛡  Segurança ────────── [liga/desliga por camada] os 10 gates, visíveis
│                          "o que é conferido antes de sair"
└─ Provas ──────────────── Teste · Execuções · Capacidades · Histórico
```

**Three screen rules:**

1. **Each role shows the tools IT has** — not a single list of the entire catalog against
a single roof.
2. **The ceiling is no longer a problem.** Today the Conversator carries the 12 natives plus those from
catalog in a single prompt. Separate: Talker ≈5, Operator ≈45. **This fixes a bug
existing, it is not a side effect.**

⚠️ TWO STATEMENTS FOR THIS ITEM WON, and both measured against a ruler that no longer exists:
(a) the ceiling was 20 and became **25**, when the product owner was left with no way to connect the
scheduling capabilities in a full agent — why is next to the constant in
`lib/mcp/tools/selection-by-package.ts`; (b) the e2e `capacidades-do-agente.spec.ts` **is not
outside the CI**: it runs at `SPECS_PARTE_2` of `.github/workflows/e2e.yml`, and `e2e` is status
mandatory check. Anyone planning the division of roles against this item checks both in the
source before.
3. **Shutting down says the consequence**, in clinic owner's PT-BR, not "disable operator agent".

### 6.1 The "Test" button lies today — and that's in scope

`/api/v1/ai/agents/[id]/versions/[vid]/test` calls `runAgent` from `lib/ai/runtime/agent.ts`, marked
`@deprecated`, which **doesn't matter `runBeforeSend`**. Measured: the entire chain of guardrails is
missing from the Next app build — it lives in the worker process.

**Consequence for the product:** the self-hoster tests it on screen, sees clean behavior, publishes, and
production behaves differently. It's fail-in-green in the first impression way — the category of
most expensive defect in a product that the person installs alone.

There's no point in having an impeccable configuration screen if the button that validates it doesn't exercise what it runs.

---

## 7. Living System — completed checklist

| invariant | how this architecture fulfills |
|---|---|
| **1 · nothing is an island** | Conversator → statement → Operator → CRM → timeline → human → next shift context |
| **2 · continuity in both directions** | the declaration is the structured input that the human reads in the handoff **and** what the Operator consumes. One artifact, two readers |
| **3 · visible log** | every Operator decision issues `crm_lead_activities` — appears on the timeline, not just on the bank |
| **4 · nothing dies without a next step** | the Operator always rotates; `nada_a_declarar: true` is a registered decision, not forgetfulness |
| **5 · information with purpose** | the veto gives the model what to write instead, not just the negative |
| **6 · configuration has surface** | Operator unable to act (paper, missing data) → inbox item, never `return` mute |

**Metrics that come into existence:** action rate per turn, promises declared vs paid, shifts
in which the Operator wanted to act and was unable to. If he stops acting, someone will see.

---

## 8. Construction order

Each step is worth it alone. **Reverse order breaks the product in half.**

| # | step | status | success sign |
|---|---|---|---|
| **1** | Leak gate at `before-send` | ✅ **done** (`0a85d251`) | **30% / 0% measured** |
| **2** | Explicit state contract (§5) | ⬜ | the statement exists, is validated by Zod, and a turn without it fails |
| **3** | Context projection (§4) | ⬜ | raw payload does not reach Conversador; test with the real `unsafe_url:https_required` |
| **4** | Operator is born by event, in parallel | ⬜ | it acts in cases where the single shift did not — comparable side by side |
| **5** | UI of the three roles (§6) + `Testar` on the real path (§6.1) | ⬜ | the self-hoster configures the three knowing what each one does |
| **6** | Remove the writing tools from Conversador | ⬜ | **the leakage measured in step 1 goes to zero due to absence, not due to filter** |

Step 6 is the last one on purpose: it is only safe after step 4 is actually covering it.

---

## 9. Non-goals

- **Do not** transform the 10 deterministic gates into an AI agent (§3.3).
- **Don't** let the Conversator call the Operator (§3.2).
- **Do not** rename any tool — `name` is a wire contract, agents published on client VPS
  o referenciam.
- **Don't** confuse the two axes: the Intent Router chooses **which unit** serves the subject; you
Roles are the division **within** a unit. The two live together.
- **No** resolve here the two adjacent findings recorded in the measurement: the inbound that did not win
own shift (5 messages, 4 jobs, none `deduped`) and the 2nd layer of leakage fail-safe,
not exercised. They are tracked, out of scope.
