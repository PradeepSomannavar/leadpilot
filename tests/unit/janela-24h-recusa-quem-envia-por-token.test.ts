import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { deriveActor } from "@/lib/mcp/auth";
import type { SendMessageInput } from "@/lib/schemas";
import { createHandlerDouble } from "@/tests/helpers/duble-do-handler";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        createSignedUrl: async () => ({ data: { signedUrl: "https://signed.example/a.jpg" }, error: null }),
      }),
    },
  }),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const PHONE = "+5531999998888";
const TOKEN_ID = "77777777-7777-4777-8777-777777777777";

const token = deriveActor(["mcp:write"], TOKEN_ID);
const hoursBehind = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();


const ctxToken: HandlerCtx = { organization_id: ORG, actor: token, requestId: "req-1614" };
const ctxScreen: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "55555555-5555-4555-8555-555555555555" },
  requestId: "req-tela",
};

function conversation(opts: { provider?: string; lastInboundAt?: string | null } = {}) {
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    bot_silenced_until: null,
    provider_conversation_id: null,
    last_inbound_at: opts.lastInboundAt === undefined ? null : opts.lastInboundAt,
    contacts: { phone_number: PHONE, wa_identity: null, wa_lid: null, is_blocked: false },
    channel_sessions: {
      id: SESSION,
      organization_id: ORG,
      provider: opts.provider ?? "meta_cloud",
      waha_session_name: opts.provider === "waha" || !opts.provider ? "default" : null,
      status: "WORKING",
      archived_at: null,
    },
  };
}

function text(): SendMessageInput {
  return { conversation_id: CONV, type: "text", body: "oi" } as SendMessageInput;
}

function goalAccept() {
  vi.stubEnv("META_PHONE_NUMBER_ID", "1103328999528818");
  vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ messages: [{ id: "wamid.OK" }] }),
    }),
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("token sending respects the 24h window", () => {
  it("free text outside the window: 422 closed_window, with the detail, and NOTHING is recorded", async () => {
    const last = hoursBehind(30);
    const { supabase, capturas } = createHandlerDouble({
      conversation: conversation({ lastInboundAt: last }),
    });

    const error = await sendMessageHandler(supabase, ctxToken, text()).catch((e) => e);

    expect(error, "o envio não foi recusado — voltou 201 para a plataforma recusar depois").toBeInstanceOf(
      ApiError,
    );
    expect((error as ApiError).status).toBe(422);
    expect((error as ApiError).code).toBe("janela_fechada");
    expect((error as ApiError).details).toMatchObject({
      codigo: "janela_fechada",
      ultima_mensagem_do_cliente: last,
      use: "template",
      codigo_plataforma: "131047",
    });
    expect(
      capturas.inserts.messages,
      "uma linha nasceu para um envio que já se sabia recusado",
    ).toHaveLength(0);
    expect(capturas.patches.messages, "nada foi marcado `sent`").toHaveLength(0);
  });

  it("client who NEVER wrote is also rejected — the window never opened", async () => {
    const { supabase, capturas } = createHandlerDouble({
      conversation: conversation({ lastInboundAt: null }),
    });

    const error = await sendMessageHandler(supabase, ctxToken, text()).catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("janela_fechada");
    expect((error as ApiError).details).toMatchObject({ ultima_mensagem_do_cliente: null });
    expect(capturas.inserts.messages).toHaveLength(0);
  });

  it("inside the window, the free text continues to accept as before", async () => {
    goalAccept();
    const { supabase, capturas } = createHandlerDouble({
      conversation: conversation({ lastInboundAt: hoursBehind(1) }),
    });

    const msg = await sendMessageHandler(supabase, ctxToken, text());

    expect(capturas.inserts.messages).toHaveLength(1);
    expect((msg as { status: string }).status).toBe("sent");
  });

  it("approved model with the window closed continues to exit — this is the exit that 422 indicates", async () => {
    goalAccept();
    const { supabase, capturas } = createHandlerDouble({
      conversation: conversation({ lastInboundAt: hoursBehind(48) }),
      templateRow: {
        name: "pedido_confirmado",
        language: "pt_BR",
        status: "APPROVED",
        contract_hash: "h",
        components: [{ type: "BODY", text: "Ola {{1}}" }],
      },
    });

    const msg = await sendMessageHandler(supabase, ctxToken, {
      conversation_id: CONV,
      type: "template",
      template_name: "pedido_confirmado",
      template_language: "pt_BR",
      template_values: { "1": "Rafael" },
    } as SendMessageInput);

    expect(capturas.inserts.messages).toHaveLength(1);
    expect((msg as { status: string }).status).toBe("sent");
  });

  it("channel via QR, without window: nothing changes (the text continues to be accepted)", async () => {
    const { supabase, capturas } = createHandlerDouble({
      conversation: conversation({ provider: "waha", lastInboundAt: null }),
    });

    const msg = await sendMessageHandler(supabase, ctxToken, text());

    expect(capturas.inserts.messages).toHaveLength(1);


    expect((msg as { status: string }).status).toBe("failed");
  });

  it("whoever types on the screen doesn't go through here: the screen already blocks the composer", async () => {


    const { supabase, capturas } = createHandlerDouble({
      conversation: conversation({ lastInboundAt: hoursBehind(30) }),
    });

    const msg = await sendMessageHandler(supabase, ctxScreen, text());

    expect(capturas.inserts.messages).toHaveLength(1);
    expect((msg as { status: string }).status).not.toBe("failed");
  });
});
