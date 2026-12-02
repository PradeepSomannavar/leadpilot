# Handoff — "paused agent continues to take over conversation"

> Doc LIVE. Kept until the task is finished. Every session that resumes this reads from here first.

## Owner's report (2026-08-28)

On VPS (`ssh hg-vps`, `deskcommcrm-app-1` @ `1.9.1`):

- The **published** agent is **Support Deskcomm**.
- Who **picks up the conversations to answer** is the **Vitalis Clinical Attendant**, who is **PAUSED**.
- Before, it was Vitalis who was active. Owner's hypothesis: he "impregnated" — the agent who
  One day it was published, it continues to take over even after it has been deactivated.
- Suspicion that the defect is **general**, reaching the intent router and the
  **priority** between agents.

**Expected result:** published agent takes over the conversation; paused agent DOES NOT take over;
what the UI says is what happens at execution.

## Status

| Step | Status |
|---|---|
| Map agent selection paths | done |
| Measure real status of the VPS bank | done |
| Root cause identified | **YES — not the selector** |
| Test that fails the defect | done (red observed) |
| Correction | done — 6 sites |
| Screen test (Playwright) | made for the paused agent; Sunday spec written |

## What is already known about the code (SHA 481c24c4, clean working tree)

- `lib/agent-engine/agent/agent-config.ts`
  - `loadPublishedAgentConfig(db, org, channelSessionId)` — join `ai_agents` ⋈
    `ai_agent_versions ON v.id = a.published_version_id`, with
    `archived_at is null`, `v.status='published'`, `v.channel_session_id = $2`,
    `order by a.priority desc, a.created_at asc limit 1`.
  - `loadPublishedAgentConfigById(db, org, agentId)` — same thing **without** the filter
    `channel_session_id` (used by Intent Router members).
- `app/api/v1/ai/agents/[id]/pause/route.ts` — pause clears `published_version_id` and
  marks the version as `superseded`. In other words, on paper, pausing should be enough.
- Memory `project_inbox_quem_manda`: conversation assignment exists
  (`assignee_kind='ai_agent'`) and the engine already had the defect of not reading it.

## Open hypotheses

1. **Attribution stuck** — the conversation was attributed to Vitalis when it was published;
   some engine path honors `conversations.assignee_id` without rechecking whether that
   agent is still published.
2. **Another selector** — the CRM dispatcher (`lib/ai/dispatcher/`) or the worker
   (`workers/ai-response-worker.ts`) select by different criteria than the loader above.
3. **Router with dead member** — `ai_router_members` points to unpublished agent and
   `loadPublishedAgentConfigById` (or the router fallback) does not fail.
4. **Old job in queue** — shift loads `agent_id`/`version_id` frozen in payload
   of the job instead of resolving at the beginning of the shift.

## Recorded impediments

(nothing yet)


---

## MEASUREMENT ON VPS (2026-08-28, bank `aws-1-us-west-2.pooler.supabase.com`)

Measured org: `988371bf-b118-4090-b4f3-dc07ae9366c9` (Deskcomm Administracao Ltda).
VIVA channel session: `66491066-1b9f-4e8e-ad9e-91052db0e66b` ("Lia", `WORKING`).

### 1. The agent selector is RIGHT. Measured, not inferred.

`ai_agents` in org:

| agent | priority | `published_version_id` | archived |
|---|---|---|---|
| Support DeskcommCRM (`13858061`) | 1000 | **filled** (`99ad9c50`, v5) | no |
| Vitoria - Vitalis Clinic Attendant (`726a3eb6`) | 999 | **NULL** | no |

The pause did what it promises: `published_version_id = null` + version `superseded`.

Worker log for today's shift (job `bce692bd-1261-450f-a09a-bba834651d6b`):

```
"config do agente publicada em uso" agent_id=13858061-... agent_version_id=99ad9c50-...
                                    model=gpt-5.6-terra router_outcome=no_match
"llm: chamada concluída" purpose=agent_turn origem_da_escolha="agente_publicado"
                         inputTokens=22270
```

