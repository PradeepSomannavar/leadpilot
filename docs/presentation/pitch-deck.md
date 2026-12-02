---
marp: true
theme: default
class: invert
paginate: true
title: DeskcommCRM — Pitch Deck v0.1
description: Operational CRM with AI for Brazilian e-commerce
date: 2026-04-29
---

> **Record 2026-04-29.** This deck was assembled when the deployment target was Vercel — hence the architecture and cost slides. Today the CRM is self-hosted on a VPS, and the deploy that counts is at [`docs/runbooks/deploy.md`](../runbooks/deploy.md).

# DeskcommCRM

### The operational CRM where **AI and humans serve together** PMEs e-commerce end customers at WhatsApp.

**Multi-tenant · LGPD-nativo · MCP-ready · Brasil-first**

<sub>Rafael Melgaço — São Paulo, April 29, 2026</sub>

---

## 1. O problema

Brazilian e-commerce SMEs today serve end customers in chaos:

- **WhatsApp Personal web + spreadsheet + attendant memory.** When the attendant leaves, he takes the relationship with him.
- **100% human service is expensive.** 5 attendants 12 hours a day doesn't close the bill.
- **CRMs B2B (Pipedrive, RD, Zendesk) are not suitable.** SaaS pipeline ≠ e-commerce cycle.
- **LGPD on a fragile footing.** Fines growing since 2023; shopkeeper is the first target.
- **No CRM exposes native MCP.** Power-user customers who want an AI agent to orchestrate have no alternative.

> **Result**: SMEs either pay a lot for bad service, or lose sales and burn their reputation.

---

## 2. Our vision

DeskcommCRM is the platform where:

| Atendimento | Tecnologia | Compliance |
|---|---|---|
| **AI covers 60-70%** of repetitive cases | RAG per tenant (FAQ + policy + catalog + history) | LGPD native: redact/data_request webhooks from Nuvemshop are 1st class contract |
| Humans take care of **only what matters** | Sentiment detection scales automatically | Complete audit trail, retention 5 years |
| **Multi-channel ready** (WhatsApp v1; Instagram/email v4) | Multi-tenant SaaS-ready from day 1 | MFA TOTP forced to admin |

**In 3 years**: master e-commerce service BPO in Brazil → open SaaS directly for retailers → expand VTEX/Shopify → MCP public for power-user customers.

---

## 3. Who uses

### Today — BPO Mode
**Your company** operates CRM internally, serving multiple e-commerce customers via *unified inbox* (super-admin role that crosses tenants).

### Tomorrow — SaaS Mode
Same product sold directly to retailers to operate on their own. **Zero refactor** — multi-tenancy via RLS Postgres from day 1.

### Target customer (tenant)
Brazilian e-commerce SME at **Nuvemshop**:
- ~5,000 orders/month
- ~300 calls/day
- 2-5 human attendants
- 1-2 numbers WhatsApp

---

## 4. Competitive difference

### 4 pillars that no incumbent offers together

🤖 **AI operating the service, not decorative chatbot**
- RAG per tenant (FAQ + policy + catalog Nuvemshop + resolved conversations)
- Sentiment detection in real time (Haiku 4.5)
- Top Answer Sonnet 4.6 via Vercel AI Gateway

🛒 **E-commerce-native, not generic B2B**
- Default pipeline already mapped: Abandoned cart → Paid → Shipped → Delivered → After-sales
- Vocabulary customizable by niche (Customer/Order/Paid vs Lead/Deal/Won)

🔌 **MCP-ready** (Phase 2)
- 19 canonical tools to LLMs orchestrate CRM
- Resource `crm://schema` for external AI grounding

🛡️ **LGPD-native**
- Webhooks Nuvemshop `customer/redact`, `customer/data_request`, `store/redact`
- SLA: data_request D+7, redact D+15
- CPF encrypted at-rest with pgcrypto

---

## 5. Architecture (high view)

