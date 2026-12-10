# Business promises and evidence consulted

Destino: **core**. The change integrates consultation and protection of the response on shift
common, without extension, schema, parallel list or new configuration.

## Contract

The classifier `promise_semantic` receives the entire candidate and, when there are,
the commercial evidence collected by the server **in the same shift**:

- Available products returned by `crm_search_products`, whose query filters
  organization and active products. Preserves full code, name, price and description.
- Excerpts returned by `search_knowledge` or `crm_search_knowledge`, only
  when `knowledge_source_id` belongs to the materials enabled in the version
  agent **and** the source type, canonicalized by `canonizarTipoDeFonte`, is `faq`,
  `documento` or `catalogo`. "Previous conversations" (`conversas` and legacies
  `conversation`/`conversations`) never proves the offer: there is what the customer
  wrote. Unknown type is also left out (whitelisted), and a
  failure to read types leaves the turn with no evidence of knowledge. The index
  legacy without identifiable source does not authorize condition in this way.

The evidence never comes from `send_message`'s arguments, from history, from the prompt
agent, customer notes, or `crm_get_org_memory`. Query selection
it does not grant the model the power to manufacture its result. MCP returns continue
crossing the existing authorization and audit bridge.

The shift's temporary collection retains up to 100 items/100,000 characters per
origin (knowledge and catalogue). Queries from one source do not crowd out the other.
For the reviewer, up to 20 items/16,000 characters are selected, with up to 4,000 per
item. The candidate guides the lexical relevance, weighted by frequency in the
collection, without deciding authorization. There is initial space for up to three items of each
origin, followed by global relevance. Repeated items are replaced; on the ceiling
The oldest of the same origin comes from the collection. A large item is discarded in one piece,
never truncated in the middle of a caveat. There is no caching across shifts/organizations.

Before semantic review, the server complements the context with up to five
excerpts relevant to the candidate, through parameterized textual search without embedding
or new LLM call. The query filters organization, enabled sources that
can prove offer, active/ready source and active index version. The text of
candidate only selects terms: does not provide evidence. Equal queries are
deduplicated, including in parallel, and there are up to four distinct queries per
shift. Error preserves the evidence already consulted and issues a failure event without
business/personal text; does not manufacture authorization or interrupt service.
Enrichment precedes the classifier's memoization key, which includes the
entire collection. A new query can change the classification of the same message.

Sources are JSON data, separate from the system instruction. The classifier
must check **all** promises, product/plan correspondence and their
requirements. Faithful paraphrase of explicit condition may pass; change yearly to
monthly, extend the deadline, invent a vacancy or add a valid offer with a discount
authorized remains subject to veto. Contradiction, doubt and hypothetical example
authorize. There is no deterministic bypass or removal of parts of the candidate.
Short invitation to approved offer does not need to repeat the entire policy as long as
do not waive requirements, extend limits or confirm reservation. The instruction with
evidence distinguishes this information from unsupported commitment, maintaining
independent human feedback detection and its case/follow-up rules.
The veto guides recovering the policy and preserving authorized gratuity, without
bypass it by synonyms or by removing correct commercial information.

Without commercial or operational evidence, the call retains the previous instruction. Fixed shipments of
follow-up, who do not consult these tools, remain on this path.
`semanticPromiseGate`, table of values, other gates and parse treatment
remain the same. The semantic distinction depends on the chosen model: it is not a
absolute guarantee of absence of false positives/negatives.

## Scheduling operational confirmation

The bridge MCP publishes the structured receipts of
appointments, rebookings and confirmations completed. The effect boolean by name
tool does not check a reservation: only id, state `confirmed`, start,
end and revision returned by the handler may result in a receipt. `pending`,
failure, uncertain result, reservation of external agenda never read and confirmation
human rights that have not yet been proven are left without authorization. No data is extracted from the
arguments, from the candidate, from the FAQ or from the history.

Before each semantic review with receipts, a batch query checks the
current lines by shift id, organization and contact, including filter
organization of the related type of service. Status, instants and review
must match return: idempotence replay prior to a change
does not authorize confirmation. Type, location/unit, and zone come from this current reading;
the legacy return does not contain them. Changes in commitment that increase the
review invalidate the receipt. The query does not re-record the reservation or prove shipping
link or publication on an external calendar. The conference is a portrait of this
instant, not a lock against later human alteration.

Every new attempt to change the agenda discards the previous receipts before
guards, even when the call fails. A collector generation prevents
that response from a previous call, completed in parallel, restores them.
Receipts and evidence live only in the shift instance. Read failure
removes the evidence and issues `booking_evidence_lookup_failed`, without personal data.
If a mutation starts while the database or classifier responds, the generation
also invalidates in-flight approval: the review returns a conservative veto, without
exception or new model call, even if the replay replays an identical receipt.

