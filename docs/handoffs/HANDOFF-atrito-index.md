# HANDOFF — Friction Index (spec 17)

> **Read this file at the beginning of any session that continues this work.**
> Feed it with each advance: what was done, what was **proven** (with evidence
> observed), bug found, and what remained pending. No progress without proof
> enter here.

| | |
|---|---|
| **Branch** | `feat/indice-de-atrito` (stacked on top of `docs/doutrina-sistema-vivo-manual`) |
| **Spec** | [`docs/specs/17-spec-atrito-index.md`](../specs/17-spec-indice-de-atrito.md) |
| **Doctrine** | [`docs/doctrine/living-system/03-purpose-measurement.md`](../doctrine/sistema-vivo/03-medida-do-proposito.md) |
| **Phase** | 4 of 4 — ALL tested, including on screen |
| **Database gate** | `pnpm test:db` **green**: 73 files · 503 passed · 1 skipped · `install ok` + `update ok` |
| **E2E** | **20 passed / 0 failed** in the 8 CI part 1 specs that touch this work (includes `inbox-scope`, `risk-radar`, `queue-assign`, `rbac-roles`) |
| **Updated** | 2026-08-07 |

> ⚠️ **If `test:db` fails ~10 tests, measure TIME before investigating.**
> I ran the same commit twice: with the machine saturated (Docker just restarted
> + Supabase location in the air) gave **10 failure in 2632s**; with the machine free
> (`npx supabase stop`), **0 failed in 136s** — 20× faster. Nine out of ten
> failures were `Test timed out in 30000ms`, and victims were drawn randomly
> (`webhooks-inbound`, `automation-*`, `event-log-drain`, `rls-isolation`).
> They even included the **positive control** of RLS isolation, which gives all the
> appearance of a serious tenancy defect — and it wasn't.

> ⚠️ **Rebuild the local e2e environment — the recipe, and the three pitfalls.**
> The path is that of `.github/workflows/e2e.yml`, not pure `npx supabase start`
> (the `migrations/` chain **does not apply successfully** to a new database):
>
> ```bash
> mv supabase/migrations /tmp/mig-off && mkdir -p supabase/migrations
> npx supabase start --ignore-health-check     # o container de storage não fica healthy
> rmdir supabase/migrations && mv /tmp/mig-off supabase/migrations
> # extensões (o baseline USA os tipos e não os cria), depois o baseline, depois:
> npx tsx scripts/seed-e2e-credentials.ts
> npx tsx scripts/seed-e2e-escalation.ts
> npx tsx --env-file=.env.local scripts/seed-e2e-capabilities-missing.ts
> npx tsx scripts/seed-e2e-followup-agent.ts
> npx tsx scripts/seed-e2e-queue.ts            # NÃO está na lista do CI, e o
>                                              # queue-assign.spec exige
> ```
>
> 1. **`seed-e2e-escalacao.ts` reads `.env.local` on its own.** If it
>  points to the cloud, the seed writes fixture to the REMOTE database. Point the
>  `.env.local` to `127.0.0.1:54321` before — and check that no lines
>  **uncommented** still has `supabase.co`.
> 2. **Running `seed-e2e-credentials.ts` twice desynchronizes TOTP:** o
>  file has one secret and `auth.mfa_factors` another, and the
>  `rbac-roles.spec` MFA fails looking like authentication bug. Fix:
>  copy `select secret from auth.mfa_factors` to `.e2e-creds.json`.
> 3. **`npx playwright install chromium`** — the config uses `chrome-headless-shell`,
>  a different binary than the probes `chromium.launch()` uses. Without it, the
>  9 specs all fail with "Executable doesn't exist", which doesn't look like
>  browser problem at first glance.
>
> Two faults that appeared and disappeared during repetition (`inbox-scope` deep-link and
> `queue-assign`) were **flaky**, not regression: passed the second run with
> the same binary and the same commit.

---

## Why does this work exist

O sistema media `won`, `lost`, `conversations_handled`, `avg_first_response_seconds`
— activity and conversion. The stated purpose is **"lowest possible friction for
two sides"** and there was no number.

Concrete, not hypothetical consequence: **an agent who insists six times converts
more and the relationship burns — and in current panels it appears as the best in the
organization.** `agent_cases.followup_attempts` was already counting on the insistence and none
screen read the column.

---

## Current status

### ✅ Done and PROVEN

| Ask | Archive | Observed evidence |
|---|---|---|
| Migration 0133 | `supabase/migrations/20260806190000_0133_fn_atrito_metrics.sql` | `pnpm test:db` green — baseline applied in **install** and **update** |
| Baseline Appendix | `supabase/baseline.sql` (end of file) | ditto — this is what the self-hoster applies |
| Line in MANIFEST | `supabase/migrations/MANIFEST.md` | — |
| Pair module | `lib/metrics/atrito.ts` | 26 green unit tests |
| Unit test (rule 3.3 gate) | `tests/unit/atrito-pair-eficiencia-damage.test.ts` | 26/26 · **2 confirmed sabotages** |
| Database invariant | `tests/invariants/atrito-metrics.test.ts` | 11/11 against real Postgres · **1 confirmed sabotage** |
| Route | `app/api/v1/metrics/atrito/route.ts` | **`REDE 200`** at Playwright, with real session |
| Hook | `hooks/metrics/useAtritoMetrics.ts` | ditto — the panel consumes it |
| Panel | `app/app/metrics/_components/AtritoPanel.tsx` | **✅ PROVEN ON SCREEN** — real login, 4 pairs measured by `getBoundingClientRect`, zero console errors |

### Screen test — how it was done (2026-08-06)

Ambiente: **Supabase local** (`127.0.0.1:54321`), `next build` + `next start` at
port 3100, real login with `e2e-manager@deskcomm.test` via Playwright.

> ⚠️ **`.env.local` from the repo points to the PRODUCTION CLOUD**
> (`rrydmwnporysaiysiztn.supabase.co`). The app was uploaded with the Supabase vars
> overwritten in `process.env` (Next gives them precedence), and this was
> **measured, not assumed**: `/login`'s HTML only references `127.0.0.1:54321`,
> no occurrence of `*.supabase.co`.

Scenario seeded in the test org (5 demands closed, one with 6 returns, 12
AI submissions / 8 humans via the system / 3 via cell phone, 2 vetoes, 1 unsubscribe).

Measured on screen: 4 pairs · `custoNoMesmoCard: true` in all · `antesDoFunil: true`
· zero console errors · no horizontal scrolling at 1280px.

### Faults MY found in the screen test — and corrected

The screen worked. The question “is it truly good?” found four things:

