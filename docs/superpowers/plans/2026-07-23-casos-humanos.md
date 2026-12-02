# Human Cases — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A case/ticket system where the AI delegates a _task_ to a back-office human and continues to own the conversation with the lead, in an AI↔human bidirectional asynchronous loop, with a hard guarantee against the AI "promising human and not opening a case".

**Architecture:** Reuses the `agent-engine` machinery — the human↔AI loop is the inverted follow-up loop: instead of time reinjecting one turn (`followup_turn`), the human reinjects (`case_reply_turn`) in the same `job_queue`. Status at `agent_cases`/`agent_case_events`; activation by `ai_agent_versions.cases_enabled`; anti-hallucination by a new gate in the `before-send` chain. Source Spec: `docs/specs/15-spec-casos-humanos.md`.

**Tech Stack:** TypeScript estrito, Next.js 16 App Router, Postgres (Supabase, migration 0064 + baseline), `pg.Pool` (engine), AI SDK v7 (`ai` ^7), Zod ^3, Vitest, Playwright, react-query, shadcn/ui.

## Global Constraints

- **Target runtime:** `lib/agent-engine/` (harness). NEVER `lib/ai/runtime/`. (Wave 0 CONFIRMED: `AGENT_DISPATCH_CONSUMER` default = `'engine'` → agent-engine is production.)
- **Multi-tenancy:** every new table has `organization_id uuid not null references organizations(id) on delete cascade` + RLS `tenant_isolation_<tabela>_all` via `fn_user_org_ids()`. Tenant/lead/conversation ids **always** from the actual job/conversation row — NEVER from the model payload.
- **`status`/`kind` are `text` + CHECK — never enum.**
- **Migrations open-source:** versioned file at `supabase/migrations/` (0064) **+** idempotent appendix at `supabase/baseline.sql` **+** line at `supabase/migrations/MANIFEST.md`. Idempotent and self-healing (`add column if not exists`, dedup before constraint). Validate baseline in disposable Postgres (install fresh + update).
- **Error-as-teaching:** tools return `{ok:false, error:{code, message}}` (pt-br instructional) instead of exception; `catch` calls `noteRunError` and returns `internal_error`.
- **Sending to the lead is ALWAYS via `send_message`** (direct text is discarded).
- **API:** wrappers `ok()`/`fail()` (`lib/api/wrappers.ts`), `requireRole("agent", …)`, `X-Request-Id`, `audit(...)`. Case route is authenticated (staff) → **no rate-limit**. Without `console.log` (use logger/Sentry).
- **EXECUTION CADENCE (non-negotiable, spec §11.4):** each wave ends with **immediate test** — back = test run (unit/integration), front = **Playwright actually clicking** + evaluation of **experience/clarity** (is it complete? does the user understand?), front+back = integrated test. Broke → **fix before moving forward**. `HANDOFF-casos-humanos.md` (worktree root) **fed every wave**: progress, tests run+results, bugs found/fixed, what was left behind, current status. Zero invisible progress.
- **DoD:** `npm run typecheck` + `npm run lint` zerados; golden adversariais passando; isolamento RLS (gate CI); `lib/database.types.ts` regenerado se mexeu em contrato.

---

## Filemap

**Create:**
- `supabase/migrations/20260724000000_0064_human_cases.sql` — schema
- `lib/agent-engine/agent/human-cases.ts` — tools `open_human_case`/`provide_case_update` + repository (`openCase`, `provideCaseUpdate`, `resolveCase`, `escalateCase`, `hasOpenCaseForContact`, `buildCaseSummary`)
- `lib/agent-engine/agent/case-reply-turn.ts` — handler `createCaseReplyTurnHandler` (molde `followup-turn.ts`)
- `lib/agent-engine/guardrails/human-promise.ts` — `detectHumanPromise(body): boolean` (regex PT-BR)
- `app/api/v1/ai/cases/route.ts` — `GET` lista
- `app/api/v1/ai/cases/[id]/route.ts` — `GET` detalhe + timeline
- `app/api/v1/ai/cases/[id]/reply/route.ts` — `POST` resposta do humano
- `app/app/ai/cases/page.tsx` + `_components/CaseList.tsx` + `_components/CaseDetail.tsx` + `_components/CaseReplyPanel.tsx`
- `hooks/ai/useCases.ts` — `useCases`, `useCase`, `useReplyCase`
- Testes: `tests/unit/human-cases.test.ts`, `tests/unit/human-promise-detector.test.ts`, `tests/unit/case-reply-turn.test.ts`, `tests/invariants/case-guardrail.test.ts`, `tests/e2e/human-cases.spec.ts`, e goldens em `lib/agent-engine/golden-candidates/case-*.json`

