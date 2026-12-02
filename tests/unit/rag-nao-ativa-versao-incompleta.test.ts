import { beforeEach, describe, expect, it, vi } from "vitest";
import { indexarFonte } from "@/workers/rag-indexer";
import { createAdminClient } from "@/lib/supabase/admin";
import { embedTexts } from "@/lib/ai/embed";
import {
  activateVersion,
  createKnowledgeVersion,
  markVersionFailed,
  markVersionReady,
} from "@/lib/ai/rag/version";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/ai/embed", () => ({
  embedTexts: vi.fn(),
  SemChaveDeEmbeddingError: class WithoutKeyOfEmbeddingError extends Error {},
}));
vi.mock("@/lib/ai/embeddings/chave", () => ({
  resolverChaveDeEmbedding: vi.fn(),
  modeloDeEmbedding: () => "openai/text-embedding-3-small",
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

const SOURCE = {
  id: "ks-1",
  organization_id: "org-1",
  agent_id: null,
  source_type: "faq",
  name: "FAQ da loja",
  status: "ready",
  is_active: true,
  source_metadata: null,
};

const KEY = { origem: "org" };

const TWO = [
  { question: "Qual o prazo?", answer: "Cinco dias úteis." },
  { question: "Tem frete grátis?", answer: "Acima de cem reais." },
];


const many = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    question: `Pergunta ${i}?`,
    answer: `Resposta ${i}.`,
  }));

const vectorOf = (text: string) => [
  [...text].reduce((sum, c, i) => sum + c.charCodeAt(0) * (i + 1), 0),
  text.length,
  0.5,
];

interface RowRecorded {
  position: number;
  content: string;
  embedding: unknown;
}


let gravadas: RowRecorded[] = [];


let faq: Array<{ question: string; answer: string }> = TWO;

let failureOfUpsert: (position: number) => string | null = () => null;

let failureOfEmbed: Set<number> = new Set();

beforeEach(() => {
  vi.clearAllMocks();
  faq = TWO;
  gravadas = [];
  failureOfUpsert = () => null;
  failureOfEmbed = new Set();

  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => {
      if (table === "ai_faq_items") {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => Promise.resolve({ data: faq, error: null }),
        };
        return chain;
      }
      if (table === "ai_chunks") {
        return {


          upsert: (rows: RowRecorded[]) => {
            const recusada = rows
              .map((l) => failureOfUpsert(l.position))
              .find((m) => m !== null);
            if (!recusada) gravadas.push(...rows);
            return Promise.resolve(recusada ? { error: { message: recusada } } : { error: null });
          },
        };
      }
      throw new Error(`tabela não dublada no teste: ${table}`);
    },
  } as never);

  vi.mocked(embedTexts).mockImplementation(async (texts: string[]) => {
    for (const text of texts) {
      const position = faq.findIndex((item) => text.includes(item.question));
      if (failureOfEmbed.has(position)) throw new Error("quota estourou");
    }
    return { embeddings: texts.map((t) => vectorOf(t)) } as never;
  });

  vi.mocked(createKnowledgeVersion).mockResolvedValue({
    versionId: "v-2",
    versionNumber: 2,
  } as never);
  vi.mocked(markVersionReady).mockResolvedValue(undefined as never);
  vi.mocked(markVersionFailed).mockResolvedValue(undefined as never);
  vi.mocked(activateVersion).mockResolvedValue(undefined as never);
});

describe("indexFonte — partial failure does not activate version", () => {
  it("writes the 2 excerpts: ok + markVersionReady + activateVersion", async () => {
    const result = await indexarFonte(SOURCE as never, KEY as never);

    expect(result).toEqual({ tipo: "ok", versionId: "v-2", chunks: 2, contentHash: expect.any(String) });
    expect(markVersionReady).toHaveBeenCalledWith("v-2", "org-1", 2);
    expect(activateVersion).toHaveBeenCalledWith({
      organizationId: "org-1",
      knowledgeSourceId: "ks-1",
      versionId: "v-2",
    });
    expect(markVersionFailed).not.toHaveBeenCalled();
  });

  it("1 section of the batch does not record: the batch is atomic, nothing enters and the version is not active", async () => {
    failureOfUpsert = (position) => (position === 1 ? "deadlock detected" : null);

    const result = await indexarFonte(SOURCE as never, KEY as never);

    expect(result).toEqual({ tipo: "erro", detalhe: "nenhum_trecho_gravado" });
    expect(markVersionFailed).toHaveBeenCalledWith("v-2", "org-1", "no excerpt saved");
    expect(markVersionReady).not.toHaveBeenCalled();
    expect(activateVersion).not.toHaveBeenCalled();
  });

  it("2 of 2 excerpts do not record: error with detail no_excerpt_recorded", async () => {
    failureOfUpsert = () => "permission denied";

    const result = await indexarFonte(SOURCE as never, KEY as never);

    expect(result).toEqual({ tipo: "erro", detalhe: "nenhum_trecho_gravado" });
    expect(markVersionFailed).toHaveBeenCalledWith("v-2", "org-1", "no excerpt saved");
    expect(markVersionReady).not.toHaveBeenCalled();
    expect(activateVersion).not.toHaveBeenCalled();
  });

  it("embedding fails in the 1st part: error, failed version and NO ready/activate", async () => {
    failureOfEmbed = new Set([0]);

    const result = await indexarFonte(SOURCE as never, KEY as never);



    expect(result).toEqual({
      tipo: "erro",
      detalhe: "embedding failed in batch 0-1: quota estourou",
    });
    expect(markVersionFailed).toHaveBeenCalledWith("v-2", "org-1", "embed@lote 0-1: quota estourou");
    expect(markVersionReady).not.toHaveBeenCalled();
    expect(activateVersion).not.toHaveBeenCalled();
  });



  it("⭐ 150 sections are output in 2 embedding calls, 100 and 50", async () => {
    faq = many(150);

    const result = await indexarFonte(SOURCE as never, KEY as never);

    expect(result).toEqual({
      tipo: "ok",
      versionId: "v-2",
      chunks: 150,
      contentHash: expect.any(String),
    });
    const tamanhos = vi.mocked(embedTexts).mock.calls.map(([texts]) => texts.length);
    expect(tamanhos).toEqual([100, 50]);
  });

  it("⭐ each line takes the vector OF YOUR section, including the 2nd batch", async () => {
    faq = many(150);

    await indexarFonte(SOURCE as never, KEY as never);

    expect(gravadas).toHaveLength(150);
    for (const row of gravadas) {
      expect(row.embedding, `trecho na posição ${row.position}`).toEqual(
        vectorOf(row.content),
      );
    }
    expect(gravadas.map((l) => l.position)).toEqual(Array.from({ length: 150 }, (_, i) => i));
  });

  it("⭐ failure in the 2nd batch: the 1st has already been recorded, and the version is not yet active", async () => {
    faq = many(150);
    failureOfUpsert = (position) => (position === 120 ? "deadlock detected" : null);

    const result = await indexarFonte(SOURCE as never, KEY as never);



    expect(result).toEqual({ tipo: "erro", detalhe: "trechos_nao_gravados:50" });
    const call = vi.mocked(markVersionFailed).mock.calls[0]!;
    expect(call[2]).toContain("posições 100-149");
    expect(call[2]).toContain("deadlock detected");
    expect(markVersionReady).not.toHaveBeenCalled();
    expect(activateVersion).not.toHaveBeenCalled();
  });
});
