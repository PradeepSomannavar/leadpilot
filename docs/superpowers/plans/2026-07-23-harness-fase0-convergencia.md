# Phase 0 — Convergence (single runtime) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** agent-engine becomes the single agent runtime: it gains the `search_knowledge` tool (RAG pgvector with quotes) and the native dispatch path (`lib/ai/dispatcher` + cron `agent-dispatcher`) is retired from the hot path.

**Architecture:** RAG is used as a read-only tool in the engine's turn (the agent decides when to fetch; the stable cache prefix is not polluted). The published agent config now exposes `active_kb_version_id` + RAG knobs. The engine drain gains guard for orgs in `external` mode (spec 14) and becomes the only consumer of `ai_agent.dispatch_requested`.

**Tech Stack:** TypeScript strict, `ai@^7` (`tool()`, `embed`), zod v3, pg Pool direct (engine default), Vitest.

## Global Constraints

- **No schema changes at this stage** — if any arise, complete migrations doctrine (file + appendix `baseline.sql` + MANIFEST).
- **Immediate test per piece** (epic protocol): each task closes with its test run and green BEFORE the next one; broke → fix it immediately.
- **Handoff live doc**: `HANDOFF-harness-evolution.md` at the root, updated at the end of EACH task (progress, tests, bugs, current status).
- **Never validate via `cmd | tail`** — the exit code becomes tail's (false green). Run `npm run typecheck` and `npm run lint` directly.
- **graphify before reading code** (repo required hook): `graphify query "<pergunta>"` before opening files you don't know yet.
- Engine tool convention: result always `{ ok: boolean, ... }`; error is TEACHING the model (`{ ok:false, error:{ code, message } }`), never SDK exception.
- Copy/strings of the agent in pt-br.
- Commits frequentes, mensagens `feat(harness-f0): ...` / `test(harness-f0): ...`.

---

### Task 1: Handoff doc + RAG fields in `PublishedAgentConfig`

**Files:**
- Create: `HANDOFF-harness-evolution.md`
- Modify: `lib/agent-engine/agent/agent-config.ts`
- Test: `lib/agent-engine/agent/agent-config.test.ts` (new)

**Interfaces:**
- Consumes: tables `ai_agents` (`active_kb_version_id uuid null`, `config jsonb`) and `ai_agent_versions` (already exist; knobs validated by `lib/ai/guardrails-schema.ts`: `rag_top_k` default 5, `rag_similarity_threshold` default 0.72).
- Produces: `PublishedAgentConfig` ganha `activeKbVersionId: string | null`, `ragTopK: number`, `ragSimilarityThreshold: number` — consumidos na Task 3.

- [ ] **Step 1: Create the handoff doc**

```markdown
<!-- HANDOFF-harness-evolution.md -->
# HANDOFF — Épico Evolução do Harness

> LEIA no início de toda sessão. ALIMENTE ao fim de cada task: progresso, testes rodados, bugs achados/corrigidos, o que ficou pra trás, estado atual.

**Spec:** docs/superpowers/specs/2026-07-23-harness-evolution-design.md
**Plano da fase atual:** docs/superpowers/plans/2026-07-23-harness-fase0-convergencia.md

## Estado atual
- Fase 0 iniciada. Nenhuma task concluída ainda.

## Log
- (data) — (o que foi feito, prova, pendências)
```

- [ ] **Step 2: Write the test that fails (new config fields)**

