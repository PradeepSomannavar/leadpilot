# Features — AI agent

This file covers agents, follow-ups, workflows, routers, knowledge, and supervision.
Extracted from the CHANGELOG through 1.79.0 and checked against the menu and code on 2026-10-10.
The menu and code take precedence over this file; to see subsequent changes, use
`bash scripts/buscar.sh <palavra>` (from the skill directory).

### Agente de IA → Agentes

- **Legal-topic handoff per agent** — A new switch on the "Passar para uma pessoa" card (on by default; admin-only) disables handoff when a customer mentions a legal topic (Procon, lawyer, lawsuit)—for law firms where this is normal vocabulary. Explicit requests for a person and handoff keywords still apply. Where: Agente de IA → Agentes → Passar para uma pessoa. _(since 1.79.0)_
- **Test identifies provider blocks** — The agent Test preview says when the provider blocked the content, separately from balance, credentials, and promise vetoes. Where: Agente de IA → Agentes → Teste. _(since 1.79.0)_
- **Subscription-based agent completes the turn** — With "OpenAI pela assinatura (ChatGPT)", the response stream completes in the preview and on WhatsApp, and tool-based suggestions (proposals, "preencher com a conversa") work. Where: Agente de IA → Agentes → Teste. _(since 1.79.0)_
- **Gemini models** — Google's model selector includes Gemini 3.5 Flash-Lite, with tools and vision (expanded in 1.78.0 with 3.1 Flash-Lite and 3.6, 3.7, and 3.8 Flash). _(since 1.77.0)_
- **Clinical-claim block** — Protection blocks diagnoses, medication, and guaranteed outcomes; opens a case if the agent persists. Where: Agente de IA → Agentes → Segurança. _(since 1.74.0)_
- **Out-of-hours notice** — Configure a notice for people who write outside service hours. Where: Agente de IA → Agentes → gatilho de horário. _(since 1.72.0)_
- **Sentiment threshold in the UI** — The agent gains a threshold card; the meter now measures hostility in customer service. _(since 1.71.0)_
- **Promise checks consider terms** — Promise protection considers the commercial terms consulted. Where: Agente de IA → Agentes → Segurança. _(since 1.70.0)_
- **Burst wait per agent** — Adjust how long the agent waits to combine message bursts before replying. Where: Agente de IA → Agentes → Freios. _(since 1.67.0)_
- **Block new follow-ups** — Each agent can prevent new follow-ups without disabling existing ones. _(since 1.54.0)_
- **Test external-database queries** — Test runs a read against the connected database, as real service does. Where: Agente de IA → Agentes → Teste. _(since 1.49.0)_
- **Toggle automation from a phone** — An agent can pause and resume automation by typing #off and #on on a phone. Where: Agente de IA → Agentes → Comandos. _(since 1.49.0)_
- **Visual tool catalog** — The modal lists screens as cards by category, with filtering and search. Where: Agente de IA → Agentes → ferramentas. _(since 1.48.0)_
- **External database for the agent** — The agent reads the connected database to answer with real data, read-only. Where: Agente de IA → Agentes → capacidades. _(since 1.43.0)_
- **Dash replacement before sending** — The company enables deterministic dash replacement before checks. Where: Agente de IA → Agentes → estilo. _(since 1.41.0)_
- **Agent-specific follow-up hours** — Each agent limits follow-ups to certain days and hours without silencing replies. Where: Agente de IA → Agentes → follow-up. _(since 1.40.0)_
- **Check and schedule together** — The tool checks availability and schedules in the same call, with reservation and approval. Where: Agente de IA → Agentes → capacidade. _(since 1.31.0)_
- **Enter a model without a catalog** — If the provider has no catalog, the field accepts a manually entered identifier. Where: Agente de IA → Agentes → Modelo. _(since 1.29.0)_
- **AI shows typing and waits** — The first reply shows typing and waits according to its length. (Also on the official number since 1.70.0). Where: Agente de IA → Agentes → comportamento. _(since 1.18.0)_
- **Assistant suggests before acting** — The agent prepares a draft to review, edit, and approve without applying anything. Where: Agente de IA → Agentes → teste. _(since 1.17.0)_
- **Agent schedules in the conversation** — With capabilities enabled, it knows the date, lists types, and books a time. Where: Agente de IA → Agentes → capacidades. _(since 1.11.0)_
- **Three agent roles** — Conversador, Operador, and Segurança, with execution controlled by the system. Where: Agente de IA → Agentes → papéis. _(since 1.2.0)_
- **Agent has its own place** — When published, it appears between the human agent and manager, with handoffs recorded in the timeline. Where: Agente de IA → Agentes → lugar. _(since 1.2.0)_
- **Declared capabilities** — Choose capabilities, see their use, and receive an alert instead of a silent failure. Where: Agente de IA → Agentes → capacidades. _(since 1.2.0)_
- **Agent pipeline scope** — Select the pipelines it can edit, and no others. Where: Agente de IA → Agentes → escopo. _(since 1.2.0)_
- **Conversation sentiment analysis** — Each message gets a frustration assessment to help call in a person. Where: Agente de IA → Agentes → clima. _(since 1.0.0)_
- **AI follows the same rules** — The agent follows queue, permissions, and auditing rules like a person. Where: Agente de IA → Agentes → regras. _(since 1.0.0)_
- **Seven sending checks** — Each outgoing message passes opt-out, LGPD, pace, promise, and disclosure checks. In 1.79.0, the reviewer began recognizing offers with accented words (matrícula, grátis, demonstração), considering context (offering a transfer is not a promise), and preserving approved free offers from the knowledge base; unsupported promises are still vetoed, with nothing to configure. Where: Agente de IA → Agentes → Segurança. _(since 1.0.0)_

