import { describe, expect, it, vi, beforeEach } from "vitest";

const { sendMessageHandlerMock, resolverCaminhoDeVozMock: resolvePathOfVoiceMock, registrarCustoDeVozMock: recordCostOfVoiceMock } = vi.hoisted(() => ({
  sendMessageHandlerMock: vi.fn(),
  resolverCaminhoDeVozMock: vi.fn(),
  registrarCustoDeVozMock: vi.fn(),
}));

vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: sendMessageHandlerMock,
}));

vi.mock("@/lib/agent-engine/edge/crm/send-voice", () => ({
  resolverCaminhoDeVoz: resolvePathOfVoiceMock,
  registrarCustoDeVoz: recordCostOfVoiceMock,
  VozLedgerTerminalError: class VoiceLedgerTerminalError extends Error {
    constructor(
      public readonly kind: "already_sent" | "blocked",
      public readonly key: string,
      public readonly crmMessageId: string | null,
    ) {
      super(`síntese de voz recusada: a linha do ledger já está '${kind}'`);
      this.name = "VozLedgerTerminalError";
    }
  },
}));

import { sendTurnMessage, type SendMessageInput } from "@/lib/agent-engine/edge/crm/send-message";
import { VozLedgerTerminalError } from "@/lib/agent-engine/edge/crm/send-voice";

const BOUNDARY = {
  organization_id: "org1",
  contact_id: "contact1",
  conversation_id: "conv1",
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};

function dbWithJob(payload: Record<string, unknown> = {}, kind = "agent_turn") {
  return {
    query: vi.fn(async (text: string) => {
      if (text.includes("from job_queue")) {
        return { rows: [{ kind, payload: { service_boundary: BOUNDARY, ...payload } }], rowCount: 1 } as never;
      }
      if (text.includes("insert into send_ledger")) {
        return { rows: [{ id: "ledger-key-1" }], rowCount: 1 } as never;
      }
      if (text.includes("from messages")) {
        return { rows: [], rowCount: 0 } as never;
      }

      return {
        rows: [{ ...BOUNDARY, status: "open", demanda_fechada_em: null }],
        rowCount: 1,
      } as never;
    }),
  };
}

const cfg = { supabase: {} as never };

const baseInput: SendMessageInput = {
  tenantId: "org1",
  leadId: "contact1",
  jobId: "job1",
  seq: 1,
  conversationId: "conv1",
  body: "texto falado já limpo",
};

beforeEach(() => {
  sendMessageHandlerMock.mockReset();
  resolvePathOfVoiceMock.mockReset();
  recordCostOfVoiceMock.mockReset();
});

