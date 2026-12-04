import { beforeEach, describe, expect, it } from "vitest";

import { countPayloadTokens } from "@/lib/ai/estimativa-de-tokens";
import {
  CACHE_MAX_ENTRADAS,
  CACHE_TTL_MS,
  RESUMO_CURTO_MAX_CHARS,
  buildKnowledgeIndexBlock,
  cortarTexto,
  limparCacheDoIndiceDeConhecimento,
  renderizarIndiceComOrcamento,
  resumoDoMaterial,
  tamanhoDoCacheDoIndiceDeConhecimento,
  type MaterialDoIndice,
} from "./indice-de-conhecimento";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";

interface FonteFalsa {
  id: string;
  organization_id: string;
  name: string;
  source_type: string;
  updated_at: string;
  is_active: boolean;
}

interface EstadoFalso {
  fontes: FonteFalsa[];
  faq: Map<string, string>;
  trechos: Map<string, string>;
  consultas: string[];
}

function databaseFake(state: EstadoFalso) {
  return {
    query: async (sql: string, params?: unknown[]) => {
      state.consultas.push(sql);
      if (sql.includes("from ai_knowledge_sources")) {
        const [org, ids] = params as [string, string[]];
        return {
          rows: state.fontes
            .filter((f) => f.organization_id === org && ids.includes(f.id) && f.is_active)
            .map(({ id, name, source_type, updated_at }) => ({
              id,
              name,
              source_type,
              updated_at,
            })),
        };
      }
      if (sql.includes("from ai_faq_items")) {
        const [org, ids] = params as [string, string[] | string];
        const list = Array.isArray(ids) ? ids : [ids];
        const fromOrg = new Set(
          state.fontes.filter((f) => f.organization_id === org).map((f) => f.id),
        );
        return {
          rows: list
            .filter((id) => fromOrg.has(id) && state.faq.has(id))
            .map((id) => ({ knowledge_source_id: id, question: state.faq.get(id)! })),
        };
      }
      if (sql.includes("from ai_chunks")) {
        const [org, ids] = params as [string, string[] | string];
        const listLocal = Array.isArray(ids) ? ids : [ids];
        const fromOrgLocal = new Set(
          state.fontes.filter((f) => f.organization_id === org).map((f) => f.id),
        );
        return {
          rows: listLocal
            .filter((id) => fromOrgLocal.has(id) && state.trechos.has(id))
            .map((id) => ({ knowledge_source_id: id, content: state.trechos.get(id)! })),
        };
      }
      return { rows: [] };
    },
  } as never;
}

function source(p: Partial<FonteFalsa> & { id: string; name: string }): FonteFalsa {
  return {
    organization_id: ORG,
    source_type: "documento",
    updated_at: "2026-11-01T10:00:00.000Z",
    is_active: true,
    ...p,
  };
}

function stateInitial(): EstadoFalso {
  return {
    fontes: [
      source({ id: "a1", name: "Horários de atendimento", source_type: "faq" }),
      source({ id: "b2", name: "Exchange policy", source_type: "documento" }),
      source({ id: "c3", name: "Product catalog", source_type: "catalogo" }),
    ],
    faq: new Map([["a1", "que horas vocês abrem?"]]),
    trechos: new Map([["b2", "# Política de troca\nTrocas em até 30 dias com a etiqueta."]]),
    consultas: [],
  };
}

beforeEach(() => {
  limparCacheDoIndiceDeConhecimento();
});

