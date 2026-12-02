import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const pickToolsFromMcp = vi.fn((input: { toolIds: string[] }) =>
  Object.fromEntries(input.toolIds.map((id) => [id, {}])),
);

vi.mock("@/lib/ai/runtime/tools", () => ({ pickToolsFromMcp }));
vi.mock("@/lib/ai/runtime/mcp_token", () => ({
  mintEphemeralToken: vi.fn(async () => ({ id: "tok-1" })),
  revokeEphemeralToken: vi.fn(async () => {}),
}));
vi.mock("@/lib/instalacao/modulos", () => ({ modulosLigados: vi.fn(async () => []) }));
vi.mock("@/lib/atendimento/fronteira-server", () => ({
  currentExecutionJob: () => undefined,
  currentExecutionBoundary: () => undefined,
}));

const { buildMcpTurnTools } = await import("@/lib/agent-engine/edge/crm/mcp-tools");
const { COBERTA_PELA_NATIVA: COBERTA_BY_NATIVE } = await import("@/lib/mcp/tools/ferramentas-do-harness");
const { EQUIVALENTE_NO_OPERADOR: EQUIVALENT_IN_OPERATOR } = await import("@/lib/agent-engine/agent/entrega-de-capacidade");
const { turnoProjeta: shiftProjeta } = await import("@/lib/agent-engine/agent/projecao");
const { idsDoCatalogoQueContamParaAProjecao: idsCatalogThatCountToProjection } = await import("@/lib/agent-engine/edge/crm/mcp-tools");

const TOOLS = ["crm_search_knowledge", "crm_schedule_followup", "crm_list_tags"];


const supabaseWithoutServerExterno = {
  from: () => ({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
    }),
  }),
};

async function build(toolIds: string[], nativasShift?: string[]) {
  const agentConfig = {
    agentId: "agente-1",
    toolIds,
    pipelineIds: [],

    followup: { enabled: true, callback_enabled: true },
  };
  const out = await buildMcpTurnTools(
    { supabase: supabaseWithoutServerExterno as never },
    { organizationId: "org-1", jobId: "job-1", contactId: null },
    agentConfig as never,
    { warn: vi.fn(), info: vi.fn() } as never,
    nativasShift === undefined ? undefined : { readOnly: false, nativasDoTurno: nativasShift },
  );
  expect(pickToolsFromMcp).toHaveBeenCalledTimes(1);
  return { out, entregues: pickToolsFromMcp.mock.calls[0]![0].toolIds };
}

beforeEach(() => {
  pickToolsFromMcp.mockClear();
});

describe("the one in the catalog covered by the shift native is not mounted", () => {
  it("⭐ with both natives in turn, only what is not a duplicate reaches the model", async () => {
    const { out, entregues: delivered } = await build(TOOLS, ["search_knowledge", "schedule_followup"]);
    expect(delivered).toEqual(["crm_list_tags"]);
    expect(out?.toolIds).toEqual(["crm_list_tags"]);
    expect(out?.cobertasPelaNativa).toEqual(["crm_search_knowledge", "crm_schedule_followup"]);
  });

  it("only the native search in turn: only the catalog search comes out", async () => {
    const { out, entregues: delivered } = await build(TOOLS, ["search_knowledge"]);
    expect(delivered).toEqual(["crm_schedule_followup", "crm_list_tags"]);
    expect(out?.cobertasPelaNativa).toEqual(["crm_search_knowledge"]);
  });

  it("control: without the option (Operator, previous caller) the three pass", async () => {
    const { out, entregues: delivered } = await build(TOOLS);
    expect(delivered).toEqual(TOOLS);
    expect(out?.cobertasPelaNativa).toEqual([]);
  });

  it("control: native who covers nothing takes no one away", async () => {
    const { entregues: delivered } = await build(TOOLS, ["send_message", "get_lead_context"]);
    expect(delivered).toEqual(TOOLS);
  });

  it("the only one in the catalog covered: the bridge is still named (empty) and the projection does not change", async () => {
    const { out, entregues: delivered } = await build(["crm_search_knowledge"], ["search_knowledge"]);
    expect(out).not.toBeNull();
    expect(delivered).toEqual([]);
    expect(out?.toolIds).toEqual([]);
    expect(out?.cobertasPelaNativa).toEqual(["crm_search_knowledge"]);
    expect(shiftProjeta(idsCatalogThatCountToProjection(out!))).toBe(false);

    expect(shiftProjeta(out!.toolIds)).toBe(true);
  });
});

describe("the binding in runAgentTurn (source guard)", () => {
  const SOURCE = readFileSync("lib/agent-engine/agent/inbound-turn.ts", "utf8");
  const callOfBridge = (() => {
    const i = SOURCE.indexOf("await buildMcpTurnTools(");
    expect(i, "âncora `await buildMcpTurnTools(` sumiu do turno").toBeGreaterThan(-1);
    return SOURCE.slice(i, SOURCE.indexOf(");", SOURCE.indexOf("efeitosDoTurno", i)) + 2);
  })();

  it("⭐ the natives passed to the bridge exclude those delivered to the Operator, and are calculated BEFORE it", () => {


    const def = SOURCE.match(/const nativasDoTurno = Object\.keys\(rawTools\)\.filter\(\(n\) => !entregues\.includes\(n\)\);/);
    expect(def, "definição de nativasDoTurno mudou").not.toBeNull();
    expect(SOURCE.indexOf(def![0])).toBeLessThan(SOURCE.indexOf("await buildMcpTurnTools("));
  });

  it("⭐ BOTH branches (Test and service) pass nativeDoTurno to the bridge", () => {
    expect(callOfBridge).toMatch(/readOnly: true,[^}]*nativasDoTurno/);
    expect(callOfBridge).toMatch(/readOnly: false,[^}]*nativasDoTurno/);
  });

  it("⭐ what counts for the projection adds up to the coverage (by the same helper tested above)", () => {
    expect(SOURCE).toMatch(/mcpToolIdsDoTurno\.push\(\.\.\.idsDoCatalogoQueContamParaAProjecao\(mcp\)\);/);
    expect(SOURCE).not.toMatch(/mcpToolIdsDoTurno\.push\(\.\.\.mcp\.toolIds\)/);
  });
});

describe("COVERAGE_BY_NATIVA and EQUIVALENT_IN_OPERATOR do not contradict each other", () => {
  it("the native that has an equivalent in the Operator lists the one in the catalog that covers it", () => {
    for (const [catalog, { nativa: native }] of Object.entries(COBERTA_BY_NATIVE)) {
      const equivalentes = EQUIVALENT_IN_OPERATOR[native];
      if (equivalentes !== undefined) expect(equivalentes, native).toContain(catalog);
    }
  });

  it("the equivalent in the Operator that is in COVERAGE points back to the same native", () => {
    for (const [native, equivalentes] of Object.entries(EQUIVALENT_IN_OPERATOR)) {
      for (const e of equivalentes) {
        const c = COBERTA_BY_NATIVE[e];
        if (c !== undefined) expect(c.nativa, e).toBe(native);
      }
    }
  });
});
