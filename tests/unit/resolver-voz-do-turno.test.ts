import { describe, expect, it, vi, beforeEach } from "vitest";

const { resolveOrgLlmConfigMock, aplicarOrcamentoMock: applyBudgetMock, chaveDaTelaMock: keyOfScreenMock } = vi.hoisted(() => ({
  resolveOrgLlmConfigMock: vi.fn(),
  aplicarOrcamentoMock: vi.fn(),
  chaveDaTelaMock: vi.fn(),
}));

vi.mock("@/lib/instalacao/comportamento", () => ({ chaveDeOrcamentoDaInstalacao: keyOfScreenMock }));

vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: resolveOrgLlmConfigMock,
}));

vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => ({
  aplicarOrcamento: applyBudgetMock,
  LlmBudgetExceededError: class LlmBudgetExceededError extends Error {
    constructor() {
      super("llm_budget_exceeded");
      this.name = "LlmBudgetExceededError";
    }
  },
}));

import { resolverVozDoTurno } from "@/lib/agent-engine/agent/voz-do-turno";
import { textosDoClienteNoHistorico, type MensagemDoHistorico } from "@/lib/agent-engine/agent/pedido-de-audio";
import { LlmBudgetExceededError } from "@/lib/agent-engine/edge/llm/run-model-call";

function pool(settings: Record<string, unknown> | null = { voz: { voice_id: "v1" } }) {
  return { query: vi.fn(async () => ({ rows: [{ settings }] })) } as never;
}

const base = { pool: pool(), tenantId: "org1", cfg: {}, voiceNote: "server-convert" as const };

beforeEach(() => {
  resolveOrgLlmConfigMock.mockReset();
  applyBudgetMock.mockReset();

  applyBudgetMock.mockResolvedValue(undefined);

  keyOfScreenMock.mockReset();
  keyOfScreenMock.mockImplementation((floor: string) => floor);
});

