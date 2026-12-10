import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/api/v1/leads/_handler", async (original) => ({
  ...(await original<typeof import("@/app/api/v1/leads/_handler")>()),
  updateLeadHandler: vi.fn(),
  getLeadHandler: vi.fn(),
}));
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: vi.fn().mockResolvedValue(undefined) }));

const { updateLeadHandler, getLeadHandler } = await import("@/app/api/v1/leads/_handler");
const { auditMcpToolCall } = await import("@/lib/mcp/audit");
const { pickToolsFromMcp } = await import("@/lib/ai/runtime/tools");

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const OF_CONVERSATION = "33333333-3333-4333-8333-333333333333";
const OTHER_OF_CONVERSATION = "55555555-5555-4555-8555-555555555555";
const INVENTED = "74a0238a-667e-4ee8-8106-86d1cb337fd4";
const OF_OTHER_CUSTOMER = "66666666-6666-4666-8666-666666666666";
const PIPELINE = "44444444-4444-4444-8444-444444444444";

type Deal = { id: string; status: string };

function database(contactLocal: Deal[], opts: { erro?: boolean } = {}) {
  const existing = [...contactLocal.map((n) => n.id), OF_OTHER_CUSTOMER];
  return {
    from() {
      const filters: Record<string, unknown> = {};
      const q = {
        select: () => q,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return q;
        },
        maybeSingle: async () => ({
          data: existing.includes(filters.id as string) ? { pipeline_id: PIPELINE } : null,
          error: null,
        }),
        then: (ok: (r: unknown) => unknown) =>


          ok(
            opts.erro
              ? { data: null, error: { message: "timeout" } }
              : { data: filters.contact_id === CONTACT && filters.organization_id === ORG ? contactLocal : [], error: null },
          ),
      };
      return q;
    },
  };
}



async function write(supabase: unknown, leadId: string, contact: string | null = CONTACT) {
  const contactShift = contact ?? undefined;
  const actor = { type: "ai_agent", id: "ag-1", role: "ai_operator" };
  const tools = pickToolsFromMcp({
    toolIds: ["crm_update_lead"],
    auth: { organizationId: ORG, role: "ai_operator", scopes: ["mcp:read", "mcp:write"], actor: actor, apiTokenId: "tok-1" },
    ctx: { organizationId: ORG, role: "ai_operator", actor: actor, apiTokenId: "tok-1", requestId: "req-1", supabase },
    supabase,
    pipelineIds: [PIPELINE],
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
    ...(contactShift ? { contatoDoTurno: contactShift } : {}),
  } as never);
  return tools.crm_update_lead!.execute!(
    { lead_id: leadId, value_cents: 12_500_000 },
    { toolCallId: "c1", messages: [] } as never,
  );
}

const arrived = () => vi.mocked(updateLeadHandler).mock.calls.at(-1)?.[2];
const reasonAudited = () => vi.mocked(auditMcpToolCall).mock.calls.at(-1)?.[0]?.errorMessage;

beforeEach(() => {
  vi.mocked(updateLeadHandler).mockReset().mockResolvedValue({ id: OF_CONVERSATION } as never);
  vi.mocked(auditMcpToolCall).mockClear();
});

describe("agent writing targets conversation contact business", () => {
  it("the measured case: INVENTED id becomes the open business of the conversation", async () => {
    await write(database([{ id: OF_CONVERSATION, status: "open" }]), INVENTED);
    expect(arrived()).toBe(OF_CONVERSATION);
  });

  it("real ID of ANOTHER client does not reach the handler: it becomes the business of the conversation", async () => {
    await write(database([{ id: OF_CONVERSATION, status: "open" }]), OF_OTHER_CUSTOMER);
    expect(arrived()).toBe(OF_CONVERSATION);
  });

  it("closed deal THIS contact passes as it came", async () => {
    await write(database([{ id: OF_CONVERSATION, status: "won" }]), OF_CONVERSATION);
    expect(arrived()).toBe(OF_CONVERSATION);
  });

  it("with two open deals and an ID outside of them, refuse — don't choose on a hunch", async () => {
    const r = await write(
      database([{ id: OF_CONVERSATION, status: "open" }, { id: OTHER_OF_CONVERSATION, status: "open" }]),
      OF_OTHER_CUSTOMER,
    );
    expect(updateLeadHandler).not.toHaveBeenCalled();
    expect(r).toMatchObject({ permitido: false, motivo: "negocio_ambiguo" });
    expect(reasonAudited()).toBe("negocio_da_conversa:negocio_ambiguo");
  });

  it("with two open, an id that belongs to one of them continues as it came", async () => {
    await write(
      database([{ id: OF_CONVERSATION, status: "open" }, { id: OTHER_OF_CONVERSATION, status: "open" }]),
      OTHER_OF_CONVERSATION,
    );
    expect(arrived()).toBe(OTHER_OF_CONVERSATION);
  });

  it("contact without open business: refusal, without recording anywhere", async () => {
    const r = await write(database([]), OF_OTHER_CUSTOMER);
    expect(updateLeadHandler).not.toHaveBeenCalled();
    expect(r).toMatchObject({ permitido: false, motivo: "sem_negocio" });
  });

  it("read failure refuses as unavailable, never as verdict", async () => {
    const r = await write(database([{ id: OF_CONVERSATION, status: "open" }], { erro: true }), OF_OTHER_CUSTOMER);
    expect(updateLeadHandler).not.toHaveBeenCalled();
    expect(r).toMatchObject({ permitido: false, motivo: "indisponivel" });
  });

  it("READING with another client's ID continues as it came: the conference is only for writing", async () => {
    vi.mocked(getLeadHandler).mockReset().mockRejectedValue(new Error("not_found"));
    const actor = { type: "ai_agent", id: "ag-1", role: "ai_operator" };
    const supabase = database([{ id: OF_CONVERSATION, status: "open" }]);
    const tools = pickToolsFromMcp({
      toolIds: ["crm_get_lead"],
      auth: { organizationId: ORG, role: "ai_operator", scopes: ["mcp:read", "mcp:write"], actor: actor, apiTokenId: "tok-1" },
      ctx: { organizationId: ORG, role: "ai_operator", actor: actor, apiTokenId: "tok-1", requestId: "req-1", supabase },
      supabase,
      pipelineIds: [PIPELINE],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      contatoDoTurno: CONTACT,
    } as never);
    await tools.crm_get_lead!.execute!({ lead_id: OF_OTHER_CUSTOMER }, { toolCallId: "c1", messages: [] } as never);
    expect(vi.mocked(getLeadHandler).mock.calls.at(-1)?.[2]).toBe(OF_OTHER_CUSTOMER);
  });

  it("without shift contact (Operator, route, automation), the ID remains as it came", async () => {
    await write(database([{ id: OF_CONVERSATION, status: "open" }]), OF_OTHER_CUSTOMER, null);
    expect(arrived()).toBe(OF_OTHER_CUSTOMER);
  });
});
