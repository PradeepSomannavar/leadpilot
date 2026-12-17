# Wave 7 — AI Budget Alarm: Measurement, Risk, and Link Design

> **Ruler for this measurement.** Worktree `/Users/rafaelmelgaco/DeskcommCRM-marca`,
> branch `feat/marca-o-que-faltou`, SHA `8c7a8dc6`, working tree cleared at start
> of the session. Everything below is static code reading (grep/read).
>
> **Moving target, declared:** during writing the branch advanced to
> `a875faa7`. `git diff --name-only 8c7a8dc6..a875faa7` returns **a** file,
> `HANDOFF-marca-propria.md` — no measured files on this page have changed, and the
> quotes from `HANDOFF-marca-propria.md:1038-1043` were rechecked in HEAD
> novo (follow these lines). The measurement is valid for both SHAs. Also appeared
> `M tests/invariants/branding-logo.test.ts` in the working tree, from another session; no
> was played here.
> **NOT MEASURED in database:** no query was executed, no test was run — o
> daemon from Docker is down (it's the same reason why wave 7 wasn't
> done). Every statement about *runtime behavior* on this page is
> inference from the read code, and is marked as such where it matters.

---

## (a) What I measured

### a.1 — The dead function and what it does

`runBudgetChecker()` is in
`/Users/rafaelmelgaco/DeskcommCRM-marca/workers/ai-budget-checker.cron.ts:114`.

It does **two distinct things**, and the distinction is the axis of the design:

| # | What | Where | Effect |
|---|---|---|---|
| 1 | **Notifies** | `ai-budget-checker.cron.ts:147-198` | Emits `ai.budget_warning` in `event_log`, stamps `last_alarm_sent_at` (24h cooldown, `:39` + `:145`) and emails admins via `sendEmail` (`:179`) with template `lib/email/templates/ai-budget-alarm` (`:20`) |
| 2 | **Blocks** | `ai-budget-checker.cron.ts:201-226` | At `pct >= 100`, writes `is_throttled: true` **or** `is_disabled: true` according to `action_at_100pct` (`:202-204`), and emits `ai.budget_throttled` |

Portanto: **warns AND blocks**, and blocking is a flag write — not a
direct refusal. The person who denies service is the one who *reads* the flag. This is measured in a.3.

Confirmation that there is no caller: `grep -rn "runBudgetChecker"` returns only
the definition (`:114`), the header comment (`:12`), two calls in
`scripts/qa-wave-11.ts:404` and `:441`, and the debt line in
`tests/unit/branding.test.ts:280`. There is no directory in `app/api/v1/cron/` nor
line at `docker/scheduler/entrypoint.sh`.

### a.2 — Who records the expense counter (the question that decides everything)

**Counter is NOT locked at 0.** It is powered by trigger Postgres,
and since 2026-07-30 it reaches the runtime it actually spends.

- Trigger function: `public.fn_update_budget_consumption()` —
`supabase/migrations/20260429140000_0022_ai_budget_trigger.sql:37-53`, today in
`supabase/baseline.sql:747-761`. Body: `insert ... on conflict do update set
  current_month_consumed_cents = current_month_consumed_cents + coalesce(NEW.cost_cents, 0)`.
- Hanging on `ai_invocations` (0022, `:57-61`) **and** on `llm_calls`
  (`supabase/migrations/20260730180000_0095_budget_conta_llm_calls.sql:15-18`,
mirrored in `baseline.sql:8640-8643`).
- A 0095 exists exactly because **before it** the counter was at zero: the
trigger only existed in `ai_invocations`, and the default consumer
(`AGENT_DISPATCH_CONSUMER=engine`) writes to `llm_calls`. It is written in
migration itself, `0095:3-10`.

**But the counter doesn't have a month turn.** Three measurements, together:

1. The trigger **adds up and never resets**, and doesn't look at the date —
`baseline.sql:751-760`. 0140 says it clearly:
   `supabase/migrations/20260808050000_0140_orcamento_nao_conta_backfill.sql:6-9`
— *"sum `NEW.cost_cents` … **without looking at the date on the line**"*.
2. The one who should turn the month is `runBudgetReset()`, in
`workers/ai-budget-reset.cron.ts:48` — which resets the counter (`:70`), advances
   `current_period_start` (`:71`) e baixa `is_throttled` (`:72`).
**`runBudgetReset()` is also dead**: `grep -rn "runBudgetReset"` only
finds the definition and `scripts/qa-wave-11.ts:470`. No route, no line in
   scheduler.
3. The only recomputation that runs in production is the **baseline appendix** of 0140
(`supabase/baseline.sql:10304-10318`), which **attributes** (does not add) the actual expense
of the current month. It runs on `install.sh` and **todo** `update.sh`.

Therefore, the real semantics of `current_month_consumed_cents` today is:

> *spending for the current month measured at the time of the last `update.sh`, **plus** everything
> what the trigger has added since then — going through monthly turns without resetting.*

