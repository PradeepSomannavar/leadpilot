import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ingestMetaInbound } from "@/lib/channels/meta/ingest";
import type { InboundMessageEvent } from "@/lib/channels/meta/webhook";
import { ingestZernioInbound } from "@/lib/channels/zernio/ingest";

const state = vi.hoisted(() => ({
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
}));

vi.mock("@/lib/channels/contato-por-telefone", () => ({
  encontrarContatoPorTelefone: async () => null,
}));

vi.mock("@/lib/channels/pos-entrada", () => ({
  aplicarEfeitosPosEntrada: async () => undefined,
}));

function adminThatFailureInStamp(): SupabaseClient {
  const rowOfMessage = {
    maybeSingle: async () => ({ data: { id: "message-1" }, error: null }),
  };

  const from = (table: string) => {
    if (table === "messages") {
      return {
        insert: () => ({ select: () => rowOfMessage }),
        update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
      };
    }
    const chain: Record<string, unknown> = {
      select: () => chain,
      insert: () => chain,
      update: () => chain,
      eq: () => chain,
      is: () => chain,
      not: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({
        data: table === "channel_sessions" ? { id: "session-1", organization_id: "org-1" } : null,
        error: null,
      }),
    };
    return chain;
  };

  const rpc = async (name: string, args: Record<string, unknown>) => {
    state.rpcs.push({ name, args });
    if (name === "fn_mark_conversation_message") {
      return { data: null, error: { message: "boom: a RPC do carimbo caiu" } };
    }
    if (name === "fn_upsert_wa_contact") return { data: "contact-1", error: null };
    if (name === "fn_upsert_wa_conversation") return { data: "conversation-1", error: null };
    return { data: null, error: null };
  };

  return { from, rpc } as unknown as SupabaseClient;
}

function noticesOfStamp() {
  return state.rpcs.filter(
    (c) =>
      c.name === "emit_event" &&
      c.args.p_event_type === "whatsapp.conversation_mark_failed",
  );
}

const EVENT_GOAL: InboundMessageEvent = {
  kind: "inbound_message",
  wabaId: "waba-1",
  phoneNumberId: "phone-1",
  externalId: "wamid.CARIMBO",
  from: "5519999999999",
  profileName: "Client",
  sentAt: new Date("2026-09-15T12:00:00.000Z"),
  type: "text",
  text: "oi, tudo bem?",
  media: null,
};

beforeEach(() => {
  state.rpcs = [];
});

describe("official channel (Meta): stamp that fails becomes a record", () => {
  it("issues whatsapp.conversation_mark_failed with conversation, direction and error", async () => {
    await ingestMetaInbound(adminThatFailureInStamp(), EVENT_GOAL, { organizationId: "org-1" });

    const [notice] = noticesOfStamp();
    expect(notice, "o carimbo falhou e a Meta não registrou nada").toBeDefined();
    expect(notice!.args).toMatchObject({
      p_entity_kind: "conversation",
      p_entity_id: "conversation-1",
      p_organization_id: "org-1",
      p_payload: { direction: "inbound", canal: "meta", erro: "boom: a RPC do carimbo caiu" },
    });
  });

  it("PREVIA does not enter the notice payload", async () => {
    await ingestMetaInbound(adminThatFailureInStamp(), EVENT_GOAL, { organizationId: "org-1" });

    const payload = JSON.stringify(noticesOfStamp()[0]!.args.p_payload);
    expect(payload).not.toContain("tudo bem");
  });

  it("stamp that works does NOT issue a warning (control)", async () => {


    const admin = adminThatFailureInStamp();
    const original = admin.rpc.bind(admin);
    (admin as unknown as { rpc: unknown }).rpc = async (
      name: string,
      args: Record<string, unknown>,
    ) => {
      if (name === "fn_mark_conversation_message") {
        state.rpcs.push({ name, args });
        return { data: null, error: null };
      }
      return original(name as never, args as never);
    };

    await ingestMetaInbound(admin, EVENT_GOAL, { organizationId: "org-1" });

    expect(noticesOfStamp()).toHaveLength(0);
  });
});

describe("intermediated channel (Zernio): stamp that fails becomes a record", () => {
  it("issues whatsapp.conversation_mark_failed instead of just logging in", async () => {
    await ingestZernioInbound(adminThatFailureInStamp(), {
      organizationId: "org-1",
      channelSessionId: "session-1",
      payload: {
        event: "message.received",
        message: {
          platform: "whatsapp",
          conversationId: "thread-1",
          platformMessageId: "zer-1",
          direction: "incoming",
          text: "oi",
          sentAt: "2026-09-15T12:00:00.000Z",
          attachments: [],
          sender: { phoneNumber: "+5519999999999", name: "Client" },
        },
      },
    });

    const [notice] = noticesOfStamp();
    expect(notice, "o carimbo falhou e o Zernio não registrou nada").toBeDefined();
    expect(notice!.args).toMatchObject({
      p_organization_id: "org-1",
      p_payload: { canal: "zernio", erro: "boom: a RPC do carimbo caiu" },
    });
  });
});
