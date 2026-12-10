---
title: "Technical Spec 34 — Follow-up blocked by lock does not speak to the customer or pass the conversation on to the team"
parent: 00-prd-master.md
type: spec
scope: agent (follow-up shift), sending chain, handover to human, Central
status: draft
version: 0.1.0
owner: arquitetura
created_at: 2026-11-09
related:
  - 15-spec-casos-humanos.md
---

# Spec 34 — Follow-up blocked by lock does not speak to the customer or pass the conversation on to the team

Status: **PROPOSAL**. The code cited is that of `main` in `95f3103d1` (09/11/2026). The state was
measured on that day in a production installation (version 1.104.0), read-only, always filtering by
`organization_id`, in an organization with the "values and negotiation only with the team" lock turned on.

## O problema, em duas frases

1. When the **follow-up** (the AI starting a conversation) writes a text that stops the commercial
bar, the system reacts as if the **customer** had asked about values: it tells him "I'll ask
help someone on the team take care of this with you" and passes the conversation on to the team,
pausing the automatic. In 4 of the 5 cases measured, the customer had nothing waiting for a response.
2. No one can know what was blocked: the text is nowhere to be found, and the card
passage says "The assistant did not have enough confidence to respond", which is not what
it happened.

## What was measured

### At the bank (an organization, 11/09/2026)

