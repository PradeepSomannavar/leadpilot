import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type * as EfeitoDeAgenda from "@/lib/agenda/efeito";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type * as OrigemDeAtendimento from "@/lib/atendimento/origem";
import type { SendMessageInput } from "@/lib/schemas";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

vi.mock("@/lib/messaging/nome-do-agente-de-ia", () => ({
  nomeDoAgenteDeIA: vi.fn(async (supabaseLocal: unknown, org: unknown, agentId: string | null | undefined) =>
    agentId === "66666666-6666-4666-8666-666666666666" ? "Bia da Locação" : null,
  ),
}));
import { nomeDoAgenteDeIA } from "@/lib/messaging/nome-do-agente-de-ia";
const mockedNameOfAgent = vi.mocked(nomeDoAgenteDeIA);


vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  gerarAbordagemDeFormulario: vi.fn(async () => ({ ok: true, texto: "Oi Thiago, vi seu formulário." })),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/automation/dados-do-formulario", () => ({
  dadosDoFormularioDoContexto: vi.fn(async () => ({ dados: {}, origem: null, origemDaAbordagem: "automacao" })),
}));
vi.mock("@/lib/ai/elegibilidade/consulta-pre-go-live", () => ({
  decidirPreGoLiveDoCanalViaSupabase: vi.fn(async () => ({ permite: true })),
}));
vi.mock("@/lib/ai/elegibilidade/autorizacao", () => ({ autorizarContatoParaIA: vi.fn(async () => {}) }));
vi.mock("@/lib/atendimento/origem-automacao", () => ({
  serviceForAutomation: vi.fn(async () => BOUNDARY),
}));
vi.mock("@/lib/atendimento/origem", async (importOriginal) => ({
  ...(await importOriginal<typeof OrigemDeAtendimento>()),
  assertServiceBoundarySupabase: vi.fn(async () => {}),
}));
vi.mock("@/lib/agenda/efeito", async (importOriginal) => ({
  ...(await importOriginal<typeof EfeitoDeAgenda>()),
  assertAgendaEffectSupabase: vi.fn(async () => {}),
}));
vi.mock("@/lib/automation/throttle", () => ({
  espacarEnvio: vi.fn(async () => {}),
  checkDailyLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/automation/desfecho-do-envio", () => ({
  reportarEnvio: vi.fn(async (ctx: unknown, type: string) => ({ type, status: "success", detail: {} })),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: vi.fn() }) } }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

import "@/lib/automation/actions/send-ai-message";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const AGENT = "66666666-6666-4666-8666-666666666666";

const CANDIDATE = "99999999-9999-4999-8999-999999999999";
const RULE = "regra-formulario";

const BOUNDARY = {
  organization_id: ORG,
  contact_id: CONTACT,
  conversation_id: CONV,
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};


const CONFIG_BY_AGENT = {
  assinatura_mensagens: { humanos: false, ia: true, nome_ia: "Assistente Virtual", por_agente: true },
};

const CONFIG_DISABLED = {
  assinatura_mensagens: { humanos: false, ia: true, nome_ia: "Assistente Virtual", por_agente: false },
};

function double(settings: unknown) {
  return criarDubleDoHandler({
    conversation: {
      id: CONV,
      organization_id: ORG,
      contact_id: CONTACT,
      channel_session_id: SESSION,
      is_group: false,
      group_chat_id: null,
      contacts: { phone_number: "+553****8888", wa_identity: null, wa_lid: null, is_blocked: false },
      channel_sessions: {
        provider: "waha",
        waha_session_name: "default",
        status: "WORKING",
        archived_at: null,
        metadata: {},
      },
    },
    organizacao: { settings, status: "active" },
  });
}


function wahaAnswering() {
  vi.stubEnv("WAHA_API_BASE_URL", "http://waha.teste");
  vi.stubEnv("WAHA_API_KEY", "chave-de-teste");
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ id: "true_595991733685@c.us_3EB0AAAA" }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}


function textThatCame(fetchMock: ReturnType<typeof vi.fn>): string | null {
  const sendText = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/api/sendText"));
  return (JSON.parse(String(sendText?.[1]?.body ?? "{}")).text as string | undefined) ?? null;
}

const text = (over: Partial<SendMessageInput> = {}): SendMessageInput =>
  ({ conversation_id: CONV, type: "text", body: "oi", ...over }) as SendMessageInput;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  mockedNameOfAgent.mockClear();
});