```
┌─────────────────────────────────────────────────────────────┐
│  Frontend (Next.js 14 App Router)        Vercel             │
│  - Inbox 3 colunas (Conversas + Chat + CRM SidePanel)       │
│  - Kanban com drag-drop fractional indexing                 │
│  - Realtime via Supabase Realtime                           │
└──────────┬──────────────────────────────────────────────────┘
           │
┌──────────▼──────────────────────────────────────────────────┐
│  Backend (Next.js Route Handlers + Workers)                 │
│  - API REST /api/v1 (cursor pagination, idempotency-key)    │
│  - Webhooks: WAHA + Nuvemshop                               │
│  - Workers: AI bot · Sentiment · LGPD · Sync · Anti-ban     │
└──────────┬──────────────────────────────────────────────────┘
           │
┌──────────▼──────────────────────────────────────────────────┐
│  Postgres (Supabase, sa-east-1) — 15 tabelas com RLS        │
│  - organizations · contacts · crm_leads · crm_lead_links    │
│  - messages · ai_chunks (pgvector) · event_log · audit_log  │
└──────────┬──────────────────────────────────────────────────┘
           │
┌──────────▼──────────┐    ┌──────────────────┐    ┌──────────┐
│  WAHA Plus (NoWeb)  │    │ Vercel AI Gateway│    │ Upstash  │
│  Hostgator VPS BR     │    │ Anthropic +      │    │ Redis    │
│                     │    │ OpenAI fallback  │    │ (rate)   │
└─────────────────────┘    └──────────────────┘    └──────────┘
```

**Architectural doctrine**: trigger NEVER does HTTP · `event_log` + workers · idempotence via `unique(org, external_id)` · RLS in every tenant-aware table · adapter pattern for platforms.

---

## 6. What is already ready (04/28/2026)

### Documentation

- ✅ **PRD-Master + 6 Sub-PRDs** (~25k words) — vision, scope, ACs, risks
- ✅ **60 Business Rules** cataloged (T/L/W/P/AT/IA/B) with enforcement layer + override matrix
- ✅ **8 Technical Specs** (~60k words) — SQL schema, TS code, detailed flows
- ✅ **15 diagramas Mermaid** (C4 L1/L2/L3, ER, sequence, state machines)

### Infra deployada

- ✅ **Supabase project active in sa-east-1** (`rrydmwnporysaiysiztn`)
- ✅ **15 tables with RLS** enabled (organizations, contacts, crm_leads, event_log, audit_log, idempotency_keys, etc.)
- ✅ **3 migrations aplicadas** (platform_base, event_log, customer_360)
- ✅ **Domain triggers** (auto won/lost, denorm activity, emit events, seed pipeline)
- ✅ **Canonical RLS Helpers** (`fn_user_org_ids`, `fn_is_platform_admin`, `fn_role_at_least`)

### Base code

- ✅ Next.js 14+ App Router scaffold (config, env, supabase clients, API wrappers)
- ✅ docker-compose for local WAHA
- ✅ CLAUDE.md with future dev conventions
- 🔄 Inbox + Kanban + AI workers (next)

---

## 7. Roadmap

| Phase | Duration | Delivery |
|---|---|---|
| **MVP-B** | 8-12 weeks | Platform + Customer 360 + WAHA + Pipeline + Service + RAG Chatbot + Handoff sentiment + Nuvemshop |
| **1.5 Hardening** | +4-8 wk | Dense E2E testing, runbooks, deep observability, security review |
| **2 MCP public** | +6-8 wk | MCP server `/crm-mcp` with 19 tools, deploy HTTP, auth Bearer |
| **3 Probabilistic Identity** | +4 without | Device fingerprint, behavior matching, merge UI |
| **4 Multi-channel** | +6-8 wk | Instagram DM, email, web chat |
| **5 Multi-platform** | +4 without each | VTEX, then Shopify |

---

## 8. Success metrics (MVP)

| KPI | Target | How we measure |
|---|---|---|
| AI resolution rate | 50–60% | Conversations without `handoff_triggered` ÷ completely resolved |
| Average time 1st response | <30s AI, <5min human | Diff `messages.created_at` inbound → next outbound |
| Post-service NPS | ≥75 | Automatic search after `conversation.status='resolved'` |
| Average cost per service | <R$ 3.00 | Total monthly cost ÷ resolved conversations |
| Ban Rate WAHA | 0% (alarm at ≥1) | Health check + Sentry |
| SLA data_request LGPD | ≤7 business days | Diff `webhook.received_at` → `export.delivered_at` |
| Uptime tenant | ≥99.5% | External health check |

**MVP-validated when**: 1 real tenant in production 30 continuous days without incident + 5/7 KPIs measured automatically + LGPD passes manual review.

---

## 9. Operating cost (MVP, 1-3 tenants)

