# The budget ceiling that binds

> Implementation plan. **Nothing here has been implemented or committed.**

## MEASUREMENT RULER (read before any number)

Worktree `/Users/rafaelmelgaco/DeskcommCRM-marca`, branch `fix/auth-getuser-erro-mudo`
(**not `main`**), working tree clean, **HEAD `760b3d17`** — not `fe323354` as the
briefing, nor `bcf5875c` as the drawings said. The tree advanced 2 commits during the
design phase. Measure the delta:

```console
$ git diff --name-only fe323354..HEAD
lib/auth/server.ts
tests/unit/auth-getuser-erro-mudo.test.ts

$ git diff --name-only fe323354..HEAD -- app/api/v1/ai/budget lib/ai/budget \
    components/ai/BudgetCard.tsx lib/agent-engine/edge/llm supabase/baseline.sql \
    supabase/migrations hooks/ai/useAiBudget.ts lib/audit workers/ai-budget-*.cron.ts
(vazio)
```

**No budget files have changed.** All `arquivo:linha` of this plan has been read in
`760b3d17` and is equally valid in the SHAs mentioned by the mappings.

**NOTHING was executed**: zero query, zero test, zero typecheck. Docker don't get on this one
machine (VM disk corrupted — briefing instruction is not to fix it). Every statement
about runtime is inference from the code read, and is marked as such. What only if
test with bench/CI is isolated in section 7.

---

## 1. THE CENTRAL DECISION, IN ONE SENTENCE

**The ceiling starts to live only in `ai_budgets` and `assertBudget` starts to read it — but behind
a new column `enforcement_mode` whose default is `'off'`, and the migration does not rewrite
a single line of `monthly_limit_cents`.**

### Why this doesn't strangle anyone — and why the hard briefing question dissolves

The briefing asks: *"and who has ever deliberately filled in a ceiling on the screen?"* — because the
`DEFAULT 5000` (`supabase/baseline.sql:1053`) makes "I chose R$50" indistinguishable from
"never opened the screen", and the two appendix backfills (`:8653-8662` and `:10304-10318`)
create line for **every** organization in every `install.sh` and every `update.sh`.

The three drawings tried to *guess* the intention from the data that exists — column
`limit_set_at`, nullable column, map `5000 → NULL`. All spend a data rewrite
to infer a fact that no one recorded. **The question does not need to be answered.**

The inherited value remains exactly where it is, untouched, and is simply worthless
until someone changes the mode**. `enforcement_mode` is not an intent proxy: it is the intent,
declared by an admin, in a control that only exists for that, with audit and grace period.
There is no old data that can satisfy the condition, because the column is born `'off'` by
`ALTER` — no `UPDATE`, no heuristics, no backfill.

**Consequence that I want explicit, because it is the headline that the previous drawings
erraram:** it is not true that "zero organizations can now block". A named block
migration weapons `'bloquear'` for orgs that **are already blocked today** by
`organizations.settings.llm.monthly_budget_cents` — B→A direction, preservation of
behavior, never creation. The exact and verifiable statement is: **no organization wins
a blocking capacity that it did not already have**, and the only block that writes
`'bloquear'` is labeled, scoped, and surveilled by a negative-controlled artifact test
(`tests/unit/migracao-nao-arma-ninguem.test.ts`).

### The six conjunctive conditions of blocking

| # | Condition | How it is born | Does any data from today satisfy you? |
|---|---|---|---|
| 1 | `enforcement_mode = 'bloquear'` | only `PATCH /api/v1/ai/budget`, admin, audited, ladder required | **No** — the column does not exist; `'off'` is born by `ALTER ... DEFAULT` |
| 2 | `enforcement_effective_at <= now()` | recorded `now()+72h` when arming | **No** — `null` is born, and `null <= now()` is `null`, never true |
| 3 | `monthly_limit_cents >= 100` ($1.00) | screen value | Yes (`DEFAULT 5000` satisfies) — irrelevant alone |
| 4 | key `AI_BUDGET_ENFORCEMENT` does not loosen | default `on` | Yes — and the key **only knows how to loosen** |
| 5 | `purpose` off the exempt list | depends on the call | Yes, for normal shifts |
| 6 | there has already been `budget_warning` **this month** | just the gate itself, in the previous pass | **No** at the first intersection |

Conditions **1 and 2 are unreachable by any existing data path**, and condition 6
makes the "silent without ever warning" scenario impossible even in the 79% → 101% jump between
two calls.

### Direction: why B→A and not A→B

`organizations.settings.llm.monthly_budget_cents` is a scalar in a free jsonb, read by a
Zod with `.catch()` on **two** levels (`lib/agent-engine/edge/llm/credentials.ts:102` and
`:105-111`): wrongly shaped value becomes `null`, and `null` is unlimited
(`run-model-call.ts:117-119`). The field that today protects **fails open due to construction**, is
jsonb lock-in (anti-pattern 6), and lives in an object that already has **five** owners doing
read-modify-write (`app/actions/settings/updateTenant.ts`, `app/api/v1/settings/routing/route.ts`,
`app/api/v1/metrics/atrito/route.ts`, `app/actions/auth/politicaDeMfa.ts`,
`scripts/bootstrap-owner.ts`) — the pattern whose loss migration 0157 measured and cured with
`fn_definir_marca_da_organizacao`. Writing the ceiling there would be creating the sixth, or paying for
yet another `security definer` of cross-tenant writing.

`ai_budgets` does not have any of these defects: it has a screen, it has an RLS SELECT/WRITE pair with
`fn_role_at_least(organization_id,'admin')` desde a 0150 (`baseline.sql:11408-11424`), e
it has sister fields that an `number|null` would have no place to store.

**Cost on hot path: negative.** `resolveOrgLlmConfig` already done
`select settings->'llm' from organizations where id = $1` (`credentials.ts:135-138`); vira
a `left join` in the PK of a one-row table per org — same round-trip. And how is the way
`'off'` for 100% of orgs on day 1, the gate returns **before** the spend query: less
work than today.

---

## 2. FILE BY FILE

### 2.1 `lib/agent-engine/edge/llm/orcamento.ts` — **NEW**, the heart

Two exports, both **testable without database**:

**(a) `decidirOrcamento(entrada): Veredito` — PURE function, zero I/O.**

```ts
export const PISO_DE_TETO_CENTS = 100;               // US$ 1,00/mês
export const PURPOSES_ISENTOS = [
  'connection_test',    // lib/agent-engine/edge/llm/test-model.ts:31
  'jailbreak_detect',   // lib/agent-engine/guardrails/jailbreak/classifier.ts:114
  'promise_semantic',   // lib/agent-engine/guardrails/promise/semantic.ts:113
] as const;

export interface EntradaDeOrcamento {
  modo: 'off' | 'avisar' | 'bloquear';
  tetoCents: number;
  gastoCents: number;
  efetivoEm: Date | null;
  agora: Date;
  purpose: string;
  chave: 'on' | 'avisar' | 'off';
  avisadoNesteMes: boolean;
}
export type Veredito =
  | { acao: 'seguir'; porque: RazaoDeSeguir }
  | { acao: 'avisar_e_seguir'; porque: 'primeiro_cruzamento' | 'limiar' }
  | { acao: 'bloquear'; porque: 'teto_atingido' };
```

`porque` is **enum, not free string** — that's what the log and test compare.

Seven built-in refusals, each killing a measured choke path:

1. `modo === 'off'` → `seguir`. It is the earliest return, **before any query**.
2. `chave === 'off'` → `seguir`; `chave === 'avisar'` demotes `bloquear` to `avisar`.
3. `PURPOSES_ISENTOS.includes(purpose)` → `seguir`. Blocking `connection_test` takes away the only
diagnosis of those who are in the dark; blocking the guardrail would result in a budget overrun
possible **protective shutdown** (**NOT MEASURED** if any caller handles the
guardrail exception as "no veto" — the exemption kills the question rather than leaving it
open). Their cost **keeps adding up** to the ceiling: excluding them from the sum would make the number
   mentir.
4. `tetoCents <= 0` → `seguir`, **always**. Today `0` means "no limit" on the screen
(`components/ai/BudgetCard.tsx:192`) and "blocks everything" in enforcement (the test is
`spent < 0`, always false — `run-model-call.ts:127`; this is exactly how
`scripts/smoke-llm.ts:168-182` proves blocking). The perfect inversion - whoever refused the
budget on purpose taking the hardest cut — dies by construction, with a case of
named test.
5. `tetoCents < PISO_DE_TETO_CENTS` → `seguir`, and the caller opens notice saying that the ceiling is
too low to be honored. A sub-dollar/month ceiling is not a broker's budget.
WhatsApp; It's a unit error.
6. `efetivoEm === null || agora < efetivoEm` → at most `avisar_e_seguir`. It's the lack.
7. `!avisadoNesteMes` → `avisar_e_seguir`, even with expenses above the ceiling. **No one is
blocked without being notified.** Cost: maximum of one call in addition to the ceiling.

Only then: `gastoCents >= tetoCents` → `bloquear`. Between `teto*limiar/100` and `teto` →
`avisar_e_seguir` with `porque: 'limiar'`.

**(b) `normalizarChaveDeOrcamento(v: string | undefined): 'on' | 'avisar' | 'off'` — pura.**

`off|false|0|no|nao|não|disabled` (case-insensitive, trim) → `'off'`; `avisar|warn` →
`'avisar'`; **anything else, including emptiness and trash → `'on'`**.

