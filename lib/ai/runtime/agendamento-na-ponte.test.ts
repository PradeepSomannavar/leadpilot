import { beforeEach, describe, expect, it, vi } from "vitest";
const fake = vi.hoisted(() => ({ handler: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: fake.audit }));
vi.mock("@/lib/mcp/tools", () => {
  const def = {
    name: "crm_book_appointment",
    category: "write",
    description: "Reserva sintética",
    inputSchema: {},
    requiresRole: "ai_operator",
    requiresScope: "mcp:write",
    handler: fake.handler,
  };
  return { allTools: [def], getToolByName: (id: string) => (id === def.name ? def : undefined) };
});

vi.mock("@/lib/leads/escopo-de-funil", () => ({
  podeChamarFerramenta: async () => ({ permitido: true }),
  recusaParaOModelo: () => null,
}));
import { pickToolsFromMcp } from "./tools";
import { criarEfeitoDasEscrituras } from "./efeito-das-escritas";
import type { McpContext } from "@/lib/mcp/types";
import type { McpAuthResult } from "@/lib/mcp/auth";

const contactId = "33333333-3333-4333-8333-333333333333";
const result = {
  marcado: true,
  compromisso: {
    id: "11111111-1111-4111-8111-111111111111",
    status: "confirmed",
    revision: 1,
    starts_at: "2026-12-10T13:00:00Z",
    ends_at: "2026-12-10T13:30:00Z",
  },
};
function build() {
  const effects = criarEfeitoDasEscrituras();
  const ctx = {
    organizationId: "22222222-2222-4222-8222-222222222222",
    requestId: "turno-sintetico",
    supabase: {},
  } as McpContext;
  const auth = { role: "ai_operator", scopes: ["mcp:write"] } as McpAuthResult;
  const tools = pickToolsFromMcp({
    ctx,
    auth,
    supabase: {} as never,
    contatoDoTurno: contactId,
    toolIds: ["crm_book_appointment"],
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
    efeitos: effects,
  });
  const execute = tools.crm_book_appointment!.execute!;
  return {
    efeitos: effects,
    execute: (args: unknown) =>
      execute(args, { toolCallId: "sintetico", messages: [], context: {} }),
  };
}

describe("the bridge feeds receipts from results after guards", () => {
  beforeEach(() => {
    fake.handler.mockReset();
    fake.audit.mockReset();
    fake.audit.mockResolvedValue(undefined);
  });

  it("the receipt is the real return even when arguments carry a fabricated receipt", async () => {
    fake.handler.mockResolvedValue(result);
    const { efeitos: effects, execute } = build();
    await execute({
      contact_id: contactId,
      compromisso: { ...result.compromisso, starts_at: "2099-01-01T10:00:00Z" },
    });
    expect(effects.recibosDeAgendamento()).toEqual([result.compromisso]);
    expect(effects.produziuEfeito("crm_book_appointment")).toBe(true);
  });

  it("a contact guard refusal calls no handler and publishes no receipt", async () => {
    fake.handler.mockResolvedValue(result);
    const { efeitos: effects, execute } = build();
    await execute({ contact_id: "55555555-5555-4555-8555-555555555555" });
    expect(fake.handler).not.toHaveBeenCalled();
    expect(effects.recibosDeAgendamento()).toEqual([]);
  });

  it.each([
    { marcado: false, compromisso: result.compromisso },
    { marcado: true, compromisso: { ...result.compromisso, status: "pending" } },
    { resultado_incerto: true, compromisso: result.compromisso },
  ])("a later unconfirmed return removes the receipt: %j", async (secondValue) => {
    fake.handler.mockResolvedValueOnce(result).mockResolvedValueOnce(secondValue);
    const { efeitos: effects, execute } = build();
    await execute({ contact_id: contactId });
    expect(effects.recibosDeAgendamento()).toHaveLength(1);
    await execute({ contact_id: contactId });
    expect(effects.recibosDeAgendamento()).toEqual([]);
  });

  it("a later exception removes the receipt without erasing monotonic effects", async () => {
    fake.handler
      .mockResolvedValueOnce(result)
      .mockRejectedValueOnce(new Error("falha sintética"));
    const { efeitos: effects, execute } = build();
    await execute({ contact_id: contactId });
    await expect(execute({ contact_id: contactId })).resolves.toEqual({ error: "falha sintética" });
    expect(effects.recibosDeAgendamento()).toEqual([]);
    expect(effects.produziuEfeito("crm_book_appointment")).toBe(true);
  });

  it("a late response from another attempt does not resurrect a receipt after a newer failure", async () => {
    let resolveValue: (r: unknown) => void = () => {
      throw new Error("handler ainda não começou");
    };
    const started = Promise.withResolvers<void>();
    fake.handler
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveValue = resolve;
            started.resolve();
          }),
      )
      .mockResolvedValueOnce({ marcado: false });
    const { efeitos: effects, execute } = build();
    const first = execute({ contact_id: contactId });
    await started.promise;
    await execute({ contact_id: contactId });
    resolveValue(result);
    await first;
    expect(effects.recibosDeAgendamento()).toEqual([]);
  });
});