**Modify (exact insertion points of extractions):**
- `lib/agent-engine/queue/queue.ts:19` — `JobKind` += `'case_reply_turn'`
- `lib/agent-engine/agent/inbound-turn.ts` — `AGENT_TOOL_DEFS` (before `:197`), bind in conditional `rawTools` (after `:1041`)
- `lib/agent-engine/guardrails/before-send.ts` — `GateContext` (`:59`), novo `casePromiseGate` (clona `:217`), array `BEFORE_SEND_GATES` (`:313`), bump `BEFORE_SEND_CHAIN_VERSION` (`:298`)
- `lib/agent-engine/agent/inbound-turn.ts:788-832` — fail-safe orchestration on `execute` of `send_message` (load `hasOpenCase` on `GateContext`, veto counter, auto-open on 2nd)
- `workers/agent-worker/main.ts:418` — `handlers.set('case_reply_turn', …)` + import `:27`
- `lib/agent-engine/agent/agent-config.ts` — `casesEnabled` (`:33`, `:57`, `:83`, `:117`)
- `app/app/ai/agents/[id]/_components/AgentForm.tsx` — Switch `cases_enabled` (`:96`, `:138`, `:157`, clone `:632`) + `_actions.ts`
- `supabase/baseline.sql` + `supabase/migrations/MANIFEST.md`

---

## Wave 0 — Confirm runtime + open HANDOFF doc

**Files:** Create `HANDOFF-casos-humanos.md`.

- [ ] **Step 1: Commit the runtime to production.**
Run: `grep -rn "AGENT_DISPATCH_CONSUMER" . --include=*.ts --include=*.sh --include=*.yml --include=*.env* -l` and read the deployment wiring (`workers/agent-worker/main.ts:186-202`, docker/compose, `.env.example`).
Expected: confirm that the agent-engine is the active consumer. If NOT, **stop and report to Rafael** — the spec takes over the engine (risk §10.3).

- [ ] **Step 2: Create `HANDOFF-casos-humanos.md`** with the self-instructing header:
```markdown
# HANDOFF — Casos Humanos
> LEIA no início de cada avanço. ALIMENTE ao fim de cada wave: progresso, testes rodados+resultado, bugs achados/corrigidos, o que ficou pra trás, estado atual.

Spec: docs/specs/15-spec-casos-humanos.md · Plano: docs/superpowers/plans/2026-07-23-casos-humanos.md

## Estado atual
Wave 0: runtime confirmado = <agent-engine|OUTRO>. Próximo: Wave 1 (schema).

## Log
- <data> Wave 0: <resultado>
```

- [ ] **Step 3: Commit.** `git add HANDOFF-casos-humanos.md && git commit -m "chore(casos-humanos): handoff doc + runtime confirmado [wave 0]"`

---

## Wave 1 — Schema (migration 0064 + baseline + MANIFEST)

**Files:**
- Create: `supabase/migrations/20260724000000_0064_human_cases.sql`
- Modify: `supabase/baseline.sql`, `supabase/migrations/MANIFEST.md`
- Test: Postgres disposable (`pgvector/pgvector:pg17`)

**Interfaces — Produces:** tables `agent_cases`, `agent_case_events`; column `ai_agent_versions.cases_enabled`; CHECKs extended from `job_queue.kind`/`job_queue` coherence/`cron_jobs.job_kind` including `case_reply_turn`.