describe("sendTurnMessage — voice (Phase 6a)", () => {
  it("no input.voice: text behavior, resolveVoicePath is never called", async () => {
    sendMessageHandlerMock.mockResolvedValue({ id: "msg1", status: "sent" });
    const db = dbWithJob();
    await sendTurnMessage(db, cfg, baseInput).catch(() => {});
    expect(resolvePathOfVoiceMock).not.toHaveBeenCalled();
  });

  it("with input.voz resolved: payload is type:'audio' with the path, and aiVoiceDerivedText loads the original", async () => {
    resolvePathOfVoiceMock.mockResolvedValue({
      mediaStoragePath: "org1/conv1/voz-agente-job1-1.mp3",
      mimeType: "audio/mpeg",
      caracteres: 20,
      sintetizouAgora: true,
    });
    sendMessageHandlerMock.mockResolvedValue({ id: "msg1", status: "sent" });
    const db = dbWithJob();
    const upload = vi.fn(async () => "org1/conv1/voz-agente-job1-1.mp3");

    await sendTurnMessage(db, cfg, {
      ...baseInput,
      voz: { textoOriginal: "Texto original 🎉", apiKey: "sk", voiceId: "v1", upload },
    });

    expect(resolvePathOfVoiceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        identidade: { tenantId: "org1", leadId: "contact1", jobId: "job1", seq: 1 },
        textoFalado: "texto falado já limpo",
        voz: { apiKey: "sk", voiceId: "v1", modelId: undefined },
        upload,
      }),
    );
    expect(sendMessageHandlerMock).toHaveBeenCalledTimes(1);
    const [, ctx, payload] = sendMessageHandlerMock.mock.calls[0]!;
    expect(payload.type).toBe("audio");
    expect(payload.media_storage_path).toBe("org1/conv1/voz-agente-job1-1.mp3");
    expect(payload.media_mime).toBe("audio/mpeg");
    expect(ctx.aiVoiceDerivedText).toBe("Texto original 🎉");

    expect(recordCostOfVoiceMock).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org1", jobId: "job1", caracteres: 20 }),
    );
  });

  it("official channel: the ogg_opus format arrives in the synthesis, and the message comes out as audio with the opus tag", async () => {
    resolvePathOfVoiceMock.mockResolvedValue({
      mediaStoragePath: "org1/conv1/voz-agente-job1-1.ogg",
      mimeType: "audio/ogg;codecs=opus",
      caracteres: 20,
      sintetizouAgora: true,
    });
    sendMessageHandlerMock.mockResolvedValue({ id: "msg1", status: "sent" });
    const upload = vi.fn(async () => "org1/conv1/voz-agente-job1-1.ogg");

    await sendTurnMessage(dbWithJob(), cfg, {
      ...baseInput,
      voz: { textoOriginal: "Hola", apiKey: "sk", voiceId: "v1", formato: "ogg_opus", upload },
    });

    expect(resolvePathOfVoiceMock).toHaveBeenCalledWith(
      expect.objectContaining({ voz: { apiKey: "sk", voiceId: "v1", modelId: undefined, formato: "ogg_opus" } }),
    );
    const [, , payload] = sendMessageHandlerMock.mock.calls[0]!;


    expect(payload.type).toBe("audio");
    expect(payload.media_mime).toBe("audio/ogg;codecs=opus");
  });

  it("retry that REUSED the path (synthesizedNow:false): DOES NOT record cost again", async () => {
    resolvePathOfVoiceMock.mockResolvedValue({
      mediaStoragePath: "org1/conv1/voz-agente-job1-1.mp3",
      mimeType: "audio/mpeg",
      caracteres: 20,
      sintetizouAgora: false,
    });
    sendMessageHandlerMock.mockResolvedValue({ id: "msg1", status: "sent" });
    const db = dbWithJob();
    await sendTurnMessage(db, cfg, {
      ...baseInput,
      voz: { textoOriginal: "x", apiKey: "sk", voiceId: "v1", upload: vi.fn() },
    });
    expect(recordCostOfVoiceMock).not.toHaveBeenCalled();
  });

  it("synthesis refused by already_sent outcome: NEVER calls sendMessageHandler", async () => {
    resolvePathOfVoiceMock.mockRejectedValue(
      new VozLedgerTerminalError("already_sent", "ledger-1", "msg-antiga"),
    );
    const db = dbWithJob();
    const r = await sendTurnMessage(db, cfg, {
      ...baseInput,
      voz: { textoOriginal: "x", apiKey: "sk", voiceId: "v1", upload: vi.fn() },
    });
    expect(r).toEqual({ kind: "already_sent", idempotencyKey: "ledger-1", crmMessageId: "msg-antiga" });
    expect(sendMessageHandlerMock).not.toHaveBeenCalled();
  });

  it("synthesis refused by blocked outcome (opt-out): NEVER calls sendMessageHandler", async () => {
    resolvePathOfVoiceMock.mockRejectedValue(
      new VozLedgerTerminalError("blocked", "ledger-1", null),
    );
    const db = dbWithJob();
    const r = await sendTurnMessage(db, cfg, {
      ...baseInput,
      voz: { textoOriginal: "x", apiKey: "sk", voiceId: "v1", upload: vi.fn() },
    });
    expect(r).toEqual({ kind: "blocked", idempotencyKey: "ledger-1" });
    expect(sendMessageHandlerMock).not.toHaveBeenCalled();
  });

  it("synthesis error that is NOT terminal (e.g.: ElevenLabs down) DOES NOT cancel the shift — drops to text", async () => {
    resolvePathOfVoiceMock.mockRejectedValue(new Error("synthesis_503"));
    sendMessageHandlerMock.mockResolvedValue({ id: "msg1", status: "sent" });
    const db = dbWithJob();

    await sendTurnMessage(db, cfg, {
      ...baseInput,
      voz: { textoOriginal: "x", apiKey: "sk", voiceId: "v1", upload: vi.fn() },
    });

    expect(sendMessageHandlerMock).toHaveBeenCalledTimes(1);
    const [, , payload] = sendMessageHandlerMock.mock.calls[0]!;


    expect(payload.type).toBe("text");
    expect(payload.body).toBe("texto falado já limpo");
    expect(payload.media_storage_path).toBeUndefined();
    expect(recordCostOfVoiceMock).not.toHaveBeenCalled();
  });
});
