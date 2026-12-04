import { beforeEach, describe, expect, it, vi } from "vitest";
import { processRagIndexer } from "@/workers/rag-indexer";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolverChaveDeEmbedding } from "@/lib/ai/embeddings/chave";
import { acquireDebounce } from "@/lib/ai/rag/debounce";
import { extrairTextoDoArquivo } from "@/lib/ai/rag/ingest/documento";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/ai/embed", () => ({
  embedTexts: vi.fn(),
  SemChaveDeEmbeddingError: class WithoutKeyOfEmbeddingError extends Error {},
}));
vi.mock("@/lib/ai/embeddings/chave", () => ({ resolverChaveDeEmbedding: vi.fn() }));
vi.mock("@/lib/ai/rag/debounce", () => ({ acquireDebounce: vi.fn() }));
vi.mock("@/lib/ai/rag/ingest/documento", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ai/rag/ingest/documento")>();
  return { ...real, extrairTextoDoArquivo: vi.fn() };
});
vi.mock("@/lib/ai/rag/version", () => ({
  createKnowledgeVersion: vi.fn(),
  markVersionReady: vi.fn(),
  markVersionFailed: vi.fn(),
  activateVersion: vi.fn(),
}));

const SOURCE = {
  id: "ks-doc",
  organization_id: "org-1",
  agent_id: null,
  source_type: "documento",
  name: "Tabela de preços",
  status: "ready",
  is_active: true,
  source_metadata: { blob_path: "org-1/tabela.pdf", filename: "tabela.pdf", ext: "pdf" },
};

const EVENT = {
  id: "ev-1",
  organization_id: "org-1",
  event_type: "knowledge_source.updated",
  entity_kind: "ai_knowledge_source",
  entity_id: "ks-doc",
  payload: { knowledge_source_id: "ks-doc" },
  metadata: {},
  created_at: new Date().toISOString(),
};

let carimbos: Array<Record<string, unknown>> = [];
let notices: Array<Record<string, unknown>> = [];

beforeEach(async () => {
  vi.clearAllMocks();
  carimbos = [];
  notices = [];

  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => {
      if (table === "ai_knowledge_sources") {
        const reading = {
          select: () => reading,
          eq: () => reading,
          maybeSingle: () => Promise.resolve({ data: SOURCE, error: null }),
        };
        return {
          ...reading,
          update: (fields: Record<string, unknown>) => {
            carimbos.push(fields);
            const write = { eq: () => write, then: (ok: (v: unknown) => void) => ok({ error: null }) };
            return write;
          },
        };
      }
      if (table === "agent_inbox_items") {
        const reading = {
          select: () => reading,
          eq: () => reading,
          is: () => reading,
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
        };
        return {
          ...reading,
          insert: (row: Record<string, unknown>) => {
            notices.push(row);
            return Promise.resolve({ error: null });
          },
        };
      }
      throw new Error(`tabela não dublada no teste: ${table}`);
    },
  } as never);

  vi.mocked(acquireDebounce).mockResolvedValue(true as never);
  vi.mocked(resolverChaveDeEmbedding).mockResolvedValue({ origem: "org" } as never);

  const { ErroDeExtracao: ErrorExtraction } = await import("@/lib/ai/rag/ingest/documento");
  vi.mocked(extrairTextoDoArquivo).mockRejectedValue(
    new ErrorExtraction(
      "The file is no longer stored. Send it again.",
      "Object not found: org-1/tabela.pdf",
    ),
  );
});

describe("rag-indexer — extraction failure keeps the cause", () => {
  it("last_index_error and the Central warning bring the key AND the detail", async () => {
    const result = await processRagIndexer(EVENT as never);

    expect(result.status).toBe("error");

    const failure = carimbos.find((c) => c["last_index_status"] === "failed");
    expect(failure, "a fonte precisa ser carimbada como failed").toBeDefined();
    expect(String(failure!["last_index_error"])).toContain("The file is no longer stored.");
    expect(String(failure!["last_index_error"])).toContain("Object not found: org-1/tabela.pdf");

    expect(notices).toHaveLength(1);
    expect(String(notices[0]!["body"])).toContain("Object not found: org-1/tabela.pdf");
  });
});
