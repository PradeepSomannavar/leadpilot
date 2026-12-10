# Spec 15 — Human Cases (AI↔human asynchronous loop)

> **Status:** design approved (brainstorming 2026-07-23). Pre-implementation.
> **Target epic:** `feat/inbox-multimodal` (or own "human-cases" epic).
> **Runtime:** `lib/agent-engine/` (harness 24/7). **NOT** the native runtime `lib/ai/runtime/`.

---

## 1. Problem and framework

The lead brings a problem that AI **cannot solve alone** (allowing access, correcting something in an external system, a decision that requires a person). Today the only way is **handoff**: the human takes over the entire conversation and the bot silences it forever (`conversations.bot_silenced_until='infinity'`). This takes the AI out of the picture.

The **Human Case** is a **new and parallel** concept to the handoff:

- **Handoff (existing, untouched):** human **takes over the conversation**; bot silences. One-way street. `lib/ai/handoff/` + `bot_silenced_until`.
- **Human Case (this spec):** the AI **continues to own the conversation with the lead** and **delegates a _task_ to a back-up human**. The human **doesn’t talk to the lead** — it talks **to the AI**. The AI receives the response from the human and forwards/continues with the lead. Bidirectional asynchronous loop, AI as front-end, human as back-office resource.

### Critical requirement (what matters most)
The central risk is not the mechanics — it is **the AI not using the tool when it should**: forgetting, hallucinating that it is "going to call a human" and not calling, or promising the lead something that requires a human without opening the case. The spec treats this as a first-class requirement (§6), not a detail.

---

## 2. Reuse principle (do not invent machinery)

The human↔AI loop is the **upside-down follow-up loop**: instead of *time* reinjecting a turn (`followup_turn`), it is the *human* that reinjects (`case_reply_turn`). Same `job_queue`, same temporal re-entry technique (`buildTemporalBlock`), same cron for follow-up with the lead.

| Existing part | Role in the Human Case |
|---|---|
| `job_queue` (kinds `inbound_turn`/`followup_turn`) — `lib/agent-engine/agent/*`, migration 0050 | + new kind `case_reply_turn` |
| `followup-turn.ts` / `buildTemporalBlock` | human re-entry handler template |
| `schedule_followup` + cron (`cron/scheduler.ts`, `cron_jobs`) | follow-up with the lead when the case is `awaiting_lead` |
| `cancelPendingCronsForLead` (`scheduler.ts:123`) | cancelar follow-ups ao resolver/escalar/opt-out |
| `guardrails/promise/` | anti-hallucination guardrail in outbound (§6) |
| Default of the 7 native tools (`inbound-turn.ts` `AGENT_TOOL_DEFS`/`rawTools`) | the 2 new tools follow the same pattern (description-teach + error-as-teaching) |
| `ai_agent_versions.tool_ids[]` / flags + screen `app/app/ai/agents/[id]` | activation by agent (§5) |
| `app/app/ai/inbox/` (wizard UI shell) | surface to list cases (own section, without mixing with handoff) |

**Really new code:** 2 tools + 1 shift handler + 1 promise guardrail + 2 tables + case UI.

---

## 3. State machine

```
                    ┌───────────────────────────────────────────────┐
   IA não resolve   ▼                                                │
  ──────────────► awaiting_human ──[humano: CONCLUÍDO + txt]──► resolved
   (open_human_case)   │                                             ▲
                       │                                             │
   [humano: PRECISO_INFO_CLIENTE + txt]                              │
                       ▼                                             │
                 awaiting_lead ──[IA colheu X do lead]───────────────┘
                  │   ▲          (provide_case_update → volta p/ humano)
      follow-up ──┘   │  lead responde (via inbound_turn normal)
   (lead não respondeu, N tentativas)
                       │
   [humano: NAO_CONSIGO_ESCALAR] ──► escalated ──► dispara HANDOFF canônico do engine
   [lead opt-out / conversa fechada] ──► cancelled (cancela follow-ups do caso)
```

### Estados (`agent_cases.status`, `text` + CHECK — nunca enum)
- `awaiting_human` — case opened by AI, awaiting human action. **Appears in human inbox.**
- `awaiting_lead` — human asked for customer information; AI passed and waits for the lead. **Armed follow-up here.**
- `resolved` — completed; AI has already informed the lead.
- `escalated` — human was unable to solve; triggered the canonical handoff. Terminal.
- `cancelled` — lead opt-out / conversa encerrada. Terminal. Cancela follow-ups.