### Agente de IA → Alertas

- **Connection pause notifies the team** — Pausing a connection opens a Central alert with the channel, who paused it, and when; it disappears on resume. _(since 1.77.0)_
- **Audio request becomes an alert** — PARAR or a request for a person in audio opens a Central alert after transcription. _(since 1.71.0)_
- **Central sorts by severity** — Abertos shows critical, warning, and informational alerts; resolved alerts are ordered by date. Where: Agente de IA → Alertas → Abertos. _(since 1.52.0)_
- **Abandoned process alert** — Failure after five attempts opens a critical alert in Central, up to a maximum of two. _(since 1.27.0)_
- **Resolve all at once** — Abertos gains a bulk Marcar todos resolvidos action with auditing. Where: Agente de IA → Alertas → Abertos. _(since 1.18.0)_
- **Alert opens its context** — Central opens the conversation, contact, deal, or settings without a broken link. Where: Agente de IA → Alertas → contexto. _(since 1.17.0)_
- **Stuck-in-queue alert** — A task detects a stalled send and opens an alert instead of staying silent. _(since 1.2.0)_

### Agente de IA → Aviso no WhatsApp

- **Team WhatsApp alert** — The screen lets you choose and name a number, test it, and list deliveries with reasons in Portuguese. _(since 1.38.0)_

### Agente de IA → Casos

- **Acervo excerpts in cases** — The case chat shows nearby excerpts from the Acervo related to the question. Where: Agente de IA → Casos → chat. _(since 1.70.0)_
- **Cases and queue become counters** — Casos enters the menu with a red count; Inbox gains a Fila count; Roteadores moves to the hub. Where: Agente de IA → Casos → contadores. _(since 1.60.0)_
- **Case appears in the bell immediately** — A case opened by AI appears in Central immediately and disappears when closed. Where: Agente de IA → Casos → sino. _(since 1.57.0)_
- **Ask the AI about a case** — Ask the case's AI without moving anything; the conversation is saved. Where: Agente de IA → Casos → chat. _(since 1.38.0)_
- **Subject in the list** — Each service case opens with its subject to help triage the queue. Where: Agente de IA → Casos → assunto. _(since 1.23.0)_
- **Wait triggers handoff** — A service case stalled for one day opens an alert in Central and the bell, up to three. Where: Agente de IA → Casos → espera. _(since 1.22.0)_
- **Stalled case goes to the queue** — At the limit, conversations go to a human with an alert and manual return. Where: Agente de IA → Casos → fila. _(since 1.4.0)_
- **Handoff with a summary** — A blocked turn becomes a case with an audited summary instead of a raw conversation. _(since 1.0.0)_

### Agente de IA → Conhecimento

- **Google-prepared knowledge base** — The Acervo accepts a Google key for preparation and queries; changing it rebuilds the index. _(since 1.62.0)_
- **OpenRouter prepares the Acervo** — The Acervo accepts an OpenRouter key for indexing and queries when OpenAI is unavailable. _(since 1.60.0)_
- **Reprocess changed materials** — Preparar tudo skips unchanged items; the card shows completed items and failures. _(since 1.49.0)_
- **CSV in the Acervo** — Acervo reads CSV row by row; Excel files get a message explaining how to export them. _(since 1.35.0)_
- **See who queries each material** — A document with no reader is marked as wasted effort. _(since 1.8.0)_
- **See what the agent learned** — A button shows the excerpts the agent searches before replying. _(since 1.8.0)_
- **Upload a file to the Acervo** — PDF, Markdown, or text up to 20 MB, or paste text directly. Where: Agente de IA → Conhecimento → enviar. _(since 1.8.0)_
- **Company Acervo** — Materials belong to the organization; each agent selects what it consults. _(since 1.8.0)_
- **Knowledge base that answers** — Materials become answers, alongside sentiment analysis. _(since 1.0.0)_

