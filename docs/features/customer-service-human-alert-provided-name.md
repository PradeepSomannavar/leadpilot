# Notice of human transfer and name informed in the service

This contribution adds two capabilities to the existing service. The alert reuses the
internal number registration and event barring. Name filling reuses tool
contact details proposal. Does not add service, dependency, environment variable or migration.

Destination: **core**. These are general continuity and record-keeping capabilities, without niche rules or
private integration. With both switched off, customer service, the Central and proposal review
remain available.

## Configure internal warning

1. Open **Alert Center → Notice on WhatsApp** (`/app/ai/cases/avisos`).
2. Set up a connection that accepts free messages and the team number, and turn on the announcement.
3. The same registration is now valid for new human transfers. If it was already connected, the
   transfers also notify this recipient. Just below the form, the option
   **Also warn when transferring to human service** (on by default, like the notification of
   Proposals) removes transfers from the number without turning off case warnings. She lives in
   `settings.crm.avisar_transferencia_no_whatsapp`; only the boolean `false` turns it off.
4. Consult the result in the transfer item in the Center. Open the conversation using the notice link
   and respond via CRM; Responding to the internal notice does not send a response to the customer.

The external text is generic: it informs that a service needs a person and includes the link
authenticated for the conversation. Does not include name, free reason, summary or transcription. The origin of
link comes from the installation's public URL, requires HTTPS and discards path, query and fragment.

CONFIRMED by code:

- `performHumanHandoff` preserves a UUID while the conversation remains muted. The Center and
  the event `ai.handoff_aviso_solicitado` are recorded in the same statement; without opt-in, or with the
  transfers offline, only Central.
- The marker in the conversation avoids requesting the same episode again even after the event has been pruned.
  After returning to automatic, a new transfer may start another episode.
- The consumer `escalacao-aviso-handoff.v1` runs through the worker. In the HTTP request it postpones; in
  suspended or inoperative organization he skips, according to the dispatcher contract.
- Before transport, re-read the configuration, the transfer option (turned off in the middle of the
  path cancels with `desligado_em_transferencias`) and the episode; provides organization, contact,
  existing anonymization, channel, capacity, circular destination and pacing. Offline channel and pacing
  they postpone without reserving an attempt. Event older than 24 hours is cancelled.
- A reservation persisted by compare-and-set allows a single external attempt. Timeout,
  lack of receipt and interrupted reservation resulted in uncertain results, without automatic repetition.
  The old reservation does not release another call. Failure to persist a result does not allow repeating
  the attempt. A late acceptance may clarify uncertainty; the opposite does not lower the acceptance.
- The receipt is added to the Central body preserving competing addendums. “Accepted by
  channel” does not state that the team received or read it. The delivery history of **cases** continues
  separado: the transfer receipt appears in the Central item itself.
- Revalidation takes place before booking; a call that has already started may end after a
  shutdown. The team remains responsible for monitoring the Center if the warning does not go out.

## Configure the name entered

1. With an account authorized to administer the company, open **Settings → Distribution
   atendimento** (`/app/settings/atendimento`).
2. Call **Fill in the name provided by the customer during customer service**. The missing option is turned off.
3. On the agent who serves, enable the ability **Note data that the customer provided**
(`crm_propose_contact_field`). Simply turning on the switch does not force the model to call the tool.
4. Check the contact's record in the CRM. To return to the proposal behavior, turn off the option;
This does not delete the names that have already been entered.

CONFIRMED by code:

- Semantic selection continues in the assistant: he must identify the customer's own name in the
current message. The server does not extract the name by substring or use a part invented by the model.
- The exception requires a real `inbound_turn`, with organization, contact, job, message, conversation and
revision tied by runtime context. MCP external, preview without job, Operator and follow-up
continue on the proposal path.
- The server rereads the inbound text message and compares the value to the entire body or a
anchored presentation, such as “My name is Maria Silva”. Requires at least two parts, limits
size and characters, and refuses mixed content and third-party names within sentences.
- Writing requires an empty name, same message and revision, option still turned on and eligible contact.
Terminal conversation, group, anonymization, blocking, merge, personal contact, human responsible,
`force_human` and human pause prevent this automatic application. `guardServiceEffect` is called
before writing, and SQL revalidates the scope and state on the write itself.
- Update and `contact.field_auto_applied` in `api_audit_log` are in the same statement. Two
Competing calls do not replace a team-confirmed name. Option adjustment generates
`crm.nome_informado_alterado`, with support for read-only, authorization, MFA and CAS settings.
- Name already filled in, email and birth still require review. WhatsApp's nickname is
separate. The previous rules for empty phone are preserved. Just the return
`aplicado_automaticamente` authorizes the model to say that the data has been saved.

Limites: literal correspondence **does not authenticate identity and does not prove that the text is a name**.
If the model incorrectly selects “Alright” as the name, equality alone does not reject it;
there is an explicit case for this limit in the suite. The recording changes the record, issues an audit and
Leave the line `contact_field_auto_applied` (field `name`) on the contact's timeline, like the phone number
applied — when the contact has an open business; without business, only the audit records it.

## System connections

| Question | Concrete artifact |
| --- | --- |
| Entrada | `human-handoff.ts` e o contexto inbound de `crm_propose_contact_field` |
| Output | Transport of internal notice; `contacts.name`; review at `proporDadoDoContato` |
| Registration | Booking event and metadata, receipt at `agent_inbox_items`, `api_audit_log` |
| Screen | Alert center and link to Inbox; contact form and line in the timeline of the applied name |
| Door | Existing destinations `/app/ai/cases/avisos` and `/app/settings/atendimento` in the navigation catalog |
| Anti-death | Central persists even without warning; uncertain outcome requires human conference; proposal continues in the existing flow |
| Configuration | `AvisoNoWhatsApp`, `AvisoDeTransferencia`, `NomeInformado` and actions `definirNomeInformado` and `definirAvisoDeTransferencia` |
| Continuity | Handoff preserves the existing context; the warning only leads to conversation; return to automatic delimits new episode |
| Return | Uncertain receipt changes the team's action; plug can be corrected and option turned off. There is no new automatic learning |
| Mapa | `docs/architecture/customer-service-human-alert-provided-name.architecture.json` |

## Verification and proof boundary

The suites `lib/escalation/aviso-de-handoff.test.ts` and `lib/contacts/nome-informado.test.ts`
run on the Vitest pattern (`pnpm test:unit`). Covers reservation, competition, replay, timeout,
simulated interruption, concurrent receipt, scope, opt-in, original message and CAS. The fixtures
database and transport are synthetic: they do not prove executed SQL, RLS, multiple processes,
real drop, delivery WhatsApp nor rating by a real model.

`tests/invariants/nome-informado-e-aviso-de-handoff.test.ts` (`pnpm test:db`) executes new SQL
in Postgres real: name filled never overwritten, id of another organization without effect, recording
unique with an audit, one event per episode even after `event_log` pruning, new episode
after resuming automatic, and no event with transfers turned off.

`tests/unit/aviso-de-caso-tela.test.tsx` assembles the real component with simulated hooks and measures the
explanatory text. `tests/unit/dispatcher-org-parada.test.ts` measures registration and rank
of the consumer. This does not replace the journey across the screen in fresh installation, the proof of the
agent and tool or database invariants; the body of the PR records what was performed.