**The agent chosen was the one published.** `loadPublishedAgentConfig` and
`loadPublishedAgentConfigById` ambos filtram `published_version_id` + `v.status='published'`
+ `archived_at is null` — a paused agent is not loadable by either.

### 2. The symptom is REAL, and the cause is something else: the per-ORG layers of the prompt

Same conversation, same shift, response that appeared on WhatsApp at 18:32:52:

> "Hi, Rafael! **I'm Vitalis' virtual assistant.** How can I help you today?"

In a **new** conversation (first inbound "i" at 18:32:05) — therefore, it is not historical.

`lib/agent-engine/agent/inbound-turn.ts:1317-1340` assembles the THREE-layer system prompt:

```ts
const playbook = await loadPlaybook(pool, tenantId,
  agentConfig !== null ? { agentLayer: agentConfig.systemPrompt } : undefined);  // ← POR AGENTE
const skills    = await loadSkills(pool, tenantId);                              // ← POR ORG
const orgMemory = await loadOrgMemory(pool, tenantId);                           // ← POR ORG
const systemWithMemory = composeSystemPrompt({
  playbookPrompt: playbook.prompt, orgMemoryBlock: renderOrgMemory(orgMemory), skillIndex });
```

Changing the published agent changes **one** of the three. The other two remain intact — and in
VPS, both are from Clínica Vitalis:

- `org_memory_pointers.version_id = 50c3ce89` → current content opens with
*"Vitalis is a specialized dental clinic in Divinópolis/MG"* and
*"Whoever writes is called a PATIENT, never a customer or lead"*.
The block is rendered with the label **"valid for ALL services"**
  (`org-memory.ts:43`).
- `skill_versions.body` (`e4660130`) → *"Resume: email contato@clinicavitalis.com.br,
in care of Aline"*, *"This contact does NOT enter the commercial pipeline"*.

Database scan by `ilike '%vitalis%'` found residue in 25 table/column pairs,
entre eles `skill_versions.body`, `org_memory_versions.content`, `crm_pipelines.name`,
`lead_checkpoints.rolling_summary` (13 linhas).

**It's the "impregnation" that the owner described — only the bearer is not the agent selector,
These are the layers of context that the selector doesn't even touch.**

### 3. Two adjacent defects, measured on the same bench

- **`conversations.active_ai_agent_id` points to unpublished agent — and that is
  INERTE.** 3 conversas seguem com `active_ai_agent_id = 726a3eb6` (Vitalis,
unpublished on 08/26 17:56), and nothing clears the pause pointer.

**It is not a defect, and the first version of this document was wrong to call it that.**
The sticky only becomes an outcome passing through `loadMatchedOrFallback`
(`resolve-turn-agent.ts:155-171`), which calls `loadPublishedAgentConfigById` —
whose inner join with the published version does not match a paused agent. The result
is `log.warn` + drop to fallback, covered by
`resolve-turn-agent.test.ts:241-256`. And the pointer **self-heals**: the writing of
`inbound-turn.ts:1262-1268` records the agent who RESOLVED the shift, not sticky
read. The paused agent is *queried*, never *executed*.

It is registered because the screen may display this field, and then the obsolete value
becomes a visible lie. Today no screen reads it.
- **ACTIVE router with ZERO members and no fallback on live session.**
  `ai_routers 60bebc5a` ("Roteador - CLinica X"), `is_active=t`, 0 membros,
`fallback_agent_id` NULL. Every decision comes out `no_match` (15/15 in
`ai_router_decisions`). Today is harmless — rule 5 of `resolve-turn-agent.ts` does
falls into the session's published agent — but spends **one classifier call per
shift** (`purpose=intent_router`, measured in the log) to classify nothing.

---

## THE ROOT CAUSE (measured in code, SHA 481c24c4)

The owner was right about the effect and the intuition ("it impregnated"). The bearer is not the
turn resolver — is **`ai_agents.is_active`, a column that the pause does not turn off and
that two workers still use as a criterion for "who answers"**.

### The chain, site by site

1. **Pausing a `mcp_agent` does not turn off `is_active`.**
   `app/app/ai/agents/_actions.ts:77`
   ```ts
   // Legacy rag_bot: também flip is_active para refletir no badge.
   if (existing.kind !== "mcp_agent") updates.is_active = false;
   ```
