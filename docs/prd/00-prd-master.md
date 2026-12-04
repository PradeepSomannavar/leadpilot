---
title: DeskcommCRM — PRD-Mestre
version: 0.2
status: under review
date: 2026-07-19
owner: Rafael Melgaço
referencia_arquitetural: docs/research/reference-synthesis.md
---

# DeskcommCRM — PRD-Mestre

> Index document of the vision, scope and structure of the product. Each subsystem is detailed in sub-PRDs (`01-plataforma-base.md` ... `06-nuvemshop-lgpd.md`). Legacy architectural decisions are in `docs/research/reference-synthesis.md`.

---

## 0. Transition note (2026-07) — from "e-commerce CRM" to "AI Sales OS"

This PRD was born (v0.1, April/2026) with the product positioned as an **operational CRM for e-commerce**. After the open source, the reality of adoption changed the product: the majority of the community runs Deskcomm in **clinics, infoproducts, real estate agencies, agencies and services**, and feature requests specialized us in **AI agents integrated via MCP**. The current positioning is at [`VISION.md`](../../VISION.md):

> **Open source sales operating system with native AI agents and WhatsApp — self-hosted, multi-tenant, for any business that sells via chat.**

Implications of reading this document and sub-PRDs:
- **E-commerce moves from product definition to first vertical.** References to Nuvemshop, order pipeline and e-commerce vocabulary remain valid as the source vertical template — the mechanism that generalizes them is the pipeline-configurable `vocabulary` (Sub-PRD 02 §3.7).
- **The commercial model is open source + infrastructure** (partnership HostGator for self-host on VPS), not subscription sales. Mentions of "SaaS mode" describe a preserved architectural choice, not the current business plan.
- Sub-PRDsrequirements, contracts, and technical decisions remain valid — the multi-tenant architecture with configurable `vocabulary` is what allowed multi-niche expansion without refactoring.

---

## 1. Executive Summary

**What it is.** DeskcommCRM is an open source sales operating system with native AI agents — an operational CRM where AI serves, qualifies, and moves the pipeline alongside humans. Unifies human service, agents with RAG per tenant, order/deal management and after-sales pipeline on a single multi-tenant platform, with WhatsApp as the primary channel (via WAHA, unofficial API). Born specialized in e-commerce (original vertical, with Nuvemshop integration); Today, any business that sells by talking is suitable — see Transition Note (§0).

**Who uses it.** Each person operates the organizations to which they have an active link, with their own role in each one. The platform administration manages the installation; When you need to track data from an organization, you open a temporary edit or read-only session, linked to the authenticated and audited session with the real actor. This tracking does not create membership or a cross-tenant unified box. The current contract is at [`docs/support-sessions.md`](../support-sessions.md).

**Who is the target customer (tenant).** Brazilian SME that sells via WhatsApp — e-commerce, clinic, real estate, info producer, agency or service — in the range of ~300 calls/day, 2–5 human attendants and 1–2 numbers WhatsApp. The original calibration profile (e-commerce Nuvemshop with ~5 thousand orders/month) remains the load reference.

**Competitive differentiator.** Four elements together — absent in incumbent competitors (Kommo, Octadesk, Zendesk, Pipedrive, RD CRM):
1. **AI agents operating CRM** with RAG per tenant (FAQ + business policies + synchronized catalog + resolved conversations), not decorative chatbot — with self-improvement track: resolved conversations feed back into the knowledge base.
2. **Multi-niche by design**: configurable pipeline, vocabulary and metrics per tenant (`vocabulary` per pipeline) — the e-commerce cycle ("Abandoned Cart → Paid → Shipped → Delivered → After-Sales") is the source vertical template, not the product boundary.
3. **MCP-ready**: architecture includes MCP server (internal today; public contract in Phase 2) with 19 canonical tools for LLMs to operate the system.
4. **LGPD native**: redact and data_request as first-class contract (including Nuvemshop webhooks in the e-commerce vertical), not afterthought.

**Major constraints.** MVP-B in production in **8–12 weeks**. Mandatory stack: adopted bundle (Next.js 14+ App Router + Supabase + WAHA Plus + MCP separate server on Node ESM). LGPD since day 1. Multi-tenant architecture with RLS Postgres on every tenant-aware table.

---

## 2. Problem & Vision

### Problems DeskcommCRM solves

