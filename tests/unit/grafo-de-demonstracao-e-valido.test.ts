import { describe, expect, it } from "vitest";

import { flowGraphSchema } from "@/lib/followup/graph-schema";
import { validateFlowForPublish } from "@/lib/followup/validate-publish";
import { inscricoesDeDemonstracao } from "../../scripts/lib/followups-de-demonstracao";
import { GRAFO_DE_DEMONSTRACAO, NO_ESPERA } from "../../scripts/lib/grafo-de-demonstracao";

describe("grafo de demonstração do follow-up", () => {
  it("passa pelo flowGraphSchema que a API usa", () => {
    const r = flowGraphSchema.safeParse(GRAFO_DE_DEMONSTRACAO);
    expect(
      r.success ? null : JSON.stringify(r.error.issues, null, 2),
      "o grafo do seed não abriria no construtor",
    ).toBeNull();
  });

  it("o schema REPROVA um grafo quebrado (controle do instrumento)", () => {
    const curto = flowGraphSchema.safeParse({ nodes: [GRAFO_DE_DEMONSTRACAO.nodes[0]], edges: [] });
    expect(curto.success, "um grafo de um nó só deveria ser recusado").toBe(false);

    const esperaCurta = flowGraphSchema.safeParse({
      ...GRAFO_DE_DEMONSTRACAO,
      nodes: GRAFO_DE_DEMONSTRACAO.nodes.map((n) =>
        n.id === NO_ESPERA ? { ...n, config: { mode: "fixed", duration_ms: 30_000 } } : n,
      ),
    });
    expect(esperaCurta.success, "30s está abaixo do piso de 300.000 ms").toBe(false);
  });

  it("o construtor PUBLICARIA este grafo", () => {
    const r = validateFlowForPublish(flowGraphSchema.parse(GRAFO_DE_DEMONSTRACAO));
    expect(r.ok ? null : JSON.stringify(r.errors, null, 2)).toBeNull();
  });

  it("os ids que as inscrições e a trilha delas apontam existem no grafo", () => {
    const ids = new Set(GRAFO_DE_DEMONSTRACAO.nodes.map((n) => n.id));
    for (const inscricao of inscricoesDeDemonstracao(Date.now(), "evento")) {
      const usados = [inscricao.estado.current_node_id, ...inscricao.passos("inscricao").map((p) => p.node_id)];
      for (const id of usados) {
        expect(ids.has(id), `"${inscricao.contato.nome}" usa o nó "${id}", que não está no grafo`).toBe(true);
      }
    }
  });

  it("toda aresta liga dois nós que existem", () => {
    const ids = new Set(GRAFO_DE_DEMONSTRACAO.nodes.map((n) => n.id));
    for (const e of GRAFO_DE_DEMONSTRACAO.edges) {
      expect(ids.has(e.source), `aresta ${e.id}: origem "${e.source}" não existe`).toBe(true);
      expect(ids.has(e.target), `aresta ${e.id}: destino "${e.target}" não existe`).toBe(true);
    }
  });
});