describe("knowledge base index — one line per material", () => {
  it("renders id, name and summary in stable name order", () => {
    const materials: MaterialDoIndice[] = [
      { id: "c3", nome: "Product catalog", resumo: "Product catalog" },
      { id: "a1", nome: "Horários de atendimento", resumo: "que horas vocês abrem?" },
      { id: "b2", nome: "Exchange policy", resumo: "Trocas em até 30 dias" },
    ];
    const block = renderizarIndiceComOrcamento(
      [...materials].sort((a, b) => (a.nome < b.nome ? -1 : 1)),
      10_000,
    );
    const rowsLocal = block.split("\n").filter((l) => l.startsWith("- "));
    expect(rowsLocal).toEqual([
      "- [c3] Catálogo de produtos — Catálogo de produtos",
      "- [a1] Horários de atendimento — que horas vocês abrem?",
      "- [b2] Política de troca — Trocas em até 30 dias",
    ]);
    expect(block).toContain("ler_documento");
  });

  it("summary comes from FAQ, then first excerpt, then type", () => {
    expect(
      resumoDoMaterial({ tipo: "faq", perguntaDoFaq: "  que horas abrem?  ", primeiroTrecho: "x" }),
    ).toBe("que horas abrem?");
    expect(
      resumoDoMaterial({
        tipo: "documento",
        perguntaDoFaq: null,
        primeiroTrecho: "## Política de troca\nTrocas em até 30 dias.",
      }),
    ).toBe("Exchange policy");
    expect(
      resumoDoMaterial({ tipo: "conversations", perguntaDoFaq: null, primeiroTrecho: null }),
    ).toBe("Previous conversations");
  });

  it("derives summaries from all three sources and ignores inactive materials", async () => {
    const stateLocal = stateInitial();
    stateLocal.fontes.push(source({ id: "d4", name: "Material desligado", is_active: false }));
    const blockLocal = await buildKnowledgeIndexBlock(
      databaseFake(stateLocal),
      ORG,
      ["a1", "b2", "c3", "d4"],
      10_000,
    );

    expect(blockLocal).toContain("- [a1] Horários de atendimento — que horas vocês abrem?");
    expect(blockLocal).toContain("- [b2] Política de troca — Política de troca");
    expect(blockLocal).toContain("- [c3] Catálogo de produtos — Catálogo de produtos");
    expect(blockLocal).not.toContain("Material desligado");
    expect(blockLocal.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(3);
  });

  it("isolates by organization: another company's id is excluded", async () => {
    const stateLocal2 = stateInitial();
    stateLocal2.fontes.push(
      source({ id: "z9", name: "Segredo de outra empresa", organization_id: OTHER_ORG }),
    );
    const blockLocal2 = await buildKnowledgeIndexBlock(databaseFake(stateLocal2), ORG, ["a1", "z9"], 10_000);
    expect(blockLocal2).not.toContain("Segredo de outra empresa");
    expect(blockLocal2).toContain("[a1]");
  });

  it("no active materials returns an empty block at no token cost", async () => {
    const stateLocal3 = stateInitial();
    expect(await buildKnowledgeIndexBlock(databaseFake(stateLocal3), ORG, [], 600)).toBe("");
    expect(await buildKnowledgeIndexBlock(databaseFake(stateLocal3), ORG, ["nao-existe"], 600)).toBe("");
  });
});

describe("knowledge base index — DECLARED truncation, never silent", () => {
  const materialsLocal: MaterialDoIndice[] = Array.from({ length: 12 }, (_, i) => ({
    id: `id-${String(i).padStart(2, "0")}`,
    nome: `Material ${String(i).padStart(2, "0")}`,
    resumo:
      "Um resumo razoavelmente longo para ocupar orçamento e forçar o corte em degraus, " +
      "com detalhe suficiente para não caber tudo de uma vez no bloco do prompt.",
  }));

  it("deg1: ample budget fits everything with full summaries", () => {
    const blockLocal3 = renderizarIndiceComOrcamento(materialsLocal, 100_000);
    expect(blockLocal3.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(12);
    expect(blockLocal3).not.toContain("fora do índice");
  });

  it("deg2: tight budget shortens summaries before cutting materials", () => {
    const ample = renderizarIndiceComOrcamento(materialsLocal, 100_000);
    const tight = renderizarIndiceComOrcamento(
      materialsLocal,
      Math.floor(countPayloadTokens(ample) * 0.6),
    );
    const rowsLocal2 = tight.split("\n").filter((l) => l.startsWith("- "));

    expect(rowsLocal2).toHaveLength(12);
    expect(tight).not.toContain("fora do índice");
    for (const material of materialsLocal) {
      const row = rowsLocal2.find((l) => l.includes(`[${material.id}]`))!;
      expect(row).toBeTruthy();
      const summary = row.split(" — ")[1] ?? "";
      expect(summary.length).toBeLessThanOrEqual(RESUMO_CURTO_MAX_CHARS);
    }
  });

  it("deg3: no summary space means id and name, counting omissions", () => {
    const blockLocal4 = renderizarIndiceComOrcamento(materialsLocal, 200);
    expect(blockLocal4).toContain("(the last lines go with only id and name — their summary didn't fit in this turn's budget)");
    const rowsLocal3 = blockLocal4.split("\n").filter((l) => /^- \[\S+\] [^—-]+$/.test(l));
    const footer = blockLocal4.split("\n").find((l) => l.startsWith("+"));
    const outside = Number(footer?.match(/^\+(\d+)/)?.[1] ?? 0);
    const withSummary = blockLocal4
      .split("\n")
      .filter((l) => l.startsWith("- ") && l.includes(" — ")).length;

    expect(withSummary + rowsLocal3.length + outside).toBe(materialsLocal.length);
    expect(blockLocal4).toContain("+3 materiais outside the index — ask for it by name.");

    expect(blockLocal4).toContain(`[${materialsLocal[0]!.id}]`);
  });

  it("minimal budget: WARNING alone still reveals the collection exists", () => {
    const blockLocal5 = renderizarIndiceComOrcamento(materialsLocal, 5);
    expect(blockLocal5).toBe("+12 materiais outside the index — ask for it by name.");
  });

  it("cortarTexto declares truncation with an ellipsis", () => {
    expect(cortarTexto("a".repeat(200), 20)).toHaveLength(20);
    expect(cortarTexto("a".repeat(200), 20).endsWith("…")).toBe(true);
    expect(cortarTexto("  curto \n demais  ", 50)).toBe("curto demais");
  });
});

describe("knowledge base index — in-process cache", () => {
  it("cache hits do not repeat summary queries", async () => {
    const stateLocal4 = stateInitial();
    const db = databaseFake(stateLocal4);
    const first = await buildKnowledgeIndexBlock(db, ORG, ["a1", "b2"], 600);
    expect(stateLocal4.consultas).toHaveLength(3);

    stateLocal4.consultas.length = 0;
    const second = await buildKnowledgeIndexBlock(db, ORG, ["b2", "a1"], 600);
    expect(second).toBe(first);

    expect(stateLocal4.consultas).toHaveLength(1);
  });

  it("short TTL expires and rebuilds", async () => {
    const stateLocal5 = stateInitial();
    const db = databaseFake(stateLocal5);
    const base = 1_000_000;
    const options = { agora: () => base };
    await buildKnowledgeIndexBlock(db, ORG, ["a1"], 600, options);
    stateLocal5.consultas.length = 0;

    options.agora = () => base + CACHE_TTL_MS - 1;
    await buildKnowledgeIndexBlock(db, ORG, ["a1"], 600, options);
    expect(stateLocal5.consultas).toHaveLength(1);

    stateLocal5.consultas.length = 0;
    options.agora = () => base + CACHE_TTL_MS;
    await buildKnowledgeIndexBlock(db, ORG, ["a1"], 600, options);
    expect(stateLocal5.consultas).toHaveLength(3); // expirou: montou de novo
  });

  it("new updated_at invalidates; publishing material does not wait for TTL", async () => {
    const stateLocal6 = stateInitial();
    const db = databaseFake(stateLocal6);
    await buildKnowledgeIndexBlock(db, ORG, ["a1"], 600);

    stateLocal6.faq.set("a1", "novo horário: 9h às 18h");
    stateLocal6.fontes[0] = { ...stateLocal6.fontes[0]!, updated_at: "2026-11-02T09:00:00.000Z" };
    const blockLocal6 = await buildKnowledgeIndexBlock(db, ORG, ["a1"], 600);
    expect(blockLocal6).toContain("novo horário: 9h às 18h");
  });

  it("a different materials list means a different key", async () => {
    const stateLocal7 = stateInitial();
    const db = databaseFake(stateLocal7);
    const one = await buildKnowledgeIndexBlock(db, ORG, ["a1"], 600);
    const two = await buildKnowledgeIndexBlock(db, ORG, ["a1", "b2"], 600);
    expect(two).not.toBe(one);
    expect(two).toContain("[b2]");
  });

  it("a different budget means a different key; truncation is not cached incorrectly", async () => {
    const stateLocal8 = stateInitial();
    const db = databaseFake(stateLocal8);
    const large = await buildKnowledgeIndexBlock(db, ORG, ["a1", "b2"], 10_000);
    const small = await buildKnowledgeIndexBlock(db, ORG, ["a1", "b2"], 5);
    expect(small).not.toBe(large);
    expect(small).toContain("+2 materiais outside the index — ask for it by name.");
  });

  it("cache is capped and never grows without limit", async () => {

    const db = {
      query: async (sql: string) => {
        if (sql.includes("from ai_knowledge_sources")) {
          return {
            rows: [
              {
                id: "a1",
                name: "Material",
                source_type: "documento",
                updated_at: "2026-11-01T00:00:00.000Z",
              },
            ],
          };
        }
        return { rows: [] };
      },
    } as never;
    for (let i = 0; i < CACHE_MAX_ENTRADAS + 5; i += 1) {

      await buildKnowledgeIndexBlock(db, `org-${i}`, ["a1"], 600);
    }
    expect(tamanhoDoCacheDoIndiceDeConhecimento()).toBeLessThanOrEqual(CACHE_MAX_ENTRADAS);
  });
});

describe("knowledge base index — measures 50 / 200 / 1,000 documents", () => {
  function collection(n: number): MaterialDoIndice[] {
    return Array.from({ length: n }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      nome: `Documento ${String(i).padStart(4, "0")} da empresa`,
      resumo: "Pergunta frequente que resume o material em uma linha de texto.",
    }));
  }

  it("respects default budget (600) and counts omissions with 50, 200 and 1,000 documents", () => {
    for (const n of [50, 200, 1000]) {
      const materialsLocal2 = collection(n);
      const natural = renderizarIndiceComOrcamento(materialsLocal2, 10_000_000);
      const withDefault = renderizarIndiceComOrcamento(materialsLocal2, 600);
      const rowsComplete = withDefault
        .split("\n")
        .filter((l) => l.startsWith("- ") && l.includes(" — ")).length;
      const rowsByName = withDefault
        .split("\n")
        .filter((l) => /^- \[\S+\] [^—-]+$/.test(l)).length;
      const outsideLocal = Number(
        withDefault
          .split("\n")
          .find((l) => l.startsWith("+"))
          ?.match(/^\+(\d+)/)?.[1] ?? 0,
      );


      expect(countPayloadTokens(withDefault)).toBeLessThanOrEqual(600);

      expect(rowsComplete + rowsByName + outsideLocal).toBe(n);

      expect(countPayloadTokens(natural)).toBeGreaterThan(600);
    }
  });
});
