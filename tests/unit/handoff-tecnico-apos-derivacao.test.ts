import { beforeEach, describe, expect, it, vi } from "vitest";

const { devolverMock: returnMock, rpcMock, updateConversasMock: updateConversationsMock, updateMensagemMock: updateMessageMock } = vi.hoisted(() => ({
  devolverMock: vi.fn(),
  rpcMock: vi.fn(),
  updateConversasMock: vi.fn(),
  updateMensagemMock: vi.fn(),
}));

const messageRow: Record<string, unknown> = {
  id: "msg1",
  organization_id: "org1",
  conversation_id: "conv1",
  type: "audio" as string,
  media_mime: "audio/ogg",
  media_storage_path: "org1/conv1/msg1.ogg" as string | null,
  media_derived_status: null as string | null,
  metadata: null as Record<string, unknown> | null,
};

const REASON_FALSE = "O cliente enviou áudios duas vezes seguidas e não há transcrição de texto disponível no sistema.";

let conversationRow: Record<string, unknown> = {};

let responsesHuman: { data: Array<{ id: string }> | null; error: { message: string } | null } = {
  data: [],
  error: null,
};
const filtersOfAnswerHuman: Array<[string, unknown]> = [];

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const row =
        table === "conversations"
          ? conversationRow
          : table === "ai_purpose_bindings"
            ? null
            : table === "agent_inbox_items"
              ? null
              : table === "ai_agent_versions"
                ? { id: "v1" }
                : messageRow;


      let questionByAnswerHuman = false;
      const update =
        table === "conversations"
          ? updateConversationsMock
          : table === "messages"
            ? updateMessageMock
            : vi.fn();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const terminais: any = {
        maybeSingle: async () => ({ data: row, error: null }),
        single: async () => ({ data: row, error: null }),
        insert: async () => ({ error: null }),
        in: (column: string, values: unknown) => {
          if (column === "sent_via") questionByAnswerHuman = true;
          filtersOfAnswerHuman.push([`in:${column}`, values]);
          return chain;
        },
        gt: (column: string, value: unknown) => {
          filtersOfAnswerHuman.push([`gt:${column}`, value]);
          return chain;
        },
        update: (patch: Record<string, unknown>) => {
          update(patch);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const chain: any = new Proxy(
            {
              eq: () => chain,
              filter: () => chain,
              select: () => chain,
              then: (ok: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
                Promise.resolve({ data: [row], error: null }).then(ok, error),
            },
            { get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => chain) },
          );
          return chain;
        },
        then: (ok: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
          Promise.resolve(
            questionByAnswerHuman ? responsesHuman : { data: row ? [row] : [], error: null },
          ).then(ok, error),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = new Proxy(terminais, {
        get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => chain),
      });
      return chain;
    },
    storage: { from: () => ({ download: vi.fn(async () => ({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null })) }) },
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcMock(name, args);
      return Promise.resolve({ data: null, error: null });
    },
  }),
}));

vi.mock("@/lib/messaging/media/derive", () => ({
  deriveMediaText: vi.fn(async () => "Teste, teste, teste, teste. Tá me ouvindo aí?"),
}));

vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: vi.fn(async () => {
    const config: Record<string, unknown> = {
      provider: "openai",
      origemDaChave: "credencial_da_organizacao",
      defaultModel: "gpt-5",
      params: {},
      enabledModels: [],
      orcamento: { modo: "off", tetoCents: 0, efetivoEm: null, limiarPct: 80 },
      orcamentoIndisponivelPorque: null,
      baseUrl: null,
    };
    config["apiKey"] = ["chave", "de", "teste"].join("-");
    return config;
  }),
}));


vi.mock("@/lib/escalation/retomada", () => ({
  returnCustomerServiceToAgent: returnMock,
}));

import { deriveMessageMedia } from "@/workers/media-derive-worker";

function eventRow() {
  return {
    id: "ev1",
    organization_id: "org1",
    event_type: "media.derive_requested",
    entity_kind: "message",
    entity_id: "msg1",
    payload: { message_id: "msg1" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}


function conversationInHandoff(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "conv1",
    organization_id: "org1",
    contact_id: "cont1",
    channel_session_id: "sess1",
    status: "pending",
    bot_silenced_until: "infinity",
    last_handoff_at: "2026-10-03T21:05:58.000Z",
    last_handoff_reason: REASON_FALSE,
    assigned_to_user_id: null,
    assignee_kind: null,
    metadata: {},
    ...over,
  };
}


function brand(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    handoff_tecnico: {
      causa: "derivacao_ausente",
      message_id: "msg1",
      motivo_gravado: REASON_FALSE,
      marcado_em: "2026-10-03T21:05:58.000Z",
      ...over,
    },
  };
}

function dispatchesEmitidos(): Array<Record<string, unknown>> {
  return rpcMock.mock.calls
    .filter(([name]) => name === "emit_event")
    .map(([, args]) => args as Record<string, unknown>)
    .filter((args) => args.p_event_type === "ai_agent.dispatch_requested");
}

