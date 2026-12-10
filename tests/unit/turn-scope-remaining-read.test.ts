import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  isServiceRoleConfigured: () => false,
}));
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/app/api/v1/conversations/_handler", async (original) => ({
  ...(await original<typeof import("@/app/api/v1/conversations/_handler")>()),
  getConversationHandler: vi.fn(),
}));
vi.mock("@/app/api/v1/messages/_handler", async (original) => ({
  ...(await original<typeof import("@/app/api/v1/messages/_handler")>()),
  listMessagesHandler: vi.fn(),
}));

const { getConversationHandler } = await import("@/app/api/v1/conversations/_handler");
const { listMessagesHandler } = await import("@/app/api/v1/messages/_handler");
const { auditMcpToolCall } = await import("@/lib/mcp/audit");
const { pickToolsFromMcp } = await import("@/lib/ai/runtime/tools");

const ORG = "11111111-1111-4111-8111-111111111111";

const OF_CONVERSATION = "22222222-2222-4222-8222-222222222222";

const OF_OTHER_CUSTOMER = "66666666-6666-4666-8666-666666666666";

const NONEXISTENT = "99999999-9999-4999-8999-999999999999";
const CASE_SHIFT = "33333333-3333-4333-8333-333333333333";
const CASE_OF_B = "44444444-4444-4444-8444-444444444444";
const CONTRACT = "55555555-5555-4555-8555-555555555555";
const PIPELINE = "77777777-7777-4777-8777-777777777777";
const CONVERSATION_OF_CONVERSATION = "aaaaaaaa-1111-4111-8111-111111111111";
const CONVERSATION_OF_B = "aaaaaaaa-2222-4222-8222-222222222222";

interface Query {
  tabela: string;
  filtros: Record<string, unknown>;
}

function supabaseFalse(responses: Record<string, unknown>) {
  const queries: Query[] = [];
  const from = (table: string) => {
    const record: Query = { tabela: table, filtros: {} };
    queries.push(record);
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = (column: string, value: unknown) => {
      record.filtros[column] = value;
      return chain;
    };
    chain.order = () => chain;
    chain.limit = () => chain;
    chain.maybeSingle = () => Promise.resolve({ data: responses[table] ?? null, error: null });
    chain.then = (ok: (v: unknown) => unknown) =>
      Promise.resolve({ data: responses[table] ?? [], error: null }).then(ok);
    return chain;
  };
  return {
    from,
    consultas: queries,
    auth: { admin: { getUserById: () => Promise.resolve({ data: { user: null }, error: null }) } },
  };
}

let supabase = supabaseFalse({});