1. **Defragmented service.** PMEs today they serve via WhatsApp Personal Web + spreadsheet + attendant memory. No unified history, no real multi-agent, no audit. When the attendant leaves the company, the relationship with the customer goes with it.

2. **Prohibitive cost of pure human service.** Hiring 5 attendants 12 hours a day is expensive. ROI only closes with AI covering 60–70% of repetitive cases (tracking, exchange, FAQ, shipping policy), keeping humans only for cases with emotional friction or complexity.

3. **LGPD on a weak footing.** Retailers rarely have a formal writing process and data_request. Fines have been growing since 2023 and go to them first — and to the software provider, second. It is not optional compliance.

4. **CRMs Generic B2B are not suitable for those who sell by talking.** Pipedrive, RD CRM and similar were designed for SaaS sales — "Lead → Proposal → Negotiation → Closed" pipeline. Conversational sales (e-commerce, clinical, real estate, infoproduct) have a short, automated, repetitive cycle, centered on WhatsApp. The vocabulary and rhythm are different — and each niche needs its configurable (`vocabulary`).

5. **Without MCP native on the market.** Retailers who want to operate CRM via Claude Desktop or IA agents today do not have a platform that exposes CRM CRUD as MCP tools. Strong trend post-2025; competitive window open.

### Vision

> "DeskcommCRM is the sales operating system where AI and human agents serve customers together from any business that sells through WhatsApp, with unified Customer 360°, native LGPD compliance, multi-tenant operations ready for scale — and agents that self-improve with each resolved conversation."

In three years: to be the standard answer for "best open source CRM with AI agents and WhatsApp" — thousands of self-hosted instances (VPS HostGator as recommended path), ecosystem of agents plugged via public MCP, ready-made templates by niche (e-commerce, clinical, real estate, infoproduct), and the self-improvement flywheel measured in production. Full positioning at [`VISION.md`](../../VISION.md).

---

## 3. Personas & Stakeholders

### 3.1 Service operator — *primary persona in MVP*
**Who.** Person with ties to the organizations they serve; role and interface may vary by bond.
**Pains.** Switch context without loading data from the previous organization. Forgetting customer context between conversations. I don't know if I've already answered a frequently asked question. Know the right time to climb.
**Accurate.** Secure switching between links, 1-click customer context, AI response suggestions, and clear conversation and demand states.

### 3.2 Platform super-admin — *primary persona in MVP*
**Who.** Responsible for the installation and governance of the platform. To follow an organization, choose a temporary edit or read-only session.
**Pains.** Diagnosing an organization without assuming the identity of a customer, leaving a privileged session open or losing the real authorship of the actions.
**Accurate.** Management of organizations, explicit entry and exit from monitoring, limited term, MFA according to current policy, read-only mode that prevails over physical links and audit with the real actor.

### 3.3 Tenant — e-commerce manager (retailer) — *secondary persona in MVP, primary in SaaS*
**Who.** Owner or manager of the e-commerce client. Access the system via tenant super-admin.
**Pains.** Know if the BPO company is providing good service (in MVP) or operating its own service (in SaaS). Configure AI policies, FAQ, RAG base. View metrics (NPS, response time, AI resolution rate).
**Accurate.** Tenant dashboard with operational KPIs, chatbot/RAG configuration, tenant attendant management, exports LGPD.

### 3.4 End customer — e-commerce buyer
**Who.** Individual who purchased or is purchasing from e-commerce. Does not access the system directly; is served via WhatsApp.
**Pain.** Wait 30+ minutes for response. Repeat history every time you change attendant. Not being able to talk to a human when the bot crashes.
**Accurate.** Response in <30s for simple questions, transparent transition to human when complex, context preserved between interactions.

### 3.5 Tenant Agent (SaaS mode, phase 2+)
**Who.** Customer e-commerce employee who operates their own CRM (in SaaS mode).
**Pains.** Similar to BPO Operator, but scope of 1 tenant.
**Accurate.** Same UI as BPO Operator, but without cross-tenant.

### 3.6 ANPD / auditor LGPD — regulatory stakeholder
**Who.** National Data Protection Authority or auditor hired by the tenant.
**Accurate.** Complete audit trail of all operations involving personal data; ability to generate structured exports from any holder within 7 business days; ability to redact (anonymize or delete) within 15 business days.

---

## 4. MVP Scope & Out-of-Scope

### 4.1 Within MVP (Phase 1, 8–12 weeks)

