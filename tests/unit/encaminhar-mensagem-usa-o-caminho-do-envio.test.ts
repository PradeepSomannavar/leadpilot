import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { HandlerCtx } from "@/lib/api/handlers/types";

const { enviado: sent } = vi.hoisted(() => ({ enviado: vi.fn() }));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: sent,
  listMessagesHandler: vi.fn(),
}));

import { ApiError } from "@/lib/api/types";
import { encaminharMensagem, motivoParaNaoEncaminhar } from "@/lib/inbox/encaminhar-mensagem";
const ORG = "11111111-1111-4111-8111-111111111111";
const ORIGIN_ID = "22222222-2222-4222-8222-222222222222";
const ORIGIN_CONV = "33333333-3333-4333-8333-333333333333";
const DESTINATION_CONV = "44444444-4444-4444-8444-444444444444";
const SESSION = "55555555-5555-4555-8555-555555555555";

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "usuario-1" },
  requestId: "req-1",
  idioma: "en",
};


function messageSent(conversationId: string, body: string | null) {
  return {
    id: "mensagem-nova",
    organization_id: ORG,
    conversation_id: conversationId,
    body,
    direction: "outbound",
    type: "text",
    status: "queued",
  };
}

interface Scenario {
  origem?: Record<string, unknown> | null;
  destino?: Record<string, unknown> | null;
  sessao?: Record<string, unknown> | null;
}

function fakeSupabase(scenario: Scenario) {
  const writes: Array<{ tabela: string; operacao: string }> = [];
  const rows: Record<string, unknown> = {
    messages: scenario.origem === undefined ? originValidates() : scenario.origem,
    conversations:
      scenario.destino === undefined ? { id: DESTINATION_CONV, channel_session_id: SESSION } : scenario.destino,
    channel_sessions: scenario.sessao === undefined ? { id: SESSION, metadata: {} } : scenario.sessao,
  };

  const client = {
    from(table: string) {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        insert: () => {
          writes.push({ tabela: table, operacao: "insert" });
          return builder;
        },
        update: () => {
          writes.push({ tabela: table, operacao: "update" });
          return builder;
        },
        delete: () => {
          writes.push({ tabela: table, operacao: "delete" });
          return builder;
        },
      };
      return builder;
    },
  };
  return { supabase: client as unknown as SupabaseClient, escritas: writes };
}

