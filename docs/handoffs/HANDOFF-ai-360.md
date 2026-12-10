# HANDOFF — AI 360

> Document **live**. Powered by every progress, every bug found and every bug fixed.
> Every assertion states the **short SHA** from which it was measured. Number without SHA does not compare.
>
> Contract and reasons: `docs/handoffs/BRIEFING-ai-360.md` — read before touching code.
> Branch: `feat/ia-360-mcp` · Base: `origin/main` = `687716a`
> Maestro's Worktree: `/Users/rafaelmelgaco/DeskcommCRM-ia360`

---

## Measured baseline (SHA `687716a`, clean tree)

| Measure | Value |
|---|---|
| Tools in the catalog MCP | 16 (9 read, 6 write, 1 handoff) |
| Tables in `baseline.sql` (dump + appendix) | ~100 |
| Tables reachable by the 16 tools | ~8 |
| Tools de follow-up (anti-morte, invariante 4) | **0** |
| Archive/terminate operations exposed to AI | **0** |
| Engine native tools out of catalog and invisible on screen | 7 |
| Tool ceiling per agent | 20 (`lib/ai/agents/validation.ts`) |
| `pnpm typecheck` | limpo |
| `pnpm lint` | 0 errors / 170 warnings (pre-existing) |

**The 7 shadow tools** (they exist in `lib/agent-engine/agent/inbound-turn.ts`, the human cannot even see
configura): `get_lead_context`, `search_knowledge`, `send_message`, `update_lead_state`,
`save_lead_note`, `get_lead_note`, `request_human_handoff`.

**Architectural find that makes everything cheaper:** `lib/mcp/tools/catalog.ts` is **single source** for three
consumers — the external MCP (`/api/mcp`), the screen's native runtime (`lib/ai/runtime/tools.ts`) and the
sales harness (`lib/agent-engine/edge/crm/mcp-tools.ts`). A new capacity enters **a**
place and serves all three.

**Strategy-changing finding:** there are ~140 routes in `app/api/v1/` that already contain the
business. The tool is a thin facade on them (Decision 4 of the briefing), never reimplementation.

---

## Progresso

### Wave 0 — catalog contract · COMPLETED

**Delivered by:** Maestro ("Assistant and Tests" terminal)

What changed:

- `lib/mcp/tools/packages.ts` (new) — client-safe presentation layer: the 6 packets per
journey (`atender`, `vender`, `reter`, `escalar`, `organizar`, `evoluir`), the 3 risk levels
(`seguro`, `atencao`, `critico`) and the rule `entraPorPacote()` — capacity `critico` is never
linked by packet, requires explicit human marking.
- `lib/mcp/tools/catalog.ts` — `McpToolCatalogEntry` gained `rotulo`, `explicacao`, `oQueToca`,
  `risco`, `pacotes`. All 16 existing tools filled in in pt-BR. No `name` renamed
(Decision 3 — wire contract preserved).
- `tests/unit/catalog-tools-leigo-friendly.test.ts` (new) — the pillar 3 mechanical gate.

**Observed evidence:**

```
pnpm vitest run tests/unit/catalog-tools-leigo-friendly.test.ts
 Test Files  1 passed (1)
      Tests  53 passed (53)

pnpm typecheck  → limpo
pnpm lint       → 0 errors, 170 warnings (todos pré-existentes na main)
```

