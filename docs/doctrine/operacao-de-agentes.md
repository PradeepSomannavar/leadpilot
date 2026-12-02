# Agent Operation Doctrine — CRM as a service function

> Law on **what is operated, what is sold and what remains free**. The product is no longer
> "a CRM with AI" and becomes **agent operation for companies**, of which CRM is a
> function. Complements [`versionamento.md`](./versionamento.md) (what the number promises) and
> [`packaging.md`](./packaging.md) (how the artifact gets to the client's disk).
>
> **Why does this document exist.** The thesis has already been architected in this repository and has never been
> decided in writing: the contract for an **external** agent runtime ("external agent runtime")
> IA 1:N, outside this repo") is at `docs/specs/14-contrato-governanca-agentes-externos.md`, and the
> CRM is already exposed as functions in `app/api/mcp/route.ts`. After that, on 2026-07-17, the decision
> take was the **reverse** — merging the brain inside the CRM (`docs/vendaval-fusion-plan.md`).
> As long as the border is not written, each session chooses one of the two on its own.

---

## 0. Decisions that are NOT the agent’s

These decisions had no response written anywhere in the repository. **Don't invent any
of them** — the doctrine prohibits filling a gap with a plausible assumption. Three remain open:

| Decision | Status | Who decides |
| ------------------------------- | ------------------------------------------------------------------------------ | --------------- |
| Billing unit | **DECIDED on 2026-09-13: retainer per operated customer** — see §1.2 of spec 19 | product owner |
| Market and input language | **OPEN** | product owner |
| Price, SLA and response time | **OPEN** — no number exists | product owner |
| SOC 2 / ISO 27001 certifications | **OUT OF SCOPE** by written decision, "according to commercial demand" | product owner |

The first line was closed on 2026-09-13 and is the one that unlocks the rest: **retainer per customer
operated**. Immediate work becomes the agency console
(`docs/specs/19-spec-console-de-agencia.md`), not a consumption meter — charge per consumption
would require building meter → invoice before the first real, and the schema does not have a table that invoices the
agent operator (the ruler is the loophole question "Billing and plans", §3). The charge that
**owner of a facility** makes the companies he serves is another axis, decided separately in the
[ADR-0004](../adr/0004-cobranca-do-revendedor.md), and it is not this line.

---

## 1. The frontier — free software, chargeable operation

**Invariant 1.** The software remains MIT and complete. What is charged is the **operation**: hosting
managed, updates, agent packages, customer assessment and SLA.

**Invariant 2.** Nothing that the client needs to **operate alone** can be left behind
payment. There is a self-host path that works end-to-end (`hostgator-setup-kit/install.sh`)
and it is never sabotaged — the same golden rule that already applies to infrastructure partnerships.

**Invariant 3.** No production service builds on the client machine, and the update
never requires manual file editing. The law of [`packaging.md`](./packaging.md) is fully valid.

**Practical consequence:** the project — maintainer or agent operator — charges per license or
seat **contradicts** the MIT promise written in `VISION.md` and would require rewriting the identity of the
project. The owner of a facility who charges its companies is another axis
([ADR-0004](../adr/0004-cobranca-do-revendedor.md)). Charging for the operation does not require any of this.

---

## 2. Measured inventory — what is already substrate

| Ask for an agent service | Where do you live |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CRM exposed as functions | `app/api/mcp/route.ts` and `lib/mcp/`, with catalog by domain (commerce, scheduling, service, escalation, evolution, pipeline, governance, operation, retention) |
| Runtime de agentes dentro do repo                                                         | `lib/agent-engine/` (turnos, `guardrails/`, `pacing/`, `flywheel/`, `edge/llm/`)                                                                               |
| Agente como entidade gerenciada (publicar, versionar, duplicar, escolher modelo, validar) | `lib/ai/agents/`                                                                                                                                               |
| Agent governance: optimistic locking, idempotence, audited attribution | `docs/specs/14-contrato-governanca-agentes-externos.md` and `lib/audit/index.ts` |
| Cost measured by organization | `supabase/baseline.sql` — `llm_calls.cost_cents` and `ai_invocations`, aggregated by `organization_id` |
| Spending brake by organization | `lib/ai/budget/check.ts` and `docs/architecture/teto-de-orcamento.architecture.json` |
| Per-client isolation | RLS and database invariants in CI |
| Agent who **talks**, not just talks | `lib/wacalls/` and `lib/voice/` |
| Channel agnostic | `lib/channels/capabilities.ts` and [`restricao-de-canal.md`](./restricao-de-canal.md) |
| Delivery method already written | the skills `deskcomm-instalar`, `deskcomm-cliente-novo`, `deskcomm-prompt` and `deskcomm-metricas` |
| Own brand (the client resells) | `lib/branding/`, `platform_branding`, and the gate that prohibits the product name in code from reaching the user |

Measurement commands — **CONFIRMED**, run against this commit:

```bash
git ls-files lib/mcp | wc -l                          # 40   — catálogo de tools
git ls-files lib/agent-engine | wc -l                 # 135  — runtime
git ls-files 'lib/ai/agents/*' | wc -l                # 17   — agente como entidade
git ls-files lib/wacalls lib/voice | wc -l            # 12   — voz
git ls-files '.agents/skills/*/SKILL.md' | wc -l      # 7    — método de entrega
grep -c 'cost_cents' supabase/baseline.sql            # 15   — custo por organização
pnpm test:db                                          # isolamento por cliente (RLS)
```

**What does this mean.** The agency selling AI agents to PMEs has no way of controlling the
token cost per customer nor prove who did what. Here this exists **by organization**, with
brake and audit. That's the asset — not the list of features.

---

## 3. Gaps — with observable acceptance criteria

Each loophole is only closed when the criterion is observable by a third party. "It is implemented"
is not accepted; **the proof is the behavior seen**, not the test that proves itself.

| Breach | Acceptance criteria | How to prove it |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------- |
| **Agent operator billing and plans** (axis 2, the retainer) — there is no table that invoices the operator; the reseller's charge (axis 3, [ADR-0004](../adr/0004-cobranca-do-revendedor.md)) is something else and does not close this loophole | An operator issues charges to N customers without a parallel spreadsheet | the question below, answered table by table |
| **Multi-Client Agency Console** — `app/admin/` is from the installation administrator, with audited support session (`docs/support-sessions.md`), not a wallet | Operate 3 clients (agent model, health, transfer) on a single screen | Playwright against the app running |
| **Agent packages by niche** — today they are a manual procedure described in skills | Create a new agent for a customer from a package, without editing a file | real session + published agent diff |
| **Accepted by customer** — there is evaluation (`lib/ai/agents/avaliar-resposta-de-teste.ts`, `scripts/flywheel-judge-live.ts`), not a delivery gate per account | An agent is only delivered and billed with the approved assessment suite | round of evaluation with results recorded |
| **MCP public** — declared outside of MVP at `docs/specs/11-spec-mcp-server-internal.md` | Customer plugs in own agent with an API key | real token + observed tool call |
| **SLA and observability per account** — `lib/agent-engine/obs/metrics.ts` and `lib/agent-engine/health/circuit.ts` exist, surface per customer is missing | A customer sees their own agent's health without inside access | real screen by organization |

The ruler on the first line is a **question**, not a count. List the schema tables with
billing face:

```bash
grep -oiE 'create table (if not exists )?"?public"?\."?[a-z_]+' supabase/baseline.sql \
  | tr -d '"' | grep -iE 'invoice|billing|fatura|plan|assinatura|subscription|cobranca|quota|credit'
```

and answer, for each line: **does this table invoice the retainer of an operated client?** The loophole only
closes when one answers "yes". Two line classes answer "no" and don't close anything:

- table from another domain that matches the name — `account_plans` is the cashier's chart of accounts,
`push_subscriptions` is notification subscription;
- the tables `cobranca_*`, when they exist: are charged **by the reseller** (axis 3,
[ADR-0004](../adr/0004-cobranca-do-revendedor.md)) — the owner of the facility charging companies
that serves, with a fixed plan. They do not measure or invoice agent operations.

The previous ruler returned zero, and today that zero is true — but luckily: it only saw
`public.x` without quotation marks (the part of the dump, written `"public"."x"`, was left out) and only matched names in
English. The tables `cobranca_*` would pass through it invisible by name, and the zero would continue to be read as
"the gap is open" for the wrong reason.

---

## 4. Proibido

1. **Do not reverse the Vendaval merger.** It was decided and executed; the brain is in
`lib/agent-engine/`. Taking the runtime back is the most expensive refactor in the repository and it is not
paid with no commercial proof. CRM as a function can already be obtained via MCP, without moving the file.
2. **Do not build billing before the first operator who pays.** Without a paying customer, the
Meter drawing is guesswork. Valid for the billing of the **agent operator** (the
retainer, §0), not for charging the reseller, which is another axis and has its own decision
   ([ADR-0004](../adr/0004-cobranca-do-revendedor.md)).
3. **Do not charge for license or seat** (invariants 1 and 2). The prohibition is
**maintainer and agent operator**. Who installs and charges the installation companies themselves
choose plans, price and limits — including people — as its configuration, and any limit
He is born null, that is, without a roof, until he defines one (ADR-0004).
4. **Don't invent price, SLA or number.** The first real customer defines all three.
5. **Do not pursue certification** (SOC 2, ISO 27001), multi-region or additional language while
there is no enterprise demand at hand — it is declared out of scope on purpose.
6. **Do not seek functionality parity without a paying customer.** Campaigns with template
official and additional channels come in when a paying customer requests them, not before.

---

## 5. Sequence — each phase ends in reality check

The rule that applies to all, written by the merger plan that preceded this one:

> _"The previous project failed for ONE reason: everything was validated against tests, mocks and data from
> replay — nothing against reality."_

1. ✅ **Border and billing unit written** (2026-09-13). The unit is retainer per customer
operated; the law is in this doctrine and the following work is in
   `docs/specs/19-spec-console-de-agencia.md`.
2. ⏳ **A real customer**: WhatsApp real, agent responding, real money. It's not a demo. **Nothing
after this line, proceed without it.**
3. **Agency console**, with an operator actually using it (spec 19).
4. **Agent packages by niche**, derived from what phase 3 proved.
5. **Accepted by customer** as a condition of delivery and billing.

Each phase inherits the doctrine of visual QA: the proof is the screen observed as a layman would use it, with
visual evidence. `curl` doesn't count.

---

## 6. Cut-off criteria

**If three agency retainers don't close in 90 days with today's product, the thesis is wrong
for this asset** — and the way back is to compete with CRMs of SMEs, where loopholes are few and
concrete, rather than rewriting the project’s identity.

The criterion exists to be written **before** and not after: without it, the sunk cost decides for
you.
