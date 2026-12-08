---
type: current-state
project: DeskcommCRM
status: draft
last_updated: 2026-07-29
generated_by: documentation audit (Claude Code) — inspection of code, HANDOFFs, plan/, loop/, CI
confidence: medium-high (code metrics are CONFIRMED; epic status comes from HANDOFFs, which are self-reported)
audited_against: origin/main @ 789dfa6 (v1.0.0, 2026-07-29)
---

# Estado atual — DeskcommCRM

> # ⚠️ THIS DOCUMENT IS A PORTRAIT, NOT TODAY'S STATE
>
> **It describes `origin/main` in commit `789dfa6` (v1.0.0, 2026-07-29).** The numbers,
> counts and verdicts below check **against that commit** — not the one in the
> `main` now. Between them there are **1,014 commits and 71 migrations** (measured on 2026-08-14).
>
> **Nothing here is maintained.** It is deliberate, and it is the honest alternative: a never-dated portrait
> lies, while a document updated once lies again the following week — and without
> warning, because the recent update makes the reader trust more.
>
> **Before acting on any line, review.** An audit on 2026-08-14 found
> 40 outdated statements in this file alone — several saying something is missing that already was
> done. The measurement commands for each are in
> [`audits/2026-08-14-afirmacoes-de-estado.md`](audits/2026-08-14-afirmacoes-de-estado.md).
>
> Do you need the status now? Measure at the source. For what this document cites most:
>
> ```bash
> gh api repos/melgarafael/DeskcommCRM/branches/main/protection \
>   --jq '.required_status_checks.contexts'      # os checks obrigatórios
> pnpm typecheck && pnpm lint && pnpm lint:channels && pnpm test:unit && pnpm test:shell
> ```



This document exists because "what is ready" was spread across 5 `HANDOFF-*.md`
at the root, `plan/progress.md`, `loop/checkpoints/`, `tasks/todo.md` and the README roadmap —
no single place. A new agent (or the owner, after a week) couldn't respond
"can I go up this?" without reading ~1500 lines.

**Method warning:** the epic status below comes from HANDOFFs, who are *self-reported
for the sessions that did the work*. They are dense with evidence (test outputs,
screenshots), which is a good sign, but nothing here has been re-checked by running this
auditing — Auditing is read-only by statement. Code metrics, count
files, CI content and pattern coverage **were** checked directly.

**Maintenance review (2026-07-30, `origin/main` @ `b190bbf`):** the counts from §1 and the
Library versions of `AGENTS.md` were remediated by a maintainer in the review of PR #60.
Where the ruler diverged, it was declared next to the number. The State of Epic (§2–§3)
**was not** re-checked in this review — the warning above still applies.

---

## 1. Repository numbers — CONFIRMED

**Version:** `1.0.0`, marked 2026-07-27 (`CHANGELOG.md`). First versioned release;
the project had been publicly developed since April 2026 without tags.

| Metric | Value |
|---|---|
| TS/TSX files at `app`+`lib`+`components`+`workers` | 987 |
| Route handlers (`app/api/**/route.ts`) | 169 |
| Migrations at `supabase/migrations/` | 81 files, up to `0092_stage_names_acentos` |
| Unit tests (`*.test.ts(x)`) | 221 files |
| Database invariants (`tests/invariants/`) | 56 files |
| Specs E2E (`tests/e2e/`) | 19 |
| Documents `.md` in `docs/` | 119 (in 23 subfolders) |
| Import cycles | **0** (graphify, measured in previous tree) |
| `console.log` out of `lib/logger.ts` | **0** |
| `: any` / `as any` | 7 |

**Code hygiene is good.** Zero import cycles, centralized logger respected,
almost no `any`. The god nodes of the graph (`fail` 325 edges, `createAdminClient` 323,
`ok` 305, `audit` 290, `requireRole` 230) are *canonical helpers* — indicate convention
being applied, not accidental coupling.

**Migrations doctrine is being fulfilled** — CONFIRMED: the idempotent appendix of
`baseline.sql` covers up to `migration 0092`, which is the last in `supabase/migrations/`. The
schema artifacts go together as doctrine requires — the self-host kit receives the
changes. This is the easiest invariant to break in an open-source project and it stands.

