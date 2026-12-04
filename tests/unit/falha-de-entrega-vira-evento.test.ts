import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { deriveActor } from "@/lib/mcp/auth";
import type { SendMessageInput } from "@/lib/schemas";
import { telefoneDoEmbed } from "@/lib/messaging/falha-de-entrega";
import { ENTIDADE_ESPERADA_POR_GATILHO } from "@/lib/schemas/webhooks";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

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

const ctxToken: HandlerCtx = {
  organization_id: ORG,
  actor: deriveActor(["mcp:write"], "77777777-7777-4777-8777-777777777777"),
  requestId: "req-1614",
};

function conversation() {
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    bot_silenced_until: null,
    provider_conversation_id: null,

    last_inbound_at: new Date(Date.now() - 3_600_000).toISOString(),
    contacts: { phone_number: PHONE, wa_identity: null, wa_lid: null, is_blocked: false },
    channel_sessions: {
      id: SESSION,
      organization_id: ORG,
      provider: "meta_cloud",
      waha_session_name: null,
      status: "WORKING",
      archived_at: null,
    },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("delivery failure issues message.failed", () => {
  it("once, with the payload that the issue requests, when the sending fails in the pre-flight", async () => {
    vi.stubEnv("META_PHONE_NUMBER_ID", "1103328999528818");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("conexao recusada")));

    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversation() });
    const msg = await sendMessageHandler(supabase, ctxToken, {
      conversation_id: CONV,
      type: "text",
      body: "oi",
    } as SendMessageInput);

    expect((msg as { status: string }).status, "a linha não passou a failed").toBe("failed");

    const events = capturas.rpcs.filter(
      (r) => r.nome === "emit_event" && r.args.p_event_type === "message.failed",
    );
    expect(events, "uma falha, um aviso").toHaveLength(1);
    expect(events[0]!.args).toMatchObject({
      p_entity_kind: "message",
      p_entity_id: "msg-1",
      p_organization_id: ORG,
      p_payload: {
        message_id: "msg-1",
        conversation_id: CONV,
        contact_id: CONTACT,
        contact: PHONE,
        sent_via: "system",
        erro: { codigo: expect.any(String), titulo: expect.any(String) },
      },
    });
    expect(events[0]!.args.p_metadata).toMatchObject({ source: "messages-send" });
  });

  it("the trigger exists and points to the entity the engine expects", () => {
    expect(ENTIDADE_ESPERADA_POR_GATILHO["message.failed"]).toBe("message");
  });

  it("the Meta webhook only issues on the FIRST refusal — redelivery does not become a second warning", () => {
    const route = readFileSync("app/api/v1/webhooks/meta/[token]/route.ts", "utf8");
    const start = route.indexOf('e.status === "failed"');
    expect(start, "o ramo de recusa sumiu da rota do webhook").toBeGreaterThan(-1);
    const branch = route.slice(start);
    expect(branch).toContain('.neq("status", "failed")');
    expect(branch).toContain("emitirFalhaDeEntrega");
    expect(branch).toContain(".maybeSingle()");
    expect(branch, "o telefone precisa ler o embed como objeto").toContain("telefoneDoEmbed(");
  });

  it("the phone leaves the N:1 embed as an OBJECT (what PostgREST returns) and as a list", () => {

    expect(telefoneDoEmbed({ phone_number: PHONE })).toBe(PHONE);
    expect(telefoneDoEmbed([{ phone_number: PHONE }])).toBe(PHONE);
    expect(telefoneDoEmbed(null)).toBeNull();
    expect(telefoneDoEmbed([])).toBeNull();
  });
});
