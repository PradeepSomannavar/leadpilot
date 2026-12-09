# ADR-0004 — Reseller Billing: The Installation Owner Bills the Companies They Serve

- **Status:** accepted by the product owner on 2026-09-29, together with the design and its D-1…D-14 decisions
- **Date:** 2026-09-29
- **Context measured at:** `9b63075bf` (tip of `origin/main` on 29/09/2026); table size was measured on a disposable Postgres 17 instance that same day
- **Doctrine changed by acceptance:** [`docs/doctrine/operacao-de-agentes.md`](../doctrine/operacao-de-agentes.md) — §0, §1, the "Billing and plans" gap in §3, and prohibitions 2 and 3 in §4 — and, **only for this case**, condition 2 of [ADR-0002](0002-tabelas-de-modulo-num-banco-so.md)
- **Detailed design:** [`docs/superpowers/specs/2026-09-29-cobranca-do-revendedor-design.md`](../superpowers/specs/2026-09-29-cobranca-do-revendedor-design.md)

---

## Context

The product had two written answers to "who bills whom":

1. **The maintainer does not sell subscriptions.** The software is MIT-licensed, complete, and has
   no paid edition; the project is funded by infrastructure revenue from its VPS partnership
   ([`VISION.md`](../../VISION.md), "Modelo do projeto").
2. **The agent operator charges a retainer per customer served.** Decided on 2026-09-13
   ([`operacao-de-agentes.md`](../doctrine/operacao-de-agentes.md) §0 and spec 19). This billing
   stream remains prohibited until the first paying operator (§4, prohibition 2).

There was already a third stakeholder with no tooling: **the person who installs the system for
other companies and charges for it**. The white-label guide has always allowed this — "you can
modify it, host it for others, resell it, and charge whatever you want"
([`docs/white-label.md`](../white-label.md)) — and the installation already supports multiple
companies, with branding per installation and per organization. What the owner still needs to turn
it into their own SaaS is the ability to create plans, offer free trials to new companies, collect
payments through hosted checkout, notify overdue customers, suspend them after a grace period,
and automatically restore access when payment arrives.

Three facts shape this decision:

| Fact | Measurement source |
|---|---|
| Existing company suspension changes `organizations.status` (with date, reason, and author) and blocks nothing else: AI, automations, and outbound messages do not read it. The exceptions that already read it, such as campaign processing, are listed alongside the missing enforcement points | status `update` in `app/api/v1/admin/tenants/[id]/suspend/route.ts`; design §4 |
| Plan controls — people, connected numbers, and free trials when companies are created — must live in core tables: `user_organizations`, `channel_sessions`, `organizations` | design §2.6 and §5 |
| The installer's VPS does not compile code: it pulls a prebuilt image, and `update.sh` replaces the image on each update | `hostgator-setup-kit/update.sh`; [packaging doctrine](../doctrine/packaging.md) |

### The previous attempt (PR #307)

PR #307 ("Paid SaaS pivot (Genesisia Contabilidade): Asaas billing + accounting foundation")
proposed something different: a branded **paid hosted instance** selling subscriptions — the
reverse of stream 1. It included its own ADR, `0002-pivot-saas-pago.md`, using the number `main`
later assigned to ADR-0002 on module tables. It was closed without merging on 24/08/2026. This
ADR does not revive it: the installer charges, never the project. The two designs agree on a few
points — off by default, Asaas as a provider, and suspension via `organizations.status` — but
that is documented convergence, not inherited code.

---

## Decision

### D1 — There is a third revenue stream, and it belongs to the installer

| Stream | Who bills | Whom and how | Where it was decided |
|---|---|---|---|
| 1 | the maintainer | no one: no subscriptions; infrastructure funds the project | [`VISION.md`](../../VISION.md) |
| 2 | the agent operator | the companies they serve: a retainer per customer | [`operacao-de-agentes.md`](../doctrine/operacao-de-agentes.md) §0; spec 19 |
| 3 | the installation owner (platform administrator) | companies on that installation: plans, free trials, hosted checkout (Stripe or Asaas), and a dunning schedule | this ADR and the design |

