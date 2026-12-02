# Fase 3 — Intent Router Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A WhatsApp channel can have a *router* that classifies message intent and delivers the conversation to the right agent among several — with stickiness, fallback and telemetry for each decision.

**Architecture:** Two editable tables (`ai_routers` 1:1 with `channel_session`, `ai_router_members` N agents with declared intentions) + a single resolver `resolveTurnAgent` that replaces the direct call to `loadPublishedAgentConfig` in turn. The resolver decides in this order: sticky (conversation already has an agent and the message has not changed subject) → Haiku classification with JSON output → fallback → current behavior. Each decision becomes a line in `ai_router_decisions` (no PII).

**Tech Stack:** Postgres/Supabase (RLS + triggers de audit/updated_at), pg Pool no engine, `runModelCall` (seam de LLM existente), Next.js App Router + React Query + `apiClient`, Zod, Vitest, Playwright.

## Global Constraints

- **Migration NNNN = 0085** (⚠️ NOT 0070: the current branch has 0067-0069 and `main` has 0067+0070-0084 — the lines diverged; `ls | tail` local gives the wrong answer and would collide with 5 files from main). Timestamp `20260726000000`. Doctrine: idempotent versioned file + idempotent appendage in `baseline.sql` + line in `MANIFEST.md` (declaring NNNN=0085 and anti-collision checking **in all refs, including `main`**).
- **RLS on every new table** (`tenant_isolation_<t>_all` via the standard loop) + isolation test covers new tables. Triggers `fn_audit_log_row()` and `fn_set_updated_at` attached to editable tables (0067 forgot the one for updated_at — don't repeat).
- **GUARDS' ORDER (non-negotiable)**: the router enters EXACTLY where `loadPublishedAgentConfig` (`inbound-turn.ts:538`) is today, that is, AFTER `isLeadInHandoff` (line 530). Anyone in `force_human`/`bot_silenced_until` is **never** classified. The human-request (600) and STOP/opt-out (620) guards remain where they are — the cost of 1 Haiku call is accepted in a turn that dies later (decision recorded; reordering would break 5 cross-dependencies, including `matchesHandoffKeyword` which consumes `agentConfig`).
- **PRODUCT DECISION (Rafael, 2026-07-26): no match and no fallback ⇒ RESPONDS WITH THE GENERIC** — maintains the current behavior (`agentConfig === null` ⇒ the shift continues with the platform playbook + `settings.llm` from the org). DO NOT implement silence; DO NOT add early-return. The spec said "no AI response" and is out of date with the code; this plan governs.
- **PRODUCT DECISION (Rafael, 2026-07-26): stickiness = only changes with a clear change of subject** — the conversation keeps the chosen agent; subsequent turns keep it without reclassifying, except when the classification returns another intent with confidence ≥ `min_confidence`. Handoff/closure clears the assignment.
- **Classifier**: model comes from `ai_routers.config.classifier_model` (default `claude-haiku-4-5`) — database config, never hardcoded id in the runtime code. `purpose: 'intent_router'` at `runModelCall` (cost enters `llm_calls` automatically). JSON output parsed with the tolerant flywheel pattern (`indexOf('{')`/`lastIndexOf('}')`).
- **Degradation never breaks shift**: any classifier failure (model error, `LlmModelNotEnabledError` when org restricts `enabled_models`, invalid JSON, timeout) ⇒ falls into `fallback_agent_id`; no fallback ⇒ current behavior. Try/catch with log, never throw.
- **No PII in telemetry**: `ai_router_decisions` DOES NOT record lead text (hard repo rule). To display "what the customer said", the UI pulls from `messages` through `conversation_id`.
- **API**: `ok()`/`fail()` of `@/lib/api/wrappers` — `ok()` already wraps in `{data}`, never `ok({data:...})`. Zod on every input. `organization_id` ALWAYS from `requireRole`, never from the bodysuit. Audit every mutation.
- **Immediate test per piece** (epic protocol): front = Playwright clicking + experience evaluation (layman understands?), any "no" corrects before moving on; back = functional test on the spot. **Shared environment**: inventory live processes before tests (`lsof -iTCP:3000/-iTCP:8787` + `ps -o lstart`), test worker is the MAIN REPO, clean test data from the bank at the end (the dev org has a REAL Rafael agent at WhatsApp).
- **Agent↔channel** link: router members are loaded by `agent_id` (`loadPublishedAgentConfigById`), so a member agent does NOT need `channel_session_id` in its published version — the spec requests this and is fulfilled by the variant, without changing the old query (channels without a router continue to use `loadPublishedAgentConfig` per session, intact). The only pending issue is the UI (warning on the agent screen, Task 7 Step 4).
- **Live Handoff** `HANDOFF-harness-evolution.md` fed at the end of EACH task. Doctrine **living system**: router enters the map `docs/architecture/` with ≥2 edges. Never `cmd | tail`; `graphify query` before reading code; copy pt-br; commits `feat(harness-f3): ...`.

---

### Task 1: Migration 0085 (routers, members, decisions, stickiness)

**Files:**
- Create: `supabase/migrations/20260726000000_0085_intent_router.sql`
- Modify: `supabase/baseline.sql` (appendix; RLS loop array)
- Modify: `supabase/migrations/MANIFEST.md`
- Modify: `tests/invariants/rls-isolation.test.ts`
- Modify: `lib/database.types.ts` (regenerado)

**Interfaces:**
- Produces: tabelas `ai_routers`, `ai_router_members`, `ai_router_decisions`; colunas `conversations.active_ai_agent_id`, `conversations.active_intent`, `conversations.active_agent_set_at`. Consumidas pelas Tasks 2-6.

- [ ] **Step 1: Escrever a migration**

```sql
-- 0085: Intent Router (Fase 3 do épico harness — spec 2026-07-23).
-- Um router pluga num channel_session e roteia a conversa para o agente cuja
-- intenção declarada casa com a mensagem. Tabelas EDITÁVEIS (não versão+ponteiro):
-- mutação é auditada por trigger, como ai_agents.

create table if not exists ai_routers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(name) > 0),
  channel_session_id uuid not null references channel_sessions(id) on delete cascade,
  is_active boolean not null default true,
  config jsonb not null default jsonb_build_object(
    'classifier_model', 'claude-haiku-4-5',
    'sticky', true,
    'min_confidence', 0.6
  ),
  fallback_agent_id uuid references ai_agents(id) on delete set null,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Um router ativo por sessão de canal (dois routers disputando o mesmo número
-- seria ambiguidade de roteamento — o índice parcial impede).
create unique index if not exists uniq_ai_routers_active_session
  on ai_routers (channel_session_id) where is_active;

create table if not exists ai_router_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  router_id uuid not null references ai_routers(id) on delete cascade,
  agent_id uuid not null references ai_agents(id) on delete cascade,
  intent_name text not null check (length(intent_name) > 0),
  intent_description text not null check (length(intent_description) > 0),
  examples text[] not null default '{}',
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (router_id, intent_name)
);

create index if not exists idx_ai_router_members_router
  on ai_router_members (router_id, position);

-- Telemetria de decisão (append-only, SEM PII — o texto do lead nunca entra aqui).
create table if not exists ai_router_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  router_id uuid references ai_routers(id) on delete set null,
  conversation_id uuid,
  intent_name text,
  confidence numeric(4,3),
  agent_id uuid references ai_agents(id) on delete set null,
  outcome text not null check (outcome in ('classified', 'sticky', 'reclassified', 'fallback', 'no_match', 'classifier_failed')),
  job_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_router_decisions_org_created
  on ai_router_decisions (organization_id, created_at);
create index if not exists idx_ai_router_decisions_router
  on ai_router_decisions (router_id, created_at);

-- Stickiness por conversa: qual agente o router entregou e qual intenção.
alter table conversations add column if not exists active_ai_agent_id uuid references ai_agents(id) on delete set null;
alter table conversations add column if not exists active_intent text;
alter table conversations add column if not exists active_agent_set_at timestamptz;

-- Triggers: audit de mutação + updated_at (padrão de ai_agents).
drop trigger if exists trg_ai_routers_audit on ai_routers;
create trigger trg_ai_routers_audit
  after insert or update or delete on ai_routers
  for each row execute function fn_audit_log_row();
drop trigger if exists trg_ai_routers_updated_at on ai_routers;
create trigger trg_ai_routers_updated_at
  before update on ai_routers
  for each row execute function fn_set_updated_at();

drop trigger if exists trg_ai_router_members_audit on ai_router_members;
create trigger trg_ai_router_members_audit
  after insert or update or delete on ai_router_members
  for each row execute function fn_audit_log_row();
drop trigger if exists trg_ai_router_members_updated_at on ai_router_members;
create trigger trg_ai_router_members_updated_at
  before update on ai_router_members
  for each row execute function fn_set_updated_at();

-- RLS (mesmo shape do loop tenant_isolation_* do baseline).
do $$
declare t text;
begin
  foreach t in array array['ai_routers', 'ai_router_members', 'ai_router_decisions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists tenant_isolation_%s_all on public.%I', t, t);
    execute format(
      'create policy tenant_isolation_%s_all on public.%I for all
         using (organization_id in (select * from public.fn_user_org_ids()))
         with check (organization_id in (select * from public.fn_user_org_ids()))',
      t, t
    );
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
```

- [ ] **Step 2: Idempotent appendix in `baseline.sql`** — AT THE END of the file, the same SQL as in Step 1 verbatim, preceded by:

```sql
-- ---- intent router: ai_routers/members/decisions + stickiness (migration 0085) ----
```

- [ ] **Step 3: Line in MANIFEST** (`supabase/migrations/MANIFEST.md`):

```
| `20260726000000` | `0085_intent_router` | Épico Harness (F3): `ai_routers` (1 ativo por channel_session, config classifier_model/sticky/min_confidence, fallback_agent_id), `ai_router_members` (agente + intenção declarada + exemplos), `ai_router_decisions` (telemetria append-only sem PII); `conversations` ganha `active_ai_agent_id`/`active_intent`/`active_agent_set_at` (stickiness). Triggers de audit + updated_at nas editáveis. RLS `tenant_isolation_*_all`. NNNN=0085 — verificado em TODAS as refs (locais + origin): branch atual tem 0067-0069, `main` tem 0070-0084; 0085 é o primeiro livre em ambas as linhas. `database.types.ts` regenerado. |
```

- [ ] **Step 4: Apply and prove idempotence**

Apply against the dev bank (`SUPABASE_DB_URL` of `.env.local`; if the role does not have DDL, use `supabase db query --linked` as in the previous phases). After:

Run: `psql "$DBURL" -tAc "select count(*) from ai_routers; select count(*) from ai_router_decisions; select column_name from information_schema.columns where table_name='conversations' and column_name like 'active_%' order by column_name;"`
Expected: `0`, `0`, and the 3 columns `active_agent_set_at`/`active_ai_agent_id`/`active_intent`.
Re-apply the SAME file → no error (idempotence).

- [ ] **Step 5: Regenerate `lib/database.types.ts`** — as in the previous phases; if regen brings tables from other branches (dev bank is shared), REDUCE the diff to what 0085 adds (3 new tables + the 3 columns from `conversations`). The file MUST contain `ai_router_decisions`; `npm run typecheck` → exit 0.

- [ ] **Step 6: RLS isolation test** — in `tests/invariants/rls-isolation.test.ts`: add `"ai_routers"`, `"ai_router_decisions"` to the `TABLES` array and seed 1 row per org in `beforeAll` (use the constants `ORG_A`/`ORG_B` from the file). `ai_routers` needs a valid `channel_session_id` — if the test seed doesn't have one, create a minimum `channel_sessions` per org in the same block, or sow just `ai_router_decisions` (which has no mandatory FK besides org) and note in the report which path you used and why.

Run: `npm run test:db` (docker) → PASS. If docker unavailable, smoke manual (cross-tenant count=0, own-org ≥1) and report.

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20260726000000_0085_intent_router.sql supabase/baseline.sql supabase/migrations/MANIFEST.md tests/invariants/rls-isolation.test.ts lib/database.types.ts
git commit -m "feat(harness-f3): schema do intent router (0085) — routers, members, decisions, stickiness"
```

---

### Task 2: Load router + agent config by id

**Files:**
- Modify: `lib/agent-engine/agent/agent-config.ts` (new function next to `loadPublishedAgentConfig`)
- Create: `lib/agent-engine/agent/router-config.ts`
- Test: `lib/agent-engine/agent/router-config.test.ts`

**Interfaces:**
- Consumes: tables from Task 1; `PublishedAgentConfig` (existing interface in `agent-config.ts`, with `agentId/versionId/agentName/systemPrompt/provider/model/credentialId/maxSteps/historyMessageWindow/historyTokenWindow/handoffKeywords/handoffToolEnabled/toolIds/activeKbVersionId/ragTopK/ragSimilarityThreshold/versionCreatedBy/agentCreatedBy`).
- Produces (Tasks 3-5 consomem):

```ts
// em agent-config.ts — variante por agent_id (membros de router NÃO exigem vínculo com a sessão)
export async function loadPublishedAgentConfigById(
  db: pg.Pool, organizationId: string, agentId: string,
): Promise<PublishedAgentConfig | null>;

// em router-config.ts
export interface RouterMember { agentId: string; intentName: string; intentDescription: string; examples: string[] }
export interface LoadedRouter {
  id: string;
  name: string;
  classifierModel: string;
  sticky: boolean;
  minConfidence: number;
  fallbackAgentId: string | null;
  members: RouterMember[];
}
export async function loadActiveRouter(
  db: pg.Pool, organizationId: string, channelSessionId: string,
): Promise<LoadedRouter | null>;   // null = canal sem router (fluxo atual)
```

- [ ] **Step 1: Tests that fail**

```ts
// lib/agent-engine/agent/router-config.test.ts
import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

import { loadActiveRouter } from './router-config';

function poolSeq(responses: Array<{ rows: unknown[] }>): pg.Pool {
  const query = vi.fn();
  for (const r of responses) query.mockResolvedValueOnce(r);
  return { query } as unknown as pg.Pool;
}

describe('loadActiveRouter', () => {
  it('devolve null quando o canal não tem router ativo', async () => {
    const router = await loadActiveRouter(poolSeq([{ rows: [] }]), 'org1', 'cs1');
    expect(router).toBeNull();
  });

  it('monta router com membros ordenados por position', async () => {
    const pool = poolSeq([
      { rows: [{ id: 'r1', name: 'Atendimento', config: { classifier_model: 'claude-haiku-4-5', sticky: true, min_confidence: 0.6 }, fallback_agent_id: 'a-fb' }] },
      { rows: [
        { agent_id: 'a2', intent_name: 'suporte', intent_description: 'Problemas técnicos', examples: ['não consigo entrar'] },
        { agent_id: 'a1', intent_name: 'vendas', intent_description: 'Quer comprar', examples: [] },
      ] },
    ]);
    const router = await loadActiveRouter(pool, 'org1', 'cs1');
    expect(router?.id).toBe('r1');
    expect(router?.classifierModel).toBe('claude-haiku-4-5');
    expect(router?.sticky).toBe(true);
    expect(router?.minConfidence).toBe(0.6);
    expect(router?.fallbackAgentId).toBe('a-fb');
    expect(router?.members.map((m) => m.intentName)).toEqual(['suporte', 'vendas']);
  });

  it('config malformada cai nos defaults (haiku, sticky, 0.6)', async () => {
    const pool = poolSeq([
      { rows: [{ id: 'r1', name: 'X', config: { min_confidence: 'muito' }, fallback_agent_id: null }] },
      { rows: [] },
    ]);
    const router = await loadActiveRouter(pool, 'org1', 'cs1');
    expect(router?.classifierModel).toBe('claude-haiku-4-5');
    expect(router?.sticky).toBe(true);
    expect(router?.minConfidence).toBe(0.6);
  });
});
```

- [ ] **Step 2: Run and see failure** — `npx vitest run lib/agent-engine/agent/router-config.test.ts` → FAIL (module does not exist).

- [ ] **Step 3: Implement `router-config.ts`** — in the style of `agent-config.ts` (doc-comment doctrine, zero cache, scope per org always in SQL). Two queries: active router (`where organization_id = $1 and channel_session_id = $2 and is_active`) and members (`where router_id = $1 and organization_id = $2 order by position asc, intent_name asc`). DEFENSIVE reading of `config` jsonb (field with wrong shape falls into default, never overturns the shift): `classifier_model` non-empty string otherwise `'claude-haiku-4-5'`; `sticky` boolean else `true`; `min_confidence` number between 0 and 1 otherwise `0.6`.

- [ ] **Step 4: Implement `loadPublishedAgentConfigById`** in `agent-config.ts` — SAME SELECT from `loadPublishedAgentConfig` (the 17 columns + the mapping from `config`/rag knobs — extract the mapping into a shared internal function `mapAgentConfigRow(r)` to not duplicate the block), changing the filter `and v.channel_session_id = $2` to `and a.id = $2`, and without `order by/limit` (id is unique). Comment pt-br explaining why the variant exists: router members do not require a link to the session.

- [ ] **Step 5: Verde + typecheck + commit**

Run: `npx vitest run lib/agent-engine/agent` → PASS; `npm run typecheck` → 0.

```bash
git add lib/agent-engine/agent/router-config.ts lib/agent-engine/agent/router-config.test.ts lib/agent-engine/agent/agent-config.ts
git commit -m "feat(harness-f3): loader do router + config do agente por id"
```

---

### Task 3: Intent classifier (Haiku, JSON, degradation)

**Files:**
- Create: `lib/agent-engine/agent/intent-classifier.ts`
- Test: `lib/agent-engine/agent/intent-classifier.test.ts`

**Interfaces:**
- Consumes: `LoadedRouter`/`RouterMember` (Task 2); `runModelCall(db, cfg, input, deps)` from `lib/agent-engine/edge/llm/run-model-call.ts` — `input` accepts `{ tenantId, leadId?, jobId?, purpose?, system?, messages: ModelMessage[], model?, maxSteps? }` and the return value has `result.text`.
- Produces (Task 4 consome):

```ts
export interface IntentVerdict { intentName: string | null; confidence: number }
export function buildClassifierPrompt(members: RouterMember[], signal: string): string;
export function parseIntentVerdict(text: string, members: RouterMember[]): IntentVerdict;  // desconhecido/inválido → { intentName: null, confidence: 0 }
export async function classifyIntent(
  db: pg.Pool,
  llmCfg: LlmEdgeConfig,
  input: { tenantId: string; leadId: string; jobId: string; router: LoadedRouter; signal: string },
  deps: { log: Logger },
): Promise<IntentVerdict | null>;   // null = classificador FALHOU (chamador cai no fallback)
```

- [ ] **Step 1: Tests that fail**

```ts
// lib/agent-engine/agent/intent-classifier.test.ts
import { describe, expect, it, vi } from 'vitest';
import { buildClassifierPrompt, parseIntentVerdict, classifyIntent } from './intent-classifier';

const members = [
  { agentId: 'a1', intentName: 'vendas', intentDescription: 'Quer comprar ou saber preço', examples: ['quanto custa'] },
  { agentId: 'a2', intentName: 'suporte', intentDescription: 'Problema técnico', examples: [] },
];
const router = { id: 'r1', name: 'R', classifierModel: 'claude-haiku-4-5', sticky: true, minConfidence: 0.6, fallbackAgentId: null, members };

describe('buildClassifierPrompt', () => {
  it('lista as intenções com descrição e a opção none', () => {
    const p = buildClassifierPrompt(members, 'quanto custa o plano?');
    expect(p).toContain('vendas');
    expect(p).toContain('Quer comprar ou saber preço');
    expect(p).toContain('suporte');
    expect(p).toContain('none');
    expect(p).toContain('quanto custa o plano?');
  });
});

describe('parseIntentVerdict', () => {
  it('extrai intenção e confiança do JSON', () => {
    expect(parseIntentVerdict('{"intent":"vendas","confidence":0.9}', members)).toEqual({ intentName: 'vendas', confidence: 0.9 });
  });
  it('aceita JSON cercado de texto', () => {
    expect(parseIntentVerdict('Claro!\n{"intent":"suporte","confidence":0.7}\n', members)).toEqual({ intentName: 'suporte', confidence: 0.7 });
  });
  it('none vira intentName null', () => {
    expect(parseIntentVerdict('{"intent":"none","confidence":0.2}', members)).toEqual({ intentName: null, confidence: 0.2 });
  });
  it('intenção que não existe no router é recusada (modelo alucinou)', () => {
    expect(parseIntentVerdict('{"intent":"financeiro","confidence":0.95}', members)).toEqual({ intentName: null, confidence: 0 });
  });
  it('JSON inválido vira veredito nulo, sem throw', () => {
    expect(parseIntentVerdict('desculpe, não sei', members)).toEqual({ intentName: null, confidence: 0 });
  });
  it('confiança fora de 0..1 é clampada', () => {
    expect(parseIntentVerdict('{"intent":"vendas","confidence":7}', members).confidence).toBe(1);
  });
});

describe('classifyIntent', () => {
  it('usa o modelo do router e purpose intent_router', async () => {
    const runModelCall = vi.fn().mockResolvedValue({ result: { text: '{"intent":"vendas","confidence":0.88}' } });
    const out = await classifyIntent({} as never, {} as never,
      { tenantId: 'o1', leadId: 'l1', jobId: 'j1', router, signal: 'quanto custa' },
      { log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never, runModelCall } as never);
    expect(out).toEqual({ intentName: 'vendas', confidence: 0.88 });
    const call = runModelCall.mock.calls[0][2];
    expect(call.model).toBe('claude-haiku-4-5');
    expect(call.purpose).toBe('intent_router');
  });

  it('falha do modelo devolve null (chamador cai no fallback) e NÃO lança', async () => {
    const runModelCall = vi.fn().mockRejectedValue(new Error('model not enabled'));
    const warn = vi.fn();
    const out = await classifyIntent({} as never, {} as never,
      { tenantId: 'o1', leadId: 'l1', jobId: 'j1', router, signal: 'oi' },
      { log: { info: vi.fn(), warn, error: vi.fn() } as never, runModelCall } as never);
    expect(out).toBeNull();
    expect(warn).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Rodar e ver falhar** — `npx vitest run lib/agent-engine/agent/intent-classifier.test.ts` → FAIL.

- [ ] **Step 3: Implement.** `deps` accepts `runModelCall` injectable (default = the real one, so the test does not need a network — same pattern as `searchKnowledge` from Phase 0 with `deps.embed`). Prompt in pt-br asking for strict JSON: final instruction `Responda SOMENTE JSON: {"intent": "<nome exato de uma intenção da lista ou none>", "confidence": <0 a 1>}`. Parse with the tolerant pattern (`indexOf('{')` / `lastIndexOf('}')` + `JSON.parse` in try/catch); intention outside the list of members ⇒ `{ intentName: null, confidence: 0 }` (defense against hallucination); `confidence` non-numeric ⇒ 0, out of range ⇒ clamp at [0,1]. `classifyIntent` wraps everything in try/catch: any error ⇒ `log.warn` + `return null`.

- [ ] **Step 4: Verde + typecheck + commit**

Run: `npx vitest run lib/agent-engine/agent/intent-classifier.test.ts` → PASS; `npm run typecheck` → 0.

```bash
git add lib/agent-engine/agent/intent-classifier.ts lib/agent-engine/agent/intent-classifier.test.ts
git commit -m "feat(harness-f3): classificador de intenção (haiku, JSON tolerante, degrada sem quebrar)"
```

---

### Task 4: Resolver `resolveTurnAgent` (sticky → classification → fallback)

**Files:**
- Create: `lib/agent-engine/agent/resolve-turn-agent.ts`
- Test: `lib/agent-engine/agent/resolve-turn-agent.test.ts`

**Interfaces:**
- Consumes: `loadActiveRouter`, `loadPublishedAgentConfigById` (Task 2); `classifyIntent` (Task 3); `loadPublishedAgentConfig` (existente).
- Produces (Task 5 consome):

```ts
export interface TurnAgentResolution {
  config: PublishedAgentConfig | null;     // null ⇒ turno segue no genérico (comportamento atual)
  routerId: string | null;
  intentName: string | null;
  confidence: number | null;
  outcome: 'no_router' | 'classified' | 'sticky' | 'reclassified' | 'fallback' | 'no_match' | 'classifier_failed';
}
export async function resolveTurnAgent(
  db: pg.Pool,
  llmCfg: LlmEdgeConfig,
  input: {
    tenantId: string; leadId: string; jobId: string;
    channelSessionId: string; conversationId: string;
    signal: string | null;                  // última mensagem inbound; null ⇒ não classifica
    stickyAgentId: string | null;           // conversations.active_ai_agent_id
    stickyIntent: string | null;
  },
  deps: { log: Logger },
): Promise<TurnAgentResolution>;
```

**Decision rule (implement exactly like this):**
1. `loadActiveRouter` → null ⇒ `{ config: await loadPublishedAgentConfig(...), routerId: null, intentName: null, confidence: null, outcome: 'no_router' }` (fluxo atual intacto).
2. Router exists. If `router.sticky && stickyAgentId` and the agent is still a member of the router: classify it anyway (cheap, it's what detects a change of subject). If the classification returns `intentName` **different** from `stickyIntent` **and** `confidence >= minConfidence` ⇒ swap (`outcome: 'reclassified'`). Otherwise ⇒ keep the sticky (`outcome: 'sticky'`, `confidence` of the verdict for telemetry).
3. Without sticky: classify. `intentName` non-null and `confidence >= minConfidence` ⇒ member agent (`outcome: 'classified'`).
4. Null classification (failure) ⇒ fallback if any (`outcome: 'classifier_failed'`).
5. No match / low confidence ⇒ fallback if applicable (`outcome: 'fallback'`), otherwise `config: null` + `outcome: 'no_match'` (⇒ generic, Rafael's decision).
6. `signal === null` (no inbound message — e.g. follow-up) ⇒ sticky if any, otherwise fallback, otherwise generic; never classifies.

- [ ] **Step 1: Tests that fail** — cover the 6 paths above with `loadActiveRouter`/`classifyIntent`/`loadPublishedAgentConfigById`/`loadPublishedAgentConfig` injected via `deps` (add these 4 as optional deps with real default, same default as Task 3). Minimum cases:

```ts
// lib/agent-engine/agent/resolve-turn-agent.test.ts — casos:
// 1. canal sem router → outcome 'no_router', usa loadPublishedAgentConfig (por sessão)
// 2. router + classificação alta confiança → 'classified', config do agente da intenção
// 3. sticky + mesma intenção → 'sticky', NÃO troca de agente (config do stickyAgentId)
// 4. sticky + intenção diferente com confiança >= min → 'reclassified', config do novo agente
// 5. sticky + intenção diferente com confiança ABAIXO do min → 'sticky' (não troca)
// 6. classificador falhou (null) + fallback configurado → 'classifier_failed', config do fallback
// 7. sem match + SEM fallback → 'no_match' e config === null (genérico)
// 8. signal null (follow-up) → nunca chama classifyIntent
```

Each case asserts `outcome` And which `agentId` ended in `config` (not just the outcome).

- [ ] **Step 2: Rodar e ver falhar** — `npx vitest run lib/agent-engine/agent/resolve-turn-agent.test.ts` → FAIL.

- [ ] **Step 3: Implement** according to the decision rule above. No exception escapes: wrap the router part in try/catch which, on unexpected error, falls into `loadPublishedAgentConfig` (current flow) with `outcome: 'classifier_failed'` and log — the router can never drop a turn.

- [ ] **Step 4: Verde + typecheck + commit**

```bash
git add lib/agent-engine/agent/resolve-turn-agent.ts lib/agent-engine/agent/resolve-turn-agent.test.ts
git commit -m "feat(harness-f3): resolvedor do turno (sticky, classificação, fallback, genérico)"
```

---

### Task 5: Shift sewing + sticky persistence + telemetry

**Files:**
- Modify: `lib/agent-engine/agent/inbound-turn.ts` (~L538, where `loadPublishedAgentConfig` is today)
- Modify: `lib/agent-engine/agent/human-handoff.ts` (`performHumanHandoff` limpa o sticky)

**Interfaces:**
- Consumes: `resolveTurnAgent` (Task 4); there are already `pool`, `tenantId`, `leadId`, `job`, `input.channelSessionId`, `input.conversationId`, `runLog`, `deps.llmCfg` in the file.
- Produces: `agentConfig` remains the same variable that the rest of the shift uses (nothing else changes); `conversations.active_ai_agent_id/active_intent/active_agent_set_at` updated; 1 line at `ai_router_decisions` per shift with router.

- [ ] **Step 1: Read the stitch stitch** — `graphify query "onde inbound-turn chama loadPublishedAgentConfig e o que usa agentConfig depois"`, then read `inbound-turn.ts` around L520-560. Confirm that `isLeadInHandoff` (≈L530) runs BEFORE — if it doesn't, STOP and report NEEDS_CONTEXT (the guard is non-negotiable).

- [ ] **Step 2: Search for the sticky and the signal.** BEFORE resolution, load the status of the conversation (a cheap query):

```ts
  // Fase 3: stickiness do router — qual agente já atende esta conversa.
  const { rows: convRows } = await pool.query<{ active_ai_agent_id: string | null; active_intent: string | null }>(
    'select active_ai_agent_id, active_intent from conversations where organization_id = $1 and id = $2',
    [tenantId, input.conversationId],
  );
  const sticky = convRows[0] ?? { active_ai_agent_id: null, active_intent: null };
```

`signal` (last inbound message) is NOT available on L538 — `getLeadContext` only runs on ~L582. Use a direct and cheap reading of the last inbound of this conversation:

```ts
  const { rows: sigRows } = await pool.query<{ body: string | null }>(
    `select body from messages
     where organization_id = $1 and conversation_id = $2 and direction = 'inbound'
     order by created_at desc limit 1`,
    [tenantId, input.conversationId],
  );
  const routingSignal = sigRows[0]?.body ?? null;
```

- [ ] **Step 3: Replace the call.** Replace the line `const agentConfig = await loadPublishedAgentConfig(pool, tenantId, input.channelSessionId);` with:

```ts
  const routed = await resolveTurnAgent(
    pool,
    deps.llmCfg,
    {
      tenantId,
      leadId,
      jobId: job.id,
      channelSessionId: input.channelSessionId,
      conversationId: input.conversationId,
      signal: routingSignal,
      stickyAgentId: sticky.active_ai_agent_id,
      stickyIntent: sticky.active_intent,
    },
    { log: runLog },
  );
  const agentConfig = routed.config;
```

Keep the existing `runLog.info('config do agente publicada em uso', ...)` below, adding `router_outcome: routed.outcome` and `intent: routed.intentName` to the fields.

- [ ] **Step 4: Persist sticky + telemetry** (right after, fire-and-forget — failure only logs in, never breaks the turn):

```ts
  // Fase 3: grava a decisão de roteamento e a aderência da conversa ao agente.
  if (routed.routerId !== null) {
    try {
      if (agentConfig !== null) {
        await pool.query(
          `update conversations
           set active_ai_agent_id = $3, active_intent = $4, active_agent_set_at = now()
           where organization_id = $1 and id = $2`,
          [tenantId, input.conversationId, agentConfig.agentId, routed.intentName],
        );
      }
      await pool.query(
        `insert into ai_router_decisions
           (organization_id, router_id, conversation_id, intent_name, confidence, agent_id, outcome, job_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [tenantId, routed.routerId, input.conversationId, routed.intentName, routed.confidence, agentConfig?.agentId ?? null, routed.outcome, job.id],
      );
    } catch (err) {
      runLog.warn('decisão do router não gravada', { error: (err instanceof Error ? err.message : String(err)).slice(0, 120) });
    }
  }
```

- [ ] **Step 5: Clear sticky on handoff.** In `human-handoff.ts`, within `performHumanHandoff` (which already receives `{ tenantId, leadId, conversationId }`), add next to the existing updates:

```sql
update conversations
set active_ai_agent_id = null, active_intent = null, active_agent_set_at = null
where organization_id = $1 and id = $2
```

Comment pt-br: whoever went to human loses adherence to the agent — if the bot is reactivated, the router decides again.

- [ ] **Step 6: Engine suite + typecheck**

Run: `npx vitest run lib/agent-engine` → PASS (no existing test can break: channel WITHOUT router must follow identical — it is the path `no_router`); `npm run typecheck` → 0.

- [ ] **Step 7: Commit + handoff**

```bash
git add lib/agent-engine/agent/inbound-turn.ts lib/agent-engine/agent/human-handoff.ts
git commit -m "feat(harness-f3): router decide o agente do turno + stickiness e telemetria"
```

---

### Task 6: API `/api/v1/ai/routers`

**Files:**
- Create: `app/api/v1/ai/routers/route.ts` (GET lista + POST cria)
- Create: `app/api/v1/ai/routers/[id]/route.ts` (GET detalhe + PATCH + DELETE)
- Create: `app/api/v1/ai/routers/[id]/members/route.ts` (PUT substitui a lista de membros)
- Create: `app/api/v1/ai/routers/[id]/test/route.ts` (POST classifies a test message)
- Test: `app/api/v1/ai/routers/route.test.ts`, `app/api/v1/ai/routers/[id]/test/route.test.ts`

**Interfaces:**
- Consumes: `ok`/`fail` from `@/lib/api/wrappers`; `requireRole` from `@/lib/auth/require-role`; `createAdminClient`; `audit` (same helper as `ai/memory`/`ai/skills` routes); `classifyIntent`/`loadActiveRouter` (Tasks 2-3) for the test route; `getSkillsPool()` from `lib/ai/skills/db.ts` (the `pg.Pool` accessor in route handler created in Phase 2 — reuse, don't create another one).
- Produces (Task 7 consome):
  - `GET /api/v1/ai/routers` → `ok({ routers: [{ id, name, channel_session_id, is_active, fallback_agent_id, member_count, updated_at }] })` (role `agent`)
  - `POST /api/v1/ai/routers` `{ name, channel_session_id, fallback_agent_id?, config? }` → `ok({ id })` (role `admin`, audit `ai.router_created`)
  - `GET /api/v1/ai/routers/[id]` → `ok({ router: { id, name, channel_session_id, is_active, config, fallback_agent_id }, members: [{ id, agent_id, intent_name, intent_description, examples, position }] })` (role `agent`)
  - `PATCH /api/v1/ai/routers/[id]` `{ name?, is_active?, fallback_agent_id?, config? }` → `ok({ id })` (role `admin`, audit `ai.router_updated`)
  - `DELETE /api/v1/ai/routers/[id]` → `ok({ id })` (role `admin`, audit `ai.router_deleted`)
  - `PUT /api/v1/ai/routers/[id]/members` `{ members: [{ agent_id, intent_name, intent_description, examples }] }` → `ok({ count })` (role `admin`, audit `ai.router_members_updated`; replaces entire list, `position` = array index)
  - `POST /api/v1/ai/routers/[id]/test` `{ message }` → `ok({ intent_name, confidence, agent_id, agent_name })` (roll `manager`; DO NOT write to `ai_router_decisions` — this is a test)

- [ ] **Step 1: Read the templates** — `app/api/v1/ai/skills/route.ts` (GET+POST, requireRole, ok/fail) and `app/api/v1/ai/agents/[id]/versions/[vid]/test/route.ts` (the agent "test", test route template). Add the 5 new actions to the `AuditAction` union in `lib/audit/actions.ts`.

- [ ] **Step 2: Failing tests** (`requireRole` mock pattern + admin client of `app/api/v1/ai/skills/` tests):

```
// route.test.ts:
// 1. GET lista routers da org com member_count
// 2. POST cria router; organization_id vem do requireRole mesmo que o body mande outro
// 3. POST com body inválido (name vazio) → 422 validation_failed
// 4. POST em channel_session que já tem router ativo → erro tratado (unique index), não 500 cru
// [id]/test/route.test.ts:
// 5. POST /test devolve intent_name/confidence/agent_id sem gravar em ai_router_decisions
```

- [ ] **Step 3: Implement the 5 routes.** Zod in all inputs; `organization_id` always from `requireRole`; every query filters `organization_id` explicitly (service role bypassa RLS). In POST, catch unique index violation (`code === '23505'`) and return `fail('router_already_exists', 'Este número já tem um roteador ativo.', 409, { requestId })`. In PUT of members, transaction: delete members from the router and insert new ones (both filtering `organization_id`).

- [ ] **Step 4: Verde + typecheck + lint + commit**

Run: `npx vitest run app/api/v1/ai/routers` → PASS; `npm run typecheck` → 0; `npx eslint app/api/v1/ai/routers` → 0.

```bash
git add app/api/v1/ai/routers lib/audit/actions.ts
git commit -m "feat(harness-f3): API de routers (CRUD, membros, teste de classificação)"
```

---

### Task 7: UI `app/app/ai/routers`

**Files:**
- Create: `app/app/ai/routers/page.tsx`, `_client.tsx`
- Create: `app/app/ai/routers/[id]/page.tsx`, `[id]/_client.tsx`
- Create: `hooks/ai/useRouters.ts`
- Modify: `components/shell/Sidebar.tsx`, `hooks/auth/AuthProvider.tsx` (`ai.routers.view: manager`, `ai.routers.manage: admin`)

**Interfaces:**
- Consumes: Task 6 API; patterns of `app/app/ai/skills` (list) and `app/app/ai/agents/[id]` (editor with channel `Select` — copy `channel_session_id` block from `AgentForm.tsx` and `channelSessions` load from agent `page.tsx`). Query keys `["routers"]` and `["router", id]`.
- Produces: list screen (routers with number/channel, number of intentions, active) + edit screen (name, channel, fallback, list of intentions with agent/description/examples, and a "Test classification" panel).

- [ ] **Step 1: Hooks** (`hooks/ai/useRouters.ts`) — `useRouters(initial?)`, `useRouter(id, initial?)`, `useCreateRouter()`, `useUpdateRouter(id)`, `useDeleteRouter()`, `useSaveMembers(id)`, `useTestRouter(id)`. Exact pattern of `hooks/ai/useSkills.ts` (React Query + `apiClient` + invalidation of query keys).

- [ ] **Step 2: List page** — server component with guard `manager` + initialData (default `app/app/ai/skills/page.tsx`); client with router cards (name, channel number, "N intentions", active/inactive badge) + "New router" button. Empty state TEACHES: "A router understands what the customer wants and delivers the conversation to the right agent. Create one for your number and choose which agents it triggers."

- [ ] **Step 3: Edit page** — name, channel `Select` (copy the default from `AgentForm.tsx`), fallback agent `Select` (optional, with option "None — responds with the default response"), and the list of intentions: each line with `Select` for agent + `Input` for intention name + `Textarea` for description ("when this intention should be chosen — write as you would explain to an attendant new") + examples field (template: `HandoffKeywordsInput.tsx`). Add/remove intent, save buttons. "Test classification" panel: `Textarea` + button → shows which intention matched, the confidence and which agent would respond.

- [ ] **Step 4: Sidebar + permissions** — "Routers" item next to "IA Agents"; permissions declared in `AuthProvider` and consumed via `usePermission` (no duplicate inline gate — lesson from Phase 1 T6). On the agent screen, add a warning when the agent is a member of a router: "This agent is activated by router «X» — the number field below does not apply." (solves the mapped UX conflict: router agent does not need `channel_session_id`).

- [ ] **Step 5: Test on Playwright (CLICKING — protocol).** Dev server (`lsof -tiTCP:3000`; otherwise `npm run dev` background + wait `/api/v1/health`). Login `e2e-admin@deskcomm.test` (password at `.e2e-creds.json`; MFA: secret at `/private/tmp/claude-501/.../scratchpad/admin-mfa-secret.txt`, code via `generateTotp` from `./tests/e2e/utils/totp`, 6 1-digit boxes). Flow: create router → add 2 intentions pointing to different agents → save → test classification with a sentence from each intention and see the right agent. Screenshot of the routers screen (inline proof; no image files were delivered at this stage — the versioned proof of Phase 3 is the end-to-end record in the ledger). EVALUATE EXPERIENCE: does a business owner understand what a router is and how to fulfill an intention? Any "no" → correct BEFORE reporting. **CLEANUP**: delete the test router (and members) from the org; confirm `select count(*) from ai_routers where organization_id=...` = 0.

- [ ] **Step 6: Verde + commit**

Run: `npm run typecheck` → 0; `npx eslint app/app/ai/routers hooks/ai/useRouters.ts` → 0.

```bash
git add app/app/ai/routers hooks/ai/useRouters.ts components/shell/Sidebar.tsx hooks/auth/AuthProvider.tsx app/app/ai/agents
git commit -m "feat(harness-f3): tela de roteadores (intenções, fallback, teste de classificação)"
```

---

### Task 8: Prova real ponta-a-ponta + fechamento

**Files:**
- Modify: `HANDOFF-harness-evolution.md`; `docs/architecture/` (router no mapa vivo, ≥2 arestas)

**Interfaces:**
- Consumes: everything from Tasks 1-7; dev environment (dev server + worker from MAIN REPO; session WAHA real; 2 agents published; credit Anthropic).

- [ ] **Step 1: Suite completa** — `npm run typecheck` → 0; `npm run lint` → 0; `npx vitest run` → PASS.

- [ ] **Step 2: Environment coordination** — inventory processes (`lsof -tiTCP:3000`/`:8787` + `ps -o lstart`); proof worker = main repo (worktree worker runs old code); register `published_version_id`/agent persona BEFORE to restore later.

- [ ] **Step 3: Prepare the scenario.** Create (via SCREEN) a router on the real session channel with TWO intents pointing to two distinguishable agents — reuse Rafael's existing agent (v24 Lia AgendaPlus) as one intent and create/duplicate a second agent with a clearly different persona (e.g., "Technical Support — responds short and technical, signs «— Support»") as the other. Distinctive signature/style is what makes the proof readable in WhatsApp.

- [ ] **Step 4: Real proof.** (a) Message 1 in the real WhatsApp with intention A (e.g.: "I want to know about prices") → responds to agent A. (b) Message 2 in the SAME conversation, still on subject A → responds to the same agent (stickiness — `outcome: 'sticky'`). (c) Message 3 with a clear change of subject to intention B (e.g.: "actually my system doesn't open") → agent B replies (`outcome: 'reclassified'`). (d) Check `select outcome, intent_name, confidence, agent_id from ai_router_decisions order by created_at` — the sequence tells the story. (e) Counter-proof: deactivate the router (`is_active=false`) on the screen, send a new message → return to channel behavior (without router), proving that the router is additive and reversible.
- [ ] **Step 5: Experience assessment** — are the responses of the two agents distinguishable? Was the subject change natural (not robotic)? Does the screen make it clear what each intent does? Any "no" → correct before closing.
- [ ] **Step 6: Close** — screenshots (screen + conversation); **restore** the environment (delete router and test agent; `published_version_id` of Rafael's agent as it was; check `ai_routers` = 0 in the org); router on live map (`docs/architecture/agent-turn.workflow.json`, node `router` with edges screen→router and router→turn, clean `archify validate`); update `HANDOFF-harness-evolution.md`; commit `docs(harness-f3): fase 3 fechada com prova real`.
