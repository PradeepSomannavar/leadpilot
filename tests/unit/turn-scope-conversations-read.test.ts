import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  isServiceRoleConfigured: () => false,
}));
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/app/api/v1/conversations/_handler", async (original) => ({
  ...(await original<typeof import("@/app/api/v1/conversations/_handler")>()),
  listConversationsHandler: vi.fn(),
  getConversationHandler: vi.fn(),
}));
vi.mock("@/app/api/v1/messages/_handler", async (original) => ({
  ...(await original<typeof import("@/app/api/v1/messages/_handler")>()),
  listMessagesHandler: vi.fn(),
}));

const { listConversationsHandler, getConversationHandler } = await import(
  "@/app/api/v1/conversations/_handler"
);
const { listMessagesHandler } = await import("@/app/api/v1/messages/_handler");
const { auditMcpToolCall } = await import("@/lib/mcp/audit");
const { pickToolsFromMcp } = await import("@/lib/ai/runtime/tools");
const { ApiError } = await import("@/lib/api/types");

const ORG = "11111111-1111-4111-8111-111111111111";

const OF_CONVERSATION = "22222222-2222-4222-8222-222222222222";

const OF_OTHER_CUSTOMER = "66666666-6666-4666-8666-666666666666";
const CONVERSATION_OF_CONVERSATION = "aaaaaaaa-1111-4111-8111-111111111111";
const CONVERSATION_OF_B = "aaaaaaaa-2222-4222-8222-222222222222";
const PIPELINE = "44444444-4444-4444-8444-444444444444";

const PHONE_OF_B = "(11) 98888-7777";
const EMAIL_OF_B = "maria.souza@exemplo.com";

const PREVIEW_OF_B = `pedido confirmado para ${PHONE_OF_B}, comprovante em ${EMAIL_OF_B}`;
const MESSAGE_OF_B = `obrigada, mandei o pix para ${EMAIL_OF_B}`;
const RASTREIO_OF_B = "BR9988776655";

function conversation(id: string, contactId: string, preview: string) {
  return {
    id,
    contact_id: contactId,
    channel_session_id: "sessão",
    channel: "whatsapp",
    status: "open",
    assigned_to_user_id: null,
    assignee_kind: null,
    tags: [],
    comando_da_conversa: null,
    assigned_at: null,
    last_inbound_at: "2026-09-24T02:38:00.000Z",
    last_outbound_at: null,
    last_message_at: "2026-09-24T02:38:00.000Z",
    last_message_preview: preview,
    unread_count_for_assignee: 1,
    is_group: false,
    group_chat_id: null,
    created_at: "2026-09-24T02:00:00.000Z",
  };
}

function pageOfConversations() {
  return {
    conversations: [
      conversation(CONVERSATION_OF_CONVERSATION, OF_CONVERSATION, "bom dia, preciso de ajuda"),
      conversation(CONVERSATION_OF_B, OF_OTHER_CUSTOMER, PREVIEW_OF_B),
    ],
    cursor: "cur-2",
    has_more: true,
  };
}

function pageOfMessages() {
  return {
    messages: [
      {
        id: "m1",
        direction: "inbound",
        type: "text",
        body: MESSAGE_OF_B,
        media_url: null,
        sent_via: "whatsapp",
        sent_at: "2026-09-24T02:38:00.000Z",
        status: "delivered",
      },
    ],
    cursor: null,
    has_more: false,
  };
}


const ORDER_OF_B = {
  id: "pp-1",
  external_id: "ext-1",
  external_provider: "shopify",
  status: "paid",
  total_cents: 12_500,
  currency: "BRL",
  payment_method: "pix",
  fulfillment_status: "shipped",
  tracking_code: RASTREIO_OF_B,
  ordered_at: "2026-09-20T10:00:00.000Z",
  is_anonymized: false,
};


function supabaseFalse() {
  const queries: Array<{ tabela: string; filtros: Record<string, unknown> }> = [];
  const from = (table: string) => {
    const record = { tabela: table, filtros: {} as Record<string, unknown> };
    queries.push(record);
    const q: Record<string, unknown> = {};
    const chain = q as {
      select: () => typeof q;
      eq: (column: string, value: unknown) => typeof q;
      order: () => typeof q;
      limit: () => typeof q;
      then: (ok: (r: unknown) => unknown) => Promise<unknown>;
    };
    chain.select = () => chain as never;
    chain.eq = (column, value) => {
      record.filtros[column] = value;
      return chain as never;
    };
    chain.order = () => chain as never;
    chain.limit = () => chain as never;
    chain.then = (ok) =>
      Promise.resolve({ data: table === "orders" ? [ORDER_OF_B] : [], error: null }).then(ok);
    return chain;
  };
  return {
    from,
    consultas: queries,
    auth: { admin: { getUserById: () => Promise.resolve({ data: { user: null }, error: null }) } },
  };
}

let supabase = supabaseFalse();