| # | Measurement | Result |
|---|---|---|
| B1 | Case conversation messages (client unresponsive since 11/05) | 2, both departures: compliance with the follow-up (05/11) and the notice of passage (09/11 08:02). **None** input |
| B2 | `job_queue` of the case | 1 job `followup_turn` (step `action-5` of the flow); no `inbound_turn` in conversation that day |
| B3 | `agent_turn_traces` of job | `historico_mensagens = 1`; tools: `crm_get_prospecting_site_audit` ok → `send_message` failed ("Response blocked and need for human assistance registered…") → `open_human_case` ok → `send_message` failed (human assistance) |
| B4 | `before_send_traces` of job | 3 lines, all `tipo_envio = 'disparo'`: (1) veto `commercial_restriction`, `restricted_kind = commercial`; (2) the passage notice, which passed all the locks; (3) veto `stop`/`atendimento_com_humano` |
| B5 | `lead_checkpoints` of job | summary recorded by the AI itself: "there was no response from the lead" |
| B6 | Vetoes `commercial_requires_human` in the organization since 11/02 | **5 in follow-up** (`disparo`, 5 contacts) and 3 in response. In the 5 follow-ups, 1 outgoing message was sent up to 2 minutes later; in 2 of them the contact had never written |
| B7 | Where the barred text could be | It is not in `messages`, `send_ledger` (only the warning, and only `body_hash`), `llm_calls` (only sizes and cost), `agent_turn_traces`, `before_send_traces`, `lead_checkpoints`, nor in the worker log (only `gate=commercial_restriction verdict=veto`). On the screen, Agent › Executions › Details shows "No trace available" |
| B8 | Automation rules with `send_ai_message` in the organization | 0 (the automation path, item C6, was only measured in the code) |
| B10 | Lines `send_vetoed` in `crm_lead_activities` for the 8 trade vetoes of B6 (by `source_id` = trace id) | **8 of 8** recorded. Their text: "I did not send: blocked by rule \"commercial_restriction\" (commercial_requires_human)". In the case of B1, the next veto (`stop`/`atendimento_com_humano`, the conversation already with the team) recorded "I did not send: the contact asked to stop receiving messages", and the contact did not request this |
| B9 | In the 5 follow-up vetoes from B6: was there a message from the client **unanswered** at the time of the veto (last input after the last output)? | **4 no** (2 without any message from the customer, 2 with the customer's message already responded to). **1 yes**: the customer wrote and went unanswered for 2 days until the follow-up was carried out |

### In code

| # | Fact | Where |
|---|---|---|
| C1 | The same shift serves `inbound_turn` and `followup_turn`; what changes comes in `input` | `lib/agent-engine/agent/inbound-turn.ts`, comment by `executarTurnoDoAgente` (l. 1907) |
| C2 | The rule "does this turn respond to someone?" already exist: `eTurnoDeResposta(job)` is `true` only for `inbound_turn` and `case_reply_turn` | `inbound-turn.ts:2395` |
| C3 | Veto `commercial_requires_human` on `send_message` and on `send_template` call `passarComercialParaEquipe`, who **always** notifies the customer (`avisarLeadDaEscalacao`, reason `outro`) and passes it on to the team (`performHumanHandoff`, reason `low_confidence`), without looking at the type of shift | `inbound-turn.ts:3271` (definition), `:4410` and `:5014` (calls) |
| C4 | The fixed text follow-up, barred by the same ruler, only marks the step as `skipped` and closes the job: no warning, no passage | `lib/followup/send-fixed-text.ts:228` |
| C5 | The chain already records the sending type: `before_send_traces.tipo_envio in ('resposta','disparo')` | migration `20261004100000_0535_tipo_de_envio_no_trace.sql` |
| C6 | The automation action `send_ai_message`, barred by the same ruler, calls `triggerHandoff`, and `triggerHandoff` **always** notifies the client (`avisarLeadDoCrm`, step 0) | `lib/automation/actions/send-ai-message.ts:235`; `lib/ai/handoff/orchestrator.ts:262–283` |
| C7 | The chain trail specifically keeps **only labels, never the body** ("no PII") | `lib/agent-engine/guardrails/before-send.ts:1834–1838` |
| C8 | The free text of the passage goes to `content`, which the LGPD cascade erases | `lib/escalation/handoff.ts:476–485` |
| C9 | The card reads the reason phrase at `FRASE_DO_MOTIVO`; `low_confidence` = "The assistant was not confident enough to respond" | `lib/escalation/handoff.ts:137` |
| C10 | The reason for the transfer is a closed list at the bank (CHECK of `motivo_codigo` and `aviso_motivo_codigo`); there is no code for "commercial lock" | `supabase/baseline.sql:30346`, `:30383`, `:30439`, `:30448` |
| C11 | The preview (Agent › Test) only proposes **response to a customer message**: the field is "Customer message (sample)", and `kind` is `sandbox` or `assisted` | `app/app/ai/agents/[id]/_components/TestPanel.tsx:267`; `lib/agent-engine/agent/preview.ts:37`, `:179` |
| C12 | The trade lock invariant test only covers `inbound_turn` | `tests/invariants/commercial-restriction-in-send-template.test.ts:170` |
| C13 | The job type **doesn't** say whether the customer is silent: `followup_turn` is also born as a reaction to the customer's response ("The trigger is the lead's response, not the clock") | `lib/followup/apply-inbound.ts:1–4`, `:38–42` |
| C14 | The "unanswered customer messages" rule already exists: incoming ones after the last outgoing one | `inboundsNaoRespondidos`, `inbound-turn.ts:1818` |
| C15 | How the flow step closes after the agent's turn: at the `send_ledger` of the job. With an accepted line, the step counts as sent; without a line, it becomes `skipped` ("you completed this step without sending a message") | `resultadoDoEnvioDoFollowup`, `lib/agent-engine/edge/crm/send-ledger.ts:324–343`; call `lib/agent-engine/agent/followup-turn.ts:892` |
| C16 | After the veto, the agent himself can still pass the conversation: `open_human_case` sets the silence (`moverParaHandoffBestEffort`), and the human request tool notifies the customer with `pediu_humano` when nothing came out during the shift | `inbound-turn.ts:5592`; `:5405–5412` |
| C18 | Every veto in the chain writes the line `send_vetoed` in the timeline of the contact's open business, with `payload {gate, code}` and a legible `reason`; without open business (`no_open_lead`) the line is not recorded | `lib/agent-engine/guardrails/before-send.ts:1866–1880`; `lib/leads/veto-activity.ts` (`emitVetoActivity`, `vetoReason`); `lib/leads/agent-activity.ts:53` |
| C19 | Anonymizing LGPD resets `payload`, `metadata` and `reason` from the `crm_lead_activities` lines of the contact | `supabase/baseline.sql:432–445` |
| C20 | The Activity report shows `reason` as the reason | `lib/reports/activities.ts:282` |
| C21 | `vetoReason` has no phrase for `commercial_restriction` (falls into the generic with the technical name) and is used for the gate `stop` always "the contact asked to stop receiving messages", also when the code is `atendimento_com_humano` | `lib/leads/veto-activity.ts` (`vetoReason`); B10 |
| C22 | The exit's commercial lock only answers yes or no: `contemAssuntoComercialNaSaida(texto): boolean`, over a long list that includes single words such as "value", "cost", "offer", "investment", "free", "pay" and "budget". The veto records only `restricted_kind: 'commercial'`, without the section | `lib/escalation/commercial-subject.ts:15–27`, `:46–68`; `lib/agent-engine/guardrails/before-send.ts:735` |
| C17 | The text "Commercial response barred…" with the code `low_confidence` comes from 3 places: the veto on shift, the passage before the model (only when the customer asked) and the automation | `inbound-turn.ts:3271–3282`; `escalarComercialAntesDoModelo`, `:2455–2466`; `send-ai-message.ts:235–246` |

### PRs open looks (09/11/2026)

Comando: `gh pr list -R melgarafael/DeskcommCRM --state open --search "<termo>" -L 20` for the
terms "commercial follow-up", "commercial_requires_human", "follow-up pass notice",
"followup_turn veto", "barred text", "commercial restriction", "lead notice" and "low_confidence"
(and the same with `gh issue list`). No PR changes the commercial veto of the follow-up. #3816 rings `inbound-turn.ts` and tells the lead, but
in the "fail-safe" passage of #3725 (`git grep` in his diff: no occurrence of
`passarComercialParaEquipe`, `commercial_requires_human` or `followup_turn`). The issue #2975 (panel
in assisted mode it does not say which veto was blocked) is neighboring item 2 below, but it deals with the preview.