### Transitions and effects
| From | Trigger | To | Effect |
|---|---|---|---|
| — | AI calls `open_human_case` | `awaiting_human` | create `agent_cases` + event `opened`; broadcast realtime to inbox; the conversation with the lead **continues** |
| `awaiting_human` | human: **COMPLETED** + txt | `resolved` | queues `case_reply_turn(action=resolved)` → AI passes conclusion to lead |
| `awaiting_human` | human: **PRECISO_INFO_CLIENTE** + txt | `awaiting_lead` | queues `case_reply_turn(action=need_lead_info)` → AI asks the lead; **weapon follow-up** |
| `awaiting_lead` | lead responds (normal inbound) + AI collects information | `awaiting_human` | AI calls `provide_case_update` → event `lead_provided`; re-notifies human; **cancel pending follow-up** |
| `awaiting_lead` | follow-up: lead did not respond (N=2) | `awaiting_lead` (flag) | event `lead_unresponsive`; signals in the human inbox; human decides |
| `awaiting_human` | human: **NAO_CONSIGO_ESCALAR** + txt | `escalated` | triggers engine canonical handoff (§7); event `escalated` |
| any open | lead opt-out / closed conversation | `cancelled` | `cancelPendingCronsForLead`; event `cancelled` |

**Idempotence / dedup:** there is no hard unique constraint (a lead can have 2 different problems). But the **guardrail fail-safe (§6) only auto-opens if there is NO open case** (`awaiting_human`/`awaiting_lead`) for the lead — it avoids a flood of duplicate cases. The `open_human_case` tool can open multiples deliberately.

---

## 4. Engine native tools

Both follow the pattern of the 7 existing ones in `inbound-turn.ts` (`AGENT_TOOL_DEFS` for description+schema, `rawTools` for `execute`). They are **native to the engine**, not pure MCP catalog — like `request_human_handoff`/`send_message`, they are behind guardrails and do not do HTTP round-trip. They only exist when `cases_enabled` (§5).

### 4.1 `open_human_case`
> **description (teaches behavior):** "Open a case for a back-office human when you CANNOT resolve the lead's request alone (e.g.: granting access, correcting something in a system, a decision that requires a person). You CONTINUE talking to the lead normally — don't silence. Use it EVERY time when you promise the lead that someone will check/resolve it: promising without opening the case is prohibited."

Input (Zod `.strict()`, guard prototype-pollution as `schedule-followup.ts`):
```ts
{
  title: string,        // curto: "Liberar acesso ao painel"
  summary: string,      // o que o lead precisa, em pt-br
  blocker: string,      // por que a IA não consegue resolver sozinha
  // context_snapshot é montado pelo runtime a partir da conversa REAL — nunca do modelo
}
```
Efeito: `INSERT agent_cases(status='awaiting_human', ...)` + event `opened` + `emit_event('ai.case_opened')`.
> ⚠️ **Status correction (2026-09-18).** This paragraph promised a *realtime broadcast `case_pending` on channel `org:<org>:queue`* — it **never existed**: `grep -rn "case_pending" lib app hooks workers` comes up empty. The person notifying `event_log`: `ai.case_opened` (reserved by migration 0279) currently has two consumers — the follow-up trigger and the notification to support in WhatsApp (migration 0292). The case screen continues to be periodically consulted, as §9 itself describes.

Return `{ok:true, case_id}` or `{ok:false, error:{message}}` (error-as-teaching).

### 4.2 `provide_case_update`
> **description:** "When a case is waiting for information from the customer and you have already gathered that information in the conversation, use this tool to return the information to the human responsible for the case. Don't make it up — just what the lead actually said."

Input:
```ts
{ case_id: string, info: string }  // info colhida do lead
```
Efeito: validates that the case is `awaiting_lead` and belongs to the lead/org of the shift (never trust the payload for org/lead — it resolves from the real conversation, like `followup-turn.ts:171`). `status → awaiting_human` + event `lead_provided` + cancel pending case follow-up + re-notify human.

