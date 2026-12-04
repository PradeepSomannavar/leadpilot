import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";

const generateApproachOfForm = vi.fn();
const sendMessageHandler = vi.fn();
const spaceSending = vi.fn();
const triggerHandoff = vi.fn();

vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  gerarAbordagemDeFormulario: (...args: unknown[]) => generateApproachOfForm(...args),
}));


vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/automation/start-conversation", () => ({ ensureConversation: vi.fn() }));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: (...args: unknown[]) => sendMessageHandler(...args),
}));
vi.mock("@/lib/automation/throttle", () => ({
  spaceOutSend: (...args: unknown[]) => spaceSending(...args),
  checkDailyLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/ai/handoff/orchestrator", () => ({
  triggerHandoff: (...args: unknown[]) => triggerHandoff(...args),
}));

import { getAction } from "@/lib/automation/actions";

import "@/lib/automation/actions/send-ai-message";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const TEST_NUMBER = "+5511988887777";
const EVENT = "33333333-3333-4333-8333-333333333333";
const BOUNDARY = {
  organization_id: ORG,
  contact_id: "contato-1",
  conversation_id: "conversa-1",
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
  status: "open",
  demanda_fechada_em: null,
};


const COMMERCIAL_TEXT = "Claro! A consulta fica R$ 300,00, e dá para fazer em 3x no cartão.";

const NEUTRAL_TEXT = "Oi! Em que bairro você procura o atendimento?";

interface DatabaseRead {
  tabela: string;
  operacao: "select" | "update";
}

function databaseFake(
  commercialLayer: boolean | "falha",

  lastMessage: "inbound" | "outbound" | "falha" = "outbound",
) {
  const trips: DatabaseRead[] = [];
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
      if (table === "org_guardrail_layers") {
        return commercialLayer === "falha"
          ? { data: null, error: { message: "offline" } }
          : { data: { enabled: commercialLayer }, error: null };
      }
      if (table === "messages") {
        return lastMessage === "falha"
          ? { data: null, error: { message: "offline" } }
          : { data: { direction: lastMessage }, error: null };
      }
      if (table === "conversations") return { data: { channel_session_id: CHANNEL }, error: null };
      if (table === "organizations") return { data: { settings: {} }, error: null };
      if (table !== "channel_sessions") return { data: { id: "contato-1" }, error: null };


      return {
        data: { metadata: { ai_gate: "allowlist", ai_gate_mode: "pre_go_live", ai_test_phone_numbers: [TEST_NUMBER] } },
        error: null,
      };
    };
    chainable.single = chainable.maybeSingle;
    chainable.then = (resolve: (value: unknown) => unknown) => {
      if (table !== "calendar_appointments") throw new Error(`Leitura em lista não prevista: ${table}`);
      trips.push({ tabela: table, operacao: operation });
      return Promise.resolve({ data: [], error: null }).then(resolve);
    };
    return chainable;
  };

  const rpc = vi.fn(async (name: string) => {
    if (name === "fn_service_event_origin") return { data: BOUNDARY, error: null };
    if (name === "fn_service_boundary") return { data: { ...BOUNDARY }, error: null };
    throw new Error(`RPC não prevista: ${name}`);
  });
  return { cliente: { from, rpc } as unknown as ActionCtx["admin"], idas: trips, rpc };
}

function execute(admin: ActionCtx["admin"]): Promise<ActionResultDetail> {
  const action = getAction("send_ai_message");
  if (!action) throw new Error("send_ai_message não está registrada");
  const ctx: ActionCtx = {
    admin,
    organizationId: ORG,
    ruleId: "regra-1",
    ruleName: "Primeiro contato — formulário do site",
    event: { id: EVENT } as ActionCtx["event"],
    requestId: "req-1",


    context: { contact: { id: "contato-1", phone_number: TEST_NUMBER } },
  };
  return action.execute(ctx, {
    channel_session_id: CHANNEL,
    agent_id: "agente-1",
    instruction: "Cumprimente e pergunte em que bairro a pessoa procura.",
  });
}


function bodySent(): string | undefined {
  const call = sendMessageHandler.mock.calls[0];
  return (call?.[2] as { body?: string } | undefined)?.body;
}

beforeEach(() => {
  vi.clearAllMocks();
  generateApproachOfForm.mockResolvedValue({ ok: true, texto: NEUTRAL_TEXT });
  sendMessageHandler.mockResolvedValue({ id: "mensagem-1", status: "sent" });
  spaceSending.mockResolvedValue(undefined);
  triggerHandoff.mockResolvedValue({ triggered: true, reason: "low_confidence", aviso: { avisado: true } });
});


const REWRITTEN_TEXT = "Claro! Posso te explicar como funciona. Em que bairro você procura o atendimento?";

