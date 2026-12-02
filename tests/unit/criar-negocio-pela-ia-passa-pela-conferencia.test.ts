import { beforeEach, describe, expect, it, vi } from "vitest";

import type { McpContext } from "@/lib/mcp/types";

const created = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock("@/app/api/v1/leads/_handler", async (original) => ({
  ...(await original<object>()),
  createLeadHandler: vi.fn(async (sb: unknown, ctxLocal: unknown, input: Record<string, unknown>) => {
    created.push(input);
    return { id: "lead-novo", ...input };
  }),
}));

vi.mock("@/lib/mcp/conferencia-de-campos", async (original) => ({
  ...(await original<object>()),
  conferirCamposPersonalizados: vi.fn(),
}));

import { conferirCamposPersonalizados } from "@/lib/mcp/conferencia-de-campos";
import { allTools } from "@/lib/mcp/tools";
import { crmCreateLead } from "@/lib/mcp/tools/leads";

const check = vi.mocked(conferirCamposPersonalizados);

const PIPE = "11111111-1111-4111-8111-111111111111";
const STAGE = "22222222-2222-4222-8222-222222222222";

const ctx = {
  organizationId: "33333333-3333-4333-8333-333333333333",
  role: "ai_operator",
  actor: { type: "ai_agent", id: "agent-1", agent_id: "agent-1", role: "ai_operator" },
  requestId: "req-1",
  supabase: {},
  contatoDoTurno: "44444444-4444-4444-8444-444444444444",
} as unknown as McpContext;

const entry = {
  pipeline_id: PIPE,
  stage_id: STAGE,
  title: "Apartamento",
  custom_fields: { tipo_imovel: "apartamento", quartos: 1 },
};

beforeEach(() => {
  created.length = 0;
  check.mockReset();
});

describe("crm_create_lead checks custom_fields (#2234 on creation)", () => {
  it("the field that the client did not say DOES NOT reach the insert, and the teaching returns to the model", async () => {
    check.mockResolvedValueOnce({
      custom_fields: { tipo_imovel: "apartamento" },
      recusados: [{ campo: "quartos", motivo: "cliente_nao_disse", mensagem: "Pergunte ao cliente." }],
      estado: "decidindo",
    });

    const r = (await crmCreateLead.handler(entry as never, ctx)) as Record<string, unknown>;

    expect(check).toHaveBeenCalledWith(ctx, { pipelineId: PIPE }, entry.custom_fields);
    expect(created).toHaveLength(1);
    expect(created[0]!.custom_fields).toEqual({ tipo_imovel: "apartamento" });
    expect(r.erro_de_ensino).toBe("Pergunte ao cliente.");
    expect(r.campos_nao_gravados).toHaveLength(1);
  });

  it("without checking (origin is not the AI) the request remains intact (control)", async () => {
    check.mockResolvedValueOnce({ recusados: [], estado: "nao_conferida" });

    const r = (await crmCreateLead.handler(entry as never, ctx)) as Record<string, unknown>;

    expect(created[0]!.custom_fields).toEqual(entry.custom_fields);
    expect(r).not.toHaveProperty("erro_de_ensino");
  });
});

describe("fence — every tool with custom_fields goes through the conference", () => {
  it("no tool declares custom_fields without calling conferCamposPersonalizados", () => {
    const withFields = allTools.filter((tool) => "custom_fields" in tool.inputSchema);

    expect(withFields.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(["crm_create_lead", "crm_update_lead"]),
    );
    const withoutCheck = withFields
      .filter((tool) => !tool.handler.toString().includes("conferirCamposPersonalizados"))
      .map((tool) => tool.name);
    expect(withoutCheck).toEqual([]);
  });
});