---

## 2. What is delivered

According to the README roadmap (INFERRED as faithful — each item has code and tests
matches located in the repo):

- **Foundation & platform** — auth with MFA for admin, multi-tenancy with RLS + test
  isolation, 4-role RBAC, append-only audit log, tenant onboarding.
- **Service WhatsApp** — real-time 3-panel inbox, WAHA multi-number connections,
  media via Storage, anti-ban (throttle + jitter + time window), STOP detection.
- **CRM & orders** — kanban with configurable vocabulary by niche (fractional indexing),
  customer 360, contacts, tags, Nuvemshop.
- **Native AI** — agents with RAG per tenant (pgvector), sentiment, AI→human handoff,
  budget by org, MCP internal server.
- **Servers MCP per agent (migration 9095)** — optional module `mcp_por_agente`, off
  factory (doc 252; call `/admin/sistema`). Up to 5 per agent, `nenhuma` modes,
  `chave_estatica` and `oauth_por_contato` (each customer authorizes their own account using the link that the
  agent sends; RFC 9728/8414/7591/7636/8707/7009), optional delegate writing, revocation in
  closing and by LGPD. **Incomplete:** the callback does not reopen the turn (the next message of the
  customer already finds access); the organization's server is next door, as shared.
  Guia: `docs/integration/mcp-oauth-por-contato.md`.
