import { beforeEach, describe, expect, it, vi } from "vitest";
import { processRagIndexer } from "@/workers/rag-indexer";
import { createAdminClient } from "@/lib/supabase/admin";
import { embedTexts } from "@/lib/ai/embed";
import { FamiliaDaBaseIlegivelError, resolverChaveDeEmbedding } from "@/lib/ai/embeddings/chave";
import { acquireDebounce } from "@/lib/ai/rag/debounce";
import { computeContentHash } from "@/lib/ai/rag/chunker";
import { createKnowledgeVersion } from "@/lib/ai/rag/version";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/ai/embed", () => ({
  embedTexts: vi.fn(),
  SemChaveDeEmbeddingError: class WithoutKeyOfEmbeddingError extends Error {},
}));
vi.mock("@/lib/ai/embeddings/chave", () => ({
  resolverChaveDeEmbedding: vi.fn(),
  FamiliaDaBaseIlegivelError: class FamilyOfBaseIlegivelError extends Error {},

  modeloDeEmbedding: (provider: string) =>
    provider === "google" ? "google/gemini-embedding-001" : "openai/text-embedding-3-small",
}));
vi.mock("@/lib/ai/rag/debounce", () => ({ acquireDebounce: vi.fn() }));
vi.mock("@/lib/ai/rag/ingest/documento", () => ({
  extrairTextoDoArquivo: vi.fn(),
  ErroDeExtracao: class ErrorExtraction extends Error {},
}));
vi.mock("@/lib/ai/rag/version", () => ({
  createKnowledgeVersion: vi.fn(),
  markVersionReady: vi.fn(),
  markVersionFailed: vi.fn(),
  activateVersion: vi.fn(),
}));

const FAQ = [{ question: "Qual o prazo?", answer: "Cinco dias úteis." }];

const EVENT = {
  id: "ev-1",
  organization_id: "org-1",
  event_type: "knowledge_source.updated",
  entity_kind: "ai_knowledge_source",
  entity_id: "ks-1",
  payload: { knowledge_source_id: "ks-1" },
  metadata: {},
  created_at: new Date().toISOString(),
};

let source: Record<string, unknown>;
let templateOfVersionActive: string;
let carimbos: Array<Record<string, unknown>> = [];

function sourceBase(): Record<string, unknown> {
  return {
    id: "ks-1",
    organization_id: "org-1",
    agent_id: null,
    source_type: "faq",
    name: "FAQ da loja",
    status: "ready",
    is_active: true,
    source_metadata: null,
    content_hash: null,
    last_index_status: null,
    active_kb_version_id: null,
  };
}


async function indexOneTime(): Promise<string> {
  await processRagIndexer(EVENT as never);
  const success = carimbos.find((c) => c["last_index_status"] === "success");
  expect(success?.["content_hash"], "a indexação grava o hash do conteúdo").toEqual(expect.any(String));
  return success!["content_hash"] as string;
}

beforeEach(() => {
  vi.clearAllMocks();
  source = sourceBase();
  templateOfVersionActive = "openai/text-embedding-3-small";
  carimbos = [];

  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => {
      const reading = (data: () => unknown) => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => Promise.resolve({ data: data(), error: null }),
          maybeSingle: () => Promise.resolve({ data: data(), error: null }),
        };
        return chain;
      };
      if (table === "ai_knowledge_sources") {
        return {
          ...reading(() => source),
          update: (fields: Record<string, unknown>) => {
            carimbos.push(fields);
            const write = { eq: () => write, then: (ok: (v: unknown) => void) => ok({ error: null }) };
            return write;
          },
        };
      }
      if (table === "ai_faq_items") return reading(() => FAQ);
      if (table === "ai_knowledge_versions") return reading(() => ({ embedding_model: templateOfVersionActive }));
      if (table === "ai_chunks") return { upsert: () => Promise.resolve({ error: null }) };
      throw new Error(`tabela não dublada no teste: ${table}`);
    },
  } as never);

  vi.mocked(acquireDebounce).mockResolvedValue(true as never);
  vi.mocked(resolverChaveDeEmbedding).mockResolvedValue({ origem: "org" } as never);
  vi.mocked(embedTexts).mockResolvedValue({ embeddings: [[0.1, 0.2]] } as never);
  vi.mocked(createKnowledgeVersion).mockResolvedValue({ versionId: "v-1", versionNumber: 1 } as never);
});

