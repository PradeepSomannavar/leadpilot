# Phase 4 — AI Evolution Dashboard — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The screen where the business owner answers alone, without help, "what did my agent learn this month and what improved?".

**Architecture:** The panel is a **reader**, not a collector — phases 0-3 already deposit everything it shows. Two missing seams enter here: (a) the search for knowledge (Phase 0) does not register anything, so searches that fail are invisible; (b) the bridge that makes the agent move the card in the tenant pipeline exists (`sincronizaEstagioDoAgente`, probed) and the socket on the turn exists (`mirrorLeadStageToCrm`, called on transition), but the socket is a **stub** that always returns `not_configured` — the two were built by different epics and never met. Aggregation in pure TypeScript (`lib/ai/usage/aggregate.ts` template), an `/api/v1/ai/evolution` API, an `app/app/ai/evolution` screen.

**Tech Stack:** Next.js 16 App Router · TypeScript strict · Supabase (RLS) · Zod · recharts `^3.9.2` · Vitest · Playwright

## Global Constraints

- **No new collection system** other than the one already instrumented — the spec (line 95) is explicit. The two exceptions to this plan (Tasks 1-3) are missing seams from previous phases, not new collection.
- **Every schema change**: file in `supabase/migrations/` **+** idempotent appendix in `supabase/baseline.sql` **+** line in `supabase/migrations/MANIFEST.md`. The three artifacts go together — migration that doesn't reach the baseline doesn't reach the self-host.
- **Multi-tenancy**: `organization_id uuid not null` + RLS `tenant_isolation_<tabela>_all` via `fn_user_org_ids()` in every new table.
- **Telemetry without PII** — preceding `ai_router_decisions` (Phase 3): never record message, question or response text.
- **Zod** on all external input; `ok()`/`fail()` of `lib/api/wrappers.ts` in every response; never `ok({data: x})` (double-nest — `ok()` already enveloped).
- **`getUser()` on the backend, never `getSession()`**. Routes use `requireRole` and resolve to `organization_id` from the JWT, never from the body.
- **Every number on the screen leads to an action** (doctrine `docs/doctrine/living-system.md`) — a number that does not change the decision does not enter.
- **Immediate test per piece**: each task closes with its test running green. Frontend piece is tested in Playwright by clicking, and also evaluated in EXPERIENCE (is it clear? Does the layman understand?) — any “no” becomes a correction before moving forward.
- **Handoff live**: `HANDOFF-harness-evolution.md` fed at the end of each task.
- Migration of this phase: **0086** (the last one in the repo is `20260726000000_0085_intent_router.sql`).
- No forgotten `console.log` — repo uses structured logger / `console.warn` in routes.

---

## File structure

| Archive | Responsibility |
|---|---|
| `supabase/migrations/20260727000000_0086_knowledge_searches.sql` | Knowledge Seeking Telemetry Table + RLS |
| `lib/agent-engine/agent/search-knowledge.ts` (modificar) | Passa a registrar cada busca (fire-and-forget) |
| `lib/agent-engine/edge/crm/move-lead-stage.ts` (modify) | Stub becomes the actual implementation, delegating to `sincronizaEstagioDoAgente` |
| `lib/ai/evolution/aggregate.ts` | Agregador **puro** — recebe linhas, devolve `EvolutionPayload` |
| `app/api/v1/ai/evolution/route.ts` | GET: fetches the sources, calls the aggregator |
| `hooks/ai/useEvolution.ts` | Reading hook (template `hooks/ai/useSkills.ts`) |
| `app/app/ai/evolution/page.tsx` + `_client.tsx` | The screen |
| `components/ai/EvolutionTimeline.tsx` | Learning Timeline |
| `components/ai/EvolutionGaps.tsx` | “What’s holding you back” block — the actionable gaps |

---

### Task 1: Knowledge Search Telemetry (migration 0086)

**Why it exists:** today `searchKnowledge` (Phase 0) does not record anything. A search that comes back empty — or that almost gets it right and is cut off by the threshold — is invisible. This is the most actionable signal on the entire panel: "14 searches almost got it right" becomes "improve the base or lower the threshold", whereas today the tenant only realizes that the agent doesn't know how to respond.

**Files:**
- Create: `supabase/migrations/20260727000000_0086_knowledge_searches.sql`
- Modify: `supabase/baseline.sql` (appendix at the end of the file)
- Modify: `supabase/migrations/MANIFEST.md`
- Modify: `tests/db/rls-isolation.test.ts` (seed the new table into the isolation invariant)

**Interfaces:**
- Produces: table `knowledge_searches` with columns `id, organization_id, job_id, kb_version_id, hits, top_score, threshold, created_at` — consumed by Task 2 (writing) and Task 5 (reading).

- [ ] **Step 1: Escrever a migration**

Crie `supabase/migrations/20260727000000_0086_knowledge_searches.sql`:

```sql
-- 0086 — telemetria de busca de conhecimento (Fase 4 do épico do Harness)
--
-- POR QUE UMA TABELA E NÃO `metrics`: a pergunta que o painel precisa responder
-- é "quantas buscas QUASE acertaram", e ela exige o `top_score` da busca ao lado
-- do `threshold` que estava valendo naquele momento. Métrica agregada perde
-- exatamente essa distância, que é o número que vira ação.
--
-- SEM PII, pelo mesmo contrato de `ai_router_decisions` (0085): não gravamos o
-- texto da pergunta. `hits`/`top_score` respondem à pergunta do painel sem
-- carregar conteúdo de conversa para uma tabela de telemetria de retenção longa.

create table if not exists knowledge_searches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  job_id uuid,
  kb_version_id uuid,
  -- Quantos chunks passaram do limiar. 0 = o agente perguntou e a base não tinha.
  hits int not null default 0,
  -- Similaridade do MELHOR candidato, mesmo que abaixo do limiar. É o que
  -- distingue "a base não tem isso" (top_score baixo) de "a base tem e o limiar
  -- cortou" (top_score logo abaixo do threshold).
  top_score numeric,
  -- O limiar vigente na busca. Guardado junto porque ele é configurável por
  -- agente: comparar `top_score` com o limiar de HOJE mentiria sobre buscas de
  -- ontem.
  threshold numeric not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_knowledge_searches_org_created
  on knowledge_searches (organization_id, created_at desc);

alter table knowledge_searches enable row level security;

drop policy if exists tenant_isolation_knowledge_searches_all on knowledge_searches;
create policy tenant_isolation_knowledge_searches_all on knowledge_searches
  for all
  using (organization_id in (select fn_user_org_ids()))
  with check (organization_id in (select fn_user_org_ids()));
```

- [ ] **Step 2: Mirror the baseline**

Add at the **end** of `supabase/baseline.sql`, after the 0085 block, the same SQL from Step 1 preceded by the label:

```sql
-- ---- knowledge_searches: telemetria de busca de conhecimento (migration 0086) ----
```

Copy the body from Step 1 **entirely and without change** — it is already idempotent (`create table if not exists`, `create index if not exists`, `drop policy if exists` + `create policy`), so the `update.sh` of an existing clone reapplies without error.

- [ ] **Step 3: Register with MANIFEST**

Add the line to the "Applied" table of `supabase/migrations/MANIFEST.md`, maintaining the ordering by timestamp:

```
| 20260727000000 | 0086_knowledge_searches | Telemetria de busca de conhecimento (hits, top_score, threshold) — leitor é o Painel de Evolução da Fase 4. Sem PII. |
```

- [ ] **Step 4: Apply to the bank and prove idempotency**

```bash
supabase db query --linked --file supabase/migrations/20260727000000_0086_knowledge_searches.sql
supabase db query --linked --file supabase/migrations/20260727000000_0086_knowledge_searches.sql
```

Esperado: both rounds end without error (the second proves idempotence). Then confirm the table and policy:

```bash
supabase db query --linked --query "select count(*) from knowledge_searches; select polname from pg_policies where tablename='knowledge_searches';"
```

Esperado: `0` linhas e a policy `tenant_isolation_knowledge_searches_all` listada.

- [ ] **Step 5: Sowing in isolation test**

In `tests/db/rls-isolation.test.ts`, next to where `ai_router_decisions` is seeded, add the `knowledge_searches` seeding for the two test orgs:

```ts
await seed(`insert into knowledge_searches (organization_id, hits, top_score, threshold)
            values ($1, 1, 0.81, 0.72)`, [orgA]);
await seed(`insert into knowledge_searches (organization_id, hits, top_score, threshold)
            values ($1, 0, 0.55, 0.72)`, [orgB]);
```

Rode: `npm run test:db`
Esperado: PASS — reading as org A returns 1 row from `knowledge_searches` and 0 from org B.

> If Docker is not available to `test:db`, prove the RLS manually against the dev bank **within a transaction with ROLLBACK**, as Task 1 of Phase 3 did, and record in the report that the automated gate was pending.

- [ ] **Step 6: Regenerate the types**

```bash
supabase gen types typescript --linked > /tmp/types-novo.ts
```

Reduce the result to the **diff of 0086 just** before writing to `lib/database.types.ts` — the dev database is shared and brings tables from other branches (a trap that already bit in Phases 1, 2 and 3).

> **Mandatory exception at this stage:** ALSO include the column `crm_stages.agent_stage_hint`. It exists in the database and `baseline.sql` since migration 0084 (it came from main in the merge), but **is absent from `lib/database.types.ts`** precisely because the previous phases reduced the types to the diff itself. Without it, Task 5 won't compile when selecting the pipeline mapping — and the implementer will waste a round looking for an error that isn't his. Confirm with `grep -n agent_stage_hint lib/database.types.ts` before closing the task: it must appear.

Rode: `npm run typecheck`
Esperado: 0 erros.

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20260727000000_0086_knowledge_searches.sql supabase/baseline.sql supabase/migrations/MANIFEST.md tests/db/rls-isolation.test.ts lib/database.types.ts
git commit -m "feat(harness-f4): telemetria de busca de conhecimento (migration 0086)"
```

---

### Task 2: `searchKnowledge` passa a registrar a busca

**Why it exists:** the Task 1 table is born empty if no one writes to it. This is the only writer.

**Files:**
- Modify: `lib/agent-engine/agent/search-knowledge.ts`
- Test: `lib/agent-engine/agent/search-knowledge.test.ts`

**Interfaces:**
- Consumes: table `knowledge_searches` (Task 1).
- Produces: `searchKnowledge(pool, args, deps?)` keeps the same **return** (`{ ok: true; results: KnowledgeHit[] } | { ok: false; error }`) and the same result set. `args` gets **an optional field** `jobId?: string | null` (telemetry only) — all callers today remain valid without change.

**The central problem of this task, and it is not obvious:** the threshold cut happens **within the RPC**, not TypeScript. `retrieve_top_k_chunks` is:

```sql
where c.organization_id = p_organization_id
  and c.kb_version_id   = p_kb_version_id
  and (1 - (c.embedding <=> p_embedding)) >= p_threshold
order by c.embedding <=> p_embedding asc
limit greatest(p_k, 0);
```

So **there are no "raw lines before the filter"** in today's code: a search that doesn't pass the threshold returns an empty array, and the `top_score` — the reason the Task 1 table exists — is information that never reached Node.

**The output (and why it is safe):** call RPC with the actual cosine similarity floor (`-1`) and apply the threshold at TypeScript. The set returned to the caller is **probably identical** to today's:

- If **K or more** chunks are above the threshold, the global best K are all already above it — both paths return the same K.
- If **less than K** are above, both return exactly those.

The `order by` is by distance and the `limit` comes after the `where`, so there is no case where the internal cutoff changes the selection. Just one RPC call, without extra consultation, and `top_score` is free.

- [ ] **Step 1: Write the test that fails**

Em `lib/agent-engine/agent/search-knowledge.test.ts`, acrescente:

```ts
it('devolve ao chamador SÓ o que passa do limiar, mesmo pedindo tudo ao banco', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('retrieve_top_k_chunks')) {
        return {
          rows: [
            { chunk_id: 'c1', knowledge_source_id: null, content: 'passa', similarity: 0.91, metadata: null },
            { chunk_id: 'c2', knowledge_source_id: null, content: 'nao passa', similarity: 0.70, metadata: null },
          ],
        };
      }
      return { rows: [] };
    },
  };

  const r = await searchKnowledge(
    pool as never,
    { organizationId: 'org-1', kbVersionId: 'kb-1', query: 'oi', topK: 5, threshold: 0.72 },
    { embed: async () => ({ embedding: [0.1, 0.2] }) } as never,
  );

  expect(r.ok).toBe(true);
  // O contrato com o modelo não muda: 0.70 continua fora.
  expect(r.ok && r.results.map((h) => h.chunk_id)).toEqual(['c1']);
});

it('registra a busca com o top_score REAL, mesmo quando nada passa do limiar', async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes('retrieve_top_k_chunks')) {
        return {
          rows: [
            { chunk_id: 'c1', knowledge_source_id: null, content: 'quase', similarity: 0.703, metadata: null },
          ],
        };
      }
      return { rows: [] };
    },
  };

  await searchKnowledge(
    pool as never,
    { organizationId: 'org-1', kbVersionId: 'kb-1', query: 'entregam sábado?', topK: 5, threshold: 0.72 },
    { embed: async () => ({ embedding: [0.1, 0.2] }) } as never,
  );

  const registro = queries.find((q) => q.sql.includes('knowledge_searches'));
  expect(registro, 'a busca não foi registrada').toBeDefined();
  expect(registro!.params[0]).toBe('org-1');
  // Este é o teste que sustenta a tabela inteira: 0 hits E 0.703 de melhor
  // candidato. Se o top_score vier null aqui, o painel não consegue distinguir
  // "a base não tem" de "o limiar cortou" — e a Task 1 vira peso morto.
  expect(registro!.params).toContain(0.703);
  expect(registro!.params).toContain(0.72);
});

it('o RPC é chamado com o piso da similaridade, não com o limiar do agente', async () => {
  let paramsRpc: unknown[] = [];
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('retrieve_top_k_chunks')) paramsRpc = params;
      return { rows: [] };
    },
  };

  await searchKnowledge(
    pool as never,
    { organizationId: 'org-1', kbVersionId: 'kb-1', query: 'oi', topK: 5, threshold: 0.72 },
    { embed: async () => ({ embedding: [0.1] }) } as never,
  );

  expect(paramsRpc[4]).toBe(-1);
});

it('falha ao registrar NUNCA derruba a busca', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('knowledge_searches')) throw new Error('tabela não existe');
      return {
        rows: [{ chunk_id: 'c1', knowledge_source_id: null, content: 'texto', similarity: 0.9, metadata: null }],
      };
    },
  };

  const r = await searchKnowledge(
    pool as never,
    { organizationId: 'org-1', kbVersionId: 'kb-1', query: 'oi', topK: 5, threshold: 0.72 },
    { embed: async () => ({ embedding: [0.1] }) } as never,
  );

  expect(r.ok).toBe(true);
  expect(r.ok && r.results).toHaveLength(1);
});
```

- [ ] **Step 2: Run and watch fail**

Run: `npx vitest run lib/agent-engine/agent/search-knowledge.test.ts`
Expected: FAIL — "search was not registered" and RPC receiving `0.72` instead of `-1`.

- [ ] **Step 3: Implementar**

Replace the body of `try` with `lib/agent-engine/agent/search-knowledge.ts` (public signature **does not change** — parameter remains `args`, return remains `{ ok: true; results }`):

```ts
/** Piso real da similaridade de cosseno — `1 - distância`, com distância em [0,2]. */
const PISO_SIMILARIDADE = -1;

