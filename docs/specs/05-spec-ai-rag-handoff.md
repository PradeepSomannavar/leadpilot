---
title: Technical Spec 05 — Conversational AI + RAG + Sentiment + Handoff
parent: 05-prd-ai-rag-handoff.md
depends_on: 01-spec-platform-base.md, 02-spec-customer-360.md, 03-spec-whatsapp-waha.md, 04-spec-pipeline-attendance.md
version: 0.1
status: under review
date: 2026-04-28
owner: Rafael Melgaço
referencia_arquitetural: docs/research/reference-synthesis.md
---

# Spec 05 — IA Conversacional + RAG + Sentiment + Handoff

> Technical details of the DeskcommCRM AI layer. Defines complete SQL schema for `ai_*` tables, ingestion pipeline for 4 RAG sources, bot call routing via Vercel AI SDK + AI Gateway, parallel sentiment detection, 4 handoff triggers, declarative guardrails and canonical prompts in PT-BR. This spec assumes the foundation inherited (event_log, RLS, audit, activity polymorphism) from specs 01–04.

---

## 1. Overview

The AI layer is a set of **idempotent workers** coupled to `event_log` (doctrine §2: trigger never does HTTP), consuming events `message.received` and producing `message.sent`/`activity.recorded`. It is **stateless per call** (all context is assembled with each inbound) and **stateful per knowledge base** (RAG versioned per tenant). Three parallel paths fire when receiving inbound:

1. **Pre-bot synchronous screening** — explicit request regex (G1) and fraud/legal regex (partial G4). Runs in <50ms; if hit, triggers handoff and bypasses the bot.
2. **Bot path** — context assembly, RAG retrieval, Sonnet 4.6 invocation, guardrails validation, persistence. Target <3s p95.
3. **Sentiment path** — Haiku 4.5 parallel invocation, persistence at `messages.metadata.sentiment_score`, threshold evaluation for G2. Target <2s p95, off critical path.

Non-negotiable principles:

- **Model strings, don't import** — `"anthropic/claude-sonnet-4-6"` resolves via Vercel AI Gateway. Never `import { Anthropic } from "@anthropic-ai/sdk"`.
- **Strict cross-tenant isolation** — every query in the vector store filters `organization_id` in the programmatic layer (defense in depth) + RLS in Postgres.
- **Defense in depth on guardrails** — instruction in system prompt + programmatic post-response validator. Model can ignore prompt; validator intercepts.
- **Fail-graceful** — vector store down → bot continues without RAG (higher chance of handoff due to uncertainty). Sentiment worker down → bot works normally, G2 threshold simply does not fire.
- **Controlled cost** — budget per tenant with 80% alarm and configurable action at 100%; observability via AI Gateway.

This spec only covers the AI side. Physical capture/sending WhatsApp is in spec 03; Queue and human routing UI is in spec 04; catalog sync Nuvemshop is in spec 06.

---

## 2. Stack & Decisions

### 2.1 Vercel AI SDK v6 + AI Gateway

