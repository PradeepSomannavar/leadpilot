import { beforeEach, describe, expect, it, vi } from "vitest";

const embedTextFake = vi.hoisted(() =>
  vi.fn(async () => {
    throw new Error("embedding_sem_chave: o modo leitura_direta não pode chamar embedding");
  }),
);

vi.mock("@/lib/ai/embed", () => ({ embedText: embedTextFake }));

import {
  TETO_DE_CARACTERES_DO_DOCUMENTO,
  lerDocumentoDoMaterial,
  renderizarParesDeFaq,
} from "./ler-documento";
import {
  buildKnowledgeIndexBlock,
  limparCacheDoIndiceDeConhecimento,
} from "./indice-de-conhecimento";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";

interface FonteFalsa {
  id: string;
  organization_id: string;
  name: string;
  source_type: string;
  source_metadata: Record<string, unknown>;
  active_kb_version_id: string | null;
  chunks_count: number;
}

function databaseFake(state: {
  fonte: FonteFalsa | null;
  faq?: { question: string; answer: string }[];
  totalDoFaq?: number;
  trechos?: string[];
}) {
  return {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes("from ai_knowledge_sources")) {
        const [id, org] = params as [string, string];
        const matches =
          state.fonte !== null && state.fonte.id === id && state.fonte.organization_id === org;
        return { rows: matches ? [state.fonte] : [] };
      }
      if (sql.includes("count(*)::int as total")) {
        return { rows: [{ total: state.totalDoFaq ?? state.faq?.length ?? 0 }] };
      }
      if (sql.includes("from ai_faq_items")) {
        return { rows: state.faq ?? [] };
      }
      if (sql.includes("from ai_chunks")) {
        return { rows: (state.trechos ?? []).map((content) => ({ content })) };
      }
      return { rows: [] };
    },
  } as never;
}

function source(p: Partial<FonteFalsa> & { id: string }): FonteFalsa {
  return {
    organization_id: ORG,
    name: "Material",
    source_type: "documento",
    source_metadata: {},
    active_kb_version_id: null,
    chunks_count: 0,
    ...p,
  };
}

beforeEach(() => {
  limparCacheDoIndiceDeConhecimento();
  embedTextFake.mockClear();
});