export async function searchKnowledge(
  pool: pg.Pool,
  args: {
    organizationId: string;
    kbVersionId: string;
    query: string;
    topK: number;
    threshold: number;
    /** Só para telemetria — opcional, os chamadores de hoje seguem válidos. */
    jobId?: string | null;
  },
  deps?: { embed?: typeof embedText },
): Promise<SearchKnowledgeResult> {
  const embed = deps?.embed ?? embedText;
  try {
    const { embedding } = await embed(args.query, { organizationId: args.organizationId });
    const vec = `[${embedding.join(',')}]`;

    // Pedimos ao banco SEM limiar (piso da similaridade) e cortamos aqui. O
    // conjunto entregue ao modelo é idêntico ao de antes — `order by` é por
    // distância e o `limit` vem depois do `where`, então os K melhores globais
    // já são os K melhores acima do limiar sempre que existirem K deles.
    //
    // O que ganhamos é o `top_score`: a similaridade do melhor candidato mesmo
    // quando ela não passa. Sem isso, "a base não tem essa informação" e "a base
    // tem e o corte está apertado demais" são indistinguíveis — e são problemas
    // com consertos opostos.
    const { rows } = await pool.query<KnowledgeHit>(
      `select chunk_id, knowledge_source_id, content, similarity, metadata
       from retrieve_top_k_chunks($1, $2, $3::vector, $4, $5)`,
      [args.organizationId, args.kbVersionId, vec, args.topK, PISO_SIMILARIDADE],
    );

    const results = rows.filter((r) => r.similarity >= args.threshold);
    const topScore = rows.length > 0 ? rows[0]!.similarity : null;

    // Fire-and-forget: perder telemetria é infinitamente melhor que perder a
    // resposta ao cliente.
    try {
      await pool.query(
        `insert into knowledge_searches
           (organization_id, job_id, kb_version_id, hits, top_score, threshold)
         values ($1, $2, $3, $4, $5, $6)`,
        [args.organizationId, args.jobId ?? null, args.kbVersionId, results.length, topScore, args.threshold],
      );
    } catch {
      // Silencioso de propósito: o `catch` externo transformaria isto em
      // `knowledge_unavailable` e o modelo diria ao cliente que a base caiu —
      // por causa de uma linha de telemetria.
    }

    return { ok: true, results };
  } catch {
    return {
      ok: false,
      error: {
        code: 'knowledge_unavailable',
        message: 'a base de conhecimento está indisponível agora — responda com o que você já sabe e não invente fatos.',
      },
    };
  }
}
```

> **Be careful with the internal `catch`:** it needs to involve **only** the insert. If the telemetry failure escapes to the external `catch`, the model receives `knowledge_unavailable` and responds to the client that the base is down — because of a telemetry line that no one misses. The fourth test in Step 1 is exactly this guard.

- [ ] **Step 4: Run and watch**

Run: `npx vitest run lib/agent-engine/agent/search-knowledge.test.ts`
Expected: PASS (all, including pre-existing tests from the file).

- [ ] **Step 5: Run the engine suite**

Run: `npx vitest run lib/agent-engine`
Expected: PASS — no pre-existing test engine changes color.

- [ ] **Step 6: Commit**

```bash
git add lib/agent-engine/agent/search-knowledge.ts lib/agent-engine/agent/search-knowledge.test.ts
git commit -m "feat(harness-f4): searchKnowledge registra hits/top_score/threshold"
```

---

### Task 3: Connect the pipeline bridge (the stub becomes the real implementation)

**Why it exists:** `lib/agent-engine/edge/crm/move-lead-stage.ts::mirrorLeadStageToCrm` is called on the turn **exactly** where the agent advances stage (`inbound-turn.ts:1199`), but the body is a stub that always returns `not_configured` — no cards move. The implementation that works exists and has been probed against the real bank: `lib/leads/agent-stage-sync.ts::sincronizaEstagioDoAgente`, which translates the agent step to the tenant stage via `crm_stages.agent_stage_hint` (migration 0084). The two were built by different epics. This task introduces them.

**This does NOT create a second resolver.** `agent-stage-sync.ts` itself warns in the header that a second resolver of "which business of this contact" would be "the disease of this delivery created on purpose". Here the stub **delegates** — there is still only one implementation.

**Files:**
- Modify: `lib/agent-engine/edge/crm/move-lead-stage.ts`
- Test: `lib/agent-engine/edge/crm/move-lead-stage.test.ts` (create if doesn't exist)

**Interfaces:**
- Consumes: `sincronizaEstagioDoAgente(admin: SupabaseClient, input: { organizationId: string; contactId: string; passo: string }): Promise<ResultadoDaSincronizacao>` of `@/lib/leads/agent-stage-sync`, where `ResultadoDaSincronizacao = { moveu: boolean; motivo: "movido" | "sem_mapeamento" | "ja_esta_la" | "sem_negocio" | "ambiguo"; leadId?: string; stageName?: string }`.
- Produces: `mirrorLeadStageToCrm` keeps **exactly** today's `MirrorResult` signature and type — no call sites change.

**Result mapping (decided, do not deduce):**

| `motivo` | `MirrorResult` | Why |
|---|---|---|
| `movido` | `{ ok: true }` | o card andou |
| `ja_esta_la` | `{ ok: true }` | nothing to do is not failure |
| `sem_mapeamento` | `{ ok: false, reason: 'not_configured', detail: … }` | tenant did not declare destination — it's configuration, not incident |
| `sem_negocio` | `{ ok: false, reason: 'not_configured', detail: … }` | contact without open business is legitimate status |
| `ambiguo` | `{ ok: false, reason: 'not_configured', detail: … }` | two open businesses: moving the wrong one is worse than not moving |

All non-moves fall into `not_configured` **on purpose**: the caller already treats this value as warn-only, without creating an inbox item. Any other `reason` would cause the shift to open an inconsistency alert for a state that is normal — noise that would train the user to ignore the inbox.

- [ ] **Step 1: Write the test that fails**

Crie `lib/agent-engine/edge/crm/move-lead-stage.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';

import { mirrorLeadStageToCrm } from './move-lead-stage';

const cfg = { supabase: {} as never };
const db = {} as never;

describe('mirrorLeadStageToCrm', () => {
  it('move o card quando o pipeline declara destino para o passo', async () => {
    const sync = vi.fn().mockResolvedValue({
      moveu: true, motivo: 'movido', leadId: 'lead-1', stageName: 'Negociação',
    });

    const r = await mirrorLeadStageToCrm(
      db, cfg as never,
      { tenantId: 'org-1', leadId: 'contato-1', toStage: 'negotiating' },
      { sync },
    );

    expect(r).toEqual({ ok: true });
    // O `leadId` do engine É o contact_id do CRM — trocar isso move o card errado.
    expect(sync).toHaveBeenCalledWith(cfg.supabase, {
      organizationId: 'org-1', contactId: 'contato-1', passo: 'negotiating',
    });
  });

  it('estágio já ocupado é sucesso, não falha', async () => {
    const sync = vi.fn().mockResolvedValue({ moveu: false, motivo: 'ja_esta_la' });
    const r = await mirrorLeadStageToCrm(
      db, cfg as never, { tenantId: 'o', leadId: 'c', toStage: 'won' }, { sync },
    );
    expect(r).toEqual({ ok: true });
  });

  it.each(['sem_mapeamento', 'sem_negocio', 'ambiguo'])(
    'motivo %s vira not_configured (warn-only, sem item de inbox)',
    async (motivo) => {
      const sync = vi.fn().mockResolvedValue({ moveu: false, motivo });
      const r = await mirrorLeadStageToCrm(
        db, cfg as never, { tenantId: 'o', leadId: 'c', toStage: 'qualified' }, { sync },
      );
      expect(r.ok).toBe(false);
      expect(r).toMatchObject({ reason: 'not_configured' });
    },
  );

  it('erro da sincronização vira crm_error e NUNCA lança', async () => {
    const sync = vi.fn().mockRejectedValue(new Error('supabase fora'));
    const r = await mirrorLeadStageToCrm(
      db, cfg as never, { tenantId: 'o', leadId: 'c', toStage: 'won' }, { sync },
    );
    expect(r).toMatchObject({ ok: false, reason: 'crm_error' });
  });
});
```

- [ ] **Step 2: Run and watch fail**

Run: `npx vitest run lib/agent-engine/edge/crm/move-lead-stage.test.ts`
Expected: FAIL — the stub returns `not_configured` on the first test, which expects `{ ok: true }`.

- [ ] **Step 3: Implementar**

Replace the body of `lib/agent-engine/edge/crm/move-lead-stage.ts` (preserve the file's documentation header, updating it to say that the mirror is **on**):

```ts
import type { SupabaseClient } from '@supabase/supabase-js';

import { sincronizaEstagioDoAgente } from '@/lib/leads/agent-stage-sync';
import type { Queryable } from '../../queue/queue';
import type { CrmEdgeConfig } from './mcp-client';
import type { LeadStage } from '../../agent/lead-state';

