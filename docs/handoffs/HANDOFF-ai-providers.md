# HANDOFF — AI Providers: Dashboard, Logs and OpenRouter

> Document **live**. Updated with each advance, each bug found and each
> activity left behind. Whoever takes on this front reads from here.

- **Branch:** `feat/provedores-de-ia` · **Worktree:** `~/DeskcommCRM-provedores`
- **Base:** `9249e6f2` (`origin/main` on 2026-08-07)
- **Last update:** 2026-08-08 — four fronts delivered and **tested on screen**; `test:db` full green

---

## The request, in one sentence

Three things in parallel: (1) panel to configure the AI provider for each
system point, (2) full log of AI runs, (3) OpenRouter with
catalog that updates itself. All three are the same problem seen from different angles.
different — the model decision layer has no owner, no surface, no
trail.

### Rafael's decisions (2026-08-07)

1. **Panel grouped by role**, with "advanced configuration" that allows
   choose point by point. Reason stated by him: **portability with
   Local AI**, and small local model is only trusted as an expert from a
   single task — if it's generic, it hallucinates. This makes fine granularity a
   architectural requirement, not a whim: the grouping is for show only, the
   storage is per point.
2. **Unify `ai_invocations` into `llm_calls`** with backfill.
3. **OpenRouter coexists with BYOK.** The installer starts asking which provider
   the user wants (OpenClaw/Hermes style) and then collects the key from that
   provider.

---

## Measured diagnosis (SHA `c56416aa`, before any changes)

**Three parallel stacks solve model and do not speak to each other:**

| Stack | Where | How to choose | Where it records |
|---|---|---|---|
| Engine Seam | `lib/agent-engine/edge/llm/run-model-call.ts` | BYOK by org + registry | `llm_calls` |
| Gateway | `lib/ai/gateway.ts` | environment variable | `ai_invocations` |
| Old runtime | `lib/ai/runtime/agent.ts:134` (`buildModel`) | third `switch` | `ai_agent_runs` |

Duplicity already hurts and is admitted in the code: `app/api/v1/ai/usage/route.ts:146`
add **two** telemetry tables to give a single number.

**Findings that explain the symptom "it fails and I can't understand why":**

1. **`llm_calls` only records success.** In `run-model-call.ts` `generateText` does not
   has `try/catch` and `INSERT` comes after it. Provider refused? Nothing is
   recorded. The AI log has a hole exactly in the shape of the problem.
2. **`purpose` exists and decides nothing.** The seam receives `purpose:
   'stage_classifier'` and uses it only to label cost. The panel hook already
   it was there, disconnected.
3. **Template and credential came from different places** — corrected in PR #151,
   with the scar documented in `lib/agent-engine/agent/aux-model-args.ts`: a
   tenant with default Anthropic and agent published in OpenAI sent `gpt-5-mini`
   to the Anthropic endpoint and **the entire shift died**, with no error on the screen.
4. **Transcript received wrong key.** `workers/media-derive-worker.ts`
   documents the case seen on VPS: Anthropic key sent to Whisper
   OpenAI, refuses every attempt, with the correct key at `.env`.
5. **Image view fails silently.** `media-derive-worker.ts:142` uses the
   org *chat* model; if he doesn't see the image, `describeImage` returns
   `""` and no one is notified. **Still open** — see Pending.

**Hard barrier for OpenRouter:** three CHECKs lock `provider` in
`anthropic|openai|google` — `ai_agent_versions_provider_check`,
`ai_models_provider_check`, `ai_provider_credentials_provider_check`.

**OpenRouter, measured on 2026-08-07** via `GET https://openrouter.ai/api/v1/models`:
**400 models**, **333 with `tools`** in `supported_parameters`, **58 families**.
The payload contains `pricing`, `context_length` and `architecture.input_modalities` —
everything the catalog and capacity validation needs comes in the same response.

---

## State ahead

| Front | Status | Commit |
|---|---|---|
| **0 — Points record** | ✅ completed | `cb06cae6` |
| **1a — Schema + resolver** | ✅ completed | `ab37426c`, `52a7440e` |
| **1b — Seam obeys panel** | ✅ completed | `c2a78b31` |
| **1c — Screen `/app/ai/providers`** | ✅ delivered | `3d012c9c` |
| **2b — Screen `/app/ai/runs`** | ✅ delivered | `85f4532e` |
| **1d — Panel reaches old stack** | ✅ delivered | `23f7c64f` |
| **2 — Log records failure** | ✅ completed | `231c0cf1` |
| **3 — OpenRouter + catalog** | ✅ completed | `2910c19f` |