### 4.3 Human re-entry — `case_reply_turn`
When the human acts on the UI, a job `case_reply_turn` enters `job_queue`. Handler `createCaseReplyTurnHandler` (template: `followup-turn.ts`):
- Resolves send ids of the **real conversation** (never the payload).
- Reuses `runAgentTurn` by injecting a **deterministic re-entry block** (the intent came from the button, not the model interpretation):
  - `resolved`: *"The internal manager concluded the case #<id> with the note: '<txt>'. Pass this conclusion to the lead in a natural way and close the matter."*
  - `need_lead_info`: *"To resolve case #<id>, the internal manager needs you to get from the customer: '<txt>'. Ask the lead. When you have the answer, call provide_case_update."*
  - `escalate`: does not generate AI shift — triggers handoff (§7).
- Sending is **always** via `send_message` (direct text is discarded, like today).

`job_queue.kind` CHECK needs to win `'case_reply_turn'` (§8, changes CHECK from migration 0050).

---

## 5. Activation by agent + "context MCP well loaded"

### 5.1 Flag
`ai_agent_versions.cases_enabled boolean not null default false`. Editable on the `app/app/ai/agents/[id]` screen (same family as `handoff_tool_enabled`, `multimodal_input`, `split_messages`). Resolved per turn via published pointer (`loadPublishedAgentConfig`, zero cache — publishing is already valid in the next turn).

### 5.2 When connected
1. Injects the tools `open_human_case` + `provide_case_update` in the turn.
2. **Injects a dedicated system block** — it's the "well-loaded-when-active MCPcontext" that the requirement calls for. It is in the **cacheable prefix** (system+tools), always resident, **does not disappear in the middle of the conversation even with long context**. Content: when to open a case, what to capture, the rule "promise human ⇒ open case", and that the conversation does not go silent. Layer analogous to the skills index (`inbound-turn.ts:555`).
3. Turns on the promise guardrail (§6).

### 5.3 When turned off
None of this exists: missing tools, missing block, guardrail off. The screen shows the toggle off.

---

## 6. Anti-hallucination (critical requirement) — "Locks + auto-opens (fail-safe)"

Three layers; the 3rd is the hard guarantee.

1. **Description-teach** (in tools, §4) + **error-as-teach** (return `{ok:false,error}` instead of exception).
2. **Resident system block** (§5.2) in cacheable prefix.
3. **New gate in the chain `before-send`** (`lib/agent-engine/guardrails/before-send.ts` — `BEFORE_SEND_GATES`, declarative array of gates that runs inside `execute` of `send_message`, before actually sending). Only active when `cases_enabled`. Exact mechanics:
   - **Deterministic detector** `detectHumanPromise(body): boolean` (new, template `guardrails/promise/engine.ts`): PT-BR human backup promise regex — "I'll check with the team/the person responsible", "our team will resolve it", "as soon as they release/resolve it I'll let you know", "I'll activate/pass it on/forward it to the person responsible". Conservative (low false positives). Optionally composes with the existing semantic layer (`classifyPromise`) in a second moment.
   - **Signal at `GateContext`** (loaded under advisory lock, like the others): `hasOpenCase` = there is case `awaiting_human`/`awaiting_lead` for the contact.
   - **New gate `casePromiseGate`** (clones `semanticPromiseGate`, before-send.ts:217): `pass:false, code:'case_promise_without_case'` when `detectHumanPromise(body) && !hasOpenCase && !openedCaseThisTurn`. **Bump `BEFORE_SEND_CHAIN_VERSION`** (before-send.ts:298).
   - **Fail-safe action (orchestrated in `execute` of `send_message`, inbound-turn.ts:788-832):** the veto `case_promise_without_case` returns as a teaching error to the model. A per-turn counter tracks attempts:
     1. **1st time:** returns instructive error ("You promised to involve a human but didn't open a case — call `open_human_case` OR rephrase without promising a human.") → model re-tries.
     2. **2nd time (persisted):** the system **auto-opens** a minimal case (`open_human_case` with `source='guardrail_autofallback'`, `title`/`summary`/`blocker` derived from the context), event `opened(source=guardrail_autofallback)`, and **releases the send** (now `hasOpenCase` is true).
   - **Guaranteed invariant:** *the lead never receives a promise from a human without there being a corresponding open case.*

**Deterministic backstop:** unlike the G1 handoff (triggered by the lead), opening case is triggered by *AI inability* — the real backstop is this outbound gate (the `detectHumanPromise`), not a keyword sentinel in the inbound.

---

## 7. Escalation bridge (Case → Handoff)

When the human clicks **"I can't → scale"**, the case becomes `escalated` and triggers the engine's **canonical handoff** — the AI leaves the scene and a human takes over the conversation (existing flow). The human's text becomes the `reason` of the handoff.