function build(toolIds: string[], contactShift?: string) {
  const actor = { type: "ai_agent", id: "ag-1", role: "ai_operator" };
  return pickToolsFromMcp({
    toolIds,
    auth: {
      organizationId: ORG,
      role: "ai_operator",
      scopes: ["mcp:read", "mcp:write"],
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
    pipelineIds: [PIPELINE],
    modulosLigados: ["honorarios"],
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

const refusal = (r: unknown) => ({
  permitido: (r as { permitido?: unknown }).permitido,
  motivo: (r as { motivo?: unknown }).motivo,
  mensagem: (r as { mensagem?: unknown }).mensagem,
});

beforeEach(() => {
  vi.mocked(getConversationHandler).mockReset();
  vi.mocked(listMessagesHandler).mockReset().mockResolvedValue({
    messages: [{ id: "m1", body: "bom dia" }],
    cursor: null,
    has_more: false,
  } as never);
  vi.mocked(auditMcpToolCall).mockReset().mockResolvedValue(undefined);
});

describe("crm_list_privacy_requests: LGPD requests follow shift contact", () => {
  const ORDER_OF_B = { id: "lgpd-1", contact_id: OF_OTHER_CUSTOMER, request_type: "redact" };

  it("⭐ without `contact_id` request, the query only asks for the shift contact", async () => {
    supabase = supabaseFalse({ lgpd_requests: [ORDER_OF_B] });
    await run(["crm_list_privacy_requests"], { limite: 10 }, OF_CONVERSATION);
    const query = supabase.consultas.find((c) => c.tabela === "lgpd_requests");
    expect(query?.filtros["contact_id"]).toBe(OF_CONVERSATION);

    expect(query?.filtros["organization_id"]).toBe(ORG);
  });

  it("another client's EXPLICIT request is refused, and the query does not run", async () => {
    supabase = supabaseFalse({ lgpd_requests: [ORDER_OF_B] });
    const r = await run(
      ["crm_list_privacy_requests"],
      { limite: 10, contact_id: OF_OTHER_CUSTOMER },
      OF_CONVERSATION,
    );
    expect(refusal(r)).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(supabase.consultas.some((c) => c.tabela === "lgpd_requests")).toBe(false);
  });

  it("the EXPLICIT request from the shift contact itself follows", async () => {
    supabase = supabaseFalse({ lgpd_requests: [] });
    const r = await run(
      ["crm_list_privacy_requests"],
      { limite: 10, contact_id: OF_CONVERSATION },
      OF_CONVERSATION,
    );
    expect(r).not.toHaveProperty("permitido", false);
    expect(supabase.consultas.find((c) => c.tabela === "lgpd_requests")?.filtros["contact_id"]).toBe(
      OF_CONVERSATION,
    );
  });
});

describe("crm_get_honorarios_contrato: the contract belongs to the case, and the case has an owner", () => {
  const CONTRACT_OF_B = { id: CONTRACT, modelo: "exito", percentual_exito: 20 };

  it("⭐ with shift, ANOTHER client's case is declined BEFORE the contract is read", async () => {
    supabase = supabaseFalse({ crm_leads: { id: CASE_OF_B, contact_id: OF_OTHER_CUSTOMER } });
    const r = await run(["crm_get_honorarios_contrato"], { lead_id: CASE_OF_B }, OF_CONVERSATION);
    expect(refusal(r)).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });

    expect(supabase.consultas.some((c) => c.tabela === "honorarios_contratos")).toBe(false);
  });

  it("⭐ NON-EXISTENT case receives the SAME refusal — the uuid does not become an oracle", async () => {
    supabase = supabaseFalse({ crm_leads: null });
    const r = await run(["crm_get_honorarios_contrato"], { lead_id: NONEXISTENT }, OF_CONVERSATION);
    expect(refusal(r)).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(supabase.consultas.some((c) => c.tabela === "honorarios_contratos")).toBe(false);
  });

  it("the two responses are identical byte for byte (does not exist × is from another client)", async () => {
    supabase = supabaseFalse({ crm_leads: { id: CASE_OF_B, contact_id: OF_OTHER_CUSTOMER } });
    const ofOther = await run(
      ["crm_get_honorarios_contrato"],
      { lead_id: CASE_OF_B },
      OF_CONVERSATION,
    );
    supabase = supabaseFalse({ crm_leads: null });
    const nonexistent = await run(
      ["crm_get_honorarios_contrato"],
      { lead_id: NONEXISTENT },
      OF_CONVERSATION,
    );
    expect(JSON.stringify(nonexistent)).toBe(JSON.stringify(ofOther));
  });

  it("the shift contact case continues to come with the contract", async () => {
    supabase = supabaseFalse({
      crm_leads: { id: CASE_SHIFT, contact_id: OF_CONVERSATION },
      honorarios_contratos: CONTRACT_OF_B,
    });
    const r = await run(["crm_get_honorarios_contrato"], { lead_id: CASE_SHIFT }, OF_CONVERSATION);
    expect(r).toMatchObject({ contrato: CONTRACT_OF_B });
  });

  it("CONTROL: without shift contact, the case is not checked and nothing changes", async () => {
    supabase = supabaseFalse({
      crm_leads: { id: CASE_OF_B, contact_id: OF_OTHER_CUSTOMER },
      honorarios_contratos: CONTRACT_OF_B,
    });
    const r = await run(["crm_get_honorarios_contrato"], { lead_id: CASE_OF_B });
    expect(supabase.consultas.some((c) => c.tabela === "crm_leads")).toBe(false);
    expect(r).toMatchObject({ contrato: CONTRACT_OF_B });
  });
});

describe("crm_list_honorarios_parcelas: the installment is from the contract, the contract is from the case", () => {
  const PARCELAS = [{ id: "par-1", numero: 1, status: "pendente" }];

  it("⭐ with shift, contract whose case belongs to ANOTHER client is refused and the installments do not go out", async () => {
    supabase = supabaseFalse({
      honorarios_contratos: { id: CONTRACT, lead_id: CASE_OF_B },
      crm_leads: { id: CASE_OF_B, contact_id: OF_OTHER_CUSTOMER },
      honorarios_parcelas: PARCELAS,
    });
    const r = await run(["crm_list_honorarios_parcelas"], { contrato_id: CONTRACT }, OF_CONVERSATION);
    expect(refusal(r)).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(supabase.consultas.some((c) => c.tabela === "honorarios_parcelas")).toBe(false);
  });

  it("⭐ NON-EXISTENT contract receives the SAME refusal", async () => {
    supabase = supabaseFalse({ honorarios_contratos: null, honorarios_parcelas: PARCELAS });
    const r = await run(["crm_list_honorarios_parcelas"], { contrato_id: NONEXISTENT }, OF_CONVERSATION);
    expect(refusal(r)).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(supabase.consultas.some((c) => c.tabela === "honorarios_parcelas")).toBe(false);
  });

  it("the two responses are identical byte for byte (does not exist × is from another client)", async () => {
    supabase = supabaseFalse({
      honorarios_contratos: { id: CONTRACT, lead_id: CASE_OF_B },
      crm_leads: { id: CASE_OF_B, contact_id: OF_OTHER_CUSTOMER },
    });
    const ofOther = await run(["crm_list_honorarios_parcelas"], { contrato_id: CONTRACT }, OF_CONVERSATION);
    supabase = supabaseFalse({ honorarios_contratos: null });
    const nonexistent = await run(
      ["crm_list_honorarios_parcelas"],
      { contrato_id: NONEXISTENT },
      OF_CONVERSATION,
    );
    expect(JSON.stringify(nonexistent)).toBe(JSON.stringify(ofOther));
  });

  it("the shift contact contract continues to list the installments", async () => {
    supabase = supabaseFalse({
      honorarios_contratos: { id: CONTRACT, lead_id: CASE_SHIFT },
      crm_leads: { id: CASE_SHIFT, contact_id: OF_CONVERSATION },
      honorarios_parcelas: PARCELAS,
    });
    const r = await run(["crm_list_honorarios_parcelas"], { contrato_id: CONTRACT }, OF_CONVERSATION);
    expect(r).toMatchObject({ parcelas: PARCELAS });
  });

  it("CONTROL: no shift contact, contract and case are not checked", async () => {
    supabase = supabaseFalse({ honorarios_parcelas: PARCELAS });
    const r = await run(["crm_list_honorarios_parcelas"], { contrato_id: CONTRACT });
    expect(supabase.consultas.some((c) => c.tabela === "honorarios_contratos")).toBe(false);
    expect(supabase.consultas.some((c) => c.tabela === "crm_leads")).toBe(false);
    expect(r).toMatchObject({ parcelas: PARCELAS });
  });
});

describe("crm_get_conversation_history: 404 does not open two distinct states", () => {
  const NAOMEXISTE = new ApiError(404, "not_found", undefined, "req-1", "Conversation not found.");

  it("⭐ NON-EXISTENT uuid is rejected as refusal, not as 404", async () => {
    supabase = supabaseFalse({});
    vi.mocked(getConversationHandler).mockRejectedValue(NAOMEXISTE);
    const r = await run(
      ["crm_get_conversation_history"],
      { conversation_id: NONEXISTENT },
      OF_CONVERSATION,
    );
    expect(refusal(r)).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(listMessagesHandler).not.toHaveBeenCalled();
  });

  it("non-existent uuid and conversation responses from ANOTHER client are identical", async () => {
    supabase = supabaseFalse({});
    vi.mocked(getConversationHandler).mockRejectedValue(NAOMEXISTE);
    const nonexistent = await run(
      ["crm_get_conversation_history"],
      { conversation_id: NONEXISTENT },
      OF_CONVERSATION,
    );

    vi.mocked(getConversationHandler).mockResolvedValue({
      id: CONVERSATION_OF_B,
      contact_id: OF_OTHER_CUSTOMER,
    } as never);
    const ofOther = await run(
      ["crm_get_conversation_history"],
      { conversation_id: CONVERSATION_OF_B },
      OF_CONVERSATION,
    );

    expect(JSON.stringify(nonexistent)).toBe(JSON.stringify(ofOther));
  });

  it("the shift contact conversation keeps coming", async () => {
    supabase = supabaseFalse({});
    vi.mocked(getConversationHandler).mockResolvedValue({
      id: CONVERSATION_OF_CONVERSATION,
      contact_id: OF_CONVERSATION,
    } as never);
    const r = await run(
      ["crm_get_conversation_history"],
      { conversation_id: CONVERSATION_OF_CONVERSATION },
      OF_CONVERSATION,
    );
    expect(listMessagesHandler).toHaveBeenCalledTimes(1);
    expect((r as { messages?: unknown[] }).messages).toHaveLength(1);
  });

  it("CONTROL: no shift contact, non-existent uuid continues responding to empty list", async () => {
    supabase = supabaseFalse({});
    const r = await run(["crm_get_conversation_history"], { conversation_id: NONEXISTENT });
    expect(getConversationHandler).not.toHaveBeenCalled();
    expect(refusal(r)).not.toMatchObject({ motivo: "fora_da_conversa" });
    expect(listMessagesHandler).toHaveBeenCalledTimes(1);
  });
});