It is exact just after a `update.sh` and **drifts upward** with time.
The older the installation, the more the number lies higher.

`current_period_start` is worse: its value comes from the DEFAULT of the column in the INSERT of the
line (`baseline.sql:1057`), and the recomputation of 0140 updates **only**
`current_month_consumed_cents` and `updated_at` (`baseline.sql:10315-10318`) —
never the period_start. Since reset is dead, **`current_period_start` is
frozen in the month the line was born, forever.** The screen shows this value
cru: `components/ai/BudgetCard.tsx:68-70`, *"Period starting in
{status.current_period_start}"*.

### a.3 — Who READS `is_throttled` / `is_disabled` (the risk axis)

Four readers. **Three are dead or depreciated; the fourth is the screen.**

| Reader | Where | Are you alive? | Measurement |
|---|---|---|---|
| `checkTenantBudget` | `lib/ai/dispatcher/budget.ts:20`, called only on `lib/ai/dispatcher/index.ts:280` | **NO** | `lib/ai/dispatcher/index.ts:1-4` is `@deprecated … fora do caminho quente`. The route that triggered it, `app/api/v1/cron/agent-dispatcher/route.ts:41-43`, is **permanent no-op** and returns `ok({ skipped: true, deprecated: true })` |
| `workers/ai-response-worker.ts:413` (`skip("budget_throttled")`) | legacy worker | **NO** | `processMessageReceived` is imported **only** by tests (`tests/unit/ai-response-worker-*.test.ts`, `tests/unit/ai-response-bot-veto.test.ts`, `tests/unit/telemetry-says-the-template-of-dashboard.test.ts`) and by `scripts/qa-wave-11.ts:499`. No production callers |
| `isBudgetExhausted` | `lib/ai/budget/check.ts:52` | **NO** | **Zero callers.** The only other grep hit is the string inside a regex in `scripts/qa-wave-11.ts:524` |
| `BudgetCard` (badges) | `components/ai/BudgetCard.tsx:74-80` | **YES** | Renders `<Badge>Desabilitado</Badge>` and `<Badge>Pausado</Badge>` from the flags, in `/app/ai/usage` |

The production runtime is the agent-engine: `AGENT_DISPATCH_CONSUMER` defaults
to `engine` (`.env.example:174`, `.env.hostgator.example:197`), and the native cron
is no-op **at any value** (`app/api/v1/cron/agent-dispatcher/route.test.ts:5`).

### a.4 — Enforcement that EXISTS and is alive (parallel system)

There is a **second** budget system, independent of `ai_budgets`, and it is
which actually pauses AI today:

`lib/agent-engine/edge/llm/run-model-call.ts:116-142` — `assertBudget()`:

- **Ceiling:** `organizations.settings.llm.monthly_budget_cents`
  (`credentials.ts:102`, `:199`). The default is **`null`** (`credentials.ts:110`),
  and `null` means **no limit**: `run-model-call.ts:117-119` returns early.
- **Spent:** recomputed with each call, direct from the source —
  `select coalesce(sum(cost_cents),0) from llm_calls where organization_id = $1
  and created_at >= date_trunc('month', now())` (`:121-124`). **No status, no
  drift, always the current month.**
- **Block:** throws `LlmBudgetExceededError` **before any byte next
  provider** (`:141`).
- **Warning:** enter `agent_inbox_items` kind `budget_exceeded`, severity
  `critical`, deduplicated per open item (`:130-140`).

In other words: the two systems disagree on **everything** — different ceiling, source of expenditure
different, opposite default (`null` = unlimited vs `5000` = R$50).

### a.5 — `monthly_limit_cents`: definition, default and UI

- Column: `supabase/baseline.sql:1053` —
  `"monthly_limit_cents" integer DEFAULT 5000 NOT NULL`. **Default R$50.00,
  NOT NULL.** Nobody "fills in" this field for it to exist: it already comes
  filled.
- **Every organization gets a line** in `ai_budgets`: the appendix blocks
  do `insert into public.ai_budgets ... select o.id from public.organizations o`
  (`baseline.sql:8653-8657` and `:10304-10310`), do not install **e** in every update.
- The checker scan is `.gt("monthly_limit_cents", 0)`
  (`ai-budget-checker.cron.ts:127`). As the default is 5000 > 0, **all
  organization is in scope of the construction alarm.**
- UI: `/app/ai/usage` (`app/app/ai/usage/page.tsx`, gate `manager+` into `:26`) →
  `components/ai/BudgetCard.tsx` → `EditBudgetDialog` (`:80`) →
  `PATCH /api/v1/ai/budget` (`app/api/v1/ai/budget/route.ts:44`, gate `admin`
  at `:46`). The schema accepts `monthly_limit_cents`, `alarm_threshold_pct` and
  `action_at_100pct` (`:21-32`).
- Port in navigation: `lib/navigation/registry.ts:338` → `/app/ai/usage`.
  The Notice Center has its own door: `registry.ts:305` → `/app/ai/inbox`.