describe("rag-indexer — incremental skip per content hash", () => {
  it("same content, ready-made and in the same model: skips, without versioning or embedding, and maintains `success`", async () => {
    const hash = await indexOneTime();
    source = { ...sourceBase(), content_hash: hash, last_index_status: "success", active_kb_version_id: "v-1" };
    carimbos = [];
    vi.mocked(createKnowledgeVersion).mockClear();
    vi.mocked(embedTexts).mockClear();

    const r = await processRagIndexer(EVENT as never);

    expect(r).toMatchObject({ status: "skipped", detail: "sem_mudanca" });
    expect(createKnowledgeVersion).not.toHaveBeenCalled();
    expect(embedTexts).not.toHaveBeenCalled();
    expect(carimbos.at(-1)).toEqual({ last_index_status: "success" });
  });

  it("control: the recorded hash is that of the content — not a constant value", async () => {
    const hash = await indexOneTime();
    expect(hash).toBe(computeContentHash("Pergunta: Qual o prazo?\nResposta: Cinco dias úteis."));
  });

  it("content changed: reindex", async () => {
    source = { ...sourceBase(), content_hash: "hash-de-outro-conteudo", last_index_status: "success", active_kb_version_id: "v-1" };

    const r = await processRagIndexer(EVENT as never);

    expect(r.status).toBe("ok");
    expect(createKnowledgeVersion).toHaveBeenCalledTimes(1);
  });

  it("same content, but the active version is from ANOTHER model: reindexes", async () => {
    const hash = await indexOneTime();
    source = { ...sourceBase(), content_hash: hash, last_index_status: "success", active_kb_version_id: "v-1" };
    templateOfVersionActive = "google/gemini-embedding-001";
    vi.mocked(createKnowledgeVersion).mockClear();

    const r = await processRagIndexer(EVENT as never);

    expect(r.status).toBe("ok");
    expect(createKnowledgeVersion).toHaveBeenCalledTimes(1);
  });

  it("switched to Google, same content, active version of OpenAI: reindexes and writes Google model", async () => {
    const hash = await indexOneTime();
    source = { ...sourceBase(), content_hash: hash, last_index_status: "success", active_kb_version_id: "v-1" };
    vi.mocked(resolverChaveDeEmbedding).mockResolvedValue({ origem: "org", provedor: "google" } as never);
    vi.mocked(createKnowledgeVersion).mockClear();

    const r = await processRagIndexer(EVENT as never);

    expect(r.status).toBe("ok");
    expect(createKnowledgeVersion).toHaveBeenCalledWith(
      expect.objectContaining({ embeddingModel: "google/gemini-embedding-001" }),
    );
  });

  it("control: already on Google, same content, active Google version: skip", async () => {
    const hash = await indexOneTime();
    source = { ...sourceBase(), content_hash: hash, last_index_status: "success", active_kb_version_id: "v-1" };
    templateOfVersionActive = "google/gemini-embedding-001";
    vi.mocked(resolverChaveDeEmbedding).mockResolvedValue({ origem: "org", provedor: "google" } as never);
    vi.mocked(createKnowledgeVersion).mockClear();

    const r = await processRagIndexer(EVENT as never);

    expect(r).toMatchObject({ status: "skipped", detail: "sem_mudanca" });
    expect(createKnowledgeVersion).not.toHaveBeenCalled();
  });

  it("same content but last indexing failed: reindex", async () => {
    const hash = await indexOneTime();
    source = { ...sourceBase(), content_hash: hash, last_index_status: "failed", active_kb_version_id: "v-1" };
    vi.mocked(createKnowledgeVersion).mockClear();

    const r = await processRagIndexer(EVENT as never);

    expect(r.status).toBe("ok");
    expect(createKnowledgeVersion).toHaveBeenCalledTimes(1);
  });



  it("the base family could not be read: does not index and returns retry", async () => {
    vi.mocked(resolverChaveDeEmbedding).mockRejectedValue(
      new (FamiliaDaBaseIlegivelError as unknown as new (m: string) => Error)("banco fora"),
    );

    const r = await processRagIndexer(EVENT as never);

    expect(r).toMatchObject({ status: "retry", detail: "familia_da_base_ilegivel" });
    expect(createKnowledgeVersion).not.toHaveBeenCalled();
    expect(embedTexts).not.toHaveBeenCalled();
    expect(carimbos).toEqual([]);
  });
});