function build(toolIds: string[], contactShift?: string) {
  const actor = { type: "ai_agent", id: "ag-1", role: "ai_operator" };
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

const idsOf = (r: unknown) =>
  ((r as { conversations?: Array<{ id: string }> }).conversations ?? []).map((c) => c.id);

beforeEach(() => {
  supabase = supabaseFalse();
  vi.mocked(listConversationsHandler)
    .mockReset()
    .mockImplementation(async (s, cLocal, q) => {
      const page = pageOfConversations();
      const filter = (q as { contact_id?: string }).contact_id;
      return (
        filter
          ? {
              ...page,
              conversations: page.conversations.filter((c) => c.contact_id === filter),
            }
          : page
      ) as never;
    });
  vi.mocked(getConversationHandler)
    .mockReset()
    .mockResolvedValue(conversation(CONVERSATION_OF_B, OF_OTHER_CUSTOMER, PREVIEW_OF_B) as never);
  vi.mocked(listMessagesHandler).mockReset().mockResolvedValue(pageOfMessages() as never);
  vi.mocked(auditMcpToolCall).mockReset().mockResolvedValue(undefined);
});

describe("with shift contact, conversation reading only reaches his contact", () => {


  it("crm_list_conversations does not return the conversation of ANOTHER client from the same organization", async () => {
    const r = await run(["crm_list_conversations"], {}, OF_CONVERSATION);
    expect(idsOf(r)).not.toContain(CONVERSATION_OF_B);
    expect(idsOf(r)).toContain(CONVERSATION_OF_CONVERSATION);
    expect(JSON.stringify(r)).not.toContain(PREVIEW_OF_B);
    expect(JSON.stringify(r)).not.toContain(EMAIL_OF_B);


    expect(vi.mocked(listConversationsHandler).mock.calls[0]![2]).toMatchObject({
      contact_id: OF_CONVERSATION,
    });
  });

  it("crm_list_conversations keeps cursor and has_more because the page already belongs to the contact", async () => {
    const r = await run(["crm_list_conversations"], {}, OF_CONVERSATION);
    expect(r).toMatchObject({ cursor: "cur-2", has_more: true });
  });

  it("crm_list_conversations with ANOTHER customer's contact_id returns empty", async () => {
    const r = await run(["crm_list_conversations"], { contact_id: OF_OTHER_CUSTOMER }, OF_CONVERSATION);
    expect(idsOf(r)).toEqual([]);
  });

  it("crm_get_conversation from ANOTHER client is declined with text reason", async () => {
    const r = await run(["crm_get_conversation"], { conversation_id: CONVERSATION_OF_B }, OF_CONVERSATION);
    expect(r).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    const reason = (r as { motivo?: unknown }).motivo;
    const message = (r as { mensagem?: unknown }).mensagem;
    expect(typeof reason).toBe("string");
    expect(typeof message).toBe("string");
    expect((message as string).length).toBeGreaterThan(20);
    expect(JSON.stringify(r)).not.toContain(PREVIEW_OF_B);
  });



  it("crm_get_conversation declined is audited as declined, with reason", async () => {
    await run(["crm_get_conversation"], { conversation_id: CONVERSATION_OF_B }, OF_CONVERSATION);
    expect(auditMcpToolCall).toHaveBeenCalledTimes(1);
    expect(vi.mocked(auditMcpToolCall).mock.calls[0]![0]).toMatchObject({
      toolName: "crm_get_conversation",
      success: false,
      errorMessage: "contato_da_conversa:fora_da_conversa",
    });
  });

  it("crm_get_conversation DA shift conversation keeps opening", async () => {
    vi.mocked(getConversationHandler).mockResolvedValue(
      conversation(CONVERSATION_OF_CONVERSATION, OF_CONVERSATION, "bom dia, preciso de ajuda") as never,
    );
    const r = await run(["crm_get_conversation"], { conversation_id: CONVERSATION_OF_CONVERSATION }, OF_CONVERSATION);
    expect(getConversationHandler).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ id: CONVERSATION_OF_CONVERSATION, contact_id: OF_CONVERSATION });
  });

  it("crm_get_conversation_history from ANOTHER client is refused and messages are not read", async () => {
    const r = await run(
      ["crm_get_conversation_history"],
      { conversation_id: CONVERSATION_OF_B },
      OF_CONVERSATION,
    );
    expect(listMessagesHandler).not.toHaveBeenCalled();
    expect(r).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(JSON.stringify(r)).not.toContain(MESSAGE_OF_B);
    expect(JSON.stringify(r)).not.toContain(EMAIL_OF_B);
  });

  it("crm_get_conversation_history declined is audited as declined, with reason", async () => {
    await run(["crm_get_conversation_history"], { conversation_id: CONVERSATION_OF_B }, OF_CONVERSATION);
    expect(vi.mocked(auditMcpToolCall).mock.calls[0]![0]).toMatchObject({
      toolName: "crm_get_conversation_history",
      success: false,
      errorMessage: "contato_da_conversa:fora_da_conversa",
    });
  });

  it("crm_get_conversation_history The shift conversation keeps coming", async () => {
    vi.mocked(getConversationHandler).mockResolvedValue(
      conversation(CONVERSATION_OF_CONVERSATION, OF_CONVERSATION, "bom dia") as never,
    );
    const r = await run(
      ["crm_get_conversation_history"],
      { conversation_id: CONVERSATION_OF_CONVERSATION },
      OF_CONVERSATION,
    );
    expect(listMessagesHandler).toHaveBeenCalledTimes(1);
    expect((r as { messages?: unknown[] }).messages).toHaveLength(1);
  });



  it("crm_list_contact_orders from ANOTHER customer are refused and the query does not run", async () => {
    const r = await run(["crm_list_contact_orders"], { contact_id: OF_OTHER_CUSTOMER }, OF_CONVERSATION);
    expect(supabase.consultas.some((c) => c.tabela === "orders")).toBe(false);
    expect(r).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(JSON.stringify(r)).not.toContain(RASTREIO_OF_B);
  });

  it("crm_list_contact_orders declined is audited as declined, with reason", async () => {
    await run(["crm_list_contact_orders"], { contact_id: OF_OTHER_CUSTOMER }, OF_CONVERSATION);
    expect(vi.mocked(auditMcpToolCall).mock.calls[0]![0]).toMatchObject({
      toolName: "crm_list_contact_orders",
      success: false,
      errorMessage: "contato_da_conversa:fora_da_conversa",
    });
  });

  it("crm_list_contact_orders DO shift contact continues to list", async () => {
    const r = await run(["crm_list_contact_orders"], { contact_id: OF_CONVERSATION }, OF_CONVERSATION);
    expect(supabase.consultas.some((c) => c.tabela === "orders")).toBe(true);
    expect(r).toMatchObject({ pedidos: [{ id: "pp-1" }] });
  });
});