```ts
// lib/agent-engine/agent/agent-config.test.ts
import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

import { loadPublishedAgentConfig } from './agent-config';

const baseRow = {
  agent_id: 'a1', version_id: 'v1', agent_name: 'Vendedor', system_prompt: 'p',
  provider: 'anthropic', model: 'claude-sonnet-4-6', credential_id: null,
  max_steps: 8, history_message_window: 30, history_token_window: 8000,
  handoff_keywords: null, handoff_tool_enabled: true, tool_ids: null,
  version_created_by: null, agent_created_by: null,
  active_kb_version_id: 'kb-1',
  config: { rag_top_k: 7, rag_similarity_threshold: 0.8 },
};

function poolWith(row: Record<string, unknown> | undefined): pg.Pool {
  return { query: vi.fn().mockResolvedValue({ rows: row ? [row] : [] }) } as unknown as pg.Pool;
}

describe('loadPublishedAgentConfig — campos de RAG', () => {
  it('expõe active_kb_version_id e knobs de RAG do config', async () => {
    const cfg = await loadPublishedAgentConfig(poolWith(baseRow), 'org1', 'cs1');
    expect(cfg?.activeKbVersionId).toBe('kb-1');
    expect(cfg?.ragTopK).toBe(7);
    expect(cfg?.ragSimilarityThreshold).toBe(0.8);
  });

  it('cai nos defaults (5 / 0.72) quando config é nulo ou fora da faixa', async () => {
    const cfg = await loadPublishedAgentConfig(
      poolWith({ ...baseRow, config: { rag_top_k: 999, rag_similarity_threshold: -1 } }),
      'org1', 'cs1',
    );
    expect(cfg?.ragTopK).toBe(5);
    expect(cfg?.ragSimilarityThreshold).toBe(0.72);
  });

  it('activeKbVersionId nulo quando o agente não tem KB ativa', async () => {
    const cfg = await loadPublishedAgentConfig(poolWith({ ...baseRow, active_kb_version_id: null }), 'org1', 'cs1');
    expect(cfg?.activeKbVersionId).toBeNull();
  });
});
```

- [ ] **Step 3: Run and watch fail**

Run: `npx vitest run lib/agent-engine/agent/agent-config.test.ts`
Expected: FAIL (properties `activeKbVersionId`/`ragTopK` do not exist in the type/return).

- [ ] **Step 4: Implementar**

Em `lib/agent-engine/agent/agent-config.ts`:

1. Interface `PublishedAgentConfig` — add after `toolIds`:

```ts
  /** KB ativa do agente (ai_agents.active_kb_version_id) — null = sem RAG. */
  activeKbVersionId: string | null;
  /** knobs de RAG do ai_agents.config (defaults do guardrails-schema: 5 / 0.72). */
  ragTopK: number;
  ragSimilarityThreshold: number;
```

2. Interface `Row` — add:

```ts
  active_kb_version_id: string | null;
  config: Record<string, unknown> | null;
```

3. Query — add to SELECT (next to the `a.` fields):

```sql
            a.active_kb_version_id,
            a.config,
```

4. Mapping in the return — before `return`, and the fields in the object:

```ts
  const cfg = (r.config ?? {}) as { rag_top_k?: unknown; rag_similarity_threshold?: unknown };
  const ragTopK =
    typeof cfg.rag_top_k === 'number' && Number.isInteger(cfg.rag_top_k) && cfg.rag_top_k >= 1 && cfg.rag_top_k <= 20
      ? cfg.rag_top_k
      : 5;
  const ragSimilarityThreshold =
    typeof cfg.rag_similarity_threshold === 'number' && cfg.rag_similarity_threshold >= 0 && cfg.rag_similarity_threshold <= 1
      ? cfg.rag_similarity_threshold
      : 0.72;
```

```ts
    activeKbVersionId: r.active_kb_version_id,
    ragTopK,
    ragSimilarityThreshold,
```

- [ ] **Step 5: Run test (green) + typecheck**

Run: `npx vitest run lib/agent-engine/agent/agent-config.test.ts` → PASS
Run: `npm run typecheck` → exit 0 (will show the points that build `PublishedAgentConfig` in test/mocks, if any — correct by adding the fields).

- [ ] **Step 6: Atualizar handoff + commit**

```bash
git add HANDOFF-harness-evolution.md lib/agent-engine/agent/agent-config.ts lib/agent-engine/agent/agent-config.test.ts
git commit -m "feat(harness-f0): PublishedAgentConfig expõe KB ativa e knobs de RAG"
```

---

### Task 2: Module `searchKnowledge` (embed + RPC pgvector)

**Files:**
- Create: `lib/agent-engine/agent/search-knowledge.ts`
- Test: `lib/agent-engine/agent/search-knowledge.test.ts` (new)

**Interfaces:**
- Consumes: `embedText(content, { organizationId })` of `@/lib/ai/embed` (returns `{ embedding: number[] }`; throws `Error("embed_unavailable: ...")` without provider); RPC SQL `retrieve_top_k_chunks(p_organization_id uuid, p_kb_version_id uuid, p_embedding vector, p_k int, p_threshold real)` → `(chunk_id, knowledge_source_id, content, similarity, metadata)`.
- Produces (Task 3 consumes):