And the REST route `app/api/v1/ai/agents/[id]/pause/route.ts` **never** writes
   `is_active`, for none `kind`.

2. **The badge ignores `is_active` for `mcp_agent` — and that's fine.**
   `AgentStatusBadge.tsx:27` returns `published` for `published_version_id`. The screen
   tell the truth about the engine. The problem is that `is_active` is still connected at the bottom,
   with nothing on the screen pointing at it.

3. **Legacy worker chooses agent by `is_active`.**
   `workers/ai-response-worker.ts:642-654`
   ```ts
   .from("ai_agents").select("id, ..., is_active, is_default")
     .eq("organization_id", input.organizationId)
     .eq("is_active", true)
     .order("is_default", { ascending: false })
     .order("created_at", { ascending: true }).limit(1)
   ```
No `archived_at`, no `published_version_id`, no `kind`. The same pattern in
   `workers/ai-sentiment-worker.ts:120-128`.

4. **The lock that holds the legacy worker is ORG-WIDE.**
   `workers/ai-response-worker.ts:677`: he only gives up (`skip("engine_owns_reply")`) if
   there are **any** agents with `published_version_id` in the entire organization.

### What does this produce

> **Pausing the organization's only published agent makes an agent that the screen calls
> "Draft" reply again at WhatsApp** — via the legacy path, with the
> `system_prompt` from table `ai_agents` (the one of the registration, not the version), without the
> tools, without the funnels and without the guardrails of the published version.

At VPS this is now armed: the org has `is_active=true` in **two** agents —
`13858061` (Support DeskcommCRM, published) and `fceb2e33` ("IA Attendant", `rag_bot`,
`is_default=true`, **unpublished, screen says "Draft"**). Pause Support
DeskcommCRM delivers the service to the "IA Attendant".

Proof that the legacy worker is alive in production — today's log:
```
[ai-response-worker] skip reason=engine_owns_reply conversation_id=ed439beb-...
```
It runs throughout inbound. The only thing holding it back is the existence of a published one.

### And the screen lies about that too

`app/api/v1/ai/automatico-ativo/route.ts:42` responds "automatic active" counting
`is_active=true` — the ruler that **neither** of the two engines use. After pausing the
published, she goes on to say that AI is delivering.

### The symptom that the owner saw (Vitalis persona) has its own cause

See measurement section above: org memory + skills are **per org**, the
agent prompt is **per agent**, and changing the published only changes the third layer.
The two defects are independent and both need repair.


---

## WHAT HAS BEEN FIXED (branch `fix/agente-pausado-nao-atende`)

### The single ruler: `lib/ai/agents/no-ar.ts` (new file)

`estadoDoAgente()` returns `arquivado | no_ar | no_ar_legado | parado`, and two
predicates come out of it: `agenteAtende()` (responds to SOME engine) and
`elegivelParaWorkerLegado()` (the old worker can respond for it).

Action CLOSED failure: requires explicit `kind === "rag_bot"` for the legacy branch, so
so that a `.select()` that forgets the column does not make the worker respond for a
agent about whom nothing is known.

### The six sites

| file | was | turned |
|---|---|---|
| `workers/ai-response-worker.ts` | `.eq("is_active", true).limit(1)` | list + `.find(elegivelParaWorkerLegado)` |
| `workers/ai-sentiment-worker.ts` | ditto | list + `.find(agenteAtende)` |
| `app/api/v1/ai/automatico-ativo/route.ts` | `count` by `is_active` | `.some(agenteAtende)` |
| `app/api/v1/ai/agents/assignable/route.ts` | `.eq("is_active", true)` | `.filter(agenteAtende)` |
| `app/app/.../AgentStatusBadge.tsx` | own duplicate ruler | delegates to `estadoDoAgente` |
| `lib/agent-engine/edge/crm/drain.ts` | gate counted member LINE | member account/fallback **published** |

`.limit(1)` left the worker on purpose: cutting before filtering would cause a
`mcp_agent` paused — which is `is_default` in the installation that onboarding creates —
hide the legitimate `rag_bot` just below it.