The three coexist. Stream 3 neither authorizes sales under stream 1 nor implements billing for
stream 2.

### D2 — Core capability, controlled by an installation key and off by default

- Billing ships in every installation and arrives through `update.sh` like any fix. It stays
  off until the installation owner enables it in `/admin/sistema`. The flag lives in
  `platform_config` alongside the installation flags `lib/installation/modulos.ts` already
  reads. Only the value `ligado` enables it (fail closed).
- With the flag off, **existing behavior does not change**: billing routes return 404, the
  owner's screen is absent from the menu, no limits apply, and the cron job exits without writing
  an audit entry. The new-company form, plan label, company billing screen, and menu stay the
  same. The installation administrator sees only one extra toggle in `/admin/sistema`; company
  operators see no difference.
- The two billing tables (plans and subscriptions) start empty in **every** installation's
  database, even on installations that never enable the feature. Their size is measured below.

### D3 — A company without a subscription is exempt

There is no "exempt" state: a company without a subscription row has no billing, limits, or
dunning schedule. This covers the owner's own company, any company that existed before the
feature was enabled, and any company the owner exempts.

### D4 — The provider is an input, not a source of business rules

Free trials, the dunning schedule, and limits live in our database. The provider only answers
"is there an active, paid subscription?", "is payment overdue?", and "was it canceled?" We check
these answers by querying the provider's API, never by trusting the body of an incoming notification.
Only one provider accepts new subscriptions at a time; existing subscriptions stay with their
original provider (decision D-8).

### D5 — Effective suspension comes first and applies even when the feature is disabled

A company suspended by the owner for administrative reasons or by the dunning schedule for
nonpayment stops spending and sending: no AI runs, nothing is sent, the session lands on a
dedicated screen, and token and MCP requests receive 403. Incoming messages are still recorded,
and LGPD operations are never blocked. This fixes the current administrative suspension, applies
to every installation, and is the first PR in the delivery, before any billing code.

### D6 — Product decisions are documented in the design

The table at the top of the design lists all 14 owner decisions (D-1…D-14), including the grace
period, plan changes only at paid renewal, invitations not counting toward limits, and what
suspension blocks or allows. This ADR records only what changes doctrine: D-1 (next section)
and the scope of the prohibitions in the agent-operations doctrine.

---

## Relationship to ADR-0002

ADR-0002 distinguishes two places for new tables: the **core**, through the usual triple
(migration, baseline appendix, MANIFEST), and **optional modules with data**, whose tables are
created only at module installation by a parameterless provisioning function. The owner's
condition 2 underlies that distinction: "installations that do not use a module do not carry its tables."

Billing is a **core capability controlled by an installation flag**. It follows the same path
as finance, which ADR-0002 records as "already decided as core and delivered through the usual
triple" (see "What this ADR does not decide"). The reason is structural:

- Limits on people and numbers, and automatic free trials, use triggers on core tables
  (`user_organizations`, `channel_sessions`, `organizations`) that **query** the billing tables.
- D4 of ADR-0002 uses an invariant to reject any provisioning function whose body references a
  table outside the module. The billing provisioner would need to create those triggers in core.
- The remaining option is to provision the tables separately and use `to_regclass` and dynamic
  SQL in baseline triggers to handle their absence, in the spirit of D7. That would put dynamic
  SQL in hot-path triggers for every accepted invitation and every number connection, just to
  avoid two small tables. Rejected.

**Measured cost.** The two empty tables, including the indexes in the design (§2.2 and §2.3),
occupy **48 kB** (49152 bytes) on a disposable Postgres 17 instance. ADR-0002 measured ~368 KB
for the five empty ledger tables and their 18 indexes on the same test setup.

**This revises condition 2 for this case only.** The "Tables in the baseline for everyone" row
in D9 of ADR-0002 says it can be reconsidered "if the owner reconsiders condition 2." The owner
did so on 29/09/2026 for reseller billing (decision D-1). Condition 2 still applies to every
module with data — the ledger, professional fees, and future modules. This exception does not
automatically set a precedent: any other capability taking the same path needs its own decision
and measured table size.

---

## Relationship to the agent-operations doctrine

