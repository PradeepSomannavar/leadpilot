import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { listMessagesHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { Message } from "@/lib/types/messaging";

const CONV = "conv-1";
const CTX = {
  organization_id: "org-1",
  actor: { type: "user", id: "usuario-1" },
  requestId: "req-1",
} as unknown as HandlerCtx;


const TEXT_FICTICIO = "combinado fictício de teste, 3 caixas";


const PORT_ENABLED = { texto_retido: { perfis: ["manager"] } };

function customer(rows: Array<Partial<Message>>, settings: unknown = PORT_ENABLED): SupabaseClient {
  const table = (name: string) => {
    const q: Record<string, unknown> = {};
    const returns = () =>
      name === "messages"
        ? rows
        : name === "conversations"
          ? [{ contact_id: "contato-1" }]
          : name === "organizations"
            ? [{ settings }]
            : [{ is_personal: false }];
    for (const metodo of ["select", "eq", "order", "limit", "or"]) {
      q[metodo] = () => q;
    }
    q.then = (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
      Promise.resolve({ data: returns(), error: null }).then(ok, failure);
    return q;
  };
  return { from: table } as unknown as SupabaseClient;
}

function message(over: Partial<Message>): Message {
  return {
    id: "msg-1",
    organization_id: "org-1",
    conversation_id: CONV,
    channel_session_id: "sessao-1",
    contact_id: "contato-1",
    external_id: "ABC",
    type: "text",
    direction: "inbound",
    status: "delivered",
    ack: 1,
    error_code: null,
    error_message: null,
    body: TEXT_FICTICIO,
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: "external_device",
    sent_by_user_id: null,
    sent_at: "2026-11-10T12:00:00.000Z",
    delivered_at: "2026-11-10T12:00:01.000Z",
    read_at: null,
    metadata: {},
    edited_at: null,
    revoked_at: null,
    reply_to_message_id: null,
    created_at: "2026-11-10T12:00:00.000Z",
    ...over,
  };
}

describe("erased by contact does not deliver the body", () => {
  it("body comes out null, the retained text sign remains, and the JSON does not have a comma in the text", async () => {
    const deleted = message({ revoked_at: "2026-11-10T12:05:00.000Z" });

    const r = await listMessagesHandler(customer([deleted]), CTX, CONV, { limit: 50 });

    expect(r.messages).toHaveLength(1);
    expect(r.messages[0]!.body).toBeNull();
    expect(r.messages[0]!.texto_retido).toBe(true);
    expect(JSON.stringify(r)).not.toContain("combinado fictício");
  });

  it("profile list EMPTY: the body does not come out and neither does the button signal", async () => {
    const deleted = message({ revoked_at: "2026-11-10T12:05:00.000Z" });

    const r = await listMessagesHandler(customer([deleted], {}), CTX, CONV, { limit: 50 });

    expect(r.messages[0]!.body).toBeNull();
    expect(r.messages[0]!.texto_retido).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain("combinado fictício");
  });

  it("the transcription of deleted media does not come out either", async () => {
    const deleted = message({
      type: "audio",
      body: null,
      media_derived_text: "transcrição fictícia do áudio apagado",
      revoked_at: "2026-11-10T12:05:00.000Z",
    });

    const r = await listMessagesHandler(customer([deleted]), CTX, CONV, { limit: 50 });

    expect(r.messages[0]!.media_derived_text).toBeNull();
    expect(JSON.stringify(r)).not.toContain("transcrição fictícia");
  });
});

describe("the other lines remain as they were", () => {
  it("erased by the ATTENDANT keeps the body — the team continues to see", async () => {
    const deletedByAttendant = message({
      direction: "outbound",
      sent_via: "user",
      revoked_at: "2026-11-10T12:05:00.000Z",
    });

    const r = await listMessagesHandler(customer([deletedByAttendant]), CTX, CONV, { limit: 50 });

    expect(r.messages[0]!.body).toBe(TEXT_FICTICIO);
    expect(r.messages[0]!.texto_retido).toBeUndefined();
  });

  it("living message keeps the body", async () => {
    const live = message({});

    const r = await listMessagesHandler(customer([live]), CTX, CONV, { limit: 50 });

    expect(r.messages[0]!.body).toBe(TEXT_FICTICIO);
  });
});