### Tests

- `tests/unit/agente-pausado-nao-atende.test.ts` (new, 4 cases) — measures EFFECT:
  the request goes out to `api.anthropic.com` or not. Red observed before
  conserto: *"the worker called the provider through a PAUSED agent (destinations:
  api.anthropic.com)"*.
- `tests/invariants/portao-de-capacidade-mede-quem-executa.test.ts` (new, 7 cases,
  Postgres real) — the drain gate in both directions.
- `AgentStatusBadge.test.ts` — rewritten; two justifications he carried
  were measured as FALSE and are corrected in the file itself.

### Sabotage (proof that the guard is watching)

| sabotage | forecast | measured |
|---|---|---|
| remove `.find(elegivelParaWorkerLegado)` | 1 failure (PAUSED only) | 1 failure ✓ |
| remove `.is("archived_at", null)` | 0 failures (JS ruler covers) | 0 failures ✓ |

The second reveals that `archived_at`'s SQL filter is **redundant** — it says
in the code, so that no one confuses it with the guard.

## Impediments found

1. **Suite broke in 19 cases after repair** — 4 test stuntmen returned
   `maybeSingle()` to `ai_agents` and the query became a list. Solved by adjusting
   the doubles (including `kind: "rag_bot"`, which they did not declare and the bank has
   like `NOT NULL DEFAULT`). There was no weakening: the assertions are the same.
2. **`lib/ai/dispatcher/rate-limit.test.ts` fails in 5 cases locally** — red
   known and unknown (Redis from `.env.local` off the air), documented on `CLAUDE.md`.
3. **Backtick inside literal template** — SQL comment with `` `x` `` closed the
   TS template string. Comments within embedded SQL go without backticks.
4. **Orphaned test process** — a `nohup ... &` within a command already in the background
   returned "exit 0" from the shell while vitest was still alive, and two runs
   competed with the build. Run the suite through the harness background, without `&`.


---

## WHAT HAS BEEN INVESTIGATED AND IS **NOT** DEFECTIVE

Six plausible hypotheses fell under verification. They are written so that the next
session don't spend time on them again:

1. **Shift resolver selects paused agent** — no. `loadPublishedAgentConfig`
   and `loadPublishedAgentConfigById` inner join `published_version_id` and
   require `v.status='published'` + `archived_at is null`. A paused agent is not
   chargeable by neither. Confirmed in production log
   (`origem_da_escolha: "agente_publicado"`).
2. **The conversation sticky holds the conversation on the paused agent** — no, see above.
3. **Job freezes `agent_id` on payload** — no. The `inbound_turn` payload only takes
   CRM pointers (`drain.ts:274-280`); the agent is resolved at the start of each turn.
4. **`lib/ai/dispatcher/index.ts` selects without checking publication** — this is the code
   same, but the path is **dead**: `dispatchAgents` doesn't have a single caller
   production, and `app/api/v1/cron/agent-dispatcher/route.ts` doesn't even matter the module
   (returns `{ skipped: true, deprecated: true }`). Ditto `lib/ai/runtime/agent.ts:274`.
5. **`duplicate.ts` writes `is_active: true` to the copy** — writes, but the copy is never the
   chosen (`order by is_default desc, created_at asc`), and she is `mcp_agent`, which
   new rule refusal for legacy path.
6. **`archiveAgentAction` contradicts his own comment** — does not contradict: the
   comment declares the scope ("for LEGACY") and the implementation follows it.

## WHAT IS **NOT** FIXED (and it's up to the owner to decide)

**The Vitalis Clinic persona in the Support response Deskcomm is not a code bug.**
Organization memory (`/app/ai/memory`) and skills (`/app/ai/skills`) are
deliberately **by organization** — the screen itself says "Rules and learnings that
ALL AI agents in this organization follow in any conversation.” The organization
`988371bf` was repurposed from a dental clinic demo, and these two
collections continue to speak for Vitalis, with 9,730 active characters.

Changing the published agent changes **one** of the three layers of the prompt. The other two
They are user data, and deleting them is their decision — not mine.