```ts
export interface KnowledgeHit {
  chunk_id: string;
  knowledge_source_id: string | null;
  content: string;
  similarity: number;
  metadata: Record<string, unknown> | null;
}
export type SearchKnowledgeResult =
  | { ok: true; results: KnowledgeHit[] }
  | { ok: false; error: { code: string; message: string } };
export async function searchKnowledge(
  pool: pg.Pool,
  args: { organizationId: string; kbVersionId: string; query: string; topK: number; threshold: number },
  deps?: { embed?: typeof embedText },
): Promise<SearchKnowledgeResult>;
export function citationsFromHits(hits: KnowledgeHit[]): Citation[]; // shape de lib/ai/citations/types.ts
```

- [ ] **Step 1: Write the tests that fail**

```ts
// lib/agent-engine/agent/search-knowledge.test.ts
import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

import { citationsFromHits, searchKnowledge } from './search-knowledge';

const hit = {
  chunk_id: 'c1', knowledge_source_id: 's1',
  content: 'Frete grátis acima de R$ 199.', similarity: 0.91, metadata: { source_type: 'faq' },
};

describe('searchKnowledge', () => {
  it('embeda a query e devolve os hits da RPC', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [hit] });
    const embed = vi.fn().mockResolvedValue({ embedding: [0.1, 0.2], promptTokens: 3, model: 'm' });
    const out = await searchKnowledge(
      { query } as unknown as pg.Pool,
      { organizationId: 'org1', kbVersionId: 'kb1', query: 'frete', topK: 5, threshold: 0.72 },
      { embed },
    );
    expect(out).toEqual({ ok: true, results: [hit] });
    expect(embed).toHaveBeenCalledWith('frete', { organizationId: 'org1' });
    // embedding vai à RPC como literal pgvector '[0.1,0.2]'
    expect(query.mock.calls[0][1]).toEqual(['org1', 'kb1', '[0.1,0.2]', 5, 0.72]);
  });

  it('erro de embedding vira erro de ENSINO, nunca exceção', async () => {
    const embed = vi.fn().mockRejectedValue(new Error('embed_unavailable: no key'));
    const out = await searchKnowledge(
      { query: vi.fn() } as unknown as pg.Pool,
      { organizationId: 'org1', kbVersionId: 'kb1', query: 'frete', topK: 5, threshold: 0.72 },
      { embed },
    );
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('knowledge_unavailable');
  });
});

describe('citationsFromHits', () => {
  it('mapeia hit para o shape Citation da UI (snippet truncado, score)', () => {
    const [c] = citationsFromHits([{ ...hit, content: 'x'.repeat(500) }]);
    expect(c).toMatchObject({ chunk_id: 'c1', knowledge_source_id: 's1', score: 0.91 });
    expect((c.snippet ?? '').length).toBeLessThanOrEqual(240);
  });
});
```

- [ ] **Step 2: Run and watch fail**

Run: `npx vitest run lib/agent-engine/agent/search-knowledge.test.ts`
Expected: FAIL (module does not exist).

- [ ] **Step 3: Implementar**

```ts
// lib/agent-engine/agent/search-knowledge.ts
/**
 * RAG no turno do engine (Fase 0 da convergência — spec 2026-07-23).
 *
 * Busca top-K na KB publicada do agente via RPC retrieve_top_k_chunks
 * (SECURITY DEFINER + filtro programático de org — o caller passa o org da
 * ROW do job, fonte confiável). Erros viram ensino ao modelo, convenção do
 * harness: { ok:false, error } — nunca exceção.
 */
import type pg from 'pg';

import { embedText } from '@/lib/ai/embed';
import type { Citation } from '@/lib/ai/citations/types';

export interface KnowledgeHit {
  chunk_id: string;
  knowledge_source_id: string | null;
  content: string;
  similarity: number;
  metadata: Record<string, unknown> | null;
}

export type SearchKnowledgeResult =
  | { ok: true; results: KnowledgeHit[] }
  | { ok: false; error: { code: string; message: string } };

export async function searchKnowledge(
  pool: pg.Pool,
  args: { organizationId: string; kbVersionId: string; query: string; topK: number; threshold: number },
  deps?: { embed?: typeof embedText },
): Promise<SearchKnowledgeResult> {
  const embed = deps?.embed ?? embedText;
  let embedding: number[];
  try {
    ({ embedding } = await embed(args.query, { organizationId: args.organizationId }));
  } catch {
    return {
      ok: false,
      error: {
        code: 'knowledge_unavailable',
        message: 'a base de conhecimento está indisponível agora — responda com o que você já sabe e não invente fatos.',
      },
    };
  }
  const vec = `[${embedding.join(',')}]`;
  const { rows } = await pool.query<KnowledgeHit>(
    `select chunk_id, knowledge_source_id, content, similarity, metadata
     from retrieve_top_k_chunks($1, $2, $3::vector, $4, $5)`,
    [args.organizationId, args.kbVersionId, vec, args.topK, args.threshold],
  );
  return { ok: true, results: rows };
}

/** Shape que a UI do inbox já renderiza (CitationsPanel — lib/ai/citations/types). */
export function citationsFromHits(hits: KnowledgeHit[]): Citation[] {
  return hits.map((h) => ({
    chunk_id: h.chunk_id,
    knowledge_source_id: h.knowledge_source_id,
    score: h.similarity,
    snippet: h.content.slice(0, 240),
    ...(h.metadata !== null ? { metadata: h.metadata } : {}),
  }));
}
```

