import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const auditSpy = vi.fn().mockResolvedValue(undefined);
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: (e: unknown) => auditSpy(e) }));

const answer = vi.hoisted(() => ({ atual: {} as unknown }));
const tool = vi.hoisted(() => ({
  name: "crm_create_lead",
  description: "cria negócio",

  inputSchema: {} as Record<string, unknown>,
  category: "write" as const,
  requiresRole: "agent" as const,
  requiresScope: "mcp:write" as const,
  handler: async () => answer.atual,
}));
vi.mock("@/lib/mcp/tools", () => ({
  allTools: [tool],
  getToolByName: (name: string) => (name === tool.name ? tool : undefined),
}));

const { pickToolsFromMcp } = await import("@/lib/ai/runtime/tools");
const { criarEfeitoDasEscrituras: createEffectOfEscrituras } = await import("@/lib/ai/runtime/efeito-das-escritas");

tool.inputSchema = { pipeline_id: z.string().uuid() };

const ORG = "11111111-1111-4111-8111-111111111111";
const PIPELINE = "44444444-4444-4444-8444-444444444444";

async function callCreateLead() {
  const effects = createEffectOfEscrituras();
  const tools = pickToolsFromMcp({
    supabase: {} as never,
    ctx: { organizationId: ORG, requestId: "req-1" } as never,
    auth: {
      organizationId: ORG,
      role: "agent",
      actor: { type: "ai_agent", id: "a1" },
      apiTokenId: "tok",
      scopes: ["mcp:write"],
    } as never,
    toolIds: ["crm_create_lead"],
    handoffToolEnabled: false,
    pipelineIds: [PIPELINE],
    handoffSignal: { triggered: false },
    efeitos: effects,
  });
  const mounted = tools.crm_create_lead as unknown as {
    execute: (a: unknown) => Promise<unknown>;
  };
  const returned = await mounted.execute({ pipeline_id: PIPELINE });
  return { devolvido: returned, efeitos: effects };
}

beforeEach(() => auditSpy.mockClear());

describe("tools bridge — handler refusal is not effective (#4342)", () => {
  it("`{ erro: 'sem_destino', mensagem }` becomes success:false and the gate reads `falhou`", async () => {
    answer.atual = { erro: "sem_destino", mensagem: "nenhum negócio foi criado: a receita não tem funil." };

    const { devolvido: returned, efeitos: effects } = await callCreateLead();

    expect(auditSpy).toHaveBeenCalledOnce();
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        errorMessage: expect.stringContaining("sem_destino"),
      }),
    );


    expect(effects.desfechoDe("crm_create_lead")).toBe("falhou");
    expect(effects.produziuEfeito("crm_create_lead")).toBe(false);

    expect(returned).toMatchObject({ erro: "sem_destino" });
  });

  it("POSITIVE CONTROL: created business writes success:true and the gate reads `produziu_efeito`", async () => {
    answer.atual = { lead: { id: "33333333-3333-4333-8333-333333333333" } };

    const { efeitos: effects } = await callCreateLead();

    expect(auditSpy).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(effects.desfechoDe("crm_create_lead")).toBe("produziu_efeito");
    expect(effects.produziuEfeito("crm_create_lead")).toBe(true);
  });
});
