---
title: Technical Spec 19 — Agency Console (N client operation)
parent: 00-prd-master.md
depends_on: 01-spec-platform-base.md, 11-spec-mcp-server-internal.md, 12-spec-ai-agents-ui.md, 13-spec-governanca-atendimento.md
version: 0.2
status: rascunho
date: 2026-09-13
owner: Josue Tostado
related_rules: (no formal business rules yet — product decisions are in §1.2 of this spec and the doctrine in docs/doctrine/operacao-de-agentes.md)
---

# Technical Spec 19 — Agency Console (N client operation)

> New capability, outside the original scope of the MVP (`00-prd-master.md` §4). There is no sub-PRD
> dedicated. The law that this spec serves is [`operacao-de-agentes.md`](../doctrine/operacao-de-agentes.md).
>
> **v0.2 — review after measuring the code.** v0.1 proposed a wallet API and reuse
> a duplication of agent as package. Both things were wrong: wallet endpoints already
> exist, and duplication is scoped per organization. Corrections are in §3, §4 and §1.2.

---

## 1. Overview

### 1.1 What is it

One surface for **one operator to serve N client organizations** from one installation: see
the portfolio, know if each client's agent is standing, enter the client with audit, apply
an agent model and record acceptance before delivery.

**What this spec is NOT.** It is not the customer's CRM (this already exists), it is not billing and it is not a
new agent runtime. It is the **operation layer** that today only exists as a manual procedure
described in skills `deskcomm-new-customer` and `deskcomm-metricas`.

### 1.2 Closed product decisions

1. **Billing unit: retainer per customer operated** (product owner, 2026-09-13). The work
immediate is **this console**, not a consumption meter — charging for consumption would require building
meter → invoice before the first real, and the schema does not have a table that invoices the operator (the
ruler is in the "Billing and plans" loophole of the doctrine, §3).
2. **The software remains MIT and complete.** What is charged is the operation (invariants 1 and 2 of the
doctrine). Nothing here is second to payment for those who operate alone.
3. **The customer's brand belongs to the customer.** `platform_branding` belongs to the installation,
`organizations.settings.branding` belongs to the customer.
4. **Logging into the client is an audited act.** "God mode" is not created: the support session is reused
`docs/support-sessions.md`, with real actor and deadline.
5. **Agent package is a model agent — but today's duplication does NOT work as is.**
`duplicateAgentWithVersion` resolves the source version **within the same organization**
(`pickSourceVersion(admin, orgId, agentId)`). Copy from a model organization to the organization
from the customer is a real change to a shared function, not pure reuse. See §3.
6. **Who hosts — OPEN, and the previous §1.2 contradicted the repo doctrine.** v0.1 closed "the
agency hosts N organizations in one facility." **Repo's own agency reference says
the opposite: _"If the agency operates multiple clients, the supported model is **one installation per
client** (VPS + Supabase + own domain). Multiple organizations in one facility exist
for those who manage the entire platform."_ — and gives the reason: _"mixing clients on a VPS
mixture of number, mark and risk"_. While this is not decided, §4 describes the hypothesis of a
installation. Diverging from the doctrine is the decision of the product owner, with the cost written. See §7.
Cost to consider together: Supabase's free plan allows **2 projects per user**, so the
The model of one installation per customer becomes more expensive from the third customer onwards.
7. **The acceptance says what it DID NOT evaluate.** The existing evaluation evaluates **text**, and returns the list
explicit of the gates that depend on the real shift (§3). Verdict that seems complete and is not serious
worse than no verdict — it's the rule written in the module itself.

### 1.3 Position in architecture