describe("ler_documento — all three paths", () => {
  it("FAQ: returns pairs as text in order", async () => {
    const db = databaseFake({
      fonte: source({ id: "a1", name: "Perguntas frequentes", source_type: "faq" }),
      faq: [
        { question: "que horas abrem?", answer: "das 9h às 18h" },
        { question: "aceitam pix?", answer: "sim" },
      ],
    });
    const out = await lerDocumentoDoMaterial(db, { organizationId: ORG, sourceId: "a1" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.origem).toBe("faq");
    expect(out.conteudo).toBe("P: que horas abrem?\nR: das 9h às 18h\n\nP: aceitam pix?\nR: sim");
    expect(out.truncado).toBe(false);
    expect(out.motivo).toBeNull();
  });

  it("FAQ exceeding the read cap: partial with reason", async () => {
    const db = databaseFake({
      fonte: source({ id: "a1", source_type: "faq", name: "FAQ grande" }),
      faq: [{ question: "p", answer: "r" }],
      totalDoFaq: 900,
    });
    const out = await lerDocumentoDoMaterial(db, { organizationId: ORG, sourceId: "a1" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.truncado).toBe(true);
    expect(out.total).toBe(900);
    expect(out.motivo).toContain("900");
  });

  it("blob: reuses extraction, the SAME path as the screen", async () => {
    const extract = vi.fn(async () => ({
      texto: "Política de troca: 30 dias.",
      extensao: "md" as const,
    }));
    const db = databaseFake({
      fonte: source({
        id: "b2",
        name: "Exchange policy",
        source_metadata: { blob_path: `${ORG}/pol.md`, ext: "md" },
      }),
    });
    const out = await lerDocumentoDoMaterial(
      db,
      { organizationId: ORG, sourceId: "b2" },
      { extrair: extract },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.origem).toBe("arquivo");
    expect(out.conteudo).toBe("Política de troca: 30 dias.");
    expect(extract).toHaveBeenCalledWith(`${ORG}/pol.md`, "md");
  });

  it("chunks: uses the active version index and declares omissions", async () => {
    const db = databaseFake({
      fonte: source({
        id: "c3",
        name: "Previous conversations",
        source_type: "conversations",
        active_kb_version_id: "v1",
        chunks_count: 5,
      }),
      trechos: ["trecho 1", "trecho 2"],
    });
    const out = await lerDocumentoDoMaterial(db, { organizationId: ORG, sourceId: "c3" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.origem).toBe("indice");
    expect(out.conteudo).toBe("trecho 1\n\ntrecho 2");
    expect(out.truncado).toBe(true);
    expect(out.motivo).not.toBeNull();
  });

  it("large material: partial content with `truncado` and a written reason", async () => {
    const huge = "x".repeat(TETO_DE_CARACTERES_DO_DOCUMENTO + 500);
    const extractLocal = vi.fn(async () => ({ texto: huge, extensao: "md" as const }));
    const db = databaseFake({
      fonte: source({ id: "d4", source_metadata: { blob_path: `${ORG}/big.md` } }),
    });
    const out = await lerDocumentoDoMaterial(
      db,
      { organizationId: ORG, sourceId: "d4" },
      { extrair: extractLocal },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.conteudo.length).toBe(TETO_DE_CARACTERES_DO_DOCUMENTO);
    expect(out.truncado).toBe(true);
    expect(out.motivo).toContain(String(TETO_DE_CARACTERES_DO_DOCUMENTO));
  });
});

describe("ler_documento — outcomes TEACH, never throw", () => {
  it("nonexistent id returns documento_nao_encontrado", async () => {
    const out = await lerDocumentoDoMaterial(databaseFake({ fonte: null }), {
      organizationId: ORG,
      sourceId: "nao-existe",
    });
    expect(out).toMatchObject({ ok: false, error: { code: "documento_nao_encontrado" } });
    if (out.ok) return;
    expect(out.error.message).toContain("there's no material with that id in this company's knowledge base — check the id in the document index (in brackets).");
  });

  it("another organization's id is a MISS, not a leak", async () => {
    const db = databaseFake({
      fonte: source({ id: "z9", organization_id: OTHER_ORG, name: "Segredo de outra empresa" }),
    });
    const out = await lerDocumentoDoMaterial(db, { organizationId: ORG, sourceId: "z9" });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.code).toBe("documento_nao_encontrado");
    expect(JSON.stringify(out)).not.toContain("Segredo de outra empresa");
  });

  it("empty material returns documento_vazio with the screen's reason", async () => {
    const out = await lerDocumentoDoMaterial(
      databaseFake({ fonte: source({ id: "e5", source_type: "documento" }) }),
      { organizationId: ORG, sourceId: "e5" },
    );
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.code).toBe("documento_vazio");
    expect(out.error.message).toContain("Reply with what you already know and don't make up its content.");
  });

  it("database failure becomes internal_error without crashing the turn", async () => {
    const db = {
      query: async () => {
        throw new Error("connection reset");
      },
    } as never;
    const out = await lerDocumentoDoMaterial(db, { organizationId: ORG, sourceId: "x" });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.code).toBe("internal_error");
  });

  it("renders FAQ pairs as P:/R:, using the same format everywhere", () => {
    expect(renderizarParesDeFaq([{ question: "q", answer: "a" }])).toBe("P: q\nR: a");
  });
});

describe("#4133 — leitura_direta makes ZERO embedding calls", () => {
  it("indexing and reading work with a THROWING embedText", async () => {

    const dbOfIndex = {
      query: async (sql: string) => {
        if (sql.includes("from ai_knowledge_sources")) {
          return {
            rows: [
              {
                id: "a1",
                name: "Times",
                source_type: "faq",
                updated_at: "2026-11-01T00:00:00.000Z",
              },
            ],
          };
        }
        if (sql.includes("from ai_faq_items")) {
          return { rows: [{ knowledge_source_id: "a1", question: "que horas abrem?" }] };
        }
        return { rows: [] };
      },
    } as never;
    const index = await buildKnowledgeIndexBlock(dbOfIndex, ORG, ["a1"], 600);
    expect(index).toContain("[a1] Horários — que horas abrem?");

    const read = await lerDocumentoDoMaterial(
      databaseFake({ fonte: source({ id: "a1", source_type: "faq" }) }),
      { organizationId: ORG, sourceId: "a1" },
      { extrair: vi.fn(async () => ({ texto: "", extensao: "md" as const })) },
    );
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.error.code).toBe("documento_vazio");
    expect(embedTextFake).not.toHaveBeenCalled();
  });
});
