# HANDOFF — Repairs under the doctrine of the Living System

> Document **live**. Every statement states the SHA from which it was measured. Number without SHA does not compare.
>
> Base: `origin/main` = **`b9f2ca51`** · branch `fix/sistema-vivo-operador` · worktree `DeskcommCRM-sv`
> Source: PR audit #181 ("the three roles of the agent", squash `9249e6f2`) against
> [`docs/doctrine/living-system.md`](../../docs/doctrine/sistema-vivo.md) — 13 agents, 86 finds,
> **79 survived** the skeptic, plus 8 from the completeness critic.

---

## Why is the base the main one and not the session branch

The session started at `feat/indice-de-atrito`, **111 commits ago** from main. Fixing it there would be
fix against moving target — and the main already contained the PR #181. Dedicated Worktree, created from
main, with `node_modules` real.

**There was another live session on the machine** (`397eb824`, running vitest and `test:db`). No lawsuit from her
was played, and the suites here were sequenced: saturated machine forges failure, and forged failure costs
more expensive than the one it hides.

---

## Baseline, measured before touching anything (`b9f2ca51`)

| measure | value |
|---|---|
| `pnpm test:unit` | **310 files / 3209 tests** green |
| `pnpm lint` | 0 errors, 188 warnings |
| `pnpm typecheck` | clean |
| `pnpm test:e2e` (39 specs) | **111 passed / 4 failed**, 14m1s |
| specs at `tests/e2e/` × listed on CI | **39 × 36** |

---

## Final state, measured (`8e5dcdac`)

| measure | value | against the baseline |
|---|---|---|
| `pnpm test:unit` | **332 files / 3502 tests** green | +22 files, +293 cases (55 commits from main + mine) |
| `pnpm lint` | 0 errors, 235 warnings | **0 in my files** — a dead import I left was measured and removed |
| `pnpm typecheck` | **exit 0** (measured without pipe) | equal |
| `pnpm test:db` | Operator **10/10** · shift key **4/4** · layers **8/8** | the layer ones run with the baseline in install E update |
| specs × listed | 39 × **38 spin + 1 declared out** | sum checked by gate |

> **About "clear typecheck" mid-session:** I stated this by measuring with `| tail`, which masks the
> exit code. Measured without a pipe, it was **broken** — in my file, already committed. Fixed in
> `639f0894`. The lesson is not new in this repo and I repeated it.

---

## What was fixed

### 1 · Migration 0129 dropped three warnings from Central · `2b75d51e`

`agent_inbox_items_kind_check` is torn down and rebuilt with each new kind — seven times so far — and the
implicit contract is that each reconstruction repeats the entire list. 0129 was rebuilt from a
list before 0111 and missed **`promise_unfulfilled`** (the Operator role warning),
`contact_proposal_expired` and `other`.

- **Measured:** the chain ends in **15** values; `baseline.sql` has **18**. The self-host kit never
  was hit — the one that breaks is the clone that applies migrations via the Supabase CLI, the versioned path.
- **Failure mode:** `insertInboxItem` hits 23514, the caller captures and issues `log.warn` on purpose,
  and the Central **stops receiving** the signal. No one sees error; someone stops seeing warning.
- **Proof of behavior** (Postgres real, not file reading):

  | status | values | accept `promise_unfulfilled`? |
  |---|---|---|
  | after 0124 | 17 | yes |
  | after 0129 | 15 | **no** — `violates check constraint` |
  | after 0131 | 18 | yes — `INSERT 0 1` |

- **Class gate:** `tests/unit/migrations-nao-encolhem-vocabulario.test.ts`, two assertions that
measure different things — monotonicity (the event, with justified allowlist) and
string-equals-baseline (the consequence, without allowlist). Sabotage: take out 0131 → **1**; migration
nova that shrinks → **2**. Predictions 1 and 2.
- **Toast:** gate found the **first** instance of the class, which I wasn't looking for — 0062, from
22/07, lost `followup_dead` and was repaired a day later by 0065 (`reconcile_inbox_kind_check`).
0129 reoffended *citing in her own comment* the lesson she violated: that one was about **blocks**, the
mechanism is about **lists**.