This exists because `lib/env.ts:204-224` does `safeParse` and **throws** when the schema refuses
(`:222`). A `z.enum` for the kill switch would turn the emergency lever into a
down the entire app on the day the operator wrote `false` — the language of
neighbor `AGENT_DISPATCH_CONSUMER` (`:104`). (The other example cited here was
`EVENT_LOG_WORKER_ENABLED`, removed on 2026-08-25 for never having had a reader.)
correct precedent in the same file is `APP_ACCENT_HEX: z.string().optional().default("")`
(`:201`): raw string in env, normalization in code. And accept the common false spellings
like `off` is giving the VPS operator at 2am what he meant.

**(c) `SQL_ORCAMENTO: string` — the single statement, exported as a constant.**

Being an exported constant is what allows the invariant to execute **real SQL** against
a real Postgres, rather than reimplementing it — reimplementing would measure my copy, and the
copy would still be correct with the sabotaged original (same technique of
`tests/invariants/orcamento-apos-backfill.test.ts`, which extracts the block from the baseline by
label).

The statement, on a trip to the database:

```sql
with orc as (
  select b.monthly_limit_cents            as teto,
         b.enforcement_mode               as modo,
         b.enforcement_effective_at       as efetivo_em,
         b.alarm_threshold_pct            as limiar_pct
    from ai_budgets b
   where b.organization_id = $1
),
gasto as (
  select public.fn_gasto_de_ia_do_mes($1) as spent
),
-- Lido ANTES dos inserts: todas as CTEs enxergam o MESMO snapshot, então
-- `avisado_antes` reflete o estado anterior a qualquer insert deste statement.
-- É `created_at >= date_trunc('month', now())` e NÃO `status = 'open'`: fechar o
-- aviso à mão não pode virar um bypass permanente do bloqueio.
avisado_antes as (
  select exists (
    select 1 from agent_inbox_items
     where organization_id = $1 and kind = 'budget_warning'
       and created_at >= date_trunc('month', now())
  ) as ja
),
-- LAÇO DE RETORNO (invariante 7): o gasto caiu abaixo do limiar — virou o mês, ou
-- o admin subiu o teto. Retrata os dois avisos. Sem isto o alerta CRÍTICO fica
-- aceso para sempre: o único auto-resolvedor do produto é
-- lib/agent-engine/health/circuit.ts:331-335, escopado por
-- ref_kind = HEALTH_HOLD_REF_KIND, e o item de orçamento nunca teve ref_kind.
retrata as (
  update agent_inbox_items set status = 'resolved'
   where organization_id = $1
     and kind in ('budget_exceeded','budget_warning')
     and status = 'open'
     and (select spent from gasto)
         < (select teto * limiar_pct / 100.0 from orc)
  returning 1
),
avisa as (
  insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
  select $1, 'budget_warning', 'warn', $2, $3, 'ai_budget', $1
   where (select modo from orc) in ('avisar','bloquear')
     and (select spent from gasto) >= (select teto * limiar_pct / 100.0 from orc)
     and not exists (
       select 1 from agent_inbox_items
        where organization_id = $1 and kind = 'budget_warning' and status = 'open'
     )
  returning 1
)
select (select teto from orc)        as teto,
       (select modo from orc)        as modo,
       (select efetivo_em from orc)  as efetivo_em,
       (select limiar_pct from orc)  as limiar_pct,
       (select spent from gasto)     as gasto,
       (select ja from avisado_antes) as avisado_antes;
```

No row in `ai_budgets` (happens: **no trigger from `organizations` seeds the table** —
the producers are the `llm_calls` trigger, the two backfills and the PATCH), `orc` is empty,
`modo` returns `null`, and the TypeScript normalizer resolves to `'off'`. **Null is always the
looser response.**

### 2.2 `lib/agent-engine/edge/llm/credentials.ts`

`:135-138`'s query becomes:

```sql
select o.settings->'llm'            as llm,
       b.monthly_limit_cents        as teto,
       b.enforcement_mode           as modo,
       b.enforcement_effective_at   as efetivo_em,
       b.alarm_threshold_pct        as limiar_pct
  from organizations o
  left join ai_budgets b on b.organization_id = o.id
 where o.id = $1
```

`left join`, not `join`. `OrgLlmConfig.monthlyBudgetCents` (`:91`, `:199`) **exit**; enter
`orcamento: { modo, tetoCents, efetivoEm, limiarPct }` and `orcamentoIndisponivel: boolean`.
The `monthly_budget_cents` field comes from the `llmSettingsSchema` (`:102`) and the `.catch()` object
(`:110`); the rest `.catch()` **stay** (they are the right defense for free jsonb).

**THE RESOLVER NEVER THROWS DUE TO AN OUTDATED SCHEMA.** The joined query runs within
`try/catch`; in **any** error (the specific case is `42703` — non-existent column), it drops
for the legacy query (`select settings->'llm' ...`), returns `modo: 'off'` and
`orcamentoIndisponivel: true`. A query on the happy path; two only on the broken path.

This is not paranoia: `hostgator-setup-kit/update.sh:137-138` applies the baseline with
`|| true` (**without `ON_ERROR_STOP`**) and `dc up -d` happens later, at `:225`. An appendix
partially applied leaves the new image consulting a column that does not exist, and a throw
there takes down **every** LLM call from **every** org — worse than the throttling this
work exists to avoid. It's the same law that CLAUDE.md already writes for the brand
("Resolver NEVER throws"), applied to this case too. And it fails **open in action, transparently
in information**: `run-model-call` logs a `warn` naming the cause, never a falsely
reassuring phrase.

### 2.3 `lib/agent-engine/edge/llm/run-model-call.ts`

`assertBudget` (`:116-142`) becomes `aplicarOrcamento(db, orgId, config.orcamento, purpose, chave)`:

- `modo === 'off'` or `chave === 'off'` → **returns before any query**. For 100% of
orgs on day 1, the budget path does strictly less work than today.
- Otherwise, run `SQL_ORCAMENTO` **once**, mount `EntradaDeOrcamento`, call
`decidirOrcamento`, execute the verdict.
- `'avisar_e_seguir'` → the statement itself has already inserted `budget_warning`; log
  `deps.log?.warn` and continue.
- `'bloquear'` → inserts `budget_exceeded` **with `ref_kind = 'ai_budget'` and `ref_id = orgId`**
(today the insertion of `:130-140` does not record any ref, which is why no auto-resolver
reaches it), records the refusal in `llm_calls` via `registrarFalha`, logs it, and throws.

Three fixes that come together because they are the same defect:

**(a) The refusal becomes a line in `llm_calls`.** Today the `throw` of `:141` falls **out**
from `try` who calls `registrarFalha` (`:216-268`). The `/app/ai/runs` screen — created exactly
because *"llm_calls only recorded success — the table was empty exactly in the case that
needed explanation"* (`app/app/ai/runs/page.tsx:14-17`, and the verbatim comment in
`run-model-call.ts:237-244`) — never shows the only case where the agent stops on purpose.
It's the brother that wasn't replanted when 0128 fixed the class.

**(b) The body of the warning stops sending the user nowhere.** Today it literally says,
*"o teto configurado em organizations.settings.llm.monthly_budget_cents; aumente o teto ou
wait for the turn of the month"* (`:134`), rendered **raw** for a layman in Central
(`app/app/ai/inbox/_components/AgentInboxList.tsx:96`) — a jsonb column path like
instruction, ordering a ceiling to be increased on the only screen that edits **another** field. New body:
the numbers (spending, ceiling, %), what stopped, what **didn't** stop (the conversation went to the queue
human — see 2.9), and the name of the screen.

**(c) The title too.** The judge measured that `AgentInboxList.tsx:91` renders `item.title` in
bold — that's where the eye falls. The current title is *"LLM Monthly Budget Exhausted — Agent
paused for this org"* (`:133`): "LLM" and "org" are jargon. Turn *"The AI spending limit
was hit"*.

`LlmBudgetExceededError` (`:40-45`) ganha `readonly terminal = true`.

### 2.4 `lib/env.ts`, `.env.example`, `.env.hostgator.example`

```ts
AI_BUDGET_ENFORCEMENT: z.string().optional().default("on"),
```

**Raw string, never `z.enum`** — see 2.1(b). Normalization is
`normalizarChaveDeOrcamento`. `on` **doesn't care at all**: with `enforcement_mode = 'off'` everywhere
org, `on` just means *"respect what each organization chose"*. The key only knows
loosening (`avisar` demotes any `bloquear`; `off` shuts everything up), and it is this monotonicity
which makes it a real kill switch — the operator puts `off`, restarts, and the AI comes back, without
`psql`, without knowing SQL. `.env` old one without the variable falls into default (packaging doctrine:
new variable has a default that does not break the old `.env`). DoD 9.

### 2.5 `app/api/v1/ai/budget/route.ts`

Six changes. All of them in this file, which the change already forces you to play.

1. **`enforcement_mode` on Zod**, with the ladder validated **on the server**:
   `off→avisar` livre; `avisar→bloquear` grava `enforcement_effective_at = now()+72h`, ou