- [ ] **Step 4: Run tests (green) + typecheck + commit**

Run: `npx vitest run lib/agent-engine/agent/search-knowledge.test.ts` → PASS
Run: `npm run typecheck` → exit 0

```bash
git add lib/agent-engine/agent/search-knowledge.ts lib/agent-engine/agent/search-knowledge.test.ts
git commit -m "feat(harness-f0): searchKnowledge — RAG pgvector no engine com erro de ensino"
```

---

### Task 3: Tool `search_knowledge` on turn + breaker + quotes in message

**Files:**
- Modify: `lib/agent-engine/agent/tool-breaker.ts:102` (READ_ONLY_TOOLS)
- Modify: `lib/agent-engine/agent/inbound-turn.ts` (AGENT_TOOL_DEFS ~L110-195; rawTools ~L750; post-mount gate ~L1036)
- Test: `lib/agent-engine/agent/tool-breaker.test.ts` (new, minimum) — shift integration is proven in Task 6 (real test)

**Interfaces:**
- Consumes: `searchKnowledge`/`citationsFromHits` (Task 2); `agentConfig.activeKbVersionId`/`ragTopK`/`ragSimilarityThreshold` (Task 1); no `execute` de `send_message`, o resultado do envio (`ChannelSendResult` de `lib/agent-engine/channel-adapter.ts` — variante `{ kind: 'sent', messageId }`).
- Produces: tool `search_knowledge` available to the model when the agent has an active KB; `messages.metadata.citations[]` in outbound (the UI `CitationsPanel`/`MessageBubble` already renders this shape).

- [ ] **Step 1: Testing the breaker (read-only includes the new tool)**

```ts
// lib/agent-engine/agent/tool-breaker.test.ts
import { describe, expect, it } from 'vitest';
import { READ_ONLY_TOOLS } from './tool-breaker';

describe('READ_ONLY_TOOLS', () => {
  it('search_knowledge é read-only (isenta dos gates de mutação do breaker)', () => {
    expect(READ_ONLY_TOOLS).toContain('search_knowledge');
  });
});
```

Run: `npx vitest run lib/agent-engine/agent/tool-breaker.test.ts` → FAIL.

- [ ] **Step 2: Incluir no READ_ONLY_TOOLS**

Em `lib/agent-engine/agent/tool-breaker.ts:102`:

```ts
export const READ_ONLY_TOOLS = ['get_lead_context', 'get_lead_note', 'search_knowledge'] as const;
```

Run: `npx vitest run lib/agent-engine/agent/tool-breaker.test.ts` → PASS.

- [ ] **Step 3: Static tool definition (stable prefix)**

In `lib/agent-engine/agent/inbound-turn.ts`, inside `AGENT_TOOL_DEFS` (after `get_lead_note`, before `request_human_handoff`):

```ts
  search_knowledge: {
    description:
      'Busca na BASE DE CONHECIMENTO da organização (FAQ, políticas, catálogo) os trechos mais ' +
      'relevantes para uma pergunta. Use ANTES de responder qualquer dúvida factual sobre produto, ' +
      'preço, prazo, política ou funcionamento — responda com base nos trechos retornados e não ' +
      'invente o que não encontrar. Sem resultados = diga que vai confirmar, nunca chute.',
    inputSchema: z.object({
      query: z.string().min(2).describe('a pergunta ou termos a buscar, em pt-br'),
    }).passthrough(),
  },
```