**Measured consequence:** tenant screen edits `ai_budgets.monthly_limit_cents`,
that **no living path reads to decide**; live enforcement reads
`organizations.settings.llm.monthly_budget_cents`, which **has no UI** —
the only writer is `scripts/smoke-llm.ts:168`. The repo itself is confused about
which is canonical: `app/api/v1/admin/tenants/[id]/health/route.ts:184` comments
*"`monthly_budget_cents` → `monthly_limit_cents`: same data, real name"* and reads the
table.

### a.6 — `app/api/v1/cron/` and scheduler conventions

- There are 16 routes. **There is no shared auth helper** — guard is
copied inline in all, in 3 syntactic variants. The env vars are
`lib/env.ts:47` (`INTERNAL_SECRET`, mandatory) and `:49`
  (`INTERNAL_CRON_SECRET`, opcional, default `""`).
- Canonical Guard (majority variant, 10 routes), verbatim of
  `app/api/v1/cron/risk-watcher/route.ts:52-57`:
  ```ts
  const auth = req.headers.get("authorization") ?? "";
  const provided = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const accepted = [env.INTERNAL_CRON_SECRET, env.INTERNAL_SECRET].filter(Boolean);
  if (accepted.length === 0 || !provided || !accepted.includes(provided)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }
  ```
- All 16 declare `export const dynamic = "force-dynamic"`; **none**
  declares `runtime`. They all use `ok()`/`fail()` of `lib/api/wrappers.ts` with
  `requestId = randomUUID()`.
- Robustness standard (`risk-watcher/route.ts:82-108`): batch ceiling in
  module constant, `try/catch` **per item** so that a bad tenant cannot
  drop the stride, counters returned at `ok()`, never `throw`.
- Middleware: `lib/auth/public-paths.ts:16` already exempts `/^\/api\/v1\/cron\//` for
  prefix — new route does not require change there.
- **Scheduling is mandatory and supervised, without allowlist.**
  `tests/unit/cron-routes-scheduled.test.ts:58-66` compares *every directory* of
  `app/api/v1/cron/` with the literals `api/v1/cron/<rota>` of
  `docker/scheduler/entrypoint.sh`, both ways. There is no mechanism for
  exception. `tests/shell/scheduler-entrypoint.test.sh:59-62` repeats the check
  **against the generated crontab** (`pnpm test:shell`, gate `ci.yml:49-50`).
  Precedente: each feature with cron also gets a "is scheduled" case in its
  test itself (`tests/unit/cron-contact-phones.test.ts:217-222`,
  `tests/unit/channel-health-notice.test.ts:229-240`).

### a.7 — `agent_inbox_items`: the precedent that exists

