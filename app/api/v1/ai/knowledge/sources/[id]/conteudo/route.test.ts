import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const { extrairMock: extractMock, ErroDeExtracaoFalsa: FakeExtractionError } = vi.hoisted(() => {
  class FakeExtractionError extends Error {
    readonly code = "extracao_falhou";
  }
  return { extrairMock: vi.fn(), ErroDeExtracaoFalsa: FakeExtractionError };
});

vi.mock("@/lib/ai/rag/ingest/documento", () => ({
  BUCKET_DE_CONHECIMENTO: "ai-policy",
  ErroDeExtracao: FakeExtractionError,
  extrairTextoDoArquivo: extractMock,
}));

import { GET } from "./route";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

const SESSION_ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "99999999-9999-4999-9999-999999999999";
const SOURCE = "66666666-6666-4666-8666-666666666666";
const VERSION = "77777777-7777-4777-8777-777777777777";

function fakeSupabase(opts: {
  fonte?: Record<string, unknown> | null;
  itens?: Record<string, unknown>[];
  trechos?: Record<string, unknown>[];
  /** The `count` PostgREST returns with `{ count: "exact" }` on `ai_faq_items`. */
  contagemDeItens?: number;
  erroNaFonte?: string | null;
}) {
  const queriedTables: string[] = [];
  const filters: { tabela: string; campo: string; valor: unknown }[] = [];

  const result = (table: string) => {
    if (table === "ai_knowledge_sources") {
      return {
        data: opts.fonte === undefined ? null : opts.fonte,
        error: opts.erroNaFonte ? { message: opts.erroNaFonte } : null,
      };
    }
    if (table === "ai_faq_items") {
      return { data: opts.itens ?? [], error: null, count: opts.contagemDeItens ?? null };
    }
    if (table === "ai_chunks") return { data: opts.trechos ?? [], error: null };
    return { data: [], error: null };
  };

  const chain = (table: string) => {
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (field: string, value: unknown) => {
        filters.push({ tabela: table, campo: field, valor: value });
        return q;
      },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => result(table),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(result(table)).then(resolve),
    };
    return q;
  };

  return {
    from: (table: string) => {
      queriedTables.push(table);
      return chain(table);
    },
    __tabelas: queriedTables,
    __filtros: filters,
  };
}

function readMaterial(id = SOURCE) {
  return GET(new NextRequest(`http://local/api/v1/ai/knowledge/sources/${id}/conteudo`), {
    params: Promise.resolve({ id }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "user-1", idioma: "pt" },
    org: { orgId: SESSION_ORG },
    response: new Response(),
  } as never);
  vi.mocked(createClient).mockReset();
});