`now()` if `confirmar_imediato: true` comes; **`off→bloquear` is 422** — the warning phase is not
is skippable by direct API call. Loosening (`→off`, `bloquear→avisar`) is always free.
2. **Armar `bloquear` exige `monthly_limit_cents >= 100`** — resolvido sobre o estado
POST-writing (`tetoDepois = patch ?? atual`), 422 naming the floor. It's the "worthless armed
useful" trying to be reborn through the front door; the database's CHECK is the backstop, not the ruler.
3. **`alarm_threshold_pct` presses from `min(1).max(100)` (`:23`) to `min(50).max(99)`**,
   casando o CHECK `ai_budgets_alarm_threshold_pct_check` (`baseline.sql:1063`, medido:
`>= 50 AND <= 99`). Today 30 or 100 pass through Zod, hit 23514, fall into `updErr`
generic and the user receives `"Erro ao atualizar orçamento."` 500 (`:95-97`) without knowing which
field offended — and `hooks/ai/useAiBudget.ts:65-70`'s optimistic rollback undoes the change
on the screen, so it looks like the app swallowed the click. **I don't relax CHECK**: the most
strict is right; the wrong one is the visible one.
4. **AUDIT.** Today `grep -c "lib/audit" app/api/v1/ai/budget/route.ts` = **0**, and the 217
`lib/audit/actions.ts` codes have no budget. It is a direct violation of
doctrine (*"every successful POST/PATCH/DELETE mutation → 1 entry in `api_audit_log`"*)
and DoD 5, on an endpoint that handles money, which the PRD already lists as audited
(`docs/prd/05-prd-ai-rag-handoff.md:176`). Three actions, fire-and-forget, with before/after.
**Side effect that closes the door forever:** from here onwards *"this ceiling was
chosen by a human?"* is a query in `api_audit_log`, and no future session needs
   inventar um `limit_set_at`.
5. **LOOP BACK on loosening.** When the PATCH loosens (disarms, or raises the ceiling above
of expenditure), closes open items:
   `update agent_inbox_items set status='resolved' where organization_id=$1 and kind in ('budget_exceeded','budget_warning') and status='open'`.
Since the closing transition is just `status:'resolved'` — that's what
   `app/api/v1/ai/inbox/[id]/route.ts:48-50` e `lib/agent-engine/health/circuit.ts:331-335`
they do. So the retraction has **two** producers: the gate (in the next call) and the PATCH
(immediate). No cron.
6. Os dois `console.warn` (`:91`, `:103`) viram logger estruturado — anti-pattern nº 14.

### 2.6 `lib/audit/actions.ts`

Three codes in the `ai.*` block: `ai.budget_limit_changed`,
`ai.budget_enforcement_armed`, `ai.budget_enforcement_disarmed`. Separated on purpose —
"who set up the protection" becomes a unique and permanent filter.

### 2.7 `lib/ai/budget/check.ts`

- `getBudgetStatus` stops reading `current_month_consumed_cents` and starts calling
`fn_gasto_de_ia_do_mes` by RPC. **The number displayed becomes the number that decides.** Without
This is how a person protects himself against a lie: the materialized counter derives — the
  gatilho `fn_update_budget_consumption` (`baseline.sql:747-761`) soma `NEW.cost_cents`
**without looking at the date** and it never resets, because `runBudgetReset` was never scheduled; the only one
recomputation in production is the appendix of 0140 (`:10304-10318`), which only runs on
`install.sh`/`update.sh`. On an installation that hasn't updated in three months, the card compares
three months of spending against a **monthly** ceiling.
- Declared degradation: if RPC fails (old schema), drops to materialized column and
log. It's a worse number, but it's today's — never an error on the screen.
- `BudgetStatus` ganha `enforcement_mode`, `enforcement_effective_at` e `enforcement_env`
(the effective value of the key, so the screen can say that the ceiling is not valid in this installation).
`is_throttled` and `is_disabled` **exit type**.
- `isBudgetExhausted` (`:52`) is **DELETED** — zero callers (the only other grep hit is
a string inside regex in `scripts/qa-wave-11.ts:524`).
- `DEFAULTS.monthly_limit_cents: 0` **stays**: org without a line keeps falling into "homeless".

### 2.8 `components/ai/BudgetCard.tsx` e `hooks/ai/useAiBudget.ts`

The part that today lies **by default**, for 100% of installations.

**(a) Dialogue gains intent as first-class INPUT** — not inferred from format
of the payload. Three radio options, in ladder order:

> ( ) **Just follow along** — the AI never stops at expense.
> ( ) **Notify me** when going from `[80]`% to `[US$ 50,00]` — the AI **continues** responding.
> ( ) **Stop AI** when reaching `[US$ 50,00]` — only available after "Let me know".

This fixes, for free, the defect I measured in the wave 7 specification: the "write
`limit_set_at` when `monthly_limit_cents` comes in the payload" is triggered by a `onSubmit` that
send the **three** fields unconditionally (`:153-158`) — whoever opened the dialogue just to
changing the alert from 80% to 90% would stamp "deliberate ceiling" and receive throttling
for a click that doesn't speak of any ceiling. And fix the defect that the judge pointed out in the
winning design: there is no "Turn on protection" button that leads to a mode that does not protect —
each option says what it does.

**(b) Sentinel `0` EXITS.** Instruction *"0 disables budget (no limit, no alerts)"*
(`:192`) disappear; "I don't want a limit" is now the first option on the radio. A representation, a
significado.

**(c) The sentence from `:113-119` becomes one per state, and all of them are true:**
`off` → "This is just monitoring. The AI will not stop on its own because of expense.";
`avisar` → "We warn you when you exceed {N}%. The AI **doesn't** stop.";
`bloquear` pending → "Protection starts to take effect on {date}. Until then, we'll just let you know.";
`bloquear` active → "The AI stops responding when it reaches {ceiling}. **When this happens, the
ongoing conversations go to the human service queue.**" — the second sentence is the cost
real, said at the time of the decision, and that is what the winning drawing did not say.

**(d) Kill switch != `on`** → banner saying protection is off **in this installation**
and that the value below is not valid. Otherwise it is decorative control by another name.

**(e) Os badges `Pausado`/`Desabilitado` (`:74-77`) SAEM.** Leem `is_throttled`/`is_disabled`,
who have a living reader and **no living writer** — today they lie in only one direction, and it is the worst: the
card is **silent** while the gate refuses. The state comes from a
`budget_exceeded` open, which is the only real producer.

**(f) `action_at_100pct` leaves the dialogue (`:209-220`) and the sentence that branches into it (`:117`)
dies together.** Under a gate that recomputes per month, "Pause (reversible monthly)" and
"Disable (requires manual re-enable)" has no distinct observable meaning — the
The blockage already breaks down on its own at the turn of the year. Giving it effect would require a persistent state of
`is_disabled`, which is precisely the mine that 2.10 disarms. **The column remains** (two readers
admin); control goes out; and the removal is stated in the release note — it doesn’t disappear silently.

**(g) `alarm_threshold_pct` STAYS, and for the first time there is a live consumer**: the CTE `avisa` of
`SQL_ORCAMENTO`. Input vai a `min=50 max=99`.

**(h) Unit.** `lib/agent-engine/edge/llm/pricing.ts:43-49` calculates in dollars and returns
`usd * 100` — `llm_calls.cost_cents` is **cent of a dollar**; the screen formats the same number
with `Intl.NumberFormat('pt-BR', {currency:'BRL'})` (`:32-39`). The "R$ 50.00" that the owner reads is
US$50.00. **I don't convert** (it would require a source of exchange: new external dependency, new way of
failure, number that derives alone). The label and formatter now say **US$**, with a
line in the dialogue explaining that the provider charges in dollars. This has to be in the **same**
release in which the ceiling grows teeth: setting a block against a number read ~5 times wrong is
strangulation through another door. Is label change visible → **grep on `tests/` before**; I
I've already run it and it's free:

```console
$ grep -rn "Limite mensal\|Orçamento mensal de IA\|monthly_limit_cents\|Editar limite\|desativa o orçamento" tests/
(vazio)
```

**(i)** `hooks/ai/useAiBudget.ts`: `BudgetPatch` ganha `enforcement_mode` e
`confirmar_imediato`; `:47-66` optimistic update covers the new fields.

### 2.9 `lib/agent-engine/agent/inbound-turn.ts` — **the lead is not left in a vacuum**

This is the graft that none of the three designs had in one piece, and it is the most serious defect that the
customer lens pointed: when the block triggers, the lead's message at WhatsApp dies —
the winning design made the job terminal and suppressed the alert, with nothing to requeue;
the second postponed it to the following month (up to 30 days of silence) using an `deferJob` that
**does not exist** (the primitive is `rescheduleJob`, `lib/agent-engine/queue/queue.ts:284-301`).

The right answer already exists in the repository and is made exactly for this:
`performHumanHandoff` (`lib/agent-engine/agent/human-handoff.ts:153-157`), whose header says
that human escalation is *"supervised REQUIREMENT of Meta, not fallback"* (`:2-4`). She forces
`contacts.force_human`, transiciona a conversa `ai_handling → pending` (fila humana), cancela
the lead's pending follow-ups and opens a `agent_inbox_items` kind `handoff` per contact —
all in database, **without spending a single token**.

`inbound-turn.ts` **already imports `performHumanHandoff`** (`:64`) and already has exactly the triad
which she asks — `{ tenantId, leadId, conversationId: input.conversationId }` (`:996-998`).
So: wrap the two calls of `runModelCall` (`:2127`, `:2183`) in a `catch` of
`LlmBudgetExceededError` that calls `performHumanHandoff` with `reason: 'orcamento_de_ia'` and a
`conversationSummary` **static** (never generated by LLM — budget ran out), and **relaunches**.