export type MirrorResult =
  | { ok: true }
  | { ok: false; reason: 'not_configured' | 'crm_error' | 'crm_unavailable'; detail: string };

/** Injetável só para teste — em produção é sempre a implementação real. */
interface Deps {
  sync?: typeof sincronizaEstagioDoAgente;
}

export async function mirrorLeadStageToCrm(
  _db: Queryable,
  cfg: CrmEdgeConfig,
  input: { tenantId: string; leadId: string; toStage: LeadStage; reason?: string },
  deps: Deps = {},
): Promise<MirrorResult> {
  const sync = deps.sync ?? sincronizaEstagioDoAgente;
  try {
    // `input.leadId` é o contact_id do CRM: o funil do agente é por CONTATO
    // (lead_state.contact_id) e quem resolve "qual negócio deste contato" é o
    // `resolveActiveLeadForContact` lá dentro — não aqui.
    const r = await sync(cfg.supabase as SupabaseClient, {
      organizationId: input.tenantId,
      contactId: input.leadId,
      passo: input.toStage,
    });

    if (r.moveu || r.motivo === 'ja_esta_la') return { ok: true };

    // Os três não-movimentos são estados LEGÍTIMOS do produto, e por isso todos
    // caem em `not_configured`: o chamador trata esse valor como warn-only, sem
    // abrir item de inbox. Marcá-los como erro treinaria o usuário a ignorar o
    // inbox — o preço de um alerta que quase sempre não é incidente.
    const detalhe: Record<string, string> = {
      sem_mapeamento: `nenhum estágio do pipeline declara agent_stage_hint = "${input.toStage}"`,
      sem_negocio: 'o contato não tem negócio aberto para mover',
      ambiguo: 'o contato tem mais de um negócio aberto — nenhum foi movido',
    };
    return { ok: false, reason: 'not_configured', detail: detalhe[r.motivo] ?? r.motivo };
  } catch (err) {
    return {
      ok: false,
      reason: 'crm_error',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}
```

- [ ] **Step 4: Run and watch**

Run: `npx vitest run lib/agent-engine/edge/crm/move-lead-stage.test.ts`
Expected: PASS — 6 tests.

- [ ] **Step 5: Run the engine suite and typecheck**

Run: `npx vitest run lib/agent-engine && npm run typecheck`
Expected: PASS and 0 type errors.

> Specifically check that no test that depended on the stub always returning `not_configured` changed color. If someone had this built-in expectation, they were fixing the **defect**, not the contract — fix it for the new behavior and say so in the report.

- [ ] **Step 6: Real evidence against the bank (the probe that already exists)**

The repo already has the probe that proves this end-to-end path in two niches:

```bash
npx tsx tests/sonda-agente-move-card.ts
```

Expected: the output shows the card moving through the tenant pipeline in both niches (different stage names, same agent step).

- [ ] **Step 7: Commit**

```bash
git add lib/agent-engine/edge/crm/move-lead-stage.ts lib/agent-engine/edge/crm/move-lead-stage.test.ts
git commit -m "feat(harness-f4): o espelho de funil deixa de ser stub e move o card do tenant"
```

---

### Task 4: Agregador puro `lib/ai/evolution/aggregate.ts`

**Why it exists:** the route is stupid and testable — all the panel's reasoning lives in a function without side effects, in the same mold as `lib/ai/usage/aggregate.ts`.

**Files:**
- Create: `lib/ai/evolution/aggregate.ts`
- Test: `lib/ai/evolution/aggregate.test.ts`

**Interfaces:**
- Consumes: `toUtcDay(d: Date): string` and `daysBetween(from: Date, to: Date): string[]` of `@/lib/ai/usage/aggregate` (already exported — **do not redeploy**); `LEAD_STAGES` of `@/lib/agent-engine/agent/lead-state` (tuple `['new','contacted','qualifying','qualified','negotiating','won','lost']`).
- Produces: `aggregateEvolution(input: EvolutionInput): EvolutionPayload` — consumed by Task 5 and Task 6.

- [ ] **Step 1: Write the test that fails**

Crie `lib/ai/evolution/aggregate.test.ts`:

```ts
import { describe, expect, it } from 'vitest';

import { aggregateEvolution, type EvolutionInput } from './aggregate';

const range = { from: new Date('2026-07-01T00:00:00Z'), to: new Date('2026-07-03T00:00:00Z') };

function base(): EvolutionInput {
  return {
    range,
    memoryEntries: [],
    proposalsApplied: [],
    skillInstalls: [],
    skillActivations: [],
    routerDecisions: [],
    knowledgeSearches: [],
    stageTransitions: [],
    costCents: 0,
    inboundCount: 0,
    handoffCount: 0,
    pipelines: [],
  };
}

describe('aggregateEvolution', () => {
  it('monta a linha do tempo de aprendizado ordenada do mais recente para o mais antigo', () => {
    const p = aggregateEvolution({
      ...base(),
      memoryEntries: [{ created_at: '2026-07-01T10:00:00Z', title: 'Nunca prometer prazo' }],
      proposalsApplied: [{ applied_at: '2026-07-03T09:00:00Z', type: 'playbook_bullet', content: 'Confirmar por escrito' }],
      skillInstalls: [{ updated_at: '2026-07-02T08:00:00Z', name: 'objecao-preco' }],
    });

    expect(p.learned.memory_entries).toBe(1);
    expect(p.learned.proposals_applied).toBe(1);
    expect(p.learned.skills_installed).toBe(1);
    expect(p.learned.timeline.map((t) => t.kind)).toEqual(['proposal', 'skill', 'memory']);
    expect(p.learned.timeline[0]!.day).toBe('2026-07-03');
  });

  it('série diária cobre TODOS os dias do intervalo, inclusive os vazios', () => {
    const p = aggregateEvolution({
      ...base(),
      skillActivations: [{ created_at: '2026-07-02T12:00:00Z', skill_name: 'agendamento' }],
    });

    // Dia sem atividade tem que valer 0, não sumir: buraco no gráfico vira
    // "acabou o dado", zero vira "não aconteceu".
    expect(p.activity.series.skill_activations).toEqual([
      { day: '2026-07-01', value: 0 },
      { day: '2026-07-02', value: 1 },
      { day: '2026-07-03', value: 0 },
    ]);
    expect(p.activity.by_skill).toEqual({ agendamento: 1 });
  });

  it('conta como "quase acertou" só a busca sem hit cujo melhor candidato ficou ABAIXO do limiar', () => {
    const p = aggregateEvolution({
      ...base(),
      knowledgeSearches: [
        { created_at: '2026-07-01T10:00:00Z', hits: 0, top_score: 0.703, threshold: 0.72 }, // quase
        { created_at: '2026-07-01T11:00:00Z', hits: 0, top_score: 0.12, threshold: 0.72 },  // a base não tem
        { created_at: '2026-07-01T12:00:00Z', hits: 3, top_score: 0.91, threshold: 0.72 },  // achou
        { created_at: '2026-07-01T13:00:00Z', hits: 0, top_score: null, threshold: 0.72 },  // base vazia
      ],
    });

    expect(p.gaps.knowledge_near_misses).toBe(1);
    expect(p.gaps.knowledge_empty).toBe(3);
  });

  it('conta certo mesmo quando o driver entrega numeric como STRING', () => {
    // Este teste não é paranoia: a prova real da Task 2 mediu `top_score` voltando
    // como '0.910667' — `numeric` não tem parser default no node-postgres. Sem
    // coerção, a comparação vira string×string, não lança, e acerta metade dos
    // casos por acidente. Os tipos declarados são `number`, então o TypeScript
    // não protege: é o defeito que passa no verde.
    const p = aggregateEvolution({
      ...base(),
      knowledgeSearches: [
        // '0.703' está a 0.017 do limiar => quase acertou.
        { created_at: '2026-07-01T10:00:00Z', hits: 0, top_score: '0.703' as never, threshold: '0.72' as never },
        // '0.12' está longe => a base não tem.
        { created_at: '2026-07-01T11:00:00Z', hits: 0, top_score: '0.12' as never, threshold: '0.72' as never },
      ],
    });

    expect(p.gaps.knowledge_near_misses).toBe(1);
    expect(p.gaps.knowledge_empty).toBe(2);
  });

  it('aponta os passos do agente que nenhum estágio do pipeline recebe', () => {
    const p = aggregateEvolution({
      ...base(),
      pipelines: [
        { name: 'Vendas', hints: ['new', 'contacted', 'won', 'lost'] },
        { name: 'Pós-venda', hints: ['new', 'contacted', 'qualifying', 'qualified', 'negotiating', 'won', 'lost'] },
      ],
    });

    // Vendas não recebe qualifying/qualified/negotiating — o agente vai querer
    // avançar e o card vai ficar parado sem ninguém saber por quê.
    expect(p.gaps.unmapped_agent_steps).toEqual([
      { pipeline_name: 'Vendas', steps: ['qualifying', 'qualified', 'negotiating'] },
    ]);
  });

  it('taxa de handoff é sobre conversas recebidas, e 0 recebidas não vira divisão por zero', () => {
    const cheio = aggregateEvolution({ ...base(), inboundCount: 200, handoffCount: 20 });
    expect(cheio.outcome.handoff_rate).toBeCloseTo(0.1);

    const vazio = aggregateEvolution({ ...base(), inboundCount: 0, handoffCount: 0 });
    expect(vazio.outcome.handoff_rate).toBe(0);
  });

  it('conta ganhos e perdas pelas transições terminais do funil do agente', () => {
    const p = aggregateEvolution({
      ...base(),
      stageTransitions: [
        { created_at: '2026-07-01T10:00:00Z', to_stage: 'won' },
        { created_at: '2026-07-02T10:00:00Z', to_stage: 'won' },
        { created_at: '2026-07-02T11:00:00Z', to_stage: 'lost' },
        { created_at: '2026-07-02T12:00:00Z', to_stage: 'qualifying' },
      ],
    });

    expect(p.outcome.won).toBe(2);
    expect(p.outcome.lost).toBe(1);
    expect(p.outcome.stage_transitions).toBe(4);
  });

  it('roteamento sem match entra nas lacunas, não na atividade normal', () => {
    const p = aggregateEvolution({
      ...base(),
      routerDecisions: [
        { created_at: '2026-07-01T10:00:00Z', outcome: 'classified', intent_name: 'agendamento' },
        { created_at: '2026-07-01T11:00:00Z', outcome: 'no_match', intent_name: null },
        { created_at: '2026-07-01T12:00:00Z', outcome: 'classifier_failed', intent_name: null },
      ],
    });

    expect(p.activity.by_intent).toEqual({ agendamento: 1 });
    expect(p.gaps.router_no_match).toBe(1);
    expect(p.gaps.router_failed).toBe(1);
  });
});
```

- [ ] **Step 2: Run and watch fail**

Run: `npx vitest run lib/ai/evolution/aggregate.test.ts`
Expected: FAIL — "Cannot find module './aggregate'".

- [ ] **Step 3: Implementar o agregador**

Crie `lib/ai/evolution/aggregate.ts`:

```ts
/**
 * Agregador puro do Painel de Evolução (Fase 4 do épico do Harness).
 *
 * Recebe linhas cruas das seis fontes que as fases 0-3 depositaram e devolve o
 * payload que a tela consome. Sem efeito colateral, sem acesso a banco — a
 * rota busca, isto raciocina, e o teste não precisa de Postgres.
 *
 * A doutrina do sistema vivo pede que TODO número leve a uma ação. Por isso o
 * payload separa `activity` (o que aconteceu) de `gaps` (o que está travando):
 * o segundo bloco é o que o dono do negócio pode ir consertar hoje.
 */
import { daysBetween, toUtcDay } from '@/lib/ai/usage/aggregate';
import { LEAD_STAGES } from '@/lib/agent-engine/agent/lead-state';

export interface EvolutionInput {
  range: { from: Date; to: Date };
  memoryEntries: Array<{ created_at: string; title: string }>;
  proposalsApplied: Array<{ applied_at: string; type: string; content: string }>;
  /**
   * `skill_pointers` NÃO tem `created_at` — só `updated_at`, e ele é exatamente o
   * momento em que o ponteiro se moveu, isto é, quando a skill foi instalada ou
   * atualizada. É o que a spec chama de "skills instaladas/atualizadas".
   */
  skillInstalls: Array<{ updated_at: string; name: string }>;
  skillActivations: Array<{ created_at: string; skill_name: string }>;
  routerDecisions: Array<{ created_at: string; outcome: string; intent_name: string | null }>;
  knowledgeSearches: Array<{
    created_at: string;
    hits: number;
    top_score: number | null;
    threshold: number;
  }>;
  stageTransitions: Array<{ created_at: string; to_stage: string }>;
  costCents: number;
  inboundCount: number;
  handoffCount: number;
  pipelines: Array<{ name: string; hints: Array<string | null> }>;
}

export interface TimelineItem {
  day: string;
  kind: 'memory' | 'proposal' | 'skill';
  title: string;
}

export interface EvolutionPayload {
  range: { from: string; to: string };
  learned: {
    memory_entries: number;
    proposals_applied: number;
    skills_installed: number;
    timeline: TimelineItem[];
  };
  activity: {
    series: {
      skill_activations: Array<{ day: string; value: number }>;
      router_decisions: Array<{ day: string; value: number }>;
      knowledge_searches: Array<{ day: string; value: number }>;
    };
    by_skill: Record<string, number>;
    by_intent: Record<string, number>;
  };
  outcome: {
    stage_transitions: number;
    won: number;
    lost: number;
    handoff_rate: number;
    cost_cents: number;
  };
  gaps: {
    unmapped_agent_steps: Array<{ pipeline_name: string; steps: string[] }>;
    knowledge_near_misses: number;
    knowledge_empty: number;
    router_no_match: number;
    router_failed: number;
  };
}

/** Série diária densa: dia sem evento vale 0, nunca some do eixo. */
function serie(days: string[], rows: Array<{ created_at: string }>): Array<{ day: string; value: number }> {
  const contagem = new Map<string, number>();
  for (const r of rows) {
    const d = r.created_at.slice(0, 10);
    contagem.set(d, (contagem.get(d) ?? 0) + 1);
  }
  return days.map((day) => ({ day, value: contagem.get(day) ?? 0 }));
}

function contaPor<T>(rows: T[], chave: (r: T) => string | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const k = chave(r);
    if (k === null) continue;
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

export function aggregateEvolution(input: EvolutionInput): EvolutionPayload {
  const days = daysBetween(input.range.from, input.range.to);

  const timeline: TimelineItem[] = [
    ...input.memoryEntries.map((m) => ({
      day: m.created_at.slice(0, 10),
      kind: 'memory' as const,
      title: m.title,
    })),
    ...input.proposalsApplied.map((p) => ({
      day: p.applied_at.slice(0, 10),
      kind: 'proposal' as const,
      title: p.content.slice(0, 120),
    })),
    ...input.skillInstalls.map((s) => ({
      day: s.updated_at.slice(0, 10),
      kind: 'skill' as const,
      title: s.name,
    })),
  ].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));

  // "Quase acertou" é a busca que NÃO trouxe nada e cujo melhor candidato ficou
  // logo abaixo do limiar. É o sinal que separa "a base não tem isso" de "a base
  // tem e o corte está apertado demais" — dois problemas com consertos opostos.
  const PERTO = 0.1;
  let nearMisses = 0;
  let empty = 0;
  for (const k of input.knowledgeSearches) {
    if (k.hits > 0) continue;
    empty += 1;
    // ⚠️ COERÇÃO OBRIGATÓRIA. `top_score` e `threshold` são `numeric` no Postgres,
    // e `numeric` não tem parser default no node-postgres — chega como STRING
    // ('0.910667'). A comparação string×string não lança e não erra sempre:
    // `'0.144' >= '0.62'` dá false pelo motivo errado, e `'0.9' >= '0.72'` dá
    // true também pelo motivo errado. O tipo declarado aqui é `number`, então o
    // TypeScript não pega — é o pior formato de defeito, o que acerta por acaso.
    // Medido na prova real da Task 2, contra o banco.
    const nota = k.top_score === null ? null : Number(k.top_score);
    const limiar = Number(k.threshold);
    if (nota !== null && Number.isFinite(nota) && nota >= limiar - PERTO) nearMisses += 1;
  }

  const unmapped = input.pipelines
    .map((p) => {
      const declarados = new Set(p.hints.filter((h): h is string => h !== null));
      return {
        pipeline_name: p.name,
        steps: LEAD_STAGES.filter((s) => !declarados.has(s)),
      };
    })
    .filter((p) => p.steps.length > 0)
    .map((p) => ({ pipeline_name: p.pipeline_name, steps: [...p.steps] }));

  return {
    range: { from: toUtcDay(input.range.from), to: toUtcDay(input.range.to) },
    learned: {
      memory_entries: input.memoryEntries.length,
      proposals_applied: input.proposalsApplied.length,
      skills_installed: input.skillInstalls.length,
      timeline,
    },
    activity: {
      series: {
        skill_activations: serie(days, input.skillActivations),
        router_decisions: serie(days, input.routerDecisions),
        knowledge_searches: serie(days, input.knowledgeSearches),
      },
      by_skill: contaPor(input.skillActivations, (r) => r.skill_name),
      by_intent: contaPor(
        input.routerDecisions.filter((r) => r.outcome === 'classified' || r.outcome === 'sticky' || r.outcome === 'reclassified'),
        (r) => r.intent_name,
      ),
    },
    outcome: {
      stage_transitions: input.stageTransitions.length,
      won: input.stageTransitions.filter((t) => t.to_stage === 'won').length,
      lost: input.stageTransitions.filter((t) => t.to_stage === 'lost').length,
      handoff_rate: input.inboundCount > 0 ? input.handoffCount / input.inboundCount : 0,
      cost_cents: input.costCents,
    },
    gaps: {
      unmapped_agent_steps: unmapped,
      knowledge_near_misses: nearMisses,
      knowledge_empty: empty,
      router_no_match: input.routerDecisions.filter((r) => r.outcome === 'no_match').length,
      router_failed: input.routerDecisions.filter((r) => r.outcome === 'classifier_failed').length,
    },
  };
}
```

- [ ] **Step 4: Run and watch**

Run: `npx vitest run lib/ai/evolution/aggregate.test.ts`
Expected: PASS — 7 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/ai/evolution/aggregate.ts lib/ai/evolution/aggregate.test.ts
git commit -m "feat(harness-f4): agregador puro do painel de evolucao"
```

---

### Task 5: API `GET /api/v1/ai/evolution`

**Files:**
- Create: `app/api/v1/ai/evolution/route.ts`
- Test: `app/api/v1/ai/evolution/route.test.ts`

**Interfaces:**
- Consumes: `aggregateEvolution(input: EvolutionInput): EvolutionPayload` (Task 4); `ok`/`fail` de `@/lib/api/wrappers`; `requireRole` de `@/lib/auth/require-role`; `createClient` de `@/lib/supabase/server`.
- Produces: `GET /api/v1/ai/evolution?from=YYYY-MM-DD&to=YYYY-MM-DD` → `{ data: EvolutionPayload }`, consumida pela Task 6.

- [ ] **Step 1: Write the test that fails**

Crie `app/api/v1/ai/evolution/route.test.ts`:

```ts
import { describe, expect, it, vi, beforeEach } from 'vitest';

const requireRole = vi.fn();
vi.mock('@/lib/auth/require-role', () => ({ requireRole: (...a: unknown[]) => requireRole(...a) }));

const from = vi.fn();
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from }) }));

import { GET } from './route';
import { NextRequest } from 'next/server';

function req(qs = ''): NextRequest {
  return new NextRequest(`http://localhost:3000/api/v1/ai/evolution${qs}`);
}