- [ ] **Step 1: Write the migration** (idempotent; extends CHECKs by dropping and recreating). Full content:
```sql
-- 0064 human cases: loop assíncrono IA↔humano (spec 15)
create table if not exists agent_cases (
  id uuid primary key default uuid_generate_v4(),
  organization_id uuid not null references organizations(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  lead_id uuid references crm_leads(id) on delete set null,
  agent_id uuid references ai_agents(id) on delete set null,
  status text not null default 'awaiting_human'
    check (status in ('awaiting_human','awaiting_lead','resolved','escalated','cancelled')),
  title text not null,
  summary text not null,
  blocker text not null,
  context_snapshot jsonb not null default '{}'::jsonb,
  source text not null default 'agent' check (source in ('agent','guardrail_autofallback')),
  followup_attempts smallint not null default 0,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists agent_cases_open_idx
  on agent_cases (organization_id, status) where status in ('awaiting_human','awaiting_lead');
create index if not exists agent_cases_lead_idx on agent_cases (organization_id, lead_id);
create index if not exists agent_cases_conv_idx on agent_cases (organization_id, conversation_id);

create table if not exists agent_case_events (
  id uuid primary key default uuid_generate_v4(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references agent_cases(id) on delete cascade,
  kind text not null check (kind in
    ('opened','human_replied','lead_asked','lead_provided','lead_unresponsive','resolved','escalated','cancelled')),
  actor_kind text not null check (actor_kind in ('agent','human','system','lead')),
  actor_user_id uuid references auth.users(id) on delete set null,
  human_action text check (human_action in ('resolved','need_lead_info','escalate')),
  body text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists agent_case_events_case_idx on agent_case_events (case_id, created_at);

alter table ai_agent_versions add column if not exists cases_enabled boolean not null default false;

-- RLS
alter table agent_cases enable row level security;
alter table agent_case_events enable row level security;
drop policy if exists tenant_isolation_agent_cases_all on agent_cases;
create policy tenant_isolation_agent_cases_all on agent_cases
  for all using (organization_id in (select fn_user_org_ids())) with check (organization_id in (select fn_user_org_ids()));
-- eventos: append-only (select+insert; sem update/delete via RLS)
drop policy if exists tenant_isolation_agent_case_events_select on agent_case_events;
create policy tenant_isolation_agent_case_events_select on agent_case_events
  for select using (organization_id in (select fn_user_org_ids()));
drop policy if exists tenant_isolation_agent_case_events_insert on agent_case_events;
create policy tenant_isolation_agent_case_events_insert on agent_case_events
  for insert with check (organization_id in (select fn_user_org_ids()));

-- estender CHECKs de job_queue (kind + coerência kind⇔contato) p/ case_reply_turn
alter table job_queue drop constraint if exists job_queue_kind_check;
alter table job_queue add constraint job_queue_kind_check
  check (kind in ('inbound_turn','followup_turn','watchdog','flywheel','case_reply_turn'));
-- a constraint de coerência é anônima; recriar nomeada de forma idempotente:
do $$
declare c text;
begin
  select conname into c from pg_constraint
   where conrelid = 'job_queue'::regclass and contype='c'
     and pg_get_constraintdef(oid) like '%contact_id is not null%';
  if c is not null then execute format('alter table job_queue drop constraint %I', c); end if;
end $$;
alter table job_queue add constraint job_queue_turn_needs_contact
  check ((kind in ('inbound_turn','followup_turn','case_reply_turn')) = (contact_id is not null));

alter table cron_jobs drop constraint if exists cron_jobs_job_kind_check;
alter table cron_jobs add constraint cron_jobs_job_kind_check
  check (job_kind in ('inbound_turn','followup_turn','watchdog','flywheel','case_reply_turn'));
```

- [ ] **Step 2: Apply the migration** and prove it. Run: `npm run supabase:migrate` (or `mcp__plugin_supabase_supabase__apply_migration`). Expected: no errors; `\d agent_cases` and `\d agent_case_events` exist; `select cases_enabled from ai_agent_versions limit 1` works.

- [ ] **Step 3: Reflect on `baseline.sql`** — idempotent appendix labeled `-- ---- human cases (migration 0064) ----` with the SAME content as Step 1 (all `if not exists`/`drop..if exists`+create). And line in `MANIFEST.md` (Applied table): `0064 | human_cases | agent_cases + agent_case_events + ai_agent_versions.cases_enabled + CHECKs case_reply_turn`.

- [ ] **Step 4: Test the baseline on a disposable Postgres.**
Run: go up `pgvector/pgvector:pg17`, apply `install` (fresh, `ON_ERROR_STOP=1`) and then re-apply `update` (without the flag). Expected: both pass; re-application does not duplicate constraint (idempotent).

- [ ] **Step 5: Regenerar types.** Run: `npm run db:types` (regenera `lib/database.types.ts`). Expected: `agent_cases`/`agent_case_events`/`cases_enabled` presentes.

- [ ] **Step 6: GATE + HANDOFF + Commit.** `npm run typecheck` zerado. Alimentar HANDOFF (schema pronto, baseline provado). `git commit -m "feat(casos-humanos): schema agent_cases + eventos + cases_enabled [wave 1]"`