---

## Front 0 — AI Points Record ✅

**Delivered:** `lib/ai/points/record.ts` — the **23 points** that call model,
each with a lay label, what it does, paper (for screen grouping),
required capacity (`tools`/`imagem`/`audio`/`embeddingDims`), issuer file,
the **symptom the user sees** when it fails, and whether it is fixed-per-architecture with the
written reason.

Distribution: 15 points pass through the seam (`purpose`), 8 are outside it.

**Route correction during measurement:** `send_message` appeared on `grep` of
`purpose:` but **not an AI point** — `followup-turn.ts:348` delegates to
`runAgentTurn`, which outputs `agent_turn`. It would have become a ghost spot in the
panel. Therefore, the test scans the code in both directions.

**Test (`tests/unit/pontos-de-ia-completude.test.ts`, 13 tests):**

| Sabotage | Expected failures | Measurements |
|---|---|---|
| A — remove `agent_turn` from registry | 2 | 2 ✅ |
| B — add ghost point | 1 | 1 ✅ |
| C — symptom written in jargon | 1 | 1 ✅ |
| D — `agent_turn` without requiring `tools` | 1 | 1 ✅ |
| E — dead sweep (no root) | 2 | 2 ✅ |

Clear tree back: **13/13 passing**. `tsc --noEmit` exit 0, `eslint` exit 0
(measured without pipe — `cmd | tail` masks the exit code).

**E** sabotage is the one that justifies positive control: with the scan dead,
the orphan points test would **pass** (empty list = no orphans found).
Zero is indistinguishable from "everything is in order."

---

---

## Front 1a — Schema and precedence resolver ✅

**Delivered:**

- `supabase/migrations/20260807120000_0126_ai_purpose_bindings.sql` + appendix
  idempotent in `baseline.sql` + line in `MANIFEST.md` (the triple).
- `lib/ai/points/resolver.ts` — the order among the origins that can decide the
  one-point model, with the **origin returned along with the value**. To see
  How many are there today without relying on this line:
  `grep -A8 'export type OrigemDaEscolha' lib/ai/points/resolver.ts`.
- `tests/unit/pontos-de-ia-resolver.test.ts` (21 tests) and
  `tests/invariants/ai-purpose-bindings.test.ts` (8 tests).

**The decided precedence** (from strongest to weakest):

1. **Published version of the agent** — only for `agent_turn` and `operator_turn`. A
   choose there already has its own screen; two screens sending the same thing is like
   the configuration that lies is created. The panel shows both as reading.
2. **Panel Binding** — the other 21 points.
3. **Environment variable** — the seven inherited knobs. They continue to be valid for
   those who already use them, but they lose to those who clicked later.
4. **Inheritance from the caller** — the auxiliary point without its own model lends
   provider, credential, and model of the published agent (or router), the three
   TOGETHER. This step was missing, and the miss reintroduced the PR #151: measured in
   production on 2026-08-25, `stage_classifier` dated `provider: openai` and
   `model: claude-sonnet-4-5`, 400 `modelo_inexistente`, and the shift died before
   before the customer receives a response.
5. **Organization default** (`organizations.settings.llm`).

**Baseline proof** (Postgres 17 local, not Docker — see B1 block):

| Step | Result |
|---|---|
| `install` fresh, `ON_ERROR_STOP=1` | exit **0** |
| `update` (reapply to a populated database) | exit **0** |
| Table, RLS, policy, single constraint, 5 indexes | gifts |

**Behavioral test** (not just existence), with positive control before
of each measurement:

| What | Measured |
|---|---|
| Constraint only refuses 2nd binding from the same point | ✅ by constraint name |
| Same point in different organizations | ✅ accepted |
| Credential Cascade | 1 → 0 |
| Organization Cascade | 1 → 0 |
| Self-healing appendix dedup | 2 → 1, lastest survived, constraint recreated |
| RLS: A only sees A, B only sees B | ✅ |
| RLS: cross-writing | blocked **by RLS** (matched message), invader not recorded |

**Invariant sabotages** (forecast before running):

| Sabotage | Expected | Measured |
|---|---|---|
| RLS offline | 2 | 2 ✅ |
| Single Constraint removed | 1 | 1 ✅ |
| `CASCADE` → `SET NULL` | 1 | **0 → corrigido → 1** |
| Auto-cura apagada do baseline | 1 | 1 ✅ |

