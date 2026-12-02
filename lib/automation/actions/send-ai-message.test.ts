import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";

const generateApproachOfForm = vi.fn();
const ensureConversation = vi.fn();
const sendMessageHandler = vi.fn();
const spaceSending = vi.fn();

vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  gerarAbordagemDeFormulario: (...args: unknown[]) => generateApproachOfForm(...args),
}));


vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/automation/start-conversation", () => ({
  ensureConversation: (...args: unknown[]) => ensureConversation(...args),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: (...args: unknown[]) => sendMessageHandler(...args),
}));
vi.mock("@/lib/automation/throttle", () => ({
  espacarEnvio: (...args: unknown[]) => spaceSending(...args),
  checkDailyLimit: vi.fn(async () => ({ allowed: true })),
}));

import { getAction } from "@/lib/automation/actions";

import "@/lib/automation/actions/send-ai-message";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const TEST_NUMBER = "+5511999998888";
const EVENT = "33333333-3333-4333-8333-333333333333";
const BOUNDARY = {
  organization_id: ORG, contact_id: "contato-1", conversation_id: "conversa-1",
  service_revision: 1, demanda_id: null, demanda_revision: null,
  status: "open", demanda_fechada_em: null,
};

interface DatabaseWrite {
  tabela: string;
  operacao: "select" | "update";
}


function channelUnderTest(numbers: string[]): Record<string, unknown> {
  return {
    transport: { keep: true },
    ai_gate: "allowlist",
    ai_gate_mode: "pre_go_live",
    ai_test_phone_numbers: numbers,
  };
}

function databaseFake(channel: { metadata?: unknown; existe?: boolean; erro?: string; origemObsoleta?: boolean }) {
  const trips: DatabaseWrite[] = [];
  const from = (table: string) => {
    let operation: "select" | "update" = "select";
    const chainable: Record<string, unknown> = {};
    for (const method of ["select", "eq", "is", "in", "order", "limit"]) {
      chainable[method] = () => chainable;
    }
    chainable.update = () => {
      operation = "update";
      return chainable;
    };
    chainable.maybeSingle = async () => {
      trips.push({ tabela: table, operacao: operation });
      if (table === "conversations") return { data: { channel_session_id: CHANNEL }, error: null };
      if (table === "organizations") return { data: { settings: {} }, error: null };
      if (table !== "channel_sessions") return { data: { id: "contato-1" }, error: null };
      if (channel.erro) return { data: null, error: { message: channel.erro } };
      return { data: channel.existe === false ? null : { metadata: channel.metadata }, error: null };
    };
    chainable.single = chainable.maybeSingle;
    chainable.then = (resolve: (value: unknown) => unknown) => {
      if (table !== "calendar_appointments") throw new Error(`Leitura em lista não prevista: ${table}`);
      trips.push({ tabela: table, operacao: operation });
      return Promise.resolve({ data: [], error: null }).then(resolve);
    };
    return chainable;
  };

  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    expect(args.p_org).toBe(ORG);
    if (name === "fn_service_event_origin") {
      expect(args).toEqual({ p_org: ORG, p_event: EVENT, p_contact: "contato-1", p_session: CHANNEL });
      return { data: BOUNDARY, error: null };
    }
    if (name === "fn_service_boundary") {
      expect(args.p_conversation).toBe(BOUNDARY.conversation_id);
      return { data: { ...BOUNDARY, service_revision: channel.origemObsoleta ? 2 : 1 }, error: null };
    }
    throw new Error(`RPC não prevista: ${name}`);
  });
  return { cliente: { from, rpc } as unknown as ActionCtx["admin"], idas: trips, rpc };
}