describe("reading the material on screen (#3059)", () => {
  it("returns the document's STORED TEXT, without going through the index", async () => {
    const db = fakeSupabase({
      fonte: {
        id: SOURCE,
        name: "Exchange policy",
        source_type: "documento",
        source_metadata: { blob_path: `${SESSION_ORG}/abc.md`, ext: "md" },
        active_kb_version_id: VERSION,
      },
      trechos: [{ id: "t1", position: 0, content: "pedaço do índice" }],
    });
    vi.mocked(createClient).mockResolvedValue(db as never);
    extractMock.mockResolvedValue({ texto: "Troca em até 7 dias.", extensao: "md" });

    const res = await readMaterial();
    const body = (await res.json()) as {
      data: { nome: string; origem: string; conteudo: string | null; motivo: string | null };
    };

    expect(res.status).toBe(200);
    expect(body.data.conteudo).toContain("7 days");
    expect(body.data.origem).toBe("arquivo");
    expect(body.data.motivo).toBeNull();
    // The blob path comes from `source_metadata`, with the declared extension.
    expect(extractMock).toHaveBeenCalledWith(`${SESSION_ORG}/abc.md`, "md");
    // And the index is NOT read: the stored text is the source of truth.
    expect(db.__tabelas).not.toContain("ai_chunks");
  });

  it("the FAQ returns the question/answer PAIRS, and doesn't go to the blob", async () => {
    const db = fakeSupabase({
      fonte: {
        id: SOURCE,
        name: "Dúvidas frequentes",
        source_type: "faq",
        source_metadata: {},
        active_kb_version_id: VERSION,
      },
      itens: [
        { question: "Qual o prazo de troca?", answer: "7 dias.", tags: [], locale: "pt-BR" },
        {
          question: "Vocês entregam?",
          answer: "Sim, em toda a cidade.",
          tags: [],
          locale: "pt-BR",
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db as never);

    const res = await readMaterial();
    const body = (await res.json()) as {
      data: { origem: string; itens: { question: string; answer: string }[] | null; total: number };
    };

    expect(res.status).toBe(200);
    expect(body.data.origem).toBe("faq");
    expect(body.data.itens?.map((i) => i.question)).toEqual([
      "Qual o prazo de troca?",
      "Vocês entregam?",
    ]);
    expect(body.data.total).toBe(2);
    expect(extractMock).not.toHaveBeenCalled();
    expect(db.__tabelas).not.toContain("ai_chunks");
  });

  it("AUTOMATIC material (conversations) returns what was indexed from it", async () => {
    const db = fakeSupabase({
      fonte: {
        id: SOURCE,
        name: "Conversas aproveitáveis",
        source_type: "conversas",
        source_metadata: {},
        active_kb_version_id: VERSION,
      },
      trechos: [
        { id: "t1", position: 0, content: "Cliente perguntou o prazo." },
        { id: "t2", position: 1, content: "Respondi 7 dias." },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db as never);

    const res = await readMaterial();
    const body = (await res.json()) as { data: { origem: string; conteudo: string | null } };

    expect(res.status).toBe(200);
    expect(body.data.origem).toBe("indice");
    expect(body.data.conteudo).toContain("Cliente perguntou o prazo.");
    expect(body.data.conteudo).toContain("Respondi 7 dias.");
    expect(extractMock).not.toHaveBeenCalled();
  });

  it("an unreadable file falls back to the index instead of opening an empty screen", async () => {
    const db = fakeSupabase({
      fonte: {
        id: SOURCE,
        name: "Manual antigo",
        source_type: "documento",
        source_metadata: { blob_path: `${SESSION_ORG}/velho.pdf`, ext: "pdf" },
        active_kb_version_id: VERSION,
      },
      trechos: [{ id: "t1", position: 0, content: "O texto que sobrou do arquivo." }],
    });
    vi.mocked(createClient).mockResolvedValue(db as never);
    extractMock.mockRejectedValue(
      new FakeExtractionError("The file is no longer stored. Send it again."),
    );

    const res = await readMaterial();
    const body = (await res.json()) as { data: { origem: string; conteudo: string | null } };

    expect(res.status).toBe(200);
    expect(body.data.origem).toBe("indice");
    expect(body.data.conteudo).toContain("O texto que sobrou do arquivo.");
  });

  it("material with nothing readable states the REASON, and doesn't return a mute empty", async () => {
    const db = fakeSupabase({
      fonte: {
        id: SOURCE,
        name: "Política recém-criada",
        source_type: "documento",
        source_metadata: {},
        active_kb_version_id: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(db as never);

    const res = await readMaterial();
    const body = (await res.json()) as {
      data: { conteudo: string | null; itens: unknown; motivo: string | null };
    };

    expect(res.status).toBe(200);
    expect(body.data.conteudo).toBeNull();
    expect(body.data.itens).toBeNull();
    expect(body.data.motivo).toBeTruthy();
  });

  it("404 for material that isn't from this organization", async () => {
    const db = fakeSupabase({ fonte: null });
    vi.mocked(createClient).mockResolvedValue(db as never);

    const res = await readMaterial();
    const body = (await res.json()) as { error: { code: string } };

    expect(res.status).toBe(404);
    expect(body.error.code).toBe("not_found");
    // The filter's organization is the SESSION's — the path id doesn't choose the owner.
    expect(db.__filtros).toContainEqual({
      tabela: "ai_knowledge_sources",
      campo: "organization_id",
      valor: SESSION_ORG,
    });
    expect(db.__filtros.some((f) => f.valor === OTHER_ORG)).toBe(false);
  });

  describe("the notice's total is the material's, not what fit", () => {
    const twoHundred = Array.from({ length: 200 }, (_, i) => ({
      id: `t${i}`,
      position: i,
      content: `t${i}`,
    }));
    const automatic = (chunks_count: number) =>
      fakeSupabase({
        fonte: {
          id: SOURCE,
          name: "Catalog",
          source_type: "catalogo",
          source_metadata: {},
          active_kb_version_id: VERSION,
          chunks_count,
        },
        trechos: twoHundred,
      });
    type Total = { data: { origem: string; total: number; truncado: boolean } };

    it("350 chunks in the material, 200 on screen: total 350 and truncated", async () => {
      vi.mocked(createClient).mockResolvedValue(automatic(350) as never);
      const body = (await (await readMaterial()).json()) as Total;

      expect(body.data.origem).toBe("indice");
      expect(body.data.total).toBe(350);
      expect(body.data.truncado).toBe(true);
    });

    it("exactly 200 chunks: doesn't report truncation", async () => {
      vi.mocked(createClient).mockResolvedValue(automatic(200) as never);
      const body = (await (await readMaterial()).json()) as Total;

      expect(body.data.total).toBe(200);
      expect(body.data.truncado).toBe(false);
    });

    it("FAQ with 230 pairs, 200 on screen: total 230 and truncated", async () => {
      const db = fakeSupabase({
        fonte: {
          id: SOURCE,
          name: "Dúvidas",
          source_type: "faq",
          source_metadata: {},
          active_kb_version_id: VERSION,
        },
        itens: twoHundred.map((t) => ({ question: t.content, answer: "r" })),
        contagemDeItens: 230,
      });
      vi.mocked(createClient).mockResolvedValue(db as never);
      const body = (await (await readMaterial()).json()) as Total;

      expect(body.data.origem).toBe("faq");
      expect(body.data.total).toBe(230);
      expect(body.data.truncado).toBe(true);
    });
  });

  it("403 for a role below manager, and nothing is read before that", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), {
        status: 403,
      }),
    } as never);

    const res = await readMaterial();

    expect(res.status).toBe(403);
    // The double returns 403 whatever role is asked for: without pinning the bar here,
    // swapping "manager" for "agent" in the route would pass green.
    expect(requireRole).toHaveBeenCalledWith("manager", expect.anything());
    expect(createClient).not.toHaveBeenCalled();
    expect(extractMock).not.toHaveBeenCalled();
  });
});
