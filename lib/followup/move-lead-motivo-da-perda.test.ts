import { describe, expect, it } from "vitest";

import { moveLeadConfigSchema, type FlowGraph, type FlowEdge, type FlowNode } from "./graph-schema";
import { idsDeEtapaCitados, carregaEtapasCitadas } from "./etapas-citadas";
import { validateFlowForPublish } from "./validate-publish";
import { decideMotivoDaPerda } from "../leads/motivo-da-perda";

const pos = { x: 0, y: 0 };
const LOSS = "aaaaaaaa-1111-4111-8111-111111111111";
const COMMON = "bbbbbbbb-2222-4222-8222-222222222222";

function trigger(id: string): FlowNode {
  return { id, type: "trigger", label: id, position: pos, config: {} };
}
function end(id: string): FlowNode {
  return { id, type: "end", label: id, position: pos, config: { outcome: "exhausted" } };
}
function edge(source: string, target: string): FlowEdge {
  return { id: `e-${source}-${target}`, source, target, priority: 0, condition: { type: "always" } };
}
function move(stage_id: string, lost_reason?: string): FlowNode {
  return {
    id: "m1",
    type: "move_lead",
    label: "Move",
    position: pos,
    config: lost_reason === undefined ? { stage_id } : { stage_id, lost_reason },
  };
}
function graph(node: FlowNode): FlowGraph {
  return { nodes: [trigger("t1"), node, end("fim")], edges: [edge("t1", node.id), edge(node.id, "fim")] };
}
function database() {
  return new Map([
    [LOSS, { nome: "Lost · Sales", arquivada: false, isPerda: true, settingsDoFunil: { lost_reasons: ["No budget"] } }],
    [COMMON, { nome: "Proposta · Vendas", arquivada: false, isPerda: false, settingsDoFunil: null }],
  ]);
}
function publish(g: FlowGraph) {
  const stages = new Map(idsDeEtapaCitados(g.nodes).flatMap((id) => (database().has(id) ? [[id, database().get(id)!] as const] : [])));
  return validateFlowForPublish(g, { etapas: stages });
}
const codes = (r: ReturnType<typeof validateFlowForPublish>) => (r.ok ? [] : r.errors.map((e) => e.code));

describe("moveLeadConfigSchema — block contract", () => {
  it("accepts legacy stage_id-only graphs", () => {
    expect(moveLeadConfigSchema.safeParse({ stage_id: COMMON }).success).toBe(true);
  });

  it("accepts lost_reason", () => {
    const r = moveLeadConfigSchema.safeParse({ stage_id: LOSS, lost_reason: "no_response" });
    expect(r.success).toBe(true);
  });

  it("rejects reasons exceeding 500 characters", () => {
    expect(moveLeadConfigSchema.safeParse({ stage_id: LOSS, lost_reason: "x".repeat(501) }).success).toBe(false);
  });

  it("strictObject rejects unknown keys", () => {
    expect(moveLeadConfigSchema.safeParse({ stage_id: LOSS, pipeline_id: "f1" }).success).toBe(false);
  });
});

describe("publishing loss stages requires reasons", () => {
  it("rejects unexplained loss and provides guidance", () => {
    const r = publish(graph(move(LOSS)));
    expect(codes(r)).toEqual(["motivo_da_perda_ausente"]);
    if (r.ok) return;
    expect(r.errors[0]!.message).toMatch(/Loss reason/i);
  });

  it("rejects whitespace-only loss reasons", () => {
    expect(codes(publish(graph(move(LOSS, "   "))))).toEqual(["motivo_da_perda_ausente"]);
  });

  it("accepts canonical no_response reason", () => {
    expect(publish(graph(move(LOSS, "no_response")))).toEqual({ ok: true });
  });

  it("accepts custom pipeline reasons", () => {
    expect(publish(graph(move(LOSS, "No budget")))).toEqual({ ok: true });
  });

  it("rejects unlisted reasons", () => {
    const r = publish(graph(move(LOSS, "virou poeira")));
    expect(codes(r)).toEqual(["motivo_da_perda_invalido"]);
    if (r.ok) return;
    expect(r.errors[0]!.message).toMatch(/The box "Move" has a loss reason that isn't in this pipeline's list — choose one of the configured reasons\./);
  });

  it("ordinary stages publish without reasons and tolerate supplied reasons", () => {
    expect(publish(graph(move(COMMON)))).toEqual({ ok: true });
    expect(publish(graph(move(COMMON, "no_response")))).toEqual({ ok: true });
  });
});

describe("publishing mirrors the canonical rule", () => {
  it("loss without new/stored reason yields lost_reason_required", () => {
    const v = decideMotivoDaPerda({ etapaDeDestino: { id: LOSS, is_lost: true }, motivo: null, motivoAtual: null });
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.codigo).toBe("lost_reason_required");
  });

  it("loss with reason passes and persists reason in patch", () => {
    expect(
      decideMotivoDaPerda({ etapaDeDestino: { id: LOSS, is_lost: true }, motivo: "no_response", motivoAtual: null }),
    ).toEqual({ ok: true, patch: { lost_reason: "no_response" } });
  });
});

describe("carregaEtapasCitadas reads is_lost and pipeline reasons", () => {
  it("organization-filtered reads include loss flag and pipeline settings", async () => {
    const request: { tabela?: string; filtros: Array<[string, unknown]> } = { filtros: [] };
    const query = {
      select: () => query,
      eq: (col: string, v: unknown) => (request.filtros.push([col, v]), query),
      in: () =>
        Promise.resolve({
          data: [
            { id: LOSS, name: "Lost", is_archived: false, is_lost: true, crm_pipelines: { name: "Sales", settings: { lost_reasons: ["No budget"] } } },
          ],
          error: null,
        }),
    };
    const customer = { from: (t: string) => ((request.tabela = t), query) } as never;
    const r = await carregaEtapasCitadas(customer, "org-1", [move(LOSS, "no_response")]);
    expect(request.tabela).toBe("crm_stages");
    expect(request.filtros).toContainEqual(["organization_id", "org-1"]);
    expect(r).toEqual({
      ok: true,
      etapas: new Map([
        [LOSS, { nome: "Lost · Sales", arquivada: false, isPerda: true, settingsDoFunil: { lost_reasons: ["No budget"] } }],
      ]),
    });
  });
});
