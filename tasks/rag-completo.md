# Plano — RAG completo (feat/rag-completo)

Base: `origin/main` @8112377a. Worktree: `/Users/rafaelmelgaco/DeskcommCRM-rag`.
Complete diagnosis: `/private/tmp/.../scratchpad/diagnostico-rag.md` (7 maps + consolidation).

## The inversion that solves almost everything

Today the knowledge base **belongs to an agent** and the agent's collection is **a version
monolithic**. This is where the defects come from: pipelines competing for the same pointer, a source that only
exists for the standard agent, impossibility of sharing material, one document per
category by agent.

**After: the collection belongs to the ORGANIZATION; the agent CHOOSES what he reads.**

- source of knowledge → organization library (`agent_id` becomes history, nullable)
- index version → **by source** (`ai_knowledge_versions.knowledge_source_id`,
  `ai_knowledge_sources.active_kb_version_id`)
- agent → `ai_agent_versions.knowledge_source_ids uuid[]`, exact template of `pipeline_ids`
- search → new RPC that receives `uuid[]` from sources

## Restrictions that DO NOT change (from diagnosis)

1. Agent's Config is read in ONE query, without cache → the link is a column in the VERSION, not a join.
2. Permission scope lives in the published version and enters the immutability trigger.
3. Never activate empty version.
4. Tool error is teaching the model, never an exception.
5. The search requests no threshold (PISO −1) and cuts in JS, to preserve `top_score`.
6. The engine runs with `bypassrls`: the isolation is `organization_id = $1` written by hand.
7. Versioned migration + idempotent appendix in baseline + MANIFEST.
8. New function in `public` takes BOTH revokes (`from public, anon`).

## Ondas

### O1 — Schema (migration 0181 + appendix + MANIFEST)
- `ai_knowledge_sources`: `agent_id` nullable; `active_kb_version_id uuid` (FK);
  drop `ai_knowledge_sources_unique_per_agent`; new single
  `(organization_id, lower(name)) where is_active`; `is_active` synchronized with `status`
  (archive turns off); CHECK of `source_type` removed (vocabulary goes to TS, precedent 0127)
  with backfill `policy→documento`, `conversation(s)→conversas`,
  `catalog|nuvemshop_catalog→catalogo`; `last_index_status` accepts `indexando` and `sem_credencial`.
- `ai_knowledge_versions`: `knowledge_source_id uuid` (FK), `embedding_model text`,
  `embedding_dims int`; exchange `ai_kbv_one_active_per_agent` for one-active-per-SOURCE.
- FKs missing: `ai_chunks.kb_version_id`, `ai_agents.active_kb_version_id`.
- `ai_agent_versions.knowledge_source_ids uuid[] not null default '{}'` + trigger
  immutability + backfill from `ai_knowledge_sources.agent_id`.
- RPC `retrieve_top_k_chunks_de_fontes(org, source_ids[], embedding, k, threshold, embedding_model)`.
- `ai_models`: columns `supports_embedding boolean`, `embedding_dims int`; seed of
  `text-embedding-3-small`.
- Security: pair SELECT-tenancy + write-com-`fn_role_at_least` (format 0150) in the 4 tables
  RAG, `revoke all from anon`, trigger `fn_audit_log_row`.
- Backfills: Per-source pointer from existing active versions.

### O2 — Embedding key per organization
- `lib/ai/embeddings/chave.ts`: `resolverChaveDeEmbedding(orgId, ponto)` —
  point binding → credential OpenAI active+validated from org → `AI_GATEWAY_API_KEY` →
  `OPENAI_API_KEY` → null. Returns `origem` to the screen to explain.
- `embedText` starts using it; `isEmbeddingProviderConfigured(orgId)` async.
- Points `embedding_*` are no longer `fixo` regarding the KEY (model remains locked).
- `prova-painel-provedores.spec.ts` rewritten (not erased).

### O3 — Indexing by source
- `workers/rag-indexer.ts`: indexes the SOURCE of `payload.knowledge_source_id`; version by source;
  without key → `retry` + `last_index_status='sem_credencial'` + warning in the Central.
- `documento`: worker downloads the blob, extracts (pdf/md/txt), chunks, embeds, writes.
  `ingestPolicyFile` stops discarding.
- `conversas`: `onConflict` correct; `ingested` only with recorded chunk.
- `catalogo`: `knowledge_source_id` real.
- `lib/event-log/drain.ts`: preserves `detail` from `skipped` into `last_error`.
- `agent_inbox_items`: kinds `indexacao_sem_credencial` and `indexacao_falhou`.

### O4 — Multi-source recovery
- `agent-config.ts`: `knowledgeSourceIds`; `search_knowledge` uses the new RPC;
  fallback to `activeKbVersionId` when the list is empty.
- `lib/ai/knowledge/busca.ts` and `lib/mcp/tools/evolucao.ts`: same operation, same knobs.
- Threshold: ONE default (0.40, the bank's since 0097) in the three code sites.

### O5 — Screen
- `/app/ai/knowledge` — organization library: list, create (text or file),
  reindex, archive, see indexed snippets, see which agents use.
- Key warning BEFORE registration, with shortcut to paste the key right there.
- `BasesDoAgente` in `AgentForm` ("What he knows" section).
- End of decorative buttons.
- Navigation (`lib/navigation/registry.ts`).

### O6 — Evidence
- unit: worker per source, document writes, conversations, `resolverChaveDeEmbedding`, drain.
- invariants: RLS of the 4 tables, new RPC, new column immutability, backfill.
- e2e: journey create base → index → agent cites the excerpt.
- `docs/architecture/rag.architecture.json`, `docs/testing/user-journey-map.md`, CHANGELOG.

## Out of scope (declared)
- HNSW vector index / recall tuning — search is correct and linear; becomes an issue.
- Telemetry and embedding budget (`llm_calls`) — becomes an issue.
- `.docx`, `.csv`, `.xlsx`, URL/sitemap.
- Rerank, hybrid search, incremental indexing.

## Packaging doctrine (Rafael declared: this is a **minor**)

Alvo: **what the fragments of `.changes/` calculate** — today `1.6.0 + minor = 1.7.0`,
checkable with `pnpm release:conferir`. This PR even typed `## [1.7.0]` in CHANGELOG at
hand; while it was open, `main` merged the PR #357 and the number started to be CALCULATED
of fragments, never typed — precisely so that two parallel sessions do not choose the same
number. The handwritten section turned the 13 fragments into `.changes/`, and the `release:conferir`,
which read my section as a version already released and was going to cut 1.8.0, it calculated 1.7.0 again.

Obligations included in THIS PR (not in the "final polish"):

1. Migration `0181` + idempotent appendage in `baseline.sql` + line in MANIFEST — **done**.
This is what makes the change reach those who run `update.sh` on a VPS.
2. Section in `CHANGELOG.md` under `[Não lançado]`, written for those who have already installed.
3. **No new environment variables required.** The embedding key now leaves
`ai_provider_credentials`/`ai_purpose_bindings` with fallback to `AI_GATEWAY_API_KEY` and
`OPENAI_API_KEY` — anyone who already has `.env` filled in doesn't change anything.
4. Update cannot require manual file editing. Nothing here asks.
5. `pnpm test:shell` green (the only gate that exercises the kit).
6. DoD 15 answered in PR.

Cutting the release (tag, GHCR, `stable`, `update.sh` rehearsal on a real VPS) is an act
after the merge — checklist in `docs/doctrine/packaging.md §Checklist de release`.