function execute(
  admin: ActionCtx["admin"],
  phone: string,
  extra: Partial<ActionCtx> = {},
): Promise<ActionResultDetail> {
  const action = getAction("send_ai_message");
  if (!action) throw new Error("send_ai_message não está registrada");
  const ctx: ActionCtx = {
    admin,
    organizationId: ORG,
    ruleId: "regra-1",
    ruleName: "Primeiro contato — formulário do site",
    event: { id: EVENT } as ActionCtx["event"],
    requestId: "req-1",


    context: { contact: { id: "contato-1", phone_number: phone } },
    ...extra,
  };
  return action.execute(ctx, {
    channel_session_id: CHANNEL,
    agent_id: "agente-1",
    instruction: "Cumprimente e pergunte em que bairro a pessoa procura.",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  generateApproachOfForm.mockResolvedValue({ ok: true, texto: "Oi! Em que bairro você procura?" });
  ensureConversation.mockResolvedValue("conversa-1");
  sendMessageHandler.mockResolvedValue({ id: "mensagem-1", status: "sent" });
  spaceSending.mockResolvedValue(undefined);
});

describe("send_ai_message in test-mode channel — number OUTSIDE the list", () => {
  it("does not call the model, open a conversation or send", async () => {
    const { cliente: customer, rpc } = databaseFake({ metadata: channelUnderTest([TEST_NUMBER]) });

    const r = await execute(customer, "+5521988887777");

    expect(r).toEqual({
      type: "send_ai_message",
      status: "skipped",
      detail: { reason: "fora_da_lista_de_teste" },
    });
    expect(generateApproachOfForm).not.toHaveBeenCalled();
    expect(ensureConversation).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("the contact does NOT become eligible for later AI replies", async () => {


    const { cliente: customer, idas: trips } = databaseFake({ metadata: channelUnderTest([TEST_NUMBER]) });

    await execute(customer, "+5521988887777");

    expect(trips.filter((i) => i.tabela === "contacts" && i.operacao === "update")).toEqual([]);
  });
});

describe("send_ai_message — eligible recipients still receive", () => {
  it("registered number passes even when registered with the ninth digit and stored without it", async () => {
    const { cliente: customer } = databaseFake({ metadata: channelUnderTest([TEST_NUMBER]) });

    const r = await execute(customer, "+551199998888");

    expect(r.status).toBe("success");
    expect(generateApproachOfForm).toHaveBeenCalledTimes(1);
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });

  it("frozen appointment skip (#3813): skips without calling the model even after the calendar becomes free", async () => {

    const { cliente: customer } = databaseFake({ metadata: { ai_gate: "open", ai_test_phone_numbers: [] } });

    const r = await execute(customer, "+5521988887777", { puloCongeladoPelaAgenda: { appointment_id: "compromisso-1" } });

    expect(r).toEqual({
      type: "send_ai_message",
      status: "skipped",
      detail: { reason: "compromisso_na_agenda", appointment_id: "compromisso-1" },
    });
    expect(generateApproachOfForm).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("a publicly enabled channel is not blocked", async () => {
    const { cliente: customer } = databaseFake({ metadata: { ai_gate: "open", ai_test_phone_numbers: [] } });

    const r = await execute(customer, "+5521988887777");

    expect(r.status).toBe("success");
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });

  it("LEGACY allowlist without `ai_gate_mode` does not accidentally become test mode", async () => {
    const { cliente: customer } = databaseFake({ metadata: { ai_gate: "allowlist" } });

    const r = await execute(customer, "+5521988887777");

    expect(r.status).toBe("success");
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });
});

describe("send_ai_message — uncertainty means STOP, never continue", () => {
  it("stale event origin blocks before model use and contact authorization", async () => {
    const { cliente: customer, idas: trips } = databaseFake({ metadata: { ai_gate: "open" }, origemObsoleta: true });
    const r = await execute(customer, TEST_NUMBER);
    expect(r).toMatchObject({ status: "failed", error: "service_boundary_stale" });
    expect(generateApproachOfForm).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(trips.filter((i) => i.tabela === "contacts" && i.operacao === "update")).toEqual([]);
  });

  it("database outage during channel read: skipped without model spending or sending", async () => {
    const { cliente: customer } = databaseFake({ erro: "connection terminated unexpectedly" });

    const r = await execute(customer, TEST_NUMBER);

    expect(r.status).toBe("skipped");
    expect(r.detail?.reason).toBe("elegibilidade_indeterminada");
    expect(generateApproachOfForm).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("channel absent from this organization: skipped without sending", async () => {


    const { cliente: customer } = databaseFake({ existe: false });

    const r = await execute(customer, TEST_NUMBER);

    expect(r.status).toBe("skipped");
    expect(r.detail?.reason).toBe("elegibilidade_indeterminada");
    expect(generateApproachOfForm).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });
});