**Base platform**
- Auth multi-tenant via Supabase Auth (JWT with `tenant_id` claim, MFA TOTP forced to admin)
- RBAC with 4 roles (viewer / agent / manager / admin) + platform super-admin
- RLS on every tenant-aware table via `fn_user_org_ids()`
- Audit dense log (`api_audit_log`) on every mutation
- Tenant onboarding (even if not publicly exposed yet)

**Customer 360° (deterministic)**
- Deterministic Identity resolution via email + E.164 phone + CPF
- Timeline event-sourced via polymorphic `crm_lead_activities`
- Custom declarative fields per pipeline (`pipeline.settings.fields`)
- Customizable Vocabulary (lead=Customer, deal=Order, won=Paid, lost=Canceled for e-commerce)

**Channel WhatsApp via WAHA Plus**
- Number connection by QR code via UI
- Receiving messages with HMAC-SHA512 + idempotence via `unique (org, external_id)`
- Send with optimistic persistence (`status='sending'` before dispatch)
- Anti-ban (throttle 1msg/1.2s + jitter, assisted warm-up, copy spinning, automatic STOP detection)
- Multi-number and multi-attendant per tenant
- Media via Supabase Storage (not inline)
- Cron `recover-stuck-messages` + `sync-sessions` + `process-pending-webhooks`

**Kanban Pipeline + Service**
- 5 core CRM tables with fractional indexing (`position_in_stage numeric` + `midpoint()`)
- Default pipeline seeded in signup ("Abandoned cart → Awaiting payment → Paid → Sorting → Sent → Delivered → After-sales")
- Drag-drop with `@hello-pangea/dnd`
- Simple routing (round-robin between agents) and manual assignment
- Tickets as crm_leads + activities; no entity separate from "ticket" in MVP

**Conversational AI + Handoff**
- Chatbot per tenant with customizable prompt
- RAG per tenant (vector store: pgvector or Supabase Vector — to be chosen in the spec)
- Intake: FAQ manual + store policy + catalog Nuvemshop synchronized + previous resolved conversations
- Sentiment detection in real time (each inbound runs high/low frustration binary analysis)
- Automatic handoff when: customer explicitly requests human, sentiment falls below the threshold, AI admits uncertainty, conversation enters a critical stage of the pipeline (e.g. defective after-sales)
- Human attendant sees full bot history when taking over

**Integration Nuvemshop**
- OAuth (App embedded or external, to be defined in the spec)
- Webhooks `order/created`, `order/paid`, `order/cancelled`, `order/fulfilled`, `cart/abandoned`
- Webhooks LGPD `customer/redact`, `customer/data_request`, `store/redact`
- Initial synchronization of products/customers/orders
- Table `orders` linked to `crm_leads` via polymorphic `crm_lead_links`

**LGPDframework**
- Endpoint `/api/v1/lgpd/data-request` — generates structured export (JSON + PDF) in D+7
- Endpoint `/api/v1/lgpd/redact` — anonymization (preferred) or delete cascade as appropriate
- Audit log of all operations on sensitive data
- Granular consent per tenant (separate marketing, transactional, profiling)

### 4.2 Outside of MVP (enters later stages)
- MCP public server (Phase 2)
- Probabilistic Identity resolution (Phase 3)
- Multi-channel plus WhatsApp — Instagram DM, email, web chat (Phase 4)
- Multi-platform e-commerce — VTEX, Shopify (Phase 5)
- Permission by pipeline (`user_pipeline_access` table) — add when real customer asks
- Advanced dashboard analytics and executive reporting
- Loyalty programs, automated NPS, cart recovery via campaign

### 4.3 Deliberate decisions not to do
- **Do not adopt microservices.** Monolith Next.js + Supabase + external service just for WAHA is the acceptable boundary.
- **Do not adopt pure event sourcing.** `event_log` table + workers, lightweight pub/sub pattern. CQRS is overkill at this stage.
- **Do not build speculative multi-platform abstractions beyond `EcommercePlatformAdapter`.** YAGNI until second provider joins.

---

## 5. Legacy Reference Architecture

DeskcommCRM **fully adopts** the architectural doctrine extracted from the material of the *Nichado CRM Class with WhatsApp (WAHA)*. Complete synthesis at `docs/research/reference-synthesis.md`.