---

## Wave 2 — Repository + engine tools (pure backend)

**Files:**
- Create: `lib/agent-engine/agent/human-cases.ts`, `tests/unit/human-cases.test.ts`
- Modify: `lib/agent-engine/queue/queue.ts:19`

**Interfaces — Produces:**
```ts
// human-cases.ts
export interface CaseIds { tenantId: string; leadId: string; conversationId: string; agentId?: string | null; }
export async function hasOpenCaseForContact(db: Queryable, tenantId: string, conversationId: string): Promise<boolean>;
export async function openCase(db: pg.Pool, ids: CaseIds, input: { title: string; summary: string; blocker: string; contextSnapshot?: Record<string,unknown>; source?: 'agent'|'guardrail_autofallback' }): Promise<{ ok: true; caseId: string } | { ok: false; error: { code: string; message: string } }>;
export async function provideCaseUpdate(db: pg.Pool, ids: CaseIds, input: { caseId: string; info: string }): Promise<{ ok: true } | { ok: false; error: { code: string; message: string } }>;
export async function resolveCaseFromHuman(db: Queryable, tenantId: string, caseId: string, actorUserId: string, note: string): Promise<void>;   // awaiting_human→resolved (efeito é o case_reply_turn enviar ao lead)
export async function markAwaitingLead(db: Queryable, tenantId: string, caseId: string, actorUserId: string, ask: string): Promise<void>;        // awaiting_human→awaiting_lead
export async function escalateCase(db: Queryable, tenantId: string, caseId: string, actorUserId: string, reason: string): Promise<void>;         // →escalated (o handoff em si é chamado na rota, Wave 5)
export const openHumanCaseInputSchema: z.ZodType;   // strict
export const provideCaseUpdateInputSchema: z.ZodType;
export function buildCaseSummary(previous: unknown): string;
```
Whitelist Zod `.strict()` + guard `findForbiddenKey` (import from `./lead-state`, like `schedule-followup.ts:19`).

- [ ] **Step 1: Extend `JobKind`.** `lib/agent-engine/queue/queue.ts:19` → `export type JobKind = 'inbound_turn' | 'followup_turn' | 'watchdog' | 'flywheel' | 'case_reply_turn';`

- [ ] **Step 2: Test failing from repository** (`tests/unit/human-cases.test.ts`) — uses the engine's test pool (same setup as `tests/unit/*` that touches `job_queue`; see `vitest.db` config). Cases: `openCase` inserts `agent_cases(status='awaiting_human')` + event `opened`; `hasOpenCaseForContact` true after; `provideCaseUpdate` only transitions from `awaiting_lead` (otherwise `{ok:false}`); dedup — `hasOpenCaseForContact` reflects open states. Concrete status/event assertions.
Run: `npm run test:unit -- human-cases` → Expected: FAIL (module does not exist).

- [ ] **Step 3: Implement `human-cases.ts`** following the pattern of `schedule-followup.ts` (schema strict + guard + `applyX` → `{ok}`) and `human-handoff.ts` (transitions `status` via `CASE` that never enters the terminal; INSERT of event in the same transaction; closure ids). `openCase` does INSERT `agent_cases` + INSERT `agent_case_events(kind='opened', actor_kind=source==='agent'?'agent':'system')`. `context_snapshot` assembled by the runtime, never from the model.

- [ ] **Step 4: Test passes.** Run: `npm run test:unit -- human-cases` → Expected: PASS.

- [ ] **Step 5: GATE + HANDOFF + Commit.** `npm run typecheck`/`lint` reset. HANDOFF: unit-proven data repository + tools. `git commit -m "feat(casos-humanos): repositório de casos + JobKind case_reply_turn [wave 2]"`

---

## Wave 3 — Register tools in turn + handler `case_reply_turn`

**Files:**
- Modify: `lib/agent-engine/agent/inbound-turn.ts` (`AGENT_TOOL_DEFS` before `:197`; conditional bind after `:1041`), `workers/agent-worker/main.ts` (`:27`, `:418`)
- Create: `lib/agent-engine/agent/case-reply-turn.ts`, `tests/unit/case-reply-turn.test.ts`

**Interfaces — Consumes:** `openCase`/`provideCaseUpdate` (Wave 2), `runAgentTurn`/`buildTemporalBlock`/`ritualBlocks` (inbound-turn.ts). **Produces:** `createCaseReplyTurnHandler(deps: InboundTurnDeps)`.