The lead gets a human, not silence. `operator-turn.ts` **doesn't** win handoff: there the
"lead" is the operator himself, and the error message on his screen is the right answer.

### 2.10 `workers/agent-worker/main.ts`

At `catch` of `:278-283`, `LlmBudgetExceededError` stops going to `failJob` and starts
`cancelJob` (`queue.ts:262-276`).

Measured by why this matters: the error is **not captured anywhere in the product** (grep in
`lib workers app` only matches the definition, the throw and `scripts/smoke-llm.ts`), so today it
would go up to `failJob` (`:220-253`), which reschedules up to `max_attempts` (**5**,
`baseline.sql:5558`) and then inserts a `job_dead` **critical per job, without dedup** — the
`lib/agent-engine/db/repository.ts:101`'s comment says that `job_dead` WANTS one line per
event. A block would produce N conversations × 5 attempts and N labeled critical alerts
*"A wizard task failed"* (`lib/ai/agent-inbox-copy.ts:22`), drowning the only
`budget_exceeded` — this one is deduplicated. The precedent that it hurts is written in the
own `queue.ts:238-242` (*"Real case of this VPS: 16 identical critical alerts"*).

`cancelJob` is the exact piece: your docstring says it exists for **PERMANENT business veto**,
*"it is not a system incident, so neither retry nor 'dead' + critical alert (it would be noise from
inbox for an opt-out)"* (`:256-259`). The work is not orphaned because the conversation has already been
for the human queue in 2.9 — the job ends because **someone else took over**, not because it was
descartado.

### 2.11 `workers/ai-response-worker.ts` — legacy guard is repointed

`:408-413`'s guard (`skip("budget_throttled")`) reads `is_throttled`/`is_disabled` and passes
apply the canonical rule (`enforcement_mode='bloquear'` + overdue grace period + expenditure ≥ ceiling).

**CORRECTION MEASURED TO THE DRAWING OF WAVE 7:** `docs/design/onda-7-alarme-de-orcamento.md:100`
asserts that `processMessageReceived` is imported *"by testing only"* and concludes *"none
production caller"*. The chain is continuous and alive:
`docker/scheduler/entrypoint.sh:46` → `app/api/v1/cron/event-log-drain/route.ts:44`
(`ensureHandlersRegistered()`) → `lib/event-log/register-handlers.ts:8,26` →
`workers/ai-response-worker.handler.ts:11,19` → `workers/ai-response-worker.ts:59,289,408`.
This **doesn't** overturn his conclusion (not giving the writer the flags) — it overturns **reason**, and
conservative outcome with a false reason is what shields the decision from being reviewed when someone
reusar noutro contexto.

The achievable range is narrow (org with active agent, **without** `published_version_id`, **with**
`active_kb_version_id` — the legacy path of RAG-bot, i.e. the newest org, the top org
print), and **NOT MEASURE** how many orgs are in it. Repointing closes the hole where this
path spends without any ceiling and disarms the mine once and for all, because the flag no longer has a reader.

**Stated consequence:** an org with `is_disabled = true` put in hand (no living writer
never ran; **hypothesis**: empty set) is no longer blocked. The migration opens an item
`info` for these orgs saying that the flag has stopped acting and how to get the same effect
(`enforcement_mode='bloquear'`). Real change, declared, not hidden.

### 2.12 Dead code: **DELETED**

`workers/ai-budget-checker.cron.ts` (sole writer of `is_throttled/is_disabled = true`),
`workers/ai-budget-reset.cron.ts` (sole writer of `false`), `lib/ai/dispatcher/budget.ts`
(`@deprecated`).

Rechecked in `760b3d17`: `grep -n budget docker/scheduler/entrypoint.sh` comes out **empty**, and
there is no budget directory among `app/api/v1/cron/`'s 16 crons. None have a caller.

Leaving them alive keeps the mine armed that this drawing disarms: a future PR that only
adding the schedule would seem harmless and would turn on denial of service from a distance.
And `runBudgetReset` resets the counter **unconditionally** (`:70`): running for the first time
in the middle of a month — the case for **every** installation, since `current_period_start` is
frozen in the month in which the line was created — would rule out current spending. Swap error-for-more
for error-for-less is not repair.

⚠️ **`lib/ai/dispatcher/index.ts` imports `checkTenantBudget` into `:31` and calls it `:280`.**
Remove the reference **in the same commit**, otherwise `verify` turns red. (It was the defect
pointed out in the second drawing; is resolved here by explicit naming.) The route
`app/api/v1/cron/agent-dispatcher/route.ts:43` is already permanent no-op.

### 2.13 `lib/agent-engine/db/repository.ts` e `lib/ai/agent-inbox-copy.ts`

`budget_warning` in the union `InboxKind` (`repository.ts:25-56`) and in `KIND_LABEL`, **in the same
change** than the database CHECK. `KIND_LABEL` is `satisfies Record<InboxKind, string>`, so
kind without label is a build error; and `tests/invariants/vocabulario-banco-x-typescript.test.ts`
charges equality against real Postgres. `repository.ts:44-47`'s own comment warns
that the list was already three values behind the database without anything missing.

Label: `budget_warning: 'O gasto de IA passou do aviso que você definiu'` — says what
**happened**, not that something stopped (deliberate contrast with
`budget_exceeded: 'O orçamento de IA foi atingido'`). Severity `warn`, not `critical`.

### 2.14 Platform Panels

`app/api/v1/admin/tenants/[id]/health/route.ts`: **delete comment from `:184`** —
``// `monthly_budget_cents` → `monthly_limit_cents`: mesmo dado, nome real.`` It is false since
that `assertBudget` exists (opposing sources, defaults and effects) and is the **only text of the
repository that states this problem does not exist**. The gate does not read comments; nothing the
would disapprove. After this change `monthly_budget_cents` stops being a concept: the
comment leaves, is not corrected. `:185`/`:236` are now considered `enforcement_mode`.

`app/api/v1/admin/dashboard/kpis/route.ts`: o alerta de `:207-225` pula `modo === 'off'`
(alerting the operator about a ceiling that is not applied is noise), and sorting by `updated_at`
(`:154-157`) is no longer used as a signal for budget activity — `updated_at` is
rewritten by the consumption trigger every `llm_calls` and every backfill, so it's the stamp
of the last AI call. **And the lying KPI is fixed**: `admin.rpc("fn_admin_ai_budget_warning_count")`
(`:93-96`) calls a function that **does not exist** (grep global: 1 hit, the call itself); the
`error` is discarded, `data` comes `null`, `typeof null === "object"` falls into fallback
(`:98-102`) that counts `ai_budgets` with `.gte("current_month_consumed_cents", 0)` — filter
always true, because the column is `numeric NOT NULL DEFAULT 0` (`baseline.sql:1056`). THE
card renders **total organizations** under the subheading "tenants with usage ≥80%"
(`components/admin/dashboard/KPICards.tsx:81-87`). It becomes a real count, in-line, without RPC.

### 2.15 `scripts/smoke-llm.ts`

Stop writing `'0'` to `settings.llm.monthly_budget_cents` (`:166-169` — field that stops
exists in the resolver) and starts to set `ai_budgets` (`enforcement_mode='bloquear'`,
`enforcement_effective_at=now()`, `monthly_limit_cents=100`) to prove blocking. **And
restores the state at the end** — today the script does not revert, so a smoke run by mistake
leaves the org permanently locked. It's the same defect family that this feature fixes.

### 2.16 `lib/database.types.ts`

Regenerate (two new columns in `ai_budgets`). Without this, the `typecheck` of the mandatory check
`verify` reprova.

---

## 3. MIGRATION

### 3.1 Number: **0159**

Measured at this HEAD: `ls supabase/migrations/` contains `20260814140000_0158_logo_no_storage.sql`
as maximum.

⚠️ **Refer to the opening of the PR.** There is already a collision in flight: the number `0155` is used
twice between the ends (our `0155_marca_da_instalacao_no_banco` and a
`20260814010000_0155_a_mensagem_que_responde_outra.sql` in `refs/remotes/jmpo/main`). There is
external contribution numbering in parallel. And **don't measure by `git log --all --name-only`** —
merge commit does not list files without `--diff-merges`, and this way misses by 3; the measurement
valid is `git ls-tree` at the ends.

File: `supabase/migrations/20260814210000_0159_o_teto_que_vincula.sql`.

### 3.2 SQL, in mandatory order

The order is the design. **Data before constraint** (doctrine item 8), and — the lesson of the defect
fatal of the third design — **DDL that enables a data before the data**.

**This plan does not rewrite `monthly_limit_cents` for any org.** There is no `drop not null`,
there is no `set ... = null`, there is no mapping of `5000`/`0`. This eliminates, by construction,
the entire family of failures that killed that drawing (the `UPDATE ... = null` running while the
column was still `NOT NULL`, aborting the entire `do $$`, swallowed by `update.sh` without
`ON_ERROR_STOP`, leaving the `enforcement_mode` column nonexistent and the new app at `42703`).
The only write to `monthly_limit_cents` is the B→A rescue, and it writes a **non-null** value
in a column `NOT NULL`.

