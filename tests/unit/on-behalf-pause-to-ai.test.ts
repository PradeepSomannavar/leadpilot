import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import {
  conversationControl,
  type ControlFacts,
} from "@/lib/inbox/command-of-the-conversation";
import { deriveActor } from "@/lib/mcp/auth";
import type { SendMessageInput } from "@/lib/schemas";
import {
  createHandlerDouble,
  type HandlerDoubleCaptures,
} from "@/tests/helpers/duble-do-handler";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: vi.fn() }) } }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";
const TOKEN_ID = "77777777-7777-4777-8777-777777777777";
const BARE = "3EB0ABCDEF0123456789";


const WINDOW_MS = 5 * 60 * 1000;

const NOW = new Date("2026-10-25T15:00:00.000Z");

const WAIT_OF_SCREEN = new Date(NOW.getTime() + WINDOW_MS).toISOString();


const ctxInNameOf: HandlerCtx = {
  organization_id: ORG,
  actor: deriveActor(["mcp:write", "messages:on_behalf"], TOKEN_ID),
  onBehalfOf: { userId: USER, userName: "Fulano da Silva", tokenName: "ERP Externo" },
  requestId: "req-3421-em-nome-de",
};
const ctxScreen: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "req-3421-tela",
};
const ctxAutomation: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "webhook_source", id: "regra-1" },
  requestId: "req-3421-regra",
};
const ctxTokenPure: HandlerCtx = {
  organization_id: ORG,
  actor: deriveActor(["mcp:write"], TOKEN_ID),
  requestId: "req-3421-token",
};

const input = {
  conversation_id: CONV,
  type: "text",
  body: "Boa tarde! Retorno do seu caso conforme combinado.",
} as SendMessageInput;
const inputInNameOf = { ...input, on_behalf_of_user_id: USER } as SendMessageInput;


function conversation(botSilencedUntil: string | null) {
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    bot_silenced_until: botSilencedUntil,
    provider_conversation_id: null,
    last_inbound_at: new Date(NOW.getTime() - 3 * 3_600_000).toISOString(),
    contacts: { phone_number: "+553****8888", wa_identity: null, wa_lid: null, is_blocked: false },
    channel_sessions: {
      provider: "waha",
      waha_session_name: "default",
      status: "WORKING",
      archived_at: null,
      metadata: {},
    },
  };
}

function wahaAnswering() {
  vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
  vi.stubEnv("WAHA_API_KEY", "test-key");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ id: { id: BARE } }), { status: 200 })),
  );
}


function patchOfConversation(capturas: HandlerDoubleCaptures): Record<string, unknown> {
  return capturas.patches.conversations?.at(-1) ?? {};
}

beforeEach(() => {

  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  wahaAnswering();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/v1/messages with on_behalf_of_user_id shuts down the AI (#3421)", () => {
  it("⭐ writes the SAME stamp as the screen response, and the line continues 'system'", async () => {

    const screen = createHandlerDouble({ conversation: conversation(null) });
    await sendMessageHandler(screen.supabase, ctxScreen, input);
    const stampOfScreen = patchOfConversation(screen.capturas).bot_silenced_until;
    expect(stampOfScreen, "controle: a resposta da tela pausa a IA").toBe(WAIT_OF_SCREEN);


    const inNameOf = createHandlerDouble({ conversation: conversation(null) });
    await sendMessageHandler(inNameOf.supabase, ctxInNameOf, inputInNameOf);
    const stamp = patchOfConversation(inNameOf.capturas).bot_silenced_until;

    expect(
      stamp,
      "o envio em nome de não pausou a IA — é o defeito da #3421 (IA respondia junto)",
    ).toBe(WAIT_OF_SCREEN);
    expect(stamp, "mesmo valor e mesmo tamanho: é o carimbo da tela").toBe(stampOfScreen);
    expect(
      stamp,
      "carimbo finito: expira como o da tela — handoff permanente é 'infinity'",
    ).not.toBe("infinity");


    const row = inNameOf.capturas.inserts.messages?.at(-1);
    expect(row?.sent_via, "sent_via intocado: token de servidor segue 'system'").toBe("system");
    expect(row?.sent_by_user_id, "quem AUTENTICOU continua nulo por token").toBeNull();
    expect(row?.sent_on_behalf_of_user_id, "a pessoa segue na coluna de auditoria").toBe(USER);
    expect(
      (row?.metadata as { sent_on_behalf?: { user_id: string } } | undefined)?.sent_on_behalf
        ?.user_id,
      "os dois nomes do balão seguem gravados",
    ).toBe(USER);
  });

  it("CONTROL (C): send SEM on_behalf — automation and pure token — DOES NOT pause AI", async () => {
    const rule = createHandlerDouble({ conversation: conversation(null) });
    await sendMessageHandler(rule.supabase, ctxAutomation, input);
    expect(
      patchOfConversation(rule.capturas),
      "a regra pausou a IA sem ninguém ter decidido — regressão da #3421",
    ).not.toHaveProperty("bot_silenced_until");

    const integration = createHandlerDouble({ conversation: conversation(null) });
    await sendMessageHandler(integration.supabase, ctxTokenPure, input);
    expect(
      patchOfConversation(integration.capturas),
      "token SEM on_behalf pausou a IA — o ramo novo engoliu a integração pura",
    ).not.toHaveProperty("bot_silenced_until");
  });

  it("CONTROL (D+E): 5 minute window on the screen, and the engine mirror returns to automatic mode at the end", async () => {
    const screen = createHandlerDouble({ conversation: conversation(null) });
    await sendMessageHandler(screen.supabase, ctxScreen, input);
    const stamp = String(patchOfConversation(screen.capturas).bot_silenced_until);


    expect(stamp, "a janela da tela deixou de ser 5min").toBe(WAIT_OF_SCREEN);


    const facts: ControlFacts = {
      status: "ai_handling",
      assigned_to_user_id: null,
      bot_silenced_until: stamp,
      is_group: false,
      is_blocked: false,
      force_human: false,
    };
    const during = conversationControl(facts, NOW);
    expect(during.automaticoAtivo, "a IA não calou após a resposta da tela").toBe(false);
    expect(during.motivo, "pausa por resposta: motivo da janela deslizante").toBe(
      "resposta_humana_recente",
    );
    expect(during.silencioAte?.toISOString(), "a tela promete a hora da volta").toBe(
      WAIT_OF_SCREEN,
    );

    const after = conversationControl(facts, new Date(NOW.getTime() + WINDOW_MS));
    expect(after.automaticoAtivo, "a IA não voltou a responder após o fim do silenciamento").toBe(
      true,
    );
    expect(after.motivo).toBeNull();
    expect(after.travaVigente).toBe(false);
  });

  it("CONTROL (D): already longer silence is not shortened (same ruler as on screen)", async () => {
    const duarentaMinutes = new Date(NOW.getTime() + 40 * 60 * 1000).toISOString();
    const inNameOf = createHandlerDouble({ conversation: conversation(duarentaMinutes) });
    await sendMessageHandler(inNameOf.supabase, ctxInNameOf, inputInNameOf);
    expect(
      patchOfConversation(inNameOf.capturas),
      "encurtou um silêncio maior já setado — o envio em nome de não usa a régua da tela",
    ).not.toHaveProperty("bot_silenced_until");
  });
});
