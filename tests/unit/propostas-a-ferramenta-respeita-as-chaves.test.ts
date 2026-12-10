import { describe, expect, it, vi } from "vitest";

import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import { fromDisabledCapability as deCapacidadeDesligada, catalogEntry } from "@/lib/mcp/tools/catalog";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const DRAFT = "crm_draft_proposal";

function context() {
  const ctx = {
    organizationId: ORG,
    role: "ai_operator",
    actor: { type: "ai_agent", id: "agente-1", role: "ai_operator" },
    apiTokenId: "tok-1",
    requestId: "run-1",
    supabase: {} as never,
  } as unknown as McpContext;
  const auth = {
    organizationId: ORG,
    role: "ai_operator",
    actor: ctx.actor,
    apiTokenId: "tok-1",
    scopes: ["mcp:read", "mcp:write", "actor:ai_agent", "role:ai_operator"],
  } as unknown as McpAuthResult;
  return { ctx, auth };
}

function build(opts: { toolIds: string[]; draft?: boolean; capacidades?: "propostas"[] }) {
  const { ctx, auth } = context();
  return pickToolsFromMcp({
    supabase: ctx.supabase,
    ctx,
    auth,
    toolIds: opts.toolIds,
    handoffToolEnabled: false,
    proposalAiDraftEnabled: opts.draft,
    capacidadesLigadas: opts.capacidades,
    handoffSignal: { triggered: false },
  });
}

describe("the catalog declares the capacity", () => {
  it("crm_draft_proposal belongs to the proposals capability", () => {
    expect(catalogEntry(DRAFT)?.capacidade).toBe("propostas");
  });
  it("ofCapacityOff: turned off without the capacity, connected with it, neutral for those who do not declare", () => {
    expect(deCapacidadeDesligada(DRAFT, [])).toBe(true);
    expect(deCapacidadeDesligada(DRAFT, ["propostas"])).toBe(false);
    expect(deCapacidadeDesligada("crm_search_contacts", [])).toBe(false);
  });
});

describe("the agent's shift", () => {
  it("both switches on: tool arrives (positive control)", () => {
    expect(build({ toolIds: [], draft: true, capacidades: ["propostas"] })).toHaveProperty(DRAFT);
  });
  it("disconnected organization: not enough, not even through automatic addition", () => {
    expect(build({ toolIds: [], draft: true, capacidades: [] })).not.toHaveProperty(DRAFT);
  });
  it("organization disconnected: not even marked in the published version", () => {
    expect(build({ toolIds: [DRAFT], draft: true, capacidades: [] })).not.toHaveProperty(DRAFT);
  });
  it("ABSENT capabilities are as good as none", () => {
    expect(build({ toolIds: [DRAFT], draft: true })).not.toHaveProperty(DRAFT);
  });
  it("D2: agent key turned off removes the tool from the package", () => {
    expect(build({ toolIds: [DRAFT], draft: false, capacidades: ["propostas"] })).not.toHaveProperty(DRAFT);
  });
  it("D2: missing agent's key also takes away", () => {
    expect(build({ toolIds: [DRAFT], capacidades: ["propostas"] })).not.toHaveProperty(DRAFT);
  });
  it("other tools are not affected", () => {
    expect(build({ toolIds: ["crm_search_contacts"], capacidades: [] })).toHaveProperty("crm_search_contacts");
  });
});

describe("the handler refuses alone (external MCP client that calls directly)", () => {
  it("organization disconnected: returns error and does not write", async () => {
    const { crmDraftProposal } = await import("@/lib/mcp/tools/proposals");
    const insert = vi.fn();
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "organizations") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { settings: { proposals: { enabled: false } } }, error: null }),
              }),
            }),
          };
        }
        return { insert, select: vi.fn(), eq: vi.fn() };
      }),
    };
    const { ctx } = context();
    const r = await crmDraftProposal.handler(
      {
        lead_id: "22222222-2222-4222-8222-222222222222",
        titulo: "X",
        conversation_id: "33333333-3333-4333-8333-333333333333",
        itens: [{ descricao: "a", quantidade: 1, preco_unitario_cents: 100 }],
      },
      { ...ctx, supabase } as never,
    );
    expect(r).toEqual({ error: "Proposals are turned off in this organization." });
    expect(insert).not.toHaveBeenCalled();
  });
});