What does engineering owe to this: the AGENT screen does not mention that there are two
layers above his prompt. Whoever publishes an agent only sees the text itself. This is
a real product gap, and it's beyond this fix.

---

## SCREEN PROOF (Playwright, local app in production mode)

Ambiente: `pnpm build` + `pnpm start` on 3000, Supabase local (`54321/54322`), login
real by password + TOTP like `e2e-admin@deskcomm.test`.

Scenario set up to reproduce the real world of the VPS:

| agent | `kind` | `is_active` | published |
|---|---|---|---|
| Attendant Published | mcp_agent | **false** (as "New Agent" writes) | yes |
| Attendant Paused | mcp_agent | **true** (pause does not turn off) | no |
| E2E Standard Bot | rag_bot | true | no |

### With a published agent

- **Screen `/app/ai/agents`:** `Atendente Pausado → Rascunho`,
`Atendente Publicado → Publicado`, `Bot Padrão E2E → Publicado`.
(`Bot Padrão E2E` said "Draft" first — and answered.)
- **`GET /ai/agents/assignable`** → `["Atendente Publicado (v1)", "Bot Padrão E2E (v-)"]`.
  Before: it hid "Atendente Publicado" (`is_active=false`) and offered the
  "Atendente Pausado" (`is_active=true`). Errava nos dois sentidos.
- **Inbox, conversation header:** `Aberta · AU · Automático`.

### After pausing ALL (by the path the screen uses)

- **Screen:** all three at `Rascunho`.
- **`assignable`** → `[]`.
- **`automatico-ativo`** → `{ ativo: false }`.
- **Inbox, header of the same conversation:** `Aberta · Sem responsável`.

### Isolated divergence, on the SAME data

```
     estado     | regua_ANTIGA (is_active) | regua_NOVA
----------------+--------------------------+------------
 COM publicado  | t                        | t
 TODOS pausados | t   ← a mentira          | f
```

The old rule said "there is automatic answering" with all agents paused,
because paused keeps `is_active=true`. It's the "Automatic" seal in the Inbox of a
organization where no one responds.

## Gates

| gate | resultado |
|---|---|
| `npx tsc --noEmit` | clean |
| `pnpm lint` | 0 errors (299 pre-existing warnings) |
| `pnpm test:unit` | **574 of 575 green files** — 6403 cases passing |
| `pnpm build` | `BUILD_EXIT=0` |
| `pnpm release:conferir` | fragment accepted (`1.9.1 + patch = 1.9.2`) |
| `pnpm lint:channels` | ok (60 known debt files, none new) |
| **`pnpm test:db`** | **137 of 137 files, 1050 green cases** |

### The new invariant was born red — and the reason was the fixture, not the gate

First round: `6 failed`, all with `duplicate key ... "ai_agents_name_unique"`.
The constraint is **per organization**, and the seven scenarios share the same org — the
literal `'Agente Portão'` killed the second insert in 23505, and six cases were left
red **without ever getting to exercise the gate**. A red that reads like
defect and it is a fixture error.

Conserto: first name per agent. Control attached to commit —
`git diff | grep -E "^[+-].*(expect|it\()"` returns **empty**: no assertion and
no case titles have changed. (The commit needed
`DESKCOMM_GOV_INVARIANTS_EDIT=1`: `tests/invariants/**` turnstile blocks
invariant editing, and you are right to block — the exception is justified in the
commit message.)

### Gate sabotage (with prediction declared BEFORE running)

Reverted the drain predicate to the old one (existence of member line):

| forecast | measured |
|---|---|
| 2 failures: `MEMBRO está pausado` and `FALLBACK está pausado` | **exactly these two** |

The other 5 cases and the remaining 136 files remained green — the guard bites
where it should and only where it should. `drain.ts` restored (empty diff against commit).

The only red suite is `lib/ai/dispatcher/rate-limit.test.ts` (5 cases) — the
known and **alien** red that `CLAUDE.md` documents: `.env.local` has
`UPSTASH_REDIS_REST_URL` pointing to a Redis location that is not standing.
Checked that I didn't touch `lib/ai/dispatcher/` in this work.