### Three mistakes of mine that turned into a guard in the test

1. **`CASCADE`→`SET NULL` reprovava zero.** O teste contava
`where credential_id = CRED_A`; under `SET NULL` the column becomes null and the
count also drops to zero — it was exactly in the scenario that exists for
prohibit (orphan binding). It only appeared because the count was **predicted** before
to rotate. Now count the line by organization.
2. **Assertion counting the entire database.** "Same purpose in different orgs"
failed with 4 where it expected 2 — residue from another suite. A database invariant
it is never clean; the count is now scoped to the scenario.
3. **Fixture fails silently.** Twice the fixture broke (column `name`
non-existent; duplicate email) and the measurement continued against an empty table,
returning "didn't leak" when there was nothing to leak. That's why every block
now opens with positive control that aborts.

---

---

## Fronts 1b/1c, 2 and 3 — what was delivered

### Front 1b — `purpose` starts DECIDING (`c2a78b31`)

Every model call already had an `purpose`, used only to label costs.
Now seam reads the point binding and applies it, with the provider's credential
ESCOLHIDO viajando junto.

**The alarm that almost went unnoticed:** the 2984 existing tests passed green
after the change. This was no relief — the tests use a fake `pg.Pool` that
does not respond to the binding query, so the read fails, the seam falls into default,
and the observed behavior is as before. Green due to lack of coverage.
`tests/unit/seam-respeita-o-binding.test.ts` closes the gap by measuring the argument
that arrives at the **model factory** — the only place that doesn't lie.

### Front 3 — OpenRouter (`2910c19f`)

- Migration 0127 removes the three CHECKs from provider. **Tested on the bench:**
`openrouter / meta-llama/llama-3.3-70b-instruct` enters; empty provider is refused.
- Translation exercised against the **real origin**: 400 models, 0 discarded, 0
duplicates, clean sanities. Price conversion matches known values
  (`openai/o1-pro` → US$ 150/M; `llama-3.3-70b` → US$ 0,10/M).
- Daily Cron (04:15) in `scheduler` of compose.
- New turnstile: the panel **refuses** model without tools in "Reply
customer" and "Work the pipeline".

**Three invariants failed, all with reason, none deleted:**
`openrouter-alcance` said "the agent remains out of reach" and the agent himself
header warned that, on the day it reached, the warning would have to change. The guard
**changed target**: previously it protected an absence, now it protects the protection (refusal
+ reciprocal + `.env.example` accompanying).

### Front 2 — the failure leaves a trace (`231c0cf1`)

`llm_calls` only recorded success: INSERT lived after `generateText`, without
`try`. Now it records **and rethrows**. Codes standardized by ACTION that require
who installed it. Tokens at zero and cost at NULL in the error line.

| Sabotage | Expected | Measured |
|---|---|---|
| do not record failure | 6 | **11** (I underestimated: the rating also depends on the recording) |
| do not truncate the message | 1 | 1 ✅ |
| collapse the rating | 5 | **3** (I only sabotaged the `status` branches; the regex branches continued to classify) |

---

## Blocks

| # | What | Status |
|---|---|---|
| B1 | Docker returned (28.3.2) and the local Supabase went up. `pnpm test:db` complete (364 invariants) **not yet run** on this front | partial |
| B3 | ✅ **SOLVED** — full screen test, 7/7. Details and the three causes of harness below. Previous text: **Proof on the PARTIAL screen.** Tested by driving the browser: login works, the app opens, the "Providers" port appears in the sidebar, and the screen responds. NOT proven yet: the complete flow of changing the model from one point and seeing the change take effect. `supabase start` started to fail when applying the migrations (fresh chain does not go up — known) and the machine is competing with two other sessions (`t188-recon`, `t188-medidor`). e2e is written in `tests/e2e/evidence-dashboard-providers.spec.ts` | open |
| B2 | **My bug, found by e2e and already corrected:** `carregar()` of the panel did not handle exception and the screen was stuck on "Loading..." forever — the same silent failure that the panel came to an end, recreated inside it | corrected |

---

## Known pending issues and debts