| Component | Monthly |
|---|---|
| Vercel Pro | $20 |
| Supabase Pro | $25 + add-ons |
| Hostgator VPS (WAHA, Turing plan, SP) | ~R$140 (~$28) |
| Upstash Redis | $5–15 |
| WAHAPlus | $30 |
| Sentry Team | $26 |
| AI (Anthropic via Gateway) | $50–300 / tenant (variable) |
| **Fixed total** | **~$140/month** |
| **Total with AI** | **~$170–420/month per tenant** |

**Margin**: R$1,500/month per tenant (target price) → gross margin >70% in SaaS mode.

---

## 10. Risks & mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| **Ban WAHA** (WhatsApp detects unofficial API) | 🔴 Critical | Legacy anti-ban (throttle, warm-up, spinning, STOP). Preheated backup number. Documented runbook. |
| **Contractual change Nuvemshop** | 🟠 Loud | Adapter pattern isolates; contract testing in CI. |
| **WAHA Plus banned upstream** | 🟠 Loud | BYO mode documented; future migration to official API Meta planned. |
| **IA cost scales worse than revenue** | 🟠 Loud | Budget per tenant + alarm 80% / throttle 100%; Haiku fallback. |
| **LGPD fine first tenant** | 🔴 Critical | LGPD since day 1; pre-production legal review; SLA D+7 with alarm on D+5. |
| **Cross-tenant leak** | 🔴 Critical | RLS on the entire table; insulation tests on IC mandatory. |
| **Small team burns** | 🟡 Medium | Sub-PRDs prioritized Now/Next/Later; MVP-A (without AI) as fallback. |

---

## 11. Why now

**Unique competitive window, 3 factors converging:**

1. **WhatsApp Business in Brazil** is already channel #1 (RD Station: 65% of BR companies use WhatsApp). No native Brazilian CRM in the channel + AI.
2. **MCP from Anthropic gained traction in 2025**. Open window to be the **first Brazilian MCP-ready CRM**.
3. **LGPD entering the active inspection phase**. PMEs are exposed; **compliance becomes a selling point**, not cost.

> Whoever arrives first with the right stack **defines the niche standard**.

---

## 12. Why will it work

### Sound architectural doctrine

We fully adopted the **inherited bundle** from the reference *Aula CRM Nichado WAHA* — conceptually tested schema, cataloged edge cases (ban, LGPD, multi-device), 9 named anti-patterns (including the lethal "trigger does HTTP").

### Engenharia disciplinada

- **60 business rules** with documented enforcement layer
- **Multi-tenancy via RLS** since day 1 (not retrofit)
- **Idempotence by default** in every webhook
- **Audit trail** denso, append-only, 5 anos

### Time-to-market realista

8-12 weeks for MVP-B in production. No blind faith, no baseless optimism — **estimate calibrated in the implementation order inherited from the reference**.

---

## 13. What do we need for the next step

### Capital

- ~R$ 80-150k to cover the 1st quarter of development (2-3 full-stack devs + 1 part-time DevOps + infrastructure)
- ~R$ 30k/month for initial BPO operation (1-2 senior agents while IA scales)

### Market validation

- 1-2 pilot e-commerces Nuvemshop (5k+ orders/month) for MVP-validation
- Letter of intent / pre-contract to anchor the commercial roadmap

### Time

- 1 lead engineer (me)
- 2 mid/senior full-stack
- 1 DevOps part-time
- Legal support LGPD ad-hoc

---

## 14. Demo / next actions

### Today

- 🎯 Presentation of the technical-commercial plan (this deck)
- 🎯 Public / private repo on GitHub with all documentation + scaffolding
- 🎯 Supabase + Vercel already provisioned (sa-east-1)

### Next 2 weeks

1. Implement Inbox + Kanban (Sub-PRD 04 → Spec 04 already ready)
2. Connect 1st number WhatsApp via local WAHA
3. Implement receiver webhook with HMAC + idempotence
4. RAG bot stub with 1 font (FAQ markdown)

### Next quarter

- MVP-B in production
- 1º tenant piloto operando
- Iteration based on real metrics

---

## 15. Obrigado

> "**It's not a CRM anymore. It's the platform where AI and humans serve together.**"

📧 rafael@maudibrasil.com.br
📍 São Paulo, BR
🔗 docs: github.com/melgarafael/DeskcommCRM (coming soon)

**Perguntas?**