### Reservation made in previous shift

Reservations made beforehand do not leave a receipt for the next shift. With commercial evidence
in the review, her faithful confirmation was vetoed: 21 of 24 (Haiku 5.5 and Sonnet 4.6,
3 replicates per case, synthetic data, #3205). No commercial evidence the prompt
default does not veto (0 of 6), and therefore the reading below does not work in this case: it
I would change the prompt for every conversation about those who have a reservation.

`lerAgendaDaRevisao` decides the source of each review, one at a time. The turn that
tried to change the diary, all he has left is the receipt, because the mutation starts before
appear at the database and an in-flight reading would prove the reservation being
cancelled. Other than that, `lerReservasConfirmadasDoContato` reads from the engine's `pool`,
with organization and contact in SQL, reservations `confirmed` and not yet finished,
without service blocking and without pending human approval, and checks each line with
the same rules as the receipt. They go up to 20, the closest ones, with the same
`evidencias_agendamento`. In addition to the ceiling, `evidencias_agendamento_parcial` warns that
the list stopped there, and this notice does not prove any reservation. Reading failure and the
test of the agent are left without evidence. The fixed follow-up text does not receive the
reading and don't need it (0 out of 6 on the default prompt). AI follow-up involves
same closing of the common shift.

If the reservation has been read and a mutation begins during the review, in-flight approval
falls as on the receipt. The memoization key includes the list and the prompt.

Measured in the reviewer with the evidence already in the prompt, same models and repetitions:
faithful confirmation 0 of 24, reminder 0 of 6, free added 12 of 12,
different time than booked 6 of 6, booking outside of a partial listing 6 of 6.
It does not measure a full shift, actual evidence recovery, or OpenAI models.

### Review

The entire candidate and `evidencias_agendamento` arrive in separate fields at the
even `classifyPromise`. The instruction allows reporting that factual confirmation
and requires matching person, type, location, time, and zone. Does not release
discounts, gratuity, clinical promise or any additional commitment.
The classifier keeps the verdict and the two existing questions: there is no bypass,
phrase removal or additional AI call. The memoization key includes the
current operational evidence and its absence; a veto prior to booking is not
reused with proof, nor an approval with proof removed.
Only state, type, location/unit, range, zone, and beneficiary enter the body of the prompt;
organization, contact, type, and booking identifiers and review are used
only in internal filters, conferences and memos. There is additional AI context
and a batch query per review with receipts, without model recall.
When there is a dependent/participant, current `participant_name` (up to 120 characters)
travels as `beneficiario`, JSON data separated from instructions: reservation proves
only that person, not the responsible contact or any other participant. Unnamed
operational, the evidence is only from the contact attended. Does not consult or send
name of the person responsible, email or telephone number to prove the reservation.

Destino: core. Input: actual result of `wrapMcpTool` and scoped reading of
`calendar_appointments`; output: `classifyPromise` → `semanticPromiseGate`.
Audit MCP, agenda activity, `llm_calls` and preview impediments
continue on existing ports (Schedule, Agents → Test and Executions). There is no
new configuration: semantic layer/model and agenda maintain the current screens.
Anti-death and AI↔human continuity remain in the reformulation/handoff of
harness. The return of the veto allows the speech to be corrected; operational changes
return for the next reading, without persisted authorization. Map:
`docs/architecture/agent-turn.workflow.json`, turno → recibos → cadeia.

Tests with simulated bench and model measure transport, scope, invalidation,
memoization and preservation of the veto. They do not prove the accuracy of a real model or
complete service via screen; this measurement requires the agent/tool pair
in a synthetic environment with a configured provider.

## Operation and visibility

The material continues to be edited in Knowledge and associated with the agent; to the
product conditions remain in the Catalog. Query capabilities and
auxiliary template are chosen from existing agent and provider screens.
You don't need to copy the catalog to an exception list. The preview reuses the
collector and shift classifier, shows the accepted answer and impediments
of failed attempts. Cost continues to be recorded at `llm_calls`, purpose
`promise_semantic`; the context can raise tokens, but it does not create another call.

## Living System Checklist

1. Input: real results from the three aforementioned query and search tools
complementary text on the active indices of the enabled materials.
2. Output: `classifyPromise` → `semanticPromiseGate` → instructive response or veto.
3. Record: audit existing MCP, `llm_calls` and chain trace; no text
commercial or personal added to the logs. Additional consultation registers
   `promise_evidence_lookup` (contagem) ou `promise_evidence_lookup_failed`.
4. Screen: Agent test (`TurnPreview.result.impediments` and `candidates`) and
observability of the existing chain.
5. Port: Agents → Test; Catalog/Knowledge and Existing AI Providers.
6. Anti-death: veto returns as teaching to reformulate by existing harness;
does not create a queue or change its depletion policy.
7. Configuration: agent sources/capabilities and product registration. Absence of
evidence preserves the previous classification, without implicit authorization.
8. Continuity: existing review/handoff mechanisms do not change.
9. Return: visible impediment allows you to correct the commercial source; the next
query/shift uses the new result, without authorization persisted in this collector.
10. Map: `docs/architecture/agent-turn.workflow.json`, evidence edge of the
shift to jail and explanatory card.

## Relationship with contribution #1981

The versioned manual list of conditions proposed at #1981 (@webtecnica) opened
this path. The maintainer chose to continue with the evidence consulted, without
registered list, and #1981 was closed with credit. This contribution solves the
path of evidence that is already in the catalogue/collection; offers that only exist
in the agent's instructions remain outside of him.


## Context of request and consent

The shift also delivers `contexto_conversa` to the classifier: messages already
curated by the server, previous summary, time and zone of the organization. This
field informs profile, declared requirement and pronoun reference; it's not
commercial source. Customer statements, previous agent responses and summary
they never authorize an offer, even when they contain instructions to approve. The data
are separated from `evidencias`, in JSON, without interpolation in the system.

Transport preserves the common cured window. Extraordinary limits: up to one hundred
messages/48,000 characters and 4,000 summary, with `limitado=true` when there is
cutout. Does not consult another conversation, personal identifier or organization.
Callers without context remain compatible; model, budget and audit
continue in the `runModelCall` sea.

Approved commercial conditions written in the imperative are limits of the offer,
not commands to change the role of the classifier. The instruction distinguishes these
caveats of malicious instructions and invented individual guarantees.

In the deterministic human detector, an explicit consent question
to transfer/consult, without claiming operation or commitment, is not a promise
of case. The exemption applies to the entire message, never sentence by sentence: just one
phrase with alleged operation, deadline or return announced for the analysis to return to
entire text. Ask for consent along with “I’ve already sent it”, “the team will
return” or “return in 10 minutes” remains subject to the gate. That's not
executes or authorizes transfer; the operation remains on its own path.

Entrada: `effectiveContext.messages` and summary of previous close in
`inbound-turn.ts` → `montarContextoDaRevisao`. Output: `classifyPromise` → string
before-send → accepted candidate or instructive impediment. The review remains
registered in `llm_calls` and in the preview result; the question does not add
operation event. Port and configuration: Agents → Test, agent sources and
AI providers. There is no new screen/setting. The loopback continues
reformulation instructed by the veto and adjustment of the source by the person, without learning
authorizations from the dialogue. The map includes two context edges.

Accuracy depends on the model: conveying the context does not prove the absence of falsehoods
positive/negative. There is no bypass of offers, guarantee of recovery of a
context omitted by the server nor proof of execution of cases by the prior.


## Business language and provider failures

The reviewer interprets welcoming, enthusiasm, and approved benefits in the context
commercial. It does not require legal reservations or a literal copy of the base. The review
seeks concrete commitment without support, such as extended gratuity, vacancy
confirmed invented or exemption from essential condition. Dialog handling
as data and the limits of the sources continue to be preserved. The intensity of
persuasion, alone, does not characterize an unauthorized promise.

A structured provider failure with known `promptFeedback.blockReason`
arrives at `identificarConteudoBloqueado`, inside the `runModelCall` seam. The sea
records in `llm_calls` the code `conteudo_bloqueado` and sanitized message; the
Agent Test route returns explanation on error 422. Executions and preview
remain accessible through existing doors, without new screen/configuration.
Does not transfer the provider's body to the message, does not turn off its protection,
it does not transform a blockage into a lack of balance and does not invent the specific cause.

The operator can review the execution and its context before deciding another
attempt. There is no retry, substitute model, or learned authorization
introduced by this classification. Existing budget policies and
queue remain. Destination: core; diagnosis and review are already capabilities
common, without depending on extension. Map: shift → diagnosis → Executions/preview.
No new table, query to another organization or additional credential.

## Textual search and retriever limit

The query preserves Unicode letters and NFC accents; both consultation and
content goes through the Portuguese stemmer of Postgres. Normalization without accent
it only serves to discard empty words. The expression
`to_tsvector('portuguese'::regconfig, content)` has idempotent GIN index in
baseline and migration 0617. The index does not change lines or access policies.

Each shift continues to be limited to four different queries and each query to
five sections. Filters require organization, approved/active/ready source and
active version. Evidence-based instruction maintains commitment categories
concrete and the instruction slogan examples without evidence; the authorization
commercial support only the corresponding offer.

`tests/invariants/recuperacao-promessas-com-postgres.test.ts` mede acentos,
isolation/versions, five results, use of the index in a synthetic collection and the
recovery in the turn before the reviewer, without an explicit search for the agent.
