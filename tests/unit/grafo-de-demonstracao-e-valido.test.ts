import { describe, expect, it } from "vitest";

import { flowGraphSchema } from "@/lib/followup/graph-schema";
import { validateFlowForPublish } from "@/lib/followup/validate-publish";
import { inscricoesDeDemonstracao } from "../../scripts/lib/followups-de-demonstracao";
import { GRAFO_DE_DEMONSTRACAO, NO_ESPERA } from "../../scripts/lib/grafo-de-demonstracao";

describe("follow-up demonstration graph", () => {
  it("passes through the flowGraphSchema that the API uses", () => {
    const r = flowGraphSchema.safeParse(GRAFO_DE_DEMONSTRACAO);
    expect(
      r.success ? null : JSON.stringify(r.error.issues, null, 2),
      "o grafo do seed não abriria no construtor",
    ).toBeNull();
  });

  it("the schema FAILS a broken graph (instrument control)", () => {
    const short = flowGraphSchema.safeParse({ nodes: [GRAFO_DE_DEMONSTRACAO.nodes[0]], edges: [] });
    expect(short.success, "um grafo de um nó só deveria ser recusado").toBe(false);

    const waitShort = flowGraphSchema.safeParse({
      ...GRAFO_DE_DEMONSTRACAO,
      nodes: GRAFO_DE_DEMONSTRACAO.nodes.map((n) =>
        n.id === NO_ESPERA ? { ...n, config: { mode: "fixed", duration_ms: 30_000 } } : n,
      ),
    });
    expect(waitShort.success, "30s está abaixo do piso de 300.000 ms").toBe(false);
  });

  it("the constructor would PUBLISH this graph", () => {
    const r = validateFlowForPublish(flowGraphSchema.parse(GRAFO_DE_DEMONSTRACAO));
    expect(r.ok ? null : JSON.stringify(r.errors, null, 2)).toBeNull();
  });

  it("the ids that the inscriptions and their trail point to exist in the graph", () => {
    const ids = new Set(GRAFO_DE_DEMONSTRACAO.nodes.map((n) => n.id));
    for (const registration of inscricoesDeDemonstracao(Date.now(), "evento")) {
      const usados = [registration.estado.current_node_id, ...registration.passos("inscricao").map((p) => p.node_id)];
      for (const id of usados) {
        expect(ids.has(id), `"${registration.contato.nome}" usa o nó "${id}", que não está no grafo`).toBe(true);
      }
    }
  });

  it("every edge connects two nodes that exist", () => {
    const ids = new Set(GRAFO_DE_DEMONSTRACAO.nodes.map((n) => n.id));
    for (const e of GRAFO_DE_DEMONSTRACAO.edges) {
      expect(ids.has(e.source), `aresta ${e.id}: origem "${e.source}" não existe`).toBe(true);
      expect(ids.has(e.target), `aresta ${e.id}: destino "${e.target}" não existe`).toBe(true);
    }
  });
});
