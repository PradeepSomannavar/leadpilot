import { describe, expect, it } from "vitest";

import type { FlowNode } from "./graph-schema";
import { carregaEtapasCitadas, idsDeEtapaCitados, nomesDasEtapas } from "./etapas-citadas";

const ID_A = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
const ID_B = "7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d";
const pos = { x: 0, y: 0 };

function condition(id: string, checks: Extract<FlowNode, { type: "condition" }>["config"]["checks"]): FlowNode {
  return { id, type: "condition", label: id, position: pos, config: { combinator: "and", checks } };
}

describe("idsDeEtapaCitados", () => {
  it("collects unique id-shaped stage references from all condition nodes", () => {
    const nodes: FlowNode[] = [
      condition("c1", [
        { field: "lead_stage", op: "eq", value: ID_A },
        { field: "lead_stage", op: "neq", value: "PAGO" },
        { field: "tag", op: "eq", value: ID_B }, // id em outro campo não é etapa
      ]),
      condition("c2", [{ field: "lead_stage", op: "eq", value: ` ${ID_A} ` }]),
      { id: "t", type: "trigger", label: "t", position: pos, config: {} },
    ];
    expect(idsDeEtapaCitados(nodes)).toEqual([ID_A]);
  });
});


function customerFake(reply: { data: unknown; error: { message: string } | null }) {
  const request: { tabela?: string; filtros: Array<[string, unknown]> } = { filtros: [] };
  const query = {
    select: () => query,
    eq: (col: string, v: unknown) => (request.filtros.push([col, v]), query),
    in: (col: string, v: unknown) => (request.filtros.push([col, v]), Promise.resolve(reply)),
  };
  return {
    pedido: request,
    cliente: { from: (t: string) => ((request.tabela = t), query) } as never,
  };
}

describe("carregaEtapasCitadas", () => {
  it("no stage references means no database queries", async () => {
    const { cliente: customer, pedido: requestLocal } = customerFake({ data: [], error: null });
    const r = await carregaEtapasCitadas(customer, "org-1", [condition("c1", [{ field: "tag", op: "eq", value: "vip" }])]);
    expect(r).toEqual({ ok: true, etapas: new Map() });
    expect(requestLocal.tabela).toBeUndefined();
  });

  it("organization-filtered reads return Stage · Pipeline and archival state", async () => {
    const { cliente: customerLocal, pedido: requestLocal2 } = customerFake({
      data: [{ id: ID_A, name: "Pago", is_archived: true, is_lost: false, crm_pipelines: { name: "Sales", settings: null } }],
      error: null,
    });
    const r = await carregaEtapasCitadas(customerLocal, "org-1", [condition("c1", [{ field: "lead_stage", op: "eq", value: ID_A }])]);
    expect(requestLocal2.tabela).toBe("crm_stages");
    expect(requestLocal2.filtros).toContainEqual(["organization_id", "org-1"]);
    expect(r).toEqual({ ok: true, etapas: new Map([[ID_A, { nome: "Pago · Sales", arquivada: true, isPerda: false, settingsDoFunil: null }]]) });
    if (!r.ok) return;
    expect(nomesDasEtapas(r.etapas).etapa?.(ID_A)).toBe("Pago · Sales");
    expect(nomesDasEtapas(r.etapas).etapa?.(ID_B)).toBeNull();
  });

  it("read failures return explicit errors, never empty lists implying deleted stages", async () => {
    const { cliente: customerLocal2 } = customerFake({ data: null, error: { message: "timeout" } });
    const r = await carregaEtapasCitadas(customerLocal2, "org-1", [condition("c1", [{ field: "lead_stage", op: "eq", value: ID_A }])]);
    expect(r).toEqual({ ok: false, mensagem: "timeout" });
  });
});