**Inherited non-negotiable points:**
- Stack Next.js + Supabase + WAHA Plus
- Multi-tenant via RLS with helper `fn_user_org_ids()`
- 5 core CRM tables (`crm_pipelines`, `crm_stages`, `crm_leads`, `crm_lead_activities`, `crm_lead_links`)
- Explicit polymorphism in timeline and links
- Fractional indexing in kanban
- Idempotence via `unique (org, external_id)`
- `event_log` + workers; **trigger NEVER does HTTP**
- Realtime via Supabase Realtime (postgres_changes + broadcast)
- Canonical REST API `/api/v1/` with cursor pagination, idempotency-key, dual auth
- 4 roles RBAC; permissionless per pipeline in MVP
- DIRC Doctrine (Duplicate / Integrate / Reference / Calculate)
- 19 tools MCP canonical (for Phase 2)

Any spec/epic decision that conflicts with the legacy bundle **requires explicit justification** in the document that decides the divergence.

---

## 6. Differentiating Capabilities (gaps about the reference)

These are the 6 deltas that DeskcommCRM builds on the legacy foundation — where the competitive value lies and where engineering adds something non-trivial:

### 6.1 Native Nuvemshop Integration
OAuth + 8+ webhooks (including LGPD redact/data_request) + initial sync. Adapter pattern (`EcommercePlatformAdapter`) abstracts the interface for VTEX/Shopify to enter later phases without rewriting.

### 6.2 Sentiment detection + automatic handoff
Each inbound message runs lightweight analysis (Haiku 4.5 or dedicated model) in parallel via `event_log`. Configurable threshold per tenant. Timeline marker (`crm_lead_activities.type='handoff_triggered'` with `metadata.sentiment_score`). Documented resumption policy (customer re-engages well? bot resumes? who decides?).

### 6.3 Chatbot RAG per tenant
Vector store per tenant (pgvector or Supabase Vector — to be defined in the spec). Ingestion pipeline with 4 sources: manual FAQ, store policy (PDF/markdown), synchronized Nuvemshop catalog, previous resolved conversations as examples. Call routing combines context (last 20 messages + contact profile + last order) + RAG hits. Default model: Sonnet 4.6 via AI Gateway, Haiku 4.5 for sentiment screening.

### 6.4 Platform super-admin
`platform_admins` maintains cross-management authority for the facility. Operational access to an organization's data occurs through temporary monitoring linked to session Supabase, with target, effective mode, maximum period of one hour, MFA policy and explicit exit. Read-only mode blocks effects even if the actor also has admin membership on the target; Edit mode designs effective role without creating membership. Off-target platform rights remain in place, that is, the mechanism does not globally confine the JWT. Operations performed by application surfaces record the actual actor and support session. Complete contract: [`docs/support-sessions.md`](../support-sessions.md).

### 6.5 AI Provider strategy via Vercel AI Gateway
Default: Vercel AI Gateway with provider fallback (Anthropic primary; OpenAI backup). Native observability (tokens, latency, cost per tenant). Configurable zero data retention. Strings `"anthropic/claude-sonnet-4-6"` instead of direct import from a specific SDK, as per platform guidance.

### 6.6 Adapter pattern for e-commerce platform
Interface `EcommercePlatformAdapter` defines `fetchOrders`, `fetchCustomers`, `subscribeWebhooks`, `redactCustomer`, `dataRequest`. Nuvemshop is the first impl in MVP; VTEX and Shopify come in as additional adapters without changing the domain layer (`crm_leads`, `orders`, etc.).

---

## 7. Conformidade & LGPD

### 7.1 Principles LGPD applied
- **Minimization**: store only what is necessary for service. No secondary data collection without explicit consent.
- **Anonymization preferred over delete**: historical sales must remain in revenue; The customer's name becomes "Anonymized Customer #1234".
- **Audit trail intact**: all sensitive data operations logged with `who/what/when/why`, in an immutable table (`api_audit_log`).
- **Granular consent**: separate marketing/transactional/profiling, each can be revoked independently.

### 7.2 Mechanisms in MVP
- Endpoint `/api/v1/lgpd/data-request` — generates structured export in JSON + PDF delivered in D+7 to the owner or tenant.
- Endpoint `/api/v1/lgpd/redact` — cascade anonymization (contact + conversations + average messages + activities) with flag `is_anonymized`. Physical delete only when requested and without dependencies (rare).
- Webhook receiver pros 3 webhooks LGPD da Nuvemshop:
  - `customer/redact` → anonymization flow on request
  - `customer/data_request` → export stream
  - `store/redact` → when merchant cancels account Nuvemshop, cascade redact for the entire tenant
