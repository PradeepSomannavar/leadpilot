import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/api/v1/contacts/_handler", async (original) => ({
  ...(await original<typeof import("@/app/api/v1/contacts/_handler")>()),
  listContactsHandler: vi.fn(),
  getContactHandler: vi.fn(),
}));
vi.mock("@/app/api/v1/leads/_handler", async (original) => ({
  ...(await original<typeof import("@/app/api/v1/leads/_handler")>()),
  updateLeadHandler: vi.fn(),
}));
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: vi.fn().mockResolvedValue(undefined) }));

const { listContactsHandler, getContactHandler } = await import("@/app/api/v1/contacts/_handler");
const { auditMcpToolCall } = await import("@/lib/mcp/audit");
const { updateLeadHandler } = await import("@/app/api/v1/leads/_handler");
const { pickToolsFromMcp } = await import("@/lib/ai/runtime/tools");

const ORG = "11111111-1111-4111-8111-111111111111";

const OF_CONVERSATION = "22222222-2222-4222-8222-222222222222";

const OF_OTHER_CUSTOMER = "66666666-6666-4666-8666-666666666666";
const DEAL_OF_OTHER = "55555555-5555-4555-8555-555555555555";
const DEAL_OF_CONVERSATION = "33333333-3333-4333-8333-333333333333";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const PHONE_OF_B = "(11) 98888-7777";
const EMAIL_OF_B = "maria.souza@exemplo.com";

function contact(id: string, name: string, phone: string | null, email: string | null) {
  return {
    id,
    name: name,
    display_name: null,
    email,
    phone_number: phone,
    tags: [],
    is_blocked: false,
    is_anonymized: false,
    created_at: "2026-09-24T02:18:00.000Z",
    last_activity_at: "2026-09-24T02:38:00.000Z",
  };
}

function databaseWithoutPhones() {
  const q: Record<string, unknown> = {};
  for (const metodo of ["select", "eq", "in", "is", "order"]) q[metodo] = () => q;
  q.maybeSingle = async () => ({ data: null, error: null });
  q.then = (ok: (r: unknown) => unknown) => ok({ data: [], error: null });
  return { from: () => q };
}

function build(toolIds: string[], contactShift?: string) {
  const actor = { type: "ai_agent", id: "ag-1", role: "ai_operator" };
  const supabase = databaseWithoutPhones();
  return pickToolsFromMcp({
    toolIds,
    auth: { organizationId: ORG, role: "ai_operator", scopes: ["mcp:read", "mcp:write"], actor: actor, apiTokenId: "tok-1" },
    ctx: { organizationId: ORG, role: "ai_operator", actor: actor, apiTokenId: "tok-1", requestId: "req-1", supabase },
    supabase,
    pipelineIds: [PIPELINE],
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
    ...(contactShift ? { contatoDoTurno: contactShift } : {}),
  } as never);
}

async function run(toolIds: string[], args: Record<string, unknown>, contactShift?: string) {
  const [name] = toolIds;
  const tool = build(toolIds, contactShift)[name!]!;
  return tool.execute!(args, { toolCallId: "c1", messages: [] } as never);
}


function searchOrg() {
  return {
    contacts: [
      contact(OF_OTHER_CUSTOMER, "Maria Souza", PHONE_OF_B, EMAIL_OF_B),
      contact(OF_CONVERSATION, "João Pereira", "(11) 97777-6666", "joao@exemplo.com"),
    ],
    cursor: "cur-2",
    has_more: true,
  };
}

const idsOf = (r: unknown) =>
  ((r as { contacts?: Array<{ id: string }> }).contacts ?? []).map((c) => c.id);

beforeEach(() => {
  vi.mocked(listContactsHandler).mockReset().mockResolvedValue(searchOrg() as never);
  vi.mocked(getContactHandler)
    .mockReset()
    .mockResolvedValue({
      id: OF_OTHER_CUSTOMER,
      name: "Maria Souza",
      display_name: null,
      email: EMAIL_OF_B,
      phone_number: PHONE_OF_B,
      tags: [],
      source: "manual",
      consent: {},
      is_blocked: false,
      is_anonymized: false,
      cpf_available: false,
      created_at: "2026-09-24T02:18:00.000Z",
      last_activity_at: "2026-09-24T02:38:00.000Z",
    } as never);
  vi.mocked(updateLeadHandler).mockReset().mockResolvedValue({ id: DEAL_OF_CONVERSATION } as never);
});