```sql
-- ---- o teto de IA que vincula (migration 0159) ----
--
-- A tela editava `ai_budgets.monthly_limit_cents` e o enforcement lia
-- `organizations.settings.llm.monthly_budget_cents`. Quem preenchia a tela
-- acreditava estar protegido e não estava.
--
-- O teto passa a morar SÓ aqui. Ligá-lo no campo da tela, sozinho, estrangularia
-- todo mundo: o DEFAULT 5000 desta coluna torna "escolhi R$ 50" indistinguível de
-- "nunca abri a tela". A saída NÃO é adivinhar a intenção a partir do valor — é
-- tornar o valor INERTE até um admin declarar a intenção. Por isso:
--
--   * `enforcement_mode` nasce 'off' por DEFAULT do ALTER — sem UPDATE nenhum;
--   * `enforcement_effective_at` nasce null, e `null <= now()` nunca é verdadeiro;
--   * NENHUMA linha desta migration escreve `monthly_limit_cents`, EXCETO o bloco
--     RESGATE abaixo — e ele é direção B->A, preservação, nunca criação.
--
-- Vigiado por tests/unit/migracao-nao-arma-ninguem.test.ts (com controle negativo).

-- (1) DDL. Idempotente; re-aplicar é no-op. Linha existente recebe 'off' pelo
--     próprio ALTER, sem UPDATE.
alter table public.ai_budgets
  add column if not exists enforcement_mode text not null default 'off';
alter table public.ai_budgets
  add column if not exists enforcement_effective_at timestamptz;

-- (2) DADOS — RESGATE B->A. O ÚNICO bloco desta migration que escreve
--     'bloquear', e ele preserva o comportamento de HOJE para a única população
--     que hoje pode ser bloqueada. Sem carência: essa org JÁ está capada nesse
--     número, e dar 72h de folga AFROUXARIA o que ela apertou de propósito.
--
--     Garante a linha antes, porque nenhum trigger de `organizations` semeia
--     `ai_budgets` — sem isto, uma org com teto vigente e sem linha perderia o
--     bloqueio quando a chave jsonb saísse em (3).
insert into public.ai_budgets (organization_id)
select o.id from public.organizations o
 where jsonb_typeof(o.settings->'llm'->'monthly_budget_cents') = 'number'
   and (o.settings->'llm'->>'monthly_budget_cents')::numeric >= 100
on conflict (organization_id) do nothing;

update public.ai_budgets b
   set monthly_limit_cents      = (o.settings->'llm'->>'monthly_budget_cents')::numeric::integer,
       enforcement_mode         = 'bloquear',
       enforcement_effective_at = now(),
       updated_at               = now()
  from public.organizations o
 where o.id = b.organization_id
   and jsonb_typeof(o.settings->'llm'->'monthly_budget_cents') = 'number'
   and (o.settings->'llm'->>'monthly_budget_cents')::numeric >= 100;
-- `jsonb_typeof = 'number'` e não `is not null`: o jsonb `'null'` e um valor com
-- forma errada (string) precisam cair fora — o `::numeric` de uma string levantaria
-- 22P02 dentro do `update.sh` de um clone, e a doutrina proíbe migration que quebra.
-- Espelha exatamente o `.catch(null)` do Zod em credentials.ts:102: string ali JÁ é
-- `null` (ilimitado) hoje, então não resgatar é preservar.
-- `>= 100` deixa fora o `0` (artefato de scripts/smoke-llm.ts:168, que grava '0' e
-- NÃO restaura) e o implausível. Um `0` ali bloqueia 100% das chamadas com gasto
-- zero; trazê-lo DESARMADO conserta, e é a única vez que esta migration muda
-- comportamento — na direção que AFROUXA.

-- (3) A duplicata some, para não haver duas verdades. Uma instrução, sem
--     read-modify-write de aplicação (o padrão que a 0157 curou depois de medir
--     perda real de chave irmã em organizations.settings).
update public.organizations
   set settings = jsonb_set(settings, '{llm}', (settings->'llm') - 'monthly_budget_cents')
 where jsonb_typeof(settings->'llm') = 'object'
   and settings->'llm' ? 'monthly_budget_cents';
-- Idempotência: a segunda passada casa 0 linhas (a chave já saiu), o que também
-- torna (2) idempotente sem precisar de guarda de catálogo.

-- (4) SANEAMENTO. `is_throttled` só teve escritor no cron morto; qualquer `true`
--     é estado preso. `is_disabled` NÃO é tocado: significaria "um admin
--     desligou", e limpá-lo religaria IA que alguém desligou de propósito.
update public.ai_budgets set is_throttled = false where is_throttled;

-- (5) CONSTRAINT — depois dos dados, sempre (doutrina item 8). O `update.sh` roda
--     SEM ON_ERROR_STOP e engoliria um 23514, deixando a coluna sem validação em
--     silêncio.
alter table public.ai_budgets
  drop constraint if exists ai_budgets_enforcement_mode_check;
alter table public.ai_budgets
  add constraint ai_budgets_enforcement_mode_check
  check (enforcement_mode in ('off','avisar','bloquear'));

alter table public.ai_budgets
  drop constraint if exists ai_budgets_bloquear_precisa_de_teto;
alter table public.ai_budgets
  add constraint ai_budgets_bloquear_precisa_de_teto
  check (enforcement_mode <> 'bloquear' or monthly_limit_cents >= 100);
-- Os dados já satisfazem: 'bloquear' só foi escrito onde o jsonb era >= 100.

-- (6) INFORMAÇÃO, nunca alarme. Item `info` para as orgs cujo `is_disabled` foi
--     posto à mão (hipótese: conjunto vazio) — a flag para de agir quando o guard
--     de workers/ai-response-worker.ts:408-413 é repontado.
insert into public.agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
select b.organization_id, 'budget_warning', 'info',
       'A pausa antiga de IA por gasto foi desligada',
       'Esta organização estava marcada como desabilitada por gasto num mecanismo '
       'que nunca teve como ser reativado. Para voltar a parar a IA no limite, use '
       'Uso de IA › Orçamento e escolha "Parar a IA ao chegar no limite".',
       'ai_budget', b.organization_id
  from public.ai_budgets b
 where b.is_disabled
   and not exists (
     select 1 from public.agent_inbox_items i
      where i.organization_id = b.organization_id
        and i.kind = 'budget_warning' and i.status = 'open'
   );
```

### 3.3 The expense function — **just one ruler**

```sql
create or replace function public.fn_gasto_de_ia_do_mes(p_org uuid)
returns numeric
  language sql stable security invoker
  set search_path to 'public','pg_temp'
as $$
  select coalesce(sum(cost_cents), 0)::numeric
    from public.llm_calls
   where organization_id = p_org
     and created_at >= date_trunc('month', now());
$$;

revoke execute on function public.fn_gasto_de_ia_do_mes(uuid) from public, anon;
revoke execute on function public.fn_gasto_de_ia_do_mes(uuid) from authenticated;
grant  execute on function public.fn_gasto_de_ia_do_mes(uuid) to service_role;
```

**`security invoker`, not `definer`**: it receives the org by argument and does not filter by
member — a define reachable by `authenticated` would be cross-tenant read. Who calls her
already has the `orgId` from a trusted source (the `pg.Pool` of the engine, owner; and the admin client via
PostgREST as `service_role`).

**Non-obvious consequence, which is why the three revokes are mandatory:** the block
`VARREDURA anon` of the baseline (line `11986`) goes through **only `p.prosecdef`** — it **does not heal
invoker function**. It depends entirely on the revokes themselves. There are two distinct origins
from `EXECUTE` (item 9 of CLAUDE.md): the grant from Postgres to `PUBLIC` at creation, and the grant
direct to `anon` of `ALTER DEFAULT PRIVILEGES ... GRANT ALL ON FUNCTIONS TO anon` of the body of
dump. `revoke from public` does not remove the second one; `revoke from anon` does not remove the first one.

**It is the ONLY definition of product expense.** The gate calls it within `SQL_ORCAMENTO`;
`getBudgetStatus` calls it by RPC; the admin panels call it. There is no inline query
`sum(cost_cents)` nowhere — watched by
`tests/unit/orcamento-uma-regua-de-gasto.test.ts`. (This corrects a contradiction in the drawing
winner, which promised "the SAME query" and then proposed an invariant calibrating **two**
queries against each other: anti-pattern 2 with test at the top, just at the number where the
protection is supported.)

### 3.4 `supabase/baseline.sql` Appendix — **three points, and the order is load-bearing**

The file is **12,281 lines** (measured) and the last label is
`-- ---- logo da marca: BUCKET e COLUNA (migration 0158) ----` on line **12205**.

1. **`fn_gasto_de_ia_do_mes` enters BEFORE line 11986**
(`-- ---- VARREDURA anon: função nova nasce exposta em quem ATUALIZA (migration 0116) ----`),
in the block mold of 0157 (`:11639-11766`), ending with `notify pgrst, 'reload schema';`.
`tests/unit/varredura-anon-e-o-ultimo-bloco.test.ts` prohibits **any** `create function`
anchored to start of line after that block, and the regex **does not distinguish** define from
invoker. It was this dance in two blocks that 0158 already had to do.
2. **The kind `budget_warning` goes INSIDE the existing list**, in the unique reconstruction of
`agent_inbox_items_kind_check` (`baseline.sql:9104-9108`) — the constraint is defined once
only, and `tests/unit/kind-check-migration-x-baseline.test.ts` requires value-for-value equality
with the last migration that rebuilds it.
3. **Everything else (3.2, items 1–6) goes at the END of the file**, after line 12205, under the
label `-- ---- o teto de IA que vincula (migration 0159) ----`, idempotent and
   self-healing — `update.sh` reapplies it **without** `ON_ERROR_STOP`.

