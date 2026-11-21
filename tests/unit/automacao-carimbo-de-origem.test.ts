import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SendMessageInput } from "@/lib/schemas";
import { criarDubleDoHandler } from "../helpers/duble-do-handler";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: vi.fn() }) } }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";

/** O que o WAHA devolve no envio: o id BARE, sem o chat. */
const BARE = "3EB0ABCDEF0123456789";

const input = {
  conversation_id: CONV,
  type: "text",
  body: "Thiago, consigo te colocar amanhã às 15h.",
} as SendMessageInput;

function ctxComAtor(actor: HandlerCtx["actor"]): HandlerCtx {
  return { organization_id: ORG, actor, requestId: "req-652" };
}

function wahaRespondendo() {
  vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
  vi.stubEnv("WAHA_API_KEY", "test-key");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ id: { id: BARE } }), { status: 200 })),
  );
}

function duble() {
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
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("o carimbo de origem da linha enviada", () => {
  it("⭐ a REGRA DE AUTOMAÇÃO (webhook_source) grava 'automation', nunca 'ai'", async () => {
    // O template fixo de uma regra não passa por IA nenhuma. Com o carimbo
    // 'ai', o balão mostrado ao dono atribuía à IA um texto que a regra montou.
    wahaRespondendo();
    const { supabase, capturas } = duble();

    await sendMessageHandler(supabase, ctxComAtor({ type: "webhook_source", id: "regra-1" }), input);

    const linha = capturas.inserts.messages?.at(-1);
    expect(
      linha?.sent_via,
      "a mensagem da automação se apresentou como IA — é o defeito da #652",
    ).toBe("automation");
    expect(
      linha?.sent_by_user_id,
      "linha de automação não tem pessoa: `sent_by_user_id` é null",
    ).toBeNull();
  });

  it("CONTROLE: a pessoa pelo CRM continua 'user' — e com autoria", async () => {
    wahaRespondendo();
    const { supabase, capturas } = duble();

    await sendMessageHandler(supabase, ctxComAtor({ type: "user", id: USER }), input);

    const linha = capturas.inserts.messages?.at(-1);
    expect(linha?.sent_via).toBe("user");
    expect(linha?.sent_by_user_id).toBe(USER);
  });

  it("CONTROLE: o agente de IA continua 'ai' — a categoria nova não engoliu a dele", async () => {
    // Sem este caso, carimbar TUDO que não é pessoa 'automation' ficaria verde —
    // e a IA deixaria de ter rótulo próprio, que é o defeito na direção oposta.
    wahaRespondendo();
    const { supabase, capturas } = duble();

    await sendMessageHandler(
      supabase,
      ctxComAtor({ type: "ai_agent", id: "agente-1", role: "agent" }),
      input,
    );

    expect(capturas.inserts.messages?.at(-1)?.sent_via).toBe("ai");
  });
});