- **Invariant 1** (free software, paid operations) remains intact: no part of the software requires
  payment to the project. Installers can choose whether to use billing. With it off, the installation
  behaves as before.
- **Invariant 2** (people who operate on their own do not pay) remains intact: self-hosting
  remains complete, and a company installing for itself never enables the flag. In stream 3, the
  reseller's customer pays for the reseller's service on the reseller's installation.
- **Prohibition 2** (billing before the first paying operator) now names whom it applies to: the
  **agent operator**. Retainer billing is still not implemented, and the "Billing and plans" gap
  remains open for that operator.
- **Prohibition 3** (licenses or seats) now names whom it applies to: the **maintainer and agent
  operator**. Resellers configure their own plans, pricing, and limits, including seat limits.
  Every limit starts out null, meaning unlimited, until the reseller sets it.

---

## Consequences

- **Self-hosters:** no new steps; one extra toggle in `/admin/sistema`; two empty database tables.
- **Resellers:** enable the flag, connect Stripe or Asaas through the UI, create plans, and try
  them in test mode before publishing. No manual file edits or forks: updates arrive through
  `update.sh`.
- **The project:** maintains adapters for two providers and keeps up with their API changes.
  That is the cost of keeping billing working through updates.
- **Every installation, with or without billing:** gets effective suspension (D5).
- **Doctrine and documentation:** the agent-operations doctrine names the stream for each
  prohibition and replaces the billing-gap criterion with a question; spec 19 makes clear that
  the agency console still has no billing; VISION distinguishes "we do not sell subscriptions"
  from "installers may charge their own customers"; and the business-rules catalog records the
  measured state of the billing rules.

---

## Alternatives considered and rejected

| Alternative | Why not | Reconsider if |
|---|---|---|
| **Fork or prompts that edit the reseller's code** | The VPS pulls a prebuilt image and `update.sh` replaces it: the first update wipes out billing from the fork, or the fork stops receiving updates. Packaging doctrine prohibits requiring this of operators | never; this is why the capability belongs in core |
| **Sidecar** — a separate billing service alongside the installation | A service that is not a published Compose image never gets updated (packaging doctrine). It also cannot reach the places where billing needs to act: limits are enforced by core triggers, and suspension needs enforcement points inside AI, sending, and sessions. An external sidecar could only call the suspension route, which does not currently enforce suspension | core exposes a per-organization suspension contract that an external service can call, with verification on both sides |
| **Extension package** | The closed list of extension capabilities excludes billing, and packages cannot carry SQL, credentials, or code ([`extensoes.md`](../doctrine/extensoes.md), non-negotiable 2) | — |
| **Tables created by the ADR-0002 provisioning function, with triggers that handle their absence** | Dynamic SQL in hot-path triggers on `user_organizations` and `channel_sessions` (see "Relationship to ADR-0002") | limits no longer live in core tables |
| **Paid hosted instance run by the project** (PR #307) | Reverses stream 1: it contradicts "we do not sell subscriptions" in VISION and invariant 1 of the agent-operations doctrine | the owner decides to change the project's model — a new ADR, not this one |
| **Two providers simultaneously accepting new subscriptions** | Adds a choice for nontechnical resellers and their customers; switching providers already leaves existing subscriptions intact (D-8) | resellers request it with a concrete use case |

---

## What this ADR does not decide

- **Agent-operator billing** (stream 2): still subject to prohibition 2.
- **Pricing:** resellers set their own plans and prices.
- **Tax invoices, coupons, proration, Pix Automático, and Mercado Pago:** outside the first release
  (design §1.2).
- **General hardening** of read-only support access in database policies and blocking direct
  database writes by members of suspended companies (residual risks 1 and 2 in the design;
  decision D-12).

## Acceptance

**Accepted by the product owner on 2026-09-29**, together with the design and decisions D-1…D-14,
all as recommended. Acceptance does not implement anything. The build order is in design §14:
effective suspension; plans and limits; contract, Stripe, and dunning schedule; Asaas; the Coolify
installation guide; and reseller materials. To see what has already landed on `main`:
`git log --oneline origin/main -- lib/billing lib/organization/operante.ts`.