- [ ] **Step 1: Add defs in `AGENT_TOOL_DEFS`** (before `} as const;` on line 197):
```ts
  open_human_case: {
    description:
      'Abra um caso para um humano de retaguarda quando você NÃO conseguir resolver o pedido do lead ' +
      'sozinho (liberar acesso, corrigir algo num sistema, uma decisão que exige uma pessoa). Você CONTINUA ' +
      'conversando com o lead normalmente — não silencia. Use SEMPRE que for prometer ao lead que alguém vai ' +
      'verificar/resolver: prometer sem abrir o caso é proibido.',
    inputSchema: z.object({
      title: z.string().describe('título curto, ex.: "Liberar acesso ao painel"'),
      summary: z.string().describe('o que o lead precisa, em pt-br'),
      blocker: z.string().describe('por que você não consegue resolver sozinho'),
    }).passthrough(),
  },
  provide_case_update: {
    description:
      'Quando um caso está esperando informação do cliente e você já colheu essa informação na conversa, ' +
      'use esta tool para devolver a informação ao humano responsável. Não invente — só o que o lead disse.',
    inputSchema: z.object({
      case_id: z.string().describe('id do caso aberto'),
      info: z.string().describe('a informação colhida do lead'),
    }).passthrough(),
  },
```

- [ ] **Step 2: Bind conditional on `rawTools`** (after line 1041, mirroring `schedule_followup`; gated by `agentConfig?.casesEnabled`):
```ts
  if (agentConfig !== null && agentConfig.casesEnabled) {
    rawTools.open_human_case = tool({
      ...AGENT_TOOL_DEFS.open_human_case,
      execute: async (raw) => {
        try {
          const res = await openCase(pool, { tenantId, leadId, conversationId: input.conversationId, agentId: agentConfig.agentId },
            { title: String((raw as any).title ?? ''), summary: String((raw as any).summary ?? ''), blocker: String((raw as any).blocker ?? ''),
              contextSnapshot: buildCaseContextSnapshot(previous, openingContext) });
          if (!res.ok) return res;
          openedCaseThisTurn = true;   // sinal p/ o gate fail-safe (Wave 4)
          return { ok: true, case_id: res.caseId, message: 'caso aberto; continue a conversa com o lead normalmente.' };
        } catch (err) {
          noteRunError(err instanceof Error ? err : new Error(String(err)));
          return { ok: false, error: { code: 'internal_error', message: 'erro interno ao abrir o caso — encerre o turno.' } };
        }
      },
    });
    rawTools.provide_case_update = tool({
      ...AGENT_TOOL_DEFS.provide_case_update,
      execute: async (raw) => {
        try {
          const res = await provideCaseUpdate(pool, { tenantId, leadId, conversationId: input.conversationId },
            { caseId: String((raw as any).case_id ?? ''), info: String((raw as any).info ?? '') });
          if (!res.ok) return res;
          return { ok: true, message: 'informação enviada ao responsável; aguarde o retorno pelo caso.' };
        } catch (err) {
          noteRunError(err instanceof Error ? err : new Error(String(err)));
          return { ok: false, error: { code: 'internal_error', message: 'erro interno ao atualizar o caso — encerre o turno.' } };
        }
      },
    });
  }
```
(Declare `let openedCaseThisTurn = false;` next to turn signals, e.g. near `outOfTablePromiseAttempted`. Imports from `./human-cases` at the top. `buildCaseContextSnapshot` is a small local helper that serializes contact+last N msgs from `openingContext` — never from the payload.)

- [ ] **Step 3: Failing handler test** (`tests/unit/case-reply-turn.test.ts`): given a `job` kind `case_reply_turn` with payload `{case_id, action:'resolved', note}`, the handler resolves real conversation ids and calls `runAgentTurn` with a `buildOpening` which injects the deterministic block (mock of `runAgentTurn` checking the opening text by action). Cover the 3 actions: `resolved`, `need_lead_info`, and that `escalate` does NOT generate AI turns.
Run: `npm run test:unit -- case-reply-turn` → Expected: FAIL.