### 2 · The e2e suite did not run on a clean worktree · `fdcf7e80`

`pnpm e2e:build && pnpm test:e2e` — the documented path — died before the first test. The two
protections were canceled: `envDoE2E()` injected the environment only into `webServer`, and `env-de-teste.ts` fell into
`.env.local`, which **does not exist on purpose** in the isolated worktree. The IC didn't notice because it bypassed
two paths, one of them `cp .env.e2e .env.local` — recreating the file whose absence is the protection.

Test with a changed variable, shell without credentials (printed before running): before
`Sem credenciais do Supabase`; then **7 passed (24.1s)**.

### 3 · Target alarm lied in mixed state · `4c8cd222`

`anunciarDestino` decided the label just by `c.url`. But `dbUrl` falls into `.env.local` alone, so with
`.env.e2e` exported and a working `.env.local` on disk the API goes to local and the **Postgres to
production** — and there are 15 files that open `pg.Pool` with this value. The function created to make
visible the accidental writing did not cover the channel that the fallback puts at risk. 10 tests; sabotages 2 and
1, predicted 2 and 1; Postgres's password never goes into the log, with its own test.

### 4 · The Operator wrote to the CRM after the human took over · `ec9a6faa`

**The worst finding of the audit.** `isLeadInHandoff` kept three of the four shift handlers and **zero**
times `operator-turn`. It was not a forgotten line: the guard was put on shift *role*, and the Operator
it's a separate job that she queues. And the moment matters — the handoff is born during the shift (tool
`request_human_handoff`) or later (the "assume me" of the screen), so only the beginning of **execution** reads the
state that counts.

- Format the same as the brothers (register the reason and leave) on purpose: `followup-turn.ts:432` does
exactly that. Persisting the outcome is a separate task and applies to all four in the same way.
- **Proof:** `tests/invariants/operador-nao-pisa-no-humano.test.ts`, 4 cases against Postgres real
(baseline install + update), running **handler**, not asserting that the line exists. The two arms
of `or` have their own case, plus the case of silence **defeated** (in the opposite direction: a guard who
reading `is not null` would silence the paper forever). The first case is **vacuity guard**.
- Sabotage: clear guard → **2 failed | 2 passed**, prediction 2. Both handoff cases fall, the
control and that of conquered silence remain green.

### 5 · e2e coverage stops being typed prose · `ac026651` + `c42b6553`

39 files on disk, 36 in lists, and the step that existed to declare the gap stated "32 of 33".
The absent ones were the new ones — among them `agente-papeis-operador.spec.ts`, the screen test of the epic of
three roles, presented as 7/7 and which **never appeared in any job**.

Now there is one source per list, the summary **counts**, and `tests/unit/e2e-cobertura-completa.test.ts` stores
three properties with three failure modes: completeness, validity (filter that matches nothing leaves the job
green) and **consumption** (declaring is not executing). Sabotages: 1 + 1 + 1, each in a different test.

> **Correction of my own decision** (`c42b6553`): I saw a case from `prova-painel-provedores` pass
> and I concluded that the file was green. Wrong — 2 out of 6 failed, and case F3 could not pass CI:
> requires >50 models from OpenRouter and the catalog arrived there with 2 lines. The spec passed where the given by
> happens to exist, and it went to `FORA_DO_CI` with the measured reason.
>
> **And then it came back** (`12e32806`): main created `scripts/seed-e2e-catalogo-openrouter.ts` and the job
> went on to seed it — the seed's docstring says exactly what I had measured ("a spec measures LUCK
> from the environment"). The condition that excluded it no longer exists. Today `FORA_DO_CI` has just one item,
> `vps-fresh-onboarding`, which is P0 of the Visual QA doctrine and depends on external infrastructure.

### 6 · Two mutations silently lost the audit · `639f0894`

Found in the **logs** of the race, not when reading code: `invalid input syntax for type uuid:
"stage_classifier"` in `ai.purpose_binding_updated`. `resource_id` is uuid, `purpose` is a natural key in
text; audit is fire-and-forget by doctrine, so the recording continued, the screen said "saved" and the track
there was no line.