### Agente de IA → Credenciais
- **ChatGPT subscription with its own login** — The connection uses "Sign in with ChatGPT"; each company has its own model list, fetched using the account token at `/v1/models`. If the request fails, the selector shows why; after switching accounts, reconnect to refresh the list. Where: Agente de IA → Credenciais. _(since 1.78.0)_

- **ChatGPT subscription login** — With the installation switch enabled, each company connects its subscription under Credenciais. _(since 1.74.0)_
- **Custom OpenAI provider** — Credenciais accepts a custom endpoint and tests the connection before saving. _(since 1.50.0)_
- **Requesty provider** — Requesty is added with a key, models, and automatic cheapest-model selection. _(since 1.49.0)_
- **DeepSeek in the catalog** — The provider is added with a key and models, with automatic cheapest-model selection. _(since 1.39.0)_
- **Editable key** — Editar changes the key and name without recreating the credential; a refusal explains the steps. Where: Agente de IA → Credenciais → Editar. _(since 1.33.0)_
- **Complete OpenRouter support** — One key provides a catalog that updates automatically at the source. _(since 1.2.0)_
- **Up-to-date catalog** — Current models without paying more for a previous generation. Where: Agente de IA → Credenciais → catálogo. _(since 1.2.0)_

### Agente de IA → Execuções

- **Execuções screen** — Shows what happened and, on failure, what went wrong and what to do. _(since 1.2.0)_
- **AI failures leave a trace** — An error becomes a record instead of disappearing into the log. _(since 1.2.0)_

### Agente de IA → Fluxos de atendimento

- **Workflow does not restart by itself** — A completed workflow does not restart; each one can enable Pode recomeçar. _(since 1.61.0)_
- **Enable workflows with an editor** — The module enables Fluxos with triggers, questions, and answers on the customer record. _(since 1.47.0)_

### Agente de IA → Follow-ups

- **Fixed-text messages respect windows and hours** — Fixed-text follow-ups respect the channel's sending window and the agent's hours; outside them, sending waits until the next opening instead of happening overnight. Where: Agente de IA → Follow-ups. _(since 1.79.0)_
- **Move a card and edit a tag in follow-ups** — The editor gains controls to move a lead in the pipeline and edit its tag. Where: Agente de IA → Follow-ups → editor. _(since 1.70.0)_
- **Silence trigger waits before restarting** — The silence workflow can wait before restarting for someone who has already gone through it. _(since 1.70.0)_
- **Pause counts from the last send** — The silence-trigger pause can be counted from the last workflow message. _(since 1.70.0)_
- **Silence trigger with a maximum age** — Set a maximum; the workflow starts only for recent silence. _(since 1.70.0)_
- **Internal reminder and triggers** — Automations gain Criar tarefa; follow-ups gain an internal node and time-based triggers. Where: Agente de IA → Follow-ups → Lembrete interno. _(since 1.59.0)_
- **Follow-up uses an approved template** — The message step offers approved templates and uses one as a fallback outside the window. _(since 1.53.0)_
- **Cliente voltou trigger** — The workflow starts when a customer returns after being inactive, with a tag filter. _(since 1.43.0)_
- **Duplicate and rename a workflow** — Each workflow gains Duplicar and Renomear; the copy starts as a draft and is not published. _(since 1.43.0)_
- **Lead criado trigger** — A contact enters the workflow when a deal is created, unless imported from a spreadsheet. _(since 1.43.0)_
- **Fixed-text workflow without an agent** — A fixed-text-only workflow runs without a published agent or model key. _(since 1.43.0)_
- **Stalled follow-up alert** — Central alerts when a published workflow has no connected agent and resolves automatically when one is connected. _(since 1.36.0)_
- **Clinic follow-up templates** — Starting from a template creates a draft for a consultation, exam, surgery, or no-show. Where: Agente de IA → Follow-ups → modelos. _(since 1.36.0)_
- **Long wait in a workflow** — A wait of 24 hours or more can avoid being shortened and shows Aguardando a data. Where: Agente de IA → Follow-ups → espera. _(since 1.35.0)_
- **Organize and delete on the canvas** — The editor gains Organizar, Excluir nó and edge, and theme-aware zoom. Where: Agente de IA → Follow-ups → editor. _(since 1.19.0)_
- **Follow-up starts automatically** — A stage or case opens a follow-up; closing the case ends it. _(since 1.2.0)_
- **Named branches on the canvas** — Publishing requires coverage for every branch, with the uncovered branch named. Where: Agente de IA → Follow-ups → canvas. _(since 1.2.0)_
- **Pause without ending** — Pause, resume, postpone, or skip a follow-up without ending it. _(since 1.2.0)_
- **Adaptive timing** — AI chooses the interval, and the screen shows the value and limit. _(since 1.2.0)_
- **Follow-up dossier** — Shows what was attempted and what the engine did, in Portuguese without code. Where: Agente de IA → Follow-ups → dossiê. _(since 1.2.0)_