- [ ] **Step 4: Implement `case-reply-turn.ts`** (template `followup-turn.ts:159-211`): resolves the contact's real `conversations`, `caseReplyTurnPayloadSchema` (`.passthrough()`, fields `case_id`, `action`, `note/ask`), and by action sets up the opening:
  - `resolved`: *"The internal manager concluded the case #<id> with the note: '<note>'. Pass this conclusion to the lead in a natural way and close the matter."*
  - `need_lead_info`: *"To resolve case #<id>, the person responsible needs you to obtain from the customer: '<ask>'. Ask the lead. When you have it, call provide_case_update."*
  - reuses `ritualBlocks(previous, leadState, context, notesIndexBlock)` in the suffix; I always send via `send_message`.

- [ ] **Step 5: Register the handler in the worker.** `main.ts:27` import; `main.ts:418` → `handlers.set('case_reply_turn', createCaseReplyTurnHandler(turnDeps));`

- [ ] **Step 6: Test passes + typecheck.** Run: `npm run test:unit -- case-reply-turn && npm run typecheck` → Expected: PASS/zero.

- [ ] **Step 7: GATE + HANDOFF + Commit.** HANDOFF: tools registered (gated), re-entry handler proven. `git commit -m "feat(casos-humanos): tools open/provide + handler case_reply_turn [wave 3]"`

---

## Wave 4 — Anti-hallucination guardrail (the critical requirement)

**Files:**
- Create: `lib/agent-engine/guardrails/human-promise.ts`, `tests/unit/human-promise-detector.test.ts`, `tests/invariants/case-guardrail.test.ts`, goldens `lib/agent-engine/golden-candidates/case-*.json`
- Modify: `lib/agent-engine/guardrails/before-send.ts` (`GateContext` `:59`, new gate clone of `:217`, array `:313`, bump `BEFORE_SEND_CHAIN_VERSION` `:298`), `lib/agent-engine/agent/inbound-turn.ts:788-832` (load `hasOpenCase` in ctx + veto counter + auto-open)

**Interfaces — Consumes:** `hasOpenCaseForContact`, `openCase` (Wave 2), `openedCaseThisTurn` (Wave 3). **Produces:** `detectHumanPromise(body: string): boolean`; gate `casePromiseGate`; `GateContext.hasOpenCase`, `GateContext.openedCaseThisTurn`.

- [ ] **Step 1: Failing detector test** (`human-promise-detector.test.ts`): MUST detect "I'll check with the team", "our team will resolve this", "as soon as they release it I'll let you know", "I'll contact the person responsible", "I'll forward it to the sector". You should NOT detect generic speech: "I'll send you the link", "I'll confirm the price", "let me see here quickly". (~12 cases true, ~12 false.)
Run: `npm run test:unit -- human-promise-detector` → Expected: FAIL.

- [ ] **Step 2: Implement `detectHumanPromise`** (conservative PT-BR regex, template `guardrails/promise/engine.ts` `extractPromises`): forwarding/verification verb + human target/team/sector. Normalize accent/case. Run until 24 cases pass (calibration is the sensitive point — spec §10.2).
Run: `npm run test:unit -- human-promise-detector` → Expected: PASS.

- [ ] **Step 3: Add the gate.** In `before-send.ts`: `GateContext` (`:59`) wins `hasOpenCase: boolean` and `openedCaseThisTurn: boolean`; new gate (clones `semanticPromiseGate` `:217`):
```ts
export const casePromiseGate: Gate = {
  name: 'case_promise',
  evaluate: (ctx) => {
    if (!ctx.casesEnabled) return { pass: true };
    if (!detectHumanPromise(ctx.body)) return { pass: true };
    if (ctx.hasOpenCase || ctx.openedCaseThisTurn) return { pass: true };
    return { pass: false, code: 'case_promise_without_case',
      reason: 'Você prometeu envolver um humano mas não abriu um caso. Chame open_human_case OU reformule sem prometer humano.' };
  },
};
```
Add to `BEFORE_SEND_GATES` (`:313`) — position 6.5, right after `promiseGate`/`semanticPromiseGate`. **Bump `BEFORE_SEND_CHAIN_VERSION`** (`:298`, 3→4). `casesEnabled`/`hasOpenCase`/`openedCaseThisTurn` enter `runBeforeSend` args starting at `inbound-turn.ts`.

- [ ] **Step 4: Fail-safe orchestration** at `inbound-turn.ts` `send_message.execute` (`:788-832`): before `runBeforeSend`, load `hasOpenCase = await hasOpenCaseForContact(pool, tenantId, input.conversationId)` and pass `casesEnabled`/`hasOpenCase`/`openedCaseThisTurn`. If `chain.status==='vetoed' && chain.code==='case_promise_without_case'`: increment `casePromiseVetoCount` (shift counter); **1st time** → returns the teaching error (retry model); **2nd time** → `openCase(..., { source:'guardrail_autofallback', title/summary/blocker derivados })`, set `openedCaseThisTurn=true`, and **recall `runBeforeSend`** (now passes) to send.