- [ ] **Step 4: Run the tool + citation accumulator**

Em `inbound-turn.ts`, imports:

```ts
import { citationsFromHits, searchKnowledge } from './search-knowledge';
```

Next to the run state variables (near `const outcomes: ChannelSendResult[] = []`, ~L744):

```ts
  // Citações acumuladas por buscas de conhecimento DESTE turno — anexadas à
  // próxima outbound enviada (shape de lib/ai/citations/types, que a UI já lê).
  let pendingCitations: ReturnType<typeof citationsFromHits> = [];
```

In `rawTools` (along with the other tools):

```ts
    search_knowledge: tool({
      ...AGENT_TOOL_DEFS.search_knowledge,
      execute: async ({ query }) => {
        if (agentConfig?.activeKbVersionId == null) {
          return {
            ok: false,
            error: { code: 'no_knowledge_base', message: 'este agente não tem base de conhecimento ativa — siga sem ela.' },
          };
        }
        const out = await searchKnowledge(pool, {
          organizationId: tenantId,
          kbVersionId: agentConfig.activeKbVersionId,
          query,
          topK: agentConfig.ragTopK,
          threshold: agentConfig.ragSimilarityThreshold,
        });
        if (out.ok && out.results.length > 0) {
          pendingCitations = citationsFromHits(out.results);
        }
        return out;
      },
    }),
```

- [ ] **Step 5: Post-assembly gate (tool only enters with active KB)**

Right after the block that deletes `request_human_handoff` (~L1036), same pattern:

```ts
  // Fase 0 (convergência): a tool de conhecimento só entra quando o agente
  // publicado tem KB ativa — def estática permanece no AGENT_TOOL_DEFS (prefixo).
  if (agentConfig?.activeKbVersionId == null) {
    delete rawTools.search_knowledge;
  }
```

- [ ] **Step 6: Attach citations to the outbound sent**

Inside the `execute` of `send_message`, at the point where the result of the send is known (after `runBeforeSend` + send by the adapter — the result is a `ChannelSendResult`; anchor where `outcomes.push(...)` records the outcome), add:

```ts
        if (sendResult.kind === 'sent' && pendingCitations.length > 0) {
          try {
            await pool.query(
              `update messages
               set metadata = coalesce(metadata, '{}'::jsonb)
                 || jsonb_build_object('citations', $3::jsonb, 'ai_generated', true)
               where organization_id = $1 and id = $2`,
              [tenantId, sendResult.messageId, JSON.stringify(pendingCitations)],
            );
          } catch (err) {
            // citação é enriquecimento, não invariante — falha só loga.
            runLog.warn('citations não anexadas à outbound', {
              message_id: sendResult.messageId,
              error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
            });
          }
          pendingCitations = [];
        }
```

(`sendResult` = the name of the local variable that receives the `ChannelSendResult` in this snippet — use the name existing in the file.)

- [ ] **Step 7: Typecheck + suite + commit**

Run: `npm run typecheck` → exit 0
Run: `npx vitest run lib/agent-engine` → PASS

```bash
git add lib/agent-engine/agent/inbound-turn.ts lib/agent-engine/agent/tool-breaker.ts lib/agent-engine/agent/tool-breaker.test.ts
git commit -m "feat(harness-f0): tool search_knowledge no turno do engine + citações na outbound"
```

Atualizar `HANDOFF-harness-evolution.md`.

---

### Task 4: Save mode `external` to the drain (spec 14 preserved)

**Files:**
- Modify: `lib/agent-engine/edge/crm/drain.ts:106-131` (function `processEvent`)
- Test: `lib/agent-engine/edge/crm/drain.test.ts` (new)

**Interfaces:**
- Consumes: `organizations.settings->>'ai_dispatch_mode'` (`'external'` = external agent via MCP is the owner of the conversation — spec `docs/specs/14-contrato-governanca-agentes-externos.md`).
- Produces: org event in `external` mode becomes `done` without a job (the engine does not respond over the external agent).

- [ ] **Step 1: Test that fails**