describe("the derivation that concludes after the handoff (#2210)", () => {
  beforeEach(() => {
    returnMock.mockReset().mockResolvedValue({
      ok: true,
      conversationId: "conv1",
      jaEstavaComOAgente: false,
      continuidade: { houveAtendimentoHumano: false, decisoes: [], notas: [] },
    });
    rpcMock.mockReset();
    updateConversationsMock.mockReset();
    updateMessageMock.mockReset();
    conversationRow = conversationInHandoff({ metadata: brand() });
    responsesHuman = { data: [], error: null };
    filtersOfAnswerHuman.length = 0;
    messageRow.media_derived_status = null;
    messageRow.type = "audio";
    messageRow.media_storage_path = "org1/conv1/msg1.ogg";
    messageRow.metadata = null;
  });

  it("returns the service and (re)queues the shift — the case measured in the issue", async () => {
    const r = await deriveMessageMedia(eventRow());

    expect(r.status).toBe("ok");
    expect(
      returnMock,
      "a conversa seguia silenciada até alguém clicar em 'Devolver ao automático'",
    ).toHaveBeenCalledTimes(1);
    expect(returnMock.mock.calls[0]![0]).toMatchObject({ organizationId: "org1" });
    expect(returnMock.mock.calls[0]![1]).toMatchObject({ conversationId: "conv1" });

    const dispatch = dispatchesEmitidos();
    expect(dispatch, "o turno tardio precisa ser (re)enfileirado, senão ninguém responde").toHaveLength(1);
    expect(dispatch[0]).toMatchObject({
      p_entity_kind: "message",
      p_entity_id: "msg1",
      p_organization_id: "org1",
      p_payload: expect.objectContaining({
        conversation_id: "conv1",
        contact_id: "cont1",
        channel_session_id: "sess1",
        inbound_message_id: "msg1",
      }),
    });
  });

  it("human took over the conversation: corrects the reason and DOES NOT take the conversation away from the person", async () => {
    conversationRow = conversationInHandoff({
      assigned_to_user_id: "user1",
      assignee_kind: "user",
      metadata: brand(),
    });

    const r = await deriveMessageMedia(eventRow());

    expect(r.status).toBe("ok");
    expect(returnMock, "roubar a conversa de quem já assumiu seria pior que o defeito").not.toHaveBeenCalled();
    expect(dispatchesEmitidos()).toHaveLength(0);

    expect(updateConversationsMock).toHaveBeenCalled();
    const patches = updateConversationsMock.mock.calls.map((call) => call[0] as Record<string, unknown>);
    const reason = patches.find((patch) => "last_handoff_reason" in patch);
    expect(reason, "o motivo segue afirmando algo que o banco desmentiu").toBeTruthy();
    expect(reason!.last_handoff_reason).not.toBe(REASON_FALSE);
    expect(String(reason!.last_handoff_reason)).toMatch(
      /the missing audio transcription arrived at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z — the handoff reason \(no text transcription available\) no longer applies/,
    );

    for (const patch of patches) {
      expect(patch).not.toHaveProperty("bot_silenced_until");
      expect(patch).not.toHaveProperty("force_human");
      expect(patch).not.toHaveProperty("last_handoff_at");
    }
  });

  it("attendant RESPONDED without clicking 'Assume': corrects the reason and DOES NOT return", async () => {
    responsesHuman = { data: [{ id: "out-celular" }], error: null };

    const r = await deriveMessageMedia(eventRow());

    expect(r.status).toBe("ok");
    expect(returnMock, "o agente voltaria a falar por cima de quem está conversando").not.toHaveBeenCalled();
    expect(dispatchesEmitidos()).toHaveLength(0);
    const patches = updateConversationsMock.mock.calls.map((call) => call[0] as Record<string, unknown>);
    const reason = patches.find((patch) => "last_handoff_reason" in patch);
    expect(reason, "o motivo segue afirmando algo que o banco desmentiu").toBeTruthy();
    expect(reason!.last_handoff_reason).not.toBe(REASON_FALSE);


    expect(filtersOfAnswerHuman).toContainEqual(["in:sent_via", ["user", "external_device"]]);
    expect(filtersOfAnswerHuman).toContainEqual(["gt:created_at", "2026-10-03T21:05:58.000Z"]);
  });

  it("I couldn't tell if anyone responded: failed, closed - no refunds", async () => {
    responsesHuman = { data: null, error: { message: "timeout" } };

    await deriveMessageMedia(eventRow());

    expect(returnMock).not.toHaveBeenCalled();
    expect(dispatchesEmitidos()).toHaveLength(0);
  });

  it("handoff by human decision (without the brand) remains permanent — control", async () => {


    conversationRow = conversationInHandoff({ last_handoff_reason: "requested_human", metadata: {} });

    await deriveMessageMedia(eventRow());

    expect(returnMock).not.toHaveBeenCalled();
    expect(updateConversationsMock).not.toHaveBeenCalled();
    expect(dispatchesEmitidos()).toHaveLength(0);
  });

  it("ANOTHER handoff mark (recorded reason differed) does not apply to this one — control", async () => {


    conversationRow = conversationInHandoff({
      last_handoff_reason: "requested_human",
      metadata: brand(),
    });

    await deriveMessageMedia(eventRow());

    expect(returnMock).not.toHaveBeenCalled();
    expect(updateConversationsMock).not.toHaveBeenCalled();
    expect(dispatchesEmitidos()).toHaveLength(0);
  });

  it("NON-formal silence (manual pause with deadline) is not returned — control", async () => {
    conversationRow = conversationInHandoff({
      bot_silenced_until: "2026-10-04T21:05:58.000Z",
      metadata: brand(),
    });

    await deriveMessageMedia(eventRow());

    expect(returnMock).not.toHaveBeenCalled();
    expect(updateConversationsMock).not.toHaveBeenCalled();
    expect(dispatchesEmitidos()).toHaveLength(0);
  });
});