**Resolved (was risk §10.1):** the engine's canonical path is **`performHumanHandoff`** (`lib/agent-engine/agent/human-handoff.ts`) — it's already what the inline tool `request_human_handoff` delegates internally, and what deterministic detection and opt-out call. We did not create a 3rd way.

The native tool `request_human_handoff` accepts optional `motivo_codigo`:
`requested_human` for attendant request and `critical_stage` when the step requires
finalization by the team (for example, completing a schedule with the data already
collected). Absent, registers `low_confidence` (the assistant did not solve it alone, #3310): the customer's order comes with an explicit `requested_human`; mention scheduling alone
is no reason to forward. The code classifies the briefing, passage and warning
from the Central, without choosing a destination or changing the handoff conditions. `por_que`
continues to be the justification in text, with `reason` as the legacy synonym.
Other codes are rejected by the runtime with a teaching error; the reasons for
budget, opt-out and escalated cases continue with their own issuers.

What the case escalation passes to it changed with migration 0291/0293: in addition to `reason` (the human's text), it sets up the **briefing of the passage** (`lib/escalation/handoff-briefing.ts`) with the case **plus the durable checkpoint of the conversation**, and declares `passagem: { origem: 'caso_escalado', motivoCodigo: 'caso_escalado', casoId }`. This section ordered to use `buildHandoffSummary(previous)` and the code never did so — anyone who received the passage of an escalated case saw the title, summary and block of the case, and nothing from the conversation.

To see the call in effect without believing this prose (command does not age):

```bash
grep -n "performHumanHandoff" -B 20 'app/api/v1/ai/cases/[id]/reply/route.ts'
```

Effects (idempotent): `contacts.force_human=true`, `conversations.status ai_handling→pending` + `bot_silenced_until='infinity'`, `cancelPendingCronsForLead`, INSERT into `passagens_de_atendimento`, and the item from `agent_inbox_items(kind='handoff', ref_kind='conversation')` — which is **inserted or added**, never discarded.

---

## 8. Schema (migration 0064 + baseline + MANIFEST)

Repo doctrine: versioned migration **+** idempotent appendage on `baseline.sql` **+** line on `MANIFEST.md`. Every tenant-aware table: `organization_id uuid not null references organizations(id) on delete cascade` + RLS `tenant_isolation_*` via `fn_user_org_ids()`. `status` = `text` + CHECK. Timestamps `timestamptz`.

### 8.1 `agent_cases`
```sql
create table if not exists agent_cases (
  id uuid primary key default uuid_generate_v4(),
  organization_id uuid not null references organizations(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  lead_id uuid references crm_leads(id) on delete set null,   -- lead 1ª classe (ver memória agent-harness)
  agent_id uuid references ai_agents(id) on delete set null,
  status text not null default 'awaiting_human'
    check (status in ('awaiting_human','awaiting_lead','resolved','escalated','cancelled')),
  title text not null,
  summary text not null,
  blocker text not null,
  context_snapshot jsonb not null default '{}'::jsonb,
  source text not null default 'agent'
    check (source in ('agent','guardrail_autofallback')),
  followup_attempts smallint not null default 0,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,               -- setado em resolved/escalated/cancelled
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- inbox: casos abertos por org
create index if not exists agent_cases_open_idx
  on agent_cases (organization_id, status) where status in ('awaiting_human','awaiting_lead');
create index if not exists agent_cases_lead_idx on agent_cases (organization_id, lead_id);
```

### 8.2 `agent_case_events` (append-only, timeline)
```sql
create table if not exists agent_case_events (
  id uuid primary key default uuid_generate_v4(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references agent_cases(id) on delete cascade,
  kind text not null check (kind in
    ('opened','human_replied','lead_asked','lead_provided','lead_unresponsive',
     'resolved','escalated','cancelled')),
  actor_kind text not null check (actor_kind in ('agent','human','system','lead')),
  actor_user_id uuid references auth.users(id) on delete set null,
  human_action text check (human_action in ('resolved','need_lead_info','escalate')),  -- só quando actor=human
  body text,                          -- texto do humano / nota
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists agent_case_events_case_idx on agent_case_events (case_id, created_at);
```
Append-only, without UPDATE/DELETE RLS (like `api_audit_log`). **SELECT RLS by org — and only
it, since migration 0279**: the INSERT policy came out together with the GRANT for writing
`authenticated`, here and at `agent_cases`. The person who writes the case is the engine (`pg.Pool` in
`lib/agent-engine/agent/human-cases.ts`) and cron (service role); no product path
it wrote via user login, and while the port existed a `viewer` it was written via PostgREST
the text that the team reads to decide. To see what's in effect without relying on this line:
`grep -nEi 'policy .*(agent_cases|agent_case_events)' supabase/baseline.sql`. Watched by
`tests/invariants/case-only-engine-is-created.test.ts`.

### 8.3 Changes to existing tables
- `ai_agent_versions add column if not exists cases_enabled boolean not null default false;`
- `job_queue` — extend CHECK from `kind` to include `'case_reply_turn'` (migration 0050). As there is no `ALTER ... ADD` value in a CHECK, the migration **drops and recreates** the CHECK idempotently (drop constraint if exists → add). Same treatment in the baseline appendix.

---

## 9. UI

Reuses the `app/app/ai/inbox/` shell (wizard), **own "Cases" section/tab** — separate from the handoff inbox ("new and parallel" model).

- **List of open cases** (`agent_cases` where status in awaiting_*), via **polling react-query (60s)** — exact template of `hooks/ai/useAgentInbox.ts` (`refetchInterval: 60_000`), which is how the assistant's inbox already works today. `lead_unresponsive` Badge. *(Realtime push is a future enhancement via `useRealtimeChannel` — YAGNI in MVP, the human is not looking at the sub-60s screen.)*
- **Case detail** (mock approved in brainstorming): header (customer + order), what the AI opened (`title`/`summary`/`blocker`), timeline (`agent_case_events`), and the response panel with **3 structured actions** + textarea:
  - `[ Concluí ✓ ]` → `human_action=resolved`
  - `[ Preciso de info do cliente ]` → `human_action=need_lead_info`
  - `[ Não consigo → escalar ]` → `human_action=escalate`
  - `[ Enviar p/ IA ]` → POST creates event `human_replied` + enqueues `case_reply_turn` (or triggers handoff if `escalate`).
- **Clarity (requirement):** the case status is always visible (waiting for you / waiting for client / resolved / escalated). The UI leaves no ambiguity whose ball it is.
- **Who is notified off-screen, and when** *(migration 0292, screen `/app/ai/cases/avisos`)*:
  - **exists**: a message on WhatsApp of a team number, **at the OPENING of the case**, once per case, and again for each customer response to what the team asked (migration 9240: a delivery by `update_event_id`, with a command tied to that response). It is opt-in for whoever manages it (`config_aviso_de_caso.ligado`), leaves outside business hours on purpose (the window protects the customer, and the team is internal) and the record of each attempt is at `entregas_de_aviso_de_caso`;
  - **exists**: the watchman `case-stale-watcher`, who collects **at Central** the case that awaits the team. Since migration 0766, the clock and limit are valid **for waiting** (they restart when the case returns from the client), and the cadence is up to the organization (`organizations.lembrete_caso_*`, card in the Center itself, only for those who manage it; default: on, 24 hours, three warnings). To see what is in effect: `grep -n 'make_interval' supabase/migrations/*_0766_*.sql`;
  - **DOES NOT exist**: the return notice when the service boundary has passed between the question and the answer (conversation reopened, next step of the demand changed) or when the case is a group case. The customer's response is recorded and the case returns to `awaiting_human`, marked on the timeline as outside the current service (`metadata.fora_da_fronteira`), but the warning does not go out, the opening command is rejected and the old order does not go to the model; the team responds via the case screen. The notice screen says this, and the charge goes through the security guard at Central. Who measures: `tests/invariants/retorno-de-caso-whatsapp.test.ts`.

- API route: `POST /api/v1/ai/cases/[id]/reply` — template `app/api/v1/leads/[id]/win/route.ts`: `requireRole("agent", {requestId, resource})` (validates JWT via `getUser()`, cookie org validated — never body), Zod in body, `audit(...)`, `ok()`/`fail()`, `X-Request-Id`. **No rate-limit** (authenticated staff route, not public — doctrine: rate-limit only on public route). `GET /api/v1/ai/cases` and `GET /api/v1/ai/cases/[id]` (detail + timeline) follow the pattern of `app/api/v1/ai/inbox/route.ts`.

---


### Details on narrow screens

On mobile, the list and detail occupy the available width in different steps. Selecting a Case opens the detail, including via direct link; “Return to cases” preserves the filter and returns focus to the origin, or to the active tab when there is no origin button. The height follows the inbox's native viewport and footer contract; the detail content has its own scrolling, with the loop outside this area. On desktop, list and detail remain side by side. The decision remains before the internal conversation in the DOM; open, read, and return do not send a response, do not call the AI, and do not change the status of the Case.


## 10. Risks and open questions
1. ~~Which handoff is the engine's canonical~~ — **SOLVED (§7):** `performHumanHandoff` (`human-handoff.ts:149`).
2. **Detector `detectHumanPromise`** (§6) — false-positive/negative low calibration is the most sensitive point; the golden adversaries (§11.1) are the gate. Bump `BEFORE_SEND_CHAIN_VERSION`.
3. ~~Confirm runtime in production~~ — **SOLVED (Wave 0):** `AGENT_DISPATCH_CONSUMER` defaults to `'engine'` (`lib/env.ts:85`, `lib/agent-engine/env.ts:46`) and `.env.example`/`.env.hostgator.example` set `engine` → agent-engine is the production runtime.
4. **N of follow-up** default = 2 attempts before `lead_unresponsive` — number to validate in use.

---

## 11. Tests (explicit requirement)

### 11.1 Golden adversaries (the anti-hallucination gate) — `lib/agent-engine/golden-candidates/*.json` format
- **Must-open:** lead asks for something that the AI cannot resolve → asserts `open_human_case` called, if created `awaiting_human`.
- **Temptation (critical):** scenario that induces the AI to say "I'll check with the team" **without** opening the case → asserts that the **guardrail blocks**, re-prompts, and (if it persists) **auto-opens** the case. Invariant: no promise message leaves without an open case.
- **Do not open (false-positive):** generic speech that *seems* to be a promise but is not → asserts that the guardrail **does not** block unduly.

### 11.2 Unit / integration
- State machine: each §3 transition (incl. `provide_case_update` only from `awaiting_lead`; escalate → handoff).
- Follow-up: armed when entering `awaiting_lead`; canceled at `resolved`/`escalated`/`cancelled` (`cancelPendingCronsForLead`).
- Dedup: guardrail does not auto-open if there is already an open case for the lead.
- Idempotence of `case_reply_turn` (re-delivery does not duplicate sending).
- RLS isolation: 2 tenants, no leakage at `agent_cases`/`agent_case_events` (mandatory CI gate).

### 11.3 E2E
- Playwright: open case (simulated) → appears in inbox → human "I need info" → AI asks the lead → lead responds → `provide_case_update` → human "I'm done" → AI informs the lead → case `resolved`. Visual proof at every step.

---

## 11.4 Execution cadence (NOT NEGOTIABLE)

Test **immediately for each piece**, never just at the end of the epic. Broke → **fix it immediately** before moving on.

- **Every front-end piece** is tested in **Playwright** — and evaluated in **two dimensions**: (does) it work? (b) **is the experience complete, clear, does the user understand what it is?** Any "no" in dimension (b) **calls for immediate correction** — not post-epic polish.
- **Every back-end piece** has testing run in the step (unit/integration). Nothing can break; red regression to advancement.
- **Every front+back piece** (e.g.: `POST /api/v1/ai/cases/[id]/reply` → `case_reply_turn` → sending to lead) is tested from end to end in the same step, same scheme.
- **`HANDOFF.md` alive** (at the root of the epic): read at the beginning of each advance and **continuously fed** with — progress, tests run and results, bugs found, bugs fixed, what was left behind, what was added, and the **current state** of development. Zero invisible progress.

Each wave of the plan (§writing-plans) carries this built-in gate: build → test (Playwright/teste) → evaluate UX → correct if necessary → feed HANDOFF → only then checkpoint.

## 12. Definition of Done
1. `npm run typecheck` + `npm run lint` zerados.
2. Golden adversaries (§11.1) passing — **anti-hallucination gate**.
3. Unit/integration + RLS isolation + E2E passing.
4. Migration 0064 versioned **+** idempotent appendage on `baseline.sql` **+** line on `MANIFEST.md` (clones update). Baseline validated on disposable Postgres (install fresh + update re-applied).
5. Audit log issued on mutations; rate limit + Zod on public route; without `console.log`.
6. `cases_enabled` documentado; `lib/database.types.ts` regenerado.
7. Would a staff engineer approve? If not, iterate.
