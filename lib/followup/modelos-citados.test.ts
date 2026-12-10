import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import type { FlowEdge, FlowGraph, FlowNode } from "./graph-schema";
import { loadReferencedTemplates, referencedTemplateIds } from "./templates-referenced";
import { MISSING_TEMPLATE_MESSAGE, validateFlowForPublish } from "./validate-publish";

const pos = { x: 0, y: 0 };
const ORG = "11111111-1111-4111-8111-111111111111";
const FROM_ACCOUNT = "22222222-2222-4222-8222-222222222222";
const OF_OUTSIDE = "33333333-3333-4333-8333-333333333333";
const PLAN_B_OF_OUTSIDE = "44444444-4444-4444-8444-444444444444";

function flow(...actions: FlowNode[]): FlowGraph {
  const ids = ["t", ...actions.map((a) => a.id), "fim"];
  const nodes: FlowNode[] = [
    { id: "t", type: "trigger", label: "t", position: pos, config: {} },
    ...actions,
    { id: "fim", type: "end", label: "fim", position: pos, config: { outcome: "exhausted" } },
  ];
  const edges: FlowEdge[] = ids.slice(1).map((targetLocal, i) => ({
    id: `e${i}`,
    source: ids[i]!,
    target: targetLocal,
    priority: 0,
    condition: { type: "always" },
  }));
  return { nodes, edges };
}
const model = (id: string, templateId: string): FlowNode => ({
  id,
  type: "action",
  label: id,
  position: pos,
  config: { mode: "template", template_id: templateId },
});
const ai = (id: string, fallback?: string): FlowNode => ({
  id,
  type: "action",
  label: id,
  position: pos,
  config: { mode: "ai_message", prompt_hint: "oi", ...(fallback ? { fallback_template_id: fallback } : {}) },
});

describe("validateFlowForPublish — templates absent from this account", () => {
  it("rejects missing step/fallback templates with one issue per node", () => {
    const r = validateFlowForPublish(flow(model("m1", OF_OUTSIDE), ai("ia1", PLAN_B_OF_OUTSIDE)), {
      modelos: { prontos: new Set([FROM_ACCOUNT]), doCanal: new Set([FROM_ACCOUNT]) },
      exigeModeloForaDaJanela: false,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual([
      { node_id: "ia1", code: "modelo_inexistente", message: MISSING_TEMPLATE_MESSAGE },
      { node_id: "m1", code: "modelo_inexistente", message: MISSING_TEMPLATE_MESSAGE },
    ]);
  });

  it("existing account templates pass", () => {
    const r = validateFlowForPublish(flow(model("m1", FROM_ACCOUNT), ai("ia1", FROM_ACCOUNT), ai("ia2")), {
      modelos: { prontos: new Set(), doCanal: new Set([FROM_ACCOUNT]) },
      exigeModeloForaDaJanela: false,
    });
    expect(r).toEqual({ ok: true });
  });

  it("template steps accept ready text; fallback requires channel template", () => {
    const r = validateFlowForPublish(flow(model("m1", FROM_ACCOUNT), ai("ia1", FROM_ACCOUNT)), {
      modelos: { prontos: new Set([FROM_ACCOUNT]), doCanal: new Set() },
      exigeModeloForaDaJanela: false,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual([{ node_id: "ia1", code: "modelo_inexistente", message: MISSING_TEMPLATE_MESSAGE }]);
  });

  it("absent database set skips verification rather than guesses", () => {
    expect(validateFlowForPublish(flow(model("m1", OF_OUTSIDE)))).toEqual({ ok: true });
  });
});


function customerThatRecords(rows: Record<string, { id: string }[]>) {
  const filters: string[] = [];
  const client = {
    from(table: string) {
      const q = {
        select: (c: string) => (filters.push(`${table}.select(${c})`), q),
        eq: (col: string, v: string) => (filters.push(`${table}.eq(${col},${v})`), q),
        in: (col: string, vs: string[]) => {
          filters.push(`${table}.in(${col},${vs.join("|")})`);
          return Promise.resolve({ data: rows[table] ?? [], error: null });
        },
      };
      return q;
    },
  };
  return { client: client as unknown as SupabaseClient, filtros: filters };
}

describe("carregaModelosCitados", () => {
  it("filters BOTH tables by organization_id and combines existing templates", async () => {
    const { client, filtros: filtersLocal } = customerThatRecords({
      message_templates: [{ id: FROM_ACCOUNT }],
      meta_templates: [{ id: PLAN_B_OF_OUTSIDE }],
    });
    const r = await loadReferencedTemplates(client, ORG, flow(model("m1", FROM_ACCOUNT), ai("ia1", PLAN_B_OF_OUTSIDE)).nodes);
    expect(r).toEqual({ ok: true, modelos: { prontos: new Set([FROM_ACCOUNT]), doCanal: new Set([PLAN_B_OF_OUTSIDE]) } });
    expect(filtersLocal).toEqual([
      "message_templates.select(id)",
      `message_templates.eq(organization_id,${ORG})`,
      `message_templates.in(id,${FROM_ACCOUNT}|${PLAN_B_OF_OUTSIDE})`,
      "meta_templates.select(id)",
      `meta_templates.eq(organization_id,${ORG})`,
      `meta_templates.in(id,${FROM_ACCOUNT}|${PLAN_B_OF_OUTSIDE})`,
    ]);
  });

  it("no referenced templates means no queries", async () => {
    const { client, filtros: filtersLocal2 } = customerThatRecords({});
    expect(await loadReferencedTemplates(client, ORG, flow(ai("ia1")).nodes)).toEqual({
      ok: true,
      modelos: { prontos: new Set(), doCanal: new Set() },
    });
    expect(filtersLocal2).toEqual([]);
  });

  it("read errors never imply deleted templates", async () => {
    const client = {
      from: () => ({
        select: () => ({ eq: () => ({ in: () => Promise.resolve({ data: null, error: { message: "caiu" } }) }) }),
      }),
    } as unknown as SupabaseClient;
    expect(await loadReferencedTemplates(client, ORG, flow(model("m1", FROM_ACCOUNT)).nodes)).toEqual({
      ok: false,
      mensagem: "caiu",
    });
  });

  it("idsDeModeloCitados deduplicates template_id and fallback_template_id", () => {
    expect(referencedTemplateIds(flow(model("m1", FROM_ACCOUNT), ai("ia1", FROM_ACCOUNT), ai("ia2")).nodes)).toEqual([FROM_ACCOUNT]);
  });
});
