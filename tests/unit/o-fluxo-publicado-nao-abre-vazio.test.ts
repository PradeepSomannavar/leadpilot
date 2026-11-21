import { describe, expect, it, vi } from "vitest";

import { rascunhoDoFluxo } from "@/lib/followup/rascunho";

const GRAFO_NO_AR = {
  nodes: [
    { id: "t1", type: "trigger", label: "Conversa esfriou", position: { x: 0, y: 0 }, config: {} },
    { id: "e1", type: "end", label: "End", position: { x: 200, y: 0 }, config: { outcome: "exhausted" } },
  ],
  edges: [{ id: "a", source: "t1", target: "e1", priority: 0, condition: { type: "always" } }],
};

/** Dublê mínimo do PostgREST: só o encadeamento que `rascunhoDoFluxo` usa. */
function supabaseFake(versao: unknown, espiao?: (filtros: Record<string, string>) => void) {
  const filtros: Record<string, string> = {};
  const chain = {
    select: () => chain,
    eq: (col: string, val: string) => {
      filtros[col] = val;
      return chain;
    },
    maybeSingle: async () => {
      espiao?.(filtros);
      return { data: versao, error: null };
    },
  };
  return { from: () => chain } as never;
}

describe("o rascunho que a tela desenha", () => {
  it("rascunho AUSENTE com versão publicada: abre o que está NO AR", () => {
    return expect(
      rascunhoDoFluxo(
        supabaseFake({ graph: GRAFO_NO_AR }),
        { draft_graph: null, active_version_id: "v1" },
        "org-1",
      ),
    ).resolves.toEqual(GRAFO_NO_AR);
  });

  it("rascunho PRESENTE vence a versão publicada — nunca sobrescreve edição em curso", () => {
    // O controle que impede o conserto de virar outro defeito: quem tem
    // trabalho salvo e não publicado não pode ver esse trabalho sumir.
    const rascunho = { nodes: [{ id: "x" }], edges: [] };
    return expect(
      rascunhoDoFluxo(
        supabaseFake({ graph: GRAFO_NO_AR }),
        { draft_graph: rascunho, active_version_id: "v1" },
        "org-1",
      ),
    ).resolves.toEqual(rascunho);
  });

  it("fluxo NOVO de verdade (sem rascunho e sem versão) abre em branco", () => {
    // Sem este caso, "sempre buscar a versão" satisfaria o primeiro — e o
    // canvas em branco é a resposta certa para quem está começando.
    return expect(
      rascunhoDoFluxo(supabaseFake(null), { draft_graph: null, active_version_id: null }, "org-1"),
    ).resolves.toBeNull();
  });

  it("a busca da versão é filtrada por ORGANIZAÇÃO, não só por id", () => {
    const visto: Record<string, string>[] = [];
    return rascunhoDoFluxo(
      supabaseFake({ graph: GRAFO_NO_AR }, (f) => visto.push({ ...f })),
      { draft_graph: null, active_version_id: "v1" },
      "org-1",
    ).then(() => {
      expect(visto[0]).toEqual({ id: "v1", organization_id: "org-1" });
    });
  });

  it("falha ao ler a versão degrada para branco, e não explode a tela", () => {
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.maybeSingle = async () => ({ data: null, error: { message: "boom" } });
    const quebrado = { from: () => chain } as never;
    return expect(
      rascunhoDoFluxo(quebrado, { draft_graph: null, active_version_id: "v1" }, "org-1"),
    ).resolves.toBeNull();
  });
});

describe("os dois lugares que abriam a tela continuam perguntando ao rascunho", () => {
  const ler = async (p: string) => (await import("node:fs")).readFileSync(p, "utf8");

  it("a rota GET resolve o rascunho pela regra, não pela coluna crua", async () => {
    const fonte = await ler("app/api/v1/ai/followup-flows/[id]/route.ts");
    expect(fonte, "a rota parou de importar a regra").toMatch(
      /import \{ rascunhoDoFluxo \} from "@\/lib\/followup\/rascunho"/,
    );
    expect(fonte, "o call site da rota sumiu — o GET volta a devolver draft_graph nulo").toMatch(
      /const draft_graph = await rascunhoDoFluxo\(/,
    );
    expect(
      fonte,
      "o resultado deixou de entrar na resposta: a regra roda e ninguém usa",
    ).toMatch(/\n\s*draft_graph,/);
  });

  it("a página do construtor lê pelo carregador compartilhado", async () => {
    const fonte = await ler("app/app/ai/followups/[id]/page.tsx");
    expect(fonte, "a página voltou a montar a leitura por conta própria").toMatch(
      /const flow = await carregarFluxoParaEdicao\(/,
    );
    expect(fonte, "o resultado do carregador deixou de chegar ao construtor").toMatch(
      /initialData=\{flow\}/,
    );
  });

  it("o carregador do construtor resolve o rascunho pela regra", async () => {
    const fonte = await ler("lib/followup/editar.ts");
    expect(fonte, "o carregador parou de importar a regra").toMatch(
      /import \{ rascunhoDoFluxo \} from "\.\/rascunho"/,
    );
    expect(fonte, "o call site do carregador sumiu — o canvas volta a abrir em branco").toMatch(
      /const draft_graph = await rascunhoDoFluxo\(/,
    );
    expect(
      fonte,
      "o resultado deixou de ser passado adiante: o canvas lê `initialData.draft_graph`",
    ).toMatch(/\n\s*draft_graph,/);
  });
});
