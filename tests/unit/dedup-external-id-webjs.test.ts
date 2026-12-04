import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SendMessageInput } from "@/lib/schemas";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: vi.fn() }) } }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const OTHER_CONV = "99999999-9999-4999-8999-999999999999";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";


const BARE = "3EB0ABCDEF0123456789";

const SERIALIZADO = `true_5531999998888@c.us_${BARE}`;

type Row = Record<string, unknown>;

function conversationRow(): Row {
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    contacts: { phone_number: "+553****8888", wa_identity: null, is_blocked: false },
    channel_sessions: { provider: "waha", waha_session_name: "default", status: "WORKING" },
  };
}

function doubleWith(preexistentes: Row[] = []) {
  const { supabase, mensagens: messagesLocal } = criarDubleDoHandler({
    conversation: conversationRow(),
    mensagensIniciais: preexistentes,


    indiceUnicoMensagem: true,
  });
  return { supabase, messages: messagesLocal };
}

function echoWebhook(over: Row = {}): Row {
  return {
    id: "eco-1",
    organization_id: ORG,
    conversation_id: CONV,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    external_id: BARE,
    direction: "outbound",
    status: "sent",
    body: "oi",
    sent_via: "external_device",
    ...over,
  };
}

const ctx: HandlerCtx = { organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-1" };
const input = { conversation_id: CONV, type: "text", body: "oi" } as SendMessageInput;


function wahaAnsweringWebjs() {
  vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
  vi.stubEnv("WAHA_API_KEY", "hash123");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ id: { _serialized: SERIALIZADO } }), { status: 200 })),
  );
}

function echoAfterOfCleanup(supabase: unknown, messages: Row[], echo: Row) {
  const customer = supabase as { from: (table: string) => unknown };
  const from = customer.from.bind(customer);
  let injetado = false;
  customer.from = (table: string) => {
    const q = from(table) as { delete?: () => { then: PromiseLike<unknown>["then"] } };
    if (table !== "messages" || !q.delete) return q;
    const ofThe = q.delete.bind(q);
    q.delete = () => {
      const chain = ofThe();
      const then = chain.then.bind(chain);
      chain.then = (ok, failure) =>
        then(
          (v) => {
            if (!injetado) {
              injetado = true;
              messages.push(echo);
            }
            return ok ? ok(v) : v;
          },
          failure,
        ) as never;
      return chain;
    };
    return q;
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("WEBJS: sending records the same way that echo records", () => {
  it("the echo that enters between cleaning and stamping does not leave the phrase twice", async () => {
    wahaAnsweringWebjs();
    const { supabase, messages } = doubleWith();
    echoAfterOfCleanup(supabase, messages, echoWebhook());

    await sendMessageHandler(supabase, ctx, input);

    const ofMessage = messages.filter((m) => m.body === "oi");
    expect(ofMessage, "a mesma frase ficou duas vezes na conversa — o unique não pegou").toHaveLength(1);
    expect(
      ofMessage[0]!.sent_via,
      "sobrou a linha do webhook, não a do envio (a do envio é quem carrega a autoria)",
    ).toBe("user");
    expect(ofMessage[0]!.status).toBe("sent");
    expect(
      ofMessage[0]!.external_id,
      "o envio gravou uma forma que o eco nunca vai colidir: o dedup continua sem rede de segurança",
    ).toBe(BARE);
  });

  it("without any echo, the sending records the canonical form and follows `sent`", async () => {


    wahaAnsweringWebjs();
    const { supabase, messages } = doubleWith();

    await sendMessageHandler(supabase, ctx, input);

    expect(messages).toHaveLength(1);
    expect(messages[0]!.external_id).toBe(BARE);
    expect(messages[0]!.status).toBe("sent");
  });

  it("the echo BEFORE sending continues to disappear: cleaning reaches both spellings", async () => {
    wahaAnsweringWebjs();
    const { supabase, messages } = doubleWith([echoWebhook()]);

    await sendMessageHandler(supabase, ctx, input);

    const ofMessage = messages.filter((m) => m.body === "oi");
    expect(ofMessage, "o eco que chegou primeiro sobreviveu e a frase duplicou").toHaveLength(1);
    expect(ofMessage[0]!.external_id).toBe(BARE);
  });

  it("control: message from ANOTHER conversation in the same interval is not swallowed", async () => {
    wahaAnsweringWebjs();
    const otherEcho = echoWebhook({ id: "eco-2", conversation_id: OTHER_CONV, body: "outra" });
    const { supabase, messages } = doubleWith();
    echoAfterOfCleanup(supabase, messages, otherEcho);

    await sendMessageHandler(supabase, ctx, input);

    expect(messages.find((m) => m.body === "outra"), "comeu mensagem que não era eco").toBeDefined();
    expect(messages.filter((m) => m.body === "oi")).toHaveLength(1);
  });
});

describe("WEBJS in GROUP: sending writes the id intact, like the group echo", () => {
  const GROUP = "120363000000000000@g.us";
  const ID_GROUP_3 = `true_${GROUP}_${BARE}`;
  const ID_GROUP_4 = `true_${GROUP}_${BARE}_5531999998888@c.us`;

  function doubleOfGroup() {
    const { supabase, mensagens: messagesLocal } = criarDubleDoHandler({
      conversation: { ...conversationRow(), is_group: true, group_chat_id: GROUP },
      indiceUnicoMensagem: true,
    });
    return { supabase, messages: messagesLocal };
  }

  function wahaAnswering(serializado: string) {
    vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
    vi.stubEnv("WAHA_API_KEY", "hash123");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ id: { _serialized: serializado } }), { status: 200 })),
    );
  }

  it.each([
    ["3 segmentos", ID_GROUP_3],
    ["4 segmentos (com participante)", ID_GROUP_4],
  ])("%s: writes the composite id, the same string that group echo writes", async (label, serializado) => {
    wahaAnswering(serializado);
    const { supabase, messages } = doubleOfGroup();

    await sendMessageHandler(supabase, ctx, input);

    expect(messages).toHaveLength(1);
    expect(messages[0]!.external_id, "o envio reduziu o id de grupo: o eco de grupo nunca colide").toBe(serializado);
    expect(messages[0]!.status).toBe("sent");
  });

  it.each([
    ["3 segmentos", ID_GROUP_3],
    ["4 segmentos (com participante)", ID_GROUP_4],
  ])("%s: group echo between clearing and stamping does not leave the sentence twice", async (label, serializado) => {
    wahaAnswering(serializado);
    const { supabase, messages } = doubleOfGroup();
    echoAfterOfCleanup(supabase, messages, echoWebhook({ external_id: serializado }));

    await sendMessageHandler(supabase, ctx, input);

    const ofMessage = messages.filter((m) => m.body === "oi");
    expect(ofMessage, "a mesma frase ficou duas vezes no grupo — o unique não pegou").toHaveLength(1);
    expect(ofMessage[0]!.sent_via).toBe("user");
    expect(ofMessage[0]!.external_id).toBe(serializado);
  });
});
