import { beforeEach, describe, expect, it, vi } from "vitest";

import { mensagemDeErro } from "@/lib/automation/actions/erro-legivel";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";


const ERROR_OF_POSTGREST = {
  code: "PGRST301",
  details: "JWT expired",
  hint: null,
  message: "JWT expired",
};

describe("mensagemDeErro — extracts the reason hidden by `String()`", () => {
  it("non-vacuity: THIS file's input is what became `[object Object]`", () => {


    expect(String(ERROR_OF_POSTGREST)).toBe("[object Object]");
  });

  it("PostgREST object: includes message and code, never `[object Object]`", () => {
    const text = mensagemDeErro(ERROR_OF_POSTGREST);
    expect(text).not.toContain("[object Object]");
    expect(text).toContain("JWT expired");
    expect(text).toContain("PGRST301");
  });

  it("`Error` still returns `err.message` without changing existing throw paths", () => {
    expect(mensagemDeErro(new Error("pool esgotado"))).toBe("pool esgotado");
  });

  it("`Error` with `code` appends the code without erasing the message", () => {
    const error = Object.assign(new Error("falha de rede"), { code: "ETIMEDOUT" });
    expect(mensagemDeErro(error)).toBe("falha de rede — código ETIMEDOUT");
  });

  it("primitives fall back to `String`", () => {
    expect(mensagemDeErro("texto cru")).toBe("texto cru");
    expect(mensagemDeErro(503)).toBe("503");
    expect(mensagemDeErro(null)).toBe("null");
    expect(mensagemDeErro(undefined)).toBe("undefined");
  });

  it("objects without error fields name their fields, not `[object Object]`", () => {
    const text = mensagemDeErro({ fora: true, tentativas: 3 });
    expect(text).not.toContain("[object Object]");
    expect(text).toContain("tentativas");
  });

  it("empty and circular objects have explicit text, never `[object Object]`", () => {
    expect(mensagemDeErro({})).toBe("error with no message");
    const circular: Record<string, unknown> = {};
    circular.eu = circular;
    expect(mensagemDeErro(circular)).toBe("error with no message (fields: eu)");
  });

  it("objects without messages never record field VALUES such as headers or tokens", () => {
    const text = mensagemDeErro({ headers: { authorization: "Bearer tok_x" } });
    expect(text).not.toContain("tok_x");
    expect(text).toContain("headers");
  });

  it("legacy numeric DOMException `code` does not become 'code 23'", () => {
    const error = new DOMException("The operation was aborted due to timeout", "TimeoutError");
    expect(mensagemDeErro(error)).toBe("The operation was aborted due to timeout");
  });

  it("without `limite`, returns the full message, including AI configuration instructions", () => {
    const instruction =
      "the AI address set for this company is only used with its own key, and it has no key saved for this provider — the installation's key isn't sent to an address chosen by the company; add the company's key in AI Agent › Providers, or remove the custom address to go back to the installation's default provider";
    expect(instruction.length).toBeGreaterThan(200);
    const text = mensagemDeErro(new Error(instruction));
    expect(text).toBe(instruction);
    expect(text).toContain("the AI address set for this company is only used with its own key, and it has no key saved for this provider — the installation's key isn't sent to an address chosen by the company; add the company's key in AI Agent › Providers, or remove the custom address to go back to the installation's default provider");
  });

  it("`limite` truncates without reintroducing the defect", () => {
    const text = mensagemDeErro(ERROR_OF_POSTGREST, 4);
    expect(text).toBe("JWT ");
    expect(text).not.toContain("[object Object]");
  });
});

const serviceForAutomation = vi.fn();
const decidePreGoLiveOfChannelViaSupabase = vi.fn();
const contextFormData = vi.fn();
const decideAction = vi.fn();