describe("resolverVozDoTurno", () => {
  it("voz_enabled=false: never speaks or consults the bank", async () => {
    const db = pool();
    const r = await resolverVozDoTurno({
      ...base,
      pool: db,
      vozEnabled: false,
      vozQuando: "sempre",
      inboundType: "audio",
    });
    expect(r).toBeNull();
    expect((db as { query: ReturnType<typeof vi.fn> }).query).not.toHaveBeenCalled();
  });

  it("channel that only accepts opus (the official one): FALA, and asks for the synthesis in ogg/opus — the mp3 would arrive as an attachment", async () => {
    resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk_elevenlabs" });
    const r = await resolverVozDoTurno({
      ...base,
      voiceNote: "opus-only",
      vozEnabled: true,
      vozQuando: "sempre",
      inboundType: "audio",
    });
    expect(r).toMatchObject({ apiKey: "sk_elevenlabs", voiceId: "v1", formato: "ogg_opus" });
  });

  it("channel that does not deliver voice notes (Instagram/Facebook): text, without reading the voice, without budget, without synthesis", async () => {
    const db = pool();
    const r = await resolverVozDoTurno({
      ...base,
      pool: db,
      voiceNote: "none",
      vozEnabled: true,
      vozQuando: "sempre",
      inboundType: "audio",
    });
    expect(r).toBeNull();
    expect((db as { query: ReturnType<typeof vi.fn> }).query).not.toHaveBeenCalled();
    expect(resolveOrgLlmConfigMock).not.toHaveBeenCalled();
    expect(applyBudgetMock).not.toHaveBeenCalled();
  });

  it("channel that converts (the paired one) remains in mp3", async () => {
    resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk_elevenlabs" });
    const r = await resolverVozDoTurno({ ...base, vozEnabled: true, vozQuando: "sempre", inboundType: "audio" });
    expect(r).toMatchObject({ formato: "mp3" });
  });

  it("id that is not in any catalog: the shift uses what is saved, without 'correcting' (#4260)", async () => {
    resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "chave-de-teste" });
    const r = await resolverVozDoTurno({
      ...base,
      pool: pool({ voz: { voice_id: "vozPropriaDoCliente123" } }),
      vozEnabled: true,
      vozQuando: "sempre",
      inboundType: "text",
    });
    expect(r).toMatchObject({ voiceId: "vozPropriaDoCliente123" });
  });

  it("VoiceWhen='never': does not speak even with Voice_enabled=true", async () => {
    const r = await resolverVozDoTurno({
      ...base,
      pool: pool(),
      vozEnabled: true,
      vozQuando: "nunca",
      inboundType: "audio",
    });
    expect(r).toBeNull();
  });

  it("VoiceWhen='mirror' and the customer sent a TEXT: does not speak", async () => {
    const r = await resolverVozDoTurno({
      ...base,
      pool: pool(),
      vozEnabled: true,
      vozQuando: "espelhar",
      inboundType: "text",
    });
    expect(r).toBeNull();
  });

  it("VoiceWhen='mirror' and the client sent AUDIO: solves the voice", async () => {
    resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk_elevenlabs" });
    const r = await resolverVozDoTurno({
      ...base,
      pool: pool({ voz: { voice_id: "v1", model_id: "eleven_turbo_v2" } }),
      vozEnabled: true,
      vozQuando: "espelhar",
      inboundType: "audio",
    });
    expect(r).toEqual({ apiKey: "sk_elevenlabs", voiceId: "v1", modelId: "eleven_turbo_v2", formato: "mp3" });
    expect(resolveOrgLlmConfigMock).toHaveBeenCalledWith(
      expect.anything(),
      {},
      "org1",
      { provider: "elevenlabs" },
    );
    expect(applyBudgetMock).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org1",
        purpose: "sintese_de_voz",
        provider: "elevenlabs",
        model: "eleven_turbo_v2",
      }),
    );
  });

  it("vozWhen='always' without any inbound message (e.g.: proactive follow-up): still speaks", async () => {
    resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
    const r = await resolverVozDoTurno({
      ...base,
      pool: pool(),
      vozEnabled: true,
      vozQuando: "sempre",
      inboundType: null,
    });
    expect(r).not.toBeNull();
  });

  it("without voice_id configured (Phase 7 does not exist yet): speech to text, does not crash", async () => {
    const r = await resolverVozDoTurno({
      ...base,
      pool: pool({}),
      vozEnabled: true,
      vozQuando: "sempre",
      inboundType: null,
    });
    expect(r).toBeNull();
    expect(resolveOrgLlmConfigMock).not.toHaveBeenCalled();
  });

  it("without registered ElevenLabs credential: speaks in text, does not launch", async () => {
    resolveOrgLlmConfigMock.mockRejectedValue(new Error("llm_not_configured"));
    const r = await resolverVozDoTurno({
      ...base,
      pool: pool(),
      vozEnabled: true,
      vozQuando: "sempre",
      inboundType: null,
    });
    expect(r).toBeNull();
  });

  it("network failure when resolving credential: speaks to text, does not launch", async () => {
    resolveOrgLlmConfigMock.mockRejectedValue(new TypeError("fetch failed"));
    const r = await resolverVozDoTurno({
      ...base,
      pool: pool(),
      vozEnabled: true,
      vozQuando: "sempre",
      inboundType: null,
    });
    expect(r).toBeNull();
  });

  describe("budget gate", () => {
    it("budget exhausted: speaks in text, does not launch — the critical warning has already opened inside the gate", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      applyBudgetMock.mockRejectedValue(new LlmBudgetExceededError());

      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "sempre",
        inboundType: null,
      });

      expect(r).toBeNull();
    });

    it("enforcement key comes from cfg.budgetEnforcement, not hardcoded", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      await resolverVozDoTurno({
        ...base,
        cfg: { budgetEnforcement: "avisar" },
        pool: pool(),
        vozEnabled: true,
        vozQuando: "sempre",
        inboundType: null,
      });
      expect(applyBudgetMock).toHaveBeenCalledWith(
        expect.objectContaining({ chave: "avisar" }),
      );
    });

    it("the admin screen switch beats the env, like in chat", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      keyOfScreenMock.mockReturnValue("off");
      await resolverVozDoTurno({
        ...base,
        cfg: { budgetEnforcement: "on" },
        pool: pool(),
        vozEnabled: true,
        vozQuando: "sempre",
        inboundType: null,
      });
      expect(keyOfScreenMock).toHaveBeenCalledWith("on");
      expect(applyBudgetMock).toHaveBeenCalledWith(expect.objectContaining({ chave: "off" }));
    });

    it("without cfg.budgetEnforcement, uses 'on' — the kill switch only LOOSES, never forces it off by default", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      await resolverVozDoTurno({
        ...base,
        cfg: {},
        pool: pool(),
        vozEnabled: true,
        vozQuando: "sempre",
        inboundType: null,
      });
      expect(applyBudgetMock).toHaveBeenCalledWith(expect.objectContaining({ chave: "on" }));
    });

    it("budget error that is NOT LlmBudgetExceededError still appears in text (defense against unexpected error)", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      applyBudgetMock.mockRejectedValue(new Error("boom"));
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "sempre",
        inboundType: null,
      });
      expect(r).toBeNull();
    });
  });

  describe("VoiceWhen='when_asking' (#4345)", () => {
    it("customer WROTE asking for audio: speech", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "quando_pede",
        inboundType: "text",
        inboundText: "não consigo ler, me manda áudio",
      });
      expect(r).toMatchObject({ voiceId: "v1" });
    });

    it("client advised that he CANNOT READ, without explicitly asking: say", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "quando_pede",
        inboundType: "text",
        inboundText: "não consigo ler as mensagens",
      });
      expect(r).toMatchObject({ voiceId: "v1" });
    });

    it("customer sent AUDIO: continues talking (the mode adds mirror + request)", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "quando_pede",
        inboundType: "audio",
        inboundText: null,
      });
      expect(r).toMatchObject({ voiceId: "v1" });
    });

    it("customer wrote without asking for anything: TEXT", async () => {
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "quando_pede",
        inboundType: "text",
        inboundText: "qual o horário de funcionamento?",
      });
      expect(r).toBeNull();
    });

    it("client asked to continue in the text: TEXT, even with 'audio' in the sentence", async () => {
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "quando_pede",
        inboundType: "text",
        inboundText: "não consigo ler o boleto, pode escrever",
      });
      expect(r).toBeNull();
    });

    it("customer SENT AUDIO saying he prefers text: TEXT — the order beats the mirror", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "quando_pede",
        inboundType: "audio",
        inboundText: "prefiro texto, por favor",
      });
      expect(r).toBeNull();
    });
  });

  describe("VoiceWhen='when_pede': the conversation, not the message (#4345)", () => {
    function conversation(messages: MensagemDoHistorico[], current: string): string[] {
      return textosDoClienteNoHistorico(messages, current);
    }

    it("audio request from two messages ago continues to be valid in the current shift", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      const texts = conversation(
        [
          { direction: "inbound", body: "oi, boa tarde" },
          { direction: "inbound", body: "não sei ler, manda áudio" },
          { direction: "outbound", body: "Claro! Te mando por áudio." },
          { direction: "inbound", body: "e quanto custa?" },
        ],
        "e quanto custa?",
      );
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "quando_pede",
        inboundType: "text",
        inboundTexts: texts,
      });
      expect(r).toMatchObject({ voiceId: "v1" });
    });

    it("'I prefer text' after the request returns to text", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      const texts = conversation(
        [
          { direction: "inbound", body: "não sei ler, manda áudio" },
          { direction: "outbound", body: "Te mando por áudio." },
          { direction: "inbound", body: "pensando bem, prefiro texto" },
        ],
        "pensando bem, prefiro texto",
      );
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "quando_pede",
        inboundType: "text",
        inboundTexts: texts,
      });
      expect(r).toBeNull();
    });
  });

  describe("positive control: never/mirror/always do not change", () => {
    it("'mirror' with written request continues TEXT (reading does not leak)", async () => {
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "espelhar",
        inboundType: "text",
        inboundText: "não consigo ler, me manda áudio",
      });
      expect(r).toBeNull();
    });

    it("'mirror' with audio of the customer continues speaking", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "espelhar",
        inboundType: "audio",
        inboundText: "prefiro texto",
      });
      expect(r).toMatchObject({ voiceId: "v1" });
    });

    it("'never' remains silent with written request AND with audio from the customer", async () => {
      const byWritten = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "nunca",
        inboundType: "text",
        inboundText: "não consigo ler, me manda áudio",
      });
      const withAudio = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "nunca",
        inboundType: "audio",
        inboundText: null,
      });
      expect(byWritten).toBeNull();
      expect(withAudio).toBeNull();
    });

    it("'always' keeps talking to text without request", async () => {
      resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "sk" });
      const r = await resolverVozDoTurno({
        ...base,
        pool: pool(),
        vozEnabled: true,
        vozQuando: "sempre",
        inboundType: "text",
        inboundText: "qual o horário de funcionamento?",
      });
      expect(r).toMatchObject({ voiceId: "v1" });
    });
  });
});
