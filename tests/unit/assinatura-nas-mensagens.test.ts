import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SendMessageInput } from "@/lib/schemas";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

vi.mock("@/lib/users/nome-do-atendente", () => ({
  nomesDosAtendentes: vi.fn(async () => new Map()),
}));
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";



vi.mock("@/lib/messaging/nome-do-agente-de-ia", () => ({
  nomeDoAgenteDeIA: vi.fn(async () => "Bia da Locação"),
}));
import { nomeDoAgenteDeIA } from "@/lib/messaging/nome-do-agente-de-ia";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";
const ACCOUNT = "6a3572a15f7d1751ab117832";
const THREAD = "6a76a2dc4b8fe115e5f6c300";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            is: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
            maybeSingle: async () => ({ data: null, error: null }),
          }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
        maybeSingle: async () => ({ data: null, error: null }),
      }),
      maybeSingle: async () => ({ data: null, error: null }),
    }),
    rpc: async () => ({ data: null, error: null }),
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

const mockedNames = vi.mocked(nomesDosAtendentes);
const mockedNameOfAgent = vi.mocked(nomeDoAgenteDeIA);
const AGENT = "77777777-7777-4777-8777-777777777777";

type Row = Record<string, unknown>;

interface Shape {
  providerConversationId?: string | null;
  provider?: string;
}

function conversationComplete(shape: Shape = {}): Row {
  const provider = shape.provider ?? "zernio";
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    provider_conversation_id: shape.providerConversationId ?? null,
    contacts: { phone_number: "+595991733685", wa_identity: null, wa_lid: null, is_blocked: false },
    channel_sessions: {
      provider,
      waha_session_name: provider === "waha" ? "default" : null,
      meta_phone_number_id: provider === "meta_cloud" ? "1103328999528818" : null,
      zernio_account_id: provider === "zernio" ? ACCOUNT : null,
      status: "WORKING",
      archived_at: null,
    },
  };
}

function doubleOf(row: Row, settings: unknown) {
  return criarDubleDoHandler({
    conversation: row,
    organizacao: { settings, status: "active" },
  });
}


function messageSentInNetwork(fetchMock: ReturnType<typeof vi.fn>): unknown {
  const init = fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined;
  return JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "req-1",
};
const text = (over: Partial<SendMessageInput> = {}): SendMessageInput =>
  ({ conversation_id: CONV, type: "text", body: "oi", ...over }) as SendMessageInput;

function answerOk() {
  return vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { messageId: "wamid.OK" } }),
  }));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  mockedNames.mockReset();
  mockedNames.mockResolvedValue(new Map());
  mockedNameOfAgent.mockClear();
});

describe("the signature goes out through the sending chain, without polluting messages.body", () => {
  it("human with config on: the channel receives `*Nome*\noi`, the bank keeps `oi`", async () => {
    mockedNames.mockResolvedValue(new Map([[USER, "carlos gaban"]]));
    vi.stubEnv("ZERNIO_ACCOUNT_ID", ACCOUNT);
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    const fetchMock = answerOk();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase, capturas } = doubleOf(
      conversationComplete({ providerConversationId: THREAD }),
      { assinatura_mensagens: { humanos: true, ia: false, nome_ia: "Assistente Virtual" } },
    );
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(msg.status).toBe("sent");
    expect(messageSentInNetwork(fetchMock)).toEqual(
      expect.objectContaining({ message: "*Carlos Gaban*\noi" }),
    );
    expect(capturas.inserts.messages!.at(-1)?.["body"]).toBe("oi");
  });

  it("config off: the channel receives the text as it came (true opt-in)", async () => {
    mockedNames.mockResolvedValue(new Map([[USER, "carlos gaban"]]));
    vi.stubEnv("ZERNIO_ACCOUNT_ID", ACCOUNT);
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    const fetchMock = answerOk();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(
      conversationComplete({ providerConversationId: THREAD }),
      { assinatura_mensagens: { humanos: false, ia: false, nome_ia: "Assistente Virtual" } },
    );
    await sendMessageHandler(supabase, ctx, text());

    expect(messageSentInNetwork(fetchMock)).toEqual(expect.objectContaining({ message: "oi" }));
    expect(mockedNames).not.toHaveBeenCalled();
  });

  it("automation is not signed, even with the config turned on", async () => {
    vi.stubEnv("ZERNIO_ACCOUNT_ID", ACCOUNT);
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    const fetchMock = answerOk();
    vi.stubGlobal("fetch", fetchMock);

    const automationCtx: HandlerCtx = {
      organization_id: ORG,
      actor: { type: "webhook_source", id: "regra-1" },
      requestId: "req-2",
    };
    const { supabase } = doubleOf(
      conversationComplete({ providerConversationId: THREAD }),
      { assinatura_mensagens: { humanos: true, ia: true, nome_ia: "Assistente Virtual" } },
    );
    await sendMessageHandler(supabase, automationCtx, text());

    expect(messageSentInNetwork(fetchMock)).toEqual(expect.objectContaining({ message: "oi" }));
  });



  it.each([
    ["DESLIGADO (padrão): a IA assina com o Nome da IA, mesmo com o nome do agente lido", false, "*Assistente Virtual*\noi"],
    ["LIGADO: a IA assina com o nome do agente que enviou", true, "*Bia da Locação*\noi"],
  ])("#3310 · switch by_agent %s", async (label, byAgent, expected) => {
    vi.stubEnv("WAHA_API_BASE_URL", "http://waha.teste");
    vi.stubEnv("WAHA_API_KEY", "chave-de-teste");
    const fetchMock = vi.fn(async (urlLocal: string, initLocal?: { body?: string }) => ({
      ok: true,
      status: 200,
      json: async () => ({ id: "true_595991733685@c.us_3EB0AAAA" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const iaCtx: HandlerCtx = {
      organization_id: ORG,
      actor: { type: "ai_agent", id: AGENT, role: "manager" },
      requestId: "req-3",
    };
    const { supabase, capturas } = doubleOf(conversationComplete({ provider: "waha" }), {
      assinatura_mensagens: { humanos: false, ia: true, nome_ia: "Assistente Virtual", por_agente: byAgent },
    });

    await sendMessageHandler(supabase, iaCtx, text({ metadata: { ai_actor_name: "Forjado" } }));

    const sendText = fetchMock.mock.calls.find(([url]) => url.endsWith("/api/sendText"));
    expect(JSON.parse(sendText?.[1]?.body ?? "{}")).toEqual(expect.objectContaining({ text: expected }));
    expect(capturas.inserts.messages!.at(-1)?.["body"]).toBe("oi");


    expect(mockedNameOfAgent).toHaveBeenCalledTimes(1);
    expect(
      (capturas.inserts.messages!.at(-1)?.["metadata"] as Record<string, unknown>)["ai_actor_name"],
    ).toBe("Bia da Locação");
  });
});