Footer control against grep, as `CLAUDE.md` says:
`rodapé: 5 failed | grep contou: 5` — they knock.

## INCIDENT — another session deleted this git work (recovered)

During the session, commit `8238b8e7` ("docs(release): the fix fragment
namespace in update.sh (#403)"), made by **another session in the same worktree**,
entered this branch and **deleted it from the index**:

```
docs/handoff/agente-pausado-assume-conversa.md   | 210 ---
lib/ai/agents/no-ar.ts                           | 101 ---
tests/unit/agente-pausado-nao-atende.test.ts     | 301 ---
workers/ai-response-worker.ts                    |  30 +-
```

**Nothing was lost** — the files remained in the working tree as untracked, and
were recommitted at `e1533012` with explicit list `git commit --only`.

O sintoma que denunciou: `git diff --name-only origin/main...HEAD` devolveu
files that weren't mine (`.gitattributes`, `hostgator-setup-kit/install.sh`) and
**didn't** return mine. Whoever resumes this: check out `git log --oneline -3` and
`git worktree list` before trusting any diff, and never use `git add -A`
neste worktree — `.gitattributes` e `hostgator-setup-kit/install.sh` seguem
modified by another session and should not be committed to this work.

---

## ENTREGA — PR, release e VPS

### PR

**#408** — `fix/pausar-agente-cala-em-todos-os-caminhos` → `main`.

The original working branch (`fix/agente-pausado-nao-atende`) was **not** used
to the PR: it loaded commit `8238b8e7` from another session, whose files
(`.gitattributes`, `hostgator-setup-kit/install.sh`,
`.changes/o-fork-checa-...`) already have their own PR — **#405**. Open the PR of that
branch would mix two subjects and duplicate the #405. The PR came from a worktree
new created from `origin/main`, with the 17 files of this work and nothing
more.

### The path to the VPS (not the merge)

VPS **doesn't** follow `main`. It runs `hostgator-setup-kit/update.sh`, which pulls
image **by version number**:

```
git tag -l 'v*' --sort=-v:refname | head -1      # o alvo do update.sh
APP_IMAGE=ghcr.io/melgarafael/deskcommcrm:1.9.1  # o que está lá hoje
```

So merge from #408 is **not enough**. The sequence is:

1. merge from #408 into `main`;
2. trigger workflow `release` (`workflow_dispatch`) → it reads `.changes/`,
calculates **v1.9.2** and opens a release PR;
3. merge from release PR → CI creates tag `v1.9.2` → `publish-image.yml`
publishes the three images;
4. na VPS: `bash hostgator-setup-kit/update.sh`.

The tag is created in the CI on purpose (`docs/doctrine/versionamento.md`): tag created in
someone's machine is the point where the number stops being reviewable, and **the tag is the
selector of what each VPS downloads**.

### VPS status before deployment (measured)

| item | value |
|---|---|
| tree that owns the project Docker | `/root/DeskcommCRM` (via label `working_dir`) |
| version | exact tag `v1.9.1`, commit `9507920c` |
| domain | responds **307** (redirects to login — expected) |
| containers | `app`, `worker`, `scheduler` all `healthy` |
| proxy | **Caddy**, not Traefik — `-f docker-compose.traefik.yml` does NOT apply here |
| `.update.lock` | residue of 08/27 of `agent.sh`; is `flock`, and `update.sh` doesn't use it |

`update.sh` automatically backs up before and re-applies `supabase/baseline.sql`
(idempotent). This PR **does not change schema**, so re-application is no-op.

---

## The probe that almost became a false find (2026-08-30, after deployment)

After v1.10.2 went up, I ran a probe on the VPS to check if the new code
was **inside** the running images. She was looking for the source file inside
of the container. Result:

```
worker  agent_id no insert de llm_calls: /app/lib/agent-engine/edge/llm/run-model-call.ts
worker  avisarJanelaFechada:             /app/lib/agent-engine/pacing/aviso-de-janela.ts
app     valorDeOverride:                 ← VAZIO
```

Two lines with finding and one empty read as a defect in the app. **It wasn't.**
`worker` runs `tsx` over the sources, so the `.ts` are there; `app` is build
standalone from Next, where the source became a compiled chunk and no `.ts` was released
exists. The probe measured the **form of the artifact**, not the code — and success
Her bias on the other two targets was precisely what made her seem calibrated.

The rule that applies to both, because it does not depend on the shape:

```bash
# 1) de que commit saiu a imagem que está rodando?
ssh hg-vps 'docker inspect $(docker ps --filter "label=com.docker.compose.service=app" -q | head -1) \
  --format "{{index .Config.Labels \"org.opencontainers.image.revision\"}}"'
# 2) esse commit contém o conserto?
git merge-base --is-ancestor <sha-do-conserto> <revision> && echo CONTEM
```

Measured: `rev=d0b6200c` in both images, which is tag `v1.10.2`, and
`git grep valorDeOverride d0b6200c` returns 1 occurrence in
`lib/ai/pacing-knobs.ts` e 3 em `components/connections/AntiBanSheet.tsx`.
**The repair is in the running images.**

Sister trap at the same time: I ran `git grep valorDeOverride HEAD` and it came up empty.
`HEAD` this is `fix/agente-pausado-nao-atende` (the PR #408, old) — wrong ruler,
not absence. Sunday's fix was born in `fix/agente-mudo-deixa-rastro`.

## Screen test of Sunday's repair

Switch repair uploaded to VPS **without** screen test - single
`tests/unit/anti-ban-nao-congela-o-padrao.test.ts` covers the pure rule and has a
fence that reads the `AntiBanSheet.tsx`, but about text does not prove that the value that
leaves the SCREEN and arrives at the BANK as `null`. Between the function and the line there is form,
mutation, route and Zod.

Spec written: `tests/e2e/protecao-de-envio-nao-congela-o-padrao.spec.ts`, with the
two directions — saving without touching the Switch must turn `null`; turn off the
Real Sunday has to become `false`. Without the second, a "fix" that
If you returned `null` it would always pass, and the Switch would become decorative.

**It was not done during the owner's installation**, on purpose: the screen requires login, and
Entering his production with his identity is not proof that you ask a
agent. The environment is the local build in production mode on Supabase local, with the
SAME code as `v1.10.2`.

---

## INCIDENT 2026-08-30 night — "the agent stopped responding again"

The owner wrote: *"after you touched it, it stopped responding and not even with the protection
correctly configured, it's not responding at all, you ruined what was
working"*. Three things in that sentence, and all three have a measured response.

### The timeline (the measurement that decides)

| Event | Time (SP) |
|---|---|
| Robot responds for the last time | 08/30 **14:10:42** |
| Message from owner **no response** | 08/30 **14:14:10** |
| **Deploy da v1.10.2** (`docker inspect .State.StartedAt`) | 30/08 **17:27** |

The silence began **3h13min before** the deployment. **Change is not the cause** —
and I had published the opposite, plausible mechanism and all, before looking
the clock. Lesson in `feedback_causa_que_me_culpa_passa_sem_exame`.

### The real cause

At 14:08 and 14:10 the owner wrote in capital letters, testing. The classifier read
as an angry customer and fired `triggerHandoff('low_sentiment')`, recording
`conversations.bot_silenced_until = 'infinity'` + `last_handoff_at`. Comportamento
**correct** — angry customer, call people. The defect is what comes after.

### Defect 1 — ~~the lineup is a dead end~~ ** RETRACTED on 2026-08-30 23:0x**

**Every** path that clears `bot_silenced_until` is filtered by
`last_handoff_at is null`:

- `fn_conversation_assign` (release): `when p_to_user_id is null then (case when
  last_handoff_at is null then null else bot_silenced_until end)`
- `POST /conversations/[id]/close` → `.is("last_handoff_at", null)`
- `PATCH /conversations/_handler` (status terminal) → idem

Consequence: **after an AI escalation, no screen action returns the robot.**
Manual pause (`pause-ai`) is reversed, because it does not record `last_handoff_at`; the
AI escalation, no. It is the broken invariant 7 of the Living System (return loop).

Manual unlocking used in the incident (it's not a repair, it's a band-aid):

```sql
update conversations set bot_silenced_until = null, updated_at = now()
 where id = '<conversa>' and organization_id = '<org>';
```

### Defect 2 — legacy worker responded over escalation (FIXED)

`workers/ai-response-worker.ts` compared `new Date(c.bot_silenced_until).getTime()
> Date.now()`. For `'infinity'`, this is `NaN`, and every comparison with `NaN` is false:
the guard **never fired**. The screen used the right rule
(`silencioVigente` into `lib/inbox/comando-da-conversa.ts`, which addresses `'infinity'` and
failed closed) — two rules for the same question, disagreeing.

Conserto: the worker starts **calling** `silencioVigente`. Fence in
`tests/unit/silencio-infinito-cala-o-worker-legado.test.ts`; sabotage with foresight
declared before running (2/2/1) hit all three.

**Trap found again:** the first version of the fence failed to repair itself —
the regex found the old expression **inside the comment** that documents it. The fence
now takes comments before measuring, with a control that proves that it still
see code.

### It wasn't

- **Send/Sunday Protection.** Correct Knob: `allow_sunday` NULL (inherits `true`),
window until 11 p.m., and the incident at 9:54 p.m.
- **Queue.** Last 2h: 52 jobs, all `done` on the 1st attempt. The 66
`agent_inbox_items(kind='job_dead')` are from 07/30 to 08/25 — old noise.

### Collateral finding: whoever answers the phone is not who the owner thinks

| Agent | Status | `priority` |
|---|---|---|
| Vitoria — Atendente Clinica Vitalis | **publicada** (`is_active=f`) | **999** |
| Atendente IA | publicada | 0 |
| Suporte Deskcomm | **without `published_version_id`** | — |

Pausing does not take it down: the publication decides. And the agent that the owner wants on the air
There was never a published version. Actions are his (archive Vitoria, publish Support).

---

## RETRACTION — "the lineup is a dead end" was FALSE

"Defect 1" above is **wrong** and is recorded with the correction next to it, instead
of erased: the error is more instructive than the finding.

**The door exists, and is on the screen.** `lib/escalacao/retomada.ts ::
devolverAtendimentoAoAgente` limpa `bot_silenced_until`, `last_handoff_at`,
`last_handoff_reason` and `contacts.force_human` — **without** the filter
`last_handoff_at is null` what a gatekeeper `release`/`close`. It is served by
`app/api/v1/conversations/[id]/reactivate-bot/route.ts` (role `agent`), exposed through
MCP (`lib/mcp/tools/escalacao.ts`) and has its own button:

```
components/inbox/ConversationHeader.tsx:102   const podeDevolver = travaVigente;
components/inbox/ConversationHeader.tsx:251   {retomar.isPending ? "Devolvendo..." : t("Devolver ao automático")}
```

`podeDevolver = travaVigente`, and `travaVigente` is **true** exactly in the state of
incident (measured by running `comandoDaConversa` with the real facts). In other words: the button
was on screen during the 8 hours of silence.

### As I concluded "does not exist"

```bash
grep -rn "bot_silenced_until" lib/ app/ workers/ --include='*.ts' \
  | grep -viE "database.types|\.test\.|types/messaging" | head -12   # ← 48 linhas no total
```

`head -12` over 48. `lib/escalacao/retomada.ts` was out of the cut. A way out
Truncated is visually identical to a complete one, and the tail disappears — which is where
what was not foreseen. Claim of **absence** requires full coverage; I had
partial display. Lesson in
`feedback_ausencia_afirmada_a_partir_de_lista_truncada`.

**Rule for those who resume:** before writing "there is no X", count
(`| wc -l`) and search for the **name** of what X would do (`devolver`, `retomar`,
`reactivate`), not just because of the column that X would play.

### What remains of truth

- 36 conversations silenced by escalation, the oldest from 7/18 — **not arrested**,
but not taken up by anyone. It is an unworked queue, not a structural defect.
- The `'infinity'` fix in the legacy worker remains valid and independent: it does not
depends on none of this, and the argument I used to retain it (that it would aggravate
a dead end) **falls along with the alley**.