**Why idempotence is natural here (and why this is an advantage, not luck):** o
ransom (2) is saved by removing the key in (3) — on the second pass there is no key, so
casa 0 linhas. O DDL usa `if not exists`. As constraints usam `drop if exists` + `add`. O
sanitation (4) is `where is_throttled`. Item `info` (6) has `not exists`. **No blocks
needs catalog guard**, because no block rewrites a value that the user can
have chosen later. It is the direct benefit of not touching `monthly_limit_cents` outside the
rescue — the other drawings had to invent guards (`pg_attribute.attnotnull`,
`information_schema.columns`) precisely because they rewrote the ceiling.

Checked that the order cooperates: the two backfills that create a line for the entire org
(`:8653-8662` from 0095 and `:10304-10318` from 0140) run **before** our block and do not play
`enforcement_mode` — the line they create gets `'off'` for DEFAULT.

### 3.5 `MANIFEST.md` Line

In the **Applied** table, in the dense pattern of 0157/0158, loading:

- **What:** two columns in `ai_budgets`, the rescue B→A, the sanitation of `is_throttled`, and
  `fn_gasto_de_ia_do_mes` as a single expense definition.
- **Why:** the screen promised "AI pauses when it reaches the limit" for 100% of organizations
  (`DEFAULT 5000 > 0`) and none were protected; the field he protected had no writer
  of product.
- **The non-obvious, three items that the next triage will want without re-reading the SQL:**
  (a) migration **does not arm anyone** — `enforcement_mode` is born `'off'` by `ALTER` and the only
  block that writes `'bloquear'` is the labeled rescue, direction B→A;
  (b) **no lines rewrite `monthly_limit_cents`** outside of the rescue — that's what makes the
  idempotent appendix without catalog guard, and whoever "simplifies" this reintroduces the loss
  configuration every `update.sh`;
  (c) `0` meant "no limit" on the screen and "blocks everything" in enforcement; the `>= 100` of
  rescue exists for that reason.
- That the two new CHECKs are **cross-column / domain, not vocabulary** ⇒ stay
  **out** from `PARES` into `tests/invariants/vocabulario-banco-x-typescript.test.ts` (same
  classification that the MANIFESTs of 0157 and 0158 register for their regex CHECKs).

---

## 4. THE TESTS THAT PROVE

Rule of this section: **test that does not fail under sabotage does not enter.** For each one, the
sabotage and the count of failures **predicted before** sabotaging (wrong prediction is a sign
that the test measures something else).

### 4.1 `tests/unit/orcamento-decisao.test.ts` — the first PR artifact

**Save:** the seven refusals of `decidirOrcamento`, one variable per case.

| Case | Wait |
|---|---|
| `modo:'off'`, spent 10× the ceiling | `seguir` |
| `modo:'avisar'`, spent 10× the ceiling | `avisar_e_seguir`, never `bloquear` |
| `teto: 0` | `seguir` — the inversion that today would block EVERYTHING with zero expenditure |
| `teto: 99` (below the floor) | `seguir` |
| `efetivoEm` in the future | at most `avisar_e_seguir` |
| `purpose` in `PURPOSES_ISENTOS` (3 cases) | `seguir` |
| `chave:'off'` / `chave:'avisar'` | `seguir` / demotes |
| `avisadoNesteMes:false`, spent > ceiling | `avisar_e_seguir` |
| **negative control:** the seven satisfied | `bloquear` |

**Sabotage:** remove early-return from `modo === 'off'`. **Forecast: 1 failure** (the
first case) — the others still have another condition blocking them. If you fail 0, the test does not
keep what I say; If you fail more than 1, my model of the conditions is wrong and that's what
needs to be understood before proceeding.

**Sabotage 2 (the one that matters):** exchange `teto <= 0 → seguir` for `teto < 0 → seguir`.
**Prediction: 1 failure** (`teto: 0`). This is the case that reproduces the actual defect of the product.

Today `grep -rn assertBudget tests/` returns **zero**: live enforcement never had a test,
and the two files that quote `monthly_budget_cents`
(`tests/unit/llm-calls-registra-falha.test.ts:37`,
`tests/unit/seam-respeita-o-binding.test.ts:51`) they only fix him at `null` for him **no**
get in the way. A change in semantics today goes through `verify`, `invariants`,
`build-and-size` and `e2e` green.

### 4.2 `tests/unit/orcamento-chave-de-emergencia.test.ts`

**Guard:** `normalizarChaveDeOrcamento`. `off|false|0|no|nao|não|OFF|" off "` → `'off'`;
`avisar|warn` → `'avisar'`; `on|""|undefined|"xpto"` → `'on'`. And — the case that exists for
because of `lib/env.ts:222` — **a test of the schema itself**: `AI_BUDGET_ENFORCEMENT="lixo"`
does not make `lib/env.ts` launch.

**Sabotage:** change the field to `z.enum(['on','avisar','off'])`. **Prediction: 1 failure**
(the case of schema). It's exactly the hole that the judge found in the winning design: the control lever.
emergency bringing down the entire app.

### 4.3 `tests/unit/migracao-nao-arma-ninguem.test.ts` — ARTIFACT test

`tests/unit/varredura-anon-e-o-ultimo-bloco.test.ts` template: measures the property **where it
lives, in the text**.

**Guard:** scans 0159 and the labeled block from the baseline and fails
(a) any `enforcement_mode` receiving value ≠ `'off'` **outside** block `-- (2) ... RESGATE`,
(b) any `update ... ai_budgets ... set ... monthly_limit_cents` outside that same block,
(c) any `alter column monthly_limit_cents` (the plan makes none, and a future
`drop not null` reintroduces the fault family from the third drawing).

**Vacuity guards** (otherwise the test fails to measure anything): both files exist,
are not empty, the rescue marker was found exactly once each, and the
migration and appendix texts are equivalent.

**Mandatory negative control:** inject
`update public.ai_budgets set enforcement_mode = 'bloquear';` in a **memory copy** of the
text and assert that the detector signals it. Without this, the test would turn green with a detector
quebrado.

**Sabotage:** remove scope by marker (delete rescue globally instead of by
block). **Prediction: 1 failure** — the negative control. The "real file is clean" case
would remain green, which is precisely why the negative control exists.

**It is this test that transforms "no one is strangled" from a promise into a conferrable property
by those who have never read SQL.**

### 4.4 `tests/unit/orcamento-uma-regua-de-gasto.test.ts` — ARTIFACT test

**Guard:** `lib/agent-engine/edge/llm/orcamento.ts` and `lib/ai/budget/check.ts` **do not contain**
`sum(cost_cents)`, and both reference `fn_gasto_de_ia_do_mes`. Emptiness: the files were
read and are non-empty.

**Sabotagem:** reintroduzir a query inline de `run-model-call.ts:120-125` dentro de
`SQL_ORCAMENTO`. **Forecast: 1 failure.** It's the ratchet against the anti-pattern 2 return by
"optimization".

### 4.5 `tests/unit/api-orcamento-de-ia.test.ts`

The route that writes the ceiling **has no test today**: `ls app/api/v1/ai/budget/` returns
only `route.ts`, and `grep -rln "api/v1/ai/budget" tests/ scripts/` only houses
`scripts/qa-wave-11.ts`, which no CI job invokes.

**Guard:** `viewer`/`agent`/`manager` → 403 in PATCH; `off→bloquear` → **422** (not 500, not
success); `avisar→bloquear` writes `effective_at ≈ now()+72h`; with `confirmar_imediato` records
`≈ now()`; enable with a ceiling of 50 → 422 naming the minimum; `alarm_threshold_pct: 30` → Zod 422
(**no** 500 from CHECK); loosening closes the open `budget_exceeded`/`budget_warning`; each
mutation emits the audit line.

**Sabotage:** remove the ladder check (`off→bloquear`). **Forecast: 1 failure.**
**Sabotage 2:** return Zod to `min(1).max(100)`. **Forecast: 1 failure** (the case
30 passaria a 500).

### 4.6 `tests/unit/handoff-por-orcamento.test.ts`

**Guard:** `inbound-turn` calls `performHumanHandoff` with the correct triad when capturing
`LlmBudgetExceededError` and **relaunch**; `workers/agent-worker/main.ts` routes this class to
`cancelJob`, **no** for `failJob`; and the `conversationSummary` of the handoff is a constant
(no LLM calls on budget error path).

**Sabotage:** exchange `cancelJob` back for `failJob`. **Forecast: 1 failure.**
**Sabotage 2:** swallowing the error instead of relaunching. **Forecast: 1 failure** (in the case of
relaunch) — and that's what matters, because swallowing it would exchange a visible flaw for a
silenciosa.

### 4.7 `tests/invariants/orcamento-nasce-desarmado.test.ts` — **`pnpm test:db`, Postgres real**

Mandatory technique: **extract the DO `baseline.sql` blocks by label and execute them as
text** (template `tests/invariants/orcamento-apos-backfill.test.ts`). Reimplementing would measure
my copy, and the copy would still be correct with the sabotaged baseline.

