# Screen by screen — required order, fields, and what each one does

The labels below are from the **Agente de IA** menu (v1.17.0). Each step depends on the previous
one: the schema rejects publishing an agent without a connected number and validated credential;
flows run only when published; materials are usable only after indexing is complete.

## 1. Connections — the number (required for everything)

Onboarding connects by QR code. To check: **Conexões** → the number appears with *WORKING* status.
A new number in test mode (allowlist of authorized phone numbers) stays in that state until someone
approves it in the notification center — until then, the agent does not reply to unknown senders.
Sending protections (window, pace, warm-up) are configured on the number itself.

## 2. AI › Credentials

**Adicionar** → choose a provider (Anthropic, OpenAI, Google, OpenRouter), a name ("Chave principal"),
and a key. Validation runs against the provider in the background; only a **validated** credential
can publish an agent. Without a credential, the agent can use the installation key (from `.env`)
for Anthropic, OpenAI, and OpenRouter — Google only works as a credential configured here. Add the
OpenAI key for audio and the knowledge base here too.

## 3. AI › Providers

Choose one model per **use case**: customer service (must use tools), router (classifier —
a low-cost model is enough), follow-up, audio transcription, and embeddings (fixed:
OpenAI's `text-embedding-3-small`). "Automático" uses the organization's default provider. Change
providers here after installation.

## 4. Pipeline — Configurações › Funis e Etapas do funil

Create the pipeline using the package name and add stages in order, marking exactly one as **won**
and one as **lost** (the system rejects duplicates). For each stage, set the **agent step** (new,
contacted, qualifying, qualified, negotiating, won, lost) — this mapping lets the agent move a lead;
the agent cannot use stages without a step. Configure the pipeline vocabulary (what to call the
customer/deal/won/lost) and loss reasons here. The first active pipeline becomes the default.

## 5. AI › Knowledge ("O que o agente sabe")

**Adicionar material** → choose a type: *FAQ* (question/answer pairs — paste Markdown using
`## Pergunta:` / `## Resposta:` or fill in the pairs), *document* (PDF, MD, or TXT up to 20 MB, or
pasted text), *catalog* (from the connected store), or *conversations* (automatic learning). Each
material needs a unique name. Indexing is asynchronous: material shows as "pronto" once indexed.
Without an OpenAI key, it remains unindexed and the screen displays a notice. Materials belong to
the organization; each agent selects which ones to use.

## 6. AI › Follow-ups ("Fluxos")

**Começar de um modelo** is the quickest path, and for clinics it is the recommended one: four
ready-to-use flows with written messages — *appointment* (follow up with people who went quiet
while booking; starts after one day of silence), *exam* (schedule the requested exam; starts at
the pipeline stage you choose), *surgery* (follow up on the decision for almost three months),
and *no-show* (reschedule a missed appointment; starts when someone confirms the no-show in the
calendar). Installing **does not send a message**: the flow starts as a draft with its trigger set
and opens in the builder so the user can review the messages in the clinic's voice. In all four
flows, any reply ends the flow and returns the conversation to the agent. Templates are in
`lib/followup/templates/`; to check which ones exist rather than relying on this description:
`grep -n 'jornada:' lib/followup/templates/clinica.ts`.

⚠️ After installing, **two** steps remain. Without them, the flow appears in the list but never runs:
click **Publicar** in the builder, then enable the flow on the agent (step 7 below, the
*follow-ups que arma* field). An automatic trigger only creates an enrollment if a **published**
agent enables the pointer. Forgetting the second step is no longer silent: an hourly check opens
an alert in the **Central de avisos** for each published flow that no agent enables, and closes it
automatically when the link is added. This applies to silence, customer replies, stage changes,
opened cases, and no-shows; manual and webhook triggers work without an agent and do not generate
an alert.

**Novo fluxo** → name (unique). In the editor, configure a **trigger** (manual; silence for N
minutes; customer returns after X without replying — number + minutes/hours/days, default 1 day,
maximum 90 days; stage change; missed appointment; open case; webhook) with *cancelar quando
responder*. Then add nodes: **wait** (fixed, 5 minutes to 90 days, or smart with a minimum/maximum),
**message** (text, AI-generated with instructions, or message template), **condition** (stage, tag,
steps completed, last outcome), **classify reply** (up to 8 classes, minimum 15-minute grace
period), and **end** (converted, exhausted, custom). Handoff policy: pause, cancel, or continue.
**Publicar** validates the graph (trigger present, no unreachable nodes, fallback path, cycles only
with a wait). Drafts do not run.

## 7. AI › Agents

**Novo agente** → **Configuração** tab: name, description, priority (breaks ties when two
published agents serve the same number); **prompt**; provider, model, and credential (or
"chave desta instalação"); **number** it serves; **pipelines** where it can move leads (none =
conversation only); **materials** it can search; **follow-ups** it can enable; human handoff
keywords (default: "falar com humano", "atendente", "pessoa real"); cases (open a request for the
team); split long messages; service hours (outside them, replies are postponed). **Capacidades**
tab: bundles (*vender* already includes calendar, catalog, knowledge, notes, and pipeline) and
**critical** capabilities one by one (send a one-off message, cancel an appointment, close a case) —
up to 25.

Saving creates **version 1 as a draft**. Any change after publication creates a new version —
published versions are immutable, and **Reverter** creates another version from the previous one.

## 8. Test (the version before publishing)

On the version's test tab, send one message as a fictitious contact. It shows the text the agent
would send, the actions it would try (offer a time, record information, move the deal), and which
guardrails passed or blocked it. AI credit is consumed. There is no conversation history or lead
memory — this tests the first message.

## 9. Publish

Click **Publicar** and confirm. The system explains why it refuses when a validated credential is
missing, the number is not WORKING, the model is no longer in the catalog, or a capability does
not exist. Publication takes effect on the next customer interaction; no restart is required.

## 10. AI › Routers (only with two or more agents on the same number)

**Novo roteador** → name, **Número de WhatsApp** (only one active router per number). Then set up
**Intenções**: for each intent, enter **Nome da intenção** ("wants to book"), **Agente que atende**,
**Quando escolher esta intenção** (the classifier reads this description — write it the way a
customer would say it), and **Frases de exemplo**. Choose an **Agente de fallback** for cases where
no intent matches, and a **Modelo do classificador** ("Automático" uses the organization's
provider). Enable the router. A router without intents or a fallback does not take over the
number; a member without a published version falls back.

## 11. AI › Memory

**Documento da organização**: house rules in prose — **Publicar versão** (applies to all agents on
the next interaction; only an admin can publish). **Aprendizados**: short entries with a
**Título** and **O que o agente deve saber**; "learned automatically" entries come from improvement
proposals and remain pending review.

## 12. AI › Skills

The two platform skills (`agendamento`, `objecao-preco`) are already available to every agent.
**Instalar** creates an organization copy for customization; **Importar** accepts a `.zip`
containing `SKILL.md` (name, description, activation keywords) — it is a conditional text guide,
not a program.

## 13. After setup

Configurações › Webhooks e automações (website form → pipeline → AI message); Equipe
(invitations, roles, manual assignment or rotation); Usage and budget (monthly AI limit). API
tokens are needed only if an external system will connect to the CRM through MCP.