```ts
// lib/agent-engine/edge/crm/drain.test.ts
import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

import { drainTick } from './drain';

const knobs = { batchSize: 10, intervalMs: 0, idleIntervalMs: 0, debounceMs: 0, reapTimeoutMs: 60000 };
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never;
const event = {
  id: 'e1', organization_id: 'org1', attempts: 1,
  payload: {
    conversation_id: '11111111-1111-4111-8111-111111111111',
    contact_id: '22222222-2222-4222-8222-222222222222',
    channel_session_id: '33333333-3333-4333-8333-333333333333',
    inbound_message_id: '44444444-4444-4444-8444-444444444444',
  },
};

it('org em ai_dispatch_mode=external: evento vira done SEM enfileirar job', async () => {
  const calls: string[] = [];
  const query = vi.fn().mockImplementation((sql: string) => {
    calls.push(sql);
    if (sql.includes('returning e.id')) return { rows: [event] };            // claim
    if (sql.includes("ai_dispatch_mode")) return { rows: [{ mode: 'external' }] }; // guard
    if (sql.includes('is_group')) return { rows: [{ is_group: false }] };
    return { rows: [] };                                                      // reaper / done
  });
  await drainTick({ query } as unknown as pg.Pool, knobs, log);
  // o guard TEM que consultar o modo (garante FAIL antes da implementação)...
  expect(calls.some((s) => s.includes('ai_dispatch_mode'))).toBe(true);
  // ...e nenhum job pode ser enfileirado (enqueueJob nunca roda).
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
  expect(calls.some((s) => s.includes("status = 'done'"))).toBe(true);
});
```

Run: `npx vitest run lib/agent-engine/edge/crm/drain.test.ts` → FAIL (guard does not exist; job would be queued).

- [ ] **Step 2: Implementar o guard**

In `processEvent` (`drain.ts`), right after the payload parse (before the group check):

```ts
  // Spec 14: org em modo 'external' tem agente EXTERNO como dono da conversa —
  // o engine não responde por cima. Evento é consumido (done) sem job.
  const { rows: modeRows } = await pool.query<{ mode: string | null }>(
    `select settings->>'ai_dispatch_mode' as mode from organizations where id = $1`,
    [event.organization_id],
  );
  if (modeRows[0]?.mode === 'external') {
    log.info('drain: org em modo external (spec 14) — evento pulado', { event_id: event.id });
    return;
  }
```

- [ ] **Step 3: Verde + commit**

Run: `npx vitest run lib/agent-engine/edge/crm/drain.test.ts` → PASS
Run: `npm run typecheck` → exit 0

```bash
git add lib/agent-engine/edge/crm/drain.ts lib/agent-engine/edge/crm/drain.test.ts
git commit -m "feat(harness-f0): drain pula orgs em ai_dispatch_mode=external (spec 14)"
```

Atualizar `HANDOFF-harness-evolution.md`.

---

### Task 5: Aposentar o caminho de dispatch nativo

**Files:**
- Modify: `workers/agent-worker/main.ts:184-201` (drain liga sempre)
- Modify: `app/api/v1/cron/agent-dispatcher/route.ts` (permanent no-op with deprecation warning)
- Modify: `app/api/v1/cron/agent-dispatcher/route.test.ts` (case `native` now also no-oops)
- Modify: `lib/ai/dispatcher/index.ts:1` e `lib/ai/runtime/agent.ts:1` (header `@deprecated`)

**Interfaces:**
- Consumes: env `AGENT_DISPATCH_CONSUMER` (`lib/env.ts:85` and `lib/agent-engine/env.ts:46`, default is already `'engine'`) — the enum is MAINTAINED (self-hosters with `native` set cannot break at boot), but the value becomes inert.
- Produces: engine is the only consumer of `ai_agent.dispatch_requested`; cron route preserved (not 404 in cron configs) but no-op.

- [ ] **Step 1: Adjust cron test first**

In `app/api/v1/cron/agent-dispatcher/route.test.ts`: the case with `AGENT_DISPATCH_CONSUMER = "native"` should start expecting the SAME no-op as the case `engine` (answer ok with `skipped`/`deprecated`, `dispatchAgents` NEVER called). Adjust expectations for this case.

Run: `npx vitest run app/api/v1/cron/agent-dispatcher/route.test.ts` → FAIL (route still dispatches in native mode).

- [ ] **Step 2: Cron route becomes permanent no-op**

At `app/api/v1/cron/agent-dispatcher/route.ts`: remove the branch that calls `dispatchAgents` and always respond:

```ts
  // Fase 0 (convergência, spec 2026-07-23): o dispatch nativo foi aposentado —
  // o agent-worker (drain) é o único consumidor de ai_agent.dispatch_requested.
  // A rota permanece para não quebrar cron configs existentes.
  return ok({ skipped: true, deprecated: true, reason: "native dispatcher retired (Fase 0)" });
```