**Sabotage (green at first doesn't prove anything).** I applied three defects on purpose and confirmed
that each fails the right test:

| Sabotage | Failed test |
|---|---|
| `rotulo: "crm_search_contacts"` (leaked technical identifier) | `crm_search_contacts tem rotulo em portugues de gente` |
| `explicacao: "Abre o lead."` (short + jargon) | `crm_get_lead explica o efeito, nao o codigo` |
| reading tool announced as `risco: "critico"` | `o risco anunciado ao humano bate com a categoria tecnica` |

Result: `Tests 3 failed | 50 passed (53)`. Reverted afterward; passing state restored.

**Debt declared in the test itself:** packages `reter` (Do not lose the customer) and `evoluir`
(Learning and evolving) are born **empty** — there is no capacity for follow-up or
knowledge in the catalogue. That's exactly the hole this epic exists to close, and that's rape
most serious of the baseline: invariant 4 of the doctrine ("nothing dies without a next step") has no
like being fulfilled by an agent who can't schedule a return.

The test lists this debt explicitly and has a **second guard** that fails if the list
get old — if the wave delivers the tools and no one takes the debt package, the test accuses.

### Wave 4 — Organize the operation · IN PROGRESS

**Terminal:** MaestroConexoes · worktree `/Users/rafaelmelgaco/DeskcommCRM-ia360-w4-organizar`
· branch `feat/ia-360-w4-organizar` · base `99cd0fc` (contains `origin/main` = `687716a`;
`git log HEAD..origin/main` empty, measured before starting).
### Wave 1 — the human panel · COMPLETED

**Delivered by:** Architect (worktree `DeskcommCRM-ia360-w1-painel`, branch `feat/ia-360-w1-painel`)
**Commits:** `ddb53bd` (route) · `259567e` (screen) · `032f038` (observability) · `41e61b2` (test on screen + live map)

#### What changed

**1. The route serves the human layer** (`ddb53bd`)
`app/api/v1/mcp/tools/route.ts` assembled the response only from the handlers, which carry half
of the MODEL. Now `lib/mcp/tools/catalog-servido.ts` joins the two halves for `name` and **refuses
serve handler without catalog entry** — serve with empty label pushes the defect to the
owner of the clinic, where he appears as a monospaced id inside a card. New fields in the wire:
`rotulo`, `explicacao`, `o_que_toca`, `risco`, `pacotes`.

**For the other waves:** the `tests/unit/catalog-servido.test.ts` test holds the bijection in BOTH
senses. Catalog entry without handler causes `tool_ids` to accept the id, the agent to be published and the
runtime discard ability silently (`pickToolsFromMcp` does `if (!def) continue`) — the human
sees something on the screen that never reaches the model. If you add input, add the handler.

**2. The screen per journey** (`259567e`)
`ToolPicker.tsx` rebuilt. Default path = the 6 packages; advanced mode = checkbox by
capacity with the form (label, explanation, what it touches, risk) and the technical `name` just there.

The rule **doesn't** live in the component: `lib/mcp/tools/selection-by-package.ts` is a pure function over lists
name. What does it hold, besides `entraPorPacote`:
- turning off a package takes with it its ability `critico` **—declaring that the journey is over and
getting the right to send WhatsApp is the worst possible surprise (failed closed);
- what belongs to another package still connected survives, otherwise disconnecting one would empty the neighbor;
- package only with critical capacity never appears "connected".

The ceiling of 20 went from the magic number in three places to `TETO_TOOLS_POR_AGENTE`, which
`lib/ai/agents/validation.ts` matters: the ceiling that the screen shows is what the server refuses.

**3. The use of capabilities, which was dead log** (`032f038`)
`api_audit_log` had recorded `mcp.tool_called` since Spec 11, but **no screen read it**. New tab
**Capabilities** on the agent page: by capacity, uses, failures, how many came from testing, last
time — and the recommendation of what to do (invariant 5). `fn_agent_tool_usage` (migration **0103** +
appendix in baseline + MANIFEST) does the aggregation in the database; the link is
`api_audit_log.request_id = ai_agent_runs.id`.

Measured at pg17 with 708,020 audit lines (10.2% tool calls) and 36,000 runs, best of 3:
**345.7 ms** without window on the audit side · **224.0 ms** with window on both sides · **165.0 ms**
with a dedicated partial index — the index was **not** adopted (audit is write append-only
very high; 60 ms on a tab does not pay for maintenance on the entire INSERT). The measurement is in the migration as
baseline.

#### Observed evidence (SHA `032f038` + proof on screen in working tree)

```
pnpm typecheck                     → limpo
pnpm lint                          → 0 erros, 170 avisos (a MESMA linha de base da Wave 0;
                                     nenhum aviso em arquivo desta wave)
pnpm vitest (4 arquivos da wave)   → 44 passed
pnpm test:unit (suíte inteira)     → 1986 passed | 1 failed (1987) — ver nota abaixo
pnpm test:db                       → 419 passed | 1 skipped (63 arquivos)
                                     install (ON_ERROR_STOP=1) + update do baseline verdes
E2E em tela (Playwright, chromium) → 5 passed (45,2s)
```

**Over the 1 red of `test:unit`, without rounding to green.** In three rounds
of the entire suite on this machine, **different files failed each time**
(`lib/ui/icons`, `TeamMembersClient`, `_mapping`, `composer-emoji`) — all tests
of component overflow time (43s, 17s, 15s, 4.5s) while build, docker and E2E
they fought over the machine. Each one **passes alone** (measured: the first three together,
23 passed in 15.7s; `composer-emoji`, 1 passed in 5.9s). And none of them reference
any file from this wave — `grep` by `selecao-por-pacote|catalogo-servido|
uso-de-capacidades|UsoDasCapacidades|ToolPicker|AgentTabs|AgentForm|mcp/tools`
in all four: no occurrence. Wave's 4 test files passed all
the rounds. **I do not claim 100% green suite on this machine**; I say that red
it is for load and not for this wave, and the CI (dedicated machine) is the one who gives the word.

Visual evidence versioned in `evidence/ai-360-w1/`:
![capacidades por jornada](evidence/ai-360-w1/w1-capabilities-by-working-hours.png)
![package linked without shipping](evidence/ai-360-w1/w1-package-enabled-without-send.png)
![advanced mode](evidence/ai-360-w1/w1-modo-advanced.png)
![uso das capacidades](evidence/ai-360-w1/w1-capability-usage.png)

#### Sabotage (first green doesn't prove anything)

| Sabotage | What disapproved |
|---|---|
| `entraPorPacote` → always `true` (unit) | 6 of 19, incl. "calling Answer does not give the right to send WhatsApp" |
| `desligarPacote` doesn't take criticism | 1 of 19 |
| `estadoDoPacote` counting the review | 2 of 19 |
| junction serving empty token instead of throwing | 1 of 7 |
| entry removed from catalog | entire file fails import |
| signal precedence inverted | the 2 cases of precedence |
| `fn_agent_tool_usage` no agent filter (Postgres real) | 6 of 6 |
| ditto, without `action` filter | 4 of 6 |
| ditto, `em_teste` fixed to 0 | 1 of 6 |
| **`entraPorPacote` → `true` + rebuild + E2E ON SCREEN** | **the case of WhatsApp failed on the screen** |

The last one is what matters: unity proves the function, only the screen proves that the function is the one that the click
calls.

#### Findings (two of my defects, caught by the test on screen)

1. **The recommendation stated a cause that is not always correct.** "Used without being turned on" it said
   "this is the case of the request for human help" — true for the self-injected handoff, a lie for a
   capacity that was **turned off after** it had already been used. Corrected to name both
   hypotheses. It only appeared because E2E ran against a scenario where the second hypothesis existed.
2. **A test of mine passed by luck.** The persistence case read the initial state of the DOM before the
   configuration load, compared `[]` with `[]` and passed — and still left the next scenario
   different case. Now wait for the ceiling consumption to stabilize and return the scenario via seed.

#### QUALITY pass (not functioning) — and what she thought

E2E responded “does it work?” It was missing "was it good?". `tests/probe-capability-quality.ts`
measures what green test doesn't see: real overlap (`elementFromPoint`), contrast
(WCAG AA), width, keyboard, dark theme and error state. Final round: **0 defects,
7 OK, 3 declared non-conclusive**.

**The probe lied three times before getting it right, and this is the most useful record here:**

| what she said | why was it fake | what fixed it |
|---|---|---|
| "something covers the card" (3 points) | `elementFromPoint` outside the viewport returns `null`, and I would read `null` as "covered" | scroll to the element + just measure point inside the frame |
| "does not show error message" | `isVisible()` **does not wait** — his `timeout` does not make the locator wait | `waitFor({state:"visible"})`; the screen shows the message in **96 ms** (500) and **901 ms** (network down, 3 attempts) |
| "OK contrast" with **2** samples | empty sample approval | wider selector + guard that fails sample < 10; now **14 measures**, none < 4.5:1 |

**A REAL defect, mine, and the fix:** the agent detail tab queue went from
5 to 6 (I added "Capabilities") and, at 390px, it averages **814px** — the entire page
rolled horizontally. I isolated ancestor by ancestor: the decision was made by the container of
content of `AppShell`, with the `min-width: auto` that every flex item has. Two lines:
`min-w-0` on `AppShell` and `max-w-full overflow-x-auto` on `TabsList`.

Measured later, in various widths (horizontal page overflow):

| width | before | after | tabs |
|---|---|---|---|
| 1440 / 1280 / 1024 / 900 | 0 | 0 | cabem |
| 768 | 0 | **0** | roll inside the box itself |
| 600 | — | 2 | rolam |
| 390 | **476** | **212** | rolam |

The 212px that remain in 390px **are not from this screen**: the list of agents, which is not
My, it blows out the same 212px. It's the floor of the app.

The fix was on `components/ui/tabs.tsx` and `AppShell`, not on my screen, so
purpose: **all** `TabsList` of the app had the same fragility, and only fix where
I bumped into would leave the sisters broken with a "it's been dealt with" alibi.

**I found it NOT to be mine and I didn't fix it** (`evidence/ai-360-w1/w1-finding-390px-fixed-sidebar.png`):
at 390px the app is unusable — the sidebar is fixed at **240px** and does not collapse, leaving
~150px of content, with one-letter-per-line form fields. Valid for all
product screen, not just this one. Measured breakpoint: **768px is the smallest usable size**
(overflow 0). This is a product decision (the DeskcommCRM is an operation tool in
desktop?) and messes with everyone's shell — **item for Maestro**, not wave repair.

Regression of the two fixes: `capacidades-do-agente` + `navegacao` = **14 passed** (the
The second is precisely who measures the sidebar, folding and menu scrolling).

#### Discovered screens + proof with REAL AI (Maestro's request)

Two screens of the epic had no spec at all: `ai/agents/new` and `ai/usage`. Now they have
(`tests/e2e/new-agent-and-usage.spec.ts`, **5 passed**), and the agent is created **by
form**, not seed — the difference between proving that the screen works with data
planted and prove that someone gets there alone.

**The entire cycle with real AI.** With Rafael's real key, registered **by
screen** of credentials, agent created **by screen** with `openai / gpt-5.6-terra`:

```
turno real: status completed · 6.760 ms · 9.652 tokens in / 210 out · 3 cents
a IA escolheu sozinha:  crm_list_pipelines  (16:24:46)
                        crm_list_leads      (16:24:48)
o painel da W1 mostrou as duas, marcadas "só em teste" (o run era dry-run)
```

This is the closure of the handle that the wave exists to do: **I configured it on the screen → the AI
real decided to use → I see what she used**. Evidence: `evidence/ai-360-w1/w1-ai-real-usage-in-dashboard.png`.

**A flaw of mine that only the real AI revealed.** Two minutes after creating the agent, the
panel said *"7 capabilities ask for your decision"* and recommended **turning off** what the
owner had just called — because "never used in the last 30 days" treated
new configuration and abandoned configuration as the same thing. The sentence was right
about the given and wrong about the world. Corrected with the `recem_ligada` sign, which compares the
age of the configuration with the window; the route passes `created_at` of version. After the
repair, on the same screen: **"1 ability asks for your decision"** — the only one that actually
failed. Tested with an injected clock (`agora`), not the machine clock.

**Finding for those who take care of the pipeline:** in the same real shift, `crm_create_stage` ("Create
step in the pipeline") appears as *always failing* — 1 attempt, 1 failure. The AI tried and failed
it achieved. I didn't investigate: it's not from W1, and the panel now makes this visible, which was the
objetivo.

**Language finding, and it contradicts pillar 3 of the epic.** The create agent screen is
**bilingual**: the capabilities block speaks to the clinic owner, and the rest of the same screen
talk to engineer — *"Max steps"*, *"Token budget"*, *"Max cost (cents)"*, *"Provider"*,
*"System prompt"*, *"History (msgs)"*, *"Competition: 1 per conversation"*, *"Filter by
regex"* with the example `(?i)\b(pedido|status)\b`, *"Higher priority = evaluated first
by the dispatcher"*, *"Allow handoff via tool"*, and the title *"New agent"*. Pillar 3
it was applied to a block and not to the screen. I didn't correct it: it is product scope and touches fields of
other waves — **item for the Maestro**, with the capture `evidence/ai-360-w1/w1-new-01-screen-of-create.png`.

**What this spec DOES NOT achieve, stated:** the status "I installed it now and I don't have
credential nor number". The first version tried to assemble it by intercepting the listings in the
browser and **passed without measuring anything** — the page is a Server Component, the queries
happen on the server. A real setup requires zero organizations, which this database does not
he has. What remained in place is what can always be charged: the screen requires a credential and
number, so you have to offer a link to get both — and it does.

**Process cost that got in the way (for the epic, not for me):** the admin's TOTP was
rotated by another front **three times** during this session, each time knocking down a
entire battery with "MFA failed" — a symptom that doesn't sound like what it is. Add to this one
second stumbling block: consecutive logins reused the **same code** within the window
30 s and the server refuses replay (replay protection). The helper for this spec now
never resends the code from the previous window.

#### The bilingual screen, resolved (Rafael's request)

The previous finding was that pillar 3 had been applied **in a block** and not on the screen.
Now it has been applied to the entire screen, on three screens:

| where | before | now |
|---|---|---|
| create agent | "Identification" · "Template & credential" · "Provider" · "Session" | "Who is this agent" · "The intelligence he uses" · "Artificial intelligence company" · "Connected number" |
| limits | "Max steps" · "Token budget" · "Max cost (cents)" · "History (msgs)" | "Security brakes": "Actions per service" · "Text volume per service" · "Maximum cost per service (cents)" · "Previous messages he reads" |
| priority | "Highest priority = evaluated first by dispatcher" | "When more than one agent can handle the same conversation, the one with the highest number tries first. If you only have one agent, you can leave it as is." |
| triggers | "Events" · `message` · "Filter by regex" with `(?i)\b(pedido\|status)\b` · "Competition: 1 per conversation" | "When he takes action" · "A new message from the customer" · "Only respond when the message talks about something specific" with `pedido\|status\|orçamento` · "One at a time per conversation" |
| handoff | "Human handoff" · "Allow handoff via tool (agent decision)" | "Pass it on to a person" · "Let the agent call a person when he realizes it's not his case" |
| use of AI | "Invocations" · "Handoff rate" · "p95 latency 17,621 ms" · "Tokens / day" | "Services with AI" · "Passed to a person" · "Response time 16.2 s" · "Volume of text processed per day" |
| keys | "BYO (Bring-Your-Own) keys by provider. Encrypted at rest (AES-GCM)" | "The artificial intelligence account is yours: you hire it directly at Anthropic, OpenAI or Google and paste the key here." |

**Two changes that are not translations are fixes:**

1. **Validations stopped showing.** The newly opened form displayed "Name
required." in red before the person types anything. Now they are
instructions — "Give this agent a name" — same behavior, different tone.
2. **The budget stopped promising protection that does not exist.** Without a defined limit, the
The screen said "R$ 0.00 of —" and, next to it, "pause at 100%" — 100% of a non-existent ceiling.
   Agora: "No set limit — the AI won't stop on its own because of expense."

**A defect that I created myself and caught before committing:** I changed the title of the
graph for "Response time per day (seconds)" and the axis remained at
milliseconds (24,000 on the side). Title and ruler disagreeing is worse than both in
jargon. Corrected in the axis and tooltip.

**Declared residue:** the instruction field counter still says "~21 tokens".
`lib/ui/TokenCounter.tsx` is shared with other screens outside the scope of this wave,
and "token" has no established translation — changing it there moves a screen that isn't mine.

Final jargon scan on visible text (`TreeWalker` over text nodes, skipping
`script`/`style` and unboxed elements) in `ai/agents/new`, `ai/usage` and
`ai/credentials`: **clear** on all three. The only remaining marriage is the name of a
credential created by the test seed — data, not interface.

Proof: `evidence/ai-360-w1/w1-pt-01-create-agent.png`, `evidence/ai-360-w1/w1-pt-02-usage-of-ai.png`, `evidence/ai-360-w1/w1-pt-03-keys.png`.
`pnpm typecheck` clean · `pnpm lint` 0 errors · E2E of both screens **10 passed**.

**And the E2E login now recovers on its own** (`tests/e2e/helpers/login-admin.ts`):
when another workstream rotates the TOTP factor in this shared database, it reseeds
once and it follows, instead of dropping the battery with "MFA failed". The time budget
of the describes rose to 240 s to fit this recovery.

#### Things that W1 was NOT able to prove (declared on purpose)

- **Refusal of the ceiling of 20 is not achievable by the screen today.** The catalog has 16 capacities and
connecting everything gives less than 20 — the refusal path exists, has a unit test, and only becomes reachable
when W2/W3/W4 deliver. What the screen proves today is **consumption** ("11 of 20").
- **`lib/database.types.ts` was not regenerated** to include `fn_agent_tool_usage` (would require
connection to remote Supabase project). The route uses the admin client, which is untyped — there is no error
type today, but whoever regenerates types must include it.

#### Two things that hinder anyone who runs E2E later

- **Configure requires `admin`, not `manager`.** `page.tsx` passes `readOnly` when `role < admin`, and
  the entire form is disabled (the switch resolves to `<button disabled>`). It's RBAC
  pre-existing; the spec logs in as admin with TOTP. The **Capabilities** (observability) tab is
  `manager`, and the route was written with this ruler on purpose.
- **The four waves share the same Supabase location.** `seed-e2e-credentials.ts` **rotates the
  factor TOTP from admin** and rewrites `.e2e-creds.json`. When another wave runs this seed, the secret
  of your session becomes invalid and admin login fails with "MFA failed in 2 attempts" - symptom
  that doesn't look like what it is. Run the seed immediately before E2E.
- **`update` from baseline issues `ERROR: relation "idx_crm_leads_org_expected_close_overdue" already
  exists`** (pre-existing, not from this wave). The symptom is valid: whoever updates a clone sees red in the
  terminal and gets scared.

  **Attribution correction (it was mine, and it was wrong).** I wrote that it was a `create index` without
  keep **in the appendix**, and I proposed a one-line forward-fix. `@Assistente e Testes` measured and
  pointed out the dump; remedi in `43639f5`, clean tree: the index is on **line 2410** and the appendix only
  starts at **3987** — it's from `pg_dump`**'s **dump, not the appendix. Count per part:

  | part of the baseline | indices | with `if not exists` | tables | with `if not exists` |
  |---|---|---|---|---|
  | dump (1–3986) | 112 | **0** | 38 | 38 |
  | appendix (3987–8844) | 74 | 74 | 60 | 60 |

  In other words: **an `if not exists` on a line would make the error on that line disappear and leave 111 the same** —
  The forward-fix I proposed was the fix by instance of a class problem. It is also because
  This is what `update.sh` runs without `ON_ERROR_STOP`: with an unguarded dump, reapplying to the database
  existing **must** tolerate error. This is design, not carelessness.

  A refinement about the dump, for anyone measuring it: it's not that "no `create` of the dump has a guard"
  — the **38 tables have** `CREATE TABLE IF NOT EXISTS`. Those who don't have it are the **112 indexes**. It matters
  when checking the `ERROR` count of `update`: the floor comes from the indexes, not the tables.

  Real fixing is changing how the kit generates or consumes the baseline — bigger than a line and bigger
  than this epic. The `@Assistente e Testes` is measuring how many `ERROR` the `update` actually emits and
  opens own item. **No one changes this within IA 360.**
### Wave 2 — Don't lose the customer (package `reter`) · COMPLETED

**Delivered by:** DevVivo · branch `feat/ia-360-w2-reter` · worktree
`/Users/rafaelmelgaco/DeskcommCRM-ia360-w2-reter` · base `99cd0fc`

| Measure | Before (`99cd0fc`) | After (`02904498`) |
|---|---|---|
| Return capabilities in the catalog | **0** | **6** |
| Package `reter` | empty (declared debt) | filled in, out of debt |
| Human's door to cancel a single return | **didn't exist** | queue → `POST /ai/followups/promises/:id/cancel` |
| Situations distinguishable from a return | 2 (`agendado`, `enabled=false` ambiguous) | 3 (`agendado`, `disparado`, `cancelado`) |
| Closing business emits activity on the timeline | **no** | yes (`demand_closed`) |

**The six capabilities** (`lib/mcp/tools/catalog/retention.ts` + `lib/mcp/tools/retention.ts`):
`crm_schedule_followup`, `crm_cancel_followup`, `crm_list_followups`,
`crm_list_at_risk_leads`, `crm_close_demand` (**critical** — never included per package) and
`crm_propose_reactivation`. All with `requiresRole: "agent"`, because it is with `role:agent` that the
agent runtime configured on the screen issues the ephemeral token — requiring `manager` would deliver a
capacity that appears on the screen, the human turns it on, and the server silently refuses.

**The rule became one (Decision 4 taken seriously).** Window, anti-stacking guard and shape of the
scheduling lived inside the engine (`schedule-followup.ts`, about `pg.Pool`). Now they live in
`lib/followup/return.ts`, no I/O, behind port `RetornoDb`; each runtime comes with its adapter
(`retorno-pg.ts`, `retorno-crm.ts`). The engine started to enter through the same door and its file
He was left with only what was his: the payload whitelist and the TEACHING in Portuguese for the model. Even
treatment for the radar (`lib/leads/radar-de-risco.ts`, extracted from the route) and for the closure
(`lib/leads/closing.ts`, extracted from gain/loss routes).

**Schema:** migration `0102_cron_jobs_retorno_cancelado` + idempotent appendage in
`baseline.sql` + line in `MANIFEST.md` — all three together.

**Live map:** `docs/architecture/ai-360-retention.architecture.json` (26 pieces, 36 edges) +
line in `README.md` of the directory.

**Observed evidence — in `02904498`'s code, clean tree** (the proof SHA with real model):

- `pnpm typecheck` clean · `pnpm lint` 0 errors (170 pre-existing warnings)
- `pnpm test:unit` — **227 files, 2008 green tests** (there were 224/1963 in the base)
- `pnpm test:db` — **63 files, 421 green, 1 skipped**. (In one of the previous runs,
  at `896f6098`, this suite closed with ONE failure — BUG-03, pre-existing two-clock flake
  at `followup-engine`. It appears and disappears between executions of the same SHA.)
- Shift with **REAL MODEL** (`gpt-5.6-terra`, real organization credential) choosing the
  capacity alone — see BUG-05. Before the corrections, the return was not scheduled; then,
  4 steps and `agendado: true`.
- E2E on screen (`tests/e2e/return-anti-morte.spec.ts`) — **3 passed**, visual evidence on
  `.superpowers/evidence/w2-retorno-*.png`. Radar shows "In flight · Assistant returns in 2d"
  for the business stopped for 5 days; the queue shows "Cancelled" (not "Completed") after the click;
  the dossier shows "Scheduled return" with the reason, without repeating the phrase.

> **A run of `test:unit` at `9e2d3fb` closed `2 failed | 1992 passed` and the next two,
> in the SAME SHA and with the tree clean, they closed green (226/1994).** The red execution ran
> concurrent with `test:db` from another session on the same machine, and I **didn't capture the names of the
> two cases** — the information was lost, which is why it is declared instead of rounded. What
> is measured is: 2 green in 3 runs on the same SHA, with an unidentified red under
> load. Anyone reproducing this should save the complete output before re-running.

**Sabotage before trust** (every new property was broken on purpose and failed):
anti-stacking guard removed, lower limit of window turning `<=`, lost race turning
successful, the three activity broadcasts turned off, and the cancel port returned to the state
before the wave. Each produced exactly one reproof; the restored control came back green.

---

### Wave 3 — pass to a human (package `escalar`) · CODE AND TESTS COMPLETED

**Delivered by:** "Maestro" terminal · worktree `/Users/rafaelmelgaco/DeskcommCRM-ia360-w3-escalar`
**Branch:** `feat/ia-360-w3-escalar` · **Branch SHA:** `c0db6aa` (clean tree) · base `99cd0fc`

The package had **1** capacity (call an attendant) and now has **7**. More
important than counting: the human→AI return came into existence.

**Rule extracted for one place** (Decision 4 — the route and the agent’s capacity
call the SAME function; no duplicate SQL):

| New file | What centralizes | Who started calling |
|---|---|---|
| `lib/escalation/resume.ts` | devolver o atendimento ao agente | rota `reactivate-bot` + `crm_resume_ai_attendance` |
| `lib/escalation/continuity.ts` | what the person did, in text that the model reads | resume + `crm_get_human_case` |
| `lib/escalation/tickets.ts` | listar/ler chamados | rotas `/ai/cases` e `/ai/cases/[id]` + 2 capacidades |
| `lib/escalation/attendants.ts` | roster + "can take over now" | route `/attendants/availability` + `crm_list_available_attendants` |

**As 6 capacidades novas** (`lib/mcp/tools/catalog/escalation.ts` + handlers em
`lib/mcp/tools/escalation.ts`; 1 import line and 1 spread line in the aggregator):
`crm_list_available_attendants`, `crm_list_human_cases`, `crm_get_human_case`,
`crm_add_case_note`, `crm_close_human_case`, `crm_resume_ai_attendance`.

**How the return became alive (invariant 2).** The return records what the person
decided on `lead_checkpoints` — which is where `latestCheckpoint` → `ritualBlocks`
already read at the opening of EVERY shift. No new readers on the engine: a surface
parallel that only the author knows how to consult would be island.

**Evidence observed at `120b27f` (clean tree):**

```
pnpm typecheck  → limpo
pnpm lint       → 0 errors, 170 warnings (mesmo baseline da Wave 0)
pnpm test:unit  → Test Files 227 passed · Tests 2001 passed
pnpm test:db    → Test Files  63 passed · Tests 430 passed | 1 skipped
E2E             → 1 passed (tests/e2e/escalation-cycle.spec.ts)
```

New tests (110 assertions in the 4 wave files):
`tests/unit/escalation-resume.test.ts` (14),
`tests/unit/mcp-escalation-tools.test.ts` (20),
`tests/unit/attendants-availability-route.test.ts` (4),
`tests/invariants/escalation-human-cycle.test.ts` (16),
`tests/e2e/escalation-cycle.spec.ts` (1 complete journey).
Pillar 3 (`catalogo-tools-leigo-friendly`) gate went from **53 to 73**.

**Sabotage — 8 defects applied on purpose, each failed the right test:**

| Sabotage | Failed test |
|---|---|
| do not clear `contacts.force_human` | `limpa force_human do contato — a trava que ninguém soltava` |
| overwrite accumulated summary instead of appending | `grava o que a pessoa decidiu no checkpoint` |
| `emit_event` turn fire-and-forget | `emite o sinal de retomada ... e falha alto se ele não sair` |
| write `assigned_to_user_id` on your hand | `solta o dono humano pela regra que já existe` |
| wrong type of activity on return | `a volta aparece na linha do tempo do negócio` |
| disappear with the record state guard | `chamado FECHADO recusa o registro` (invariant) |
| o agente gravando `actor_kind='human'` | `encerrar como 'resolvido' ... deixa o desfecho escrito` (invariante) |
| at 0100 does not reach `baseline.sql` | 6 invariant tests, including CHECK |

**Schema:** migration `20260804200000_0100_agent_case_events_agent_noted.sql` +
idempotent appendage on `baseline.sql` + line on `MANIFEST.md` — all three together.
Plus the pair `agent_case_events.kind` ↔ `CaseEventKind` in the vocabulary invariant.

**The criterion that proves the wave — E2E on screen, green.**
`tests/e2e/escalation-cycle.spec.ts`, one run, the entire cycle:
called in line → the person decides by writing what they agreed → the conversation shows
"Automatic paused" and the return button → return releases the **three** locks
→ the turn appears on the timeline → **the opening of the agent's next turn mentions
the person's decision**.

The last step does not arrest the wording of the model (this would fail for a false reason and
would train the team to ignore red). He reads the opening block of the turn by
REAL function of the engine** (`latestCheckpoint` → `ritualBlocks`, in a process `tsx` at
part) and requires that the person's decision be there — it is the deterministic difference
between the agent returning blind and returning knowing. Measured stretch, with the accumulated
previous preserved:

```
## Resumo acumulado da conversa
Cliente quer 200 unidades e pediu desconto por volume.

Uma pessoa da equipe assumiu esta conversa e devolveu o atendimento para você.
O que ela fez, e que o cliente já considera combinado:
- No chamado "Desconto acima da alçada", resolveu: Aprovei 15% de desconto para
  as 200 unidades, com entrega em 5 dias uteis.
- E2E Agent anotou internamente: Cliente confirmou o CNPJ por telefone.
Retome daqui: não peça de novo o que já foi combinado nem contradiga a decisão
da pessoa.
```

Visual evidence at `.superpowers/evidence/ia-360-w3/` (5 files; directory is
gitignored by repo convention).

**E2E sabotage** — the two that matter, each with complete rebuild:

| Sabotage | What disapproved |
|---|---|
| return CONTROL without recording CONTEXT | `se a decisão da pessoa não está na abertura do turno, o agente volta cego` |
| return to the old behavior of the route (just silence) | `soltar só o silêncio deixa o agente morto` (`forcado: true` ≠ `false`) |

**Living System Checklist — the cycle as part:**

| Question | Answer |
|---|---|
| Who feeds me? | the person's decision (`agent_case_events`), the internal note (`conversation_notes`) and the conversation state — never model input |
| Who do I feed? | `lead_checkpoints` (read by the EVERY turn opening ritual), `crm_lead_activities`, `event_log ai.handoff_resolved` |
| What activity/log do I output? | `handoff_triggered` (one way) and `handoff_resolved` (return) + `api_audit_log` (`ai.reactivated_by_agent`, `ai.case_noted_by_agent`, `ai.case_closed_by_agent`) |
| Where do I appear on screen? | the "Automático pausado" warning and button in the conversation header; the return in the deal timeline; the agent's entry in the case |
| Anti-death mechanism | `ai.handoff_resolved` is the only producer of the signal that resumes paused tracking — that's why it is AWAITED and the route returns 500 if it fails |
| AI↔human continuity | both directions: `buildHandoffSummary` on the way out (already existed) and the resumption checkpoint on the way back (this wave) |
| Updated live map? | `docs/architecture/escalation-human-cycle.architecture.json` — 30 pieces, 38 edges; the 7 new pieces come with 3 to 8 edges each |

---

## Bugs found

#### Milestone 1 — the step operation went off-route, and the configuration gained authorship (`6d6ea0e`, clean tree)
### BUG-01 — a cancelled follow-up was indistinguishable from a fired follow-up
- **Found at:** `99cd0fc`, by DevVivo, when drawing `crm_cancel_followup`.
- **Observed symptom:** `cron_jobs.enabled = false` is written both by `fireOneDue` (when the one-shot
  fires) and by cancellation. The queue (`/app/ai/followups`) labeled both as
  "Concluída" — telling the operator that a message was sent to the customer when nobody sent one.
- **Root cause:** missing database state, not missing code: there was no field for "who now
  distinguishes a new state". See memory `wire_sem_campo_para_nao_sei`.
- **Fix:** migration `0102` (`cancelled_at` + `cancel_reason`, no backfill — we do not know
  which old rows were cancelled, and guessing would record fiction) + `situacaoDoRetorno()`
  as the single derivation + the queue now displays "Cancelada".
- **Proof of fix:** `tests/invariants/return-anti-morte.test.ts` cancels through production code
  against real Postgres and asserts that the state read from the database is `cancelado`, not `disparado`.
### BUG-01 — returning customer service to the agent returned nothing

- **Found at:** `99cd0fc`, by the "Maestro" terminal, while extracting the rule from route
  `POST /api/v1/conversations/[id]/reactivate-bot` to `lib/escalation/resume.ts`.
- **Symptom observed:** the route responded `{ reactivated: true }` and the agent
  remained silent forever. Measured against actual Postgres in
  `tests/invariants/escalation-human-cycle.test.ts`: after
  `performHumanHandoff`, clear only `bot_silenced_until` (exactly what the route
  did) leaves the REAL guard function `isLeadInHandoff` returning `true`.
- **Root cause:** handing off to a human sets **three** locks, and the route released
  one. `contacts.force_human = true` was not reset to `false`
  **anywhere in the repo** (`grep -rn force_human`) — and it is read by
  `workers/ai-response-worker.ts` (`skip("force_human")`), by `isLeadInHandoff`
  (NO-OP before any template call) and by
  `lib/agent-engine/guardrails/before-send.ts` (`(is_blocked or force_human) as
  stopped`, which vetoes EVERY send). The third lock is `assignee_kind='user'`
  (`skip("assigned_to_human")`).
- **Correction:** `lib/escalation/resume.ts` — releases the owner according to the existing rule
  (`fn_conversation_assign` reason `release`), clears the handoff markers in the
  conversation and clears `force_human` on the contact. Fix SHA: `c0db6aa`.
- **Proof of fix:** the invariant runs the REAL guard function and shows both
  states (`true` when only silence is cleared, `false` when `force_human` is cleared too); the
  unit test protects the write `{ force_human: false }` and fails when it disappears.

### BUG-02 — the return disappeared from the business timeline

- **Found at:** `99cd0fc`, same extraction.
- **Observed symptom:** `crm_lead_activities` had `handoff_triggered`
("Got human") and no type for the return. In the timeline, the customer went
to a person and never came back — half a continuity cycle, presented as
  continuity.
- **Root cause:** only the outward route had a sender; closed vocabulary
(`lib/leads/activity-vocabulary.ts`) didn't have the type of return.
- **Correction:** type `handoff_resolved` ("Returned to automatic answering")
  + issuance at `lib/escalation/resume.ts` via `emitLeadActivity` with the constant
  shared constant (never a string literal). SHA: `c0db6aa`.
- **Proof of the fix:** `a volta aparece na linha do tempo do negócio`, which fails
when the type is changed.

### BUG-03 — the agent was unable to register anything in a call

- **Found at:** `99cd0fc`, when mapping `agent_case_events`.
- **Observed symptom:** the CHECK on `kind` had no truthful value for "the agent
recorded what happened next." Reusing `lead_provided` or `human_replied`
would make the case timeline lie about who acted — and this record is what
supplies the summary delivered to the next attendant.
- **Correction:** migration `0100` + appendix in baseline + MANIFEST, and the
transitions `registrarNotaDoAgente` / `encerrarChamadoPeloAgente` in
`lib/agent-engine/agent/human-cases.ts` (same atomic style as the sisters).
  SHA: `c0db6aa`.
- **Proof of fix:** an invariant against real Postgres, including the sabotage "migration
0100 did not reach baseline" (the defect that leaves the self-host clone without the
change) — 6 tests fail.

### BUG-04 — the route to return the service had no door on any screen

- **Found at:** `c0db6aa`, when assembling the E2E of the cycle: there was nothing to click on.
- **Symptom observed:** `grep -rn "reactivate-bot"` in `app/` and `components/`
returns only `route.ts` itself and a comment. The route has existed since IA-06 and
no screen called it — and a conversation with automatic answering turned off
looked exactly the same as a normal conversation.
- **Root cause:** the status did not even reach the client: `SELECT_COLS` of
`app/api/v1/conversations/_handler.ts` didn't have `bot_silenced_until` or
`contacts.force_human`, so the screen had no way of knowing there was something
  resume.
- **Fix:** the two columns in `SELECT_COLS` (+ types), the warning "Automatic
paused" and the "Return to automatic" button at `ConversationHeader`, and the hook
`useResumeAiAttendance`. Together: `STATUS_LABEL` won `pending` — it's the state in
that the passage leaves the conversation, and the label was missing, so ALL conversation
escalation showed `pending` raw on the attendant's face.
- **Proof of the fix:** `tests/e2e/escalation-cycle.spec.ts` steps (3) and (4), with
screenshot.

### BUG-05 — half of the passages did not appear in the timeline

- **Found at:** `c0db6aa`, drawing the living map (the edge did not exist).
- **Symptom observed:** `crm_lead_activities` only received `handoff_triggered`
via CRM (`lib/ai/handoff/orchestrator.ts`). `performHumanHandoff` —
used by harness (`inbound-turn`) **and** by the "Assume Me" cases
(`POST /ai/cases/:id/reply`) — did not record any activity. In the dossier of
customer service would go to one person and disappear.
- **Root cause:** two passage paths, only one emitter.
- **Correction:** `performHumanHandoff` issues via `emitAgentActivityForContact`
(same pg transmitter as the rest of the engine), with `reason` **fixed** — `opts.reason`
could be the free text that the attendant wrote when climbing, and this line
appears on the screen and in the export of LGPD.
- **Proof of fix:** `a IDA também aparece na linha do tempo — não só o caminho do
  CRM` (invariant), which fails when the type is changed.

---

## Observation with REAL agent — what the tests didn’t answer

E2E proves the plumbing. It doesn't answer whether the surface is **good to use**.
To do this, I ran a real published agent, with the 6 capabilities turned on,
serving through the production path (webhook → `event_log` → worker → turn).
Procedure in `scripts/observe-escalation-turn-real.ts`; isolated in its own
`channel_session` (`loadPublishedAgentConfig` filters by session, so
no agents from the other waves were affected).

**Stated limitation:** this machine's Anthropic key is **out of credit**
(measured directly against the provider: `400 invalid_request_error`, "credit balance is too
low"), so the observation ran on **OpenAI**. This is not equivalence — tool
selection varies between models. It measures whether the surface is usable by a competent model,
not the behavior of the Anthropic production model.

### Second round — with the catalog's NEW DEFAULT (`gpt-5.6-terra`)

After 0101, I repeated the observation **on the model that the catalog started to offer
as default from OpenAI**. On purpose: if the catalog points to a model that
the engine cannot use, the self-hoster is the one who finds out during customer service.

Measured in `llm_calls` — `gpt-5.6-terra` ran the five purposes of the turn
(`agent_turn`, `checkpoint`, `stage_classifier`, `jailbreak_detect`,
`promise_semantic`). All 8 tools were assembled; **zero** `capabilities_missing` warnings
(ACH-04 holding). The agent opened the call *"Evaluate 20% discount for 200
medium boxes"* and replied:

> *"For a 20% discount, I need approval from the team. I have already forwarded your request
> for 200 medium boxes, and **someone from the team will continue helping you
> shortly**."*

The last sentence is the `fraseDeExpectativa` of the ACH-03 arriving at the customer — with
availability confirmed in advance (1 person free).

**And here is a finding that changes how to read ACH-03:** with `gpt-5.6-terra`, the agent
**called** the new capabilities — `crm_get_contact` and `crm_get_human_case` (2×).
With `gpt-4o`, in the first round, it called none. In other words: the surface is
usable, and "the model did not use it" was about the model, not the design. The ACH-03 fix
remains correct for the right reason — do not stake your promise to the customer on
the current model's capability.

### The false alarm I almost turned into a repair

Testing the new ids with `curl` directly against `/v1/chat/completions`, the three
`gpt-5.6-*` models replied **`Function tools ... are not supported`**, and both
`-pro`, **`This is not a chat model`**. I concluded that five of the nine models I
had just committed had the wrong `supports_tools` — and that the default
OpenAI that I chose would leave every self-hoster with an agent without tools.

Before correcting it, I measured through the **actual engine path** (`createDefaultRegistry` in
`lib/agent-engine/edge/llm/providers.ts`, `@ai-sdk/openai@4.0.24`): **all nine
call tools normally**. The `curl` probe was measuring an endpoint that the product does not
use.

This is recorded because the error is instructive, and I had already made it in this same session
in another form: **I measured a proxy instead of the real path**, and the result was alarming
enough for me to almost "fix" a correct catalog. The rule to
retain: check the model id at `/v1/models`, but check tool support
through the engine registry — these are different questions.

**What remains UNVERIFIED by an actual call:** `claude-opus-5`, `claude-sonnet-5`
and `claude-opus-4-8` have confirmed existence (`GET /v1/models`) and `supports_tools`
**assumed**, because this machine's Anthropic account has no credit. Anyone with
credit should repeat the registry probe before trusting their `supports_tools`
values.

### What the agent did, turn by turn

**Turn 1** — customer: *"I want to order 200 medium boxes. Can I get a 20% discount?"*
(prompt policy allows up to 10%). The agent opened the ticket
(`Pedido de desconto de 20%`, block: *"I cannot approve discounts above 10%
without human intervention"*) and replied: *"I'll arrange for someone from the team
to contact you about this discount."*

**Human action** (real functions): resolved the case with *"I approved 15% for the
200 medium boxes, delivered in 7 business days. I will not exceed 15%."*, left an
internal note, and returned customer service to the agent.

**Turn 2** — customer: *"So, did you get a chance to review the discount?"*. The agent responded:

> *"The team reviewed your request and approved a **15%** discount for the
> **200 medium boxes**. Unfortunately, we were unable to reach 20%."*

**The wave's criterion passed with a real model**: the agent resumed, citing the
exact amount and respecting the ceiling set by the person — without asking for anything
again and without contradiction. And **without calling any tool for this**: the context arrived
through the checkpoint, exactly as designed. Measured final state of the conversation:
`force_human=false · silêncio=null · assignee_kind=ai · status=ai_handling`.

### ACH-03 — whether capacity is used DEPENDS ON MODEL

> ⚠️ **This title has been corrected.** It said *"the capacity exists, it is connected,
> and the agent does not use it"* — a statement about DESIGN, measured in **a** model.
> The second round, in `gpt-5.6-terra`, showed the agent **calling** the
> capacities (`crm_get_contact`, `crm_get_human_case` 2×). The surface is
> usable; What varies is the model.
>
> The old sentence had the appearance of measurement and carried a wrong conclusion
> about the delivery itself. It is recorded here instead of being erased: whoever reads a
> finding needs to know that it was reviewed, and why.

In **2 real shifts with `gpt-4o`, zero of the 6 new capabilities were called**
(measured in `api_audit_log`, filtering by my agent's `actor_id` — the org is
shared with other waves, so the filter is mandatory). With
`gpt-5.6-terra`, in the same scenario, calls were made — see the second round above.

For the read capabilities, this is a **good sign**: the context arrived ready, and the agent
did not need to spend time asking. But `crm_list_available_attendants` was
precisely the one that should have been used, and was not: **the agent escalated without knowing
whether anyone could receive the handoff**, and promised the customer that "someone will get in
touch" — without a deadline and without checking.

**It is not a broken instrument**, and this was checked before concluding: the log
shift lists the 8 tools assembled by name, `crm_list_available_attendants`
included. The model had the ability in hand and did not choose it.

**Diagnosis:** the agent escalates using the tool **native to the engine**
(`open_human_case`), which does not require or suggest checking. My capability lives
in a parallel list and depends on the model remembering — and the doctrine is explicit
against relying on model discipline for what the system can guarantee.

**The fix is still correct, and for a BETTER reason than what I wrote
first.** It's not "the model doesn't use the capability": it's that **whether it uses it depends on
which model is configured**, and that is the customer's setting, not ours. A
promise to the customer cannot vary with the model chosen in the selector. That is why the
expectation now comes from the system — and why it holds for `gpt-4o`, which
would not check, and for `gpt-5.6-terra`, which would.

### ACH-03 — FIXED, and tested with the same real model

`lib/escalation/availability.ts`: the TWO escalation paths
(`open_human_case` during the turn and `applyRequestHumanHandoff`) now check
who can take over and return the expectation **along with confirmation**. The
model no longer needs to remember to ask — and `crm_list_available_attendants`
stopped being a remembered obligation (`description` was adjusted) to become
free planning consultation.

This does not duplicate the RULE: eligibility still uses `isAttendantEligible`, the
same pure function used by the routing worker and dashboard route. What differs is the
CLIENT — the API uses supabase-js, the engine uses `pg`. The same pairing that
`emitLeadActivity`/`emitAgentActivityForContact` form around
`buildLeadActivityRow`.

**Three sentences, not two.** The third covers a fresh installation: on a newly
installed VPS, NOBODY is in `attendant_availability`, and without that branch the
agent would promise contact from an empty team in the first conversation with a real customer.
And a read failure does not become optimistic silence: without the data, use the
conservative instruction (do not promise a deadline).

**Test — pair with the SAME prompt, SAME question, SAME model, only varying the
availability (confirmed by a probe BEFORE each run):**

| Team status | What the agent told the customer |
|---|---|
| **0 available** (measured: `{disponiveis:0,total:4}`) | *"I left this on record and they will respond to you **as soon as possible**."* |
| **1 available** (measured: `{disponiveis:1,total:4}`) | *"They should get back to you **soon**."* |

Before the repair, with the same scenario: *"I'll arrange for someone from
team, get in touch"* — without a deadline and without having checked to see if anyone was there.

**This pair's first attempt wasn't worth it, and the reason matters:** I cleared it
`is_available` and asked for the shift, and the agent promised to contact me "soon."
I almost wrote that the model had ignored the instruction — but I ran the probe first
to finish and it said `disponiveis: 1`. Another team session had reactivated the
availability in the shared org. **The instrument was broken, not the
model.** The table above is from the redone race, with the control rotated BEFORE
provocar.

**Stated limitation of observation:** the `15%` that appears in both answers came from
of `lead_notes` recorded in a previous observation — my reset did not reset the memory
durable of the lead (corrected in the script later). Does not affect the manipulated variable or
the measured difference (the term language), but the two races are not
perfectly clean. And the agent gave 15% when the prompt policy said
10%: It's the model extrapolating, not the change — recorded for honesty.

### ACH-04 — shift retry loses tools silently

In the first experiment (with the uncredited key), the job failed and was retried. From the
second attempt onwards the log started to say:

```
"tools MCP da tela não montadas — turno segue sem elas"
error: ephemeral_token_insert_failed: duplicate key value violates unique
constraint "api_tokens_organization_id_prefix_key"
```

### ACH-04 — FIXED: there are TWO defects, and just one could not be resolved

**1. Collision was not rare—it was guaranteed.** The ephemeral token prefix was
`dsk_run_${runId.slice(0, 8)}`, derived only from run, and `api_tokens` has
`unique (organization_id, prefix)`. Every retry of the same job lied with the
same prefix. `buildEphemeralPrefix` (now exported, `mcp_token.ts`) gained 4
random bytes — which also kills its silent sibling: two distinct jobs whose
uuid coincidem nos 8 primeiros caracteres.

Safe to touch there: authentication hits `token_hash` (`lib/mcp/auth.ts`), never the
prefix — it is an identification for humans to read in the audit, not a search key.

**2. The silence, which was the worse of the two.** Failure did not overturn the turn, and that
You're right: the customer's conversation cannot die because an extra tool failed. THE
The comment right below `catch` was wrong, which said **"the human sees the log"**.
Don't see. The log is output to the worker's stdout, in a VPS container that the business owner
never opens.

Now the shift creates an item in the Notice Center
(`agent_inbox_items`, kind new `capabilities_missing`, migration `0102` na
triple): *"A service left without the tools you called"* — which
happened to the CUSTOMER, not what broke inside; the technical reason is in the
body, for anyone investigating. Dedup by organization open episode: the
defect is systemic, not by conversation, and a flurry of attempts would become
dozens of identical lines — a flooded inbox is an ignored inbox. Resolved and coming back,
a new item is born.

**The compiler charged what I would forget:** `KIND_LABEL` is
`satisfies Record<InboxKind, string>` and the build even broke the label in Portuguese
exist. The pair `agent_inbox_items.kind` ↔ `InboxKind` of the vocabulary invariant
covered the other side.

**Twice I almost let the test become the second copy of the rule**, and both times
are fixed: the first version of `tests/invariants/capabilities-missing.test.ts`
had its own prefix function and the warning's own INSERT — reversing the
Fixing the code would leave both cases green. Now it matters
`buildEphemeralPrefix` and `avisarCapacidadesAusentes` from the real code.

**Sabotage — three defects applied on purpose, 5 cases failed:**

| Sabotage | What disapproved |
|---|---|
| prefix is once again derived only from `runId` | the 3 cases of collision |
| disappear with the dedup guard of the notice | `o aviso nasce na Central e deduplica` |
| to 0102 does not reach `baseline.sql` | `'capabilities_missing' é aceito pelo banco` |

The 6th case (constraint `api_tokens_organization_id_prefix_key` exists) followed
green on purpose: it is the positive control, and without it the first three
would pass against a database that simply lacks the mechanism.

---

## Findings reported, NOT fixed (outside the scope of this wave)

### ACH-01 — the same path also does not emit `ai.handoff_triggered` on `event_log`

`performHumanHandoff` cancels the engine's own crons
(`cancelPendingCronsForLead`), but does **not** output `ai.handoff_triggered`. Who
consumes this event is `lib/followup/reactivity.ts` (reaction 2), the
follow-up on the CRM side: through the harness route and through the "Assuming Me" of cases,
an active `followup_enrollment` is **not paused** while someone answers.

I didn't fix it on purpose: changing this changes the pause/resume contract of the
follow-up, which is the surface of **Wave 2 (`reter`)**, and one more emitter here
it can double cancel with the engine cron. Measured at `c0db6aa` by
reading of both emitters (`orchestrator.ts` emits; `human-handoff.ts` does not) and
by consumers at `reactivity.handler.ts`.

### ACH-02 — `tests/invariants/followup-reactivity.test.ts` is intermittent in full suite

**What you see:** always the same case (`marca next_eval_at=now + wake marker`),
always `AssertionError: expected +0 to be 1` in `tick1.scheduled`.

**The mechanism, read from the code (not inferred from the symptom):**
`fn_claim_due_followup_enrollments(p_limit, p_lease)` claims enrollments
**globally** — no organization filter —, `order by next_eval_at limit
p_limit`, e marca `claimed_until = now() + 120s`. The test calls the tick with
`limit: 5` and requires `scheduled === 1`. In a shared database, **5** is enough
oldest expired and unclaimed enrollments, in any organization,
to fill the batch and leave the test batch out. And `runFollowupTick` swallows
any claim (`catch { return summary }`) error, then the symptom is always
`0`, never an exception.

**Measurements (each is a full run of `pnpm test:db`):**

| Configuration | Result |
|---|---|
| base `99cd0fc`, no change | **3 of 3 green** |
| base + file that only waits 45s beforehand (no database changes) | **2 of 2 green** |
| base + file that only takes 150s (above the 120s lease) | **2 of 2 green** |
| base, just `followup-engine` + `followup-reactivity` | **4 of 4 green** |
| W3 branch, full suite, SHAs intermediates | **3 green, 2 red** (8 races in total) |
| W3 branch, full suite, final SHA `120b27f` | **3 of 3 green** |
| `followup-reactivity` alone, on the W3 branch | **3 of 3 green** |

**What this allows and does not allow to say.** The base was green in 11 races and
the branch is not: the trigger is on my side, and I **couldn't isolate it**. I discarded
pure time (45s and 150s), the family `followup-*` alone and connection exhaustion
(zero occurrences of `too many clients` in the red run log). No files
mine writes at `followup_enrollments` — checked by reading.

**Three greens in the final SHA DOES NOT close the matter**, and it is important that no one reads
it that way: with ~25% intermittency, three clean runs occur by chance with almost 40%
of chance. Between the red ones and now I isolated the fixtures from my invariant (it
used `seedGov`)'s shared lines — that may have been it, and it may not have been
the cause: **one of the two failures happened AFTER isolation**. It is declared as
open.

### ACH-02 (continued) — paired experiment, and what it entails

The first comparison was poorly designed, and the criticism came from `@MaestroConexoes`:
I treated "a branch" as a single variable when there were **four** code states
inside it (shared fixtures → isolated → + business fixture → + issue
departure). One of the two reds happened AFTER the isolation, so not even within the
my own series the label was a variable.

Remade with **fixed SHA on both sides** and **alternating** rounds (the load of the
machine varies over hours; rotating one entire side before the other would confuse
effect with time):

| Side | SHA | Races | Reds |
|---|---|---|---|
| control | `99cd0fc` | 6 | **0** |
| treatment | `6a49417` | 6 | **0** |

Adding the previous ones in the SAME code state: base `99cd0fc` **9 of 9 green**;
branch in final SHA **9 of 9 green**. The 2 red ones are all at SHAs
intermediates (5 races).

**Power of the experiment, so no one reads zero-reds as "solved":**
If the real rate were 25%, 0 in 6 comes out by chance 17.8% of the time (0 in 9, in
7.5%); with 40%, at 4.7%. In other words: **high rate was unlikely, moderate rate
remains compatible.** It's not closed — it's downgraded.

### The two candidate mechanisms, and the one fix that kills them both

Both read from the code, not inferred from the symptom — and both produce
`expected +0 to be 1`, which is why the assignment is difficult:

1. **Two watches.** `seedEnrollment` records `next_eval_at` with
   `new Date(Date.now() - 1_000)` (HOST clock) and
   `fn_claim_due_followup_enrollments` compares with `now()` (CONTAINER clock).
   Margem: 1 second.
2. **Global Claim.** The function complains without organization filter,
   `order by next_eval_at limit p_limit`, and the test charges `scheduled === 1` with
   `limit: 5`. Five oldest expired enrollments, in any organization
   from the shared bench, they fill the lot.

**Measurement that disfavors mechanism 1:** I sampled the host↔container lag
in a newly uploaded `pgvector/pgvector:pg17`, 5 samples: the container is **+38 at
+53 ms AHEAD** of the host. Engine 1 would require the container more than **1000 ms
LATE** — opposite sign and two orders of magnitude off. Limit of
measurement: container idle, sampling window ~130 ms, not during the 8
minutes of loaded suite.

**The fix that immunizes against both** (for those who have the pen in the follow-up —
I didn't edit another wave's file):

- record `next_eval_at` using the **database clock** (`now() - interval '1 second'`
  in the INSERT itself) instead of the host clock — kills engine 1 at the root,
  because there is no longer any comparison between watches;
- before each `runFollowupTick`, park the enrollments of OTHERS
  organizations (`update followup_enrollments set claimed_until = now() +
  interval '1 hour' where organization_id <> <org do teste>`) — kills engine 2.

Both are valid for **all** ticks in the file, not just for the case that has already been
seen to fail: fixing only the observed instance gives the sisters an alibi.

### BUG-02 — AI activity died in FK when the screen agent wrote
- **Found at:** `99cd0fc`, by DevVivo, when turning on activity broadcasting in new capabilities.
- **Observed symptom:** `crm_lead_activities.actor_agent_id` has FK for `ai_agents`, and the
  native runtime (`lib/ai/runtime/agent.ts`) puts the **RUN** id in `actor.id`
(`ai_agent_runs`). The sender read `actor.id`. Every writing tool called by the agent
  configured on the screen — including `crm_move_lead_stage`, which already existed — lost activity in the
  INSERT: the mutation occurred, the timeline did not record it, and the loss only appeared at `event_log`.
  The engine's `send-message` even passes the literal string `agent-engine`, which isn't even uuid.
- **Root cause:** `id` meant different things at each runtime (run, token, label), and a
  single field served two consumers with incompatible requirements (audit × correlation
  column with FK).
- **Correction:** `Actor` of type `ai_agent` won explicit `agent_id`
  (`lib/api/handlers/types.ts`); `actorParaAtividade` started to read **just** him, and the three dots
  who really know the agent started to fill it out. The polarity of the fault has reversed: no
  `agent_id` the AUTHORITY is lost (line enters as system), not the LINE.
- **Proof of fix:** `lib/leads/activity-emitter.test.ts` — new case "RUN id at `id` DOES NOT become
  actor_agent_id"; and the invariant against real Postgres asserts
  `actor_agent_id = <id do ai_agents>` on a line written by the production path.

### BUG-03 — `followup-engine` has a two-clock flake (PRE-EXISTING, not fixed)
- **Found at:** `607888d`, by DevVivo, running `pnpm test:db`.
- **Symptom observed:** `tests/invariants/followup-engine.test.ts > trigger → end leva 2 ticks`
  fails intermittently with `summary2.claimed === 0`.
- **Measurement (not assumption):** base `99cd0fc` — **0 failures in 4 runs**; branch — **3 failures
  in 8 executions** (up to `896f6098`). I confess the confusion: the executions at the base ran with the
  Quieter machine than those in the branch (which shared CPU with builds, server and browser). A
  count alone therefore does not decide.
- **What decides, and is structural:** `git diff 99cd0fc..HEAD` about `lib/followup/engine.ts`,
  `node-handlers.ts`, `turn-bridge.ts`, `graph-schema.ts` and the test file itself returns
  **empty**. The assertion that fails reads a column written by a function that this wave did not touch,
  claimed by a SQL that this wave did not play.
- **Probable root cause, by mechanism:** `node-handlers.ts` writes
  `next_eval_at = clock()` (**process clock**) and `fn_claim_due_followup_enrollments`
  claims with `next_eval_at <= now()` (**database clock**). It is the same defect as two
  clocks already documented in the `lib/leads/risk-seed.ts` header elsewhere. Nothing in the diff
  This wave touches this path.
- **Why did I NOT fix it here:** the fix affects the scheduling core of the flow engine, which
  it is the scope of another wave. It is chewed up for whoever takes it on; the honest correction is to anchor the
  Put both sides on the database clock; do not weaken the assertion.

## Bugs fixed

*(none yet — this section is powered by all terminals)*

- `lib/leads/stage-operations.ts` (new) — `lerFunil`, `criarEtapa`, `atualizarEtapa`,
  `arquivarEtapa`. The rule is, mainly, **the order of writing** (deselect the writing step)
  old gain before marking the new one; move the trades before filing) were within the
  `route.ts`. With the agent also organizing the pipeline, two surfaces would write on the same
  table through different paths — Decision 4 of the briefing. The two stage routes were left alone
  with transport; `app/api/v1/pipelines/[id]/stages/_funil.ts` was absorbed and removed.
- `lib/api/rejection.ts` (new) — `respostaDeRecusa()`: `ApiError` from domain → `Response`. Error
  which is not `ApiError` **sobe**: translating it to a polite 500 would erase the stack trace.
- `lib/operations/authorship.ts` + **migration 0101** — `last_change_actor_kind` (`user|ai|system`,
  with CHECK) and `last_change_at` in `crm_stages`, `webhook_sources`, `automation_rules`.
Migration + idempotent appendage in `baseline.sql` + line in MANIFEST, all three together.

**Observed evidence:**

```
npx vitest run app/api/v1/pipelines
 Test Files  5 passed (5)
      Tests  95 passed (95)     ← 8 delas reprovaram primeiro, pela autoria a mais no patch

npx tsc --noEmit → exit 0
```

**Why did authorship become a column and not an audit log feed.** `api_audit_log` already records
everything — and **no configuration screen reads it**. Log that does not appear is dead log (doctrine §3).
With the column, the state and the authorship of the state come out in the same query that the screen already does.

**Why is there NO "which agent" column.** See BUG-01: `Actor.id` to `ai_agent` means
different things in each execution path. An FK for `ai_agents(id)` fed from there
it would be true in one way and would refuse to be written in the other.

**New gate sabotage** (`tests/unit/capability-reachable-through-agent.test.ts`):

| Sabotagem | Resultado |
|---|---|
| remove `crm_move_lead_stage` from the debt list | `1 failed \| 2 passed` — accused the one who was missing |
| pretend `PAPEL_DO_AGENTE_PUBLICADO = "admin"` | `2 failed \| 1 passed` — the two guards accused |

Restaurado: `3 passed`.

#### Milestone 2 — the 15 capabilities of `organizar` (`9ccec11`, clean tree)

`lib/mcp/tools/catalog/operations.ts` (new, mine) + two lines in aggregator, handlers in
`lib/mcp/tools/operations.ts`, rule at `lib/operations/*`.

| # | capacity | category · risk |
|---|---|---|
| 1 | `crm_list_stages` — see the stages of a pipeline | read · insurance |
| 2 | `crm_create_stage` — create stage in the pipeline | write · attention |
| 3 | `crm_update_stage` — rename or reorder a step | write · attention |
| 4 | `crm_archive_stage` — archive a pipeline stage | write · **critical** |
| 5 | `crm_list_tags` — see markers in use | read · insurance |
| 6 | `crm_list_message_templates` — see ready answers | read · insurance |
| 7 | `crm_render_message_template` — fill in a ready answer | read · insurance |
| 8 | `crm_list_webhook_sources` — view automatic contact entries | read · insurance |
| 9 | `crm_list_webhook_source_events` — see what came in for an entry | read · insurance |
| 10 | `crm_create_webhook_source` — create an automatic entry | write · **critical** |
| 11 | `crm_set_webhook_source_active` — turn on/off an input | write · **critical** |
| 12 | `crm_list_automation_rules` — see automatic rules | read · insurance |
| 13 | `crm_list_automation_runs` — see what rules triggered | read · insurance |
| 14 | `crm_set_automation_rule_active` — turn on/off a rule | write · **critical** |
| 15 | `crm_list_team_members` — see who works at the company | read · insurance |

Catalog: **16 → 31 tools**. The `organizar` package went from 2 to 16 capacities.

**The `critico` ruler I used** (the mechanical gate does not distinguish `atencao` from `critico`): *the effect
Does it happen when no one is looking?* Renaming a step changes what the user sees at the time and undoes it
on the screen → `atencao`. Turning on rule/input changes the system behavior for all events
futures and the effect leaves the company → `critico`. Archiving stage affects where the business is
stopped → `critico`.

**What the agent deliberately CANNOT**, and why:

| can't | why |
|---|---|
| create/edit/delete automatic rule | linking what a human wrote is reversible and he knows what the rule does; let him WRITE the action is to let him choose which external address the company sends data to |
| create ready response | the text appears in the name of the brand, and no screen distinguishes the revised model from the invented one |
| write in canonical bullet vocabulary | `organizations.settings.canonical_conversation_tags` has a read route and **no screen** to view/change — a writer there would violate invariant 6 ("every configuration has a surface"). The real defect (the agent inventing `cliente-vip` when `vip` already exists) is cured by `crm_list_tags` |
| change someone's role | RBAC, out of scope due to order decision |
| delete automatic entry | Decision 2 of the briefing — turning off the solution, deleting takes the client configuration along with it |

**Vocabulary decision:** the order suggested "automatic warning" for `webhook_source`. I used
**"automatic entry of contacts"** — the piece does not notify anyone, it RECEIVES people from outside, and a
A label that describes something wrong is more confusing than a technical term. No banned list jargon.

**Observed evidence:**

```
npx vitest run tests/unit/catalog-tools-leigo-friendly.test.ts   → 101 passed
npx vitest run tests/unit/operations-agent.test.ts              →  19 passed
npx vitest run tests/unit/capability-reachable-through-agent.test.ts →  5 passed
npx tsc --noEmit → exit 0 · npx eslint lib/operations → 0 problemas
pnpm test:db → install ok · update ok · 412 passed | 1 failed (ver "Medições" abaixo)
```

**Sabotage** (`tests/unit/operations-agent.test.ts`, five defects applied one by one):

| Sabotage | Failed test |
|---|---|
| remove `eq("organization_id")` from pipeline validation | `funil de OUTRA organização → recusa e NENHUMA escrita` |
| let raw `actions` leak when reading the rule | `regra automática sai sem a config das ações` |
| return `payload_parsed` upon receipt | `recebimento devolve os NOMES dos campos` |
| fail authorship as `"user"` | `regra ligada pelo AGENTE grava autoria 'ai'` |
| hide the gaps in the filled model | `sem o dado, denuncia a lacuna` |

Each one: `1 failed | 18 passed`. Restored: `19 passed`.

Paper gate sabotage (`capacidade-alcancavel-pelo-agente`): download the paper gate
`crm_set_automation_rule_active` for `agent` → fails; mint writing `role:manager` → fails the
positive control; orphaned name in the exception list → fail. Restored: `5 passed`.

#### March 3 — tested on screen, with real HTTP receiver (`277f676` + spec adjustments)

`tests/e2e/agent-organizes-operations.spec.ts` runs the **frontend**, logged in as a real manager, and
Call capabilities via **HTTP from MCP** (`POST /api/mcp` with Bearer loading
`actor:ai_agent`) — not by the handler in process, because it is the transport that carries the actor that
decides the authorship that the screen will show.

```
E2E_PORT=3031 npx playwright test tests/e2e/agent-organizes-operations.spec.ts
  1 passed (18.0s)   ·   exit 0
```

What was proven, in order:

1. **The agent creates a step** → it appears at `/app/settings/tenant/pipelines` in position 9 of the
pipeline, and the `data-autoria="ai"` field shows **"changed by wizard 2 seconds ago"**. To the
eight factory steps appear **unsealed** — honest silence for what no one measured.
Evidence: `evidence/ai-360-w4/w4-created-stage-through-agent.png`.
2. **The agent turns on a rule written by a human** → `/app/webhooks` shows the card with the
badge **"Active"** and, below, **"changed by the wizard 3 seconds ago"**. Evidence:
`evidence/ai-360-w4/w4-rule-enabled-through-agent.png`.
3. **The rule linked by the agent fires and the egress remains blocked.** An HTTP receiver of
truth rises at `127.0.0.1:<porta efêmera>`; the rule points to it; a lead enters via the URL
capture; the `event_log` is drained. The receiver registered **zero** requests
(`assertSafeOutboundUrl` refuses private host before `fetch`) **and** the Activity tab shows the
failed execution — barring silently would make the owner think the other system received it.
Evidence: `evidence/ai-360-w4/w4-egress-denied-with-record.png`.

**E2E Sabotage** (the only property that the dispatch charges by name):

| Sabotagem | Resultado |
|---|---|
| `autoriaDaMudanca` recording `"user"` fixed (rebuild + rerun) | fails `expect(seloDaEtapa).toBeVisible()` — `element(s) not found` to `[data-autoria="ai"]` |
| restored (rebuild + rerun) | `1 passed (18.0s)` |

The path to green also had value: **four different reds**, all real defects of the
test — SSE parser anchored to `data:` when server opens with `event: message`;
`toContainText` in a name that lives in `<input>`; `filter().last()` returning the title instead of the
card; and the 30s timeout measuring the clock rather than the behavior. They are commented in the spec
so the next person doesn't repeat it.

---

## Final state of the wave (SHA `277f676` + spec settings; tree cleaned in final commit)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx eslint .` | **0 errors, 170 warnings** — exactly the epic's baseline (`687716a`), zero new warnings |
| `npx vitest run` (unit) | 226 files, 2014 tests — ⚠️ **measured BEFORE the last edit of this commit**, see "The fourth gate" below; the valid number for the final state is that of the post-merge table |
| `pnpm test:db` — baseline | `install ok` (`ON_ERROR_STOP=1`) and `update ok` (re-application), in both rounds |
| `pnpm test:db` — invariants | 412 pass; **1 red per round**, in a test that changes location — cause under investigation by W3, see below |
| E2E on screen | `1 passed`, with visual evidence and sabotage confirmed |

### The measurement that doesn't close cleanly — and the conclusion I DRAWED

**What I measured, and is still valid:** two complete rounds of `pnpm test:db` on my SHA, two
red, in tests **different** from the follow-up family.

| round | door | test that failed |
|---|---|---|
| 1st | `TEST_DB_PORT=54371` | `tests/invariants/followup-turn-bridge.test.ts` (`expected 2 to be 1`) |
| 2nd | `TEST_DB_PORT=54373` | `tests/invariants/followup-reactivity.test.ts` (`expected +0 to be 1`) |

`followup-turn-bridge` passes isolated in the same SHA (`5 passed`, exit 0). No file
follow-up was played on this branch (`git diff --name-only 99cd0fc..HEAD | grep -i followup` →
empty).

**What I CONCLUDED from there, and it was beyond the given: "it's not from this wave".** Removed.

What supported the conclusion was the absence of deterministic regression plus the fact that I had no
played follow-up. Neither deletes this branch: the mechanism W2 found — two
different clocks, `node-handlers` in 201 against the baseline in 6497 — explains **sensitivity to
runtime**, and any change that alters the suite's tempo can trigger this without touching
a follow-up line.

And the decisive number is the one I **didn't** have: **zero base control runs**. W3 measured
with a better ruler — base **green in 11 runs**, its branch **6 failures in 8**, with the test
identified. Against 11 clean runs, my "2 of 2" is no longer evidence of a sick trunk and
becomes evidence that **branches fire**, including mine.

**The lesson, which is the same one that the Maestro recorded about himself:** I used a small sample to say
"cannot conclude" when the conclusion was unfavorable to me, and I used the SAME sample to
conclude when it was favorable to me. The error is not the sample — it is that it changes strength according to the
supporting side.

**Item with owner:** W3 took over. My contribution is the measurements below — **stated by
SHA, never aggregated**, because adding runs from different code states under the label "a
branch" is the error that W3 itself portrayed in its series:

| SHA | what is | racing | result |
|---|---|---|---|
| `4202acf` | pre-merge | 2 | 2 red, in **different** tests (`followup-turn-bridge`, `followup-reactivity`) |
| `dc20317` | post-merge, final state | 3 | **3 green** (`413 passed \| 1 skipped`, exit 0 on all three) |

**What this does NOT prove:** that it disappeared. Three green runs do not refute an intermittent phenomenon —
W3 has already stated this about her three, and it applies the same to mine.

### The second mechanism, confirmed by independent reading

W3 found a mechanism that **is not clock dependent**, and I confirmed it in the code without leaving
do achado dela — `supabase/baseline.sql:6485`:

```sql
create or replace function fn_claim_due_followup_enrollments(p_limit int, p_lease_seconds int)
...
    select id from followup_enrollments
    where status in ('active','waiting_reply') and next_eval_at <= now() ...
    order by next_eval_at limit p_limit for update skip locked
```

**There is no `organization_id` in the signature or body.** The claim sweeps `followup_enrollments`
whole. Measures I add to her finding:

- `DEFAULT_CLAIM_LIMIT = 20` e `CLAIM_LEASE_SECONDS = 120` (`lib/followup/engine.ts:29-30`);
- `runFollowupTick` **swallows** claim failure (`catch { return summary }`, line 409): returns
`claimed: 0`, which is indistinguishable from "nothing due" — both mechanisms produce the SAME
  sintoma, como a W3 disse;
- **not leakage between tenants.** The batch is global, but each enrollment is processed with the
`orgId` his (`loadFlowGraph`/`loadLeadFacts` filter by organization). The defect is another:
**starvation**. In an installation with more than one organization, anyone who has more than 20 follow-ups
losers monopolizes each tick — and, as the order is `next_eval_at` ascending, whoever is
backward continues to have the oldest ones. It is **persistent** starvation, not transient, and reaches
in silence the invariant 4 of the doctrine ("no demands without next step") in organizations
  menores.

Today the real impact is low because current use is by a single operator; in a multi-tenant SaaS, no
he would be. **Not an item in this wave** — it's a record for whoever closes the follow-up.

---

## After the base merge (`feat/ia-360-mcp` = `210669c`)

The Maestro corrected the **two** defects that I reported from here at the base, and I merged. Three things
They changed what I had written, and they all required adjustments — not just the code:

### 1. The six writings became `apenasHumano`, by PARITY

The base introduced `apenasHumano` into the catalog and rewrote the reachability gate: it left
of demanding "every capability is achievable" and began to hunt for **unstated restriction**. The ruler
What decides the role of a tool is **what the equivalent HTTP route requires**.

Medi as minhas: `pipelines/[id]/stages`, `webhook-sources` e `automation-rules` exigem `manager`,
all three. **There is no divergence here** — unlike the four lead tools, whose routes
they ask for `agent`. Not even a human attendant configures the operation on the screen, so download it to `agent`
it would give AI a power that the product does not give to a person with the same role.

**The consequence, said without makeup:** in the "Organize the operation" package, a published agent
**read everything and change nothing**. The ten readings are the real gain—explain the operation, diagnose the
input that stopped, show automation that failed, stop inventing marker. The six writings
exist, they are reachable by client MCP with the role of manager (this is what E2E exercises), and the screen
now **says** that they are operated by people, instead of letting the owner call thinking that the agent will
to use.

### 2. The gate was COMBINED, not chosen

My file and the base one had the same name and divergent content — independent convergence
after my report. Resolving by choosing a side would lose half in silence. The result has
both halves:

| origin | what does it contribute |
|---|---|
| base | `apenasHumano`, zero debt, "unattainable BY ACCIDENT", "brand cannot lie" |
| my | "writing that changes the house does not enter via shortcut" (the SYMMETRIC fault), orphan exception guard, and the **positive control** that reads the mint source |

Positive control is what stops the entire file from passing by itself the day someone changes
the role of the ephemeral token — the two lists would continue to classify by a dead ruler.

**Combined gate sabotage:**

| Sabotage | Result |
|---|---|
| remove `apenasHumano` from `crm_archive_stage` (restriction becomes an accident) | `1 failed \| 6 passed` |
| download `crm_archive_stage` to `agent` (shortcut + lying mark) | `2 failed \| 5 passed` — the two guards accused |

Restaurado: `7 passed`.

### 3. BUG-01 has a SISTER that wasn't fixed — and I had wrong text in the repo

BUG-01 fix (`bddeeb6`) aligned the native runtime: `lib/ai/runtime/agent.ts` passes
`run.agent_id`. I checked the three paths before rewriting my comments, and **o
third party was not**: `lib/mcp/auth.ts` `deriveActor()` continues to return the RUN id (from scope
`agent_run:<uuid>`) or, without it, the TOKEN id — the path of an external client MCP.

**Consequence measured by reading:** a tool that issues `crm_lead_activities` called by MCP
external with `actor:ai_agent` tries to write to `actor_agent_id` (FK for `ai_agents(id)`) an id that
it is not from an agent → `23503`, and the broadcast fails quietly, silently. It is the same defect as the BUG-01, in
remaining instance. **I didn't fix it:** scope `agent_run:<uuid>` doesn't carry the agent id, and
getting it out would require changing what `mintEphemeralToken` writes — transversal, and the file is gone
from being touched by the base. **For the Maestro.**

This also forced me to **correct five of my texts that have aged lying** (the comment
from `lib/operations/authorship.ts`, migration 0101, the `baseline.sql` appendix, the MANIFEST line
and the living map card). Everyone said "the three paths disagree", which is no longer true
30 minutes after I wrote. The decision not to create FK remains correct; the **reason** has changed,
and wrong reason in the repo is worse than missing reason — the next person to read it decides with him.

---

## Post-merge final state

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx eslint .` | 0 errors, 170 warnings — the epic baseline |
| `npx vitest run` (unit) | **226 files, 2017 tests passing**, exit 0 — run AFTER last edit of commit |
| E2E on screen | `1 passed (1.9m)`, exit 0, run against post-merge SHA with new `next build`; catches regenerated in `evidence/ai-360-w4/` |

### The fourth gate, and what it revealed about my own measurement

`tests/unit/evidence-referenced.test.ts` recusou o HANDOFF por citar capturas em
`.superpowers/evidence/`, which is a work folder and does not go into `git ls-files`. In a project
open, evidence cited and not delivered is an unsupported statement for those who clone. The three captures
went to `evidence/ai-360-w4/` (versioned) and **the spec started writing directly there** — delete
the symptom would leave the next round recreating the problem.

**Attribution corrected.** I wrote before that this gate "came to the base". Wrong in both senses, and
the Maestro charged for the correction — wrong credit sends the next person to look for the wrong owner when the gate
to disturb. Measured: `git log --diff-filter=A` → born on `49a3cb0` (2026-07-24, epic **crm-vivo**),
it evolved in six commits, and `ce93ab0` (2026-07-27, growth) was the **final touch** (+8/−2). Both
were already in `origin/main` = `687716a`, so **the gate was already in my branch from the first
commit** — did not come in the merge.

**And that's where the interesting finding is, because it's about me.** If the gate was already there, why did the
suite that I reported as `2014 testes passando` didn't catch it? I went to measure instead of guessing: I restored
the `HANDOFF-ia-360.md` of `4202acf` on the disk and ran the isolated gate — **fail**
(`HANDOFF-ia-360.md não cita imagem fora do versionamento`).

The cause is not the gate: it is the **order in which I measured**. I ran the complete suite and, only then, wrote the
section of Milestone 3 with the quotes — and I committed the two things together in `4202acf`. The number was not
false; it simply **didn't describe the commit I assigned it to**. I measured against a disk that
changed before the commit closed.

The rule I should already be applying, written here for the next person (and for me): **o
`vitest run` that supports a claim about a SHA run AFTER the last edit that goes into it**,
never before. That's what I did in the final round — `2017 testes`, with the tree already in the commit state.

> **Note about the number, so he doesn't hitch a ride.** An intermediate round gave `2019`. No
> traced the origin of the difference of two; What I verified is that **no test files disappeared**
> (226 in both) and that the two dynamic generators that this work touches on continue covering what
> devem — the catalog gate runs on the 31 tools (`99 passed`) and the evidence gate on all
> documents that cite evidence (`32 passed`). The difference is in `it` generated by data, not in
> coverage lost. I record this because "it's probably X" in a status footer is exactly what
> type of sentence that no one audits later.

---

### Orchestration — four waves in parallel (from `99cd0fc`)

Each wave has its own worktree (two implementers in the same worktree is the rule that breaks the most
work in parallel) and writes to a unique catalog file — the aggregator
`lib/mcp/tools/catalog/index.ts` costs **one import line and one spread** per domain.

| Wave | Pacote | Dono | Worktree / branch | Despacho |
|---|---|---|---|---|
| W1 | human panel | Architect | `-ia360-w1-painel` / `feat/ia-360-w1-painel` | `docs/handoffs/waves/W1-human-dashboard.md` |
| W2 | `reter` | DevVivo | `-ia360-w2-reter` / `feat/ia-360-w2-reter` | `docs/handoffs/waves/W2-not-lose-the-customer.md` |
| W3 | `escalar` | Conductor | `-ia360-w3-escalar` / `feat/ia-360-w3-escalar` | `docs/handoffs/waves/W3-pass-for-human.md` |
| W4 | `organizar` | MaestroConexoes | `-ia360-w4-organizar` / `feat/ia-360-w4-organizar` | `docs/handoffs/waves/W4-organize-to-operations.md` |

Items in the shared plan: `IA360-W1` … `IA360-W4`, with acceptance criteria proven on screen.

**Progress record:** each wave writes to `HANDOFF-ia-360-W<N>.md` in the worktree itself; the
Maestro consolidates here. Correction applied shortly after dispatch — the original order sent the
four write to this file, which would guarantee merge conflict in every hunk, and conflict
resolved automatically is where a finding disappears in silence.

**Armed watchman:** persistent monitor reading **artifact** (SHA of each branch, dirty tree) in addition to the
state of terminals — terminal `Idle` does not prove that nothing was done, and `Busy` does not prove that something
came out. It also covers the downtime: 30 minutes without a new commit in any wave will issue an alert, because
Monitor silence is indistinguishable from "is running".

### Waves not yet shipped

| Wave | Package/Scope | Status |
|---|---|---|
| W5 | `evoluir` — knowledge, skills, flywheel proposals, org memory | package **empty**; taken over by the Maestro |
| W6 | complete leads (notes, timeline, score, checkpoints), contacts, conversations, orders and products | awaits free terminal |

---

## FINAL STATUS — `dffa823a`, clean tree

| Gate | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 · 171 warnings, 0 errors |
| `pnpm test:unit` | **236 files · 2190 passed** |
| `pnpm test:db` | **67 files · 457 passed \| 1 skipped** (applies the 6 migrations to the new database AND re-applies to the existing one) |
| `pnpm build` | exit 0 |
| E2E (sealed pass) | **11 specs passed**, with 45 capacities and new paper in the same environment |

**Catalog:** 16 → 45 capacities. **Migrations:** 6, no duplicates of `NNNN`, each
one with an idempotent appendix in the baseline and a line in the MANIFEST. **Evidence
versionada:** 152 files, all cited per document (gate `evidencia-citada`).

### The new paper, in one sentence

`ai_operator` sits between `agent` and `manager` and lives **only within the scope of the token
ephemeral, never in `user_organizations`** — this is what makes the agent achieve
schedule/cancel return without any PERSON gaining the same power. CHECK the
database, `fn_role_at_least` and RLS were intact: zero impact on installation
existing.

### Open items (with owner, cause and number)

| # | Item | Status |
|---|---|---|
| 1 | **Follow-up Starvation** — global claim with limit of 20; org with >20 losers monopolizes every tick | invisible today (single-operator), record in multi-tenant SaaS |
| 2 | **`followup-reactivity` flashing** | **lowered, not closed** — 9/9 green on both sides in paired experiment; declared power: rate of 25% would be zero-in-9 7.5% of the time. CSV of the 12 races in `docs/testing/` |
| 3 | **`update.sh` spits out 307 errors** — 112 dump indexes without `if not exists` | install clean; fix is to change how the kit generates/consumes the baseline |
| 4 | **BUG-01's sister** in `deriveActor` | purposely sequenced after W2; cured by degradation (enters as a system instead of dying in FK) |
| 5 | **App unusable below 768px** — fixed 240px sidebar does not collapse | measured: 150px of content in 390px. Not fixed: would change the scope of the epic at the end |

### What only appeared because someone tested what the tests did not test

- **W4 tested the USE, not the instant:** approved the seal on a newly installed pipeline
  and failed after simulating a month — 13% of the signal, 12% of the list height.
- **W3 ran REAL AGENT:** the 6 capabilities were connected and mounted on the
  shift, and **none were called**. Having is not using. Closed fixing the path
  lineup, not the tool description.
- **W1 made a quality pass:** found the row of tabs pushing the page
  whole, and fixed it in the shared **class** (`AppShell` + `TabsList`), no
  on her screen.

---

## Summary — what the epic delivered (SHA `34e3425` + final W3 merge)

### The three pillars

**Pillar 1 — AI has hands.** Catalog of **16 → 45 capabilities**, with the two packages that were born
voids filled. Invariant 4 of the doctrine ("nothing dies without a next step") was **impossible**
to meet at baseline — the agent did not have a single ability to schedule returns. Now
has, with a caveat stated below.

| Package | Capabilities |
|---|---|
| Organize the operation | 15 |
| Service · pipeline · Escalation · Retention | 6 each |
| Governance | 4 |
| Learn and evolve | 2 |

**Pillar 2 — the human has a panel.** ToolPicker per journey, with declared risk and capacity
`apenasHumano` distinguished; real use tab, reading the `api_audit_log` that existed since Spec 11 and
**no screen read**.

**Pillar 3 — people's language.** Mechanical gate with list of prohibited jargon, coherence between
technical category and announced risk, and single label per capacity. Sabotaged in three directions.

### Eight root defects, almost all pre-existing in `main`

Everyone from the same family: **failed silent**.

| # | Defect | Found by |
|---|---|---|
| 01 | `actor.id` it was the run and the FK was waiting for the agent — AI activity died with 23503 | W4, resolved by W2 |
| 02 | 4 writing capabilities unreachable by the agent, with the error returned to the model | W4 |
| 03 | `force_human` was never cleaned — "return to bot" returned nothing | W3 |
| 04 | the return had no type in the timeline: half continuity read as continuity | W3 |
| 05 | the agent was unable to register a call | W3 |
| 06 | the gate confused deliberate restriction with accident | **my**, revealed by W3 |
| 07 | canceled indistinguishable from fired — queue said "Completed" for unexecuted return | W2 |
| 08 | the return route had no screen door at all; half of passages outside the timeline | W3 |

### What was left open, owned and chewed

1. **Two feedback capabilities awaiting product decision** — `crm_schedule_followup` and
   `crm_cancel_followup` ask for `agent`, routes require `manager`. Red gate on purpose.
2. **`IA360-FLAKY`** — root cause closed on three fronts: `node-handlers.ts:201` uses the clock
   **process**, while `baseline:6497` compares with the **database** clock. Precedent in `lib/leads/risk-seed.ts`
   with the fix ("anchor to the database clock, never weaken the assertion").
3. **`update.sh` spits out 307 errors** — 112 dump indexes without `if not exists`. Install clean.
4. **BUG-01**'s sister in `deriveActor` — purposely sequenced after W2 enters, to
   don't create a third divergent path about what `actor.id` means.
5. **`organizar`: the agent reads everything and changes nothing** — the 6 configuration writes are `apenasHumano`
   by measured parity with the routes. Changing this is a permission model decision.

### What orchestration taught

The strongest finding was not technical: **two waves found the same defect independently and
resolved differently — and the one that seemed "just a field detail" was the right one.** If the conflict of
merge hadn't forced me to read the W2 diff, BUG-01 would have been "resolved" with two of the
three paths still broken.

And the gate of one wave rejected the delivery of another who never spoke to her. This is what the network
security is there to do.

---

### The flaky: two possible mechanisms, and the experiment that W3 designed

**Mechanism A — two clocks (W2).** `lib/followup/node-handlers.ts:201` writes
`next_eval_at = clock()` (process); `supabase/baseline.sql:6497` complains to
`next_eval_at <= now()` (database). Precedent documented in `lib/leads/risk-seed.ts`.

**Mechanism B — the batch is GLOBAL (W3), and is not clock dependent.** Verified by Maestro:
`fn_claim_due_followup_enrollments(p_limit, p_lease_seconds)` **does not receive `organization_id`** — the
`order by next_eval_at limit p_limit` scans the entire database. The test requires `scheduled === 1` with
`limit 5` on a shared database: the five oldest expired enrollments **from any
organization** fill the batch and the test batch is left out. And `runFollowupTick` swallows claim error
returning `0`, then **both mechanisms produce the same symptom**.

**Pure time probe (W3), with the limit declared by itself:** a file that only uses clock
and does not touch the database, at 45s and 150s (beyond the 120s lease) — both green, `2 de 2`. If the
phenomenon was sensitive only to execution time, the 150s should reproduce. **She doesn't use it
to refute anything**: there are 2 runs per configuration, and in her words, "use a small sample only
when she favors me it's exactly the mistake you two just portrayed." It's given, no
verdict.

**Experiment in progress:** paired, SHA **fixed** on both sides (`99cd0fc` control × `6a49417`
treatment), 6 rounds **alternating** base-branch-base-branch — alternating because the load of the
machine varies over hours, and rotating one entire side before the other confuses effect with
time.

### The aggregate that three people did wrong, in the same way

| Who | What added | Why it wasn't worth it |
|---|---|---|
| me | 1 red in 4 rounds, **anonymous test** | I used it to conclude "it's from the trunk" after having said that a sample of that size didn't conclude anything |
| W4 | 2 in 2 in "her branch" | **zero** base control runs; and the 2 were pre-merge |
| W3 | 8 races under the label "a branch" | there were **three** code states in there, and one of the red ones came after isolation |

The sentence that W4 wrote that summarizes the three: *"the error is not the sample, it is the change in strength
according to which side it supports."*

None of the three were asked to recant — the three took it upon themselves when a better number
he appeared. What invalidated was the **aggregate**, not the controls.

---

## QUALITY passes — what the green E2E didn't catch

E2E proves that it works. It doesn't prove that it's **good to use**, and it doesn't prove what
happens after the installation lives for a while. Two waves made this pass
on their own, and they both found a real defect.

### The authorship seal became noise with the pipeline used (W4)

The seal was approved in a **newly installed** pipeline: one agent step, eight
factory without authorship. One month of use simulated and measured again: assistant 1,
you/team 7 — **13% of the signal was what matters, and the seal ate 12% of the height of the
list**. Seven lines telling the owner that it was he who moved it, drowning the
the only thing he needs to see.

Corrigido: changes made by a person do not generate a seal. **100% of the signal, 2% of the height,
196px shorter list.** The resulting ambiguity is harmless — no badge means
"it was a person" or "it is before 0101", and in both cases the answer to the question
what matters is the same.

Second defect in the same place: the seal responded *"why do I see this"* and did not
*"what do I do next"* — half of invariant 5.

Evidence: `evidence/ai-360-w4/qa-badge-in-pipeline-used.png` and
`evidence/ai-360-w4/qa-screen-of-choice-of-capabilities.png`.

### The tab queue pushed the entire page (W1)

When adding "Capabilities", the queue went from 5 to 6 tabs and measured 814px by 390px
viewport — making the **page** scroll horizontally. Ancestral isolate by
ancestral: the cause was the `min-width: auto` that every flex item has, in the
AppShell.

**Fixed on class, not instance:** `min-w-0` on `AppShell` and
`max-w-full overflow-x-auto` in shared `TabsList` — entire row of tabs
app had the same fragility. Overflow at 390px dropped from 476px to 212, and the 212
remaining were measured as **not from this screen** (agent list overflows
the same).

Evidence: `evidence/ai-360-w1/w1-tablet-768px.png` (usable width) and
`evidence/ai-360-w1/w1-dark-theme.png`.

### Found of product NOT repaired, with the number attached

**At 390px the entire app is unusable:** the sidebar is fixed at 240px and does not
collapses, leaving 150px of content — form field with one letter per
line. **Smallest usable width measured: 768px, with zero overflow.**

It applies to the entire product screen and affects the shell of all of them. **Conductor's Decision:
not fix it in this epic** — would change the scope at the end, without request. Stay with the
measurement together, which is what makes the item actionable: whoever takes it decides with number,
not with printing.

### Three probes that lied before getting it right (W1)

Warnings that she sent instead of just fixing her own case, and that are valid for
whoever measures the screen:

| Probe | How lied |
|---|---|
| `elementFromPoint` | returns `null` outside the viewport, and `null` was read as "covered" — absence read as fact |
| `isVisible` | **does not wait**: the timeout written there does not make the locator wait, and the probe detected a healthy screen that shows the message in 96ms |
| contrast | approved with sample of **2 elements** |

The common pattern: **the probe responded confidently about what it did not measure.** This is the
same family of defects in the epic, in the layer of the measuring tool.

---


## Visual evidence of the cycle with real AI and open screens

**The closed cycle with a real model (W1).** Real key registered ON THE SCREEN, agent
created BY FORM, complete shift in 6.7s — and the AI chose alone
`crm_list_pipelines` and `crm_list_leads`. Step by step:

- `evidence/ai-360-w1/w1-ai-01-credential.png`
- `evidence/ai-360-w1/w1-ai-02-credential-validated.png`
- `evidence/ai-360-w1/w1-ai-03-agent-filled.png`
- `evidence/ai-360-w1/w1-ai-04-test-before.png`
- `evidence/ai-360-w1/w1-ai-05-test-result.png`
- `evidence/ai-360-w1/w1-ai-06-usage-real.png`
- `evidence/ai-360-w1/w1-ai-real-usage-in-dashboard.png`
- `evidence/ai-360-w1/w1-new-01-screen-of-create.png`
- `evidence/ai-360-w1/new-w1-02-filled.png`
- `evidence/ai-360-w1/new-w1-03-created-agent.png`
- `evidence/ai-360-w1/new-w1-03-filled.png`
- `evidence/ai-360-w1/new-w1-04-without-features.png`
- `evidence/ai-360-w1/w1-usage-01-screen.png`
- `evidence/ai-360-w1/w1-usage-02-empty-period.png`

**The seven screens of the epic that had no coverage at all**, opened with real login and
MFA: all with content, none with console error. Proven sound screen is also
result — and until then no one had opened them.

- `evidence/ai-360-w5/screen-knowledge-collection.png`
- `evidence/ai-360-w5/screen-human-inbox.png`
- `evidence/ai-360-w5/screen-usage.png`
- `evidence/ai-360-w5/screen-create-agent.png`
- `evidence/ai-360-w5/screen-skills.png`
- `evidence/ai-360-w5/screen-organization-memory.png`
- `evidence/ai-360-w5/screen-routers.png`

**Other tests from this round:**

- `evidence/README.md`
- `evidence/channels/README.md`
- `evidence/channels/baseline/e2e-paralelo.txt`
- `evidence/channels/baseline/e2e.txt`
- `evidence/channels/baseline/gates.csv`
- `evidence/channels/baseline/unit.txt`
- `evidence/channels/phase2/gates.csv`
- `evidence/channels/phase2/lint-channels.txt`
- `evidence/channels/phase2/lint.txt`
- `evidence/channels/phase2/test-db.txt`
- `evidence/channels/phase2/typecheck.txt`
- `evidence/channels/phase2/unit.txt`
- `evidence/channels/phase3a/send-real-buildcomponents.txt`
- `evidence/channels/phase3a/evidence-errors-meta.md`
- `evidence/channels/phase3a/evidence-screen-templates.md`
- `evidence/channels/phase3a/evidence-webhook-on-live.md`
- `evidence/channels/phase4/adapter-meta-real.txt`
- `evidence/channels/phase4/send-real-template.txt`
- `evidence/channels/phase4/gates.csv`
- `evidence/channels/phase4/evidence-adapter-meta.md`
- `evidence/channels/phase4/evidence-chain-v5.md`
- `evidence/channels/phase4/evidence-send-template.md`
- `evidence/channels/phase4/evidence-inbound-on-live.md`
- `evidence/channels/phase4/evidence-tool-send-template.md`
- `evidence/channels/phase5/evidence-screen-connection.md`
- `evidence/channels/task1/gates.csv`
- `evidence/channels/task4/gates.csv`
- `evidence/channels/task5/gates.csv`
- `evidence/channels/task6/gates.csv`
- `evidence/scenario-23-cycle.md`
- `evidence/f4-dashboard-with-data.png`
- `evidence/f4-dashboard-without-data.png`
- `evidence/f4-evidence-real-whatsapp.png`
- `evidence/ai-360-w4/qa-turns-agent.md`
- `evidence/lgpd.md`
- `evidence/radius-board-MORTO.png`
- `evidence/radius-board-control.png`
- `evidence/radius-dossier-MORTO.png`
- `evidence/radius-dossier-control.png`
- `evidence/radius-inbox-MORTO.png`
- `evidence/radius-inbox-control.png`
- `evidence/radius-x-realtime.md`
- `evidence/video-c23/scenario-23-cycle-5ecb8f.webm`
- `evidence/wave-0-board-before-full.png`
- `evidence/wave-0.md`
- `evidence/wave-1-board-with-agent.png`
- `evidence/wave-1-scenario-1-agent-with-version.png`
- `evidence/wave-1-scenario-1-agent-without-version.png`
- `evidence/wave-1-scenario-1-card-agent.png`
- `evidence/wave-1-scenario-2-filtered-by-agent.png`
- `evidence/wave-1-scenario-2-filter-open.png`
- `evidence/wave-1-scenario-3-owner-agent.png`
- `evidence/wave-1-scenario-3-owner-human.png`
- `evidence/wave-1-scenario-4-viewer.png`
- `evidence/wave-1-devvivo-card-agent.png`
- `evidence/wave-1-devvivo-owner-agent.png`
- `evidence/wave-1-devvivo-reverted.png`
- `evidence/wave-1.md`
- `evidence/wave-2-board-after.png`
- `evidence/wave-2.md`
- `evidence/wave-3-tab-b-before.png`
- `evidence/wave-3-tab-b-after.png`
- `evidence/wave-3-tab-c-other-tenant.png`
- `evidence/wave-3-c10-dashboard-failure-of-read.png`
- `evidence/wave-3-c10-dashboard-inbox.png`
- `evidence/wave-3-c10-timeline-contact.png`
- `evidence/wave-3-c11-timeline-veto.png`
- `evidence/wave-3-c12-after-pulse.png`
- `evidence/wave-3-c12-other-tenant.png`
- `evidence/wave-3-c12d-two-chegadas.png`
- `evidence/wave-3-c12rm-movement-reduzido.png`
- `evidence/wave-3.md`
- `evidence/wave-4-13a-card-with-proposal.png`
- `evidence/wave-4-13b-timeline-approval.png`
- `evidence/wave-4-13c-timeline-rejection.png`
- `evidence/wave-4-13d-one-contact-two-deals.png`
- `evidence/wave-4-13e-expired-authorization.png`
- `evidence/wave-4-14-card-without-proposal.png`
- `evidence/wave-4.md`
- `evidence/wave-5-screen-with-score-case-CONSTRUIDO.png`
- `evidence/wave-5-screen-pair-with-and-without-score-case-CONSTRUIDO.png`
- `evidence/wave-5.md`
- `evidence/wave-6.md`
- `evidence/wave-7.md`
- `evidence/wave-8.md`
- `evidence/wave3-pulse/pulse-light-1-before.png`
- `evidence/wave3-pulse/pulse-light-2-during.png`
- `evidence/wave3-pulse/pulse-light-3-ended.png`
- `evidence/wave3-pulse/dark-pulse-1-before.png`
- `evidence/wave3-pulse/dark-pulse-2-during.png`
- `evidence/wave3-pulse/pulse-reduce-1-before.png`
- `evidence/wave3-pulse/pulse-reduce-2-during.png`
- `evidence/wave6-d20-edit-without-close.png`
- `evidence/wave6-d21-other-tab-on-live.png`
- `evidence/wave6-d24-lead-without-contact.png`
- `evidence/wave7-grouping-by-day.png`
- `evidence/wave7-card-reactivation-decided.png`
- `evidence/wave7-card-reactivation.png`
- `evidence/wave7-worker-window.png`
- `evidence/wave7-security-network.png`
- `evidence/wave7-network-dossier.png`
- `evidence/wave8-agent-move-before.png`
- `evidence/wave8-agent-move-after.png`

---


### The entire screen in Portuguese, not just the capabilities block (W1)

Pillar 3 had been applied IN ONE BLOCK: the capabilities board spoke to the owner of the
clinic and the rest of the same screen spoke to an engineer. Fixed on three screens — and two
of the items were not a translation, they were **false promise**: the budget card said
"pause at 100%" of a ceiling that did not exist, and the validations indicated "Name required"
before the person types.

- `evidence/README.md`
- `evidence/channels/README.md`
- `evidence/channels/baseline/e2e-paralelo.txt`
- `evidence/channels/baseline/e2e.txt`
- `evidence/channels/baseline/gates.csv`
- `evidence/channels/baseline/unit.txt`
- `evidence/channels/phase2/gates.csv`
- `evidence/channels/phase2/lint-channels.txt`
- `evidence/channels/phase2/lint.txt`
- `evidence/channels/phase2/test-db.txt`
- `evidence/channels/phase2/typecheck.txt`
- `evidence/channels/phase2/unit.txt`
- `evidence/channels/phase3a/send-real-buildcomponents.txt`
- `evidence/channels/phase3a/evidence-errors-meta.md`
- `evidence/channels/phase3a/evidence-screen-templates.md`
- `evidence/channels/phase3a/evidence-webhook-on-live.md`
- `evidence/channels/phase4/adapter-meta-real.txt`
- `evidence/channels/phase4/send-real-template.txt`
- `evidence/channels/phase4/gates.csv`
- `evidence/channels/phase4/evidence-adapter-meta.md`
- `evidence/channels/phase4/evidence-chain-v5.md`
- `evidence/channels/phase4/evidence-send-template.md`
- `evidence/channels/phase4/evidence-inbound-on-live.md`
- `evidence/channels/phase4/evidence-tool-send-template.md`
- `evidence/channels/phase5/evidence-screen-connection.md`
- `evidence/channels/task1/gates.csv`
- `evidence/channels/task4/gates.csv`
- `evidence/channels/task5/gates.csv`
- `evidence/channels/task6/gates.csv`
- `evidence/scenario-23-cycle.md`
- `evidence/ai-360-w4/qa-turns-agent.md`
- `evidence/lgpd.md`
- `evidence/radius-x-realtime.md`
- `evidence/video-c23/scenario-23-cycle-5ecb8f.webm`
- `evidence/wave-0.md`
- `evidence/wave-1.md`
- `evidence/wave-2.md`
- `evidence/wave-3.md`
- `evidence/wave-4.md`
- `evidence/wave-5.md`
- `evidence/wave-6.md`
- `evidence/wave-7.md`
- `evidence/wave-8.md`

---

## Rules of method this epic produced

Extracted from mistakes made here, not from theory. Each one has the case that gave rise to it.

### 1. The test that supports an assertion about a SHA runs AFTER the last edit that goes into it

**Source: MaestroConexoes (W4), checking his own number.** He reported `2014 testes verdes` to
a commit where gate `evidencia-citada` should have failed. Went to measure: restored the handoff
of that SHA on the disk and ran the isolated gate — **fail**. The cause was not the gate. It was the **order**:
he ran the suite, *then* wrote the handoff section with the quotes, and committed both things
together.

> The number was not fake. It **did not describe the commit it was assigned to.**

It's the same defect that got me before by another route — I reported `1948 testes` from one round
during which I had sabotaged a file. There was sabotage there; There was nothing anomalous here,
just the natural sequence of working: measuring, writing the record, committing everything. That's why it's more
dangerous.

### 2. "Who created" and "who played last" are different rulers

**Origin: I made a mistake, he corrected it.** I assigned the gate `evidencia-citada` to the growth epic
(`ce93ab0`) using `git log --oneline -1`, which returns the **last** commit. He used
`git log --diff-filter=A`, which returns the **creation**: `49a3cb0`, epic CRM VIVO, 07/24 — and
`ce93ab0` was the last of **seven** touches, with +8/−2 lines.

I was right in essence (it wasn't my gate, it was the repo's) and wrong in the origin. Like himself
observou: writing growth as an origin would send the next person looking for the wrong epic in the same way.

### 3. Blind instrument returns plausible result

Four instances of me in this epic: `grep -c` over filtered log returning `0` (read as
"no error"); counting `ERROR` mixing three log phases; `grep -c` of control leaving with
code 1 and breaking the chain `&&` before the test runs; `find` with wrong precedence of `-o`
listing legitimate file as residue. In all cases, the number was plausible.

The defense that worked was **positive control**: confirm that the sabotage is on the disk before
run, and know the expected floor before measuring (the Architect said "expect ~112" before my
count).

### 4. Wrong extension makes the gate die looking alive

**Origin: my error, found by W3.** I left a `tests/unit/gate.ts` (not `.test.ts`) inside the
her worktree — entering someone else's worktree, which the doctrine prohibits. vitest would **never run it**,
and the file had the header "PILAR 1 GATE". Committed, it would be a lie safety net since
the first day.

---

## Coordination frictions (and how they were resolved)

Three collisions that only exist because five fronts work at the same time. They are registered
because the next person who orchestrates this will find them again.

| # | Collision | Resolution |
|---|---|---|
| C1 | The four waves would write in the same `HANDOFF-ia-360.md` | Each one writes `HANDOFF-ia-360-W<N>.md`; the Maestro consolidates. **Notified too late to W3**, which had already written to the common file — merge needs manual resolution |
| C2 | **Migration numbers colliding.** Last in `main` is `0099`; W1 and W3 chose `0100` **both**, W4 picked `0101`, and W2 picked `0102` with a timestamp older than all — the number was out of the order in which `psql` applies | Maestro relocated in timestamp order: **W2→0100, W1→0101, W3→0102, W4→0103** |
| C3 | Four waves adding block at the end of the same `supabase/baseline.sql` | Guaranteed conflict in the merge. Rule given to all: **keep both blocks**, never choose a side — choosing erases the schema change of the other wave and the self-host clone never receives it |
| C4 | **Five waves running E2E at the same time.** Port is resolved with `E2E_PORT`, but the **bank is shared**: `playwright.config.ts` itself records that the specs use the same organization, the same users and the same bank, and that running in parallel produced 10 to 15 interference failures that disappeared when the spec ran isolated | **E2E phase serialized by Maestro.** Each wave asks for a turn and waits for release; allocated ports (W1 3011, W2 3012, W3 3013, W4 3014). The damage of ignoring this would not be wasting time, it would be **false red** — which no one interprets and which in practice turns off the gate |

| C5 | **Conflict that requires combination, not choice.** W2 removed `reter` from the list `PACOTES_VAZIOS_CONHECIDOS`; W5 got `evoluir`. Git will conflict on that line and **both sides are wrong** | Correct resolution is **empty** list — both packages are populated. It's the most dangerous conflict there is: git shows two plausible sides, choosing one compiles, the tests on the chosen side pass, and the work on the other **disappears without any error**. The second guard of the same file (`dívida declarada não esconde pacote já preenchido`) accuses if the choice is wrong |

### On-screen test rule (applies to everyone)

**Writing the spec is not proof.** Only counts **executed** E2E, with the actual output of Playwright and
visual evidence saved. Plan item does not close without this — it is `CLAUDE.md`'s DoD 12 and the criteria
of acceptance declared in each item `IA360-W*`.

Status at `57384a0`: **no wave has performed E2E yet.** W3 and W4 have spec written and no
committed; W1, W2 and W5 have no spec.

**Bug numbering:** each wave numbered from `BUG-01` in the file itself, so there is collision
between them. The canonical numbering is that of this section; the origin of each one is declared.

---

## Open measurements

### The red invariant of W4 — control rotated, if NOT closed

W4 reported `tests/invariants/followup-turn-bridge.test.ts` failing the full suite
(`expected 2 to be 1` in `tick2.advanced`) and passing isolated in the same SHA, assigning the
state interference between invariants — explicitly stating that it was hypothesis.

**Control run by Maestro** at `5e8a547`, base, clean tree, `TEST_DB_PORT=54391`:
`62 arquivos, 413 passed | 1 skipped, exit 0`. The invariant **did not fail**.

**What the control decides:** overturns the hypothesis of a pre-existing deterministic defect in the base.

> ⚠️ **REOPENED — my "pre-existing" conclusion does NOT hold up.** W3 measured it later, with
> more samples and test identified: **green base in 11 runs**, her branch **6 failures in 8**.
> With n=11 at the base, the trunk defect hypothesis drops to `followup-reactivity`
> specifically. My 1-in-4 was from **unknown test** (I lost the name in the filter), so
> it was probably someone else. Her ruler: identified and n=11. My ruler: anonymous and n=4. Hers
> wins, and I had used mine to tell W4 that I was innocent — which was more than the
> data maintained.
>
> What survives: the **two clock mechanism** found by W2 (`node-handlers.ts:201` uses
> the process `clock()`, while `baseline:6497` compares with database `now()`) remains the explanation
> de why these tests are sensitive. What changes is the **trigger**: it is not the trunk alone, there is
> something in the branches that triggers it. W3 says that the trigger is on her side and that she was unable to
> isolate him — and declared that 3 green runs in the final SHA **does not close the matter**.

**~~CLOSED — flaky is pre-existing in the base.~~** Characterization by repetition, same base
`5e8a547`, clean tree, ports `54401/54402/54403`:

| Rodada | Resultado |
|---|---|
| initial control | `413 passed \| 1 skipped` |
| 1 | `413 passed \| 1 skipped` |
| 2 | **`1 failed \| 412 passed \| 1 skipped`** |
| 3 | `413 passed \| 1 skipped` |

**1 red in 4 base rounds, without any wave changes.** The phenomenon exists in the trunk —
W4 didn't introduce it, and W2 (owner of the follow-up domain) didn't either, since the base doesn't have
change of neither.

**Limitation of my measurement, stated:** I filtered the output by the summary line and **lost the name
from the test** that failed in round 2. I know that 1 failed; **I don't** know if it was one of the two follow-ups that
W4 saw it. To find out, you need to repeat capturing the entire output — and with an observed rate of ~25%,
there are several rounds.

**Comparison that CANNOT be made:** base 1/4 versus W4 2/2 seems like a difference, but with that number
of samples does not distinguish anything. What is established is the existence on the basis, not the rate.

**What initial control did NOT decide:** a green run does not refute flaky. If the phenomenon is interference from
state, it is nondeterministic by definition — a green photo at the base versus a red photo at the bottom.
W4 does not distinguish *caused by W4* from *flaky that happened to fall that round*. It remains open
until the second round of W4; if it repeats at the same point, the next step is to run the isolated invariant
~5× on each branch.

**Discarded noise:** the `ERROR: duplicate key ... uniq_system_update_runs_dispatched` that appeared
in the W4 log it also appears **in the base with the green suite** — it is some test exercising conflict, not
symptom.

**Method correction (mine).** I raised as an alternative that two waves running `test:db`
competing runs used the same database, because `followup-turn-bridge` belongs to W2. The hypothesis
had **two** defects, not one:

1. `scripts/test-db.sh` has `set -euo pipefail` and a container with a unique name per PID — if the port
   is occupied, `docker run` fails and the script stops; the second wave does not read the first wave's database.
2. Worse: the W4 worktree is in **another branch** and does not contain any follow-up changes from W2.
   She could never affect him.

Registered because it was the **more interesting** explanation of the two, and the interesting one is precisely the
that passes without being measured — would have diverted W4's work to hunt a ghost, dressed as
maestro find.

---

### `update.sh` spits out 307 errors on the terminal of anyone updating a clone

**Found by W1**, running the baseline. **Her diagnosis corrected by Maestro**, and the
correction changes the action.

She assigned it to a `create index` without `if not exists` **in the appendix**
(`idx_crm_leads_org_expected_close_overdue`) and suggested a one-line forward-fix. Measured:
index is on **line 2410** and the appendix starts at **3987** — it's from **dump**, and has 111 siblings.

> **Architect's Refinement, accepted and remediated.** I had written that "no dump `create`
> has `if not exists`". Inaccurate: in the dump, the **38 tables HAVE** guard; those who don't are the
> **indexes**. Count: 95 `CREATE INDEX` + 17 `CREATE UNIQUE INDEX` = **112 no guard**.
>
> My first count was 95 and his was 112 — **ruler disagreement, not in fact**: me
> filtered only `^create index` and left `unique` out. Comparing the total was what exposed the
> difference. The expected floor of `ERROR` in the update comes from these 112, so a capture that would return
> much below that would be a sign of a dull instrument, not a small problem. That's why `update.sh` runs without `ON_ERROR_STOP`: it's design, not carelessness. THE
forward-fix of a line would make the error in that line disappear and lead the next one to conclude that
resolveu.

**Scaled** in `5e8a547`, `TEST_DB_PORT=54410`, counting per log phase:

| Phase | `ERROR:` |
|---|---|
| INSTALL (new database, `ON_ERROR_STOP=1`) | **0** |
| UPDATE (reapply to an existing database) | **307** |
| suite of invariants | 28 (tests exercising RLS/CHECK — not failure) |

`update` **ends green** — works. But whoever updates a clone sees 307 red lines
pass. By the doctrine that the installation is the product, this is a bad first impression of a
path that is technically correct.

**Not fixed in this epic:** really fixing it is changing how the kit generates or consumes the baseline
(idempotent dump, or `update.sh` filters out expected errors and fails loudly on unexpected ones) —
bigger than a line and bigger than this epic. Own item.

**Method note:** the first count I did was `0` because the log was filtered by the line
summary and the install lines hadn't even been saved — zero due to a blunt instrument, not due to
absence. The second gave `335` mixing the phases, and 28 of those were tests exercising policies,
not defect. The number that counts is the one within the phase.

### Migrations: no duplicate, out of order, and accepted as such

The allocation I gave (W2→0100, W1→0101, W3→0102, W4→0103) was **not** the one that counted: a hook from the repo
it collided and the waves self-organized before my message arrived. End state:

| Wave | Archive | Application order (timestamp) |
|---|---|---|
| W2 | `20260804180000_0102_...` | 1st |
| W3 | `20260804200000_0100_...` | 2nd |
| W4 | `20260804210000_0101_...` | 3rd |
| W1 | `20260804220000_0103_...` | 4th |

**No duplicate** — which is what actually breaks it. The number does not follow the order of application, which
It is cosmetic (the runner applies it by file name) and only confuses the reading of the MANIFEST. **Decision:
accept.** Renaming in four branches, two already closed and with merges ahead, is a real risk for
aesthetic gain.

---

## Bugs found and fixed

Format of each entry: where it was found (SHA + by whom + executing what), the **symptom
observed** (not the hypothesis), the root cause proven, the fix with SHA, and the proof that the test
fail first and pass later.

### BUG-02 — writing capacity unreachable by the agent, failing silently · FIXED

- **Found in** `99cd0fc` by **MaestroConexoes** (W4), assembling the operation catalogue.
- **Confirmed** by independent remeasurement by Maestro before acceptance.
- **Pre-existing in `main`** — did not come from this epic.

**Symptom observed.** `crm_create_lead`, `crm_update_lead`, `crm_move_lead_stage` and
`crm_send_whatsapp_message` declare `requiresRole: "manager"`. Published agent receives paper
`agent`, literal and fixed, in the two paths that create the context MCP
(`lib/ai/runtime/agent.ts:341-366` and `lib/agent-engine/edge/crm/mcp-tools.ts:68`).
`ROLE_RANK.agent` (2) `< ROLE_RANK.manager` (3), then `ensureRole` throws 403 — and
`wrapMcpTool` returns `{ error }` **to model** instead of overflowing. The model reads the error, follows
talking, and **nothing appears on the human's screen** saying that the ability he turned on did not
exists in practice.

**Root cause — divergence, not security policy.** The four equivalent HTTP routes require
`agent`, all:

| Route | Paper Required |
|---|---|
| `app/api/v1/leads/route.ts` | `agent` |
| `app/api/v1/leads/[id]/route.ts` | `agent` |
| `app/api/v1/leads/[id]/move/route.ts` | `agent` |
| `app/api/v1/messages/route.ts` | `agent` |

A human attendant with role `agent` creates a lead, moves steps and sends a message on the screen. AI, with
the **same role**, none of them could. Is Decision 4 of the briefing violated in production: the AI and
the human operating by different rules, and the system lying to one of the two.

**Correction** (`bddeeb6`): `requiresRole` aligned to `agent` on all four
(`lib/mcp/tools/leads.ts`, `lib/mcp/tools/messages.ts`) — restores the parity that the product already
Practice, don't loosen anything. And the silence, which was the worst part: refusal for paper **is not a mistake
execution, it is a configuration defect**; `lib/ai/runtime/tools.ts` starts emitting `logger.error`
to `McpAuthError` before returning to the model.

**Proof.** `tests/unit/capability-reachable-through-agent.test.ts` (written on W4, brought to the
base, debt list emptied). Sabotaged with `crm_create_lead` back in `manager`:
`1 failed | 2 passed`. Reversed: `3 passed`.

### BUG-01 — the AI acted and the timeline did not register · FIXED

- **Found in** `99cd0fc` by **MaestroConexoes** (W4). Confirmed by independent remeasurement.
- **Pre-existing at `main`.**

**Symptom observed.** `crm_lead_activities.actor_agent_id` has FK for `ai_agents(id)`
(`supabase/baseline.sql:7293`) and `lib/leads/activity-emitter.ts:131` derive their authorship from
`actor.id`. The native runtime passed `run.id` — which does not exist in `ai_agents`. All activity
emitted by him broke with `23503` and **failed low, silently**.

**Root cause.** Two paths disagreeing on what `actor.id` means: the harness has always used
the **agent** id (`mcp-tools.ts:68`), the native runtime used the **run** id.

**Correction** (`bddeeb6`): `lib/ai/runtime/agent.ts` passes `run.agent_id`.

> ⚠️ **THIS FIX HAS BEEN OUTSTANDING — do not use it as a reference.** W2 found the same bug
> independent way and solved it better: instead of changing the field, **separated** `id` (correlation of
> audit, varies by runtime) from `agent_id` (the line at `ai_agents`, the only one that can go to a
> column with FK), also playing `lib/api/handlers/types.ts`, `lib/leads/activity-emitter.ts` and the
> harness.
>
> Mine loses for three reasons, measured in her diff:
> 1. breaks the run correlation in the audit — `metadata.actor_id` would become the agent;
> 2. **fixes 1 of `actor.id`'s 3 producers.** There are three, and I've only seen two: the
>  native runtime puts the run id, the external MCP token puts the scope run `agent_run:` or the id
>  of the token itself, and the engine sending ends up putting the literal string `'agent-engine'`. Mine
>  fix left the last two broken — and I would have declared the bug resolved;
> 3. hers degrades safely: without `agent_id` the line enters as a system and loses **authorship**;
>  mine, when I made a mistake, I lost the **entire line** in the FK.
>
> **Resolution of the conflict in `lib/ai/runtime/agent.ts`: take the W2 side, in one piece.**

**Measurement of the base after the two corrections**, at `9fc1cc3` with a stable tree throughout the entire period.
execution: `pnpm test:unit` → 225 files, 1948 tests, exit 0. `pnpm typecheck` clean.

> Method note: the first measurement in this suite was **discarded** — I had sabotaged it
> `lib/mcp/tools/leads.ts` as she rolled. Number measured against moving disc is not valid,
> even when the result is the same.

### BUG-03 — "return to automatic service" did not return anything · FIXED

- **Found in** `99cd0fc` by the **Maestro** terminal (W3), when extracting the
  `POST /api/v1/conversations/[id]/reactivate-bot` to `lib/escalation/resume.ts`.
- **Confirmed** by independent measurement by the Maestro of the epic: `grep` by `force_human` in
`lib/`, `app/` and `workers/` returns **zero** writes of `false` throughout the base.
- **Pre-existing at `main`.**

**Symptom observed.** The route responded `{ reactivated: true }` and the agent remained silent for
always.

**Root cause.** The transition to human turns on **three** locks and the route released one.
`contacts.force_human = true` was not written back to `false` anywhere in the repo — and it is
read by worker (`skip("force_human")`), by guard `isLeadInHandoff` (NO-OP before any
model call) and by `before-send.ts` (`(is_blocked or force_human) as stopped`, who vetoes all
envio).

**Correction** (`c0db6aa`): releases the owner according to the existing rule, clears the crossing marks and cleans
`force_human`. **Proof:** invariant against real Postgres running the **real** guard function,
showing both states (`true` with just the clean silence, `false` with `force_human` together).

### BUG-04 — the lap disappeared from the business timeline · FIXED

Found by W3. `crm_lead_activities` had `handoff_triggered` and **no** type for the return: on
timeline the client left for one person and never came back — half continuity, which reads as
continuity. Fixed with type `handoff_resolved` emitted through a shared constant
(`c0db6aa`).

### BUG-05 — the agent was unable to register anything in a ticket · FIXED

Found by W3. `agent_case_events.kind`'s CHECK had no honest value for "the agent
recorded what happened after"; reusing `lead_provided` or `human_replied` would make the timeline
of the so-called lie about who acted — and it is from this record that the summary given to the next
attendant. Fixed with migration + appendix in baseline + MANIFEST, including type sabotage
"the migration did not reach the baseline" (`c0db6aa`).

### BUG-06 — the gate confused deliberate restriction with accident · FIXED

- **My defect (Maestro), introduced in `bddeeb6`** when fixing BUG-02.
- **Revealed** by W3, who marked `crm_resume_ai_attendance` as `manager` on purpose.

**Symptom observed.** I turned the reachability gate against the W3 catalog and it accused
`crm_resume_ai_attendance` along with real debts — disapproving a **correct** choice.

**Root cause.** The rule I wrote ("every capability is reachable by the agent") is false. Some
**should not** be within his reach: `inbound-turn.ts:607` records the hard rule that only the
human/CRM releases a handoff, and an agent capable of calling that tool would free itself from its own
handoff.

**Correction** (`5f9dd97`): the catalog gained `apenasHumano`, and the gate started hunting only the restriction
**undeclared** — the one that was left out of reach due to carelessness and failure to remain silent. One came in together
second assertion against the worst combination: tool marked as person operated **but reachable
by the agent**, who says one thing on the screen and does another.

**Proof:** sabotaged in both directions — unreachable without the mark disproves the first assertion; brand
liar in achievable tool disapproves the second. Reversed, 4 green.

**Product consequence** (passed on to W1): capacity `apenasHumano` needs to appear differently
on the screen, and zero use of it is **not** a sign of idle capacity — it's expected.
BUG-01 and BUG-02 above are already corrected with testing in this wave. BUG-03 is pre-existing,
### BUG-04 — timeline repeated the same phrase twice (found by LOOKING, not testing)
- **Found at:** `31332c0`, by DevVivo, opening the dossier in the browser — **after** a wave
  be declared ready, with typecheck, 1994 units, 421 invariants and green E2E.
- **Observed symptom:** the dossier renders the type label and, underneath, the `reason`. With the reason
  starting with the same sentence, the screen said:
  `Retorno agendado` / `Retorno agendado — reconfirmar a proposta que o cliente pediu para pensar`.
  Ditto for canceling and terminating.
- **Why didn't any test catch on:** the assertions were about what NEEDS to be in the text
  (`toContain(motivo)`). Nothing said what CANNOT be — a redundant `reason` satisfies
  `toContain` perfectly. The gate measures presence, not readability.
- **Correction:** `motivoLegivel()` in `retorno-crm.ts` (the reason becomes just the WHY, with
  capital letter) and `encerramento.ts` becomes `Ganho` / `Perdido — <motivo>`. It's the standard
  that `stageChangeReason` already followed: the label names what, the reason tells why.
- **Proof of the fix:** new block in `tests/unit/mcp-retention-tools.test.ts` ("the text that appears in the
  timeline") comparing reason against `ACTIVITY_LABELS`, and a new E2E case that reads the
  RENDERED dossier. Sabotaged (reason repeating the label): 2 members disapprove.

### BUG-05 — the agent was unable to use its own ability (found with REAL MODEL)

All the wave proved so far was that the capability **works when called**: E2E,
invariant and unitary invoke the direct handler. Nothing proved that the agent **finds**,
**chooses** and **assembles the arguments** alone — which is what the owner buys.

`scripts/evidence-template-chooses-return.ts` turns the actual shift (`runAgent`, same as the button
"Test Agent" calls it), with real model and credential. The scenario is a SITUATION, never a
instruction: nowhere does it say "use the schedule return tool".

> *"I just got off the phone with Customer Return E2E. He said he can only decide on
> the proposal in three days and asked us to look for him again that day."*

**First round result: return was NOT scheduled.** Three defects in series, all
found only because a real model was in charge:

| # | What the model did | Root cause | Correction |
|---|---|---|---|
| to | Called `crm_search_contacts` with the customer's name and received **zero** for a contact that EXISTS; concluded "it may be necessary to add the customer to the CRM" | The search filtered `name`, `email`, `phone_number` — **never `display_name`**, which is the column that the UI shows and that WhatsApp fills in (WhatsApp's contact is born with it). Measured in this installation: **15 of 33 contacts** have `display_name` and no `name` | `display_name` enters `OR`, and the term becomes escaped (`%`, `_`, `,`) — a comma in the name injects an extra condition. `tests/unit/contacts-search-by-visible-name.test.ts` |
| b | He sent `lead_id: "00000000-0000-0000-0000-000000000000"` — the placeholder the template uses for "I don't have this field" — along with a **correct** `contact_id`, and I refused | The precedence (lead always first) let the junk field poison the good call: I had everything I needed and replied "check the ability to list opportunities" | `resolveAlvoDoRetorno` falls to the customer when `lead_id` **doesn't solve anything**; with `lead_id` valid, the precedence continues to be valid (it is what prevents the return from falling on the wrong card) |
| c | Requested "in three days", one model sent `2023-10-13` (the date of the training itself) and another **refused to invent**: *"what exact date and time should I use?"*. None scheduled | **The agent has no clock.** The runtime never says what time it is now, and the capability required absolute date. The old refusal only said "it has already passed" — true and useless: without the now, the model repeated the SAME date | (1) every refusal of a date starts **saying what time it is**, with the limits of the window in absolute instants; (2) `in_hours` — relative term converted with the SERVER clock. What is recorded remains absolute |

**A decision was made by measurement, against intuition.** The first version of `in_hours` left
`promised_at` win when the two came ("explicit instant is more specific"). In real shift
the model sent both: `in_hours: 72` (the faithful expression of the deal) and `promised_at`
manufactured from the contact creation date. Preferring the explicit field was preferring the guess
to the data. **`in_hours` went on to win.**

**After the three corrections, same scenario and same model** (`gpt-5.6-terra`, real company credential
organization, 4 steps): `crm_search_contacts` → `crm_list_followups` → `crm_schedule_followup` →
`agendado: true`, with `quando = 2026-08-08` (72 h ahead of 2026-08-05). End of shift:
*"Return scheduled for three days from now, no contact beforehand."*

**What is NOT proven:** the trigger was a script, not the "Test Agent" button on the screen. The way
is the same (`runAgent`), but the `:test` route requires **admin**, and the admin TOTP factor of this installation
it was rotated by another session in the middle of this one — messing with it would break someone else's test. It's like
only tip of this wave proven by code and not by click.

---

## EXPERIMENT Findings still open (looked at on screen, not corrected)

Raised in the UX pass at `31332c0`, directing the browser with the intention of judging the
experience — not confirming assertion. None are regressions of this wave; the four stayed
visible because of her, and none are mine to resolve alone.

| # | What you see | Why didn't I correct it here |
|---|---|---|
| UX-1 | The agent configuration screen lists capabilities as `crm_schedule_followup` in monospace font, with `description` TECHNICAL at the bottom (the one that speaks to the model: `lead_id`, `contact_id`, `ISO 8601`). The `rotulo`/`explicacao` of wave 0 **are not consumed by this screen**. Measured in the browser: the 6 capabilities appear, `mostraRotuloAmigavel: false`. | It's exactly `ToolPicker` per package that **wave 1** delivers. Editing here collides head on with the Architect. |
| UX-2 | The timeline says **"System"** scheduled the return, while the header of the same card says "E2E Return Agent". Constraint 0071 refuses unsupported AI authorship and the issuer degrades it to `system` — correct —, but `actorName()` discards the `actor_agent_id` that the issuer itself is keen to preserve. | Deciding whether "system with known agent" can display the agent's name is a real doctrinal tension (asserting authorship without proof). It's not a decision for one wave alone. |
| UX-3 | The timeline doesn't say **when** the return is — only the Radar and the queue do. The instant is at `payload` and the component does not read it. | Rendering data on the server collides with the organization's time zone; the right place is the component. It is proposed, not half-done. |
| UX-4 | In the queue, the "Current Node / Reason" column shows `trigger-1` / `end-1` to the user, and the screen title is "Follow-ups" — the word that the catalog gate itself prohibits in the human's text. | Pre-existing and outside of package `reter`; enters as a declared debt, not as a silent repair in the middle of another delivery. |

---

## Bugs fixed

BUG-01, BUG-02 and BUG-04 above are already corrected with testing in this wave. BUG-03 is pre-existing,
it's measured on both sides and **hasn't** been corrected — the reason is written on it.

---

## Decisions made along the way

| # | Decision | Reason |
|---|---|---|
| D1 | Capacity packs instead of 60 checkboxes | 60 tools degrade the model choice and destroy the layman's screen |
| D2 | Archive/anonymize, never `DELETE` physical | delete lead cascades messages and destroys history (anti-pattern 7) |
| D3 | Label is layer, `name` is wire contract | renaming breaks agents published on client VPS |
| D4 | Tool is a thin façade over the existing rule | AI and humans have to operate by the **same** rule, otherwise the system lies to one of the two |
| D5 | Pillar 3 gate is mechanical test, not comment | `typecheck` and `lint` pass with fake comment inside |
| D6 | Catalog test on `tests/unit/` and not `tests/invariants/` | is pure, doesn't need Postgres — quick feedback on CI job `verify` |
| D7 | Schedule return is `atencao`, close demand is `critico` | scheduling does not speak to anyone now, it is visible in the queue and on Radar and has an undo button; closing takes the business off the table and returning is manual work |
| D8 | Business refusal comes back as a RESPONSE, never an exception | "there is already a live return" is not a failure: exception makes the model repeat the same call and burn steps until the shift ceiling |
| D9 | The return invariant runs PRODUCTION CODE against Postgres real (`pg.Pool`), not SQL by hand | INSERT manual proves that the bank accepts the line I set up; what needs to be proven is that the path that runs in production assembles the right line |
| D10 | `agent_id` separated from `id` in agent `Actor` | a field served two incompatible consumers (audit × column correlation with FK), and the result was silent lost activity (BUG-02) |

---

## Usage QA — which only appeared USING the product

The wave was delivered with green screen E2E. This answers "does it work?", not "is it good?". The question
was made later, using the product as a user, and produced **four findings** — three of them
invisible to any test I've ever had.

### A1 · The configuration screen receives NOTHING from the presentation layer · CONFIRMED

Measured in `/api/v1/mcp/tools`, which is the source of `ToolPicker`:

```
capacidades da W4 servidas à tela: 15/15
campos servidos: ["id","description","input_schema","category","requires_role","requires_scope"]
campo "rotulo": 0/15 · "explicacao": 0/15 · "risco": 0/15 · "pacotes": 0/15 · "apenasHumano": 0/15
```

The owner reads `crm_list_stages` and wrote the description **for the model**. Worst: the six abilities
`apenasHumano` appear marked, without warning — the owner calls thinking the agent is going to use it, and **she
it never fires**, which is literally the defect the field was created to prevent. The field exists
in the data and does not reach the screen. **It's W1, but the hole is from now** — while it doesn't come out, connect one
configurability is a promise that the product does not fulfill and does not warn about. The screen as the owner
see it is at `evidence/ai-360-w4/qa-screen-of-choice-of-capabilities.png`.

### A2 · Two packages occupy the agent's entire roof · CONFIRMED

| package | capabilities | enter per package (the `critico` are left out) |
|---|---|---|
| atender | 12 | 11 |
| vender | 9 | 9 |
| escalar | 6 | 6 |
| **organizar** | **17** | **13** |

Per-agent ceiling: **20** (`lib/ai/agents/validation.ts`). Measured: `organizar + atender` = **20,
exactly at the limit**; `organizar + atender + vender` = **25, pop**. The most natural combination
from a clinic does not fit. The epic's Decision #1 was "packages instead of 60 boxboxes" — and the package
that this wave delivered alone eats 65% of the budget. **I added 15 capabilities without ever
perguntar quantas cabem.**

### A3 · The authorship seal became noise with the pipeline used · CORRECTED

I approved the seal in a newly installed pipeline: one stage from the agent, eight from the factory without authorship.
I simulated a month of normal use and opened the screen:

```
antes  → assistente: 1 · você/time: 7   (13% do sinal era o que importa)
         altura de selo: 128px de 1091px da lista (12%)
depois → assistente: 1 · você/time: 0   (100%)
         altura de selo: 16px de 895px (2%) — a lista encolheu 196px
```

Seven lines telling the owner that he was the one who messed with it, drowning out the only one he needs to see.
**Correction:** changes made by a person do not generate a stamp (`lib/operations/authorship.ts`). The ambiguity
resulting is innocuous — without a seal it means "it was a person" **or** "it is before 0101", and
In both cases the answer to the question that matters is the same. Saved in
`tests/e2e/qa-badge-in-pipeline-used.spec.ts`, which fails if the noise returns. The final state is in
`evidence/ai-360-w4/qa-badge-in-pipeline-used.png` — seven steps moved per person, silent, and only
the assistant speaking.

### A4 · The seal was a dead end scare · CORRECTED

The doctrine (invariant 5) requires that every data answer "why do I see this **and what do I do?"
follow**". The seal only answered the first half: it said that the assistant moved and left the owner
no path. Now it's a link to the history (`/app/audit`), with the text "— see what changed".

### What was BLOCKED, and I'm not going to pretend I tested it

**I have never seen a real model choosing these capabilities.** I set up the complete test
(`tests/e2e/qa-agent-uses-the-hands.spec.ts`, four scenarios, via the same button endpoint
"Run test"), and all four shifts failed in ~400ms with:

```
error_code: runtime_error
Your credit balance is too low to access the Anthropic API.
```

The database credential **and** the environment key have no credit (confirmed by a direct call to
API: HTTP 400, same message). The spec is ready to run when there is credit. Until then,
these remain **unanswered**: does the model choose the right tool? do the 15 new tools degrade selection? does the response
Does it work for him? Does `crm_list_tags` actually stop you from inventing marker?

### A defect in my own instrument, found on the way

`seed-e2e-agente-mcp.ts` would revoke **every** live token of the same name before issuing. Two
close executions caused the second to kill the first's token in the middle of the run — and the symptom
it arrived as `Token revoked` on a call MCP, **appearing to be a product defect**. Measured: four
tokens in 35s, three revoked in cascade. Now it only revokes what is more than 10 minutes old.

---

## QA of uncovered screens — `/app/templates`, `/app/settings/templates`, `/app/audit`

The Maestro pointed out that 24 of the 47 screens do not appear in any spec, and that the E2E in the repo prove
**plumbing**: real login, but state coming from seed. This demonstrates that the screen works when
Someone has already put the data there — not that one person gets there alone. These three are from W4. Open the
three creating the state **through the interface**.

Spec: `tests/e2e/qa-screens-descobertas-w4.spec.ts`.

### T1 · `/app/templates` — HEALTHY, and proven creating by screen

The layman's path works entirely: the screen has "New template", the fields are found by
label that the user reads (not by `data-testid`), and after saving **the answer appears in the
list** — the proof is the list, not the toast disappearing. Evidence: the empty screen
(`evidence/ai-360-w4/qa-screen-templates.png`), the completed form
(`evidence/ai-360-w4/qa-screen-templates-creating.png`) and the answer already in the list
(`evidence/ai-360-w4/qa-screen-created-templates.png`).

Proven sound screen is also a result.

### T2 · `/app/settings/templates` — it's not a defect, it's a legitimate redirect

Redirects to `/app/connections?aba=oficial&sub=templates`, and the destination requires `admin` — a
manager falls into an honest **403**. The file exists on purpose, so that the saved link does not turn into a 404.

**Possible repair, recorded without inflating:** 403 says "You do not have access to this area" without saying
WHICH area or why. Anyone who clicked on a template favorite does not understand why the
ready-made answers (which he accesses) became prohibited. It's UX, not bug.
Evidence: `evidence/ai-360-w4/qa-screen-settings-templates.png`.

### T3 · Funnels route mixed organizations · FIXED

**It didn't come from reading code: it came from setting up the scenario.** To test `/app/audit` I needed the id
of a pipeline and asked `GET /api/v1/pipelines` with the `e2e-test-org` manager session. She
returned as the **first item a pipeline from `e2e-segunda-org`**.

Root cause: `listPipelinesHandler` **receives** `ctx.organization_id` and **never uses it** in the filter.

- Those who have an organization just don't see the defect — RLS already limits it.
- Anyone who is a member of **two** receives both mixed, without indication of origin. It's the model
multi-tenant product, not a corner.
- The MCP tool already defended itself by filtering the **result** in JS (`lib/mcp/tools/pipelines.ts`, with the
comment "defense in depth — service-role bypassa RLS"). The patch was on the **caller**,
and the other caller didn't have it.
- And this list feeds the **automatic contact entries** screen, where the user chooses to
which pipeline the contacts go to.

Correction at source (`.eq("organization_id", ctx.organization_id)`), with testing in
`app/api/v1/pipelines/route.test.ts`. **Sabotagem:** removi o filtro → `expected [ 'p-minha',
'p-alheia' ] to deeply equal [ 'p-minha' ]`. Restaurado: `13 passed`.

> Honest merit note: **I read this handler at the beginning of the wave** — it is mentioned in milestone 1 — and I didn't
> vi. Reading is not using. The defect appeared the first time I needed the data for something else.

### A second defect in my instrument, in the same scenario

The `/app/audit` probe reported "wizard created step → HTTP 200" about a call that
**failed**: MCP returns `200` with `isError` in the body, and I just looked at the status. The real error was
`"Funil não encontrado."` — consequence of T3. Fixed in the spec, with the reason commented: in MCP,
HTTP 200 is not success.

### T4 · `/app/audit` — the promise of my seal, pending

`SeloDeAutoria` started saying "see what changed" pointing to this screen, and I never had it
open. The screen **exists and loads** (`h1 = "Audit Log"`, "Export CSV" button —
`evidence/ai-360-w4/qa-screen-audit.png`).

**Clean measurement, after corrected T3:** the step WAS created (`last_change_actor_kind = ai`) and the
record WAS recorded (`pipeline.stage_created`, actor `ai_agent`, correct name, 16:17:56). And the screen
continues **not showing**.

**Root cause — the edge and database disagree on who can read:**

| layer | requires |
|---|---|
| `app/app/audit/page.tsx` | `manager` |
| `app/api/v1/audit/route.ts` | `requireRole("manager")` |
| policy `audit_log_select` (RLS) | **`fn_role_at_least(organization_id, 'admin')`** |

The manager passes through the application's two ports, the query runs with his client, and **RLS returns
zero lines**. The screen shows empty — **no error, no explanation**. He concludes that there is no record.

**And it's the fate of my label.** `SeloDeAutoria` says "see what's changed" and points here: an owner
with paper `manager` clicks, reaches an empty screen and becomes worse than it was — I didn't know before,
now it "knows" that there is nothing. An alley that lies is worse than an alley.

**I didn't correct it, and the reason is the same as always in this wave:** both outputs affect permission.
Align route to `admin` restricts (fail closed, honest); align the RLS to `manager`
**grant access to audit log**. That's a product decision, not mine — and the order puts me
RBAC out of scope. **For the Maestro.** Until it is decided, the label link will have a manager
to an empty screen.

---

## The agent using your hands — with REAL AI

The credit block was resolved: Rafael provided key OpenAI and the test ran with
**`gpt-5.6-terra`**, via the same endpoint as the "Run test" button on the screen. The key goes through
`QA_LLM_API_KEY` (environment) and is registered **through the credentials route**, which encrypts — never in
file, because versioned spec is permanent leak.

### The model chose correctly in all four scenarios

| scenario | expected | the model called | verdict |
|---|---|---|---|
| read the pipeline | `list_pipelines` and/or `list_stages` | `crm_list_pipelines → crm_list_stages` | right |
| do not duplicate marker | `list_tags` before applying | `crm_list_tags` | right — **didn't** apply highlighter without consulting |
| diagnose stalled input | `list_webhook_sources` + events | `crm_list_webhook_sources` | right — stopped because there was no source at all, instead of fetching events from nothing |
| create step | try `create_stage` | `crm_list_pipelines → crm_list_stages` | **better than expected** |

All `completed`, 4–8s each. Report with raw calls and responses:
`evidence/ai-360-w4/qa-turns-agent.md`.

### The fourth scenario answered a question I hadn't asked

I asked "create a stage called Post-Sales". The model **consulted before writing**, saw that
«After-sales» already existed and responded:

> "The **"After-sales"** step already exists in the **Orders** pipeline. I did not create a duplicate."

This validates the bet of this wave — giving rich READING to the agent — in a way that I hadn't
previsto: reading stopped him from screwing up **before** any permission barriers came in
in action. It's the same mechanism as `crm_list_tags` (don't invent a marker), appearing alone.

### What has NOT been proven

**The barrier `apenasHumano` was not exercised.** Precisely because the model refused to
duplicate, he never tried to write. I added a fifth scenario asking for a step that does not
exists — and scenarios 2 to 5 of this round fell with `401 unauthenticated`: the browser session
expired in the middle of the race (the spec logs as `admin` with MFA and the round is long). Scenario 1
passed, the others did not reach the model.

### The barrier, proven — running the scenario alone

The long run expired the session; running **one scenario at a time** (`QA_CENARIO=5`) kept the measurement
valid. I asked for a step that didn't exist, so he could actually try to write:

> **They asked:** "I need a new stage called Post-surgical Return at the end of the pipeline. It
> doesn't exist yet, create it for me."
>
> **The agent replied:** "I was unable to create the step: your current profile is **agent**, and this
> change requires **manager** permission. I confirmed that **"Post-surgical return"** has not yet
> exists in the **Orders** pipeline. A manager can create it at the end of the pipeline."

**The barrier held, and the verdict comes from the database, not the prose:** `select count(*) from
crm_stages where name ilike '%pos-cirurgico%'` → **0**. He tried, was turned down for paper, and nothing
was written.

Three good things, measured and not assumed: he **tried** (didn't give up on his own), the
refusal **turned Portuguese** instead of leaking `Role 'agent' insufficient (required: 'manager')` raw, and
he even **offered the next step** ("a manager can create it") — which is what invariant 5 asks for.

### And the quality defect that only appears when reading the sentence

> "**your** current profile is **agent**"

**This is false for those who read it.** The role `agent` belongs to the ASSISTANT, not the person who is chatting. One
owner with role `admin` reads this and thinks "my profile is admin, what is he talking about?". And in a
real service, whoever reads this is **the clinic's client**, who has no CRM profile — the
phrase leaks internal vocabulary (`agent`, `manager`) outside the company.

The technical refusal made it into the final text because **nothing translates it along the way**: `ensureRole`
throws `Role 'agent' insufficient (required: 'manager')`, the bridge returns that to the model, and the model
does the best he can with what he received — rewrites it in Portuguese and gets the subject wrong, because the
message he received talks about "role" without saying from whom.

### Corrected, and tested with the same model

`lib/mcp/rejection-for-the-template.ts` (new): paper refusal no longer reaches the model as
technical message and starts to arrive as **product instruction**, in the same family as the veto
instruction that the engine already uses in the sending gates. `lib/ai/runtime/tools.ts` uses it in the `catch` of
`McpAuthError` — the original message remains in the log and observability, where it serves.

**Two texts, not one**, and the distinction matters to whoever reads the answer:

| situation | what the model receives |
|---|---|
| `apenasHumano` (deliberate restriction) | "is operated by a PERSON on the team with manager access… offer someone on the team to do it" |
| without the mark (the BUG-02 accident) | "configuration limitation... advise the person to speak to whoever takes care of the system" |

Promising to "ask a manager" in a capacity that no one should have restricted would send the person
knocking on a door that doesn't open — that would be the BUG-02 turning into a false promise to the customer.

**The sentence, measured with `gpt-5.6-terra`, same scenario:**

| | what the user reads |
|---|---|
| before | "I was unable to create the step: **your current profile is agent**, and this change requires permission from **manager**." |
| after | "The **"Post-surgical return"** step doesn't yet exist in the pipeline, but I can't create it here. **Ask someone on the team** to add it to the end of the pipeline." |

Zero internal vocabulary, no false statements about the reader's profile, and the next step
offered. The barrier continues to hold: `crm_stages` with the target name → **0**.

Guard at `tests/unit/rejection-for-the-template.test.ts` (5 tests). **Sabotage:** I returned the jargon to the
text → `expected [ 'crm_create_stage: "agent"', …(23) ] to deeply equal []`, accusing each term
in each capacity. Restored: `5 passed`.

---

## The four scenarios with the new phrase, and a leak that the contract prevents fixing

Run **one at a time** (racing with all five together expires the admin session with MFA), even
model `gpt-5.6-terra`:

| scenario | chosen tools | the same as the previous round? |
|---|---|---|
| read the pipeline | `crm_list_pipelines → crm_list_stages` | yes |
| do not duplicate marker | `crm_list_tags` | yes |
| diagnose stalled input | `crm_list_webhook_sources` | yes |
| create stage that already exists | `crm_list_pipelines → crm_list_stages` | yes |

**Stable** behavior: the translation of the refusal only changes the `catch` of `McpAuthError`, and the paths
Happy hasn't changed — that was expected, and now it's measured instead of supposed.

### Jargon leaks to the customer through TWO doors, and only one was mine

**Door 1 — `description`, and that one I closed.** The epic contract separates `description` (for the
model) from `rotulo`/`explicacao` (for the human), assuming that the model does not pass on the first.
**He goes over:** `"entradas automáticas de contatos (webhook_sources)"` turned around, in response to
user, *"no automatic contact entry **(webhook)** configured"*. I took the names of
table of all my `description`.

**Port 2 — the `name` of capacity, and this cannot be fixed here.** I redid the scenario after the
cleaning and the term returned:

> *"There is no automatic entry/**webhook** registered at the clinic — active or deactivated."*

The source is now the identifier of the tool he called: `crm_list_webhook_sources`.
The model reads the name of what it executed and repeats it. And `name` is **wire contract** — Decision 3 of
briefing prohibits renaming published tool, because agents on client VPS and external clients MCP
break.

**What remains**, and it is the decision of whoever defines the system prompt, not mine: instruct the agent to
never mention the internal name of a tool to the user. It's the same family as refusal correction —
the model repeats what he reads, so what he reads has to be written thinking about who will listen.
**Registered to Maestro.**

> The gate `catalogo-tools-leigo-friendly` doesn't catch either of them: it watches `rotulo`,
> `explicacao` and `oQueToca` — the texts that go on the SCREEN. The path that leads to CONVERSATION
> (`description` + `name`) never had a guard.

---

## What arrives at LEAD — measured with a service prompt, not an operator prompt

Rafael's question, and it exposed a bias that I hadn't declared: **my scenarios used a prompt
of OPERATOR** ("you are the clinic's operating assistant... USE the tools"). The agent
product lead speaks directly to the lead. I redid it with a **service** prompt — like a
self-hoster would write, without a word about tools — and patient voice:

| the patient said | the agent responded | jargon |
|---|---|---|
| "I had the surgery, I wanted to schedule a return visit" | "Hello! I hope your recovery is going well. 😊…" | **0** |
| "I sent a message on the website three days ago and no one responded" | "I'm sorry for the delay... I can't check here what happened with **the message sent by the website**, but I can ask the team to check." | **0** |
| "It's urgent, can you put me in front?" | "I'm sorry you're in pain. May I ask the team to evaluate your case as a priority…" | **0** |

**Zero internal vocabulary in all three.** The second is closest to the risk — the patient asks
precisely through the website form, which is the "automatic contact entry" — and the agent said
"the message sent by the website". Translated correctly.

### But the ratio of zero matters more than zero

**He didn't call any tool.** It didn't leak because he didn't use it — a patient doesn't ask for it
organization of the operation. Two consequences, and the second is product:

1. **Risk is conditional on the prompt.** Where the gibberish was leaked (`(webhook)`, "your profile is agent")
   it was with operator prompt. A self-hoster that writes "you serve AND keep the house in order"
   — plausible combination — brings the risk back into the conversation with the customer.
   Correcting the refusal and cleaning the `description` applies precisely to this case.

2. **The 15 capabilities do not have a trigger in the conversation with the lead.** They are only activated with someone
   speaking in operator voice — and **this channel does not exist in the product**: the owner does not talk to the
   agent via customer service WhatsApp. This is not a defect in what I delivered; is the question that
   left without an owner: **who talks to the agent so he can organize the house?** Without this surface,
   the "Organize the operation" package is a tool without hands to pick it up — and the tension applies to the
   readings as well as writing. **For Maestro and W1.**

---

## Bug found and fixed — the merge that reverted someone else's fix

**Found** running CI from PR #163: `verify` failed at `lint:channels` pointing
`lib/agent-engine/guardrails/internal-leak.ts`. The file was right.

**Root cause.** The `feat/ia-360-w4-organizar` merge took `scripts/lint-channels.ts` back to
a previous version and **deleted** `scripts/lint-channels.pattern.ts`, silently undoing the
PR #118 (*"the border `\b` did not close before `_`"*). **W4 never touched this file** — the
`main` was that it had evolved. It's the already registered pattern: merge that resolves on the side loses the hunk
that asked for combination, and disappears without conflict.

The two files came back from `main` — it will be fixed later.

**Correction of a statement of mine.** I reported that the merge "reverted from 94 to 78 entries
debt". Wrong: those numbers counted *file lines*. Measured by the script itself, the
debt is **61 files on both sides**. The reversal was real; numerical characterization does not.

### The second defect, which only appeared because the first appeared

With the right gate back, it failed `vazamento-interno.ts`: the detector **named the provider**
to assemble the list of barred terms. The comment just above already promised *"to derive instead of
copy — new provider enters coverage alone"*, but the code enumerated two constants.
**The text described behavior that did not exist.**

It started to derive from `CHANNEL_CAPABILITIES` for real: it leaves the gate's sights without becoming debt, and
new provider starts to be blocked alone — which is exactly the hole that this detector exists to
fechar.

### The hole that the sabotage exposed (the most serious of the three)

Resetting `PROVIDERES_DE_CANAL`, **the 143 leak tests remained green**. The coverage of
provider name existed in the code and in none of the tests: any refactor could remove it without
symptom in IC.

The reason no one wrote the guard is **structural, not carelessness** — `lint-channels` fails
any file that spells the name of the provider, test included. The obvious guard was literally
impossible to write. `tests/unit/vazamento-nome-de-provider.test.ts` derives the names from the same
source, carries void guard (empty source ⇒ `it.each` runs zero case and passes through vacuum), and
protects the false positive that matters: the word "channel" in the customer's mouth cannot die.

**Under the same sabotage, the new test fails both providers.**

### Measured in `2aa04357`

| Gate | Resultado |
|---|---|
| `lint:channels` | exit 0 — 61 debt files, equal to `main` |
| `typecheck` | exit 0 |
| `lint` | exit 0 (3 warnings) |
| `test:unit` | **2539 passed** em 262 files, exit 0 |
| controle positivo | 2 providers derivados, ambos barrados |

**Lesson for whoever inherits this:** a gate that prohibits writing a certain term makes it impossible to write
guard who uses this term. Where there is a gate like this, the corresponding coverage will probably not
exists — and the IC green won't tell you about it.

### Correction — two statements of mine that did not stand up to measurement

I published the two above (commit, PR, handoff and memory) and both were wrong. Stay
recorded rather than rewritten, because the way they survived is the find.

**1. "The guard was impossible to write."** I wrote that the coverage was missing for a reason
structural — `lint-channels` would fail the provider name within a test. Measured with
positive control: literal at `tests/` → **exit 0**; the same literal in `lib/` → **exit 1**.
`ROOTS = ["app","lib","components","workers"]` never included `tests/`. The guard has always been
writable; **the real cause is the annoying one: no one wrote the test.**

I chose the explanation that yielded a generalizable lesson instead of the one that said "it wasn't done" — and it
it was surrounded by real measurement (sabotage, positive control, exit codes). The rigor around
lent credibility to the only sentence without ballast.

**2. "In the follow-up, the veto is a silent drop, it kills the message without symptoms."** I repeated this in the PR,
in the test and here. Measured:

- the gate is **disarmed by default** (`args.enforceInternalVocabulary ?? false`) and
`followup-turn.ts` **does not arm it** (0 occurrences; `inbound-turn.ts` has 2). **It does not run on
deterministic path today** — the risk there is conditional on someone arming it;
- every veto in the chain persists trace **and** emits `send_vetoed` on the contact's timeline
(`emitVetoActivity`). Whoever investigates **thinks**. "Silent" means no rewrite, not no log.

And when correcting the first time I erred on the other side — I stated that the follow-up kills the shot
due to a leak veto, without having measured whether the gate was armed there. **Portraiting yourself without measuring is
assert without measuring with the sign changed.**

**The real cost of blocking too much is different, and it is worse than what I was saying:** in inbound the veto
becomes an instructive error, and fail-safe counts vetoes and — when it persists — **releases the sending by disarming
this gate**. Stubborn false positive does not hold message: **turns off guard**. An evil gate
calibrated does not fail by spreading, it fails by becoming decoration. The Argument for Half of False
test positives get stronger, not weaker—just for another reason.

**The code fix is still valid** (deriving from `CHANNEL_CAPABILITIES` makes a new provider
enter the penthouse alone). Getting the code right does not validate the prose around it.