describe("send_ai_message × commercial layer ENABLED", () => {
  it("rewrites the first blocked version once and sends the second without handing off to the team", async () => {
    generateApproachOfForm
      .mockResolvedValueOnce({ ok: true, texto: COMMERCIAL_TEXT })
      .mockResolvedValueOnce({ ok: true, texto: REWRITTEN_TEXT });
    const { cliente: customer } = databaseFake(true);

    const r = await execute(customer);

    expect(r.status).toBe("success");
    expect(generateApproachOfForm).toHaveBeenCalledTimes(2);

    const second = generateApproachOfForm.mock.calls[1]?.[2] as {
      tentativaBarrada?: { texto: string; trecho: string | null };
    };
    expect(second.tentativaBarrada?.texto).toBe(COMMERCIAL_TEXT);
    expect(typeof second.tentativaBarrada?.trecho).toBe("string");
    expect(bodySent()).toBe(REWRITTEN_TEXT);
    expect(triggerHandoff).not.toHaveBeenCalled();
    expect(r.detail?.texto_gerado).toBe(REWRITTEN_TEXT);
    expect(r.detail?.veto_anterior).toMatchObject({ texto_barrado: COMMERCIAL_TEXT });
  });

  it("both versions blocked: sends nothing, does NOT hand off, and records both texts and the excerpt", async () => {
    generateApproachOfForm.mockResolvedValue({ ok: true, texto: COMMERCIAL_TEXT });
    const { cliente: customer } = databaseFake(true);

    const r = await execute(customer);

    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(spaceSending).not.toHaveBeenCalled();
    expect(triggerHandoff).not.toHaveBeenCalled();
    expect(generateApproachOfForm).toHaveBeenCalledTimes(2);
    expect(r.status).toBe("skipped");
    expect(r.detail).toMatchObject({
      reason: "commercial_requires_human_duas_tentativas",
      conversation_id: "conversa-1",
      textos_barrados: [COMMERCIAL_TEXT, COMMERCIAL_TEXT],
    });
    expect(typeof r.detail?.trecho).toBe("string");
  });

  it("NEUTRAL text sends normally without reading the layer because detection comes first", async () => {
    const { cliente: customer, idas: trips } = databaseFake(true);

    const r = await execute(customer);

    expect(r.status).toBe("success");
    expect(generateApproachOfForm).toHaveBeenCalledTimes(1);
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
    expect(bodySent()).toBe(NEUTRAL_TEXT);
    expect(triggerHandoff).not.toHaveBeenCalled();


    expect(trips.filter((i) => i.tabela === "org_guardrail_layers")).toEqual([]);
  });
});

describe("send_ai_message × commercial layer DISABLED", () => {
  it("text with a price sends exactly as today, byte for byte, without a second generation", async () => {
    generateApproachOfForm.mockResolvedValue({ ok: true, texto: COMMERCIAL_TEXT });
    const { cliente: customer, idas: trips } = databaseFake(false);

    const r = await execute(customer);

    expect(trips.filter((i) => i.tabela === "org_guardrail_layers")).toHaveLength(1);
    expect(r.status).toBe("success");
    expect(r.detail?.texto_gerado).toBe(COMMERCIAL_TEXT);
    expect(r.detail?.veto_anterior).toBeUndefined();
    expect(generateApproachOfForm).toHaveBeenCalledTimes(1);
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
    expect(bodySent()).toBe(COMMERCIAL_TEXT);
    expect(triggerHandoff).not.toHaveBeenCalled();
  });
});

describe("send_ai_message × FAILED layer read", () => {
  it("fails CLOSED: does not send, rewrites, and does not hand off", async () => {
    generateApproachOfForm.mockResolvedValue({ ok: true, texto: COMMERCIAL_TEXT });
    const { cliente: customer } = databaseFake("falha");

    const r = await execute(customer);

    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(r.status).toBe("skipped");
    expect(r.detail?.reason).toBe("commercial_requires_human_duas_tentativas");
    expect(triggerHandoff).not.toHaveBeenCalled();
  });
});

describe("send_ai_message × customer with a waiting message (message.received)", () => {
  it("blocked text: does NOT rewrite or send, and hands off with restricao_comercial", async () => {
    generateApproachOfForm.mockResolvedValue({ ok: true, texto: COMMERCIAL_TEXT });
    const { cliente: customer } = databaseFake(true, "inbound");

    const r = await execute(customer);

    expect(generateApproachOfForm).toHaveBeenCalledTimes(1);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(triggerHandoff).toHaveBeenCalledTimes(1);
    expect(triggerHandoff.mock.calls[0]?.[0]).toMatchObject({
      reason: "restricao_comercial",
      conversationId: "conversa-1",
      organizationId: ORG,
    });
    expect(r.status).toBe("skipped");
    expect(r.detail).toMatchObject({ reason: "commercial_requires_human", passagem_para_a_equipe: true });
  });

  it("rejected orchestration handoff returns the _sem_passagem reason without claiming a handoff", async () => {
    generateApproachOfForm.mockResolvedValue({ ok: true, texto: COMMERCIAL_TEXT });
    triggerHandoff.mockResolvedValue({ triggered: false, reason: "conversation_not_found" });
    const { cliente: customer } = databaseFake(true, "inbound");

    const r = await execute(customer);

    expect(r.detail).toMatchObject({ reason: "commercial_requires_human_sem_passagem", passagem_para_a_equipe: false });
  });

  it("unreadable last message uses the existing fallback: hands off rather than going silent", async () => {
    generateApproachOfForm.mockResolvedValue({ ok: true, texto: COMMERCIAL_TEXT });
    const { cliente: customer } = databaseFake(true, "falha");

    await execute(customer);

    expect(triggerHandoff).toHaveBeenCalledTimes(1);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("neutral text with a waiting customer sends normally without handoff", async () => {
    const { cliente: customer } = databaseFake(true, "inbound");

    const r = await execute(customer);

    expect(r.status).toBe("success");
    expect(triggerHandoff).not.toHaveBeenCalled();
  });
});

describe("the Activity tab still translates older runs", () => {
  it("commercial_requires_human_sem_passagem remains in the dictionary and its message does not claim handoff", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("app/app/webhooks/_components/ActivityTab.tsx", "utf8");
    expect(source).toContain("commercial_requires_human_sem_passagem:");
    const m = /commercial_requires_human:\s*"([^"]+)"/.exec(source);
    expect(m?.[1]).toBeDefined();


    expect(m![1]).toMatch(/it wasn't sent and the conversation was handed to human support\./);
    const two = /commercial_requires_human_duas_tentativas:\s*"([^"]+)"/.exec(source);
    expect(two?.[1]).toBeDefined();
    expect(two![1]).not.toMatch(/passou para o atendimento humano/);
  });
});