- HMAC validated on every webhook LGPD (Nuvemshop signs; we check).
- Audit the receipt of each webhook (deduplication via `unique (provider, external_id)`).

### 7.3 Retention
- Messages: configurable retention per tenant. Default 365 days; Retailers can request shorter cold-mail filing.
- Audit log: 5 years (ANPD good practices).
- Events from `event_log`: 90 days operational retention + archiving to S3 cold storage if necessary.

### 7.4 Out of scope LGPD of MVP
- SOC 2 / ISO 27001 certification (enters Phase 1.5 or 2 depending on commercial demand).
- Advanced pseudonymization of payloads in transit (all internal communication is already in transit-encrypted via Supabase).

---

## 8. Success Metrics & KPIs

### 8.1 KPIs propostos pro MVP

| KPI | Definition | Target MVP | How to measure |
|---|---|---|---|
| **AI resolution rate** | % of conversations that end without human handoff | 50–60% | Counter of conversations with `handoff_triggered=false` / total resolved |
| **Average time until first response** | Minutes between customer message and first response (human or AI) | <30s for AI; <5min for human | Diff between `messages.created_at` (inbound) and next outbound |
| **After-service NPS** | Score 0–10 from the end customer at the end of the resolved conversation | ≥75 (% promoters) | Automatic NPS message after `conversation.status='resolved'` |
| **Average cost per service** | R$ per resolved conversation (AI + human + infra) | <R$ 3.00 | Total monthly cost / number of conversations resolved |
| **Ban Rate WAHA** | % of numbers banned per month | 0% | Alerts on ≥1 incident; mandatory post-mortem |
| **Response time to data_request LGPD** | Business days between webhook received and export delivered | ≤7 days | Diff between `webhook.received_at` and `export.delivered_at` |
| **tenant uptime SLA** | % of minutes in the month with WAHA WORKING + API responding 200 | ≥99.5% | External health-check (UptimeRobot or similar) |

### 8.2 Product metrics (not MVP-gating)
- Number of active tenants
- Messages processed per month (per tenant and total)
- AI cost per tenant (token use)
- Number of leads/orders imported from Nuvemshop
- Average pipeline cycle time (cart → delivered)

### 8.3 Overall MVP Success Criteria
DeskcommCRM is considered MVP-validated when:
1. At least **1 real tenant** is in production serving end customers for **30 continuous days** without incident causing WAHA ban or data loss.
2. At least **5 KPIs of the 7 listed above** are being measured automatically and within the target or with a correction plan.
3. Audit log and LGPD pass manual review without finding critical gap.

---

## 9. High Level Roadmap

| Phase | Duration | Prime delivery |
|---|---|---|
| **Phase 1 — MVP-B** | 8–12 weeks | Base platform + Customer 360 det. + WAHA + Kanban Pipeline + Human support + RAG Chatbot + Handoff sentiment + Nuvemshop |
| **Phase 1.5 — Hardening** | +4–8 weeks | Dense automated testing, runbooks, deep observability, operational documentation, security review |
| **Phase 2 — MCP public** | +6–8 weeks | MCP server `/crm-mcp/` with 19 tools, deploy HTTP, auth Bearer multi-tenant |
| **Phase 3 — Probabilistic Identity** | +4 weeks | Device fingerprint, behavior matching, merge UI |
| **Phase 4 — Multi-channel** | +6–8 weeks | Instagram DM, email, web chat |
| **Phase 5 — Multi-platform e-commerce** | +4 weeks each | VTEX, then Shopify (1 per quarter) |

Roadmap revised every 4 weeks. Optimistic estimate; recalibrate at each milestone.

---