| # | Defect | Why it mattered | Correction |
|---|---|---|---|
| 1 | **The signal that motivated the spec did not appear.** The function calculated `insistencia_max` (=6) and the panel only published the average (2.0) | On a basis of 40 demands, six returns from a single client add up to the average — this is exactly the case that the spec exists to report. Measuring the damage and hiding it in the view is the same defect, one floor higher | "Worst case insistence" damage next to average + test that requires both together and in that order |
| 2 | Subtitle of the page lied: "pipeline and performance per attendant" | The page changed its content and the text did not (invariant 5) | "Friction, pipeline and performance..." — `grep` at `tests/` before tinkering, no test depended |
| 3 | `—` caption appeared even without any `—` on the screen | Noise competes with what matters (invariant 5) | Conditional caption |
| 4 | Median and p90 identical (35min/35min) without explanation | Two equal numbers side by side are read as bug | Conditional note: "Same as the median: there are few measured waits…" |

Failed on screen after fix: `valorPiorCaso: "6"` visible ·
`legendaTravessaoPresente: false` · `notaBasePequena: true` · corrected subtitle.

### ⚠️ Pending

1. **`lib/database.types.ts` not regenerated.** The new RPC is not typed. Measured
   in this session: **typecheck does NOT watch RPC name** (`s.rpc("fn_que_nao_existe")`
   passes `tsc --noEmit` without error), so this doesn't break the build — but it leaves the
   outdated contract.
2. **Phase 2 Ruler Decisions** (spec §5): "first response" definition
   useful", abandonment window per channel, and the definitive denominator.
3. **Spec 17 §7 (Living System Checklist): "did I update the map?" remains pending** —
   `docs/architecture/*.json` does not reflect the new part.

---

## Phase 2 — abandonment and the ruler (2026-08-06)

### What came in

| Ask | Observed evidence |
|---|---|
| Migration **0134** — `fn_atrito_metrics` gets `p_abandono_horas` (default 72) + `abandonos` + `conversas_com_fala_nossa` | `test:db` green; control confirms **a single function** of 4 args (the `drop` of 3 worked) |
| Damage "Conversations that died in silence (after Nh)" in the pair Conversion | 35 units · 15 invariants |
| `lerAbandonoHoras` — defensive reading of free jsonb | 4 tests; **sabotage 1/1** |
| `PATCH /api/v1/metrics/atrito` — change the ruler (manager+) | **PATCH 200 on screen**, with effect on number |
| Ruler control in panel header | **actually clicked** on Playwright |
| Audit `metrics.atrito_regua_changed` | linha confirmada em `api_audit_log` |

### The proof that counts — the complete cycle, clicking

```
ANTES:  régua 72h  → abandono 50.0%
        [digitou 120 no campo, clicou em Salvar]
        REDE PATCH 200 → REDE GET 200
DEPOIS: régua 120h → abandono 40.0%   (rótulo do dano acompanhou: "após 120h")
```

Writing was proven **by the effect on the number**, not by a "saved" message —
which is exactly how `organizations`'s known bug tricks
(session client matches 0 lines and PostgREST returns success).

Independently confirmed in the database: `settings->'atrito'` =
`{"abandono_horas": 120}`; audit gravado; e o merge preservou `llm`, `routing`,
`visibility_mode` and `canonical_conversation_tags` — nothing was overwritten.

### Defects found and corrected at this stage

| # | Defect | How it appeared | Correction |
|---|---|---|---|
| 1 | `Number(true) === 1` — a `true` in the jsonb would turn into "abandonment after 1h" and the panel would report mass abandonment, looking like data | **Test I wrote myself failed** before any screen test | `typeof` before `Number()`; sabotage confirms 1/1 |
| 2 | The `as unknown as AtritoRaw` of the route hid a `escopo` without `abandono_horas` — the screen would say "after undefined h" | Review of the cast itself | Explicit field in fallback |
| 3 | The scale control was in the FOOTER, three cards away from the number it governs | Screen proof | Moved to section header |
| 4 | 0134 (so `0117`) no line in MANIFEST | **Gate `manifest-x-migrations` failed** | Line added |

### Design decision — why the ruler did NOT go to `channel_knobs`

Spec §5.2 proposed `channel_knobs`. By opening the existing surface
(`AntiBanSheet`), it's called **"Send Protection"** and it's about anti-ban:
throttle, time window, warm-up. The abandonment window is not protection from
shipping — is **measuring ruler**. Putting it there would be the right piece in the wrong place,
and the operator would look for it where it is not.

Went to `organizations.settings->'atrito'`, displayed and editable **next to
number it governs** — which satisfies invariant 6 (see + change + fail
visible) and rule 4 of chap. 3.4 at the same time.

### 🐛 Second PRE-EXISTING find

`tests/unit/ai-response-worker-model-routing.test.ts > "o defeito, explicitado:
model como STRING nem emite requisição"` **fails on `main`**, measured with
a control: `git checkout main` + run the test without any code from this branch →
`1 failed | 2 passed`. My diff doesn't play `workers/ai-response-worker.ts`.
It deserves its own issue.


---

## Phase 3 — repetition and quiet waiting (2026-08-06)

| Ask | Proof |
|---|---|
| Migration **0135** — `fn_atrito_jaccard` + `p_repeticao_min` + `p_espera_horas` | `test:db` install+update; **single function**, 6 args |
| "Questions that the person had to repeat" | screen: **27.3%**, labeled as FLOOR |
| "Waiting without any response for more than 4 hours" | screen: **6.5%** |
| Detector coverage | 5 new invariants (20 in total) · 40 units |

### The technical decision, and the measurement that produced it

Spec §5.1 proposed embedding. **Two measurements killed this idea:**

1. `lib/ai/embed.ts` depends on `AI_GATEWAY_API_KEY`/OpenAI — env **optional**.
   In a self-host without a key, the metric would be ZERO **in silence**, and zero there
   reads as "the customer never had to repeat it". Unflattering in the worst way.
2. `baseline.sql` creates **only `pgcrypto`** — `pg_trgm` is not guaranteed on who
   it only applies the baseline, which is what the self-host kit does.

Solution: **Jaccard of tokens in native SQL**. No extension, no key, no cost
by message — the same technique that spinning gate already uses in this repo.

### Threshold was CALIBRATED, not kicked

Battery of 15 pairs PT-BR in three classes:

| threshold | asked questions | false positives |
|---|---|---|
| 0.5 | 6/7 | **3** |
| 0.6 *(my initial guess)* | 5/7 | **2** |
| **0.7** | **3/7** | **0** ← chosen |
| 0.8 | 2/7 | 0 |

