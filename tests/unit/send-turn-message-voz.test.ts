import { describe, expect, it, vi, beforeEach } from "vitest";

const { sendMessageHandlerMock, resolverCaminhoDeVozMock, registrarCustoDeVozMock } = vi.hoisted(() => ({
  sendMessageHandlerMock: vi.fn(),
  resolverCaminhoDeVozMock: vi.fn(),
  registrarCustoDeVozMock: vi.fn(),
}));

vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: sendMessageHandlerMock,
}));

vi.mock("@/lib/agent-engine/edge/crm/send-voice", () => ({
  resolverCaminhoDeVoz: resolverCaminhoDeVozMock,
  registrarCustoDeVoz: registrarCustoDeVozMock,
  VozLedgerTerminalError: class VozLedgerTerminalError extends Error {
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

const FRONTEIRA = {
  organization_id: "org1",
  contact_id: "contact1",
  conversation_id: "conv1",
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};

function dbComJob(payload: Record<string, unknown> = {}, kind = "agent_turn") {
  return {
    query: vi.fn(async (text: string) => {
      if (text.includes("from job_queue")) {
        return { rows: [{ kind, payload: { service_boundary: FRONTEIRA, ...payload } }], rowCount: 1 } as never;
      }
      if (text.includes("insert into send_ledger")) {
        return { rows: [{ id: "ledger-key-1" }], rowCount: 1 } as never;
      }
      if (text.includes("from messages")) {
        return { rows: [], rowCount: 0 } as never;
      }
      // A única outra query deste caminho é a leitura da fronteira atual.
      return {
        rows: [{ ...FRONTEIRA, status: "open", demanda_fechada_em: null }],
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
  resolverCaminhoDeVozMock.mockReset();
  registrarCustoDeVozMock.mockReset();
});

describe("sendTurnMessage — voz (Fase 6a)", () => {
  it("sem input.voz: comportamento de texto, resolverCaminhoDeVoz nunca é chamado", async () => {
    sendMessageHandlerMock.mockResolvedValue({ id: "msg1", status: "sent" });
    const db = dbComJob();
    await sendTurnMessage(db, cfg, baseInput).catch(() => {});
    expect(resolverCaminhoDeVozMock).not.toHaveBeenCalled();
  });

  it("com input.voz resolvido: payload é type:'audio' com o path, e aiVoiceDerivedText carrega o original", async () => {
    resolverCaminhoDeVozMock.mockResolvedValue({
      mediaStoragePath: "org1/conv1/voz-agente-job1-1.mp3",
      mimeType: "audio/mpeg",
      caracteres: 20,
      sintetizouAgora: true,
    });
    sendMessageHandlerMock.mockResolvedValue({ id: "msg1", status: "sent" });
    const db = dbComJob();
    const upload = vi.fn(async () => "org1/conv1/voz-agente-job1-1.mp3");

    await sendTurnMessage(db, cfg, {
      ...baseInput,
      voz: { textoOriginal: "Texto original 🎉", apiKey: "sk", voiceId: "v1", upload },
    });

    expect(resolverCaminhoDeVozMock).toHaveBeenCalledWith(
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

    expect(registrarCustoDeVozMock).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org1", jobId: "job1", caracteres: 20 }),
    );
  });

  it("canal oficial: o formato ogg_opus chega à síntese, e a mensagem sai como áudio com a etiqueta do opus", async () => {
    resolverCaminhoDeVozMock.mockResolvedValue({
      mediaStoragePath: "org1/conv1/voz-agente-job1-1.ogg",
      mimeType: "audio/ogg;codecs=opus",
      caracteres: 20,
      sintetizouAgora: true,
    });
    sendMessageHandlerMock.mockResolvedValue({ id: "msg1", status: "sent" });
    const upload = vi.fn(async () => "org1/conv1/voz-agente-job1-1.ogg");

    await sendTurnMessage(dbComJob(), cfg, {
      ...baseInput,
      voz: { textoOriginal: "Hola", apiKey: "sk", voiceId: "v1", formato: "ogg_opus", upload },
    });

    expect(resolverCaminhoDeVozMock).toHaveBeenCalledWith(
      expect.objectContaining({ voz: { apiKey: "sk", voiceId: "v1", modelId: undefined, formato: "ogg_opus" } }),
    );
    const [, , payload] = sendMessageHandlerMock.mock.calls[0]!;
    // `type: "audio"` é o que os adapters do canal oficial transformam em nota
    // de voz (`voiceNote: true` / `voice: true`).
    expect(payload.type).toBe("audio");
    expect(payload.media_mime).toBe("audio/ogg;codecs=opus");
  });

  it("retry que REUSOU o path (sintetizouAgora:false): NÃO registra custo de novo", async () => {
    resolverCaminhoDeVozMock.mockResolvedValue({
      mediaStoragePath: "org1/conv1/voz-agente-job1-1.mp3",
      mimeType: "audio/mpeg",
      caracteres: 20,
      sintetizouAgora: false,
    });
    sendMessageHandlerMock.mockResolvedValue({ id: "msg1", status: "sent" });
    const db = dbComJob();
    await sendTurnMessage(db, cfg, {
      ...baseInput,
      voz: { textoOriginal: "x", apiKey: "sk", voiceId: "v1", upload: vi.fn() },
    });
    expect(registrarCustoDeVozMock).not.toHaveBeenCalled();
  });

  it("síntese recusada por desfecho already_sent: NUNCA chama sendMessageHandler", async () => {
    resolverCaminhoDeVozMock.mockRejectedValue(
      new VozLedgerTerminalError("already_sent", "ledger-1", "msg-antiga"),
    );
    const db = dbComJob();
    const r = await sendTurnMessage(db, cfg, {
      ...baseInput,
      voz: { textoOriginal: "x", apiKey: "sk", voiceId: "v1", upload: vi.fn() },
    });
    expect(r).toEqual({ kind: "already_sent", idempotencyKey: "ledger-1", crmMessageId: "msg-antiga" });
    expect(sendMessageHandlerMock).not.toHaveBeenCalled();
  });

  it("síntese recusada por desfecho blocked (opt-out): NUNCA chama sendMessageHandler", async () => {
    resolverCaminhoDeVozMock.mockRejectedValue(
      new VozLedgerTerminalError("blocked", "ledger-1", null),
    );
    const db = dbComJob();
    const r = await sendTurnMessage(db, cfg, {
      ...baseInput,
      voz: { textoOriginal: "x", apiKey: "sk", voiceId: "v1", upload: vi.fn() },
    });
    expect(r).toEqual({ kind: "blocked", idempotencyKey: "ledger-1" });
    expect(sendMessageHandlerMock).not.toHaveBeenCalled();
  });

  it("erro de síntese que NÃO é terminal (ex.: ElevenLabs fora do ar) NÃO derruba o turno — cai pra texto", async () => {
    resolverCaminhoDeVozMock.mockRejectedValue(new Error("synthesis_503"));
    sendMessageHandlerMock.mockResolvedValue({ id: "msg1", status: "sent" });
    const db = dbComJob();

    await sendTurnMessage(db, cfg, {
      ...baseInput,
      voz: { textoOriginal: "x", apiKey: "sk", voiceId: "v1", upload: vi.fn() },
    });

    expect(sendMessageHandlerMock).toHaveBeenCalledTimes(1);
    const [, , payload] = sendMessageHandlerMock.mock.calls[0]!;
    // Sem `vozResolvida`, o caminho é EXATAMENTE o de texto normal — o corpo
    // que sai é `input.body` (o texto falado, já limpo), não media_storage_path.
    expect(payload.type).toBe("text");
    expect(payload.body).toBe("texto falado já limpo");
    expect(payload.media_storage_path).toBeUndefined();
    expect(registrarCustoDeVozMock).not.toHaveBeenCalled();
  });
});