| # | Property | Sabotage that makes it red |
|---|---|---|
| to | After `install`, every org has `enforcement_mode='off'` | `default 'bloquear'` |
| b | **The day of `update.sh`:** seeds org + row at `ai_budgets` with 5000 **BEFORE** executing the block; after the block, `count(*) where enforcement_mode <> 'off'` = 0 | `default 'bloquear'`, or a loose `update ... set enforcement_mode='avisar'` |
| c | Executing the block **twice** does not change any lines (idempotency) | remove jsonb key removal in (3) — ransom would remarry |
| d | Org with `settings.llm.monthly_budget_cents = 700` → `monthly_limit_cents=700`, `modo='bloquear'`, `effective_at` non-null, key removed | remove rescue block |
| and | Org with jsonb `0` → **not** redeemed, `modo='off'`, key removed | exchange `>= 100` for `>= 0` |
| f | Org with jsonb `"700"` (string) → not rescued, and the block **does not raise 22P02** | exchange `jsonb_typeof = 'number'` for `is not null` |
| g | Org with valid jsonb and **no** line in `ai_budgets` → gains line and is rescued | remove `insert ... on conflict do nothing` |
| h | `fn_gasto_de_ia_do_mes` is not executable by `anon` nor `authenticated`; is by `service_role` | remove any of the revokes |
| i | Executing `SQL_ORCAMENTO` with item open and spent below the threshold **closes** the item | remove CTE `retrata` |
| j | Running `SQL_ORCAMENTO` with expenditure between threshold and ceiling opens **one** `budget_warning`; second run does not duplicate | remove `not exists` from CTE `avisa` |
| k | With expenses above the ceiling and **none** `budget_warning` in the month, the return brings `avisado_antes = false` | changing `created_at >= date_trunc('month', now())` to `status = 'open'` — and then closing the warning by hand would become a permanent bypass |
| l | CHECK rejects `enforcement_mode='xpto'` and rejects `'bloquear'` with a ceiling of 50 | remove either of the two CHECKs |

**Case (b) is the direct correction of the fatal defect of the third design.** His invariant
did not seed a line before running the block, so the path `install` (empty table) was left
green while the installed client path broke. Here sowing is the **first**
case instruction.

**Global prediction:** each sabotage in the table fails **exactly 1** case, except
`default 'bloquear'`, which fails **2** (a and b). If you fail less, the cases are not
independent; if it fails more, there is coupling that needs to be understood before the merge.

### 4.8 Existing tests that change state (know beforehand, don't find out from CI)

- `tests/invariants/vocabulario-banco-x-typescript.test.ts` — starts charging `budget_warning`
  on both sides. This is why `repository.ts` and `agent-inbox-copy.ts` change **in the same
  commit** than CHECK.
- `tests/unit/kind-check-migration-x-baseline.test.ts` — requires that the species list of
  migration and baseline are equal value for value.