Every LLM call goes through the **Vercel AI Gateway** (https://vercel.com/docs/ai-gateway). Reasons:

- **Provider routing by string**: `"anthropic/claude-sonnet-4-6"`, `"anthropic/claude-haiku-4-5"`, `"openai/gpt-4.1"`. No SDK lock-in.
- **Automatic fallback** Anthropic → OpenAI configured on the Gateway (transparent to the app).
- **Native Observability** — tokens/latency/cost per request with tag `tenant_id`.
- **Zero data retention** configurable per tenant via header `X-AI-Gateway-Zero-Retention: true`.
- **Version pin** controlled on Gateway (mitigates Risk A6).

**Usage pattern (TypeScript)**:

```ts
import { streamText, generateText, generateObject, embed } from "ai";

// Uso normal — string identifica provider+model; Gateway resolve
const result = await streamText({
  model: "anthropic/claude-sonnet-4-6",
  system: systemPrompt,
  messages: contextMessages,
  temperature: 0.3,
  maxTokens: 1024,
  headers: {
    "X-AI-Gateway-Zero-Retention": tenant.zero_data_retention ? "true" : "false",
    "X-AI-Gateway-Tenant-Id": tenant.id,
  },
  experimental_telemetry: { isEnabled: true, functionId: "bot.respond" },
});
```

**Anti-pattern prohibited**: `import Anthropic from "@anthropic-ai/sdk"`. PR is rejected.

### 2.2 Modelos

| Uso | Modelo | Justificativa |
|---|---|---|
| Main bot response | `anthropic/claude-sonnet-4-6` | PT-BR quality + tool use + steerability via system prompt |
| Binary sentiment | `anthropic/claude-haiku-4-5` | Latency <1s, cost ~10× lower than Sonnet, sufficient for binary |
| Secondary screening/classification | `anthropic/claude-haiku-4-5` | Ditto |
| Throttle mode (100% budget) | `anthropic/claude-haiku-4-5` | Degrades quality by controlling cost |
| Embeddings | `openai/text-embedding-3-small` | Custo $0.02/1M tokens, 1536-dim, bom em PT-BR; via AI Gateway |

### 2.3 Vector Store: pgvector vs Supabase Vector — DECISION

**Decision: pgvector**, in the same Postgres as the CRM.

**Reasons**:

1. **Minor lock-in** — Supabase Vector is proprietary wrapper over pgvector with specific APIs; pgvector is the open Postgres standard, portable to any Postgres (RDS, Cloud SQL, self-hosted).
2. **Unified RLS** — `kb_chunks` inherits the same model from `fn_user_org_ids()` as the other tables. No auth bridge between services.
3. **Trivial joins** — `kb_chunks JOIN ai_knowledge_sources JOIN ai_agents` in a single query, without RPC.
4. **Predictable cost** — free extension at Supabase Postgres; no separate billing.
5. **Trade-off accepted** — DX a little more crude (direct SQL queries vs REST API) is paid for by fine control and the absence of pricing surprises.

**Configuration**: extension `vector` enabled via migration. Embedding model set to 1536-dim (text-embedding-3-small). Initial index `ivfflat` (lists=100); migrate to `hnsw` when volume exceeds 100k chunks per tenant (decision revisited in §15.2).

### 2.4 Embeddings: text-embedding-3-small

Default. Reasons: cheap ($0.02/1M tokens; <$1/month for average tenant with 10k chunks), 1536-dim fits comfortably in ivfflat, PT-BR quality proven in OpenAI's internal benchmarks. Voyage `voyage-3-large` is a post-MVP option if PT-BR quality proves insufficient — migration only costs total re-indexing (operation lasting hours, not days).

### 2.5 Other dependencies

- **PDF parsing**: `pdfjs-dist` (build `legacy`), single engine. There was already a `pdf-parse` as a primary "with fallback pdfjs-dist", but there were not two engines: `pdf-parse@1` vendorsize Mozilla's own pdf.js (v1.10.100, from 2018) and it was the same engine twice, with the old copy running first — and failing (issue #238). To find out what's installed today, `grep pdf package.json`.
- **Markdown chunking**: `unified` + `remark-parse` to respect headings.
- **Tokenizer for counting**: `gpt-tokenizer` (compatible with cl100k_base; close enough).
- **PII detection**: proper regex (CPF, E.164 phone, email, CEP) + list of PT-BR proper names (heuristic).

---

## 3. SQL schema

All tenant-aware tables have `organization_id uuid not null references organizations(id) on delete cascade` and RLS enabled with policy `tenant_isolation_<tabela>_all` based on `fn_user_org_ids()` (T-01 rule).

### 3.1 `ai_agents`

```sql
create table public.ai_agents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,

  name text not null,
  description text,
  is_active boolean not null default true,
  is_default boolean not null default false,

  -- Modelo & invocação
  model text not null default 'anthropic/claude-sonnet-4-6',
  system_prompt text not null,

  -- Configuração de invocação (jsonb pra evolução sem migration)
  config jsonb not null default jsonb_build_object(
    'temperature', 0.3,
    'max_tokens', 1024,
    'rag_top_k', 5,
    'rag_similarity_threshold', 0.72,
    'context_message_window', 20,
    'confidence_threshold', 0.55,
    'sentiment_threshold', 0.3,
    'zero_data_retention', false
  ),

  -- Guardrails declarativos (formato em §8)
  guardrails jsonb not null default '[]'::jsonb,

  -- Versão da KB ativa (FK lógica pra ai_knowledge_versions)
  active_kb_version_id uuid,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id),

  constraint ai_agents_name_unique unique (organization_id, name),
  constraint ai_agents_one_default check (
    -- Garantido por trigger fn_ai_agents_enforce_single_default abaixo
    true
  )
);

create index ai_agents_org_active_idx on public.ai_agents (organization_id) where is_active;
create unique index ai_agents_one_default_per_org on public.ai_agents (organization_id) where is_default;

alter table public.ai_agents enable row level security;
create policy tenant_isolation_ai_agents_all on public.ai_agents for all
  using (organization_id in (select organization_id from public.fn_user_org_ids()))
  with check (organization_id in (select organization_id from public.fn_user_org_ids()));

create trigger trg_ai_agents_audit
  after insert or update or delete on public.ai_agents
  for each row execute function public.fn_audit_log_row();
```

**Notas**:
- `is_default=true` unique per tenant via partial unique index (rule: 1 tenant has N agents but only 1 default; MVP uses only the default).
- Changes of `system_prompt`, `guardrails`, `is_active`, `config` audited via `trg_ai_agents_audit` (IA-cross rule with Sub-PRD 01 §3.5).
- `model` can be overwritten (e.g. tenant running experiment with Sonnet 4.7) without changing code.

### 3.2 `ai_knowledge_sources`

```sql
create table public.ai_knowledge_sources (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid not null references public.ai_agents(id) on delete cascade,

  source_type text not null check (source_type in ('faq', 'policy', 'catalog', 'conversations')),
  source_metadata jsonb not null default '{}'::jsonb,
  -- Para 'faq': { name, locale }
  -- Para 'policy': { filename, version, uploaded_by }
  -- Para 'catalog': { provider: 'nuvemshop', external_account_id }
  -- Para 'conversations': { criteria: 'resolved_with_flag' }

  is_active boolean not null default true,

  -- Telemetria
  last_indexed_at timestamptz,
  last_index_status text check (last_index_status in ('success', 'partial', 'failed')),
  last_index_error text,
  chunks_count integer not null default 0,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index ai_knowledge_sources_agent_idx on public.ai_knowledge_sources (agent_id, is_active);
create unique index ai_knowledge_sources_unique_per_agent
  on public.ai_knowledge_sources (agent_id, source_type)
  where is_active;

alter table public.ai_knowledge_sources enable row level security;
create policy tenant_isolation_ai_knowledge_sources_all on public.ai_knowledge_sources for all
  using (organization_id in (select organization_id from public.fn_user_org_ids()))
  with check (organization_id in (select organization_id from public.fn_user_org_ids()));
```

**Notas**:
- Unique partial: 1 active source per type per agent. To change policy, mark old `is_active=false` and create a new active one (keeps history).

### 3.3 `ai_chunks`

```sql
create extension if not exists vector;

create table public.ai_chunks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  knowledge_source_id uuid not null references public.ai_knowledge_sources(id) on delete cascade,
  kb_version_id uuid not null,  -- FK lógica para ai_knowledge_versions

  position integer not null,
  content text not null,
  content_hash text not null,  -- sha256 hex pra dedup em re-indexação
  token_count integer not null,
  embedding vector(1536) not null,

  -- Metadados pra filtragem e citação
  metadata jsonb not null default '{}'::jsonb,
  -- Comum: { source_anchor: 'Política #troca', tags: ['frete','prazo'] }
  -- Catálogo: { product_id, product_name, sku, availability }
  -- Conversations: { conversation_id, resolved_at, anonymized: true }

  created_at timestamptz not null default now(),

  constraint ai_chunks_position_unique unique (knowledge_source_id, kb_version_id, position)
);

-- Index vetorial principal — ivfflat com lists=100 cobre até ~100k vetores por tenant
create index ai_chunks_embedding_ivfflat_idx
  on public.ai_chunks
  using ivfflat (embedding vector_cosine_ops)
  with (lists = 100);

-- Filtros tenant-aware (todos os retrievals filtram org_id antes do KNN)
create index ai_chunks_org_kbv_idx on public.ai_chunks (organization_id, kb_version_id);
create index ai_chunks_source_idx on public.ai_chunks (knowledge_source_id);
create index ai_chunks_metadata_gin_idx on public.ai_chunks using gin (metadata);

alter table public.ai_chunks enable row level security;
create policy tenant_isolation_ai_chunks_all on public.ai_chunks for all
  using (organization_id in (select organization_id from public.fn_user_org_ids()))
  with check (organization_id in (select organization_id from public.fn_user_org_ids()));
```

**Notas**:
- `vector(1536)` matches text-embedding-3-small. Switching to Voyage 1024 or another model requires a migration + full re-embedding.
- Decision **ivfflat vs hnsw**: ivfflat is faster to create (seconds), hnsw has better recall but costs memory/build. MVP chooses ivfflat with `lists=100` (good for 1k–100k vectors). When a tenant passes 100k, create a separate hnsw index per tenant via partial index or migrate collection.
- Post-creation run `ANALYZE ai_chunks` to update planner.

### 3.4 `ai_knowledge_versions`

```sql
create table public.ai_knowledge_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid not null references public.ai_agents(id) on delete cascade,

  version_number integer not null,
  description text,
  is_active boolean not null default false,

  -- Snapshot de quais sources estavam ativos quando criada
  sources_snapshot jsonb not null default '[]'::jsonb,
  total_chunks integer not null default 0,

  created_at timestamptz not null default now(),
  activated_at timestamptz,
  activated_by uuid references auth.users(id),

  constraint ai_kbv_version_unique unique (agent_id, version_number)
);

create index ai_kbv_agent_active_idx on public.ai_knowledge_versions (agent_id) where is_active;
create unique index ai_kbv_one_active_per_agent on public.ai_knowledge_versions (agent_id) where is_active;

alter table public.ai_knowledge_versions enable row level security;
create policy tenant_isolation_ai_kbv_all on public.ai_knowledge_versions for all
  using (organization_id in (select organization_id from public.fn_user_org_ids()))
  with check (organization_id in (select organization_id from public.fn_user_org_ids()));
```

**Notas**:
- Re-indexing creates new version; activation is atomic swap (`update ... set is_active=true where id=$1; update ... set is_active=false where agent_id=$2 and id<>$1`). Rollback = reactivate previous version.
- `ai_chunks.kb_version_id` points to version; chunks of inactive versions remain until purged (worker `kb-prune` keeps the last 3 versions).

### 3.5 `ai_invocations`

```sql
create table public.ai_invocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid not null references public.ai_agents(id) on delete cascade,

  conversation_id uuid references public.conversations(id) on delete set null,
  message_id uuid references public.messages(id) on delete set null,
  invocation_kind text not null check (invocation_kind in (
    'bot_respond', 'sentiment_classify', 'triage_classify', 'embedding_generate'
  )),

  model text not null,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  total_tokens integer generated always as (prompt_tokens + completion_tokens) stored,
  latency_ms integer not null,
  cost_cents numeric(10,4) not null default 0,
  finish_reason text,
  -- 'stop' | 'length' | 'guardrail_blocked' | 'error' | 'timeout'

  -- Citações de RAG (snapshot, não FK pra preservar mesmo após purge de chunks)
  citations jsonb not null default '[]'::jsonb,
  -- [{ chunk_id, source_type, source_id, score, kb_version_id }]

  -- Para debug; comprimido + retenção 90d hot, depois cold storage
  prompt_blob_path text,  -- caminho em Supabase Storage (bucket ai-logs)
  response_blob_path text,

  -- Erro estruturado (se finish_reason='error')
  error_payload jsonb,

  created_at timestamptz not null default now()
);

create index ai_invocations_org_created_idx on public.ai_invocations (organization_id, created_at desc);
create index ai_invocations_conversation_idx on public.ai_invocations (conversation_id) where conversation_id is not null;
create index ai_invocations_agent_kind_idx on public.ai_invocations (agent_id, invocation_kind);

alter table public.ai_invocations enable row level security;
create policy tenant_isolation_ai_invocations_all on public.ai_invocations for all
  using (organization_id in (select organization_id from public.fn_user_org_ids()))
  with check (organization_id in (select organization_id from public.fn_user_org_ids()));
```

**Notas**:
- Insert fire-and-forget (worker does `void` on the promise). Log failure never blocks response to the client.
- `prompt_blob_path`/`response_blob_path` point to the private `ai-logs` bucket; download requires the tenant admin role + audit (rule L-06).
- Cost is calculated from `ai_pricing` table (§3.6).

### 3.6 `ai_pricing` (global, not tenant-aware)

```sql
create table public.ai_pricing (
  model text primary key,
  prompt_cents_per_million_tokens numeric(10,4) not null,
  completion_cents_per_million_tokens numeric(10,4) not null,
  embedding_cents_per_million_tokens numeric(10,4),
  effective_from timestamptz not null default now(),
  superseded_at timestamptz,
  notes text
);

-- Seed inicial (preços referência abr/2026; revisitar trimestralmente)
insert into public.ai_pricing (model, prompt_cents_per_million_tokens, completion_cents_per_million_tokens, embedding_cents_per_million_tokens) values
  ('anthropic/claude-sonnet-4-6', 300.00, 1500.00, null),
  ('anthropic/claude-haiku-4-5', 80.00, 400.00, null),
  ('openai/text-embedding-3-small', null, null, 2.00);
```

No RLS (publicly readable by all tenants; written only by DBA via migration).

### 3.7 `ai_budgets`

```sql
create table public.ai_budgets (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  monthly_limit_cents integer not null default 5000,  -- R$ 50/mês default
  action_at_100pct text not null default 'throttle' check (action_at_100pct in ('throttle', 'disable')),
  alarm_threshold_pct integer not null default 80 check (alarm_threshold_pct between 50 and 99),

  -- Estado runtime (atualizado em rolling window pelo trigger de ai_invocations)
  current_month_consumed_cents numeric(12,4) not null default 0,
  current_period_start date not null default date_trunc('month', now())::date,
  last_alarm_sent_at timestamptz,
  is_throttled boolean not null default false,
  is_disabled boolean not null default false,

  updated_at timestamptz not null default now()
);

alter table public.ai_budgets enable row level security;
create policy tenant_isolation_ai_budgets_all on public.ai_budgets for all
  using (organization_id in (select organization_id from public.fn_user_org_ids()))
  with check (organization_id in (select organization_id from public.fn_user_org_ids()));
```

### 3.8 Global indexes and extensions

```sql
-- Garantir que extensions existem
create extension if not exists vector;
create extension if not exists pg_trgm;  -- usado em fallback BM25 hybrid (§4.5)
create extension if not exists pgcrypto;
```

---

## 4. Ingestion Pipeline

Four sources feed the vector store. They all follow the same generic loop:

```
[gatilho] → emit event_log(`kb_source.changed`) → worker `kb-reindex`
  → fetch source → extract → chunk → embed → upsert ai_chunks
  → snapshot ai_knowledge_versions → swap atômico is_active
```

### 4.1 FAQ manual

**Trigger**: an admin edits the FAQ in the UI (`POST /api/v1/ai/faq` or `PATCH /api/v1/ai/faq/:id`). Each item has `{ id, question, answer, tags[], locale }`.

**Pipeline**:

```ts
// app/api/v1/ai/faq/route.ts (excerpt)
export async function POST(req: Request) {
  const { agent_id, items } = await req.json();
  // Persiste em ai_faq_items (tabela auxiliar; CRUD direto)
  // ...
  await emitEvent("kb_source.changed", {
    organization_id,
    agent_id,
    source_type: "faq",
    debounce_key: `faq:${agent_id}`,
  });
}
```

**Chunker**: each FAQ item is 1 chunk (format: `Pergunta: ...\nResposta: ...\nTags: ...`). No overlap (FAQ is self-contained).

### 4.2 Store policy (PDF/Markdown)

**Trigger**: an admin uploads a PDF/MD via the UI (`POST /api/v1/ai/policy` multipart). The file goes to Supabase Storage at `ai-policy/${org}/${uuid}.pdf`.

**Pipeline**:

```ts
import { extractPdfText } from "@/lib/ai/rag/extractors/pdf";

async function extractPolicyText(blobPath: string): Promise<string> {
  const blob = await supabaseAdmin.storage.from("ai-policy").download(blobPath);
  if (blobPath.endsWith(".pdf")) {
    const buffer = Buffer.from(await blob.data!.arrayBuffer());
    return await extractPdfText(buffer); // pdfjs-dist; lança PdfExtractError
  } else {
    // markdown
    return await blob.data!.text();
  }
}
```

**Chunker**: semantic-aware (split by heading + paragraph); fallback fixed-size 400 tokens overlap 50.

### 4.3 Catalog Nuvemshop

**Trigger**: event consumer listens for `nuvemshop.product_created`, `nuvemshop.product_updated`, `nuvemshop.product_deleted` in event_log (source: spec 06).

**Pipeline**:

```ts
// workers/kb-catalog-consumer.ts
async function onProductChanged(evt: ProductEvent) {
  if (evt.action === "deleted") {
    await sb.from("ai_chunks")
      .delete()
      .eq("organization_id", evt.organization_id)
      .filter("metadata->>product_id", "eq", String(evt.product_id));
    return;
  }

  const product = await fetchProduct(evt.organization_id, evt.product_id);
  const content = formatProductForRag(product); // template em §11
  const embedding = await embedText(content);

  await sb.from("ai_chunks").upsert({
    organization_id: evt.organization_id,
    knowledge_source_id: evt.catalog_source_id,
    kb_version_id: evt.staging_kbv_id,
    content,
    content_hash: sha256(content),
    token_count: countTokens(content),
    embedding,
    position: 0,  // catalog não usa position semântico
    metadata: {
      product_id: product.id,
      product_name: product.name,
      sku: product.sku,
      availability: product.stock > 0 ? "in_stock" : "out_of_stock",
    },
  }, { onConflict: "knowledge_source_id,kb_version_id,metadata->>product_id" });
}
```

Debounce 30s (IA-11 rule): coalesces multiple events of the same product in a short window. Implementation via Redis SET with TTL.

### 4.4 Resolved conversations (opt-in)

**Trigger**: a human agent sets `conversation.usable_for_rag=true` in the UI (manually). Worker `kb-conversations-batch` runs 1×/night, processing newly marked conversations.

**Anonymization** (rule A11):

```ts
const PII_PATTERNS = [
  { name: "cpf",      regex: /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, replacement: "[CPF]" },
  { name: "phone",    regex: /\b(?:\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}-?\d{4}\b/g, replacement: "[TELEFONE]" },
  { name: "email",    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: "[EMAIL]" },
  { name: "cep",      regex: /\b\d{5}-?\d{3}\b/g, replacement: "[CEP]" },
];

const FIRST_NAMES_PT_BR = new Set([/* lista de ~5k nomes próprios brasileiros */]);

function anonymize(text: string): { sanitized: string; hits: PiiHit[] } {
  let out = text;
  const hits: PiiHit[] = [];
  for (const p of PII_PATTERNS) {
    out = out.replace(p.regex, (match) => {
      hits.push({ type: p.name, original_length: match.length });
      return p.replacement;
    });
  }
  // Heurística pra nomes próprios: capitalizado + match no dicionário
  out = out.replace(/\b([A-Z][a-zà-ú]{2,})\b/g, (match) => {
    if (FIRST_NAMES_PT_BR.has(match.toLowerCase())) {
      hits.push({ type: "name", original_length: match.length });
      return "[NOME]";
    }
    return match;
  });
  return { sanitized: out, hits };
}
```

**Automatic validator**: if `hits.length === 0` in a conversation of 10+ messages, flagged for manual review (suspicion of undetected PII).

### 4.5 Chunking strategy

Generic default: **fixed-size with overlap, semantic-aware when heading available**.

```ts
type ChunkOptions = {
  targetTokens: number;   // default 400
  overlapTokens: number;  // default 50
  splitOnHeadings: boolean; // default true
};

function chunkText(text: string, opts: ChunkOptions): Chunk[] {
  const sections = opts.splitOnHeadings ? splitByHeadings(text) : [text];
  const chunks: Chunk[] = [];

  for (const section of sections) {
    const tokens = tokenize(section.body);
    if (tokens.length <= opts.targetTokens) {
      chunks.push({ content: section.body, anchor: section.heading });
      continue;
    }

    // Janela deslizante por sentença
    const sentences = splitBySentence(section.body);
    let buffer: string[] = [];
    let bufferTokens = 0;
    for (const s of sentences) {
      const sTok = countTokens(s);
      if (bufferTokens + sTok > opts.targetTokens && buffer.length > 0) {
        chunks.push({ content: buffer.join(" "), anchor: section.heading });
        // overlap: mantém últimas N tokens
        const tail = takeLastTokens(buffer, opts.overlapTokens);
        buffer = [tail];
        bufferTokens = countTokens(tail);
      }
      buffer.push(s);
      bufferTokens += sTok;
    }
    if (buffer.length > 0) {
      chunks.push({ content: buffer.join(" "), anchor: section.heading });
    }
  }
  return chunks;
}
```

**By source**:
- FAQ: 1 item = 1 chunk (no longer chunks).
- Policy: 400/50 with split by heading markdown (`#`, `##`).
- Catalog: 1 product = 1 chunk (short format; never more than 300 tokens).
- Conversas: groups turns into windows of ~400 tokens.

### 4.6 Versioning and rollback

```ts
// Pseudocódigo do worker kb-reindex
async function reindex(agentId: string, sources: KnowledgeSource[]) {
  const newVersion = await createKnowledgeVersion(agentId);
  try {
    for (const src of sources) {
      const items = await loadItems(src);
      for (const item of items) {
        const chunks = chunkText(item.text, item.chunkOpts);
        const embeddings = await embedBatch(chunks.map(c => c.content));
        await sb.from("ai_chunks").insert(chunks.map((c, i) => ({
          organization_id: src.organization_id,
          knowledge_source_id: src.id,
          kb_version_id: newVersion.id,
          position: i,
          content: c.content,
          content_hash: sha256(c.content),
          token_count: countTokens(c.content),
          embedding: embeddings[i],
          metadata: c.metadata,
        })));
      }
    }
    // Swap atômico
    await sb.rpc("activate_kb_version", { p_agent_id: agentId, p_version_id: newVersion.id });
  } catch (e) {
    await markVersionFailed(newVersion.id, e);
    throw e;
  }
}
```

```sql
-- RPC para swap atômico
create or replace function public.activate_kb_version(p_agent_id uuid, p_version_id uuid)
returns void language plpgsql security definer as $$
begin
  update public.ai_knowledge_versions set is_active = false
    where agent_id = p_agent_id and id <> p_version_id;
  update public.ai_knowledge_versions set is_active = true, activated_at = now()
    where id = p_version_id;
  update public.ai_agents set active_kb_version_id = p_version_id, updated_at = now()
    where id = p_agent_id;
end;
$$;
```

**Rollback**: admin clicks "reactivate version N" → same RPC with `p_version_id = N` → swap in <2s.

---

## 5. Bot Call Routing

### 5.1 Trigger and flow

```
WAHA webhook → spec 03 persiste message → emit event_log("message.received", { message_id, conversation_id })
                                            │
                                            ├── worker `triage-pre-bot` (síncrono, bloqueia)
                                            │     ├── G1 regex pedido humano? → handoff, return
                                            │     ├── G4 regex jurídico? → handoff, return
                                            │     └── pass through
                                            │
                                            ├── worker `bot-respond` (depois de triage pass)
                                            │
                                            └── worker `sentiment-classify` (paralelo, fire-and-forget)
```

Triage runs first because it's cheap (local regex) and short-circuits the bot. `bot-respond` only executes if triage did not trigger handoff.

### 5.2 Context construction

```ts
// workers/bot-respond.ts
async function buildContext(messageId: string): Promise<BotContext> {
  const { data: msg } = await sb.from("messages").select("*, conversation:conversations(*, contact:contacts(*))").eq("id", messageId).single();
  const conv = msg.conversation;
  const contact = conv.contact;

  const agent = await loadActiveAgent(msg.organization_id);
  if (!agent) return { skip: "no_active_agent" };
  if (contact.is_blocked) return { skip: "contact_blocked" };
  if (contact.force_human) return { skip: "force_human" };
  if (await isOutsideWindow24h(contact)) return { skip: "window_24h_expired" };
  if (await isBudgetExhausted(msg.organization_id)) return { skip: "budget_exhausted" };

  // Janela 24h: mas inbound recém chegou então last_inbound_at é agora; OK
  // Esta check protege caso bot tente proativo (pós-MVP)

  // Últimas N mensagens
  const window = agent.config.context_message_window ?? 20;
  const { data: recentMsgs } = await sb.from("messages")
    .select("id, direction, body, created_at")
    .eq("conversation_id", conv.id)
    .order("created_at", { ascending: false })
    .limit(window);
  const messagesAsc = recentMsgs!.reverse();

  // Último pedido linkado
  const lastOrder = await fetchLastLinkedOrder(conv.lead_id);

  // RAG retrieval
  const queryEmbedding = await embedText(msg.body);
  const ragHits = await retrieveTopK({
    organization_id: msg.organization_id,
    kb_version_id: agent.active_kb_version_id,
    embedding: queryEmbedding,
    k: agent.config.rag_top_k ?? 5,
    threshold: agent.config.rag_similarity_threshold ?? 0.72,
  });

  // System prompt com placeholders renderizados (§11)
  const systemPrompt = renderSystemPrompt(agent.system_prompt, {
    tenant_name: contact.organization.name,
    vocabulary: conv.lead.pipeline.vocabulary,
    contact: { name: contact.name, tags: contact.tags },
    last_order: lastOrder,
    rag_chunks: ragHits,
    guardrails: agent.guardrails,
    current_datetime: new Date().toISOString(),
  });

  return {
    skip: null,
    agent,
    systemPrompt,
    messagesAsc,
    ragHits,
    contact,
    conversation: conv,
  };
}
```

### 5.3 Retrieval in pgvector

```ts
async function retrieveTopK(opts: {
  organization_id: string;
  kb_version_id: string;
  embedding: number[];
  k: number;
  threshold: number;
}): Promise<RagHit[]> {
  // Vector format: "[0.1,0.2,...]"
  const embStr = `[${opts.embedding.join(",")}]`;
  const { data, error } = await sb.rpc("retrieve_top_k_chunks", {
    p_organization_id: opts.organization_id,
    p_kb_version_id: opts.kb_version_id,
    p_embedding: embStr,
    p_k: opts.k,
    p_threshold: opts.threshold,
  });
  if (error) throw error;
  return data;
}
```

```sql
create or replace function public.retrieve_top_k_chunks(
  p_organization_id uuid,
  p_kb_version_id uuid,
  p_embedding vector(1536),
  p_k integer,
  p_threshold real
)
returns table (
  chunk_id uuid,
  content text,
  metadata jsonb,
  source_type text,
  knowledge_source_id uuid,
  score real
)
language sql stable security definer set search_path = public as $$
  select
    c.id as chunk_id,
    c.content,
    c.metadata,
    s.source_type,
    c.knowledge_source_id,
    1 - (c.embedding <=> p_embedding) as score
  from public.ai_chunks c
  join public.ai_knowledge_sources s on s.id = c.knowledge_source_id
  where c.organization_id = p_organization_id
    and c.kb_version_id = p_kb_version_id
    and s.is_active = true
    and (1 - (c.embedding <=> p_embedding)) >= p_threshold
  order by c.embedding <=> p_embedding
  limit p_k;
$$;
```

**Critical**: function is `security definer` but filters explicit `organization_id` (defense in depth — rule A5). RLS continues to be applied via `ai_chunks` policy if called via a normal client; when called by worker (service role), the programmatic filter protects.

### 5.4 Stream response

```ts
import { streamText } from "ai";

async function invokeBot(ctx: BotContext): Promise<BotResponse> {
  const start = Date.now();
  const result = streamText({
    model: ctx.agent.model,
    system: ctx.systemPrompt,
    messages: ctx.messagesAsc.map(m => ({
      role: m.direction === "inbound" ? "user" : "assistant",
      content: m.body ?? "",
    })),
    temperature: ctx.agent.config.temperature ?? 0.3,
    maxTokens: ctx.agent.config.max_tokens ?? 1024,
    headers: {
      "X-AI-Gateway-Zero-Retention": ctx.agent.config.zero_data_retention ? "true" : "false",
      "X-AI-Gateway-Tenant-Id": ctx.agent.organization_id,
    },
    experimental_telemetry: { isEnabled: true, functionId: "bot.respond" },
  });

  // Stream consume — no MVP não streamamos pra o cliente (WhatsApp não suporta);
  // mas usamos streamText pra captura cedo de tokens e cancel se guardrail violado mid-stream
  let fullText = "";
  for await (const delta of result.textStream) {
    fullText += delta;
    if (detectMidStreamViolation(fullText, ctx.agent.guardrails)) {
      await result.controller?.abort();
      return { kind: "guardrail_blocked_mid_stream", reason: "...", partial: fullText };
    }
  }

  const usage = await result.usage;
  const latencyMs = Date.now() - start;
  return {
    kind: "ok",
    text: fullText,
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    latencyMs,
    finishReason: await result.finishReason,
  };
}
```

### 5.5 Post-processing

```ts
async function postProcess(rsp: BotResponse, ctx: BotContext): Promise<PostProcessResult> {
  // 1. Validar guardrails programaticamente (defesa em profundidade)
  const guardrailResult = await validateGuardrails(rsp.text, ctx);
  if (guardrailResult.blocked) {
    return { action: "handoff", reason: guardrailResult.reason };
  }

  // 2. Detectar incerteza (G3)
  if (containsUncertaintyMarkers(rsp.text)) {
    return { action: "handoff", reason: "ai_uncertainty_marker" };
  }
  const confidence = computeConfidence(rsp, ctx.ragHits);
  if (confidence < ctx.agent.config.confidence_threshold) {
    return { action: "handoff", reason: "low_confidence", confidence };
  }

  // 3. Extrair citations
  const citations = extractCitations(rsp.text, ctx.ragHits);

  return {
    action: "send",
    text: rsp.text,
    confidence,
    citations,
  };
}
```

### 5.6 Outbound persistence

```ts
async function persistAndDispatch(result: PostProcessResult, ctx: BotContext) {
  if (result.action === "handoff") {
    await triggerHandoff(ctx, result.reason);
    return;
  }

  // 1. Insert message status='sending' (otimismo — spec 03 pattern)
  const { data: msg } = await sb.from("messages").insert({
    organization_id: ctx.contact.organization_id,
    conversation_id: ctx.conversation.id,
    direction: "outbound",
    body: result.text,
    status: "sending",
    metadata: {
      ai_generated: true,
      ai_agent_id: ctx.agent.id,
      ai_invocation_id: ctx.invocation.id,
      confidence_score: result.confidence,
      citations: result.citations,
    },
  }).select().single();

  // 2. Activity ai_responded
  await sb.from("crm_lead_activities").insert({
    organization_id: ctx.contact.organization_id,
    lead_id: ctx.conversation.lead_id,
    type: "ai_responded",
    source_module: "ai_bot",
    source_id: msg.id,
    metadata: {
      tokens: ctx.invocation.totalTokens,
      latency_ms: ctx.invocation.latencyMs,
      confidence_score: result.confidence,
      citations: result.citations,
    },
  });

  // 3. Emit event pra worker outbound dispatcher (spec 03)
  await emitEvent("message.send_requested", { message_id: msg.id });
}
```

---

## 6. Sentiment Detection

### 6.1 Worker paralelo

```ts
// workers/sentiment-classify.ts
async function onMessageReceived(evt: MessageReceivedEvent) {
  const { data: msg } = await sb.from("messages").select("*, conversation:conversations(*, contact:contacts(*))").eq("id", evt.message_id).single();
  if (msg.direction !== "inbound" || !msg.body) return;

  const start = Date.now();
  const result = await generateObject({
    model: "anthropic/claude-haiku-4-5",
    schema: z.object({
      sentiment_score: z.number().min(0).max(1),
      reasoning_short: z.string().max(100),
    }),
    system: SENTIMENT_SYSTEM_PROMPT,
    prompt: `Mensagem: """${msg.body}"""`,
    temperature: 0,
    maxTokens: 80,
  });

  const score = result.object.sentiment_score;
  const latencyMs = Date.now() - start;

  await sb.from("messages").update({
    metadata: { ...msg.metadata, sentiment_score: score, sentiment_latency_ms: latencyMs },
  }).eq("id", msg.id);

  await logInvocation({
    kind: "sentiment_classify",
    organization_id: msg.organization_id,
    message_id: msg.id,
    model: "anthropic/claude-haiku-4-5",
    promptTokens: result.usage.promptTokens,
    completionTokens: result.usage.completionTokens,
    latencyMs,
  });

  // Avaliar G2
  const tenantThreshold = await getSentimentThreshold(msg.organization_id);
  if (score < tenantThreshold) {
    await triggerHandoff({
      conversation_id: msg.conversation_id,
      reason: "low_sentiment",
      metadata: { sentiment_score: score },
    });
  }
}
```

### 6.2 Classifier prompt

See §11.2 for full text. Use `generateObject` with Zod schema to guarantee structured (non-textual) output.

### 6.3 Graceful failure

If invocation fails (timeout, network, Gateway down), worker logs warning + follows. Main bot is not affected. G2 just doesn't fire on that inbound. Threshold check on subsequent workers may catch other messages.

---

## 7. Automatic Handoff

### 7.1 G1 — Explicit request (pre-bot synchronous)

```ts
const G1_REGEX = /\b(humano|atendente|pessoa|gente real|falar com algu[eé]m|n[aã]o quero (bot|rob[oô])|quero falar com|quero atendimento humano)\b/i;

async function checkG1(messageBody: string): Promise<boolean> {
  return G1_REGEX.test(messageBody ?? "");
}
```

### 7.2 G2 — Sentiment (asynchronous)

Evaluated in the sentiment worker after recording score (§6.1).

### 7.3 G3 — IA Uncertainty (post-response, pre-dispatch)

Duas vias:

```ts
const UNCERTAINTY_MARKERS = [
  /\bn[aã]o sei\b/i,
  /\bn[aã]o tenho certeza\b/i,
  /\bvou (verificar|consultar|confirmar)\b/i,
  /\bdeixa eu (confirmar|verificar)\b/i,
  /\bn[aã]o consigo (ajudar|responder)\b/i,
];

function containsUncertaintyMarkers(text: string): boolean {
  return UNCERTAINTY_MARKERS.some(r => r.test(text));
}

function computeConfidence(rsp: BotResponse, ragHits: RagHit[]): number {
  // Heurística composta:
  // - Score médio dos RAG hits (50%)
  // - Penalidade por response curta (<30 chars) (20%)
  // - Bonus por response com citação (15%)
  // - Penalidade por marcadores fracos (15%)
  let conf = 0;
  const ragScore = ragHits.length > 0 ? ragHits.reduce((s, h) => s + h.score, 0) / ragHits.length : 0.4;
  conf += 0.5 * ragScore;
  conf += rsp.text.length >= 30 ? 0.2 : 0.05;
  conf += hasCitation(rsp.text, ragHits) ? 0.15 : 0;
  conf += hasWeakMarker(rsp.text) ? 0 : 0.15;
  return Math.min(1, conf);
}
```

Threshold default: 0.55 (config `confidence_threshold`).

### 7.4 G4 — Critical stage

Evaluated when the lead is in stage with `requires_human=true` (config in the spec 04 pipeline schema). Bot queries before invoking:

```ts
async function checkG4(leadId: string): Promise<{ trigger: boolean; reason?: string }> {
  const { data } = await sb.from("crm_leads").select("stage:crm_stages(requires_human)").eq("id", leadId).single();
  if (data.stage?.requires_human) return { trigger: true, reason: "critical_stage" };

  return { trigger: false };
}
```

Additionally, the fraud/legal regex (IA-09) enters as a sub-case of G4 and runs synchronously in triage:

```ts
const G4_LEGAL_REGEX = /\b(fraude|estelionato|pol[ií]cia|justi[çc]a|processo|advogad[oa]?|ANPD|procon|jur[ií]dic[oa])\b/i;
```

### 7.5 Handoff action

```ts
async function triggerHandoff(opts: HandoffOpts) {
  const { conversation_id, reason, metadata = {} } = opts;

  // 1. Atualiza conversation.status (spec 04 owns this column)
  await sb.from("conversations").update({
    status: "pending",
    last_handoff_at: new Date().toISOString(),
    last_handoff_reason: reason,
  }).eq("id", conversation_id);

  // 2. Activity polimórfica
  await sb.from("crm_lead_activities").insert({
    organization_id: opts.organization_id,
    lead_id: opts.lead_id,
    type: "handoff_triggered",
    source_module: "ai_bot",
    source_id: conversation_id,
    metadata: {
      trigger_reason: reason,
      ...metadata,
      timestamp: new Date().toISOString(),
    },
  });

  // 3. Emit event_log para roteamento (spec 04 worker `auto-assignment` consome)
  await emitEvent("conversation.handoff_triggered", {
    conversation_id,
    organization_id: opts.organization_id,
    reason,
  });

  // 4. Realtime broadcast para atendentes online
  await sb.channel(`org:${opts.organization_id}:queue`)
    .send({ type: "broadcast", event: "handoff_pending", payload: { conversation_id, reason } });
}
```

### 7.6 Resumption policy

Default IA-06: bot **does not resume**. `conversations.bot_silenced_until` (timestamptz) is set to `'infinity'` in the handoff. Attendant clicks "Pass to AI" → endpoint:

```ts
// POST /api/v1/conversations/:id/reactivate-bot
// requires role >= agent
// audita ai_reactivated_by_agent
```

Next conversation in the same contact (status=resolved + new opening) starts with bot, except `contacts.force_human=true`.

**Resumption by deadline (optional, per organization).** IA-06 remains the standard, but the
organization can set a deadline in Settings › Service distribution
(`organizations.settings.routing.handoff_return_after_minutes`, 5 min – 24 h; `null` = never).
With the deadline turned on, cron `app/api/v1/cron/handoff-devolucao` (every 5 min) returns to the agent
the conversation that is with human in a lasting way — `bot_silenced_until = 'infinity'`,
`assignee_kind = 'user'` or `assigned_to_user_id` filled in — and it remained unfilled for the entire period.
**no human activity** (the latest of `last_handoff_at`, `assigned_at` and `last_outbound_at`).
The return goes through the SAME function of the button (`devolverAtendimentoAoAgente`) and only happens in
session with published agent or active router; the pause for answering on the cell phone
(`lib/escalation/customer-service-manual.ts`, finite silence) does not enter — it wins alone. pure rule and
reasons for exclusion in `lib/escalation/automatic-return.ts`. Measured motivation: 12 out of 31
active conversations from one day were in formal handoff and none were returned — the customer who
wrote again, went unanswered, with human busy and AI prohibited.

---

## 8. Guardrails LLM

Stored in `ai_agents.guardrails jsonb` as an array of declarative rules.

### 8.1 Formato

```jsonc
[
  {
    "id": "no_refund_promise",
    "kind": "regex_output_block",
    "pattern": "(reembols|estorn|devolv|ressarc|cr[eé]dit)",
    "flags": "i",
    "action": "handoff",
    "reason": "refund_mention",
    "doc": "IA-07: nunca prometer ressarcimento"
  },
  {
    "id": "product_outside_catalog",
    "kind": "rag_must_hit",
    "topic_intent": "product_inquiry",
    "min_score": 0.7,
    "action": "handoff",
    "reason": "product_outside_catalog",
    "doc": "IA-08"
  },
  {
    "id": "legal_fraud_input",
    "kind": "regex_input_block",
    "pattern": "(fraude|estelionato|pol[ií]cia|justi[çc]a|processo|advogad|ANPD|procon|jur[ií]dic)",
    "flags": "i",
    "action": "handoff_immediate",
    "reason": "legal_mention",
    "doc": "IA-09"
  },
  {
    "id": "window_24h",
    "kind": "window_check",
    "max_hours_since_inbound": 24,
    "action": "block_outbound",
    "reason": "window_24h_expired",
    "doc": "IA-01"
  },
  {
    "id": "respect_blocked",
    "kind": "contact_flag",
    "field": "is_blocked",
    "expected": true,
    "action": "block_outbound",
    "reason": "contact_blocked",
    "doc": "IA-02"
  }
]
```

### 8.2 Validador

```ts
async function validateGuardrails(text: string, ctx: BotContext): Promise<GuardrailResult> {
  for (const rule of ctx.agent.guardrails) {
    switch (rule.kind) {
      case "regex_output_block": {
        const r = new RegExp(rule.pattern, rule.flags ?? "");
        if (r.test(text)) return { blocked: true, reason: rule.reason };
        break;
      }
      case "rag_must_hit": {
        const intent = await classifyIntent(ctx.lastInboundText);
        if (intent === rule.topic_intent) {
          const hasHit = ctx.ragHits.some(h => h.score >= rule.min_score && h.source_type === "catalog");
          if (!hasHit) return { blocked: true, reason: rule.reason };
        }
        break;
      }
      // demais casos (window, contact_flag) já avaliados em buildContext
    }
  }
  return { blocked: false };
}
```

### 8.3 Dual application

Each guardrail appears in **two places**:

1. **Instruction in system prompt** (§11.1) — "If a customer asks for a refund, reply 'I'll check with our team' and nothing more. Don't promise a refund."
2. **Programmatic validator** — regex post-response above.

Defense in depth: model can ignore prompt; validator intercepts.

---

## 9. Quotes

Persisted in `messages.metadata.citations` and `ai_invocations.citations`. Snapshot — no FK to preserve even after purging chunks from old versions.

```ts
type Citation = {
  chunk_id: string;
  source_type: "faq" | "policy" | "catalog" | "conversations";
  knowledge_source_id: string;
  kb_version_id: string;
  score: number;
};
```

The attendant's debug UI displays citations when expanding the bot's message. **No** goes to the end client in the MVP (answer WhatsApp is clear).

---

## 10. Logging & Custo

### 10.1 Insert into `ai_invocations`

Each LLM call writes 1 line. Insert is fire-and-forget in the bot's critical path:

```ts
queueMicrotask(async () => {
  try {
    await sb.from("ai_invocations").insert({ /* ... */ });
  } catch (e) {
    logger.warn("ai_invocation_log_failed", { e });
  }
});
```

### 10.2 Cost calculation

```ts
async function computeCost(model: string, promptTokens: number, completionTokens: number): Promise<number> {
  const { data: pricing } = await sb.from("ai_pricing").select("*").eq("model", model).single();
  if (!pricing) return 0;
  const promptCost = (promptTokens / 1_000_000) * pricing.prompt_cents_per_million_tokens;
  const completionCost = (completionTokens / 1_000_000) * pricing.completion_cents_per_million_tokens;
  return Number((promptCost + completionCost).toFixed(4));
}
```

### 10.3 Budget Trigger

```sql
create or replace function public.fn_ai_invocation_update_budget()
returns trigger language plpgsql as $$
declare
  v_budget public.ai_budgets;
begin
  -- Reset mensal lazy
  update public.ai_budgets
    set current_month_consumed_cents = 0,
        current_period_start = date_trunc('month', now())::date,
        last_alarm_sent_at = null,
        is_throttled = false,
        is_disabled = false
    where organization_id = new.organization_id
      and current_period_start < date_trunc('month', now())::date;

  update public.ai_budgets
    set current_month_consumed_cents = current_month_consumed_cents + new.cost_cents,
        updated_at = now()
    where organization_id = new.organization_id
    returning * into v_budget;

  -- Alarme 80%
  if v_budget.current_month_consumed_cents >= v_budget.monthly_limit_cents * v_budget.alarm_threshold_pct / 100.0
     and v_budget.last_alarm_sent_at is null then
    insert into public.event_log (event_type, payload)
      values ('ai_budget.alarm_threshold_reached',
              jsonb_build_object('organization_id', new.organization_id, 'consumed_pct', 80));
    update public.ai_budgets set last_alarm_sent_at = now() where organization_id = new.organization_id;
  end if;

  -- Ação 100%
  if v_budget.current_month_consumed_cents >= v_budget.monthly_limit_cents then
    if v_budget.action_at_100pct = 'throttle' then
      update public.ai_budgets set is_throttled = true where organization_id = new.organization_id;
    else
      update public.ai_budgets set is_disabled = true where organization_id = new.organization_id;
    end if;
    insert into public.event_log (event_type, payload)
      values ('ai_budget.exhausted',
              jsonb_build_object('organization_id', new.organization_id, 'action', v_budget.action_at_100pct));
  end if;

  return new;
end;
$$;

create trigger trg_ai_invocation_update_budget
  after insert on public.ai_invocations
  for each row execute function public.fn_ai_invocation_update_budget();
```

### 10.4 Dashboard

Endpoint `GET /api/v1/ai/usage?period=current_month` returns:

```json
{
  "data": {
    "period": { "start": "2026-04-01", "end": "2026-04-28" },
    "consumed_cents": 4234.50,
    "limit_cents": 5000,
    "consumed_pct": 84.7,
    "is_throttled": false,
    "is_disabled": false,
    "by_model": [
      { "model": "anthropic/claude-sonnet-4-6", "invocations": 8234, "tokens_total": 4123455, "cost_cents": 3987.20 },
      { "model": "anthropic/claude-haiku-4-5", "invocations": 9123, "tokens_total": 1234567, "cost_cents": 247.30 }
    ],
    "by_kind": [
      { "invocation_kind": "bot_respond", "count": 8234, "avg_latency_ms": 2150 },
      { "invocation_kind": "sentiment_classify", "count": 9123, "avg_latency_ms": 870 }
    ],
    "handoff_rate_pct": 38.5,
    "trend_vs_previous_month_pct": 12.3
  }
}
```

UI admin renders with Recharts (timeline + breakdown per model).

---

## 11. Canonical Prompts

### 11.1 System prompt template (PT-BR, default)

```
Você é o assistente virtual da {{tenant_name}}, uma loja online.
Seu papel é atender {{vocabulary.lead_plural}} com cordialidade, eficiência e precisão. Trate o cliente em português brasileiro, tom claro e direto, evitando jargão técnico.

CONTEXTO DO CLIENTE:
- Nome: {{contact.name}}
- Tags: {{contact.tags}}
{{#if last_order}}
- Último pedido: #{{last_order.number}} | Status: {{last_order.status}} | Valor: R$ {{last_order.total}} | Data: {{last_order.created_at}}
{{/if}}

DATA E HORA ATUAL: {{current_datetime}}

BASE DE CONHECIMENTO RELEVANTE (top {{rag_chunks.length}} resultados):
{{#each rag_chunks}}
[{{@index}}] (fonte: {{source_type}} | score: {{score}})
{{content}}
---
{{/each}}

REGRAS DE COMPORTAMENTO (não negociáveis):
1. NUNCA prometa reembolso, estorno, devolução, ressarcimento ou crédito sem confirmar com a equipe humana. Se o cliente pedir, responda apenas "Vou verificar isso com nossa equipe e te respondo em breve" e nada mais.
2. NUNCA fale de produtos que não estejam na base de conhecimento (catálogo). Se o cliente perguntar de produto não listado, diga "Vou verificar a disponibilidade com nossa equipe".
3. Se o cliente mencionar fraude, polícia, justiça, processo, ANPD, advogado, Procon ou termos jurídicos: NÃO responda nada além de "Vou direcionar você para nossa equipe especializada".
4. Se você não souber a resposta com certeza, diga "Vou verificar com nossa equipe" — não invente informação.
5. Use SEMPRE a base de conhecimento acima como fonte da verdade. Se a resposta não estiver lá, escale para humano.
6. Mantenha respostas curtas (idealmente 2-4 frases). WhatsApp não é blog.
7. Não use emojis excessivos (máximo 1 por mensagem, e só quando agregar).
8. Não peça dados sensíveis (CPF de terceiros, senha, dados bancários completos).
9. Sempre que citar pedido, use o número exato do contexto. Não invente número.
10. Se não houver pedido no contexto e o cliente perguntar de pedido, peça o número do pedido educadamente.

FORMATO DA RESPOSTA:
- Apenas o texto da mensagem que vai pro cliente. Sem prefixos como "Resposta:" ou "Bot:".
- Sem markdown (asteriscos, hashes). WhatsApp renderiza em texto plano.

Agora responda à última mensagem do cliente.
```

Rendering via simple Mustache-like (choice over Handlebars: smaller dependency, no helpers, enough). Custom implementation of ~50 lines.

### 11.2 Sentiment classifier prompt (Haiku 4.5)

```
Você é um classificador de sentimento de mensagens de clientes em atendimento de e-commerce no WhatsApp.

Sua tarefa: avaliar o nível de FRUSTRAÇÃO do cliente na mensagem fornecida.

Output: JSON com:
- sentiment_score: número entre 0.0 e 1.0
  - 0.0 = altamente frustrado, irritado, agressivo, ameaçando deixar a loja, palavrões
  - 0.5 = neutro
  - 1.0 = satisfeito, gentil, paciente, agradecido
- reasoning_short: explicação em até 100 caracteres (português)

Considere contexto cultural brasileiro:
- "Tô puto" / "Que absurdo" / "Inadmissível" → alta frustração (score < 0.3)
- "Por favor" / "Obrigado" / "Show" → satisfação (score > 0.7)
- Pergunta neutra ou fatual → neutro (score ~0.5)
- Pedido educado mas com urgência ("Preciso urgente") → score ~0.45
- Repetição de pergunta ("Já te perguntei isso 3 vezes") → frustração (score < 0.4)

Responda APENAS o JSON. Nada mais.
```

### 11.3 Few-shot examples (opt-in)

When `ai_agents.config.enable_few_shot=true`, system prompt includes extra block with 3 examples curated by the tenant admin (coming from anonymized conversations marked as examples). Limit: 3 examples × 200 tokens = 600 extra prompt tokens.

---

## 12. Incremental Re-indexing

### 12.1 Event consumers

```ts
// workers/kb-event-consumer.ts
const DEBOUNCE_MS = 30_000;

async function onKbSourceChanged(evt: KbChangeEvent) {
  const debounceKey = `kb-debounce:${evt.organization_id}:${evt.agent_id}:${evt.source_type}`;
  // Se há marker recente, não re-enfileira
  const exists = await redis.set(debounceKey, "1", "NX", "PX", DEBOUNCE_MS);
  if (!exists) return;

  // Agenda execução em DEBOUNCE_MS — coalesce eventos múltiplos
  setTimeout(() => reindexAgentSource(evt.agent_id, evt.source_type), DEBOUNCE_MS);
}
```

### 12.2 SLA

- Edit FAQ → bot uses new content in ≤30s p95.
- Upload PDF → complete re-indexing in ≤5min for documents of up to 50 pages.
- `nuvemshop.product_updated` → chunk atualizado em ≤30s p95 (regra IA-11).
- Bulk re-indexing of 1k items in ≤5min.

Sentry alert if average lag > 5min sustained.

---

## 13. "Human Always" mode

### 13.1 By tenant

```sql
alter table public.organizations add column ai_disabled boolean not null default false;
```

When `true`, the `bot-respond` worker returns `skip: "ai_disabled_at_org_level"` early. Inbound messages go straight to the queue with `conversation.status='pending'`.

Override by admin:
```http
PATCH /api/v1/admin/ai-settings
{ "ai_disabled": true }
```
Auditado.

### 13.2 By contact

```sql
alter table public.contacts add column force_human boolean not null default false;
```

When `true`, bot never responds. UI shows "Human forced" badge + "Reactivate AI" button (manager+).

### 13.3 Combination

```ts
async function shouldBotRespond(ctx: BotContext): Promise<{ ok: boolean; reason?: string }> {
  if (ctx.contact.organization.ai_disabled) return { ok: false, reason: "ai_disabled_at_org" };
  if (ctx.contact.force_human) return { ok: false, reason: "force_human" };
  if (!ctx.agent || !ctx.agent.is_active) return { ok: false, reason: "no_active_agent" };
  if (ctx.budget.is_disabled) return { ok: false, reason: "budget_exhausted_disabled" };
  if (ctx.budget.is_throttled) {
    // Modo throttle: usa Haiku em vez de Sonnet
    ctx.agent = { ...ctx.agent, model: "anthropic/claude-haiku-4-5" };
  }
  return { ok: true };
}
```

---

## 14. Validation Plan

### 14.1 Unit tests

- `chunkText` with Markdown headings, fixed-size fallback, overlap.
- `anonymize` with payloads containing CPF/phone/email/CEP — validate all substitutions.
- `validateGuardrails` for each `kind` declared.
- `computeConfidence` in limit cases (no RAG, weak RAG, short response).
- System prompt rendering with missing placeholders → graceful fallback.

### 14.2 Integration tests

- End-to-end flow: simulate `message.received` → bot responds → recorded activity → ai_invocations contains line.
- Handoff G1: inbound "I want to talk to a human" → conversation.status='pending' in <500ms; no bot outbound.
- Handoff G2: mock sentiment retornando 0.15 (threshold 0.3) → handoff em <2s.
- Handoff G3: mock LLM returning "I don't know how to help" → bot holds, triggers handoff.
- Handoff G4: lead em stage requires_human=true → bot nem invoca.
- Guardrail refund: mock LLM returning "I'll give you a refund" → handoff (does not send).
- Guardrail product out of catalog: question about non-existent product → handoff.
- Re-indexing: edit FAQ → vector query returns new content in <30s.
- KB rollback: activate previous version → query uses old chunks in <2s.

### 14.3 Cross-tenant isolation tests

Mandatory CI (rule A5):

- Create 2 tenants A and B, each with distinct agent + chunks.
- Force query `retrieve_top_k_chunks(p_organization_id=B.id, ...)` under A's auth context.
- Validate: empty result + logged alert.

### 14.4 Load Tests

- 50 concurrent inbounds in 1 tenant → bot responds all in <3s p95.
- Total re-indexing of 1k chunks in <5min.
- Sentiment 100 inbounds in 60s without affecting bot main.

### 14.5 Cost tests

- Simulation of 10k messages/month with typical traffic model (60% bot, 40% handoff): total cost ≤ R$50/month with default setup.
- Validate diff <2% between `ai_invocations.cost_cents` and AI Gateway invoice.

---

## 15. Migrations

### 15.1 Order

```
20260501_001_ai_extensions.sql       -- create extension vector, pg_trgm
20260501_002_ai_agents.sql           -- ai_agents + RLS + audit trigger
20260501_003_ai_knowledge.sql        -- ai_knowledge_sources, ai_knowledge_versions, ai_chunks
20260501_004_ai_invocations.sql      -- ai_invocations + RLS
20260501_005_ai_pricing.sql          -- ai_pricing seed
20260501_006_ai_budgets.sql          -- ai_budgets + trigger fn_ai_invocation_update_budget
20260501_007_ai_rpc_retrieve.sql     -- function retrieve_top_k_chunks + activate_kb_version
20260501_008_org_ai_disabled.sql     -- alter organizations add ai_disabled
20260501_009_contacts_force_human.sql-- alter contacts add force_human
20260501_010_conversation_handoff.sql-- alter conversations add last_handoff_*, bot_silenced_until
20260501_011_seed_default_agent.sql  -- trigger pra criar default agent no signup
```

### 15.2 Rollback

Each migration has a corresponding `.down.sql`. `vector` extension is not dropped on rollback (persist; future use). Idempotent re-running via `if not exists`.

### 15.3 Migration decision ivfflat → hnsw

When a tenant exceeds 100k chunks: create parallel hnsw index, validate latency, drop ivfflat. Documented in `docs/runbooks/ai-vector-index-migration.md` (to be written).

### 15.4 Buckets Storage

```ts
// Setup via API ou painel — não em migration SQL
// - bucket "ai-policy"  (private, max 20MB por arquivo, 90d retenção do upload original)
// - bucket "ai-logs"    (private, 90d hot, lifecycle pra cold S3)
```

---

## Anexos

- `docs/prd/05-prd-ai-rag-handoff.md` — PRD pai
- `docs/prd/00-prd-master.md` — vision and §6.5 AI strategy
- `docs/specs/01-spec-platform-base.md` — auth, RLS, audit, event_log
- `docs/specs/02-spec-customer-360.md` — polymorphic activities, contacts
- `docs/specs/03-spec-whatsapp-waha.md` — inbound webhook, outbound dispatcher, janela 24h
- `docs/specs/04-spec-pipeline-attendance.md` — conversations.status, stages.requires_human, fila humana
- `docs/business-rules/00-business-rules-catalog.md` — IA-01 a IA-11, B-02
- `docs/research/reference-synthesis.md` — doutrina arquitetural herdada