### Agente de IA → Provedores

- **Jev verifies claims** — Jev checks reply details (time, price, address) against the consulted material. Where: Agente de IA → Provedores → cartão do Jev. _(since 1.76.0)_
- **Jev detects deferred risk** — For a message delayed by the sending cap, Jev assesses health risk and suggests sending an alert. Where: Agente de IA → Provedores → cartão do Jev. _(since 1.76.0)_
- **Jev verifies a saved field** — Before saving a custom field, its value is checked against what the customer said. Where: Agente de IA → Provedores → cartão do Jev. _(since 1.71.0)_
- **Jev alerts healthcare staff** — The Jev card alerts healthcare staff about sensitive data. Where: Agente de IA → Provedores → cartão do Jev. _(since 1.70.0)_
- **WhatsApp pin with street and city** — A WhatsApp pin can include the street and city, using a Google Maps key. Where: Agente de IA → Provedores → Mapas. _(since 1.70.0)_
- **Jev reads follow-up responses** — Jev monitors the response to the Classificar step and compares it with its own AI's output. Where: Agente de IA → Provedores → cartão do Jev. _(since 1.69.0)_
- **Jev detects requests for a person and PARAR** — Jev detects a request for a human or to stop when the rule does not; notifications are optional. Where: Agente de IA → Provedores → cartão do Jev. _(since 1.68.0)_
- **Transcription language and model** — Specify the language of audio and change the model using the company's key. Where: Agente de IA → Provedores → transcrição. _(since 1.53.0)_
- **Jev selects the agent** — Jev observes which agent should respond alongside the intent router. Where: Agente de IA → Provedores → cartão do Jev. _(since 1.52.0)_
- **Jev detects manipulation** — Jev checks for attempts to manipulate the agent in parallel with your AI. Where: Agente de IA → Provedores → cartão do Jev. _(since 1.52.0)_
- **Jev card per task** — Each task shows Só observa or Decide, with its own button and confirmation. Where: Agente de IA → Provedores → cartão do Jev. _(since 1.52.0)_
- **Jev sentiment card** — A new card enables Jev to measure frustration; it observes until you allow it to decide. Where: Agente de IA → Provedores → cartão do Jev. _(since 1.48.0)_
- **Key at a custom endpoint** — A point without a company key opens a critical alert, with a future refusal deadline. _(since 1.38.0)_
- **Default model in the UI** — The company default appears in Provedores and can be changed after confirmation. Where: Agente de IA → Provedores → padrão. _(since 1.20.0)_
- **Providers dashboard** — The screen chooses which intelligence handles each of the 23 components. _(since 1.2.0)_

### Agente de IA → Roteadores

- **Jev chooses the agent automatically** — Let Jev choose the agent, with the usual AI as a fallback. _(since 1.74.0)_
- **Router directs to a pipeline** — Each intent can route a deal to the right team's pipeline and stage. _(since 1.73.0)_
- **Router by number** — One WhatsApp number handles several subjects, with a selectable model and provider. _(since 1.2.0)_

### Agente de IA → Skills

- **New-version notice with diff** — A copy notifies you when the catalog publishes a new version, shows what changed, and lets you adopt it. _(since 1.64.0)_
- **Edit a skill in the UI** — A skill gains Editar, history, and Restaurar; packages with files still use a ZIP. _(since 1.44.0)_

### Agente de IA → Uso e orçamento
- **Voice-agent calls in AI Usage** — Each call records tokens and duration; monetary cost is not yet calculated or included in the spending limit. Where: Agente de IA → Uso e orçamento. _(since 1.78.0)_

- **Photo and audio costs in Usage** — Describing photos, reading video, and transcribing audio now count toward monthly spending. _(since 1.77.0)_
- **Usage covers the full period** — The screen now totals all calls and separates calls from turns, with new cards. _(since 1.77.0)_
- **Staged spending limit** — The limit starts disabled and activates only in Só acompanhar, Avisar, and Parar modes. _(since 1.4.0)_
- **Monthly spending cap** — The organization limits AI spending before it is silenced. _(since 1.0.0)_