## What changes

### 1. Barred follow-up: the text does not come out, and that's it (main slice)

- **The ruler is the conversation, not the job type.** `followup_turn` also runs when the client
  he just responded (C13), and in 1 of the 5 cases measured there was a message from the customer waiting (B9).
  Therefore the question is: **this shift, is there a message from the customer without response** (C14)?
- **No** (the client is silent, or what he said has already been answered): the veto
  `commercial_requires_human` **doesn't** notify the customer and **doesn't** pass the conversation on to the team. O
  text just doesn't come out.
- **There**: nothing changes. The customer has spoken and is waiting for a response; notify and pass is still correct, in any
  type of shift.
- In the "not available" case, the tool returns an error to the agent that tells him what to do: the text did not come out
  because it touches on values or negotiation; rewrite without this subject, or finish without sending.
- In the case "there is not", the veto also **cannot** become a pass through the agent's hand: after it, the
  shift does not open the case or move on to the conversation because of the barred subject (C16). The rule applies to
  system, not by the model's obedience to the error text. Decision D3.
- **The flow step.** Today the passage notice enters `send_ledger` as accepted, so the step
  counts as **sent** and the flow progresses as if the follow-up had left (C15, B4). With this
  change, with nothing sent, the step is `skipped` ("you completed this step without sending a
  message"), which is the outcome that already exists for the turn that does not send. Decision D4: the flow
  advances.
- Action `send_ai_message` (C6), barred (decision D1):
  - **does not** pass the conversation on to the team or notify the customer;
  - registers the veto in the rule Activity, with the text barred;
  - writes the message **a second time**, telling the AI what was blocked and why;
  - if the second is also blocked, the step remains `skipped` with the reason, and nothing comes out;
  - if the second one passes, it is sent along today's path.
- In the agent's shift, the error returned already allows rewriting within the same shift (above). O
  limit is the same: **one** rewrite after the commercial veto; the second strike ends the sending.

### 2. What was blocked is visible to whoever takes care of the agent

- Today there is no way of knowing what the lock blocked (B7), and the trail only keeps labels on purpose (C7).
- Every veto becomes a line "I didn't send: …" (`send_vetoed`) in the business timeline (C18), and the 8
  Measured trade vetoes have their (B10). The slashed text goes **on this line**, along with the name
  of the lock. No table or new place is created.
- Along with the text, the line says **the concrete reason**: which lock blocked and **the excerpt of the text that
  triggered it** (for example: "barred by the value lock and negotiation: the text had \"no
  cost\""). Today the commercial lock only answers yes or no (C22), and the chain only records
  `restricted_kind: commercial`. Without the section, the owner does not know whether the lock hit or blocked a
  innocent word, and there is no way to correct the step or the ruler.
- The anonymization of LGPD already clears the content of this line (C19), so the barred text and the excerpt
  they leave together.
- The line appears where it already appears today: in Analysis › Activities, with the reason (C20).
- When the contact has no open deal, the line is not recorded (C18). This case continues as
  is; see question P1.

### 3. The card says the real reason

- When the pass comes from the commercial lock (in the response turn, which continues to pass), the
  "Why AI passed it on to you" card says "Values and trading lock barred the answer",
  and not "didn't have enough confidence".
- Requires a new reason code in the bank's closed list (C10): migration, appendix in
  `baseline.sql` and the phrase in `FRASE_DO_MOTIVO` and in translation dictionaries.
- Applies to the 3 places that currently record this motif as `low_confidence` (C17).
- The line "I didn't send it" also says the real reason (C21): "the message touched on values or
  negotiations, which are only with the team" for the commercial lock, and "the conversation is with the team"
  to `stop` with `atendimento_com_humano`, instead of "the contact asked to stop".

### 4. The Test simulates a follow-up (separate slice, optional)

- The Test tab gains the "simulate follow-up" option: the agent runs without a new message from the customer, with the
  instruction of a chosen flow step, and shows the text and the lock that would block it.
- It's a new feature (C11). It is outside of slices 1–3, which do not depend on it.

## Outside this spec (on purpose)

- Change what the trade lock considers "trade". She blocked a text from the follow-up that was not
saved (B7), so there is no way to measure whether the veto was correct; slice 2 is what allows you to measure.
- Change the passing notice on response shifts (#3816, #3725).
- The other vetoes from the follow-up round that open a case (`clinical_claim`, `case_promise`). See the
  pergunta P2.
- The text of the preview "Values and negotiation: exclusively human service"
(`lib/agent-engine/agent/preview.ts:444`): the preview only simulates response (C11), so it continues
right.

## How to prove it

### Fatia 1

- New test, along the lines of `tests/invariants/commercial-restriction-in-send-template.test.ts`, with 3
cases of `followup_turn`, linked layer and text with value:
  - (a) customer with no message → **no** message goes out, **no** item `handoff` in
Central, `contacts.force_human` continues `false`, flow step `skipped`;
  - (b) customer message already answered → equal to (a);
  - (c) unanswered customer message → warning and passage, like today.
- (d) same in (a), the agent calling `open_human_case` or the human asking tool after the
veto does not produce notice to the customer or passage of this matter.
- The case of `inbound_turn` that exists today (C12) remains green.
- **Sabotage:** invert the ruler (always warn) → (a), (b) and (d) turn red, (c) green.
Flip to the other side (never warn) → (c) red and `inbound_turn` red.
- `send_ai_message`, em `lib/automation/actions/send-ai-message-commercial-restriction.test.ts`:
  - 1st barred, 2nd clear → the 2nd comes out, without warning or passage, and the veto remains in the Rule Activity;
  - the two bars → nothing comes out, I pass `skipped`, without warning or passage, without a 3rd attempt;
  - sabotage: restore the handoff → red; remove the rewrite → the 1st case turns red.

### Fatia 2

- A blocked send records the text, the name of the lock and the part that triggered it on the line
`send_vetoed`; Analysis › Activities shows the line. Cases: a loose price word ("cost"),
currency with number ("R$ 99"), installment ("in 3 installments"). Sabotage: do not record the section → red.
- Cascade of LGPD: anonymizing the contact erases the barred text, in the form of
  `tests/invariants/lgpd-cascata-reaches-to-handoff.test.ts`. Sabotage: remove the text from the cascade →
the test turns red.

### Fatia 3

- Passing the commercial lock writes the new code; the card shows the new phrase; the dictionaries
have the key. `tests/invariants/vocabulary-database-x-typescript.test.ts` (bank CHECK equals
list of TypeScript) and `tests/unit/passagem-motivo-em-portugues.test.ts` (every sentence in
Portuguese) cover the new code.

### On screen (all)

- On the screen, on a cool `baseline.sql` bench: a follow-up flow whose step requires a text with
price, lock on, contact unanswered. Expected result: no new messages in the
conversation, nothing in Central, automatic not paused, and (slice 2) the barred text in the "I didn't send" line in Analysis › Activities.

## Destino

Core. This is the behavior of the shipping chain and the agent's shift, the same for every installation.

## Decisions made (by the author, after measurement)

- **D1 (automation barred):** does not pass the conversation on to the team or notify the customer. Register the
veto the rule Activity and write the message a second time; the second bar ends (section
1). With this, the phrase of the Activity changes, which today says that "the conversation moved on to the service
  humano" (`app/app/webhooks/_components/ActivityTab.tsx:203`), o sentido de
`commercial_requires_human_sem_passagem` (today is the orchestrator's refusal) and the description in
  `docs/specs/commercial-customer-service.md:15`.
- **D2 (where to store the slashed text):** in the line `send_vetoed` that already exists (section 2).
- **D3 (the agent passes on his own after the veto):** the system prevents, in the turn without
pending customer message, that the barred subject becomes a case or passage (C16). The rule does not
depends on the obedience of the model.
- **D4 (the flow after the barred follow-up):** advances to the next step, as already happens with the
shift that does not send (C15). The line in section 2 gives the stream owner what they need to fix
  the step.

## Questions to the maintainer

- **P1. Contact without open business.** The line "I didn't send" is only recorded when the contact has business
open (C18), so in this case the crossed-out text remains without a place. (A) It looks like this in this spec. (B)
The veto will also be recorded in the contact. Proposal: (A), because the 8 vetoes measured had
line (B10), and (B) changes the timeline for all vetoes, not just the commercial one.
- **P2. Vetoes `clinical_claim` and `case_promise`** (`inbound-turn.ts:5001`, `:5049`) open a case
in a follow-up without automatic notification to the customer. Do they fit into the D3 rule or do they stay as they are?
