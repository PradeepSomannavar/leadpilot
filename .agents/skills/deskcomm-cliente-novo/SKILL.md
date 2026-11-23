---
name: deskcomm-cliente-novo
description: 'Guide for setting up a new DeskcommCRM client by niche — clinic, real estate, services/agency, course/infoproduct, store, law firm — creating AI agents, routers, follow-ups, knowledge base, memory, and pipeline in the right order through the UI. ALWAYS use when someone wants to "configure the CRM for a client", "create the clinic agent", "set up customer service", asks "what prompt should I use", "how do I set up the router/follow-up", "upload the knowledge base", or finishes onboarding and asks "what next?" — including agencies implementing for third parties. Conduct intake, prepare the niche package as ready-to-paste text, and guide the user screen by screen through testing.'
metadata:
  publico: non-technical user, agency, implementer
  ponto-de-partida: after onboarding (the wizard stops at the pipeline and invitations)
---

# Set up a new client by niche

Product onboarding covers the pipeline and invitations. The setup that makes an agent **actually
sell** for a niche — a prompt that understands the business, a router when there is more than one
agent, follow-ups for people who go quiet, a knowledge base, organization memory, and the right
capabilities — comes later, with no guided screen. This guide is the wizard's missing step 8. A
user requested exactly this in repository discussion #673.

## How to work

- **Conduct intake before configuring anything.** You do not know the user's business; they do.
  Ask one question at a time, based on what the system requires (`references/triagem.md`).
- **Prepare the package as text, then apply it through the UI.** Some product guardrails are only
  enforced through the UI (audit, validated publishing, knowledge-base indexing). Do not create
  anything with SQL — the engine reads the agent's **published version**, not the table. Direct
  edits have no effect and bypass auditing. The file-based workflow for technical users is in
  `references/por-arquivo.md`.
- **Do not invent business rules.** Prices, timelines, cancellation policies, and business hours
  must come from the user or their documents. Turn anything undocumented into a question, not an assumption.
- **Do not repeat in the prompt what the engine already enforces.** Introducing itself as an
  assistant, not inventing prices, respecting STOP, sending-hour limits, and promises without an
  open case are all mechanical guardrails (`references/prompt-do-agente.md`). Repeating them in the
  prompt wastes context and leaks internal vocabulary.
- **Publishing is a human action.** Leave everything as a draft, test with the Testar button
  (which runs the real engine in sandbox mode), and show what the agent would reply. The user clicks
  "Publicar," or explicitly tells you "you can publish."

## Step 0 — understand the user's starting point

Ask one question at a time: Is the installation live, and is onboarding complete (business name,
connected WhatsApp, basic agent, pipeline)? Is this for the user's own business or a client? Which
niche — clinic/practice, real estate, services/agency/construction, course/coaching/infoproduct,
store, or law firm?

If there is no installation, use `deskcomm-instalar`. Without connected WhatsApp, nothing can be
published — the agent requires a number with WORKING status. For a niche outside the six listed,
use the generic package and adapt it during intake.

## Step 1 — intake

`references/triagem.md` lists everything the system requires and why, grouped by: business (name,
what it does, time zone), channel (number, service hours), AI (provider, OpenAI key for audio and
the knowledge base), pipeline (stages with one "won" and one "lost", vocabulary), agents (one or
more; tone, what they can promise, when to hand off to a human), router (only with two or more
agents on the same number), follow-ups (silence, no-show, abandonment), knowledge (FAQ, documents,
catalog), memory (house rules), promises (price floor, discount, installments), automations, and
team.

Record the answers in a `pacote-<cliente>.md` file in the folder the user specifies. This is the
implementation document and the source for content pasted into the screens.

## Step 2 — build the niche package

Start with the niche package in `references/nichos.md` (pipeline, vocabulary, prompt template,
router intents, follow-ups, FAQ questions, memory entries, capabilities) and fill it in using the
intake answers. Follow the structure in `references/prompt-do-agente.md`: identity, what the
business does, diagnosis before offering, qualification, situations and responses, limits, style,
and when to call a person. Never name a tool or say "send everything you don't know to Manager
Fulano" — that makes the model stop using the calendar.

## Step 3 — apply through the UI, in this order (required by the schema)

The order matters because each step depends on the previous one. For each screen, its fields, and
what they do, see `references/pela-tela.md`.

1. **Conexões** — the number must have WORKING status (onboarding already connected it).
2. **IA › Credenciais** — add the provider key (validated in the background; only validated
   credentials can publish) and, if AI does not use OpenAI, the OpenAI key for audio and the knowledge base.
3. **IA › Provedores** — choose an inexpensive model for supporting tasks (router classifier,
   follow-up) and a tool-capable model for customer service.
4. **Pipeline** — add the package stages, exactly one "won" and one "lost" stage, map the agent's
   7 steps (new, contacted, qualifying, qualified, negotiating, won, lost), and set the vocabulary.
5. **IA › Conhecimento** — add FAQs (question/answer pairs) and documents (PDF/MD/TXT up to
   20 MB). Indexing is asynchronous and requires an OpenAI key; check for "pronto" status.
6. **IA › Follow-ups** — create and build the flow (trigger → wait → message → condition → end),
   then publish it. Unpublished flows do not run.
7. **IA › Agentes** — create one agent per role: prompt, provider/model/credential, channel,
   pipelines it can move deals in, knowledge sources, follow-ups it can enable, capabilities
   (bundles; critical ones individually), human handoff keywords, and cases. Save as a draft.
8. **Testar** — the button runs the real engine in sandbox mode with one message. Review the text,
   attempted actions, and guardrails that blocked the response. A five-message test script for each
   niche is in `references/nichos.md`.
9. **Publicar** — the user clicks. Only afterward, set up **IA › Roteadores** (two or more agents
   on the same number: intents with descriptions and examples, fallback), **IA › Memória** (house
   rules), **IA › Skills** (install `agendamento` and `objecao-preco` for customization),
   automations, and team invitations.

## Step 4 — hand off

Final checklist, verified in the UI: agent published for the correct number; router active with
all members published; follow-ups active; knowledge base shows "pronto"; memory published; each
test scenario got the expected response; the user knows where to change each setting. If anything
is missing (no OpenAI key, no documents), note in `pacote-<cliente>.md` what is missing and what
happens until it is provided — do not leave the gap invisible.

## What you must never do

- Do not write to or edit database tables to configure the product (it has no effect and bypasses auditing).
- Do not publish an agent version until the user has reviewed the test and approved publication.
- Do not put prices, timelines, or policies in the prompt if a catalog or knowledge base exists —
  those sources could diverge.
- Do not put internal vocabulary in the prompt (tool names, "lead_id", "etapa qualified"): the
  engine blocks jargon in responses, and the prompt would trigger the block.
- Do not install a product skill or enable a "critical" capability (send one-off messages, cancel
  appointments, close cases) without explaining what it lets the agent do on its own.