- `tests/unit/branding.test.ts:296` — the D1 debt (template `ai-budget-alarm` in the allowlist of
  mark) **DOES NOT change**: this plan does not build email or alarm cron, so the condition
  output written in `docs/architecture/marca-propria.architecture.json:205` ("exits when the
  alarm win real cron") remains unfulfilled. I declare so that no one "shrinks" it
  by mistake — allowlist only shrinks when the condition is met.
- `tests/unit/cron-routes-scheduled.test.ts` and `tests/shell/scheduler-entrypoint.test.sh` —
  **untouched**: This plan does not create any cron routes.

---

## 5. LIVING SYSTEM CHECKLIST

Regra: response that does not **name the concrete artifact** does not count.

> **AS-BUILT (2026-08-15, close of delivery).** The answers below were from DESIGN. Five
> they changed during construction, and the list of changes comes first so that no one reads the
> old text thinking it's the disk:
>
> 1. **(2) Exit — the escort went up.** The drawing placed it around the two direct calls of
>  `runModelCall`. Wrong: shift makes other template calls BEFORE them, by helpers
>  (`classifyStage` — which runs EVERY turn — and `maybeCompact`/flush), none with try/catch.
>  With the ceiling blown, the error came up from the classifier, `performHumanHandoff` NEVER ran, and
>  the worker canceled the job with the lead in a vacuum. Escort now involves the ENTIRE SHIFT, in
>  `runAgentTurn` (`lib/agent-engine/agent/inbound-turn.ts`), which is the only point where
>  three kinds of shift pass. Guard: `tests/unit/handoff-por-orcamento.test.ts` counts the
>  call sites from `executarTurnoDoAgente` (not exported) and checks that the helpers live
>  INSIDE it — the previous version had `runModelCall(` in the text and had a blind spot
>  exactly in the defect.
> 2. **(2) Output — legacy path gained the same response.**
>  `workers/ai-response-worker.ts` calls `triggerHandoff` for the SAME reason
>  (`HANDOFF_REASON_ORCAMENTO`, now at `orcamento.ts` for both transmitters to read). And the
>  veto LEFT `buildContext`: he blocked G1 ("I want to speak to an attendant"), G4 was cool and
>  G4 stage, because `processMessageReceived` returns on the first skip. A lead that ASKED for a
>  human received silence.
> 3. **(7) Configuration — the floor holds `avisar` as well.** `avisar` with ceiling 0 was savable and
>  produced a PERMANENT and false `budget_warning` (the CTE `avisa` became `gasto >= 0`, and the
>  `retrata` required `gasto < 0`). Rejected on the server (`route.ts`), mirrored on the screen and
>  saved in `SQL_ORCAMENTO` (`and teto >= PISO`).
> 4. **(9) Loop — the grace period column is reset when disarming.** Without this, the grace period would be
>  pre-spent and the next armada would be valid immediately.
> 5. **(4/5) Screen — three texts were fake and became guard.** The period label
>  contradicted the number next to it; the reason for the blocked step promised a window of
>  time that the server does not require; and `budget_exceeded`'s body ordered the use of a button
>  called "Auto Resume" — which **doesn't exist**: the actual label, measured in
>  `components/inbox/ConversationHeader.tsx`, it is **"Return to automatic"**. Guards:
>  `tests/unit/budget-card-promessas.test.tsx` and the label contract block in
>  `tests/unit/handoff-por-orcamento.test.ts` (which READS the component label, never a
>  copy).
>
> **The live map (invariant 10) is `docs/architecture/teto-de-orcamento.architecture.json`:** 26
> nodes, 43 edges, and the card "The feedback loop" responds to invariant 7 in the four modes of
> error (blocking those who shouldn't · not blocking those who should · not knowing how to measure · installation with the
> kill switch afrouxado).

1. **Input.** The tri-state radio at `components/ai/BudgetCard.tsx` (`EditBudgetDialog`)
   → `PATCH /api/v1/ai/budget` → `ai_budgets.enforcement_mode`. Consumidor real:
   `lib/agent-engine/edge/llm/credentials.ts` (`left join`), read by `aplicarOrcamento` in
`run-model-call.ts` every LLM call.

2. **Output.** Three artifacts: `agent_inbox_items` kind `budget_warning` (new) and
`budget_exceeded` (with `ref_kind='ai_budget'`, new), rendered in
`app/app/ai/inbox/_components/AgentInboxList.tsx`; a fault line at `llm_calls`,
rendered at `/app/ai/runs` (`app/app/ai/runs/page.tsx`); and the conversation in
   `status='pending'` na fila humana, via `performHumanHandoff`.

3. **Record visible.** `api_audit_log` with `ai.budget_limit_changed`,
`ai.budget_enforcement_armed`, `ai.budget_enforcement_disarmed` (today: **zero** codes
budget in 217). More `deps.log?.warn` in `run-model-call.ts` in the verdict
`avisar_e_seguir` and `bloquear` — today `assertBudget` **doesn't even receive** `deps.log`, on the contrary
from the sister path of `:249-266`, 120 lines down in the same file.

4. **Port in navigation.** No new screen. The card lives at `/app/ai/usage`
   (`app/app/ai/usage/page.tsx`), already registered in `lib/navigation/registry.ts`; the warnings
   fall at `/app/ai/inbox`, registered at `registry.ts:304-311`. DoD 14 satisfied without
   allowlist.

5. **Anti-death.** The check runs **on the path that spends**: if the org spent, the code
   rotated. There is no cron to rot — and it is precisely because it does not have this property that
   `workers/ai-budget-checker.cron.ts` died without anyone noticing (no route, no line in the
   `docker/scheduler/entrypoint.sh`, measured empty). Second layer:
   `tests/unit/orcamento-uma-regua-de-gasto.test.ts` fails if someone recreates a second one
   expense definition.

6. **Configuration with surface.** `enforcement_mode`, `monthly_limit_cents` and
   `alarm_threshold_pct` are editable on the screen and **all three have a live consumer** after this
   change (the threshold gains the CTE `avisa` — today there is none). `action_at_100pct` **get out of
   screen** because it doesn't have one: control without effect is the defect that this plan exists so as not to
   repeat. The `AI_BUDGET_ENFORCEMENT` key appears on the card strip when loosened.

7. **Feedback loop — what changes in the system when she makes a mistake.**
   - Erred on the **hard** side (blocked someone who shouldn't have): the gate portrays itself alone in
     next call (CTE `retrata`), PATCH closes items when loosening, and
     `AI_BUDGET_ENFORCEMENT=off` + restart returns the AI without touching the database.
   - Error to the **loose** side (not blocked): appears as spent on the Usage screen, with the
     same number that decides, and is recoverable.
   - **The tip that is broken today and this plane welds:** nothing closes the `budget_exceeded`. O
     The product's only self-resolver is `lib/agent-engine/health/circuit.ts:331-335`, scoped
     by `ref_kind = HEALTH_HOLD_REF_KIND` + `ref_id`, and the current insert
     (`run-model-call.ts:130-140`) **does not record `ref_kind` any**. The month turned, the AI returned, and
     the critical alert remained lit — a false state, which is worse than absent, because whoever reads
     acts on it.

---

## 6. WHAT IS LEFT OUT, DECLARED

1. **The currency is not converted.** `cost_cents` is a cent of a **dollar** (`pricing.ts:43-49`); to
   screen starts to say **US$**. Converting would require exchange source — new external dependence
   in a self-host product, and a number that derives itself. It is the product owner’s decision; the
   honest minimum (the label says the actual unit) goes into this commit because it sets a ceiling
   against a number read 5 times wrong it is throttling by another port.
2. **Multimodal spending: the vision and transcription by the SOMAM organization model on the roof and are
   blocked by him; transcription by the service falls outside of both.** (Updated after this design: the original text said that the media worker does not
   recorded `llm_calls`, and a following version, which added vision but was not blocked.)
   worker writes one line per outgoing call, at points `visao_de_imagem` and
   `transcricao_de_audio`. The view (photo and each video frame) is charged according to the cost table
   prices and enter `fn_gasto_de_ia_do_mes`. It calls the provider outside `runModelCall`, but
   before the `generateText` goes through the SAME `aplicarOrcamento` of the seam — not a copy: with the
   roof reinforced and blown off, the photo doesn't come out, the refusal turns into a line `orcamento_esgotado` in
   `llm_calls`, the item `budget_exceeded` opens in the Center and the message receives the media marker
   unread. Transcription depends on the step of the ladder (`lib/messaging/media/escada-de-transcricao.ts`)
who made it, recorded at `llm_calls.origem_da_escolha`. Step 3 (`modelo_da_organizacao`)
   is the conversation model called by `generateText`, charged by TOKEN: writes tokens and
   `costCents`, adds up to the expense and passes through the SAME gate as the vision — and, with no price on the table,
   The measurement incomplete warning lights up like any LLM. Steps 1 and 2 (the service
   `/v1/audio/transcriptions`) do not pass through the gate nor add up, for three reasons written in the
   worker: their cost is `null` (the service has its own price, which the system does not know, and the
   call does not read tokens back), so it would never enter the sum that the ceiling compares; step 1
   it may be the service of the installation itself, which is not spent by the organization; and it's with the conversation
   in the human queue — the effect of the blockade — the transcribed audio is more useful to those who serve.
   For the same reason, it's only them that `getBudgetStatus` takes away from the unknown price warning.
   To check the source: `grep -n "aplicarOrcamento\|barradoPeloTeto" workers/media-derive-worker.ts`.
   The new sum arrives as a **warning step** before blocking, because condition 7 protects.
3. **Model without price does not consume ceiling.** `pricing.ts:14-19,34-37` house per prefix against
   three Claude keys and returns `null` out of them (the docstring says this in all letters).
   Id OpenRouter is prefixed by vendor (`anthropic/claude-…`, format documented in
   `lib/ai/cost.ts:68-73`) and **doesn't** match `startsWith('claude-')`. **HYPOTHESIS**, not measured in
   banco: in an OpenRouter installation — which the installer offers as the first option — the
   counter stays at zero and an armed roof never fires. **Open** failure, right direction, but
   it's the difference between "the ceiling is valid" and "the ceiling is valid for those who use Claude with a naked id". The fix
   the path is ready: `ai_models` already prices the 8 models from the 4 providers and the engine does not
   consultation. **It is an honest prerequisite for the value of the feature, not detail** — item itself, and the
   card should say it when the provider is not Anthropic native.
4. **`action_at_100pct` leaves the screen and the column remains.** Visible removal of a control that
   never did anything, stated in the release note.
5. **There is no platform ceiling.** No admin surface writes any of the fields, and the
   `platform_max_per_tenant` from the PRD (`docs/prd/05-prd-ai-rag-handoff.md:156`) never went to the
   schema. In a self-host with a reseller, whoever pays the provider's bill has no brakes on the
   tenant. Own item — and cheaper now, because there's a `enforcement_mode` where
   hang.
6. **No email and no alarm cron.** The warning lives in the Central. Branded D1 Debt
   remains with the exit condition intact.
7. **`is_disabled` placed on hand stops acting** (2.11), with item `info` warning. Hypothesis:
   empty set; no living writer has ever run.

### What this plan SACRIFICES, and why I accept it

**No one is protected on the day of the upgrade — including those who entered a ceiling on purpose.**
It is the greatest sacrifice and it is deliberate. The person who entered US$200 believing the phrase *"a
AI pauses when it reaches the limit"* continues without protection until you open the screen and choose. **I refuse
automatically arm her** because I can't distinguish her from whoever inherited the `DEFAULT 5000`, and
the cost of error is asymmetrical in orders of magnitude: making mistakes costs the provider money,
is visible on the Usage screen and is recoverable; making a hard mistake kills the WhatsApp of a business on a VPS
where there is no one to call, and the discovery comes from his client. Actual mitigations: the card,
in the `off` state, it says in large letters that the protection was never turned on, with control at a
click; the amount she entered is **preserved**, so the phrase "you set $200" is
honest; and the audit comes into existence, so that the question never needs to be asked again.
guessed.

**Every ambiguous condition in this plan resolves to "does not block"** — and each one has a case of
test with that name, so the next person who "simplifies" the gate sees red.

---

## 7. WHAT IS PROVED LOCALLY × WHAT IS ONLY PROVED WITH BANK/CI

**Locally, without Docker** (`pnpm typecheck`, `pnpm lint`, `pnpm test:unit`):

- 4.1, 4.2, 4.3, 4.4, 4.5, 4.6 — the six unitary suites, including the two test suites
artifact that measure SQL **as text**. It is deliberate that the central property ("the
migration doesn't arm anyone") is verifiable without a database: it is a property of the file.
- `pnpm lint:channels` and `pnpm test:shell` — reminder that **`verify` has five steps** and
`pnpm lint` alone does not include them. `test:shell` is the only gate that exercises the kit; this
plan does not change `Dockerfile`, compose nor `install.sh`, but the new variable in
`.env.example`/`.env.hostgator.example` passes by.

**Only with real Postgres** (`pnpm test:db`, CI job `invariants`):

- 4.7 integer — the 12 properties, including **(b), the day of `update.sh`**, and **(h)**, the
role privileges.
- The `baseline.sql` application on `pgvector/pgvector:pg17` in **install** mode
(`ON_ERROR_STOP=1`) and **update** (re-apply, without the flag) — both must pass.

**Only with complete CI:**

- `build-and-size` (`pnpm build`), `e2e` (45 of 46 specs), `imagens-ok`.
- ⚠️ Recheck the list of mandatory checks in the source before citing any number —
  `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'`.
This list has already rotted three times on `CLAUDE.md`.

**DECLARED CHECK GAP, unresolved:** this machine's Docker does not go up, so
**no SQL of this plan was executed** and no invariants were run. `pnpm gov:verify`
**doesn't** cover `test:db` nor `test:e2e` (`docs/harness-audit.md`) — green there is not proof for
a schema change. Whoever implements **needs** to run `pnpm test:db` locally before
open the PR; is the only path that exercises the `baseline.sql` that the self-hoster actually
aplica.

**What remains UNMEASURED, and what each number would decide:**

1. How many organizations have non-zero `organizations.settings.llm.monthly_budget_cents` — that's the
exact population size of rescue B→A. The only writer in the repository is
`scripts/smoke-llm.ts:168`, a dev smoke, which **suggests** zero; suggesting is not measuring, and
the field is free jsonb, editable by any privileged access to the database.
   `select count(*) from organizations where jsonb_typeof(settings->'llm'->'monthly_budget_cents') = 'number'`
responds in a second. Run it against the VPS installation bench — the product is self-host,
and that's where he operates.
2. How many are there `monthly_limit_cents <> 5000` — measures how many people will read "you
defined X, but was never applied."
3. How many orgs are in the cutout that reaches `ai-response-worker.ts:408-413`'s guard
(active agent, **without** `published_version_id`, **with** `active_kb_version_id`) — scales
the effect of repointing it.
4. If any caller from the guardrails (`guardrails/jailbreak/classifier.ts:107`,
`guardrails/promise/semantic.ts:106`) treats the exception as "no veto". The exemption from
`purpose` kills the question before it matters, but it remains unanswered.

None of these numbers change the **direction** of the plan — the `default 'off'` barrier is worth whatever
whatever the distribution. They change the **deploy day expectation**, and (1) in particular
must be measured before the merge: if the rescue population is non-empty, that block stops
be a theoretical precaution and become the most delicate part of the commit.

---

## Appendix: measured corrections to previous drawings

- **`docs/design/onda-7-alarme-de-orcamento.md:100`** states that `processMessageReceived` is only
imported by tests and concludes "no production callers". **False** — the chain via
`event-log-drain` is continuous (2.11). The outcome of c.1 survives; the reason is not.
- **c.3 (`limit_set_at`)** is replaced. In addition to being a proxy inferred from the payload shape, the
proposed rule does not work as written: `EditBudgetDialog.onSubmit` sends the **three**
fields unconditionally (`BudgetCard.tsx:153-158`), then change only the alert percentage
stamped “deliberate ceiling”. `enforcement_mode` is **stated** intent, not inferred.
- **c.8.2** ("badge without living producer", declared out of scope) is **central**, not peripheral:
is the state that the owner consults exactly when the agent stopped, and today he remains silent
  while the gate refuses.