```
┌──────────────────────────────────────────────────────────────────────────┐
│  Console de agência — tela nova sobre API que já existe                  │
│  carteira · saúde · entrada auditada · aplicar pacote · aceite           │
└───────────┬──────────────────────────────────────────────────────────────┘
            │  REUSO (já no repo)                    NOVO (esta spec)
            │  GET /api/v1/admin/usage               GET  .../tenants/[id]/agents
            │  GET /api/v1/admin/tenants/[id]/health POST .../tenants/[id]/package
            │  POST .../tenants/[id]/impersonate     POST .../tenants/[id]/acceptance
            │  GET /api/v1/admin/dashboard/kpis
            ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  lib/ai/agents/duplicate.ts  → generalizar para origem em OUTRA org       │
│  lib/ai/agents/avaliar-resposta-de-teste.ts → avalia texto, e diz o resto │
│  lib/ai/budget/check.ts · llm_calls.cost_cents · ai_budgets → custo/teto  │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Scope

**Inside:** portfolio per client (cost of the period, health, published agent and its version); Prohibited
audited; agent package application; record of acceptance by customer.

**Off (on purpose):** operator billing/plans/quotas (§1.2 decision 1) — console follows
no billing even with reseller billing
([ADR-0004](../adr/0004-cobranca-do-revendedor.md)), which is the owner of the installation charging companies
that meets and does not invoice retainer; reseller console; SOC 2, ISO
27001, multi-region and additional language (out of scope per written decision in
`docs/prd/00-prd-master.md` §7.4); substituir `lib/agent-engine/` (proibido pela §4 da doutrina).

---

## 3. What already exists, what is missing — measured

| Need | Status | Evidence |
| --------------------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List of customers with messages, AI invocations, tokens and **cost per customer** | **ALREADY EXISTS** | `app/api/v1/admin/usage/route.ts` — `UsageTenantRow` already brings `organization_id`, `tenant_name`, `messages_count`, `ai_invocations_count`, `ai_tokens_total`, `ai_cost_cents`; accepts `range` (7d/30d/90d) and filters by `tenant_id` |
| Health per customer, **including AI spend against cap** | **ALREADY EXISTS** | `app/api/v1/admin/tenants/[id]/health/route.ts` — computes WAHA, Nuvemshop, `aiOverallStatus(percentUsed, modo)` and audit delay |
| Enter the client with audit | **ALREADY EXISTS** | `app/api/v1/admin/tenants/[id]/impersonate/route.ts` + `docs/support-sessions.md` |
| KPIs of platform | **ALREADY EXISTS** | `app/api/v1/admin/dashboard/kpis/route.ts` |
| Suspend/reactivate customer | **ALREADY EXISTS** | `app/api/v1/admin/tenants/[id]/suspend` and `.../reactivate` |
| **Which agent is published on each client, and in which version** | **MISSING** | Neither `usage` nor `health` bring an agent — `ai_agents.published_version_id` exists, but is not exposed |
| **Apply an agent package to a customer** | **MISSING** | `lib/ai/agents/duplicate.ts` compiles, but the source is always the same organization |
| **Registration of origin and acceptance** | **MISSING** | see below |

### Why `provisioning_origin` does NOT serve as a source record

The column exists (`ai_agent_versions.provisioning_origin`, created by migration `0227`), and is the
first suspicion of anyone looking for "where this agent came from". It **doesn't** fit, and the reason is
domain, not the name:

```sql
check (provisioning_origin in ('onboarding','legacy_reconciliation'))
```

Two closed values, both about **how the installation provisioned the organization** — not about which
model generated the agent. Adding a value would change the meaning of an existing field that already
participates in a consistency comparison (`p_expected_provenance`). Registration of origin and acceptance
continue to be the only piece that probably requires migration — and, if it does, it comes out in triple
do repo (migrations + `supabase/baseline.sql` + `MANIFEST.md`, com `lib/database.types.ts`
governed and isolation invariant at `pnpm test:db`).

### Actual constraints that a package needs to respect

Measurements in the two baseline tables, not estimated — a package that violates either of them
INSERT failure:

| Field | Restriction |
| -------------------- | ------------------------------------------------------------------------- |
| `channel_session_id` | **NOT NULL** — the copied version needs the **client** channel session |
| `provider` | `anthropic` \| `openai` \| `google` |
| `kind` (`ai_agents`) | `rag_bot` \| `mcp_agent` |
| `cost_budget_cents` | between 1 and 10000 |
| `token_budget` | between 1000 and 500000 |
| `max_steps` | between 1 and 25 |
| Version `status` | `draft` is born — duplicate never publishes |

---

## 4. API Surface

**Reuse — nothing new:** the screen wallet is assembled with `GET /api/v1/admin/usage` +
`GET /api/v1/admin/tenants/[id]/health`; the audited input is
`POST /api/v1/admin/tenants/[id]/impersonate`. To invent a `/portfolio` here would be to duplicate what
It already exists and there is already testing.

**New — three routes, and that’s it:**

| Proposed route | Method | What does it do |
| --------------------------------------- | ------ | --------------------------------------------------------------------- |
| `/api/v1/admin/tenants/[id]/agents` | GET | Customer published agent, its version, scope and registered origin |
| `/api/v1/admin/tenants/[id]/package` | POST | Applies a model agent to the client and records the source |
| `/api/v1/admin/tenants/[id]/acceptance` | POST | Record the acceptance verdict (date, author, and what was not evaluated) |

Every route follows the repo pattern: Zod validates the input, `requirePlatformAdmin` as guard,
`organization_id` from trusted source, `audit()` in every mutation, answer by `ok()`/`fail()`.

**No route uses service role without explicit organization filter.** The console aggregates N clients,
and this is exactly where cross-tenant leakage is born.

---

## 5. Acceptance criteria

All observable by a third party. "It is implemented" is not accepted.

1. **Real wallet.** An operator opens the screen and sees **3 organizations** customers with cost for the period,
   health and the published agent of each one — without a parallel spreadsheet.
   _Prova:_ Playwright against the app running, with 3 seeded organizations — screenshot with all three.
2. **True health.** Knocking over a customer's agent changes that customer's line on the screen; the
   other two do not change.
   _Prova:_ before/after state in the same session, without manual refresh.
3. **Auditized input.** Opening a client from the console generates a support session record with the actor
   real (the operator), and read-only mode prevails when chosen.
   _Prova:_ query the audit log showing the correct actor, not the client user.
4. **Package applied.** Applying a template agent to a client creates that client's agent, with the
   channel session **from the client**, creating `draft`, and the wallet starts showing the origin.
   _Prova:_ diff of the created agent + source record visible on the screen.
5. **Isolation maintained.** One client's user **doesn't** see another's wallet or agent.
   _Prova:_ invariant in `pnpm test:db`, plus a cross access attempt that returns 403/404.
6. **Honest acceptance.** The client appears "delivered" only with a registered verdict, with date and
   author, **and with a list of what was not evaluated**.
   _Prova:_ the two states on the screen, and the registration at the bank.
7. **This didn't break anything.** `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` and `pnpm test:db`
   greens.

---

## 6. Harness requirements

- **Navigation port:** declare the screen in `lib/navigation/registry.ts` (or in the allowlist with
  written justification) — `tests/unit/navegacao-completude.test.ts` fails screen reachable only by
  Entered URL.
- **Architecture map:** represent the new part in `docs/architecture/` with at least two
  edges, as the Living System Checklist requires.
- **Brand:** no product name in code that reaches the user —
  `tests/unit/branding.test.ts` scans `app|components|lib|workers|hooks`.
- **Without `console.log`:** log by `lib/logger.ts`.
- **Migrations:** triple complete if there is a new table (§3).
- **Audit:** every console mutation issues `audit()`.

---

## 7. Open — decisions this spec does NOT make

Don't make any of these up:

1. **Who hosts.** One install per customer (the model that repo doctrine states) or N
organizations at an agency facility (what §4 describes)? The doctrine responds to the first and
gives the reason — mixing customers in a VPS mixes number, brand and risk. Diverging from this is a decision
from the product owner, and the cost is written together: Supabase free = 2 projects per user.
2. **Price and SLA.** No numbers exist anywhere in the repo; the first real customer defines.
3. **Wallet limit.** How many customers should an operator be able to see without paging — the screen
must hold the real number, and that number doesn't exist yet.

---

## 8. Execution plan

**Non-negotiable order, and is not technical:** §5 of [`operacao-de-agentes.md`](../doctrine/operacao-de-agentes.md)
says that **nothing advances before a real customer**. Phase A can be built before that (it is
cheap and proves value in a demonstration); phases B and C do not — they are only known to be true against actual use.

### Phase A — visibility (no new schema)

Mount the screen on `admin/usage` + `admin/tenants/[id]/health` + `admin/dashboard/kpis`, and
add the **only missing reading**: the published agent and its version per client
(`GET .../tenants/[id]/agents`).

_Ready when:_ criteria 1, 2, 3 and 5 of §5 pass with 3 seeded organizations.
_Why first:_ doesn't create schema, doesn't touch shared function, and that's what an operator would use
on day 1.

### Phase B — agent package (new schema + shared function)

Generalize `duplicateAgentWithVersion`'s source resolution to accept a
origin different from the destination, tie to `channel_session_id` of the client, and register the origin.
Respect the ceilings in §3 — the package cannot carry a budget above what CHECK accepts.

_Ready when:_ criterion 4 of §5 passes, and `lib/ai/agents/duplicate.ts` continues to meet the
two callers today (route and list action) with no change in behavior — duplication
existing status is used every day and cannot be regressed.

### Phase C — accepted by customer

Build the acceptance record, and be explicit about the scope: the existing assessment
(`avaliarRespostaDeTeste`) is **text** and returns the list of 10 gates that depend on the real shift.
The record stores the author, date and this list.

_Ready when:_ criterion 6 of §5 passes — and the screen says, out loud, what was **not** evaluated.

### What is NOT in this sequence

Billing and plans (decision 1), certifications, multi-region, and any functionality parity
with a competitor that does not come from a paying customer. All this is written prohibition, not oblivion.