| # | What | Where | Status |
|---|---|---|---|
| P1 | Unreadable vision/audio returned `""` silently | `workers/media-derive-worker.ts` | ✅ resolved in `91109c06` (migration 0129) |
| P2 | Points without telemetry | registration | ✅ partial: media now notifies Central; `contagem_de_tokens` and `embedding_consultar` continue without their own log (they are direct HTTP calls, outside the seam) |
| P3 | `install.sh` truncated `.env` And deleted uncollected optional key | `hostgator-setup-kit/install.sh` | ✅ resolved |
| P4 | Seven template environment variables remain valid and compete with binding | `lib/agent-engine/env.ts` | ✅ resolved in `ab37426c` — precedence declared and tested |
| P5 | `psql-transporte.ts` duplicates ~10 lines of `gov-helpers.ts`. I didn't extend the original because `tests/invariants/**` is frozen by hook, and using the escape variable would be deciding a question for the repo owner alone | `tests/invariants/` | awaits Rafael's decision |
| P6 | Resolvedor plugado no seam (`c2a78b31`) | `lib/agent-engine/edge/llm/` | ✅ resolvido |
| P7 | `sentiment_classify` e `bot_respond` agora honram o painel via `lib/ai/gateway-binding.ts` (`23f7c64f`) | `lib/ai/` | ✅ resolvido |
| P10 | `teste_de_agente` marked as **fixed** — the essay uses the model of the version that will be published, and that is what makes it valid | `lib/ai/points/` | ✅ resolved (with the ratio reversed) |
| P11 | `gateway-binding.ts` duplicates `createDefaultRegistry`'s provider instantiation. Conscious bridge: unifying requires workers to speak `pg.Pool` | `lib/ai/` | open |
| P8 | Executions screen | `app/app/ai/runs` | ✅ resolved in `85f4532e` |
| P9 | `ai_invocations` unificada em `llm_calls` (migration 0130), backfill idempotente provado | `app/api/v1/ai/usage` | ✅ resolvido |

---

## How to resume

```bash
cd ~/DeskcommCRM-provedores
git fetch origin && git merge origin/main     # doutrina de higiene de branches
npx vitest run tests/unit/pontos-de-ia-completude.test.ts
```

Next step: **Front 1**, starting with the migration of `ai_purpose_bindings` and
by the resolver in the seam — the screen comes later, over an already proven resolver.


---

## Gates, at the end of this session

| Gate | Resultado |
|---|---|
| `tsc --noEmit` | **exit 0** (measured without pipe) |
| `vitest run` (entire suite) | **3053 tests, 295 files, exit 0** |
| `next build` | **exit 0** |
| `eslint` (front files) | exit 0 |
| baseline `install` fresh (`ON_ERROR_STOP=1`) | **exit 0** |
| baseline `update` (re-apply) | **exit 0** |
| invariant `ai_purpose_bindings` | 8/8 |

**Not run:** Complete `pnpm test:db` (364 invariants) and the entire e2e suite.

## Two flaws that the suite caught at the end, and that are worth mentioning

1. **`llm_calls_status_check` duplicated in the baseline.** A command that ran in
   background completed after I had already redone the editing by hand, and the
   appendix entered twice. The one who took it was `baseline-constraint-reconstruida`
   — an invariant that already existed in the repo for exactly this purpose.
2. **`navegacao-registry` disapproved the AI group's order.** Two new screens
   entered and the test locked the order in three. Updated with written reason:
   "Providers" closes the ASSEMBLE stage, "Executions" belongs to TRACK.


## The most serious scoop of the session, and how it appeared

When reviewing my own pending issues, I realized that the screen **offered**
`sentiment_classify`, `bot_respond`, and agent rehearsal as configurable — and
all three resolved using the old stack, ignoring the binding. In other words: the panel
I accepted the choice, said "saved", and nothing changed.

It is the same defect class that `pontos-de-ia-completude.test.ts` prohibits, and it
didn't catch on because it matches the **list** with the code, not the **execution** with the
configuration. Two of the three are fixed (`23f7c64f`); `teste_de_agente`
remains open as P10.

## Method errors that cost rework

1. **`git checkout` in a NEW file does not restore anything.** I sabotaged
   `gateway-binding.ts` three times in a row without realizing he was untracked;
   sabotage accumulated and measurements B and C were contaminated (3 failures
   where they should be 1). I redid it after committing: 3, 1, 1 — as expected. Now the
   sabotage loop confirms restoration at every step.
2. **Same lesson, previous version:** `git checkout` to undo sabotage
   took the entire Front 2 with it, not yet committed.


---

## Close of pending issues (2026-08-07, end of session)