## 10. Risks & Mitigations

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| R1 | **Number ban WAHA** (WhatsApp detects unofficial API) | Critical | Legacy anti-ban (throttle, warm-up, spinning, STOP detection); health monitoring; have pre-warmed backup number per tenant; documented number-change runbook |
| R2 | **Contractual change from Nuvemshop** (webhook deprecation, auth change) | High | Adapter pattern isolates integration; subscribe to Nuvemshop release notes feed; contract testing in CI |
| R3 | **Ban from WAHA Plus by WhatsApp** (third-party upstream) | High | Documented BYO variant (client runs WAHA own); consideration of future migration to official API Meta as Phase 2.5 |
| R4 | **AI cost scales worse than revenue** (RAG tokens explode) | High | AI Gateway with per-tenant observability; configurable budget per tenant; fallback to Haiku or smaller models for screening |
| R5 | **LGPD/ANPD fines first tenant** (gap in data_request) | High | LGPD from day 1; legal review before production; Internal SLA of D+7 with alarm at D+5 |
| R6 | **Sentiment detection produces chronic false-positive** (too human or not human scale) | Medium | Configurable threshold per tenant; weekly review of divergent cases; human-in-the-loop trigger for the first 30 days |
| R7 | **Cross-tenant leak** (bug in RLS or query without filter) | Critical | RLS on the entire table; isolation tests on the CI (each test creates 2 tenants and verifies that client A does not see data from B); audit log of queries with flag `bypassed_rls=true` |
| R8 | **MVP Delivery Delay** (8–12 weeks is optimistic) | Medium | Sub-PRDs prioritized Now/Next/Later; possibility of MVP-A (without AI) as fallback if schedule overruns |
| R9 | **Small team burns** (greenfield with large scope) | Medium | TBD in the next round; consider 2-3 full-stack devs + 1 DevOps part-time as a minimum |

---

## 11. Glossary

- **Tenant** — a client organization of DeskcommCRM (a business that sells through WhatsApp: e-commerce, clinic, real estate agency, info producer, etc.). In DB = `organizations`. Synonym: organization.
- **Service operator** — person who works in organizations with which they have an active connection; role and interface belong to each link.
- **Platform Super Admin** — Cross-cutting authority to administer the installation. Tracking an organization's data is temporary, per session, and does not create membership or change the actor's identity.
- **Lead / Customer** — central record in CRM (`crm_leads`). In e-commerce vocabulary, lead = "Customer". Includes customers at any stage (interest, purchased, post-sales).
- **Deal / Order** — instance of commercial opportunity; in e-commerce, synonymous with Order. Modeled as `crm_leads` (not `crm_deals`).
- **Activity** — polymorphic timeline event (`crm_lead_activities`). It can be whatsapp_inbound, whatsapp_outbound, payment_received, stage_changed, agent_action, etc.
- **WAHA** — WhatsApp HTTP API. Unofficial solution, based on reverse engineering. We use the Plus (multi-tenant) version by default.
- **24h window** — Meta restriction: WhatsApp bots can only send non-client-initiated messages up to 24h after the last inbound. After that, an approved template is required.
- **DIRC** — Duplicate / Integrate / Reference / Calculate. Mandatory heuristic before adding a field: "Does this data live here (Duplicate)? Does it come from elsewhere via FK (Integrate)? Is it just a pointer (Reference)? Can it be computed on-demand (Calculate)?"
- **MCP** — Model Context Protocol from Anthropic. Spec open for integration of LLMs with external systems. Implemented via tools, resources, prompts and transports (stdio, HTTP).
- **RAG** — Retrieval-Augmented Generation. Pattern where the LLM consults a vectorized knowledge base before responding.
- **RLS** — Postgres's Row-Level Security. Policy applied to the line that filters access by user/tenant.
- **Identity resolution** — process of unifying duplicate customer profiles. Deterministic in MVP (email, telephone, CPF); probabilistic (device fingerprint, behavior) enters Phase 3.

---

## 12. Appendix — Sub-PRDs Index

| Sub-PRD | Topic | Status |
|---|---|---|
| `01-prd-platform-base.md` | Plataforma Base (auth multi-tenant, RBAC, super-admin, audit, LGPD framework) | a escrever |
| `02-prd-customer-360.md` | Customer 360° + deterministic Identity Resolution | writing |
| `03-prd-whatsapp-waha.md` | Channel WhatsApp via WAHA Plus (sessions, anti-ban, multi-attendant) | writing |
| `04-prd-pipeline-attendance.md` | Pipeline Kanban + Atendimento + Tickets + Roteamento | a escrever |
| `05-prd-ai-rag-handoff.md` | IA Conversacional (chatbot + RAG + sentiment + handoff) | a escrever |
| `06-prd-nuvemshop-lgpd.md` | Integration Nuvemshop (OAuth + webhooks + LGPD) | writing |

Each sub-PRD contains: context, scope, functional requirements, non-functional requirements, API/data contracts, dependencies, specific risks, validation plan.

---

## Anexos

- `docs/research/reference-synthesis.md` — Legacy architecture summary
- `tasks/todo.md` — Construction workflow (PRD → Rules → Specs → Epics → Stories → Plan)