- **Status of WhatsApp by integration** — optional module `status_whatsapp`, switched off at the factory
  (call `/admin/sistema`). The MCP `crm_publish_whatsapp_status` tool publishes image by
  `publishStatus` of the channel. Measured on 10/11/2026 on a real test number (WAHA NOWEB): the list of
  1 contact published in 1.5 s and `todos`, with "Save history" turned on, in 0.8 s; with the history
  off, `todos` is rejected (`acervo_desligado`) without reaching the channel (proof of #3463).
  **Incomplete:** the list with history OFF was not measured on the real channel (the test session
  had already turned it on), and no one saw the Status on a device: the channel API does not list the Status itself.
- **LGPD** — export and redact via workers, cascading anonymization, audited consent.
- **Self-host** — `hostgator-setup-kit`, `baseline.sql` self-healing, production runbook.
- **Webhooks & automation** — capture + WHEN/IF/THEN rules + external triggers.
- **Visible operation** — transparency of anti-ban retention reason, notice center,
  shipping protection knobs, flywheel proposals with human gate.

### Service Governance Epic (G1–G6) — COMPLETE

CONFIRMED at `plan/features.json` (31/31 features with `passes: true`) and
`loop/checkpoints/` (reports G1–G6 + the 6 files `.approved`).
Guided by 100+ database invariants. Closed on 2026-07-18.

Entregou: RBAC server-side across API, attribution and transfer audited
(AI as a first-class assignee), visibility per role via RLS, metrics per
attendant, automatic routing with queue and management panel, and `docs/specs/14` —
the governance contract for external AI agents.

---

## 3. What is incomplete — by epic

| Epic | Reported status | What's missing |
|---|---|---|
| **Smart follow-up** (`docs/handoffs/HANDOFF.md`) | Waves 1–7 ✅; Wave 8 **in progress** (8.1 silence trigger ✅, 8.3 E2E journey ✅) | trigger `stage_change`, flywheel, and the closing of the 8.3 DoD/PRD checklist |
| **Evolution of the harness** (`docs/handoffs/HANDOFF-harness-evolution.md`) | **COMPLETE EPIC** — Phases 0–4 have closed, the last (Evolution Dashboard) on 2026-07-27. Two more continuations delivered: agent pipeline mapping (Jul 27) and managing pipeline stages (Jul 28) | **an open test, and it belongs to the owner:** no one sent a real message from WhatsApp completing the complete cycle. 1 min recipe at the end of HANDOFF |
| **Visible operation** (`docs/handoffs/HANDOFF-operacao-visivel.md`) | F1, F2(i), F2(ii), F3 ✅ localhost with evidence Playwright | proof on VPS after publishing (each feature requires double proof: localhost **and** VPS) |
| **Human cases** (`docs/handoffs/HANDOFF-casos-humanos.md`) | Waves 1–6 ✅ and revised; Wave 7 (E2E trial) reported PARTIAL — stopped due to API limit, not bug | **TO BE CONFIRMED** closed: HANDOFF left the root for `docs/handoffs/`, which normally signals epic closed |
| **Multimodal Inbox** (`docs/handoffs/HANDOFF-inbox-multimodal.md`) | Waves 0–3.1 ✅ with real proof (WhatsApp real, real media) | **TO BE CONFIRMED** the status of waves 4–6. **External locks worth revalidating:** key Google was gateway (real Gemini inaccessible) and credential Anthropic was placeholder (`last4 1234`) — the multimodal agent was only tested in OpenAI/gpt-4o |
| **FG / Gale Phase** | Not started | The trigger was the approval of G6, which exists (`G6.approved`). The README **no longer lists** the FG Phase under "Next" — **TO CONFIRM** if it has gone out of scope or been absorbed |

### Next on roadmap (not started — CONFIRMED in README)

MCP public · self-improvement flywheel · templates by niche (clinic,
real estate, infoproduct, services) · VTEX and Shopify via adapter · probabilistic identity.

### Two registered and unaddressed product finds

They come from `HANDOFF-harness-evolution.md`, noted as "not from this feature":
**layout overflow at 390px on any screen** and **there is no creation path
pipeline** (stages only). The first is the first impression bug on mobile.

---

## 4. What is broken or fragile — CONFIRMED

These are code/config findings verified in this audit, not reports.

### 4.0 The AI agent never received updates 🔴 — RESOLVED on 2026-08-13

It is at the top due to gravity and because it is the type of defect that this document exists to
make visible: it lasted two months, reached **every** installation, and nothing on the screen, in the log or in the
CI said that.

`docker-compose.prod.yml` service `worker` — the AI agent runtime, and the only
consumer of `ai_agent.dispatch_requested` — there was no `image:`, only `build:`. Service
`build:`-only is skipped by `docker compose pull` ("Skipped — No image to be pulled") and immune
to `up -d` without `--build`. Consequence: it was compiled on the customer's VPS on the day of
installation and **no `update.sh` ever rebuilt it**. Agent corrections did not reach
nowhere. Meanwhile, `CLAUDE.md` stated that "the normal path does not build anything in
VPS" — true for the app, false for the product.

Solved by publishing `deskcomm-worker` and `deskcomm-scheduler` as images, with gate in
`tests/unit/packaging-artefato-do-cliente.test.ts`. Law in
[`doctrine/packaging.md`](doctrine/packaging.md); decisions in
[`adr/0001-packaging-e-distribuicao.md`](adr/0001-packaging-e-distribuicao.md).

**What remains open:** there is no *automated* upgrade test on a real VPS — the
case U6 of [`testing/user-journey-map.md`](testing/user-journey-map.md), which was executed at
hand on 2026-08-13. *(`imagens-ok` was listed here as pending; joined the branch
protection on 2026-08-13 and left this list on 2026-08-14.)*

### 4.1 E2E barely runs on CI 🟠 — partially resolved on 2026-07-30

> **Update (2026-09-19, PR #983):** `vps-fresh-onboarding` left `FORA_DO_CI` and passed
> running on the CI, on `SPECS_PARTE_4` of `e2e.yml`, alone in one part. Everything below that gives it like
> out, or concluding that "`e2e` green does not prove fresh installation", is a record from before
> of this date. One caveat remains valid: PR that does not reach `e2e` (rule in
> `scripts/pr-alcanca-o-e2e.sh`) skips the parts, and there the green doesn't prove any screen. What
> stay out today if you don't read this document — measure:
>
> ```bash
> git show origin/main:.github/workflows/e2e.yml | \
>   python3 -c "import sys,re; y=sys.stdin.read(); print(sorted({s for _,c in re.findall(r'(FORA_DO_CI):\s*>-\n((?:[ ]{8,}.*\n)+)',y) for s in re.findall(r'[a-z0-9-]+\.spec\.ts',c)}))"
> ```
>
> **Update (2026-08-14 @ `741c4ec8`):** `e2e.yml` runs **45 of the 46 specs**, and `e2e` **is
> check mandatory** in the protection branch since 2026-08-08 (together with `verify`,
> `build-and-size`, `invariants` and `imagens-ok` — **five**). The only spec outside is
> `vps-fresh-onboarding`. The paragraph below is the record for 2026-08-05, maintained by history
> that he tells; his numbers are surpassed by this block.
>
> **Record 2026-08-05 (issue #63):** `e2e.yml` runs **28 out of 32 specs** against Supabase
> local with `baseline.sql` applied. Not mandatory yet. The first real execution ever
> paid for the job: found the page `/500`, which `public-paths.ts` declared public and **never had
> been created**. The 2026-08-05 round paid off again: the 12 specs of the epic IA 360 never
> had entered the gate, and when running them a real product defect appeared
> (`capacidades-do-agente` — the ceiling of 20 capacities disables the criticism that the design dictates
> mark by hand). The remaining 4 remain gateless — the text below continues to apply to them.

The RLS isolation gate **runs** — `ci.yml` has job `invariants` calling `pnpm test:db`,
which raises `pgvector/pgvector:pg17`, applies `baseline.sql` in install and update mode, and runs the
56 files from `tests/invariants/`. That hole is closed.

What remains out (2026-08-14): **1 of 46 specs Playwright**. A
`vps-webhook-outbound-ssrf.spec.ts`, the only automated test of the SSRF guard, **became
run** on `e2e.yml`. But `vps-fresh-onboarding.spec.ts` — the journey that QA doctrine
Visual ranks as the most critical product path — still out, because it requires WAHA +
Redis + Resend + Nuvemshop in the runner. Regression on it passes without detection (issue #63), and that is why
that green **`e2e` does not prove fresh installation**. *(Exceeded on 2026-09-19 by PR #983 —
see the update at the top of this section.)*

`e2e` **is** mandatory check since 2026-08-08; a PR that breaks it does not enter `main`.

`vitest.config.ts:12` excludes `tests/invariants/**` and `tests/e2e/**` from `test:unit`. For those
invariants this is deliberate and correct (the CI job picks them up). For E2E, whoever catches them is the
`e2e.yml` — today 45 of 46, not "half".

### 4.2 `pnpm gov:verify` is not the single command it appears to be 🟠

`gov:verify` = `typecheck && lint && test:unit`. Omits `test:db` and `test:e2e`. An agent
that treats `gov:verify` green as "ready" will declare a schema change complete
without ever having tested RLS. The CI gets the `test:db` after the push, but the local loop lies —
and the name of the script suggests full coverage which the content doesn't deliver.

### 4.3 Rate limit HTTP praticamente inexistente 🔴

`checkRateLimit` (`lib/ai/dispatcher/rate-limit.ts`) has more than one caller —
recount, don't quote: `grep -rln 'checkRateLimit(' app lib --include='*.ts' | grep -v '\.test\.'`. No protection: `/login`, `/signup`,
`/team/accept-invite/:token`, os crons, `/api/mcp`, webhooks WAHA
and Nuvemshop. Detail and impact in [`threat-model.md`](threat-model.md).

### 4.4 `node_modules` of this checkout is incomplete 🟠

70 packets, without `typescript` — `pnpm typecheck` fails with `MODULE_NOT_FOUND`. Resolved with
`pnpm install` (not executed: auditing is read-only). Consequence for this audit:
no statement about "the tests pass" could be verified by execution.

### 4.5 `.env.example` incompleto 🟠

6 variables declared in `lib/env.ts` and absent from the template — including **three secrets**:
`IMPERSONATE_COOKIE_SECRET`, `INTERNAL_CRON_SECRET`, `LGPD_SIGNING_KEY`
(mais `LGPD_DPO_EMAIL`, `LGPD_EXPORT_EXPIRES_HOURS`, `NUVEMSHOP_ENABLED`).
Anyone who installs on a VPS doesn't discover they need them until something fails. Violates DoD Item 9.
The template gained white-label vars (`APP_NAME`, `APP_LOGO_URL`) recently, so the
file is being maintained — just not reconciled against `lib/env.ts`.

Conversely, and less serious: `FLYWHEEL_*` and `WATCHDOG_*` are in the template (commented) and not in
`lib/env.ts` — read directly from `process.env`, therefore without Zod validation.

### 4.6 `ARCHITECTURE.md` had three false statements 🟡

Fixed in this audit: it said Next.js 15 (it's 16.2), "rate limit sliding window"
(it's fixed-window, and only in 2 points), and "`Idempotency-Key` for POSTs creation" (there is
on **1** route). Documentation that promises a non-existent guarantee is worse than documentation
absent — an agent trusts and does not implement.

### 4.7 No automatic secret leak protection 🟡

There is no gitleaks/trufflehog in the CI, nor pre-commit hook (`.husky`/`.pre-commit-config.yaml`
absent). `.gitignore` covers `.env*` correctly — the protection is just that layer.

### 4.8 ✅ Repository root — resolved

Registered because the first pass of this audit showed 11 PNGs of evidence
committed to the root. **Already moved**: today there are **zero** PNGs tracked in the root — the
evidence lives in `evidence/` (85, counting subfolders), `docs/evidence/` (18), and
`loop/checkpoints/evidence/` (13) — **116** no total.
Since #638 no HANDOFF is at the root: `git ls-files "HANDOFF*.md" | wc -l` returns 0,
and they all live in `docs/handoffs/`, with an index at `docs/handoffs/README.md`. A test
(`tests/unit/handoff-na-raiz-nao-volta.test.ts`) reprova a volta.

### 4.9 State divergences in HANDOFFs 🟡

`HANDOFF.md` states "Next Free Migration: **0058**" and applies pending list `0057`
in the dev DB — but the repo already has migrations up to **0092**. There are 34 drift migrations. AND
natural consequence of working on parallel branches, but it illustrates the rule:
**HANDOFF is not a source of schema truth** — `supabase/migrations/` and `baseline.sql` are.
**TO CONFIRM:** if the DB dev backlog of `0057` still exists.

---

## 5. Open technical risks

1. **89 of the 169 handlers use `createAdminClient`** (service role, RLS bypass). The rule
"filter `organization_id` manually, never from the body" does not have *automatic enforcement* in
writing — is human review. The 56 invariant files cover serious isolation and
**run on CI**, which mitigates a lot; what's missing is the gate that prevents a new handler from
born wrong (lint rule or diff test). Error here is cross-tenant leak, the worst
product failure mode.
2. **In-memory rate limit fallback** (`rate-limit.ts:23`): without Upstash configured — the
normal state of a first deployment — the limit becomes per process. Silent beyond
of a `logger.warn`.
3. ✅ **`ffmpeg` in the image** — it was an open contingency at HANDOFF; **resolved**:
`Dockerfile:55` does `apk add --no-cache ffmpeg`, with a comment explaining that the derivation
video runs in the app process via cron `event-log-drain`. Registered as closed.
4. **Dependence on third-party credential to prove AI**: if Anthropic continues with credential
placeholder and Google with an invalid gateway key, the multimodal path is proven in a
single provider (OpenAI) despite the design being model-agnostic. **TO BE CONFIRMED** if it is still valid.
5. **`lib/agent-engine/agent/inbound-turn.ts` with 1789 lines** — 2.4× the second largest file
of logic (`AgentForm.tsx`, 746), and is the hot path of the product. Grew ~200 lines since
first measurement of this audit.
6. **Cron stopped doesn't give an error — the screen just gets old and the queue just doesn't move.** It's written here
because each new front repeats the assumption that "cron runs" without looking at who hits. Node
self-host is the `crond` of the `scheduler` service, and the list of routes lives in
`docker/scheduler/entrypoint.sh` — not `docker-compose.prod.yml` (today's one leaves
   `grep -oE 'api/v1/cron/[a-z0-9-]+' docker/scheduler/entrypoint.sh | sort -u`). Each line
discards the output of `curl` (`>/dev/null 2>&1`), so the result of the beat does not reach the
scheduler log. Those who install without their own scheduler have a second way, which runs
**part** of these tasks within the app process (`lib/relogio/executar.ts`).
The fence against a route that is created without scheduling is
`tests/unit/cron-routes-scheduled.test.ts`: it compares the directory `app/api/v1/cron/` with
this crontab in both directions — deprecate cron route without scheduling and scheduling
pointing to a route that does not exist. **Decided on 2026-09-17, and therefore there is no more
open decision here:** the operation is the installation on VPS and Vercel was left with only the
landing page; the CRM project Vercel was separated from GitHub, and on the same day it left the
root `vercel.ts` — the cron inventory of that target — along with the lock that
it forced every new cron route to be registered in it. To check the disconnection, look at the
status of the last commit from `main` — while the project was connected, a message appeared there
   check `Vercel`:
   `gh api repos/melgarafael/DeskcommCRM/commits/main/status --jq '[.statuses[].context]'`.

---

## 6. Questions for the person in charge

1. What is the priority for "minimally starting the system": closing Wave 8 of Follow-up,
   the real WhatsApp proof that the harness epic left open, or stabilize security
   (rate limit) first of all?
2. Did Phase FG (Vendaval) go out of scope? `G6.approved` exists and the README no longer lists it
   "Next." Are `docs/vendaval-fusion-plan.md` and `docs/vendaval-vps-deploy-comandos.md` still valid?
3. Human Cases Wave 7 and Inbox Multimodal waves 4–6 closed? The HANDOFFs have been archived
   at `docs/handoffs/`, which suggests yes, but the internal text still says PARTIAL.
4. Have the Anthropic credential and Google AI Studio direct key been provided?
5. The two product finds registered and not addressed — overflow at 390px and absence
   pipeline creation process — at what point do they enter? The first is mobile first impression bug.
6. `pnpm gov:verify` must now include `test:db` (requires Docker on every dev machine)
   or is there a separate `verify:full`?
7. Do the branch protection rules require both green CI checks for merge? This decides whether the
   RLS gate is blocking or decorative.

---

## 7. Could not be confirmed

- If `pnpm typecheck` / `lint` / `test:unit` pass **today** — the `node_modules` of this checkout
  is incomplete and the audit does not install dependencies.
- If CI job `invariants` is passing — we know it exists, not that it is green.
- If E2E passes today — it would require Docker, database and app running.
- Actual state of the dev/production database — no connections were opened.
- Test numbers quoted in HANDOFFs (533 unit, 236 db, 547 unit on different dates) —
  self-reported and do not reconcile with each other. I counted **221 unit test files** and
  **56** invariant, compatible with more than a thousand cases, but does not validate a specific number.
- Test coverage (%) — `coverage` is configured on Vitest, but no reports were generated.
- If `docs/architecture/` meets the "living map" required by DoD item 13 (contains only the
  agent-turn diagram).
- Actual completion status of archived epics — see question 3.

---

## 8. Method note

The first pass of this audit ran against a checkout **556 commits ago** from
`origin/main`, and therefore reported a problem as the main finding (RLS gate outside the CI)
which was already fixed in production, and described the Harness Evolution epic as "Phase 0,
Task 1" when it was complete. Everything above was retold against `origin/main @ 789dfa6`.

Two lessons that are valid for anyone who maintains this document:

1. **`git fetch` before auditing.** `CLAUDE.md` branch hygiene doctrine exists
   therefore; ignoring it produced a document that confidently misinformed.
2. **This file rots fast.** The repo moved 556 commits in a few days. Treat the dates
   of the frontmatter as an expiration date, not as an ornament — and prefer to double-check the numbers
   with the mentioned commands to trust the table.


### Ad conversions: confirmation and reprocessing

Sales integration offers Data Manager on new Google authorizations, preserves previous connections and tracks asynchronous protocols. Settings → Conversions shows temporary failures, test Meta and pending with reprocessing action. Contracts, limits and pilot roadmap: [ad conversions](runbooks/conversoes-de-anuncios.md). Web capture offers named links and script by number; Google rules per step, history and diagnostics are in Settings → Conversions. The tests and validation limits of this continuation are on the journey map. Actual delivery to platforms requires a rider with account credentials and receipts.