Looking for the **class**, the scan found a second occurrence that no one had seen:
`ai.skill_uninstalled` sent the NAME of the skill (`skill_pointers` is keyed by `(organization_id,
name)`). A DELETE losing the audit itself.

Gate: `tests/unit/audit-resource-id-e-uuid.test.ts` scans the 149 calls and demands that every `resourceId`
end in id/Id/_id i.e. `null` — **allowlist, not denylist**, with the 7 legitimate exceptions
declared and a test demanding that the orphan exception be removed.

### 7 · Three defects that only appeared when RUNNING the suite · `3ebb6ba5`

- **`escalacao-ciclo` died in 0ms** because credential re-seeding (triggered by TOTP rotation of
another session) deletes the `escalacao` block from `.e2e-creds.json`. The spec starts to seed its own
precondition. Test: I deleted the block and the test advanced from line 124 to 152.
- **The same spec triggered `tsx --env-file=.env.local`** — the file whose absence is the protection. Unique
**runnable** occurrence in repo; gate didn't catch it because its regex looks for `readFileSync`.
- **The suite destroyed versioned evidence.** `qa-agente-usa-as-maos.spec.ts` writes to
`evidence/ai-360-w4/medicao-vazamento/turnos/`, which is `projecao-conversador.test.ts`'s fixture. Without
AI key, the 10 scenarios returned HTTP 400 and the `rodou: false` stamp covered the actual shifts — the
historical leakage measurement of 30%. Three unit tests turned red and the **control
positive of them** said why. The fault now goes to `__falhou.json`, next door.
- **The gate starts measuring code, not prose:** documenting the above item *within* the spec failed the gate,
because the comment cited the two literals that the regex looks for. Comment does not execute. Control
positive after loosening: real violation injected → **2** failures (I predicted 1; there are 2 because the
file is on both batteries).

---

### 8 · The Operator's outcome comes into existence, and the warning checks before stating · `9f5a7ee7`

**P1-C3**, with C1 and C4 together (the same line of code). `runModelCall`'s return was
discarded, and from this came three defects: the outcome had nothing to persist (it became `log.info` in the
stdout of a container that the file itself declares is not a surface), the Central warning used a
PROXY — the count of promises **declared**, which is a fact about the Conversator — and stated
"the system has not yet registered compliance", a verdict that no line confirmed.

Now `apuraDonoDaPromessa` answers what the system can know: **was anyone responsible?**
(tool called this turn, or live return — reusing the SAME rule that Radar uses to say
"in flight"). It doesn't answer "was it fulfilled?", and no phrase in the product says yes.

Emission rule, with the reason for each line: `event_log` **always** (kills the silent `return` and gives
denominator to the three measurements of spec §7); timeline `promise_unowned` **only** when there is a promise without
owner (discipline of `diffCheckpoint` — shift in which the role acted already generates the activities of
his tools); Central using the same criteria **minus** the handoff (whoever took over has the conversation
in front). `insertInboxItem` won dedup for `kind + ref_id`.

Sabotages: I predicted 2/1/1/1 and measured **2/1/2/1** — the third failed more cases than expected because
my sabotage returned an empty list and dropped two cases, not one. I got the prediction wrong, not the
mechanism.

### 9 · The third role exists on the screen · `da6c250e`

The **P5-C6a**. The chain of ten conferences was running and the business owner didn't know — the gates were just
appeared in a closed `<details>` within a test result. Now there's the tab
**"Check before sending"**, with the ten in the order in which they rotate, what each one protects, and
**no switch**: nine do not turn off and the screen says why in one line each; the two that
cost a model query they say the cost and that the decision lives on the server — instead of a switch
that the screen records and the engine ignores.

The presentation list is duplicated by necessity (the chain module drags `pg` and the adapter
channel for the bundle), and what prevents the duplicate from lying is a test that matters
`BEFORE_SEND_GATES` and fails in both directions.

**Corrected a false justification for the plan** instead of inheriting it: he ordered to use service role
because `before_send_traces` "has no policy for authenticated" — it does, and the positive control is
`llm_calls`, in the same loop as the baseline, dealing with the session client in production. The aggregation of vetoes
It's for the next round, and will come with a session client.