- Vocabulary with `CHECK` reconstructed **in a single block** —
  `supabase/baseline.sql:9100-9140+`. The comment at `:9124-9130` explains why
  which is just one block: rebuilding the same constraint in N blocks breaks the
  `update.sh` of clones (issue #159).
- Mandatory mirror in TypeScript: `lib/agent-engine/db/repository.ts:26-45`
  (`InboxKind`), watched by
  `tests/invariants/vocabulary-database-x-typescript.test.ts` against real Postgres
  (`repository.ts:16-19`).
- Mandatory lay label: `lib/ai/agent-inbox-copy.ts:20` — `KIND_LABEL` is
  `satisfies Record<InboxKind, string>`, then **kind new without label = error
  build** (`:12-19`).
- **`budget_exceeded` already exists** (`baseline.sql:9108`, `repository.ts:30`) with
  the label *"AI budget has been reached"* (`agent-inbox-copy.ts:24`). It is
  written today, in production, by `assertBudget`. **There is** a kind of
  *warning* (80%) — only the overflow.
- Repo dedup pattern: `insert ... select ... where not exists (select 1
  ... where kind = 'X' and status = 'open')` (`run-model-call.ts:130-140`).

### a.8 — Events and the consumer gate

`ai.budget_warning`, `ai.budget_throttled` and `ai.budget_reset` **do not have any
reader** outside `scripts/qa-wave-11.ts`. This does *not* fail the gate:
`tests/unit/event-command-has-consumer.test.ts:20-30` only requires consumer to
the `*_requested` family (commands); these are facts. But by the doctrine of the System
Alive (invariant 3), a fact that no one reads and that doesn't reach the screen is dead stock —
treated in the drawing.

*Side finding, outside the scope, recorded so as not to get lost:* the panel's KPI
platform calls `admin.rpc("fn_admin_ai_budget_warning_count")`
(`app/api/v1/admin/dashboard/kpis/route.ts:93-96`), and **this function does not exist in
nowhere in the repository** (global grep: 1 hit, the call itself). The code
has silent fallback (`:98-102`).

---

## (b) The risk: what is confirmed and what is denied

Inherited risk (`HANDOFF-marca-propria.md:1038-1043`) says:

> *"In a facility where someone filled out `monthly_limit_cents` months ago — with
> the counter stuck at 0 — the first tick strangles the organization's AI, and the
> customer finds out from an agent that he has stopped responding on WhatsApp."*

Three statements. Measuring one by one:

### ❌ DENIED — "the counter stuck at 0"

False since migration 0095 (2026-07-30). The trigger powers the counter from
from `llm_calls`, which is the production runtime table (a.2). The error is **opposite**:
the counter **does not reset at the turn of the month** and **drifts upwards**. An installation
who hasn't run `update.sh` in three months compares ~three months of spending against one
**monthly ceiling**.

This doesn't make the risk smaller — it makes it **bigger**, and for another reason. The premise
"the counter is 0 so nothing fires" would lead to underestimating the first tick. O
real number is the one most likely to be **above** 100%.

### ❌ DENIED — "someone filled in `monthly_limit_cents`"

Nobody needs to fill it out. `DEFAULT 5000 NOT NULL` (`baseline.sql:1053`), and all
`install.sh`/`update.sh` creates the line for **every** organization
(`baseline.sql:10304-10310`). The scope of the alarm is not "who configured it": it is
**everyone**, against a ceiling of R$50/month that no one chose.

An alarm at 80% of a number that the user has never entered is a false alarm **because
construction**. This is the most important design constraint on this page.

### ❌ DENIED — "strangles the AI / the agent stops responding on WhatsApp"

As a consequence of the first tick, **does not happen**. Write `is_throttled`
does not deny service to anyone in a standard installation: the three readers that
they transformed the flag into refusal are dead or depreciated (a.3). The agent
continues to respond.

**But the real damage is not less — it is different, and in part it is worse:**

1. **The screen starts to lie.** `BudgetCard.tsx:76-77` paints the badge **"Paused"**
   from `is_throttled`. The first tick writes "Paused" on the screen.
   tenant while the agent serves normally. It is the reverse of control
   decorativo: a decorative *state* — and a false state is worse than absent,
because whoever reads it acts on it.
2. **The state has no way out.** `is_throttled: false`'s **only** writer in
   the entire repository is `workers/ai-budget-reset.cron.ts:72` — which is also
   dead. The baseline appendage does not touch the flag. Logo: **turn on the checker without
   turning on reset creates a permanent state from which nothing, not even `update.sh`,
   remove the installation.** This is the finding that most changes the decision.
3. **Critical email to all admins**, triggered by a counter that
   super-count, against a ceiling that no one chose (`:179`).
4. **Delayed effect mine.** The day someone revives
   `ai-response-worker` or `lib/ai/dispatcher`, the flag — stuck at `true`
   from the first tick — becomes real and instantaneous denial of service, without
   No change to that PR seems to affect the budget.

### Verdict

The risk is **real and deserves the label of greatest in the plan**, but the declared cause
is wrong on all three counts. Fixed:

> Call `runBudgetChecker()` as is would write, on the first pass, a status
> **permanent and false** ("Paused") on the screen of virtually every organization —
> from an accountant who overcounts and a roof that no one chose —
> without any way back, and leaving a denial of service armed for
> whoever revives any of the three readers who died today.

And there is a **pre-existing** defect, which wave 7 did not cause but cannot ignore
(a.5): the tenant's budget screen is already decorative — it edits a ceiling that
no living path queries, while the ceiling that actually pauses the AI has no
UI. Alarming about the wrong ceiling would only deepen this.

---

## (c) The chosen design

### c.0 — The principle of choice

Two phrases guide everything:

> **What is already alive and correct is not duplicated: `assertBudget` already blocks, and
> blocks right. What's missing is not blocking — it's warning BEFORE, and a number
> honest on screen.**

> **Do not schedule a write that can only produce a false and dead-end state.**

### c.1 — The central decision: the alarm does NOT write `is_throttled`/`is_disabled`

The block `ai-budget-checker.cron.ts:201-226` **exits**, is not scheduled.

Defesa: a flag writing only has value if someone reads it to decide. Measured
(a.3): nobody reads. What writing produces today is exactly and only (i) a badge
false and (ii) a state of no return. To schedule it would be to pay the worst cost of the year.
blockade without reaping any benefit from it. And the intended benefit — not bursting
the invoice — **already exists and is better**: `assertBudget` refuses before any byte
to the provider, with expenses recomputed from the source.

This answers the question from the briefing "only observe mode in the first phase": yes,
observe-only — but not as a timid phase of a coming lockdown. It's the shape
**correct and final** of this piece, because blocking is someone else's responsibility
piece that already exercises it.

### c.2 — The part: a cron `ai-budget-watcher`, which is also the reset

New route: `app/api/v1/cron/ai-budget-watcher/route.ts`, in the pattern measured in a.6
(`dynamic = "force-dynamic"`, inline fail-closed guard, `ok()/fail()` with
`requestId`, constant batch ceiling, `try/catch` per organization, counters
at `ok()`).

Each pass, by organization:

1. **Recomputes the month's expense from the SOURCE**, with exactly the same query as the
   active enforcement uses (`run-model-call.ts:121-124`):
   `sum(cost_cents) from llm_calls where organization_id = $1 and created_at >= date_trunc('month', now())`.
2. **Write** the result to `current_month_consumed_cents` and adjust
   `current_period_start` to `date_trunc('month', now())`.
3. **Decides the warning** compared to the ceiling (rule in c.3).
4. **Never** plays `is_throttled` / `is_disabled` — except once, during migration
   of sanitation (c.6).

Why does recompute override reset instead of scheduling `runBudgetReset()`:
`ai-budget-reset.cron.ts:70` resets the counter **unconditionally**. Rolling around
first time in the middle of a month (which is the case with every existing installation, as
`current_period_start` is frozen in the month of installation — a.2), it
**I would discard the current month's expense** and start undercounting. Swap an error
an overestimate for an underestimate is not a fix. The derived recomputation does not have
change of month to make a mistake: it is always the current month.

Nice side effect: trigger keeps adding up between ticks, **on a
correct**, so the number stays right between passes and re-anchors itself with each tick. A
month turn drift is limited to the cron cadence.

`workers/ai-budget-reset.cron.ts` is **deleted** in the same commit. Leaving him would be
keep a second worker dead with conflicting semantics — the exact condition that
produced this wave.

**Cadence:** `23 * * * *` (hourly, minute offset to not compete
with minute crons). Justification: the month-end drift ceiling passes
to be 1 hour, and the doctrine's "time rule" does not call for realtime here — there is no
irreversible action, observation only.

**Elegance considered and rejected:** the most beautiful solution would be to make
`current_month_consumed_cents` purely derived — `getBudgetStatus`
(`lib/ai/budget/check.ts:64`) recomputing on reading, and the column no longer
exist. Refused in this wave because it would reach three reading paths
(`app/app/ai/usage/page.tsx:7`, `app/api/v1/admin/dashboard/kpis/route.ts:210`,
`app/api/v1/admin/tenants/[id]/health/route.ts:185`) and an invariant
(`tests/invariants/budget-after-backfill.test.ts`), changing a radius of
small impact for a big one. It is declared as the natural next step, not
as hidden debt.

### c.3 — The ceiling: alarm only on DELIBERATE limit

This is the point that prevents mass false alarm.

**Rule:** the watcher only warns when the organization **chose** a ceiling. How
`DEFAULT 5000 NOT NULL` makes "chosen" and "never touched" indistinguishable by the
value, the choice becomes an explicit fact:

- New column `ai_budgets.limit_set_at timestamptz null`.
- Written **only** by `PATCH /api/v1/ai/budget`
  (`app/api/v1/ai/budget/route.ts:69-70`), when `monthly_limit_cents` comes in
  payload — that is, when a `admin` saved the value across the screen.
- `limit_set_at is null` → **the watcher recomputes the expense and does not notify anything.**

Alternative considered and rejected: using the ceiling that already binds
(`organizations.settings.llm.monthly_budget_cents`, default `null` = exactly
"no one chose"). It's more elegant and would solve opt-in without migration — but
this field **does not have a UI** (a.5), so the alarm would speak of a number that the
user can neither see nor change, violating invariant 6. Reconcile the two
ceilings is real and risky work (make `assertBudget` read
`monthly_limit_cents`, which defaults to R$50, would trigger denial of service
true for everyone — exactly the catastrophe feared). It is **declared as
own item**, outside this wave, in c.7.

So the alarm for this wave is honestly **advisory**: *"you've passed X% of
ceiling you set"*. This has value alone — the ceiling exists to prevent
surprise on the invoice, and warning already avoids the surprise.

### c.4 — The destination of the notice: the Center, not the email

Deliberate priority order, following Visual QA doctrine (optional envs
missing is the actual state of a first deployment — `RESEND_API_KEY` does not exist):

1. **`agent_inbox_items`, new kind `budget_warning`** — the primary target.
   Severity `warn` (not `critical`: nothing stopped).
   - Dedup by repo default: `insert ... where not exists (... kind =
     'budget_warning' and status = 'open')` (`run-model-call.ts:130-140`). This
     **replaces** the 24h cooldown with `last_alarm_sent_at`
     (`ai-budget-checker.cron.ts:39`, `:145`) — an open item is already in the state
     "this org has already been warned", and is the default that the engine uses.
   - Body carries the numbers (spending, ceiling, pct, period) for the human to decide
     without going digging.
   - Vocabulary contract (a.7): enters the **single** CHECK block in
`baseline.sql:9104`, `InboxKind` (`repository.ts:26`) and `KIND_LABEL`
(`agent-inbox-copy.ts:20`) in the **same** change.
   - Proposed label: `budget_warning: "O gasto de IA passou do aviso que você
     definiu"` — says what happened, not that something stopped (deliberate contrast
with `budget_exceeded: "O orçamento de IA foi atingido"`).
2. **E-mail**, best-effort, reaproveitando `lib/email/templates/ai-budget-alarm`
and the `try/catch` that already exists (`ai-budget-checker.cron.ts:190-195`). Failure of
email **never** breaks stride. Scheduling this route is what takes the entry away
of debt at `tests/unit/branding.test.ts:280` — the allowlist only shrinks.
3. **`event_log` `ai.budget_warning`**, retained for auditing/realtime.

### c.5 — The loop closes: whoever CLOSES the warning

Without this, the item would be a demand with no next step (invariant 4). In the same
passed, for each org with item `budget_warning` **open** whose `pct` recomputed
caiu **abaixo** do `alarm_threshold_pct`, o watcher:

- closes the item (`status` → resolved, using the same path that the Center uses), and
- emite `ai.budget_recovered`.

This happens naturally at the turn of the month (the recomputation returns the expense of the new
month) and when the admin **raises the ceiling** on the screen. The warning, therefore, if
portrays alone and the retraction is visible.

### c.6 — Single sanitation: disarm the mine

A versioned migration + idempotent appendix in the baseline, which runs once in
every clone:

```sql
-- Nenhum caminho vivo lê estas flags, e o ÚNICO escritor de `false`
-- (workers/ai-budget-reset.cron.ts) nunca foi agendado. Qualquer `true` no banco
-- de um clone é estado preso, sem produtor legítimo e sem saída — e vira negação
-- de serviço no dia em que alguém reanimar um dos leitores.
update public.ai_budgets set is_throttled = false where is_throttled;
```

`is_disabled` **not** is played: it means "an admin has hung up", and it is the
`runBudgetReset` who refused to clean it (`ai-budget-reset.cron.ts:6-7`).
Cleaning it would turn back on AI that someone turned off on purpose.

The same migration adds `limit_set_at` (c.3) and the kind `budget_warning` (c.4),
with deliberate backfill: `limit_set_at` is born `null` for everyone — including
who has `monthly_limit_cents` different from 5000. **Conscious choice:** infer
"deliberate" of "≠ default" reintroduces the guess that this design exists to
eliminate, and the error cost is asymmetric (one less alarm is silence; one less
too much alarm on a first impression is abandonment). Anyone who wants the warning saves the
ceiling once on the screen — and the screen can tell you that.

### c.7 — Kill switch, and what appears when it is missing

- `AI_BUDGET_ALARM_ENABLED`, default **`"true"`**. Em `lib/env.ts`,
`.env.example` and `.env.hostgator.example` (DoD 9). Default that doesn't break
  an old `.env` (packaging doctrine).
- When `false`: the route **still responds 200**, with
  `ok({ skipped: true, reason: "disabled" })` — precedente literal em
`app/api/v1/cron/agent-dispatcher/route.ts:43`. A cron that starts giving 4xx
appears broken in the operator log.
- **What appears when missing:** the `ok()` of every pass returns `enabled`,
`scanned`, `recomputed`, `avisados`, `fechados` and `sem_teto_deliberado`. THE
operator sees the state of the key in the cron response itself, without needing to
  adivinhar.
- There is deliberately **not** a `bloqueia` mode. Offer the option while
no living consumer reads the flag would be a decorative control — the defect that
This entire drawing exists not to be repeated.

**What would you promote for blocking, written so as not to become a vague promise:** (i) a
living and named consumer who reads the decision in the hot path; (ii) the ceiling of
screen and the ceiling that connects reconciled in a single field, with explicit opt-in;
(iii) the way back (unlocking at the turn of the month) proven in `pnpm test:db`
**before** the outward journey. As long as (i) does not exist, promoting is building the
mine again.

### c.8 — Items declared, outside this wave

They are not hidden debt; These are measured defects that this wave does not fix:

1. **Two divergent ceilings** (a.5): the screen edits `ai_budgets.monthly_limit_cents`
(no effect); enforcement reads `organizations.settings.llm.monthly_budget_cents`
(no UI). Reconciling requires deciding which survives and migrating data — and the direction
naively turns on denial of service for everyone.
2. **"Pausado"/"Desabilitado" badge without an active producer**
(`BudgetCard.tsx:74-80`). After c.6 the badge is correctly erased,
but it remains linked to a flag that writes nothing. The right thing to do is point it to the
that the living path produces: an open `budget_exceeded`.
3. **`fn_admin_ai_budget_warning_count` does not exist** (a.8).

---

## (d) Living System Checklist — `ai-budget-watcher`

```
Living System Checklist — cron ai-budget-watcher (alarme de orçamento de IA)
```

**1. Who feeds me?**
Three real sources, named:
(i) `public.llm_calls` — lines written by the agent-engine in
`lib/agent-engine/edge/llm/run-model-call.ts` after each call to the provider; is the
**same** table and the **same** cutout that `assertBudget` already adds
(`run-model-call.ts:120-125`).
(ii) `ai_budgets.monthly_limit_cents` / `alarm_threshold_pct` / `limit_set_at` —
escritos por `PATCH /api/v1/ai/budget` (`app/api/v1/ai/budget/route.ts:69-74`),
triggered by `EditBudgetDialog` in `components/ai/BudgetCard.tsx:155`.
(iii) O disparo: a linha `23 * * * *|60|api/v1/cron/ai-budget-watcher` no
`CRONS` by `docker/scheduler/entrypoint.sh:43-60`, run by busybox crond
of the service `scheduler`.

**2. Who do I feed?**
(i) `agent_inbox_items` (kind `budget_warning`) → consumido pela Central de
warnings in `app/app/ai/inbox/page.tsx`, labeled by `KIND_LABEL` in
`lib/ai/agent-inbox-copy.ts:20`.
(ii) `ai_budgets.current_month_consumed_cents` + `current_period_start` → lidos
by `getBudgetStatus` (`lib/ai/budget/check.ts:64`) → rendered by
`components/ai/BudgetCard.tsx:57-58` and `:68-70`; and for
`app/api/v1/admin/dashboard/kpis/route.ts:210` e
`app/api/v1/admin/tenants/[id]/health/route.ts:185`.
(iii) `sendEmail` (`lib/email/resend.ts`) with `lib/email/templates/ai-budget-alarm`.
(iv) `event_log`, via a RPC `emit_event` (`ai-budget-checker.cron.ts:98-104`).

**3. What registration do I issue?**
`event_log`: `ai.budget_warning` e `ai.budget_recovered` (fatos — isentos do gate
from `tests/unit/event-command-has-consumer.test.ts:20-30`, which only charges
consumer of `*_requested`). `logger.warn`/`logger.error` with `requestId`, in
default to `risk-watcher/route.ts:102-106`. And the counters on `ok()`'s body
(c.7), which is what the operator reads in the scheduler log.

**4. Where do I appear on screen?**
Two real screens that already exist: `/app/ai/inbox` (the Notice Center), where the item
appears with the label `KIND_LABEL`; and `/app/ai/usage`, where the slash and text
"Period starting in" from `components/ai/BudgetCard.tsx:68-70` becomes
true **for the first time** — today the period is frozen in the month of
installation (a.2).

**5. Which door do you get to?**
Ports already declared, no new ones: `lib/navigation/registry.ts:305` →
`/app/ai/inbox`; `lib/navigation/registry.ts:338` → `/app/ai/usage`. Nada a
acrescentar em `tests/unit/navigation-completeness.test.ts`.

**6. What's my anti-death?**
Cron itself is the anti-death of the budget: before it, "no one warned" was
indistinguishable from "no one passed the ceiling" — the silent failure mode described
at `risk-watcher/route.ts:26-32`. The guarantee that it runs is mechanical, not
documental: `tests/unit/cron-routes-scheduled.test.ts:58-66` reprova o CI se a
route exists without line in crontab, without allowlist (a.6).
For the warning **item**, the anti-death is c.5: the watcher closes the item when the pct
falls, so it doesn't stay open forever nor does it require a human gesture to disappear.

**7. Where is it configured?**
Ceiling and threshold: `/app/ai/usage` → `EditBudgetDialog` → `PATCH /api/v1/ai/budget`
(admin, `route.ts:46`). See and change, on the same screen.
General key: `AI_BUDGET_ALARM_ENABLED` in `lib/env.ts`, `.env.example` and
`.env.hostgator.example`.
Visible failure: the `ok()` of each pass returns `enabled` and
`sem_teto_deliberado`, so "I get no warning" has observable response instead
to become a mystery. It is the direct correction of the decorative control described in
`docker/scheduler/entrypoint.sh:29-33`.

**8. What is the continuity?**
AI→human: the Central item delivers **ready context** — expense, ceiling, pct and
period in the body —, not a ping that forces the human to go look for it. It's the difference
that invariant 2 names (transfer context, not cost).
Human→AI: the admin responds via screen, and the response is structured, not text —
increasing the ceiling by `PATCH /api/v1/ai/budget` makes the next pass close the item
alone (c.5). Solving the item in the Central is "I already know", and as the dedup is by
item **open**, resolve reactivates a future warning.

**9. What is my return loop? (which changes when I make a mistake)**
Two error modes, with concrete feedback in each:

- **Wrong warning (I warned and the expense was fine).** The possible cause is a number
  bad at the bank. The return is structural, not human: the next step
  **overwrites** `current_month_consumed_cents` with source recomputation
  (c.2) — the number that produced the false alarm does not survive the error itself —
  and, with the pct below the threshold, the item is closed and leaves `ai.budget_recovered`
  (c.5). An erroneous alarm retracts itself, and the retraction appears in the same
  screen on which the alarm appeared. It's the difference between this drawing and the worker
  original, whose `is_throttled = true` (`ai-budget-checker.cron.ts:204`) **does not
  the writer was back** and therefore there was no way to recant.
- **Notice that was missed (it went above the ceiling and nothing went off).** The observable signature
  is the counter `sem_teto_deliberado` in `ok()` of the route: an org above the threshold
  with `limit_set_at is null`. If this number is persistently high, the
  What's wrong isn't the org — it's the opt-in of c.3 or the default of R$50
  (`baseline.sql:1053`), and the accountant himself is the evidence that reopens this
  decision. In other words: the rule I use to decide is measured by my own
  exit.

I declare what is **not** a loop: this cron does not learn by itself and does not adjust the ceiling
no threshold. Adjusting is the business owner's decision, and that's why his exit is
a number that supports the decision, not an automatic change.

**10. Did I update the map?**
`docs/architecture/` (11 maps today, `README.md` as index). The piece comes with
**≥2 edges** at each end, all named in (1) and (2): input
`llm_calls` + `PATCH /api/v1/ai/budget` + crontab; output `agent_inbox_items` +
`ai_budgets` + `event_log` + email. As the alarm crosses AI, Central and billing,
the natural place is a block on the existing AI map
(`docs/architecture/ai-360-retention.architecture.json`) or a
`orcamento-de-ia.architecture.json` own — decision of who to implement, but
**not optional**: DoD 13.

---

## (e) What can only be tested with a bank — and what you don’t need

**Ruler:** nothing below was executed. Docker off the air.

### Test WITHOUT a bank (you can do it now, and CI charges)

| What | How | Gate |
|---|---|---|
| The route is scheduled | directory × crontab comparison | `tests/unit/cron-routes-scheduled.test.ts:58-66` (`pnpm test:unit`) |
| The **generated** crontab has the line | count parity in written file | `tests/shell/scheduler-entrypoint.test.sh:59-62` (`pnpm test:shell`) |
| Guard fail-closed (401/403 without secret) | route test with synthetic `Request`, in the `app/api/v1/cron/agent-dispatcher/route.test.ts` pattern | `pnpm test:unit` |
| Kill switch off returns 200 + `skipped` | ditto | `pnpm test:unit` |
| `KIND_LABEL` covers the new kind | `satisfies Record<InboxKind, string>` (`agent-inbox-copy.ts:20`) | `pnpm typecheck` |
| Brand debt disappears | `tests/unit/branding.test.ts:280`'s entry is no longer valid | `pnpm test:unit` |
| pct/threshold/dedup arithmetic | pure function extracted, tested with case table | `pnpm test:unit` |

### Can only be tested WITH bank (`pnpm test:db`, Postgres real)

1. **New CHECK from `agent_inbox_items.kind` accepts `budget_warning`** and the
   baseline appendix continues rebuilding the constraint **in a single block** —
   the issue #159 trap documented in `baseline.sql:9124-9130`.
2. **`tests/invariants/vocabulary-database-x-typescript.test.ts`**: CHECK and
   like `InboxKind` (`repository.ts:26`) say the same set. This invariant
   compares against actual Postgres by design — there is no shortcut.
3. **Baseline in `install` (fresh, `ON_ERROR_STOP=1`) and `update` mode
   (re-application, without the flag)**, both green, with the new appendix. That's what the
   `install.sh`/`update.sh` of the self-hoster actually applies.
4. **Sanitation idempotence** (c.6): re-applying cannot reverse a
   `is_disabled` legit nor reset anything twice.
5. **The equivalence that supports the entire design:** the watcher's recomputation
   (c.2) returns **the same number** as `assertBudget`
   (`run-model-call.ts:121-124`) for the same org and the same month. If they diverge,
   the screen and the lock tell different stories again — which is the defect
   original.
6. **The month-turn drift disappears:** fixture with expenditure in two months,
   prove that after one pass the counter reflects **only** the current month.
   This is the proof that 0140 is already rehearsing in
   `tests/invariants/budget-after-backfill.test.ts` — the new case is the brother
   her.
7. **RLS/isolation:** the watcher uses admin client (service role bypassa RLS), and the
   `organization_id` comes from the scan, never from the body. Prove non-leak with 2
   tenants, as ordered by CLAUDE.md.
8. **Loop closes (c.5):** org above threshold → open item; increased ceiling →
   next pass closes the item and outputs `ai.budget_recovered`. Without this proof,
   invariant 7 is asserted and not measured.

### You can only try it ON THE SCREEN (DoD 12, cool VPS style environment)

Playwright in bank `baseline.sql` + `bootstrap-owner.ts`, **without
`RESEND_API_KEY`** (this is the real state of a first deploy):

9. `/app/ai/usage` shows "Period starting in" with the **current month**, and the
   "Paused" badge **doesn't** appear.
10. Save a ceiling by `EditBudgetDialog`, force spending above it, run cron
    via the endpoint, and see the warning **in Central** with the layman label — and it disappears
    when the ceiling rises.

### Statement I DO NOT make

I do not claim that the design works. Nothing was executed. What is measured is the
**current state of the code** (section a), with path and line; the rest of this page is
drawing, and what promotes it to "ready" is the list (e).