describe("#3373 · the agent's name signs in the TWO paths that fall into the name_ia", () => {
  it("⭐ SCENARIO A — automation action 'Message written by AI' signs with the agent's name", async () => {
    const fetchMock = wahaAnswering();
    const { supabase, capturas } = double(CONFIG_BY_AGENT);
    const { getAction } = await import("@/lib/automation/actions");

    const result = await getAction("send_ai_message")!.execute(
      {
        admin: supabase,
        organizationId: ORG,
        ruleId: RULE,
        ruleName: "Lead do formulário",
        event: { id: "evento-1" } as never,
        context: { contact: { id: CONTACT, phone_number: "+553****8888", is_blocked: false } },
        requestId: "req-3373-a",
      },
      { channel_session_id: SESSION, agent_id: AGENT, instruction: "Cumprimente o lead pelo nome." },
    );

    expect(
      capturas.inserts.messages ?? [],
      `a ação não chegou ao INSERT: ${JSON.stringify(result)}`,
    ).toHaveLength(1);
    expect(
      textThatCame(fetchMock),
      "por_agente ligado e a ação dispara com um agente: o cliente tem que ler o NOME DO AGENTE, não o nome_ia",
    ).toBe("*Bia da Locação*\nOi Thiago, vi seu formulário.");

    expect(capturas.inserts.messages!.at(-1)?.["body"]).toBe("Oi Thiago, vi seu formulário.");
    expect(mockedNameOfAgent).toHaveBeenCalledWith(expect.anything(), ORG, AGENT);
  });

  it("⭐ SCENARIO B — the 1st Prospecting message signs with the agent’s name, not the name_ia", async () => {
    const fetchMock = wahaAnswering();
    const { supabase, capturas } = double(CONFIG_BY_AGENT);



    const ctxProspecting: HandlerCtx = {
      organization_id: ORG,
      actor: { type: "ai_agent", id: CANDIDATE, agent_id: AGENT, role: "ai_operator" },
      requestId: "prospecting:9999:candidato-1",
    };
    const msg = await sendMessageHandler(supabase, ctxProspecting, text());

    expect(msg.status, `o envio da Prospecção não saiu: ${JSON.stringify(msg)}`).toBe("sent");
    expect(
      textThatCame(fetchMock),
      "por_agente ligado: a 1ª mensagem da Prospecção tem que assinar com o nome do agente da campanha",
    ).toBe("*Bia da Locação*\noi");
    expect(capturas.inserts.messages!.at(-1)?.["body"]).toBe("oi");

    expect(mockedNameOfAgent).toHaveBeenCalledWith(expect.anything(), ORG, AGENT);
    expect(mockedNameOfAgent).not.toHaveBeenCalledWith(expect.anything(), ORG, CANDIDATE);
  });
});

describe("#3373 · zero regression: what remains exactly as it is today", () => {
  it("switch OFF: the action signs with name_ia, and the agent's name is read once, to the balloon", async () => {
    const fetchMock = wahaAnswering();
    const { supabase, capturas } = double(CONFIG_DISABLED);
    const { getAction } = await import("@/lib/automation/actions");

    const result = await getAction("send_ai_message")!.execute(
      {
        admin: supabase,
        organizationId: ORG,
        ruleId: RULE,
        ruleName: "Lead do formulário",
        event: { id: "evento-1" } as never,
        context: { contact: { id: CONTACT, phone_number: "+553****8888", is_blocked: false } },
        requestId: "req-3373-c1",
      },
      { channel_session_id: SESSION, agent_id: AGENT, instruction: "Cumprimente o lead pelo nome." },
    );

    expect(
      capturas.inserts.messages ?? [],
      `a ação não chegou ao INSERT: ${JSON.stringify(result)}`,
    ).toHaveLength(1);
    expect(textThatCame(fetchMock)).toBe("*Assistente Virtual*\nOi Thiago, vi seu formulário.");


    expect(mockedNameOfAgent).toHaveBeenCalledTimes(1);
    expect(mockedNameOfAgent).toHaveBeenCalledWith(expect.anything(), ORG, AGENT);
  });

  it("the shift engine (ai_agent actor WITHOUT agent_id) continues signing with the `id` agent", async () => {


    const fetchMock = wahaAnswering();
    const { supabase } = double(CONFIG_BY_AGENT);

    const ctxEngine: HandlerCtx = {
      organization_id: ORG,
      actor: { type: "ai_agent", id: AGENT, role: "manager" },
      requestId: "req-3373-c2",
    };
    await sendMessageHandler(supabase, ctxEngine, text());

    expect(textThatCame(fetchMock)).toBe("*Bia da Locação*\noi");
    expect(mockedNameOfAgent).toHaveBeenCalledWith(expect.anything(), ORG, AGENT);
  });

  it("the actor WITHOUT an agent (system warning) continues to fall into the reserve, without reading the bank", async () => {
    const fetchMock = wahaAnswering();
    const { supabase, capturas } = double(CONFIG_BY_AGENT);

    const ctxWithoutAgent: HandlerCtx = {
      organization_id: ORG,
      actor: { type: "ai_agent", id: "handoff-orchestrator", role: "manager" },
      requestId: "req-3373-c3",
    };
    await sendMessageHandler(supabase, ctxWithoutAgent, text());

    expect(textThatCame(fetchMock)).toBe("*Assistente Virtual*\noi");
    expect(capturas.inserts.messages!.at(-1)?.["body"]).toBe("oi");
    expect(mockedNameOfAgent).toHaveBeenCalledWith(expect.anything(), ORG, "handoff-orchestrator");
  });

  it("TEMPLATE automation (webhook_source without AI text) continues without any signature", async () => {
    const fetchMock = wahaAnswering();
    const { supabase } = double(CONFIG_BY_AGENT);

    const ctxTemplate: HandlerCtx = {
      organization_id: ORG,
      actor: { type: "webhook_source", id: RULE },
      requestId: "req-3373-c4",
    };
    await sendMessageHandler(supabase, ctxTemplate, text());

    expect(textThatCame(fetchMock)).toBe("oi");
    expect(mockedNameOfAgent).not.toHaveBeenCalled();
  });
});