**Sabotage found a test of mine that promised too much:** the case "shows all the conferences of the
string" is self-referential (renders from the list, compares with the list) and remained green when I removed one
conference. Renamed for what it actually measures.

### 10 · The two layers that cost money become the organization's choice · `d41e5133`

**P5-C6b**, who was left out yesterday for not being honest on his own. The order was the point: the engine
started reading the choice **first**, at the THREE points of consumption (two on the Conversator's turn, one on the
deterministic re-entry — which goes through the same chain and had to honor the same preference), and only
then the switch came into the screen.

**Three states, not two.** Without a line, the environment is worth it: applying the migration does not change the behavior
from those who have already decided on `.env`. Collapsing into a boolean with default `false` would turn off both layers of
every installation that had them turned on, on the day of deployment, in silence.

Complete triple (0142 + appendix before anon scan + MANIFEST), `layer` no CHECK on exception of
open vocabulary, route with session client letting RLS do the tenancy.

### 11 · The three measurements from spec §7 exist, and are on the screen · `d41e5133`

They leave the `event_log` that the C3 started recording — the payload was chosen so that each one is a
count, not a scan. **"Paid off" became "assumed"**, because the system doesn't know whether the promise
was fulfilled; publishing "paid off" would be the same defect as the old notice, in the form of a number.

### 12 · The WIRING gate — the gap that sabotage found · `2cbe84f5`

I undid the reading of the choice in the engine and ran the entire network: **13 tests, no reds**. The test
pure kept the rule, the invariant the schema, the component and e2e the screen — and no one kept what
connect one thing to another. Without this gate, the switch could return to being decorative in a refactor, which
it is precisely the defect that 6b exists to avoid committing.

### 13 · The shift key, conditional queuing, and failure silence · `01069858`

**P2**, four of the seven repairs. The Operator's reading was "latest in lead": between the end
of shift N and the job claim of Operator N fits the entire shift N+1 (the queue orders by `run_after`, the
Operator job is born with `now()` and the inbound with `now() + 8s`), so he woke up reading the declaration
N+1 — same promise executed twice. The key always traveled in the payload and was used only as a field
log: class **"key present, key not used"**.

