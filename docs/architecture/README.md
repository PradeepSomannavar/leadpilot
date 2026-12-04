# Architecture maps

- `continuidade-primeiro-pagamento.architecture.json`: registration with signed intent → Auth → first payment → native checkout → financial confirmation → onboarding; help and LGPD preserved.

## Single rule of this directory: JSON is the SOURCE; HTML is DERIVED

Each map has a `*.json` (source) and can have a `*.html` (render).

> **If the two diverge, the HTML is wrong.** Never edit HTML by hand: regenerate it from the
> JSON.

The reason is here and not in a handoff because this is where the wrong decision would be made. HTML is the
easiest format to open and edit — and **the easiest format to edit is the one that ages by lying**:
a correction made to it seems to work, disappears in the next generation, and in that interval the source stopped
be a source without anyone deciding that.

## Maps

| file | scope |
|---|---|
| `atendimento-alerta-humano-nome-informado.architecture.json` | internal notice per episode, reservation without uncertain resend, name selected by the tool with inbound scope and empty record; declared timeline limits |
| `apresentacao-do-catalogo.architecture.json` | product presentation by AI, optional per company: key, section, tool in turn, snapshot, resumption and sending in order |
| `catalogo-de-modelos.architecture.json` | daily native model discovery OpenAI/Anthropic via Models.dev, reconciliation OpenRouter, selectors and auditing |
| `lista-de-espera.architecture.json` | optional agenda module: vacancy that opens, atomic offer, notification via the proactive path, acceptance via the agenda, refusal and due date call the next person |
| `etiquetas-paginadas.architecture.json` | paginated vocabulary, search and suggestions in Inbox editors |
| `nomes-internos-das-conexoes.architecture.json` | internal renaming of channels — WhatsApp cards, partner and social networks → tenant-aware route → `channel_sessions.display_name` → cards and selectors, with auditing and without changing the public name on the provider |
| `conversoes-de-anuncios.architecture.json` | Purchase, steps and LeadSubmitted per click CTWA; delivery, click book and reprocessing |
| `prospeccao-nativa.architecture.json` | business search, gradual queue, persistent conversational configuration, sandbox and optional voice assistant |
| `pre-go-live-whatsapp.architecture.json` | test mode per channel (issue #573): administrative configuration, shared gate, rereading upon sending and validation via Inbox |
| `app-da-meta-da-instalacao.architecture.json` | Installation Meta app (issue #850, migration 0257) — 10 pieces, 12 edges; the `/admin/meta` screen that saves the key and shows the token once, the resolver that serves the entire pair from ONE source (the database, with `.env` as fallback) and why Connections only shows the token when it came from `.env` |
| `agenda-camada-datas-dos-negocios.architecture.json` | pipeline dates reading layer in Agenda: 10 pieces, 13 edges; disconnected from the factory, the date at `where` with order and ceiling, and the **declared non-connections** (does not become a commitment, does not record the choice, does not write in the deal) |
| `agenda-google-sync.architecture.json` | sources/destination by owner, stable tuple, three-way, claim/CAS and calendar coverage; integrated presence and LGPD |
| `encerramento-atendimento.architecture.json` | independent conversation/demand, inbound mutex, immutable origin of jobs, current memory and guards before effects |
| `agent-turn.workflow.json` | Chatter and Operator, deterministic Meet deliveries and approved responses; human review linked to the same core and submission chain. JSON is the current source; HTML is a previous render |
| `crm-vivo.architecture.json` | subsystem **Vivo CRM** — 24 parts, 44 edges, 6 tracks |
| `atualizacao-self-service.architecture.json` | update button via UI — `agent.sh`/`update.sh` (host) ↔ agent route ↔ instance tables ↔ footer/screen |
| `gestao-funis.architecture.json` | pipeline management through the Kanban screen — 18 pieces, 30 edges; the pipeline's three dependencies and why the database only protects one |
| `ia-360-organizar.architecture.json` | IA 360 W4 — the agent organizes the operation: 18 pieces, 24 edges; one rule per operation serving REST and MCP, configuration authorship alongside state, and **four declared non-bindings** (authorship does not point to `ai_agents`; the agent writes no automatic rule, no ready response, nor the canonical vocabulary of markers) |
| `ia-360-retencao.architecture.json` | package **Don't lose the customer** (IA 360 · wave 2) — 26 pieces, 36 edges; the single rule of return to the engine and configurable capacity, and why canceled needed to stop being the same as fired |
| `escalacao-ciclo-humano.architecture.json` | the agent ↔ person cycle — 30 pieces, 38 edges; the **three** locks on the passage (only one was loose) and where the person's decision returns to the context of the shift |
| `central-avisos.architecture.json` | batch projection under RLS, real context and independent resolve/reopen |
| `followup-dossie.architecture.json` | follow-up and human intervention dossier — 20 pieces, 30 edges; the **two halves** of the race against the engine (the claimed tick and the flight shift) and four declared non-starts |
| `followup-duplicar.architecture.json` | duplicate and rename a flow — always draft copy, unique name in the org, the same name PATCH now with surface in the list and in the constructor |
| `rodizio-de-atendentes.architecture.json` | rotation of attendants in the Assign action of Automations (#2041) — 8 pieces, 8 edges; the queue lives in the rule, and an SQL function locks by rule, chooses, registers the turn and records the owner in a single transaction, so that two simultaneous leads do not go to the same person |
| `designer-de-automacoes.architecture.json` | automation designer (phase 1) — 8 parts, 9 edges; the same rule as the Automations tab assembled from connected boxes, validated by the same schema and saved through the same route, and why the drawing itself is not stored in the database |
| `followup-retorno.architecture.json` | trigger Customer returned — inbound after silence, inline sending, agent shift gives way |
| `indice-de-atrito.architecture.json` | friction index — 24 parts, 31 edges; the friction rule, the radio that reads it and the demands that enter into it |
| `marca-propria.architecture.json` | white-label branding — 37 pieces, 54 edges, 6 lanes; the org → installation → `.env` → default stack, outputs WITHOUT A DOM (`marcaDaSaida`) and the **explicit lack of a branding link** in the LGPD PDF, which prints the CONTROLLER and never the reseller's brand |
| `retencao-de-historico.architecture.json` | history pruning (issue #261) — 16 pieces, 18 edges, 6 tracks; what comes out (`done`/`failed`/`dead` old), what has an owner and **doesn't** come out (`pending`/`running`, and `dead` with warning still open), and why the audit purge is a `security definer` without a line selector instead of a port |
| `extensoes-declarativas.architecture.json` | declarative profile: test catalogue, admission, receipts, local file, activation by organization, guide in CRM, version changes (update and undo the last change), removal of the installation and audit of the organization; the status of the tests is at `contracts.status` on the map itself |
| `banco-de-dados-externo.architecture.json` | external bench (migration 0372, clipping from PR #1130 by @vgamkt) — 27 pieces, 48 edges, 5 stripes; registration by admin and reading by everyone, the view `_safe` as the only surface of the screen, the network guard revalidated at EACH pool opening, and the **declared non-connection**: the agent's tools remained in the original PR and enter a second cut |
| `captacao-por-webhook.architecture.json` | webhook capture — 17 pieces, 26 edges, 5 tracks; the adapter per tool (Respondi, RD Station, Elementor, generic), the registration of the field that lives in the pipeline and the loop in which the definition returns as a label on the panel, on the lead card, on the automation buttons and on the AI input; **non-link declared**: the label that Elementor sends is not saved |
| `suspensao-de-organizacao.architecture.json` | organization suspension (reseller billing PR 1): 17 pieces, 24 edges; the single "can operate" rule, state written by only two definer functions (and the trigger that blocks PostgREST), the `/account-suspended` hub and the feedback loop through the Notice Center to the Queue; the **declared non-connections** (incoming messages, landing pages, RLS-controlled writes) are on the map card itself |
| `cobranca-do-revendedor.architecture.json` | reseller billing, PR 2 (plans and limits): the installation switch above a single limit rule (`fn_limite_do_plano`), database limits on people and numbers, the AI ceiling queried separately from the org budget, the free trial at creation and limits lifted when the switch is turned off. Each node that mirrors another map declares `espelho`, and the test fails when the mirrored piece disappears; PR 3a adds the payment path (connection, adapter, signed notification, reread, dunning schedule, cron, suspension hub) and the card lists what is not connected yet; PR 3b connects Asaas (Pix and recurring bank slips) through the same interface, with the /v3 dialect in the same test double |
| `numero-oficial-do-provedor.architecture.json` | the official number by partner provider standing alone — 16 pieces, 14 edges; health that sees the number that does not receive or has restricted sending (reason on the Connections card and notice in the Center), the new attempt on the same line when the provider asks for calm, the pin read from the webhook itself and the stage events that come out through the conversation |
| `entrada-que-responde-antes.architecture.json` | official number input by partner provider responds before processing — 11 pieces, 14 edges; the file as a durable box (without the accept mark, 503), the ingestion in `after()` and in cron `webhook-replay` by the same function, and why only new messages enter here |
| `molde-de-ia.architecture.json` | New Enterprise AI template (migration 9096) — 17 parts, 23 edges; the choice in Optional resources, the trigger copy of `organizations` (the only point common to the four creation paths), the pattern decided in one place (`fn_seed_org_llm_defaults`) and the feedback loop: the new company's audit appears on its page |

> **This table has already rotted once:** it listed 8 maps when the disc had 9 — it was missing
> `indice-de-atrito`. No test reads this README (gate reads `.json`), so new map that
> no line here is born invisible to those who read before coding. Check with
> `ls docs/architecture/*.json` before trusting the list.


### Warning: only `agent-turn.workflow.json` is renderable today

Measured with archify 2.11.0: `*.architecture.json` in this directory **does not validate against any
both ways**. How do `workflow` stop at `diagram_type`; as `architecture` stop in the form —
that schema asks for `components`, not `lanes`/`nodes`/`edges`. Changing the `diagram_type` does not
resolve: the `node.type` we use (`api`, `service`, `table`, `lib`, `route`, `tool`,
`config`) are outside the archify enum
(`frontend|backend|database|cloud|security|messagebus|external`), several `col` exceed 5, and
the `dot` `sky`/`red`/`blue`/`green` do not exist in the card enum.

The proof that no one tried to render is in the directory itself: there is **one** `.html`, and it is
that of the only file that validates.

This does not invalidate the other maps — they remain the source of truth in JSON, read by
people and `tests/unit/mapas-de-arquitetura.test.ts`. But the README said "re-render" like
if it were possible for everyone, and it is not: whoever followed the instruction in any of the others
you would get a schema error and conclude that you messed up something.

### `crm-vivo.architecture.json` is PLAN, not photography

He describes the **contracted** design of the epic's eight waves. Waves 6, 7 and 8 **do not yet exist in
code** — whoever looks for these parts in the repository will not find them, and **the map is not wrong: it is
in advance**.

Invariants that the form does not show live in the `cards` of JSON itself — including **non-links
deliberate** (e.g. the score is left **out** of the realtime publication, on purpose). *Absence of edge
it is indistinguishable from forgotten edge; That is why the non-connection is **declared**, it is not drawn.*

## The axis toll CONTACT × BUSINESS

Three different pieces paid the same cost, and the fourth would pay the same if this
it wasn't written:

| where | what it cost |
|---|---|
| **dossier** (wave 6) | the timeline was indexed by `contact_id`; contactless business went silent — 25% of leads, 64% of activities |
| **reactivation** (wave 7) | `cron_jobs` is by contact; contactless business cannot receive restart proposal — 26 of 68 open |
| **agent pipeline** (wave 8) | `lead_state.stage` is per contact and the card is per business; a contact with two businesses requires deciding which one to move |

**The edge:** `contacts` ─(1:N)─ `crm_leads`, and almost every agent mechanism
lives on the CONTACT side while almost every surface of the product lives on the
of BUSINESS.

**The rule that follows from this:** any new part that connects an agent mechanism to a
CRM surface crosses this edge, and needs to answer three questions
**before** being written:

1. what if the contact has **two** open deals? — reuse
`resolveActiveLeadForContact`, never write a second resolver;
2. what if the business **has** no contact? — it is 25% of cases, it is not singing;
3. what does the play do when it can't decide? — not acting and leaving a trace is
response; acting in the wrong business is not.

The cost was the same three times: discovering the edge **during** the
implementation, with the piece already half ready.

- `carteiras-transferencia.architecture.json`: assignment respects the scope of the portfolio under lock.
- `atendimento-comercial.architecture.json`: input, veto, briefing and configuration of exclusively human commercial service.

`cadencias.architecture.json`: optional official module of PR#1738; showcase, company decision, queue, transport, consent, unsubscribe and LGPD. Contract at `docs/modulos/cadencias.md`.