| # | Outcome |
|---|---|
| P1 | ✅ `0129` — unreadable media becomes a marker in the derived text **and** warning in the Center |
| P2 | ✅ partial — own log of `contagem_de_tokens` and `embedding_consultar` missing |
| P3 | ✅ two holes in `install.sh`, not one |
| P8, P9, P10 | ✅ |
| P5, P11 | opened by decision, not by forgetfulness — see below |

### `install.sh` had a WORSE hole than the one recorded

The handoff said "closed list truncates `.env`". True, and fixed. But when
testing the other one appeared, invisible and more serious: keys that **are** in the list
are written as `envq X "${X:-}"` — the value of the shell variable. In a
re-execution the shell doesn't have them (optional key is not asked in the flow), so
are **empty** rewrites. The `OPENROUTER_API_KEY` that the person configured by hand
it was erased by a line that seemed to only convey the value.

**Corrected on 2026-08-08 — this paragraph described a mechanism that no longer
exists.** It said: *"fixed by reloading the current `.env` in the environment before
to assemble the new one; proved with real `.env` in 3 re-executions"*. This `set -a; .
./.env; set +a` was **removed** from `install.sh` immediately afterward, because it
UNDONE the interview: the person corrected a wrong value on the screen and `.`
overwrote it with the old one on the disk. The justification he carried was also
false — `install.sh:674` already `load_env .env` and `_common.sh:266` already
`printf -v` + `export`, before the interview.

The remaining mechanism is different: the loop `PRESERVADAS` compares each line of `.env`
current against the list of known variables, extracted from the script ITSELF
(`grep -oE "^\s*envq [A-Z_]+" "$KIT_DIR/install.sh"`) — e o `$KIT_DIR` no lugar
of `"$0"` is what makes this work after `cd`, which was the defect of the 2nd
execution by relative path.

The claim of "3 re-executions" measures the old code and **is no longer valid**. What
Vale is now on CI: `hostgator-setup-kit/test-validators.sh` started running on
job `verify` (via `pnpm test:shell`), with one case per provider that measures, in
`--yes`, that the `.env` comes out in one piece and that the manually configured key survives.

*Lesson, and it's not about the installer:* code has a ratchet, prose doesn't. This
paragraph continued stating a proof for two commits after the mechanism
have been exchanged — and the handoff is the document for resuming the front, that is, the
place where false claims cost more.

### What stays open, and why

- **P5** (`psql-transporte.ts` duplica o `gov-helpers.ts`) — depende de relaxar a
ratchet that freezes `tests/invariants/**`, and that decision is up to the repo owner.
- **P11** (`gateway-binding.ts` duplicates provider instantiation) — unify
requires legacy workers to speak `pg.Pool` instead of Supabase. It's a
runtime migration, not a refactor; do it at the end of a long session, without
To be able to prove it on screen would be exchanging declared debt for silent risk.
- **Proof on full screen** — remains blocked by the environment (see B3).


---

## On-screen test — complete (2026-08-08)

Environment from scratch: Supabase local pg17, `baseline.sql` in install mode (98 tables),
`bootstrap-owner`, `seed-e2e-credentials`. Login as **admin with MFA**, via the helper
that the repo already had.

| Test (`tests/e2e/evidence-dashboard-providers.spec.ts`) | Result |
|---|---|
| F0/F1 — grouped panel, 6 roles, "23 places", fault symptom, origin | ✅ |
| F1 — fixed point shows the REASON and **does not** offer selector | ✅ |
| F3 — OpenRouter offered, >50 models in selector | ✅ |
| F1 — **change the model RECORDS and the screen starts showing the new one** | ✅ |
| F1/F3 — point that creates the lead requires tools | ✅ |
| F2 — executions screen opens via summary | ✅ |
| Port in the navigation of both screens | ✅ |

Each row in the table above has the corresponding image:

| Screen | Image |
|---|---|
| Open panel, grouped by role | `evidence/providers/01-dashboard-grouped.png` |
| Advanced, peer-to-peer configuration | `evidence/providers/02-settings-advanced.png` |
| Fixed point with written reason | `evidence/providers/03-fixed-point-with-reason.png` |
| OpenRouter models in the selector | `evidence/providers/04-templates-openrouter.png` |
| The model change took effect | `evidence/providers/05-switch-counted.png` |
| Purpose requiring tools | `evidence/providers/06-requires-tools.png` |
| Executions screen | `evidence/providers/07-runs.png` |
| Installation without published agent, with both main points unlocked | `evidence/providers/08-without-agent-published-destravado.png` |

The eighth is from 2026-08-08 and records a fix, not the feature: `mandadoPeloAgente`
was unconditional, and on a fresh install — no agent version
published, which is the status of whoever just installed — the panel showed
`agent_turn` and `operator_turn` **no selector**, saying they are governed by
a published version that does not exist and having it configured in an empty space. THE
condition became the same as the resolver (`agentePublicado !== null`), and the
image shows "Respond to the customer" and "Work the pipeline" with Provider, Model,
Key and the Save button.

In the same execution, what no gate saw appeared in the server log:
`[audit] insert error invalid input syntax for type uuid: "stage_classifier"`.
`api_audit_log.resource_id` is uuid and the route sent `purpose` — the insert
it failed with 22P02 and the audit, being fire-and-forget, swallowed it. No exchange of
model was audited. Corrected on the same day (`resourceId` becomes the ID of the
line), with guard at `tests/unit/provedores-x-registry.test.ts`.

And confirmation in the database, where the runtime reads:

```
stage_classifier → openrouter / meta-llama/llama-3.3-70b-instruct (ativo: true)
```

### Front 3 proven against real origin

O sincronizador rodou contra `openrouter.ai/api/v1/models`:

| | |
|---|---|
| models before | 24 (seeded by migration) |
| after the 1st synchronization | **424** (400 from OpenRouter) |
| **manuals preserved** | **24** — the guarantee of not stepping on someone else’s curation |
| with tools / with vision | 333 / 237 |
| 2nd synchronization | 424 (did not double) |

### `pnpm test:db` complete — what had never been run before

```
✓ install ok        ✓ update ok
Test Files  72 passed (72)
Tests  485 passed | 1 skipped (486)
```

### Three causes of HARNESS that appeared as product failure

It's worth noting because they cost hours and none of them were feature bugs:

1. **`next start` with `output: standalone`.** Next warns that it doesn't work, and the
server crashed after ~2 tests — the next ones failed with
`ERR_CONNECTION_REFUSED`, which reads as broken screen. The right way is
`node .next/standalone/server.js` (with `.next/static` and `public` copied to the
   lado).
2. **Server dead between invocations.** Process started in a command that ends
die with him. What worked was letting Playwright upload his own
server and run **one test per invocation**.
3. **MFA and user role.** The first version logged in as `manager` to
escape 2FA, and edit tests failed with "the selector does not exist" — the
screen shows the panel to a manager but **not the controls**, because only admin
edit providers. Changing the paper to simplify the test would have proved a
screen that no one uses to configure anything.

E `page.reload()` devolvia `net::ERR_ABORTED; maybe frame was detached` nesta
machine; `page.goto` solved it instead.


---

## CI caught what my environment didn't catch (PR #201)

The three mandatory checks passed the first time (`verify`, `invariants`,
`build-and-size`). `e2e` — which doesn't hold merge — failed **1 out of 51**, and was
meu:

```
navegacao.spec.ts:163 › nenhum grupo fica fora da dobra, e em 900px o menu não rola
```

I had put **the two new screens in the sidebar**, and the menu went from the fold to
900px. It's the same axis as `feedback_agrupar_cria_overflow`: grouping the menu does it
grow, and the calculation only appears when someone measures the height.

Why didn't I get it here: I ran `navegacao-registry` and `navegacao-completude`
(unitary, which checks the REGISTRATION) and not the navigation e2e, which is the only one that
measures pixel. Correct registration and overflow layout are different things.

**Correction:** both left the sidebar and follow the pattern of the other nine screens
from the IA group — reachable through the "See everything in IA" hub. Of the 12 paintings in the group, only 3
they were in the sidebar; I had made an exception for two without realizing what exception
There is a layout cost. Configuring a provider is a rare task, and whoever opens
Executions are being diagnosed (arrive via the hub or via the warning link in the Center).

Front e2e has been tweaked: port assertion now looks at the hub, not the
sidebar. `navegacao.spec.ts` green locally after fix.

### And an environmental trap that repeated itself

MFA failed again with "invalid code" — TOTP secret out of sync by me
have run the seed several times in the session. `seed-e2e-credentials.ts` again, and the
secrets start to match (I checked database × disk before concluding). And
`feedback_seed_compartilhado_rotaciona_totp`, no neighbor: I was the neighbor.