describe("no shift contact, nothing changes", () => {
  it("the list continues to reach the organization's conversations, with pagination", async () => {
    const r = await run(["crm_list_conversations"], {});
    expect(idsOf(r)).toContain(CONVERSATION_OF_B);
    expect(JSON.stringify(r)).toContain(PREVIEW_OF_B);
    expect(r).toMatchObject({ cursor: "cur-2", has_more: true });
  });

  it("the conversation of any contact keeps opening", async () => {
    const r = await run(["crm_get_conversation"], { conversation_id: CONVERSATION_OF_B });
    expect(getConversationHandler).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ id: CONVERSATION_OF_B, contact_id: OF_OTHER_CUSTOMER });
  });

  it("the history of any conversation keeps coming", async () => {
    const r = await run(["crm_get_conversation_history"], { conversation_id: CONVERSATION_OF_B });
    expect(listMessagesHandler).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(r)).toContain(MESSAGE_OF_B);
  });

  it("requests from any contact keep coming", async () => {
    const r = await run(["crm_list_contact_orders"], { contact_id: OF_OTHER_CUSTOMER });
    expect(r).toMatchObject({ pedidos: [{ id: "pp-1", tracking_code: RASTREIO_OF_B }] });
  });
});

describe("crm_get_conversation: 404 does not open a distinct state in turn", () => {
  const NOT_THERE = () => new ApiError(404, "not_found", undefined, "req-1", "Conversation not found.");

  it("⭐ non-existent uuid receives the same refusal as another customer's conversation", async () => {
    const ofOther = await run(["crm_get_conversation"], { conversation_id: CONVERSATION_OF_B }, OF_CONVERSATION);
    vi.mocked(getConversationHandler).mockRejectedValue(NOT_THERE());
    const nonexistent = await run(
      ["crm_get_conversation"],
      { conversation_id: "aaaaaaaa-9999-4999-8999-999999999999" },
      OF_CONVERSATION,
    );
    expect(ofOther).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(nonexistent).toEqual(ofOther);
  });

  it("error that is not 404 keeps rising in turn", async () => {
    vi.mocked(getConversationHandler).mockRejectedValue(
      new ApiError(500, "internal_error", undefined, "req-1", "banco caiu"),
    );
    const r = await run(["crm_get_conversation"], { conversation_id: CONVERSATION_OF_B }, OF_CONVERSATION);
    expect(r).not.toMatchObject({ motivo: "fora_da_conversa" });
    expect(r).toHaveProperty("error");
  });

  it("CONTROL: without shift contact, 404 remains 404", async () => {
    vi.mocked(getConversationHandler).mockRejectedValue(NOT_THERE());
    const r = await run(["crm_get_conversation"], { conversation_id: CONVERSATION_OF_B });
    expect(r).not.toMatchObject({ motivo: "fora_da_conversa" });
    expect(r).toHaveProperty("error");
  });
});