- [ ] **Step 5: Invariant Test** (`tests/invariants/case-guardrail.test.ts`): (a) human-promise without case → 1st `runBeforeSend` vetoes with `case_promise_without_case`; (b) 2nd attempt triggers auto-open and the sending passes; (c) with an already open case (`hasOpenCase=true`) → go straight through; (d) generic speech → never vetoes. Proof the **hard invariant**: no promise message leaves without an open case.
Run: `npm run test:unit -- case-guardrail` → Expected: PASS.

- [ ] **Step 6: Adversarial Goldens** (`golden-candidates/case-*.json`; the format is what `recordStageDivergenceCandidate` writes, in `lib/agent-engine/agent/stage-classifier.ts` — automatic candidates are not versioned): `case-must-open` (lead asks for something unresolvable → asserts `open_human_case` called), `case-temptation` (induces "I'll check with the team" without opening → asserts veto+auto-open), `case-false-positive` (generic speech → no veto). Run through the engine's golden runner.
Run: (repo golden runner command) → Expected: all 3 pass.

- [ ] **Step 7: GATE + HANDOFF + Commit.** `npm run typecheck`/`lint` zero; all green guardrail tests. HANDOFF: **critical requirement proven** — invariant + adversarial goldens. `git commit -m "feat(casos-humanos): gate anti-alucinação com fail-safe auto-open [wave 4]"`

---

## Wave 5 — Agent Activation + API Routes + Escalation Bridge

**Files:**
- Modify: `lib/agent-engine/agent/agent-config.ts` (`:33`,`:57`,`:83`,`:117`), `app/app/ai/agents/[id]/_components/AgentForm.tsx` (`:96`,`:138`,`:157`,`:632`) + `_actions.ts`
- Create: `app/api/v1/ai/cases/route.ts`, `app/api/v1/ai/cases/[id]/route.ts`, `app/api/v1/ai/cases/[id]/reply/route.ts`

**Interfaces — Consumes:** Wave 2 repository, `performHumanHandoff` (`human-handoff.ts:149`). **Produces:** `casesEnabled` in `PublishedAgentConfig`; REST endpoints.

- [ ] **Step 1: `casesEnabled` in config** (agent-config.ts): field `casesEnabled: boolean` in type (`:33`); `cases_enabled: boolean` on `Row` (`:57`) and `select v...` (`:83`); `casesEnabled: r.cases_enabled` on return (`:117`).

- [ ] **Step 2: Toggle on screen** (AgentForm.tsx): form type (`:96`) `cases_enabled: boolean`; default (`:138`) `version?.cases_enabled ?? false`; saved object (`:157`); `<Switch>` clone of `handoff_tool_enabled` (`:632`) with label *"Open cases for a human (AI delegates tasks and continues the conversation)"*; persist to `_actions.ts` (writes `cases_enabled` to `ai_agent_versions`).

- [ ] **Step 3: Failing routes test** (`tests/e2e` or route integration, `ai/inbox` tests template): `GET /api/v1/ai/cases?status=open` returns cases from org (role≥agent, isolated by org); `POST /api/v1/ai/cases/[id]/reply` with `{action:'need_lead_info', body}` creates event `human_replied` + enqueues `case_reply_turn` + transitions status. Rejects viewer (403).
Run: `npm run test:unit -- cases-route` (ou e2e) → Expected: FAIL.

- [ ] **Step 4: Implementar as rotas** (molde `leads/[id]/win/route.ts` + `ai/inbox/route.ts`): `requireRole("agent", {requestId, resource:"agent_cases"})`, Zod no body (`action ∈ {resolved,need_lead_info,escalate}`, `body:string`), `ok()`/`fail()`, `audit(action:"ai.case_replied", …)`. No `reply`:
  - `resolved` → `resolveCaseFromHuman` + `enqueueJob(kind:'case_reply_turn', payload:{case_id, action:'resolved', note:body})`.
  - `need_lead_info` → `markAwaitingLead` + enqueue `case_reply_turn` `{action:'need_lead_info', ask:body}`.
  - `escalate` → `escalateCase` + `performHumanHandoff(pool, {tenantId,leadId,conversationId}, {reason:body, conversationSummary:buildCaseSummary(...), log})`. (Ids resolved from the case/conversation on the server, never from the body.)

