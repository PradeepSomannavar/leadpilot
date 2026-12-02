import { describe, expect, it, vi } from "vitest";

import { rascunhoDoFluxo } from "@/lib/followup/rascunho";

const GRAPH_IN_AR = {
  nodes: [
    { id: "t1", type: "trigger", label: "Conversa esfriou", position: { x: 0, y: 0 }, config: {} },
    { id: "e1", type: "end", label: "End", position: { x: 200, y: 0 }, config: { outcome: "exhausted" } },
  ],
  edges: [{ id: "a", source: "t1", target: "e1", priority: 0, condition: { type: "always" } }],
};


function supabaseFake(version: unknown, spy?: (filters: Record<string, string>) => void) {
  const filters: Record<string, string> = {};
  const chain = {
    select: () => chain,
    eq: (col: string, val: string) => {
      filters[col] = val;
      return chain;
    },
    maybeSingle: async () => {
      spy?.(filters);
      return { data: version, error: null };
    },
  };
  return { from: () => chain } as never;
}

describe("the sketch that the screen draws", () => {
  it("ABSENT draft with published version: opens what is OUT", () => {
    return expect(
      rascunhoDoFluxo(
        supabaseFake({ graph: GRAPH_IN_AR }),
        { draft_graph: null, active_version_id: "v1" },
        "org-1",
      ),
    ).resolves.toEqual(GRAPH_IN_AR);
  });

  it("PRESENT draft beats the published version — never overwrites current editing", () => {


    const draft = { nodes: [{ id: "x" }], edges: [] };
    return expect(
      rascunhoDoFluxo(
        supabaseFake({ graph: GRAPH_IN_AR }),
        { draft_graph: draft, active_version_id: "v1" },
        "org-1",
      ),
    ).resolves.toEqual(draft);
  });

  it("Real NEW flow (no draft and no version) opens blank", () => {


    return expect(
      rascunhoDoFluxo(supabaseFake(null), { draft_graph: null, active_version_id: null }, "org-1"),
    ).resolves.toBeNull();
  });

  it("the version search is filtered by ORGANIZATION, not just by id", () => {
    const visa: Record<string, string>[] = [];
    return rascunhoDoFluxo(
      supabaseFake({ graph: GRAPH_IN_AR }, (f) => visa.push({ ...f })),
      { draft_graph: null, active_version_id: "v1" },
      "org-1",
    ).then(() => {
      expect(visa[0]).toEqual({ id: "v1", organization_id: "org-1" });
    });
  });

  it("failure to read the version degrades to white, and the screen does not explode", () => {
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.maybeSingle = async () => ({ data: null, error: { message: "boom" } });
    const broken = { from: () => chain } as never;
    return expect(
      rascunhoDoFluxo(broken, { draft_graph: null, active_version_id: "v1" }, "org-1"),
    ).resolves.toBeNull();
  });
});

describe("the two places that opened the screen keep asking the draft", () => {
  const read = async (p: string) => (await import("node:fs")).readFileSync(p, "utf8");

  it("the GET route resolves the draft by rule, not by raw column", async () => {
    const source = await read("app/api/v1/ai/followup-flows/[id]/route.ts");
    expect(source, "a rota parou de importar a regra").toMatch(
      /import \{ rascunhoDoFluxo \} from "@\/lib\/followup\/rascunho"/,
    );
    expect(source, "o call site da rota sumiu — o GET volta a devolver draft_graph nulo").toMatch(
      /const draft_graph = await rascunhoDoFluxo\(/,
    );
    expect(
      source,
      "o resultado deixou de entrar na resposta: a regra roda e ninguém usa",
    ).toMatch(/\n\s*draft_graph,/);
  });

  it("builder page reads from shared loader", async () => {
    const source = await read("app/app/ai/followups/[id]/page.tsx");
    expect(source, "a página voltou a montar a leitura por conta própria").toMatch(
      /const flow = await carregarFluxoParaEdicao\(/,
    );
    expect(source, "o resultado do carregador deixou de chegar ao construtor").toMatch(
      /initialData=\{flow\}/,
    );
  });

  it("constructor loader resolves draft by rule", async () => {
    const source = await read("lib/followup/editar.ts");
    expect(source, "o carregador parou de importar a regra").toMatch(
      /import \{ rascunhoDoFluxo \} from "\.\/rascunho"/,
    );
    expect(source, "o call site do carregador sumiu — o canvas volta a abrir em branco").toMatch(
      /const draft_graph = await rascunhoDoFluxo\(/,
    );
    expect(
      source,
      "o resultado deixou de ser passado adiante: o canvas lê `initialData.draft_graph`",
    ).toMatch(/\n\s*draft_graph,/);
  });
});