/** Encadeamento do query builder do Supabase: tudo devolve `this`, o await resolve. */
function tabela(rows: unknown[]) {
  const b: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'not', 'gte', 'lte', 'order', 'limit', 'in']) {
    b[m] = () => b;
  }
  b.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
  return b;
}

beforeEach(() => {
  requireRole.mockReset();
  from.mockReset();
  requireRole.mockResolvedValue({ ok: true, org: { orgId: 'org-1' } });
  from.mockImplementation(() => tabela([]));
});

describe('GET /api/v1/ai/evolution', () => {
  it('recusa quem não é manager', async () => {
    requireRole.mockResolvedValue({ ok: false, response: new Response('nao', { status: 403 }) });
    const r = await GET(req());
    expect(r.status).toBe(403);
  });

  it('recusa intervalo malformado com 422', async () => {
    const r = await GET(req('?from=ontem'));
    expect(r.status).toBe(422);
  });

  it('devolve o payload agregado sem double-nest', async () => {
    const r = await GET(req('?from=2026-07-01&to=2026-07-03'));
    expect(r.status).toBe(200);
    const body = await r.json();
    // `ok()` já envelopa em { data } — um `data.data` aqui é o bug de double-nest.
    expect(body.data.range).toEqual({ from: '2026-07-01', to: '2026-07-03' });
    expect(body.data.data).toBeUndefined();
    expect(body.data.gaps).toBeDefined();
  });

  it('toda consulta filtra a organização do JWT', async () => {
    const eqs: Array<[string, unknown]> = [];
    from.mockImplementation(() => {
      const b: Record<string, unknown> = {};
      for (const m of ['select', 'not', 'gte', 'lte', 'order', 'limit', 'in']) b[m] = () => b;
      b.eq = (col: string, val: unknown) => { eqs.push([col, val]); return b; };
      b.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
      return b;
    });

    await GET(req('?from=2026-07-01&to=2026-07-03'));
    const orgFilters = eqs.filter(([c]) => c === 'organization_id');
    expect(orgFilters.length).toBeGreaterThan(0);
    expect(orgFilters.every(([, v]) => v === 'org-1')).toBe(true);
  });
});
```

- [ ] **Step 2: Run and watch fail**

Run: `npx vitest run app/api/v1/ai/evolution/route.test.ts`
Expected: FAIL — "Cannot find module './route'".

- [ ] **Step 3: Implementar a rota**

Crie `app/api/v1/ai/evolution/route.ts`:

```ts
/**
 * GET /api/v1/ai/evolution — o Painel de Evolução da IA (Fase 4 do Harness).
 *
 * Lê o que as fases 0-3 depositaram — memória da org, propostas aplicadas do
 * flywheel, skills instaladas e ativadas, decisões de roteamento, buscas de
 * conhecimento, transições do funil e custo — e devolve tudo agregado.
 *
 * Auth: sessão por cookie, papel manager+. `organization_id` sai do JWT.
 * Usamos o client com escopo de usuário para a RLS valer; o filtro explícito de
 * `organization_id` é defesa em profundidade exigida pela convenção do repo.
 *
 * A agregação mora em `lib/ai/evolution/aggregate.ts` (puro e testável) — aqui
 * só há busca de dados.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { aggregateEvolution, type EvolutionInput } from "@/lib/ai/evolution/aggregate";

export const dynamic = "force-dynamic";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 90;
const ROW_CAP = 50_000;

const querySchema = z.object({
  from: z.string().regex(DAY_RE).optional(),
  to: z.string().regex(DAY_RE).optional(),
});

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
function endOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999));
}
function parseDayUtc(s: string): Date {
  return new Date(`${s}T00:00:00.000Z`);
}

function resolveRange(qs: { from?: string; to?: string }): { from: Date; to: Date } {
  const now = new Date();
  const to = qs.to ? parseDayUtc(qs.to) : startOfUtcDay(now);
  let from = qs.from ? parseDayUtc(qs.from) : startOfUtcDay(new Date(now.getTime() - 29 * 86_400_000));
  const diffDays = Math.round((to.getTime() - from.getTime()) / 86_400_000);
  if (diffDays > MAX_RANGE_DAYS - 1) from = new Date(to.getTime() - (MAX_RANGE_DAYS - 1) * 86_400_000);
  if (from.getTime() > to.getTime()) from = to;
  return { from: startOfUtcDay(from), to: startOfUtcDay(to) };
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "ai_evolution" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams.entries()));
  if (!parsed.success) {
    return fail("validation_failed", "Filtros inválidos.", 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const range = resolveRange(parsed.data);
  const fromIso = range.from.toISOString();
  const toIso = endOfUtcDay(range.to).toISOString();
  const supabase = await createClient();

  /** Toda leitura passa por aqui: mesmo filtro de org, mesmo teto, falha vira lista vazia. */
  async function ler<T>(
    tabela: string,
    colunas: string,
    coluna_data: string,
    extra?: (q: never) => never,
  ): Promise<T[]> {
    let q = supabase
      .from(tabela)
      .select(colunas)
      .eq("organization_id", orgId)
      .gte(coluna_data, fromIso)
      .lte(coluna_data, toIso)
      .limit(ROW_CAP) as never;
    if (extra) q = extra(q);
    const { data, error } = (await q) as { data: T[] | null; error: { message: string } | null };
    if (error) {
      // Uma fonte fora do ar não pode apagar o painel inteiro: o bloco dela
      // aparece zerado e os outros continuam contando a história.
      console.warn(`[ai-evolution] leitura de ${tabela} falhou`, { error: error.message });
      return [];
    }
    return data ?? [];
  }

  const [
    memoryEntries,
    proposalsApplied,
    skillActivations,
    routerDecisions,
    knowledgeSearches,
    stageTransitions,
    llmCalls,
  ] = await Promise.all([
    ler<{ created_at: string; title: string }>("org_memory_entries", "created_at, title", "created_at"),
    ler<{ applied_at: string; type: string; content: string }>(
      "flywheel_distiller_proposals",
      "applied_at, type, content",
      "applied_at",
    ),
    ler<{ created_at: string; skill_name: string }>("skill_activations", "created_at, skill_name", "created_at"),
    ler<{ created_at: string; outcome: string; intent_name: string | null }>(
      "ai_router_decisions",
      "created_at, outcome, intent_name",
      "created_at",
    ),
    ler<{ created_at: string; hits: number; top_score: number | null; threshold: number }>(
      "knowledge_searches",
      "created_at, hits, top_score, threshold",
      "created_at",
    ),
    ler<{ created_at: string; to_stage: string }>(
      "lead_state_transitions",
      "created_at, to_stage",
      "created_at",
    ),
    ler<{ cost_cents: number | null }>("llm_calls", "cost_cents", "created_at"),
  ]);

  // Skills instaladas no período: os ponteiros da PRÓPRIA org (catálogo de
  // plataforma tem organization_id nulo e não conta como instalação do tenant).
  // A tabela não tem `created_at` — `updated_at` É o momento em que o ponteiro
  // se moveu, ou seja, a instalação/atualização.
  const skillInstalls = await ler<{ updated_at: string; name: string }>(
    "skill_pointers",
    "updated_at, name",
    "updated_at",
  );

  // Conversas recebidas e handoffs — denominador e numerador da taxa de handoff.
  const inbound = await ler<{ created_at: string }>("messages", "created_at", "created_at", ((q: never) =>
    (q as unknown as { eq: (c: string, v: string) => never }).eq("direction", "inbound")) as never);
  const handoffs = await ler<{ created_at: string }>("event_log", "created_at", "created_at", ((q: never) =>
    (q as unknown as { eq: (c: string, v: string) => never }).eq("event_type", "ai.handoff_triggered")) as never);

  // Mapeamento declarado do funil: quais passos do agente cada pipeline recebe.
  const { data: stageRows } = await supabase
    .from("crm_stages")
    .select("agent_stage_hint, crm_pipelines!inner(name, organization_id)")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .limit(ROW_CAP);

  const porPipeline = new Map<string, Array<string | null>>();
  for (const r of (stageRows ?? []) as Array<{
    agent_stage_hint: string | null;
    crm_pipelines: { name: string } | { name: string }[];
  }>) {
    const p = Array.isArray(r.crm_pipelines) ? r.crm_pipelines[0] : r.crm_pipelines;
    if (!p) continue;
    const lista = porPipeline.get(p.name) ?? [];
    lista.push(r.agent_stage_hint);
    porPipeline.set(p.name, lista);
  }

  const input: EvolutionInput = {
    range,
    memoryEntries,
    // A coluna `applied_at` é nula enquanto a proposta não é aplicada; o filtro
    // de data já derruba as nulas, mas o guard deixa a intenção explícita.
    proposalsApplied: proposalsApplied.filter((p) => p.applied_at !== null),
    skillInstalls,
    skillActivations,
    routerDecisions,
    knowledgeSearches,
    stageTransitions,
    costCents: llmCalls.reduce((acc, c) => acc + (c.cost_cents ?? 0), 0),
    inboundCount: inbound.length,
    handoffCount: handoffs.length,
    pipelines: [...porPipeline.entries()].map(([name, hints]) => ({ name, hints })),
  };

  return ok(aggregateEvolution(input), { requestId });
}
```

- [ ] **Step 4: Run and watch**

Run: `npx vitest run app/api/v1/ai/evolution/route.test.ts`
Expected: PASS — 4 tests.

- [ ] **Step 5: Prove against the real bank**

With the dev server up (`lsof -tiTCP:3000`; if there is none, `npm run dev` in the background and wait for `/api/v1/health` to respond), log in as manager and call the route from the authenticated browser (the route requires a session cookie — `curl` without a cookie returns 403, which is also a valid proof of authorization).

Expected: 200 com `data.range`, `data.learned`, `data.activity`, `data.outcome` e `data.gaps` presentes.

- [ ] **Step 6: Commit**

```bash
git add app/api/v1/ai/evolution/route.ts app/api/v1/ai/evolution/route.test.ts
git commit -m "feat(harness-f4): API do painel de evolucao"
```

---

### Task 6: The `app/app/ai/evolution` screen

**Why it exists:** is the phase's acceptance criteria — "can a tenant answer on the screen, without help, *what did my agent learn this month and what improved?*". If the business owner needs someone to interpret the screen, the job is not done.

**Files:**
- Create: `hooks/ai/useEvolution.ts`
- Create: `app/app/ai/evolution/page.tsx`
- Create: `app/app/ai/evolution/_client.tsx`
- Create: `components/ai/EvolutionTimeline.tsx`
- Create: `components/ai/EvolutionGaps.tsx`
- Modify: `components/shell/Sidebar.tsx` (navigation item)
- Modify: the permissions provider (`ai.evolution.view`, role manager) — the same file where `ai.routers.view` was declared in Phase 3
- Modify: `lib/ui/icons.ts` (new icon, if necessary — **check first if it already exists**, Phase 3 duplicated an icon like this)

**Interfaces:**
- Consumes: `GET /api/v1/ai/evolution` → `{ data: EvolutionPayload }` (Task 5); tipo `EvolutionPayload` importado de `@/lib/ai/evolution/aggregate`.
- Produces: rota `/app/ai/evolution`.

- [ ] **Step 1: Create the hook**

Crie `hooks/ai/useEvolution.ts` (molde: `hooks/ai/useSkills.ts` — react-query + `apiClient`):

```ts
"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { EvolutionPayload } from "@/lib/ai/evolution/aggregate";