Also: queuing became a decision (it was implicit in "always", and cost one job, one slot
competition and the lead's place in the claim per shift, even with the role turned off — the default); the failure to
queuing became a warning in Central instead of a log line; and the two sentences that the repo stated and the
code denied they left.

**I fixed the neighboring network fixture**, without which it would measure nothing: the checkpoint had
`job_id = null` and reading by key would not find it.

Sabotages: I predicted 1 and 2, and measured **1 and 3** — the orphan-turn case also depends on the key, and I did not
I counted on him.

### 14 · The second shift enters the map, and the gate loses its blind spot · `8e5dcdac`

The **P4**. The map said "chain of 7 gates" (there are 10) and one model call per message (there are 2), and
I didn't know about the second round. 21→24 nodes, 26→33 edges, 10→13 bands, each edge with evidence in
file:line. The gate filtered `.architecture.json`, so **I did not look at the turn map** — that was
That's why the sentences got old.

Two things that sabotage taught: the finished artifact **reproduced** the phrase "unconditional" that the C4
I had just fixed it (the P4 defect within the P4 itself), and the first version of my gate
did `includes` in the entire JSON — passed with the Operator node deleted, because the kind name appears
in the prose of a card. Accepting mention instead of play is measuring proxy.

## Complete screening of the 4 e2e failures

| spec | cause | action |
|---|---|---|
| `degradacao-silenciosa:84` | **expected failure** — `test.fail()`, gap ratchet declared. Appears with ✘ and does not count as failure | none; the turnstile is working |
| `escalacao-ciclo:128` | fixture deleted by re-seed + `--env-file=.env.local` | fixed (`3ebb6ba5`) |
| `prova-painel-provedores:77,139` | F3 requires model catalog that CI does not seed | declared in `FORA_DO_CI` with reason (`c42b6553`) |
| `vps-fresh-onboarding:111` | WAHA + Redis + Resend + Nuvemshop | remains out, declared — is the P0 of the Visual QA doctrine |
| `olhar-telas-do-epico:110` | **429 on all 7 screens** — this app was not limiting at all: it was the Sentry SDK sending 2 release health sessions via navigation to the community DSN, whose organization was suspended due to quota (`x-sentry-rate-limits: 60::organization:suspended`, empty category = all) | fixed (`77b4a486`) — see section below |

---

## The 429 that was not limiting — and the three hypotheses that fell

It is worth recording because the cost was all in the **instrument**, not in the defect.

> **Independent convergence, logged because git doesn't log it.** While this
> media front, another session got to the SAME root cause and merged into `main` the
> `a60cae2d` (PR #220): `SENTRY_DSN: "off"` in the e2e workflow and `perf.yml`. The merge
> from `main` into this branch **there was no conflict** — both corrections match
> different regions of the same file — then the duplication would go unnoticed. The two
> fixes are complementary: his turns off telemetry **in the CI environment**; the
> here fixes **the product**, which sent a session for every self-host installation. None
> makes the other one expendable, and my green run didn't piggyback on his (the branch didn't
> had his lines; the green came from `.env.e2e`'s generator).

The spec charges "the screen does not spit out an error on the console". It failed with 429 on the 7 screens, and the
message that the browser gives for a blocked request is `Failed to load resource: the
server responded with a status of 429` — which **doesn't say who responded**. The spec
discarded `m.location()`, the CI report does not store a trace, and thus the only copy
of the address died in the listener. Three runs were spent guessing the owner of a 429
whose URL the test itself had at hand.

Hypotheses debunked by measurement, in order:

1. *"part 2 is overloaded"* — dropped from 69 to 53 tests, byte-identical failure.
2. *"previous specs exhaust the counter"* — put first, counter
   clean, same 7 screens out of 429, including the first one. (And `workers: 1`, then the spec
   it actually ran isolated.)
3. *"is the fallback in memory of the limiter"* — that was the clue I left written in the
   workflow. **Measured in real job: 120 drops to memory, 103 to bucket
   `auth:login:ip`, against a ceiling of 1000.** The limiter did not stop anything; the fallback is
   by key and by window, and it was correct.

With the URL captured, the owner appeared in the first measurement: `/monitoring`, the tunnel of
Sentry. Path of 7 screens: 19 requests, 17 responses, **all 429**, and the body of
each envelope was `{"type":"session"}` with `errors: 0`.

**The root cause is a stated policy that was not in effect.** `isCommunityDsn`
says "in the community Sentry, only error", and two taps were turned off
(`tracesSampleRate`, `replaysSessionSampleRate`). The third was left out of account:
`browserSessionIntegration` is **default** of `@sentry/browser`, with
`lifecycle: "route"` — each navigation closes one session and opens another. It passed because
`integrations: [x]` **add** to SDK defaults; only the form of function replaces them, and
This difference does not appear in type, in lint, or in tests that do not open a browser.

Fixed `77b4a486`: `integracoesDoCliente` strips `BrowserSession` when DSN
is that of the community (and keeps everything for those who point out the Sentry itself — same asymmetry
sampling); `init` passes the function; `.env.e2e` generator writes
`SENTRY_DSN=off`, because the suite cannot send data to the project's production Sentry
nor depend on the billing status of a third party. **Accepted and declared consequence:**
with `off` the suite stops exercising politics, so whoever guards it is
`tests/unit/sentry-comunidade-so-erro.test.ts` (9 cases; predicted sabotage 2/2/1/1 and
measure 2/2/1/1).

Behavior test, same route and with the community DSN still active: **0
requests to the tunnel** (there were 19) and green spec at 44s.

**What this leaves open, and it's not small:** while the Sentry organization
is suspended, the community telemetry that justifies the default DSN **does not deliver
nothing** — real installation error is discarded in ingest. This is an account decision,
outside the code.

---

## Measured and NOT fixed (declared, not hidden)

| # | what | why did you stay |
|---|---|---|
| 1 | **`followup.scheduled` loses audit** — `api_audit_log_actor_api_token_id_fkey`, 2× in the race | I investigated and the obvious hypothesis is **wrong**: `revokeEphemeralToken` does `update revoked_at`, don't delete, and the FK is `ON DELETE SET NULL`; no repo code deletes from `api_tokens` (probe with positive control: 11 files use table). It's a token id that never existed, and I haven't been able to establish the cause. Keep the evidence, without a story on top |
| ~~2~~ | ~~Operator outcome is not persisted~~ | ✅ `9f5a7ee7` |
| ~~3~~ | ~~The notice of promise states without verification, and without dedup~~ | ✅ `9f5a7ee7` |
| ~~4~~ | ~~The third role does not exist as a role~~ | ✅ `da6c250e` (6a) + `d41e5133` (6b, with the engine reading the choice) |
| ~~5~~ | ~~The live map did not receive the Operator~~ | ✅ `8e5dcdac` |
| 6 | **Projection never builds on a real agent** — `turnoProjeta` requires zero catalog tools; the "meet" package has 18 and 17 survive step 6 | **P2-C5, and the skeptic FAILED the execution plan** (the proposed test was self-referential; the fix changes the prompt of every packaged agent and requires proof per real turn, DoD 12). Redo it with all 4 of its ties before applying it — it’s not a fix for the day before PR |
| 9 | Raw identifier in the prompt: index of notes by uuid (P2-C6) and the `case_id` announced in the prose (P2-C7) | planned and reviewed; C7 is applicable alone, C6 changes the format that published agents have already learned (tolerance to both formats is part of the fix) |
| ~~7~~ | ~~The three spec metrics §7~~ | ✅ `d41e5133` — on the paper panel |
| 8 | No production shifts observed with real worker | there was no AI key on this machine |

---

## What to do next, in order

Five complete plans, each already run by a skeptic (root cause, editing, testing, sabotage with
predicted count and copy in pt-BR). **Order between partitions matters** because P5 and P3 consume data that
P1 and P2 create.

**P1 — the Operator handler** (`operator-turn.ts`, `repository.ts`, `agent-inbox-copy.ts` + triple)
1. `insertInboxItem` gets optional dedup key — right key is `kind + ref_id + status='open'`, not `kind` org-wide (that would swallow the promise of another conversation)
2. ~~handoff guard~~ ✅ `ec9a6faa`
3. the outcome comes into existence and the warning begins to **find** before asserting — capture the return of `runModelCall`, read the tool calls by `steps` (never `result.toolCalls`, which is just the last step)
4. `sem_agente` stops jumping before checking (this is the fresh installation path)
5. the Operator's capacity failure gains its own kind and voice — **atomic**: migration (now **0132**, 0131 is mine) + appendix in the single baseline block + MANIFEST + union TS

**P2 — the trigger, key and identifier in the prompt**
1. the Operator reads the checkpoint **of his shift**, using the key he already travels (`origin_job_id`, currently used only in logs)
2. with the paper turned off, the shift does not queue anything (today every installation pays +1 job per shift, occupying the *lane* of the lead)
3. failure to queue becomes a warning in the Central
4. the two false statements leave the repo
5. the projection stops being a shift switch and becomes an identifier allowlist
6. note index cites note by nickname, not by uuid
7. the test now measures the **assembled prompt**, not the pure function

**P3 — enforcement** (1 and 2 ✅ done; 3 to 6 left: map gate amplitude, security guard gate
handoff in every handler, dead member gate, dedup gate in Central)

**P4 — the living map** (4 items) · **P5 — the paper appears on the screen** (8 items, with C6 being the Security panel)

---

## Rules on this front

1. **Commit before sabotage.** I missed two fixes for one sabotage `git checkout` on this one
   session — the lesson was already written and I repeated it.
2. **Predict the number of failures before running.** Failing less than expected gives you away
   redundant mechanism; disapproving more indicates that you did not understand what you called.
3. **Exit code without pipe.** `cmd | tail` returns the exit of `tail`.
4. **Loosening the gate requires positive control** proving that it still bites.
5. **Absence probe needs positive control.** `grep` for a guessed name returns 0 and is
indistinguishable from "does not exist" — happened twice here (the glob that zsh ate, the regex
`\bid\b` that doesn't match `leadId`).