describe("in the conversation, the contact reading only reaches the turn contact", () => {


  it("text search from ANOTHER customer does not return customer B's phone number", async () => {
    const r = await run(["crm_search_contacts"], { query: "Maria" }, OF_CONVERSATION);
    expect(idsOf(r)).not.toContain(OF_OTHER_CUSTOMER);
    expect(JSON.stringify(r)).not.toContain(PHONE_OF_B);
    expect(JSON.stringify(r)).not.toContain(EMAIL_OF_B);
  });

  it("the conversation contact continues in the response — the tool continues to serve its purpose", async () => {
    const r = await run(["crm_search_contacts"], { query: "João Pereira" }, OF_CONVERSATION);
    expect(idsOf(r)).toEqual([OF_CONVERSATION]);
  });



  it("search that only finds another client returns empty, without cursor for scanning the organization", async () => {
    vi.mocked(listContactsHandler).mockResolvedValue({
      contacts: [contact(OF_OTHER_CUSTOMER, "Maria Souza", PHONE_OF_B, EMAIL_OF_B)],
      cursor: "cur-9",
      has_more: true,
    } as never);
    const r = await run(["crm_search_contacts"], { query: "Maria" }, OF_CONVERSATION);
    expect(r).toMatchObject({ contacts: [], cursor: null, has_more: false });
  });

  it("ANOTHER customer's file is rejected with a text reason, and the handler is not called", async () => {
    const r = await run(["crm_get_contact"], { contact_id: OF_OTHER_CUSTOMER }, OF_CONVERSATION);
    expect(getContactHandler).not.toHaveBeenCalled();
    expect(r).toMatchObject({ permitido: false });
    const reason = (r as { motivo?: unknown }).motivo;
    const message = (r as { mensagem?: unknown }).mensagem;
    expect(typeof reason).toBe("string");
    expect(typeof message).toBe("string");
    expect((message as string).length).toBeGreaterThan(20);
    expect(JSON.stringify(r)).not.toContain(PHONE_OF_B);
  });



  it("rejected form is audited as refusal, with the reason", async () => {
    vi.mocked(auditMcpToolCall).mockClear();
    await run(["crm_get_contact"], { contact_id: OF_OTHER_CUSTOMER }, OF_CONVERSATION);
    expect(auditMcpToolCall).toHaveBeenCalledTimes(1);
    expect(vi.mocked(auditMcpToolCall).mock.calls[0]![0]).toMatchObject({
      toolName: "crm_get_contact",
      success: false,
      errorMessage: "contato_da_conversa:fora_da_conversa",
    });
  });

  it("contact sheet DA conversation opens — it's not the tool that breaks it, it's the scope", async () => {
    vi.mocked(getContactHandler).mockResolvedValue({
      id: OF_CONVERSATION,
      name: "João Pereira",
      display_name: null,
      email: "joao@exemplo.com",
      phone_number: "(11) 97777-6666",
      tags: [],
      source: "manual",
      consent: {},
      is_blocked: false,
      is_anonymized: false,
      cpf_available: false,
      created_at: "2026-09-24T02:18:00.000Z",
      last_activity_at: "2026-09-24T02:38:00.000Z",
    } as never);
    const r = await run(["crm_get_contact"], { contact_id: OF_CONVERSATION }, OF_CONVERSATION);
    expect(getContactHandler).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ id: OF_CONVERSATION });
  });
});



describe("no shift contact, nothing changes", () => {
  it("the search continues to reach the base of the organization, with pagination", async () => {
    const r = await run(["crm_search_contacts"], { query: "Maria" });
    expect(idsOf(r)).toContain(OF_OTHER_CUSTOMER);
    expect(JSON.stringify(r)).toContain(PHONE_OF_B);
    expect(r).toMatchObject({ cursor: "cur-2", has_more: true });
  });

  it("the form of any contact continues to open", async () => {
    const r = await run(["crm_get_contact"], { contact_id: OF_OTHER_CUSTOMER });
    expect(getContactHandler).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ id: OF_OTHER_CUSTOMER, phone: PHONE_OF_B });
  });
});



describe("writing continues to focus only on the contact business of the conversation", () => {
  type Deal = { id: string; status: string };


  function database(contactLocal: Deal[]) {
    return {
      from() {
        const filters: Record<string, unknown> = {};
        const q = {
          select: () => q,
          eq: (column: string, value: unknown) => {
            filters[column] = value;
            return q;
          },
          maybeSingle: async () => ({ data: { pipeline_id: PIPELINE }, error: null }),
          then: (ok: (r: unknown) => unknown) =>
            ok({ data: filters.contact_id === OF_CONVERSATION ? contactLocal : [], error: null }),
        };
        return q;
      },
    };
  }

  async function write(supabase: unknown, leadId: string) {
    const actor = { type: "ai_agent", id: "ag-1", role: "ai_operator" };
    const tools = pickToolsFromMcp({
      toolIds: ["crm_update_lead"],
      auth: { organizationId: ORG, role: "ai_operator", scopes: ["mcp:read", "mcp:write"], actor: actor, apiTokenId: "tok-1" },
      ctx: { organizationId: ORG, role: "ai_operator", actor: actor, apiTokenId: "tok-1", requestId: "req-1", supabase },
      supabase,
      pipelineIds: [PIPELINE],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      contatoDoTurno: OF_CONVERSATION,
    } as never);
    return tools.crm_update_lead!.execute!(
      { lead_id: leadId, value_cents: 12_500_000 },
      { toolCallId: "c1", messages: [] } as never,
    );
  }

  it("written with a lead that is not from this contact and this contact without business: refusal, without reaching the handler", async () => {
    const r = await write(database([]), DEAL_OF_OTHER);
    expect(updateLeadHandler).not.toHaveBeenCalled();
    expect(r).toMatchObject({ permitido: false, motivo: "sem_negocio" });
  });

  it("ANOTHER customer's lead in a contact with an open deal: exchanged for THIS contact's deal", async () => {
    const r = await write(database([{ id: DEAL_OF_CONVERSATION, status: "open" }]), DEAL_OF_OTHER);
    expect(vi.mocked(updateLeadHandler).mock.calls[0]![2]).toBe(DEAL_OF_CONVERSATION);
    expect(r).toMatchObject({ lead: { id: DEAL_OF_CONVERSATION } });
  });

  it("lead_id which is the shift contact still becomes his open deal", async () => {
    const r = await write(database([{ id: DEAL_OF_CONVERSATION, status: "open" }]), OF_CONVERSATION);
    expect(vi.mocked(updateLeadHandler).mock.calls[0]![2]).toBe(DEAL_OF_CONVERSATION);
    expect(r).toMatchObject({ lead: { id: DEAL_OF_CONVERSATION } });
  });
});
