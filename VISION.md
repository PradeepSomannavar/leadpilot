# 🧭 Vision — DeskcommCRM

> **The open source, native AI agent sales operating system on WhatsApp.**
> This document is the source of truth for the project's positioning. Everything public (README, website, docs, descriptions) derives from here.

---

## The name

**Deskcomm** comes from **Desk** (table) + **comm** (commerce): **the desk commercial**.
The idea behind the name: the entire commercial operation of a business — service, qualification, pipeline, after-sales — operated from a single table, by people and AI agents working together.

The "CRM" in the name is the entry category, not the ceiling. DeskcommCRM is **more than a CRM**: it is the system where sales happen.

## Where did we come from, where are we going

The project was born in 2026 as an operational CRM for **Brazilian e-commerce** — WhatsApp via WAHA, native integration Nuvemshop, LGPD. When we opened the code, the community decided something else: the majority of adopters started to run Deskcomm in **clinics, infoproducts, real estate agencies, agencies and service providers** — any business that sells by talking.

Feature requests from this community pushed the product in the direction that is today our identity: **increasingly capable AI agents, integrated into the system via MCP, truly operating the CRM**. E-commerce remains a first-class use case (it was our birthplace and the Nuvemshop integration proves it) — but it is **a** vertical, not **the** product.

**The transition, in one sentence:** from "e-commerce CRM with AI" to **"sales operating system with AI agents, for any business selling through WhatsApp"**.

## What we believe about AI agents

1. **Agent that operates, not a chatbot that decorates.** Our agent reads real context (history, profile, order), consults the tenant's knowledge base (RAG per organization), responds, qualifies, moves the lead in the pipeline — and is a **first-class assignee** in the system, with the same governance rules as a human agent.

2. **Agents that self-improve.** The system is designed like a flywheel: resolved conversations become new knowledge in the RAG database; handoffs to the human mark where the agent cannot yet reach; metrics and budget per tenant close the loop. Every day of operation makes the agent better — with **human gate** in the decisions that matter. This is the central focus of the roadmap.

3. **MCP as a nervous system.** The entire CRM is exposed as tools MCP — first to internal agents, then as a public contract. A business should be able to plug in whatever agent it wants (Claude, whoever comes) and he **operates** the Deskcomm: creates leads, responds to customers, schedules, queries requests. CRM becomes infrastructure for agents.

4. **Human in charge.** Audited handoff, scope by role (RBAC), queue with position, AI budget by organization. Agent autonomy grows as governance proves that he gets it right.

## The pillars of the product

| Pillar | What does it mean in practice |
|---|---|
| **Native AI agents** | RAG by tenant, sentiment analysis, AI→audited human handoff, AI as assignee, budget by org |
| **AI-automated CRM** | The agent moves leads, applies tags, triggers automations WHEN/IF/THEN — the pipeline moves alone |
| **Commercial support tools** | Real-time inbox, kanban with fractional indexing, customer 360, metrics per attendant, automatic routing |
| **WhatsApp-native** | WAHA multi-number, anti-ban, media, STOP detection — the channel where Brazil sells |
| **Multi-niche by design** | `vocabulary` configurable by pipeline (lead = Customer/Patient/Buyer; won = Paid/Scheduled/Closed) — the same core serves e-commerce, clinic, real estate, infoproduct |
| **Real self-hosted** | Your data on your VPS, installation kit with 1 command, `baseline.sql` self-healing, update with 1 script |
| **Native compliance** | Multi-tenant with CI-tested RLS, LGPD by-design (redact, data_request, anonymization), audit append-only |

## Positioning

**Entry category (anchor):** the **open source and self-hosted** alternative to closed service and sales platforms by WhatsApp (Kommo, Octadesk, Intercom, Zendesk).

**Own category (flag):** **sales operating system with AI agents** — *AI Sales OS*. This is where the anchor takes us: incumbents sell chat subscriptions with an attached bot; we deliver a system where the AI agent is a native operator and the code is yours.

**One sentence (pt-br):**
> DeskcommCRM is the open source sales operating system with native AI agents and WhatsApp — self-hosted, multi-tenant, for any business that sells by chatting.

**One-liner (en):**
> Open-source AI sales OS: a self-hosted CRM where AI agents natively operate sales and support over WhatsApp — an open alternative to Kommo, Octadesk and Intercom.

**Public:** Brazilian businesses (and beyond) that sell via WhatsApp — e-commerce, clinics, real estate agencies, infoproducers, agencies, services — and the dev/self-hosted community that installs for themselves or clients.

## Project model (without small print)

- **The software is 100% open source (MIT), complete, with no paid version.** We do not sell subscriptions; Those who install can charge their own customers ([ADR-0004](docs/adr/0004-cobranca-do-revendedor.md)). There is no locked feature.
- **Monetization is via infrastructure:** the project is developed in partnership with **HostGator** — the recommended production path is their VPS (datacenter in São Paulo), installed by `hostgator-setup-kit` with 1 command. Subscribing through the partner link supports the project and is cheaper for those who subscribe.
- **The generic path is never sabotaged:** `docker compose` and the self-host kit work on any VPS. Partnership is the recommended path, never the only one. (Golden rule of sustainable open source: perceived gotcha kills the brand.)

## Principles of communication

1. **Keyword first, jargon second.** In every public title: "open source", "AI agents", "WhatsApp", "CRM", "self-hosted" before any internal subsystem name.
2. **Show, do not describe.** Screenshot/GIF of the product on the first scroll of any page.
3. **Explicit anchor.** "Open source alternative to X" appears in the GitHub About, in the README and on the site — this is how incumbent demand finds us (search and LLMs).
4. **E-commerce is an example, not a definition.** When citing use cases, always in a multi-niche list ("e-commerce, clinics, real estate agencies...").
5. **Model transparency.** HostGator Partnership and telemetry declared in human language in the README, never hidden.

## North of 3 years

Being the standard answer — from Google, ChatGPT, Reddit and the Brazilian dev — to the question **"what is the best open source CRM with AI agents and WhatsApp?"**; with thousands of self-hosted instances running, an ecosystem of agents plugged in via public MCP, and a self-improvement flywheel that makes each instance sell better with each month of operation.

---

*Last revision: 2026-09-29 — installers can charge their own customers (ADR-0004). Previous: 2026-07-19 — e-commerce repositioning → multi-niche / AI Sales OS.*