export interface EvolutionRange {
  from: string;
  to: string;
}

/**
 * O intervalo entra na CHAVE de cache, não só na URL: sem isso, trocar as datas
 * devolveria o payload do intervalo anterior enquanto o novo carrega, e o
 * usuário leria números velhos com rótulo novo.
 */
export function useEvolution(range?: EvolutionRange) {
  const qs = range ? `?from=${range.from}&to=${range.to}` : "";
  return useQuery({
    queryKey: ["evolution", range?.from ?? null, range?.to ?? null],
    queryFn: () =>
      apiClient
        .get<{ data: EvolutionPayload }>(`/api/v1/ai/evolution${qs}`)
        .then((r) => r.data),
  });
}
```

The return of `useQuery` already exposes `data`, `isLoading` and `error` — the screen consumes these three.

- [ ] **Step 2: Build the screen**

`app/app/ai/evolution/page.tsx` is the thin server component (template: `app/app/ai/skills/page.tsx`), and `_client.tsx` has the content. The screen has **four blocks, in this order**:

1. **"What your agent learned"** — three large numbers (memory rules, improvements applied, skills installed) + the timeline (`EvolutionTimeline`).
2. **"What he did"** — three line charts (recharts `^3.9.2`, `components/ai/UsageChart.tsx` template): skills used, routing decisions, base searches. Two more lists: by skill and by intention.
3. **"What changed in the result"** — won, lost deals, pipeline advances, handoff rate, period cost.
4. **"What's stuck"** (`EvolutionGaps`) — the actionable block.

**Screen writing rules (non-negotiable):**
- Every label in Portuguese for business owners, **zero jargon**: never "outcome", "sticky", "threshold", "no_match", "top_score". Write "the agent didn't know who to send it to", "questions that the base didn't answer".
- Every number has a one-line sentence saying **what it means** — number alone is not information for those who didn't build the system.
- Empty state is mandatory in each block, and it **teaches**: "Your agent hasn't learned anything yet in this period. It learns when you publish a rule in Organization Memory, accept an improvement suggestion or install a skill." — with link to the corresponding screen.

`components/ai/EvolutionGaps.tsx` transforms each gap into a fixed sentence:

```tsx
// Cada lacuna vira UMA frase que diz o problema e o conserto — número sem ação
// é o "dado que não muda decisão" que a doutrina do sistema vivo proíbe.
const CONSERTOS = {
  unmapped: (pipeline: string, passos: string[]) =>
    `No funil "${pipeline}", ${passos.length} etapa(s) do atendimento não têm para onde ir. ` +
    `Quando o agente chega nelas, o card fica parado. Configure em Funis → ${pipeline}.`,
  nearMiss: (n: number) =>
    `${n} pergunta(s) quase foram respondidas: a base tinha algo parecido, mas não perto o bastante. ` +
    `Vale revisar a base de conhecimento ou afrouxar o limite de semelhança do agente.`,
  empty: (n: number) =>
    `${n} pergunta(s) não encontraram nada na base. Estas são as lacunas de conteúdo.`,
  noMatch: (n: number) =>
    `${n} conversa(s) não se encaixaram em nenhuma intenção do roteador e foram para o atendimento padrão. ` +
    `Se isso repete, falta uma intenção.`,
};
```

- [ ] **Step 3: Turn on navigation and permission**

Add `ai.evolution.view` (**manager** role) to the permissions provider, next to `ai.routers.view`, and the item "AI Evolution" to `Sidebar.tsx`, in the group where Skills, Routers and Memory live.

> Before adding an icon to `lib/ui/icons.ts`, **check to see if it is already there**. The main merge revealed `DownloadSimple` duplicated exactly because of this lack of checking — TypeScript accuses (`TS2300 Duplicate identifier`), but only later.

- [ ] **Step 4: Typecheck and lint**

Run: `npm run typecheck && npm run lint`
Expected: 0 errors in both.

- [ ] **Step 5: Test at Playwright, CLICKING (mandatory epic protocol)**

Up the dev server (`lsof -tiTCP:3000`; if not there, `npm run dev` in the background and wait for `/api/v1/health`). Log in as `e2e-admin@deskcomm.test` (password in `.e2e-creds.json`; MFA is TOTP — secret in scratchpad, code via `generateTotp` of `./tests/e2e/utils/totp`, six single-digit boxes).

Navigate to **Evolution of AI** and prove it by clicking:
1. The screen loads with the four blocks.
2. Each empty block shows text that TEACHES what to do (not a silent "—").
3. The gaps appear as an actionable phrase, not a raw number.
4. The date range changes numbers.

**EVALUATE THE EXPERIENCE, and this is gate:** does a clinic owner who has never programmed understand, on his own, what each block says and what to do with the gaps? Can he answer “what did my agent learn this month”? Any **"no"** becomes a correction **before** following through — don't write it off as a debt.

- [ ] **Step 6: Commit**

```bash
git add hooks/ai/useEvolution.ts app/app/ai/evolution components/ai/EvolutionTimeline.tsx components/ai/EvolutionGaps.tsx components/shell/Sidebar.tsx lib/ui/icons.ts
git commit -m "feat(harness-f4): tela do painel de evolucao da IA"
```

---

### Task 7: Live map, end-to-end proof and closeout

**Why it exists:** item 13 of the Definition of Done requires the Living System Checklist, and the phase only closes with a real on-screen demonstration — not with green tests.

**Files:**
- Modify: `docs/architecture/agent-turn.workflow.json` (or the corresponding map)
- Modify: `HANDOFF-harness-evolution.md`
- Modify: `docs/superpowers/specs/2026-07-23-harness-evolution-design.md` (mark Phase 4 as complete)

- [ ] **Step 1: Put the panel on the live map**

Add panel nodes and **at least two real edges** to the map: `knowledge_searches → evolution_panel` (the telemetry feeds the panel) and `evolution_panel → orgmemory/skills/routers` (the panel sends the user to the screen where it fixes the gap). The second edge is what makes the panel an organ and not a showcase.

Run: `npx archify validate` (or the command used by the repo — check `docs/architecture/README.md`)
Expected: 0 erros. Re-renderize o HTML.

- [ ] **Step 2: Prova real ponta-a-ponta**

Prove the three new paths with real data, in order:

1. **Search for knowledge** — send a real message on WhatsApp that forces the agent to consult the database. Then confirm the new line: `select hits, top_score, threshold from knowledge_searches order by created_at desc limit 1`. Prove the **two** cases: a question that the base answers (`hits > 0`) and one that it doesn't answer (`hits = 0` with `top_score` filled in).
2. **pipeline** — make the agent advance in a real conversation and confirm that the card **passed** on the tenant's board. Then prove the counter-proof: a pipeline without `agent_stage_hint` for that step keeps the card stopped and the panel starts listing the gap.
3. **Panel** — open the screen and confirm that the numbers for steps 1 and 2 appear there.

> **Shared environment:** Before testing, inventory living workers and dev servers and the age of the code they run (`healthz` on 8787 is unique — two workers compete for the same queue). Rafael runs tests and recordings in parallel: coordinate, don't compete.

- [ ] **Step 3: Clean the environment**

Remove all created test data (rules, skills, routers, synthetic searches) and confirm the zero count. Never leave test artifacts in Rafael's production agent.

- [ ] **Step 4: Alimentar o handoff**

Add to `HANDOFF-harness-evolution.md` the phase record: what was done, the tests run with numbers, bugs found and fixed, what was left behind and the current state.

- [ ] **Step 5: Final check**

```bash
npm run typecheck
npm run lint
npx vitest run
```
Expected: typecheck 0, lint 0 errors, entire suite green.

> Capture the exit code of each command **directly** (`echo $?` right after), never by `cmd | tail` — the pipe delivers the exit code of `tail` and produces false green.

- [ ] **Step 6: Commit**

```bash
git add docs/architecture HANDOFF-harness-evolution.md docs/superpowers/specs/2026-07-23-harness-evolution-design.md
git commit -m "docs(harness-f4): painel no mapa vivo + closure da fase 4"
```

---

## Self-review notes

**Spec coverage (lines 93-101):**
- "Learning timeline" → Task 4 (`learned.timeline`, the three sources) + Task 6 block 1. ✅
- "Activity: skill activations, routing decisions, knowledge searches" → Tasks 1-2 (the missing search telemetry), 4 and 6 block 2. ✅
- "Qualidade e resultado: taxa de handoff, funil `lead_state` (won/lost), custo" → Task 4 (`outcome`) + Task 6 bloco 3. ✅
- "UI `app/app/ai/evolution`" → Task 6. ✅
- "Acceptance criteria: the tenant responds on the screen without help" → experience gate in Step 5 of Task 6. ✅

**Out of scope, deliberately:**
- **`flywheel_judge_verdicts` over time** (spec line 99) is left out of v1. The table exists, but the judge's verdict is on *evaluation dataset*, not on actual tenant conversation — putting it next to "deals won" would invite reading an internal technical note as a deal result. Enter when there is an honest reading of it for laymen. **Recorded as debt in the handoff, not forgotten.**
- **Before/after comparison anchored on application dates** (spec line 100): the timeline already marks the dates, and the user visually compares them with the graphs. The automatic statistical comparison requires more data than any tenant will have in the first month — and a "12% improvement" calculated over thirty conversations would be a number that lies with the appearance of rigor.
- **Executed follow-ups** (spec line 98) only enter if `followup_enrollment_events` already has a readable execution event; confirm beforehand and, if not, register it as a debt instead of inventing a new collection — the spec prohibits a new collection on line 95.

**Order of tasks:** 1→2 is mandatory (the table before the writer). 3 is independent and can go at any time. 4 depends on nothing (it's pure) but its tests describe the format that 5 and 6 consume. 7 is closure.