function originValidates(extra: Record<string, unknown> = {}) {
  return {
    id: ORIGIN_ID,
    organization_id: ORG,
    conversation_id: ORIGIN_CONV,
    type: "text",
    body: "Segue o orçamento combinado.",
    media_url: null,
    media_storage_path: null,
    media_mime: null,
    revoked_at: null,
    ...extra,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("forward message — same sending path as Inbox", () => {
  it("(a) takes the content to the conversation chosen by sendMessageHandler", async () => {
    sent.mockImplementation(async (sb: unknown, ctxLocal: unknown, input: { conversation_id: string; body?: string }) =>
      messageSent(input.conversation_id, input.body ?? null),
    );
    const { supabase } = fakeSupabase({});

    const result = await encaminharMensagem(supabase, ctx, {
      messageId: ORIGIN_ID,
      conversationIdDestino: DESTINATION_CONV,
      via: "session",
    });

    expect(sent).toHaveBeenCalledTimes(1);
    const [sbReceived, ctxReceived, input] = sent.mock.calls[0] as [
      unknown,
      HandlerCtx,
      { conversation_id: string; body?: string; metadata?: Record<string, unknown> },
    ];

    expect(sbReceived).toBe(supabase);
    expect(ctxReceived.organization_id).toBe(ORG);

    expect(input.conversation_id).toBe(DESTINATION_CONV);
    expect(input.conversation_id).not.toBe(ORIGIN_CONV);
    expect(input.body).toBe("Segue o orçamento combinado.");
    expect(input.metadata?.forwarded_from_message_id).toBe(ORIGIN_ID);

    expect(result.conversation_id).toBe(DESTINATION_CONV);
  });

  it("(b) does not write to the source message — only reads it", async () => {
    sent.mockImplementation(async (sb: unknown, ctxLocal: unknown, input: { conversation_id: string; body?: string }) =>
      messageSent(input.conversation_id, input.body ?? null),
    );
    const origin = originValidates();
    const { supabase, escritas: writes } = fakeSupabase({ origem: origin });

    await encaminharMensagem(supabase, ctx, {
      messageId: ORIGIN_ID,
      conversationIdDestino: DESTINATION_CONV,
      via: "session",
    });



    expect(writes).toEqual([]);
    expect(origin.body).toBe("Segue o orçamento combinado.");
  });

  it("(c) destination without valid conversation refuses with reason, without sending", async () => {
    const { supabase } = fakeSupabase({ destino: null });

    await expect(
      encaminharMensagem(supabase, ctx, { messageId: ORIGIN_ID, conversationIdDestino: DESTINATION_CONV, via: "session" }),
    ).rejects.toMatchObject({ status: 422, code: "destino_invalido" });
    expect(sent).not.toHaveBeenCalled();
  });

  it("(c) destination without shipping channel refuses with reason, without sending", async () => {
    const { supabase } = fakeSupabase({ destino: { id: DESTINATION_CONV, channel_session_id: null } });

    await expect(
      encaminharMensagem(supabase, ctx, { messageId: ORIGIN_ID, conversationIdDestino: DESTINATION_CONV, via: "session" }),
    ).rejects.toMatchObject({ status: 422, code: "destino_sem_canal" });
    expect(sent).not.toHaveBeenCalled();
  });

  it("(c) destination channel deactivated refuses with reason, without sending", async () => {
    const { supabase } = fakeSupabase({ sessao: { id: SESSION, metadata: { disabled: true } } });

    await expect(
      encaminharMensagem(supabase, ctx, { messageId: ORIGIN_ID, conversationIdDestino: DESTINATION_CONV, via: "session" }),
    ).rejects.toMatchObject({ status: 422, code: "canal_desativado" });
    expect(sent).not.toHaveBeenCalled();
  });

  it("Deleted message is not forwarded — declines before reaching destination", async () => {
    const { supabase } = fakeSupabase({ origem: originValidates({ revoked_at: new Date().toISOString() }) });

    await expect(
      encaminharMensagem(supabase, ctx, { messageId: ORIGIN_ID, conversationIdDestino: DESTINATION_CONV, via: "session" }),
    ).rejects.toMatchObject({ status: 422, code: "nao_encaminhavel" });
    expect(sent).not.toHaveBeenCalled();
  });

  it("refusal is an ApiError with readable message, never silence", async () => {
    const { supabase } = fakeSupabase({ destino: null });
    let capturado: unknown;
    try {
      await encaminharMensagem(supabase, ctx, { messageId: ORIGIN_ID, conversationIdDestino: DESTINATION_CONV, via: "session" });
    } catch (err) {
      capturado = err;
    }
    expect(capturado).toBeInstanceOf(ApiError);
    expect((capturado as ApiError).message.length).toBeGreaterThan(0);
  });
});

describe("reasonToNotForward — the origin ruler", () => {
  it("media only in Storage, without URL and without text, there is NO impediment", () => {
    const reason = motivoParaNaoEncaminhar({
      ...originValidates({ body: null, media_url: null }),
      media_storage_path: `${ORG}/${ORIGIN_CONV}/foto.jpg`,
    });
    expect(reason).toBeNull();
  });

  it("plain text has no impediment", () => {
    expect(motivoParaNaoEncaminhar(originValidates())).toBeNull();
  });

  it("without text and without any media: sem_conteudo", () => {
    const reason = motivoParaNaoEncaminhar(
      originValidates({ body: null, media_url: null, media_storage_path: null }),
    );
    expect(reason).toBe("sem_conteudo");
  });
});