**Tracks overlap:** asks 0.33–0.80, different-question-about-
same-theme 0.17–0.67 ("Saturday hours" × "Sundays" = 0.67). **No
there is a threshold that separates the two classes with pure Jaccard.**

0.7 is where the false positive resets to zero. Cost asymmetry justifies: false
positive would lead someone to "fix" an agent who is right; false negative
just subaccount. That's why the number is published as **FLOOR** and the screen labels it
thus, with visible limitation ("escapes this measure").

Validated with real data: 3 questions detected, **zero false positives** —
the planted one (0.83) and two literally identical messages (1.00).

### Declared Phase 4 debt

Reformulation with other vocabulary ("what is the deadline" → "how long does it take") measures
**0.00** and escapes. When there is embedding without optional env, this layer becomes the
cheap filter from the front and vector decides the rest. An invariant keeps this
threshold so that no one "fixes" the number by lowering the threshold without recalibrating.

---

## Phase 4 — demand as an entity, and the definitive denominator (2026-08-06)

This phase is not "another metric": it drags **chapter 5 of the doctrine**.

### 0119 — the entity

The purpose is to resolve demands, and the unity of purpose did not exist. Measured:
`agent_cases` had 7 lines and **zero with `lead_id`** — this is a case of CLIMBING
(only comes from handoff, 1:1 with conversation, doesn't know the business).

`demandas` + `demanda_conversas` (N:N). Owner never empty; next step is
**field**, not derivation; enumerated outcome including `encerrada_pelo_cliente`
and `expirada_sem_resposta`. Step 1 of the chapter. 5 §5.6: **creates next door, nothing is
removed**. Step 2: derive the past by **written rule** (R1 cases, R2
caseless conversations), never by heuristics.

Provado: 12 derived demands (7 case, 5 conversation), 12 N:N links.
Idempotent — tested with `drop`+reapply AND reapplication to a populated database.

### 0120 — the denominator

The index stops counting on cases (6) and starts counting on demands (5).
The numbers change and **it is not regression**: before the difficult slice was measured, now the
all. An index that only looks at escalated cases overestimates the average friction.

Insistence, human touch and rework continue to come from `agent_cases` for
pointer `demandas.agent_case_id`, and the payload declares `demandas_com_caso` as
their OWN denominator — measuring insistence on the total would dilute the signal in the
exact place where spec 17 was born.

### The biggest gain was not the denominator

**Invariant 4 of the doctrine became NUMBER.** "No demand without a neighbor
step" was verifiable in theory since it was written; now it is measured on screen:
`demandas_sem_proximo_passo` = **7 of 7 open** in the reference database. Before
from 0119 this was not even countable.

### Gate that worked

When changing the denominator, **4 invariants broke instantly** — the fixture created
cases and the function began to count demands. It wasn't an accident: it was the gate
detectando a troca. Fixture atualizada, 20/20.

### Proved on screen

Measured text on the panel, with real login:

```
Base: 5 demandas encerradas nos últimos 30 dias, e 7 ainda abertas.
   → a ressalva "entre as que passaram por atendimento humano" SAIU

Demandas abertas sem próximo passo
De 7 abertas agora. Cada uma é alguém esperando sem que nada
esteja marcado para acontecer.
   → o invariante 4 da doutrina, na tela, como número
```

Zero console errors. Phases 1–3 metrics remain intact
(asking 27.3% as floor, waiting silently 6.5%, abandonment, worst case).

### ⚠️ PENDING at this stage — resolved later, see below

- ~~**Step 3 of chap. 5**: create demand at the actual entry point.~~ **DONE** at
migration 0138 (commit `a1efbf17`) — trigger `fn_demanda_abre_no_inbound`.
- ~~**Step 4 of chap. 5**: migrate consumers.~~ **Risk Radar** (screen) and
**AI capability** migrated; see the two sections of step 4 below.

---

## Case 5 — investigation completed (2026-08-06)

**Symptom:** sabotaging the `direction` trigger guard did not fail case 5,
even though the incorrect behavior was real (measured in the database: with zero
open requests, an outbound message would create a request, 0 → 1).

**Root cause — and it was not the test:** migration block 0138 was inserted
**four times** at `baseline.sql`. My update script used
`str.replace(marca, ...)` **without `count=1`**, and the chosen brand
(`notify pgrst, 'reload schema';`) appears 4× in the file. Sabotage edited the
first copy; the next three `create or replace` restored the function.

**Measured delimitation:** only the two objects from 0121 were duplicates.
`fn_atrito_metrics`, `fn_atrito_jaccard`, `demandas`, `demanda_conversas` e as
policies were 1× — previous blocks were inserted by index, not by
marca repetida.

**An error in the repair itself:** the first attempt also cut 3
legitimate occurrences of `notify pgrst`. I got it when measuring against the commit
previous (`git show cda9bedd` already had 4) and redid it delimiting the block by
start **and** end, instead of cutting by separator.

**Final proof:** with a single definition, removing the guard fails with
`expected 3 to be 2`. Prediction of 1 failure, result 1.

**Lesson, recorded in the invariant header:** green test under sabotage can
report the **duplicate artifact**, not the weak test. Before rewriting the
assertion, count how many times the sabotaged object exists.

---

## Step 4 of chap. 5 — first migrated consumer (2026-08-07)

**Risk Radar now knows `demandas`**, and in an INCREMENTAL way
purpose: the module's lead logic is shared with the ability that AI
uses (`lib/mcp/tools/retention.ts`), and the screen and the agent have to say the same
thing about the same business. Rewriting it would risk this parity without
need; adding it doesn't risk anything.

What entered: `sem_proximo_passo` in the radar payload + section on the screen.

**Why this and not another consumer:** the friction index already publishes the
COUNT of invariant 4 ("N open demands with no next step"). Count without
place to act violates invariant 5 — every piece of data answers “so what?”. This list is
the answer.

**A bug that I would have introduced:** the Radar screen showed the empty state with
`total === 0`. With the new section, an organization with 8 demands with no next
step and no cold leads would see "Nenhuma demanda em risco" — hiding
exactly the leak that invariant 4 exists to report. The void now
requires BOTH lists to be empty.

### Proved on screen (2026-08-07)

Login real, `/app/radar`, Supabase local:

```
secao_presente:        true
titulo:                "8 demandas abertas sem próximo passo"   ← bate com o banco (8)
itens_listados:        8
primeiro_item:         "Cliente Radar E2E — aberta há 259h"
antes_dos_counts:      true    (posição: antes dos contadores de risco)
scroll_horizontal:     false
erros de console:      nenhum
```

**And the bug case was EXERCITED, not assumed.** In the first measurement there were 55
cold leads, i.e. `total > 0` — the empty state would not even be reached, and the test
would have passed without touching the defect that the correction exists to avoid.

Redone with backup and restore: `last_activity_at` of all open leads
pushed to now (cold leads → 0), keeping the 8 demands with no next
step. Result: `estado_vazio_indevido: false` — the screen showed the 8 demands
instead of "No demands at risk." Restored environment (65 lines).

---

## Step 4 of chap. 5 — AI also sees (2026-08-07)

Radar gave the list to the **human**. The other side of invariant 2 was missing
(AI↔human continuity in both directions), and it matters more here than
parece: The one who can schedule the missing return, at three in the morning, is the AI.

### The defect was invisible by construction

`crm_list_at_risk_leads` calls `carregaRadarDeRisco` and does `return radar` — or
In other words, **`sem_proximo_passo` was already traveling in the payload since yesterday**. And it didn't work
for nothing: the model only uses what `description` promises. Given that it arrives and does not
is declared is, for the agent, the exact equivalent of a field that the screen receives
and doesn't paint.

`description` now declares the field, the subfields and — which closes the loop — the
two outputs: `crm_schedule_followup` (by `contact_id`, which is what the list
brings) or `crm_close_demand`. Without naming the output, the model sees the problem and
doesn't know what to do with it.

### The find that was worth more than the task

`carregaRadarDeRisco` does **7 tenant-aware reads with service role** — and
`service role bypassa RLS, então o `.eq("organization_id", …)` é a única
defesa`. Measured in this session:

```
Sabotagem: remover o filtro de org da leitura de `demandas`
Previsão:  0 reprovações        Resultado: 0    ← o buraco
```

The test that existed was called *"does not leak business from another organization — **every
reading** filters the org of the context"* and performed **a** reading (`crm_leads`),
with the resolver returning `[]` — which made the function return early and the others
six don't even happen. The name promised more than the average assertion, and the reading
which **I myself added yesterday** came under this alibi. It's the #10 anti-pattern from
repo doctrine, introduced by me and I won't catch it for anything.

### Two layers, because one doesn't reach the other

| Layer | Where | What only she catches |
|---|---|---|
| Unitary | `tests/unit/mcp-retencao-tools.test.ts` | that the filter is **issued**, in the 7 readings |
| Code Probe | `tests/probe-radar-isolamento-orgs.ts` | that the filter **really separates**, with 2 real tenants |

The probe did not become `test:db` invariant for a measured reason:
`scripts/test-db.sh` goes up **only Postgres**, without PostgREST — `carregaRadarDeRisco`
speaks for supabase-js and doesn't run there. An invariant in SQL could only rewrite the
predicate, which is to test the test. That's why the proof calls the **function**, against the
Supabase local, with org A and org B.

### Sabotages — prediction before running

| Sabotage | Forecast | Result | |
|---|---|---|---|
| Org filter off reading `demandas` (unit) | 1 | **1** ✅ | message names the culprit table |
| Ignore PostgREST join array | 1 | **1** ✅ | the contact name would disappear from the agent list |
| `description` promises non-existent field | 1 | **1** ✅ | empty promise to the model fails |
| **The bridge includes the CATALOG description** | 1 | **1** ✅ | the most realistic: it is the error that the wrong header induces |
| Org filter out (probe, 2 orgs) | 5 | **7** ⚠️ | see below |

**The fourth diverged, and the cause is instructive.** I predicted 5, assuming a database with only my
4 records; the local database has requests from other organizations, so the leak brings
10 and also overturns the name case. Test on a dirty bench — the prediction was against it
an imagined environment.

And the divergence exposed **a weak assertion of mine**: *"A1 is the right contact"*
passed **under leak**, because `has()` in a set that leaked the entire world
is always true. Exchanged for set equality (`size === 1 && has`).
Refeito: prediction 7, result **7**, control 8/8 with exit 0.

### 🐛 Finding: `description` in the catalog is dead code

`lib/mcp/tools/catalog/*.ts` declara `description` em **51 capacidades** e o
file header says verbatim *"`description` talks to the model"*.
Measured: **no one reads this field.**

```
lib/ai/runtime/tools.ts:57      description: def.description   ← do HANDLER
lib/mcp/tools/catalog-servido.ts:58  description: handler.description  ← do HANDLER
catalogEntry(...) é usado para: rotulo, risco, apenasHumano, pacotes — nunca description
```

Anyone who edits the catalog description based on the header **doesn't change anything**
in the agent's behavior.

**A parity gate would be born red** — measured: out of 51 capacities, **48
differ** between handler and catalog (those in the catalog are summarized versions). No
I aligned the 48: it's out of scope and there's a high risk of messing with what the model says
in 48 places at once.

What I did instead was close my own work's **call site**:
`"a promessa chega ao MODELO — a ponte monta a descrição do handler"` exercise
`pickToolsFromMcp` and requires `montada.description === crmListAtRiskLeads.description`.
Sabotaged with `catalogEntry(def.name)?.description ?? def.description` (the error that
the header induces): prediction 1, result **1**.

Declared debt: either the catalog field becomes a single source, or it leaves the type, or
gains parity gate with the debt of the 48 frozen ("gate that is born" pattern
red": freezes the existing one, rejects only the new one).

### Proved on screen (2026-08-07)

`/app/ai/agents/<mcp_agent>`, real login with `e2e-manager`, Supabase location
(control: the HTML of `/login` references `127.0.0.1:54321` **2×** and
`*.supabase.co` **0×**).

```
presente:              true
texto:  "Ver quem esfriou e quem ficou sem próximo passo · Só consulta · Radar de risco
         Lista as oportunidades abertas que passaram do prazo sem movimento, das mais
         críticas para as menos urgentes — e, junto, as pessoas que estão esperando
         sem que nada esteja marcado para acontecer."
largura: 404px   altura: 155px   dentro_da_viewport: true
jargao:  []      scroll_horizontal: false      erros de console: nenhum
```

`tests/probe-capability-radar-screen.ts` · evidence in
`evidence/step4-capability-radar.png` · 6/6, exit 0.

**Two environment traps, both diagnosed and not kicked:** o
`e2e-admin` has forced MFA (doctrine) and crashes probe login — use
`manager`; and the first agent I chose was `kind='rag_bot'`, which falls into the
**legacy editor without `ToolPicker`** (`page.tsx:53`). The probe pins an `mcp_agent`
and the comment explains why, so the next person doesn't waste the same time.

---

## Step 4 of chap. 5 — the inbox, and with it the CLOSE step (2026-08-07)

The inbox side panel showed business, order and history: three lists
about what **has already happened**. Neither answers the question that the other person
side is doing — *what I asked for and has not yet been resolved*. The specific case:
the attendant ends the conversation, the demand remains open and without a next step, and the
leak only reappears later as a number in a metric that it cannot open.

**Correction to the previous statement in this handoff:** I had written "the inbox
keep reading `crm_leads`" and search `app/app/inbox/`. There is nothing there — the
inbox is just a redirect. Reading lives in `app/api/v1/contacts/[id]/crm-summary`
and the panel at `components/inbox/CRMSidePanel.tsx`. The statement was right in
spirit and wrong address.

### The drawing of the route, which I followed instead of going around

`crm-summary` uses **session client** (RLS active), not service role — and has a
explicit rule: *"one order, one verdict"*, queries fail together. That
exists because the original defect was a permission error translated into `Sem leads.`
The 4th query enters the same `Promise.all` and the same `??` of failure. Se
`demandas` fails, the entire route fails — instead of the new section saying "none
open demand" upon an error.

### The real risk was RLS, and therefore the screen test is the one that counts

`demandas` policy calls `fn_user_org_ids()`. If session reading does not
passed, the panel would say "No open demands." forever — the defect that
rota came to heal, reintroduced by me in a new section. A unit test with
`apiClient` mockado **doesn't get this**.

`tests/probe-inbox-requests-screen.ts` — 15/15, exit 0, with 2 demands seeded in
database (one with no next step) and the database count as the reference:

```
texto na tela:  "DEMANDAS ABERTAS
                 Aberta · há 9h · Sem próximo passo definido      ← destacada
                 Em atendimento · há 3h · Enviar o orçamento revisado"
noBanco: 2      itens na tela: 1 sem passo + 1 com passo = 2      ← bate
statusSummary: 200 · a RLS deixou ler · antes dos negócios: true
scroll horizontal: false · erros de console: nenhum

SOB FALHA (rota interceptada com 500):
  confessa "Não consegui ler": true · mente "Nenhuma demanda": false
  oferece "Tentar de novo": true
```

Evidence: [happy path](passo4-inbox-demandas.png) ·
[on failure](passo4-inbox-demandas-falha.png).

### Sabotages — prediction before running

| Sabotage | Forecast | Result | |
|---|---|---|---|
| All demands with the same `data-testid` | 1 | **2** | I forgot that the phrase test also searches for testid |
| The phrase "No next step defined" disappears (only the color remains) | 1 | **1** ✅ | accessibility is monitored |
| The section goes to after business | 1 | **1** ✅ | order is a statement of what the unit is |
| The flag `erro` is not set | 1 | **1** ✅ | failure looks like absence again |
| `setDemandas(null)` → `setDemandas([])` no catch | 1 | **0** ⚠️ | see below |

**The last one failed ZERO, and that corrected my mental model.** I credited
`setDemandas(null)` protection; What really prevents lying is the
`setErro(true)`, which makes `SemLista` show "Couldn't read"
regardless of whether the list is `[]` or `null`. The `null` is consistency with the
sisters, not the defense. Redundant mechanism identified and credit reassigned — a
sabotage that applies in that case is the flag, and it fails 1.

### 🐛 PRE-EXISTING find, measured with control: the inbox panel does not fit the screen

| viewport | panel is outside the viewport |
|---|---|
| 1280px | **311px** |
| 1440px | **151px** |
| 1920px | cabe (−24px) |

`InboxLayout.tsx:164` uses `xl:grid-cols-[300px_1fr_320px]`, and Tailwind's `xl`
fires at 1280 — the third column is born at the exact point where there is no space
for her. Worse: `scroll_horizontal` is **false**, so there is **no way to reach** the
that was left out.

**Control that proves not to be mine:** the `CONTATO` section, which has existed since before
this branch, is exactly as far out as mine (295px, same
`left`/`right`). It's the layout, not the content.

At 1280px — common work resolution — the agent does not see the CRM panel
none. It's worth its own issue, and it's from the same family as the 390px overflow already
registrado.

### Environment fixed in passing

`.e2e-creds.json` had an admin TOTP secret **different from the database**
(`YVVB64YO…` in the file, `RYA6TA36…` in `auth.mfa_factors`) — another round of
the seed rotated it and the file fell behind. Corrected from the database; the
login de admin nas sondas voltou a funcionar.

### ⚠️ UNMEASURED — and the cause

`tests/probe-dashboard-inbox.ts` (the old panel guard, which I extended to
include "No open demands." in the list of phrases that cannot appear under
fails) **does not run against this database**: its fixture `Ana Souza LGPD E2E` does not exist
here — measured, **0 contacts**. The extension is written and has not been executed.

This leaves no coverage hole: the same behavior is proven in
unit test, case 3, with sabotage of flag `erro` confirmed 1→1, and (b) in
screen, in the "UNDER FAIL" phase of the new probe. But the line I wrote in that file
remains unexecuted, and this is declared.

---

## The inbox fits on the screen (2026-08-07)

The finding in the previous section became work. **At 1280px the CRM panel does not
existed on the screen** — neither cut nor partial: absent. See
[before](inbox-antes-1280.png) and
[after](inbox-cabe-1280.png), same conversation, same width.

### The cause was not where it seemed

The obvious suspect was grid (`xl:grid-cols-[300px_1fr_320px]`, and `xl` from
Tailwind triggers precisely at 1280). But the measurement pointed elsewhere:

```
grid-template-columns resolvido, de 1280 a 1536:  "300px 706.953px 320px"
                                        em 1920:  "300px 1012px    320px"
```

The middle column **stuck at 706.95px** — its `min-content`. `1fr` is
`minmax(auto, 1fr)` and does not shrink below the content. Measuring child by child:
thread pedia 132px, composer 370px, e o **`ConversationHeader` pedia 707**,
because your action bar was `shrink-0`. A `shrink-0` in a button bar
it was setting the minimum width of the entire application.

### Correction to my own statement

In the previous handoff I wrote that the panel was "unreachable". Wrong: `main`
has `overflow-x: auto` and `scrollWidth 1351 > clientWidth 1040` — there was scroll,
in `main`, not in the document. I measured the one in the document. It remains a defect
(scrolling the inbox sideways to see the CRM is bad and no one finds out), but less
serious than I said.

### How I chose: measured prototyping, don't guess

Each `next build` costs ~2min. The variants were injected by CSS into the browser
already rendered and measured immediately (`tests/__proto-layout.ts`, discarded later),
in 5 widths:

| variant | outside viewport | thread @1280 | lost shares |
|---|---|---|---|
| Current V0 | 311 / 225 / 151 / 55 / 0 | 707 (locked) | 0/5 |
| V1 header rearranges | **0 in all** | 372 | 0/5 |
| V2 V1 + `minmax(0,1fr)` | 0 in all | 372 | 0/5 |
| **V4 two tracks** | **0 in all** | **424** | 0/5 |
| V5 V4 + smaller gap | 0 in all | 424 | 0/5 |

Three decisions came from there, and none of them would have come from reasoning:

1. **`minmax(0,1fr)` did not enter.** V2 measured identical to V1 — fixed header,
   `1fr` shrinks again on its own. It would be an ineffective change.
2. **V1 alone is fragile.** 372px of thread against a composer floor of 370 is
   2px clearance. A 2px margin is not a margin, it is luck. V4 (two tracks: compact
   at `xl`, generous at `2xl`) gives 424px — 54px of clearance — and preserves the sides
   generous where there is space.
3. **V5 discarded.** Tightening button gap saved 4-6px height; the
   gain does not pay for visual density.

### The cutting that wasn't about fitting

With the layout corrected, two inconveniences remained that only appear when looking:

**The placeholder started to break.** "Write a message… (Enter sends,
Shift+Enter breaks line)" does not fit in a 424px column and breaks in two
lines within a single-line field. Here the screenshot deceived me and the
measurement corrected: I had read it as "composer cut", and `composer_cortado`
averaged **0** across all variants — it was text, not layout.

The shortcut left the placeholder and went to the shortcuts dialog (`?`) and to the
`title`. Two reasons, in this order: **it disappears as soon as you type the first
letter** — that is, disappear exactly when you were going to break the line. And the dialogue
shortcuts, which is the canonical place, **didn't have the most used inbox shortcut**.
`"(só o time vê)"` of the internal note was: it's not a shortcut, it's a consequence, and who
write a note you need to know that it will not go to the customer without opening a dialogue
none.

**"View contact" appeared twice on the same screen** — in the header and on the card
CONTACT panel — and that was exactly what was left on the second line. Measured:

| | 1024 (without panel) | 1280 | 1440 |
|---|---|---|---|
| with duplicate | 2 lines, in the header ✅ | 2 lines, **duplicate** | 1 line |
| no duplicate ≥ xl | 2 lines, in the header ✅ | **1 line** | 1 line |

`xl:hidden` — the same width as the panel enters. Below it the panel does not
exists and the button is the only door, so it's still there. It's not hiding action; and
stop repeating it.

### Measured result (`tests/probe-inbox-fits-in-screen.ts`, 10/10, exit 0)

```
    vp   fora  painel  thread  hdr_h   acoes  portas  rola(main/doc)
  1280      0     296     424    107     0/4       1  false/false
  1366      0     296     510    107     0/4       1  false/false
  1440      0     296     584    107     0/4       1  false/false
  1536      0     320     628     63     0/4       1  false/false
  1920      0     320    1012     63     0/4       1  false/false
```

Versus before: `fora` was 311/225/151/55/0 and `thread` was 707 locked.
[1280px](inbox-cabe-1280.png) ·
[1920px, the control that nothing regressed in the square](inbox-cabe-1920.png).

### Two layers of guard, and the declared limitation

`min-content`, flex break and grid resolution are **layout calculation**, and the
jsdom has no layout engine — a test there would measure zero on everything and pass
happy. That's why:

- `tests/probe-inbox-fits-in-screen.ts` — real measurement, in a browser, in the 5
widths. **Does not run on CI.**
- `tests/unit/inbox-header-nao-trava.test.tsx` — ratchet that rotates on the IC. Look
CLASS, not pixel, and this is written in its header: gets the regression
specific (someone return `shrink-0` "so the buttons don't break") and nothing
furthermore.

Sabotages: restore `shrink-0` → prediction 1, **result 2** (my sabotage
replaced the entire `className`, removing `flex-wrap` too); `flex-wrap` outside the
container → 1 → **1**.

### My own defects, found along the way

| # | What | How it appeared |
|---|---|---|
| 1 | Mock of `useResumeAi` — module that **does not exist** (the real one is `useResumeAiAttendance`) | The test passed because the real hook ran under the provider: the mock didn't mock anything and no one was warned |
| 2 | Crases within literal template in the probe | `tsc` failed — same mistake I already made with SQL in literal template |
| 3 | **Two versioned images without citation** in commit `3227bf81` | Gate `evidencia-citada` failed. The pre-commit doesn't run the suite, so that commit made the CI red and I didn't see |

### Correction of a number I published

The message from commit `c56416aa` says **1819 units**. The real in that SHA is
**1818** — measured later, with `git stash` and the tree cleared at `c56416aa`.

The cause is not arithmetic: I ran the suite with the tree **slightly different**
of the one that was committed (before the `rm` of the prototype and the final stage) and published the
number as if it were from the commit. Measuring against a moving tree is measuring against
nothing, and the error passed because the number was surrounded by material measured with
rigor. Ruler for next: number that comes out in a public artifact (commit, PR,
handoff) is measured **after** the stage, not before.

---

## `description` dead from catalog — resolved by removal (2026-08-07)

The debt declared two sections above became work. `lib/mcp/tools/catalog/*.ts`
declared `description` in **51 capabilities**, the guy documented it as
*"Technical text delivered to MODELO"*, the headers of 7 files repeated
*"`description` talks to the model"* — and **no one read this field**.

### Why remove, not sync

| path | why not |
|---|---|
| single source (runtime starts reading the catalogue) | would change what **48 tools** say to the model. High risk, zero gain |
| parity gate with frozen debt | requires keeping two texts synchronized **forever**; the duplicate continues to exist to be edited by mistake |
| **remove field** | kills the trap at the root — you can't edit the wrong place if the place doesn't exist |

And the removal **checks itself**: I removed the type field and `tsc` pointed out each
reading. Proof stronger than any grep.

### What typecheck found — the debt was not theoretical

A reader, and the worst possible:
`evidence/ai-360-w4/measurement-leak/remedir-with-operator.ts`, the script that
measures agent vocabulary leakage. His function is called
`descreverFerramentas` and the comment says **"The tool as the model sees it:
name + description, which is what can leak"** — and he read
`TOOL_CATALOG.description`, exactly the text that the model **doesn't** see.

**What I DID NOT measure:** if this changes the result of that measurement. The `name` of the tool is
identical in both sources and is the main leak vector, so the effect can
be null — but I didn't run it. Corrected the font (`allTools`) for the next round to read
what goes into the model, and I left the caveat written in the script itself. I didn't reopen the
archived measurement from another branch.

### The hole that the removal exposed

`tests/unit/catalogo-servido.test.ts` tested the join with **fixtures**
(`description: "faz algo"`), never with the real catalogue. In other words: **no gate
guarantee that a served capacity has description.** Empty the `description` of
a handler would pass silently — the screen would show the capacity without explanation and the
model would receive a tool without a contract, two silences at once.

New case: every capacity served has a non-empty description **and it is identical to the
from handler**. The second half is what matters: if one day a copy reappears in the
catalog and the junction prefers it, the gate disapproves.

| Sabotage | Forecast | Result | |
|---|---|---|---|
| `description` of a handler becomes `""` | 1 | **1** ✅ | first attempt didn't sabotage anything: I wrote `description: "" \|\|`, and `"" \|\| "texto"` returns the text — broken instrument, not weak gate |
| the junction now serves another text | 1 | **2** | disapproved the new case and one more |

### Balance

130 lines removed versus 63 added in 9 files. The 7 headings that
asserted falsehood were rewritten with what is true and **why** the field
it no longer exists — so no one can "complete" the catalog back. O
`BRIEFING-ia-360.md`, which also declared the field as "goes to MODEL",
followed.

`typecheck 0` · `lint 0 errors` · **1819 units** (1818 in `c56416aa` + 1
new case — this time measured with the tree still).

### Pending

- None of this debt.

---

## Closing the pending issues — and the hole that a new gate exposed (2026-08-07)

### `lib/database.types.ts` regenerated

Generated from Supabase local and checked **before** replacing: 9 tables enter
(`demandas`, `demanda_conversas` among them), 38 functions are included
(`fn_atrito_metrics`, `fn_atrito_jaccard`), and **nothing disappears** — which was the only
dangerous question. The extension functions that appear (`citext`, `gtrgm_*`)
follow the file convention, which already had `show_trgm` and `show_limit`.

**No prettier, on purpose.** Formatting took the diff from 935/74 to 5995/5147:
the file is generated and the next generation unformats it again, so the cost is
recurring and the gain is zero (no one reads this file by hand).

Handoff note: the local database has `vector`, `uuid-ossp`, `pg_trgm` and
`citext`; `baseline.sql` has **a single** line `CREATE EXTENSION`, and is
`pgcrypto`. It's not a loose defect — `scripts/test-db.sh` has a prelude that creates the
too much before applying the baseline, with a comment explaining it. It's a contract
known, and it is recorded because naive (case-sensitive) grep says another
thing.

### The architecture map, and the missing gate

`docs/architecture/atrito-index.architecture.json` — 24 pieces, 31 edges, 5
tracks, with the **three deliberate non-bindings** and the declared loopback.

But the maps **didn't go through any gate**, and DoD item 13 calls for "new part
with ≥2 edges". Without verification this is honor. `tests/unit/mapas-de-arquitetura.test.ts`
covers silent failure modes: edge to nonexistent id, node in lane
non-existent, `mainPath` citing dead id, and orphan part. It is **structural** — no
judges whether the map describes the reality of the code, and this is written in the header
rather than implied.

`crm-vivo` enters with FROZEN debt (≤4 orphans): the README declares that that
map is a plan, not a photograph. It just can't get any worse.

### 🐛 The gate rejected MY map — and the defect was in the product

```
inbox com menos de 2 arestas — é ilha pelo invariante 1: expected 1 to be >= 2
```

Verdade: the inbox panel **received** the list of demands without a next step and
it offered no way to resolve them. The attendant saw the leak and had
leaving the screen — the same defect in invariant 5 that I had fixed in
Radar, repetido um andar adiante.

The remedy was not to loosen the gate:

| Ask | What |
|---|---|
| `PATCH /api/v1/demandas/[id]` | floor **agent** — whoever answers the phone is the one who knows what’s next; requiring manager would push the record to "after", which is the state this eliminates |
| `MarcarProximoPasso` on the panel | closed by default (the list has several demands; an open field in each one would become a form) |
| Audit `demanda.proximo_passo_definido` | the only mutation that closes the leak could not be the only one without a trace |

Two design decisions worth mentioning: the update filters
`fechada_em is null` — marking the next step of closed demand is to reopen by
back door, with no outcome and no one knowing; and the `select` back separates
"recorded" from "didn't find", because zero lines in PostgREST are indistinguishable from
success (this is how `organizations`'s known bug tricks).

Sabotages: button on every request → 1 → **1**; save without calling PATCH →
1 → **2**; failed closing the field → 1 → **1**.

### ✅ The complete cycle, shown on screen (21/21, exit 0)

`tests/probe-inbox-requests-screen.ts` — clicar → escrever → salvar →
**check the database** → check the audit:

```
CICLO: statusPatch          200
       noBancoDepois        "Enviar o orçamento revisado
                             Enviar a segunda via do boleto"   ← gravou
       aindaSemPasso        0
       naTelaDepois.sem_passo  0      ← a tela releu e o vazamento sumiu
       audit                1         ← demanda.proximo_passo_definido
```

Evidence: [after marking](passo4-inbox-proximo-passo.png). Confirmation comes
from the **database**, not an on-screen success message — that is how the known bug
`organizations` is misleading (PostgREST returns 200 having matched zero rows).

### The path to this test, because it was all a false positive

**1. Local Supabase dropped mid-session.** Measured, not assumed: `curl` in
kong returned `000` while the app responded `200`, and then the application daemon itself
Docker stopped responding. Control that closed the diagnosis: the layout probe,
green minutes before, it started to fail **at the same point**. It was environment, no
edition. Solved by killing and raising Docker again — Rafael confirmed via
experience that if stuck like this there is no other way.

**2. An assertion by MINE disapproved the correct product.** `noBancoDepois === PASSO`
compared a string with the result of a query that returns **all**
demands of the brand with the next step — the one already seeded with a step, and the newly marked one.
Replaced with `includes`. The product was right all along; the rule is that
estava errada.

**3. The probe's login was FLASHING — and the trail told it where to look.** Two
runs failed with `auth:login_fail:id:` buckets containing **different hashes**
(`f5e9836…` and `30ebfc5…`). Same user would give the same hash, so what varied
was the text that arrived: `pressSequentially` lost characters while the page
mounted, and the server saw a truncated email. It wasn't rate limit — the audit
showed `auth.login_failed`, never `auth.login_rate_limited`.

Fixed with an `entrar()` that **checks what you typed** before submitting, with
up to 3 attempts and explicit error if the field does not accept. Instrument that makes mistakes
Sometimes it's worse than someone who always makes mistakes: it leads to diagnosing the product.

---

## Sabotages — what tests have been proven to catch

Green doesn't prove anything; What proves is that the test fails when it should. Each
sabotage had a **counting forecast before running**.

| Sabotage | Forecast | Result | What does this prove |
|---|---|---|---|
| Abandonment predicate loses "we speak last" | 2 rejections | **2** ✅ (`expected 2 to be 1`) | Negative control distinguishes "abandonment" from "every conversation we speak" |
| `lerAbandonoHoras` without `typeof`'s guard | 1 rejection | **1** ✅ | `true` in jsonb does not become a 1 hour ruler |
| Empty `danos` from all pairs | 6 rejections | **6** ✅ | Rule 3.3 (efficiency never published alone) is real gate, not comment |
| `razao()` return `0` instead of `null` | 3 rejections | **3** ✅ | Zero-flattering is watched: org without submission does not report "0% outline" |
| `fn_atrito_metrics` → `SECURITY DEFINER` | 1 rejection | **1** ✅ (`expected 1 to be +0`) | **Inter-tenant leak reproduced**: function delivered demand from neighboring org to a user from org A. The invariant picks it up |

The third is the most important: it demonstrates that promoting the function to be defined
"to simplify" becomes a leak — and which the CI rejects before it reaches main.

---

## Bugs and traps encountered along the way

| # | What | Cause | Status |
|---|---|---|---|
| 1 | Invariant fixture burst FK at `agent_cases` | `seedGov` already spends the pair (`GOV_CONTACT_1`, `GOV_SESSION`) and `conversations` has unique in it → my insert fell on `on conflict do nothing` **in silence**, and the FK only exploded later, far from the cause | ✅ fixed — own contact, which also isolates counts from other suites |
| 2 | `ON CONFLICT` declined in `agent_cases` | The table has unique **deferrable**, and Postgres does not accept it as an arbiter | ✅ fixed — idempotence by explicit cleaning |
| 3 | Port 54329 occupied by **another session** container | Shared environment | ✅ outlined with `TEST_DB_PORT=54341` — the other person's container was **not** touched |
| 4 | `page.fill()` did not log in at login ("Invalid email") | The form uses react-hook-form, which listens for keyboard events; `fill` sets the value without triggering what it expects | ✅ `pressSequentially` — **probe bug, not app bug** |
| 5 | `page.evaluate(() => …)` broke with `__name is not defined` | The `tsx` esbuild injects helpers that don't exist in the page context | ✅ measurement passed as **string** |
| 6 | Migration was born as `0115`, number already taken | `0115` exists in branch `feat/tres-papeis-do-agente` | ✅ renumbered to `0116` — **caught by pre-commit hook**, not by me |
| 7 | `0116` collided AGAIN, now with `0116_definer_nova_nasce_exposta` from PR #189 | #189 entered `main` first; each PR passed alone and the second would drop `manifest-x-migrations`, which runs on the mandatory `verify` | ✅ renumbered to `0133`–`0138` in the sorting (the six, so that NNNN can keep track of the timestamp again: only `0116` would collide, but renumbering three of the six would leave the oldest ones with the highest numbers) — line 6 above remains as it is, because it describes what happened **at that** moment |

### 🐛 PRE-EXISTING find (out of scope, not regression of this branch)

**The application has horizontal overflow on 390px screens.** Measured:
`scrollWidth=602` versus `clientWidth=390` — **identical at `/app/inbox`,
`/app/kanban` and `/app/metrics`**, and all guilty elements have
`dentroDoAtrito: false`. It's from the global layout/header, not the new panel.

Control at `tests/probe-overflow-control.ts`. **It's worth opening your own issue** —
In a self-host product, a screen that doesn't fit on the cell phone is a bad first impression.

### Broken instruments that almost turned into measurements (3 times in this session)

Logged because it's standard, not accident:

- `perl -0pi -e` failed with syntax error → file was **not** sabotaged → test
It turned green and it seemed like the gate wouldn't start.
- `grep ... | head` masked the exit code → the `||` fallback never fired → the
control reported nothing and the silence seemed to result.
- `grep "create policy"` **case-sensitive** against a dump that uses `CREATE POLICY`
→ I concluded that `contacts` had no policy. He had.

**Operational lesson:** every probe has positive control along with it. Silence of
tool is indistinguishable from find.

---

## Decisions made (and why)

- **Denominator = `agent_cases` closed**, with scope **labeled on screen**
("among those who underwent human care"). The unit of demand for
truth is the chap. 5 of the doctrine and does not yet exist. Declared scoped index
is honest; index that pretends to cover everything destroys the comparison when the scope changes.
- **`SECURITY INVOKER`**, same as `fn_attendant_metrics`. Definer would give org-wide to
who the RLS restricts — and the sabotage above shows exactly that happening.
- **No filter by attendant.** Friction is a property of the system; break it by
person invites local optimization that degrades the whole (doctrine §3.6).
- **Panel ABOVE the pipeline and performance.** This is the number of the entire system, at
which area metrics are subordinate. Below, it would become a footer.
- **`external_device` goes into the automation denominator.** Excluding it would inflate the
fee in an org where the team responds via cell phone: there the AI didn't absorb it, it just
was not used.

---

## Found that changed the design

`messages.sent_via` has three values, and the third was not foreseen in the spec:

| Value | Means |
|---|---|
| `ai` | The agent responded |
| `user` | Human responded **through the system** |
| `external_device` | Human responded **on cell phone, outside the system** |

The third became the **bypass rate** — how many times the operator bypassed the
tool itself. Probably the most honest company friction metric that
exists because no one reports it spontaneously.

---

## How to reproduce the test

```bash
# 1. Supabase local de pé + migration aplicada
npx supabase status
psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
  -f supabase/migrations/20260806190000_0133_fn_atrito_metrics.sql

# 2. App apontando para o LOCAL (nunca para a nuvem do .env.local)
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 \
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon local> \
SUPABASE_SERVICE_ROLE_KEY=<service local> \
SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
PORT=3100 pnpm build && ... pnpm start

# 3. Provar
npx tsx tests/probe-atrito-screen.ts       # 4 pares medidos, screenshots
npx tsx tests/probe-atrito-details.ts    # as 4 correções de UI
npx tsx tests/probe-overflow-control.ts # controle do overflow pré-existente
```

Always confirm, before anything else, that the HTML served references
`127.0.0.1:54321` and **none** `*.supabase.co`.

---

## Next step

Phase 1 is **closed and proven**. The options, in order of value:

1. **Phase 2 — the rulers** (spec §5): "first useful response", abandonment window
in `channel_knobs` with screen (invariant 6), definitive denominator.
2. **Regenerate `lib/database.types.ts`** — cheap, eliminates pending contracts.
3. **Mobile overflow issue** — pre-existing, but first impression on a
product that is installed.