vi.mock("@/lib/automation/guarda-do-contato", () => ({
  checarGuardasDeContato: () => ({
    ok: true,
    contact: { id: "contato-1", name: "Fulano", phone_number: "+5511999998888" },
  }),
}));
vi.mock("@/lib/ai/elegibilidade/consulta-pre-go-live", () => ({
  decidirPreGoLiveDoCanalViaSupabase: (...args: unknown[]) =>
    decidePreGoLiveOfChannelViaSupabase(...args),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/automation/throttle", () => ({
  espacarEnvio: vi.fn(async () => undefined),
  checkDailyLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));
vi.mock("@/lib/automation/start-conversation", () => ({ ensureConversation: vi.fn() }));
vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  gerarAbordagemDeFormulario: vi.fn(),
}));
vi.mock("@/lib/automation/dados-do-formulario", () => ({
  dadosDoFormularioDoContexto: (...args: unknown[]) => contextFormData(...args),
}));
vi.mock("@/lib/atendimento/origem-automacao", () => ({
  serviceForAutomation: (...args: unknown[]) => serviceForAutomation(...args),
  originFromAutomationEvent: vi.fn(async () => null),
}));
vi.mock("@/lib/agent-engine/agent/decisao-de-acao", () => ({
  decidirAcao: (...args: unknown[]) => decideAction(...args),
}));
vi.mock("@/lib/automation/ai-decide-da-org", () => ({ aiDecideLigado: vi.fn(async () => true) }));

import { getAction } from "@/lib/automation/actions";

import "@/lib/automation/actions/send-ai-message";
import "@/lib/automation/actions/ai-decide";

const ORG = "11111111-1111-4111-8111-111111111111";

function ctxOfSending(): ActionCtx {
  return {
    admin: {} as ActionCtx["admin"],
    organizationId: ORG,
    ruleId: "regra-1",
    ruleName: "Automação de teste",
    requestId: "req-1",
    event: {} as ActionCtx["event"],
    context: { contact: { id: "contato-1", phone_number: "+5511999998888" } },
  };
}

function execute(type: string, ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const action = getAction(type);
  if (!action) throw new Error(`ação ${type} não está registrada`);
  return action.execute(ctx, config);
}

const AI_CONFIG = {
  channel_session_id: "22222222-2222-4222-8222-222222222222",
  agent_id: "agente-1",
  instruction: "Cumprimente e pergunte o bairro.",
};

const CONFIG_DECIDE = {
  custo_de_token: true,
  instrucao: "Decida.",
  opcoes: [
    { id: "a", rotulo: "Opção A", acao: { type: "add_tag", config: { tags: ["a"] } } },
    { id: "b", rotulo: "Opção B", acao: { type: "add_tag", config: { tags: ["b"] } } },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  decidePreGoLiveOfChannelViaSupabase.mockResolvedValue({ permite: true });
  contextFormData.mockResolvedValue({ dados: {}, origem: null, origemDaAbordagem: null });
});

describe("no action path produces `[object Object]`", () => {
  it("send_ai_message: the pre-go-live guard rejects with the PostgREST object", async () => {
    decidePreGoLiveOfChannelViaSupabase.mockRejectedValue(ERROR_OF_POSTGREST);

    const r = await execute("send_ai_message", ctxOfSending(), AI_CONFIG);

    const text = JSON.stringify(r);
    expect(text).not.toContain("[object Object]");
    expect(r).toMatchObject({
      status: "skipped",
      detail: { reason: "elegibilidade_indeterminada" },
    });
    expect((r.detail as { error?: string }).error).toContain("JWT expired");
  });

  it("send_ai_message: boundary resolution rejects with the PostgREST object", async () => {
    serviceForAutomation.mockRejectedValue(ERROR_OF_POSTGREST);

    const r = await execute("send_ai_message", ctxOfSending(), AI_CONFIG);

    expect(JSON.stringify(r)).not.toContain("[object Object]");
    expect(r).toMatchObject({ status: "failed" });
    expect(r.error).toContain("JWT expired");
  });

  it("ai_decide: the model rejects with the PostgREST object", async () => {
    decideAction.mockRejectedValue(ERROR_OF_POSTGREST);

    const r = await execute("ai_decide", ctxOfSending(), CONFIG_DECIDE);

    expect(JSON.stringify(r)).not.toContain("[object Object]");
    expect(r).toMatchObject({ status: "failed" });
    expect(r.error).toContain("JWT expired");
    expect(r.error).toContain("PGRST301");
  });
});