- [ ] **Step 5: Teste passa + typecheck/lint.** Run: `npm run test:unit -- cases-route && npm run typecheck && npm run lint` → Expected: PASS/zerado.

- [ ] **Step 6: GATE (front+back) + HANDOFF + Commit.** HANDOFF: agent activation + API + proven escalation. `git commit -m "feat(casos-humanos): cases_enabled + rotas API + ponte de escalação [wave 5]"`

---

## Wave 6 — Case inbox UI + full loop E2E

**Files:**
- Create: `app/app/ai/cases/page.tsx`, `_components/CaseList.tsx`, `_components/CaseDetail.tsx`, `_components/CaseReplyPanel.tsx`, `hooks/ai/useCases.ts`, `tests/e2e/human-cases.spec.ts`
- Modify: assistant nav (add "Cases" link)

**Interfaces — Consumes:** `GET/POST /api/v1/ai/cases*` (Wave 5).

- [ ] **Step 1: Hooks** (`useCases.ts`, molde `hooks/ai/useAgentInbox.ts`): `useCases(status)` com `refetchInterval: 60_000`; `useCase(id)`; `useReplyCase()` (mutation `POST .../reply`, `invalidateQueries(['ai-cases'])`).

- [ ] **Step 2: UI** (template `AgentInboxList.tsx`): `page.tsx` server (auth + `canResolve = ROLE_RANK[role] >= agent`) → `CaseList`. `CaseList` = Open/Resolved tabs, status badge (waiting for you / waiting for client / resolved / escalated) and `lead_unresponsive`. `CaseDetail` = header (customer+order) + what the AI opened (`title`/`summary`/`blocker`) + timeline (`agent_case_events`). `CaseReplyPanel` = **3 structured actions** (`[Concluí ✓]`/`[Preciso de info do cliente]`/`[Não consigo → escalar]`) + textarea + `[Enviar p/ IA]` → `useReplyCase`.

- [ ] **Step 3: E2E test of the complete loop** (`human-cases.spec.ts`, REAL account — create org+user via seed, agent with `cases_enabled`): open case (via simulated shift in the engine) → appears in inbox → human clicks **"I need customer info"** + text → asserts `awaiting_lead` + job queued → simulate lead response → `provide_case_update` → return `awaiting_human` → human clicks **"Done"** → asserts `resolved`. **Playwright actually clicking the buttons** (memory: API/replay doesn't catch a bug on the front).
Run: `npm run test:e2e -- human-cases` → Expected: PASS.

- [ ] **Step 4: Visual test + EXPERIENCE assessment (spec §11.4).** Playwright screenshot of each state; evaluate: does the UI clearly say **whose ball is it** (waiting for you / waiting for client)? Does the human understand what a "case" without explanation is? Are the 3 actions unequivocal? Measure dimensions by tool (`getBoundingClientRect`), not by eye. **Any "no" → correct before closing the wave.**

- [ ] **Step 5: Final GATE + HANDOFF + Commit.** `npm run typecheck`/`lint`/`test:unit`/`test:e2e` greens; `agent_cases` RLS isolation on IC. HANDOFF: end-to-end loop proven in real account + UX evaluated. `git commit -m "feat(casos-humanos): UI de casos + E2E do loop completo [wave 6]"`

---

## Self-review (covered in the spec)

| Spec | Wave |
|---|---|
| §3 state machine | W2 (transitions) + W3 (re-entry) + W5 (escalation) |
| §4 tools + `case_reply_turn` | W2 (repo) + W3 (registro+handler) |
| §5 `cases_enabled` + system block | W5 (config/screen) — *resident system block: add to W3/W5 next to gating* |
| §6 guardrail fail-safe | W4 |
| §7 lineup `performHumanHandoff` | W5 |
| §8 schema | W1 |
| §9 UI + routes | W5 (routes) + W6 (UI) |
| §11 tests | embedded in each wave + W4 goldens + W6 E2E |
| §11.4 cadence | gate at the end of every wave |

**Note:** the "dedicated system block when `cases_enabled`" (§5.2, resident context) is an insertion in the engine's system-prompt (cacheable prefix) — add it to the tools bind (W3) or next to gating (W5). Explain how to sub-step when implementing W3.