(keep the cron auth validation that the route already has; use the `ok()` helper as the file already uses.)

- [ ] **Step 3: Worker liga o drain incondicionalmente**

In `workers/agent-worker/main.ts:184-201`: remove the conditional `env.AGENT_DISPATCH_CONSUMER === 'engine'` — draining is ALWAYS enabled. If `env.AGENT_DISPATCH_CONSUMER === 'native'`, log once:

```ts
  if (env.AGENT_DISPATCH_CONSUMER === 'native') {
    log.warn('AGENT_DISPATCH_CONSUMER=native é OBSOLETO (Fase 0) — o drain do engine é o único consumidor; valor ignorado', {});
  }
```

- [ ] **Step 4: Deprecation headers**

No topo de `lib/ai/dispatcher/index.ts` e `lib/ai/runtime/agent.ts` (doc-comment existente):

```ts
/**
 * @deprecated Fase 0 da convergência (spec 2026-07-23): fora do caminho quente.
 * O runtime canônico é lib/agent-engine (workers/agent-worker). Remoção física
 * planejada após um ciclo de estabilidade. Não adicionar features aqui.
 */
```

- [ ] **Step 5: Verde + commit**

Run: `npx vitest run app/api/v1/cron/agent-dispatcher/route.test.ts` → PASS
Run: `npm run typecheck` → exit 0
Run: `npm run lint` → exit 0

```bash
git add workers/agent-worker/main.ts app/api/v1/cron/agent-dispatcher/route.ts app/api/v1/cron/agent-dispatcher/route.test.ts lib/ai/dispatcher/index.ts lib/ai/runtime/agent.ts
git commit -m "feat(harness-f0): dispatch nativo aposentado — engine é o único consumidor"
```

Atualizar `HANDOFF-harness-evolution.md`.

---

### Task 6: Full verification + end-to-end real proof

**Files:**
- Modify: `HANDOFF-harness-evolution.md` (phase end state + evidence)

**Interfaces:**
- Consumes: everything from Tasks 1-5; dev environment with WAHA (project memory: WAHA Public core `devlikeapro/waha:noweb` on port 3030 for dev), org with indexed KB (`app/app/ai/knowledge`) and published agent with `active_kb_version_id` + linked session.

- [ ] **Step 1: Complete suite**

Run (each DIRECTLY, without a pipe): `npm run typecheck` → exit 0; `npm run lint` → exit 0; `npx vitest run` → PASS.

- [ ] **Step 2: Prepare real scenario**

1. Subir stack local (`docker compose up -d`, `npm run dev`, worker: `npm run worker:agent` — conferir script exato em `package.json`).
2. In the UI: test org with indexed knowledge source (FAQ with a verifiable fact, e.g.: "free shipping over R$199") and agent published with this active KB, linked to the connected WAHA session.

- [ ] **Step 3: Real test (epic protocol — REAL conversation, never fake number)**

1. From a real WhatsApp (contact with a real `wa_identity`), ask the KB fact (e.g.: "what is the minimum value for free shipping?").
2. Check: answer arrives NO WhatsApp with the correct fact (`external_id` of WAHA + `ack>=2` in the row of `messages`).
3. In the CRM inbox (Playwright, CLICKING): open the conversation, see the response bubble with the quote indicator (`CitationsPanel`), screenshot as evidence (`SendUserFile`).
4. Check worker log: tool `search_knowledge` call on shift.
5. Guard counter-test: set `ai_dispatch_mode='external'` in the test org, send a new message, confirm that the engine does NOT respond (event `done`, no job); reverse mode.

- [ ] **Step 4: Experience assessment (not just functionality)**

- Is the agent's response natural and cites the correct fact (not a chunk dump)?
- Are the quotes in the inbox clear to a layman (can you understand where they came from)?
- Any "no" → fix NOW (tool prompt, snippet truncation, copy) before closing the phase.

- [ ] **Step 5: Close the phase**

Update `HANDOFF-harness-evolution.md`: Phase 0 completed, evidence (screenshots, real message ids), issues left (e.g. physical removal of native runtime).

```bash
git add HANDOFF-harness-evolution.md
git commit -m "docs(harness-f0): fase 0 fechada com prova real ponta-a-ponta"
```
