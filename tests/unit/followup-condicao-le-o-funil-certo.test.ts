import { describe, expect, it, vi } from "vitest";

import { singlePipelineForStages, referencedStageIds } from "../../lib/followup/stages-referenced";
import { advanceActiveEnrollment, type AdminClient } from "../../lib/followup/engine";
import type { EnrollmentRow } from "../../lib/followup/node-handlers";
import type { FlowGraph, FlowNode } from "../../lib/followup/graph-schema";


const PIPELINE_SALES = "22222222-2222-4222-8222-222222222222";
const PIPELINE_CAPTURE = "11111111-1111-4111-8111-111111111111";
const STAGE_INTERESTED = "44444444-4444-4444-8444-444444444444";
const STAGE_WAITING = "33333333-3333-4333-8333-333333333333";

describe("funilUnicoDasEtapas", () => {
  it("all stages in the same funnel → that’s it", () => {
    expect(singlePipelineForStages([PIPELINE_SALES, PIPELINE_SALES])).toBe(PIPELINE_SALES);
  });

  it("different funnel stages → null (there is no way to choose one without guessing)", () => {
    expect(singlePipelineForStages([PIPELINE_SALES, PIPELINE_CAPTURE])).toBeNull();
  });

  it("no step → null (the graph does not mention steps)", () => {
    expect(singlePipelineForStages([])).toBeNull();
  });

  it("nulls do not count as a funnel", () => {
    expect(singlePipelineForStages([null, PIPELINE_SALES, undefined, ""])).toBe(PIPELINE_SALES);
    expect(singlePipelineForStages([null, null])).toBeNull();
  });

  it("DEGRADE instead of launching with a response that is not a list (fake Proxy)", () => {
    expect(singlePipelineForStages(null)).toBeNull();
    expect(singlePipelineForStages(undefined)).toBeNull();
    expect(singlePipelineForStages("vendas")).toBeNull();
  });
});

describe("idsDeEtapaCitados — the funnel anchor", () => {
  it("collect the condition stage_id per stage, without repeating", () => {
    const nodes = [
      {
        id: "c1",
        type: "condition",
        config: {
          combinator: "and",
          checks: [
            { field: "lead_stage", op: "eq", value: STAGE_INTERESTED },
            { field: "lead_stage", op: "eq", value: STAGE_INTERESTED },
            { field: "tag", op: "eq", value: "vip" },
          ],
        },
      },
    ] as unknown as FlowNode[];
    expect(referencedStageIds(nodes)).toEqual([STAGE_INTERESTED]);
  });

  it("name typed by hand (non-uuid) is not queryable and is left out", () => {
    const nodes = [
      {
        id: "c1",
        type: "condition",
        config: { combinator: "and", checks: [{ field: "lead_stage", op: "eq", value: "Interessado" }] },
      },
    ] as unknown as FlowNode[];
    expect(referencedStageIds(nodes)).toEqual([]);
  });
});

const NOW = new Date("2026-10-15T12:00:00.000Z");


function deps(db: AdminClient) {
  return { db, clock: () => NOW, enqueueJob: async () => {} };
}

function enrollment(): EnrollmentRow {
  return {
    id: "enr-1",
    organization_id: "org-1",
    pointer_id: "ptr-1",
    version_id: "ver-1",
    contact_id: "contato-1",
    conversation_id: null,
    current_node_id: "cond-1",
    status: "active",
    next_eval_at: NOW.toISOString(),
    claimed_until: null,
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    steps_taken: 1,
    outcome: null,
    cancel_reason: null,
    started_at: NOW.toISOString(),
    completed_at: null,
    updated_at: NOW.toISOString(),
  };
}

function graph(stage: string): FlowGraph {
  return {
    nodes: [
      {
        id: "cond-1",
        type: "condition",
        label: "Está na etapa?",
        position: { x: 0, y: 0 },
        config: { combinator: "and", checks: [{ field: "lead_stage", op: "eq", value: stage }] },
      },
      { id: "sim", type: "end", label: "Yes", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
      { id: "nao", type: "end", label: "No", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
    ],
    edges: [
      { id: "e1", source: "cond-1", target: "sim", priority: 0, condition: { type: "cond_result", value: true } },
      { id: "e2", source: "cond-1", target: "nao", priority: 0, condition: { type: "cond_result", value: false } },
    ],
  } as unknown as FlowGraph;
}

function databaseFalse(opts: { funis?: (string | null)[]; comMetodo?: boolean }) {
  const loadLeadFacts = vi.fn(async () => ({ lead_stage: STAGE_INTERESTED, tags: [] }));
  const loadPipelinesOfStages = vi.fn(async () => opts.funis ?? []);
  const db: Record<string, unknown> = {
    loadFlowGraph: async () => graph(STAGE_INTERESTED),
    loadLeadFacts,
    loadEnrollmentEvents: async () => [],
    loadLastInboundBody: async () => null,
    loadFlowPointerName: async () => null,
    insertEnrollmentEvent: async () => ({ inserted: true }),
    updateEnrollment: async () => {},
    applyEnrollmentStep: async () => {},
    assertServiceBoundary: async () => {},
    assertAgenda: async () => {},
    retornoQueSeguraOFluxo: async () => null,
  };
  if (opts.comMetodo !== false) db.loadFunisDasEtapas = loadPipelinesOfStages;
  return { db: db as unknown as AdminClient, loadLeadFacts, loadFunisDasEtapas: loadPipelinesOfStages };
}

describe("the engine cuts the opportunity through the flow funnel", () => {
  it("graph cites Sales stage → loadLeadFacts receives the Sales funnel", async () => {
    const { db, loadLeadFacts, loadFunisDasEtapas: loadPipelinesOfStages } = databaseFalse({ funis: [PIPELINE_SALES] });

    await advanceActiveEnrollment(deps(db), enrollment());

    expect(loadPipelinesOfStages).toHaveBeenCalledWith("org-1", [STAGE_INTERESTED]);
    expect(loadLeadFacts).toHaveBeenCalledWith("org-1", "contato-1", PIPELINE_SALES);
  });

  it("different funnel steps → no clipping (previous behavior)", async () => {
    const { db, loadLeadFacts } = databaseFalse({ funis: [PIPELINE_SALES, PIPELINE_CAPTURE] });

    await advanceActiveEnrollment(deps(db), enrollment());

    expect(loadLeadFacts).toHaveBeenCalledWith("org-1", "contato-1", null);
  });

  it("adapter without method → without cutting, and without breaking", async () => {
    const { db, loadLeadFacts, loadFunisDasEtapas: loadPipelinesOfStages } = databaseFalse({ comMetodo: false });

    await advanceActiveEnrollment(deps(db), enrollment());

    expect(loadPipelinesOfStages).not.toHaveBeenCalled();
    expect(loadLeadFacts).toHaveBeenCalledWith("org-1", "contato-1", null);
  });
});
