import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  isServiceRoleConfigured: () => false,
}));
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: vi.fn().mockResolvedValue(undefined) }));

const { pickToolsFromMcp } = await import("@/lib/ai/runtime/tools");
const { TOOL_CATALOG, fromDisabledModule: ofModuleDisabled } = await import("@/lib/mcp/tools/catalogo");

const ORG = "11111111-1111-4111-8111-111111111111";
const NAMES = ["crm_describe_external_data", "crm_query_external_data"] as const;

function build(modulesLinked: Array<"banco_externo">) {
  const actor = { type: "ai_agent", id: "ag-1", role: "ai_operator" };
  const supabase = {} as never;
  return pickToolsFromMcp({
    toolIds: [...NAMES],
    auth: {
      organizationId: ORG,
      role: "ai_operator",
      scopes: ["mcp:read"],
      actor: actor,
      apiTokenId: "tok-1",
    },
    ctx: {
      organizationId: ORG,
      role: "ai_operator",
      actor: actor,
      apiTokenId: "tok-1",
      requestId: "req-1",
      supabase,
    },
    supabase,
    modulosLigados: modulesLinked,
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
  } as never);
}

describe("external_bank turned off: tools do not reach the model", () => {
  it("the catalog declares the module in both entries", () => {
    for (const name of NAMES) {
      const entry = TOOL_CATALOG.find((t) => t.name === name);
      expect(entry, name).toBeDefined();
      expect(entry?.modulo, name).toBe("banco_externo");
    }
  });

  it("deModuloOff: off hides, on shows", () => {
    for (const name of NAMES) {
      expect(ofModuleDisabled(name, []), name).toBe(true);
      expect(ofModuleDisabled(name, ["banco_externo"]), name).toBe(false);
    }
  });

  it("pickToolsFromMcp with the module turned off delivers zero tools, even marked in the agent version", () => {
    expect(Object.keys(build([]))).toEqual([]);
  });

  it("control: with the module turned on, both arrive", () => {
    expect(Object.keys(build(["banco_externo"])).sort()).toEqual([...NAMES].sort());
  });
});
