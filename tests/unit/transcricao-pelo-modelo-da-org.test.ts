import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Ai from "ai";



const mocks = vi.hoisted(() => ({
  downloadMock: vi.fn(),
  updateEqMock: vi.fn(),
  inboxInsertMock: vi.fn(),
  generateTextMock: vi.fn(),
  extractPdfMock: vi.fn(),
  fetchMock: vi.fn(),
  resolveMock: vi.fn(),
}));
const {
  downloadMock,
  updateEqMock,
  inboxInsertMock,
  generateTextMock,
  extractPdfMock,
  fetchMock,
  resolveMock,
} = mocks;

vi.hoisted(() => {


  process.env.OPENAI_API_KEY = "";
  process.env.TRANSCRIPTION_API_KEY = "";
  process.env.TRANSCRIPTION_BASE_URL = "";
  process.env.TRANSCRIPTION_LANGUAGES = "";
});


const messageRow: Record<string, unknown> = {
  id: "msg1",
  organization_id: "org1",
  type: "audio" as string,
  media_mime: "audio/ogg" as string | null,
  media_storage_path: "org1/conv1/msg1.ogg" as string | null,
  media_derived_status: null as string | null,
  metadata: {} as Record<string, unknown> | null,
};


let bindingOfView: Record<string, unknown> | null = null;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const rowLocal =
        table === "ai_purpose_bindings"
          ? bindingOfView
          : table === "agent_inbox_items" || table === "ai_models"
            ? null
            : table === "ai_agent_versions"
              ? { id: "v1" }
              : messageRow;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const terminais: any = {
        maybeSingle: async () => ({ data: rowLocal, error: null }),
        single: async () => ({ data: rowLocal, error: null }),
        insert: async (row: Record<string, unknown>) => {
          if (table === "agent_inbox_items") inboxInsertMock(row);
          return { error: null };
        },
        update: (patch: Record<string, unknown>) => {
          updateEqMock(patch);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const chain: any = new Proxy(
            {
              eq: () => chain,
              neq: () => chain,
              filter: () => chain,
              select: () => chain,
              then: (onFulfilled: (v: unknown) => void, onRejected?: (e: unknown) => void) => {
                const p = Promise.resolve({ data: [messageRow], error: null });
                return p.then(onFulfilled, onRejected);
              },
            },
            { get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => chain) },
          );
          return chain;
        },
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: rowLocal ? [rowLocal] : [], error: null }).then(resolve),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = new Proxy(terminais, {
        get: (target, prop) =>
          prop in target ? target[prop as keyof typeof target] : () => chain,
      });
      return chain;
    },
    storage: { from: () => ({ download: downloadMock }) },
  }),
}));



vi.mock("@/lib/ai/rag/extractors/pdf", () => ({
  extractPdfText: (...args: unknown[]) => extractPdfMock(...args),
}));



vi.mock("ai", async (importOriginal) => {
  const original = await importOriginal<typeof Ai>();
  return { ...original, generateText: (...args: unknown[]) => generateTextMock(...args) };
});

vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: (...args: unknown[]) => resolveMock(...args),
}));

import { deriveMessageMedia } from "@/workers/media-derive-worker";
import { TETO_DE_SAIDA_DA_TRANSCRICAO } from "@/lib/messaging/media/escada-de-transcricao";
import type { OrgLlmConfig } from "@/lib/agent-engine/edge/llm/credentials";

const KEY_GOOGLE = "chave-google-da-organizacao";
const KEY_OPENAI = "chave-openai-de-controle";
const KEY_ANTHROPIC = "chave-anthropic-de-controle";

function configResolved(over: Partial<OrgLlmConfig> = {}): OrgLlmConfig {
  return {
    provider: "google",
    apiKey: KEY_GOOGLE,
    origemDaChave: "credencial_da_organizacao",
    defaultModel: "gemini-3.5-flash",
    params: {},
    enabledModels: [],
    orcamento: { modo: "off", tetoCents: 0, efetivoEm: null, limiarPct: 80 },
    orcamentoIndisponivelPorque: null,
    baseUrl: null,
    ...over,
  };
}

function eventRow(attempts = 0) {
  return {
    id: "ev1",
    organization_id: "org1",
    event_type: "media.derive_requested",
    entity_kind: "message",
    entity_id: "msg1",
    payload: { message_id: "msg1" },
    metadata: {},
    consumed_by: [],
    attempts,
  };
}


const withoutKeyOpenAi = () =>
  resolveMock.mockImplementation(
    async (pool: unknown, cfg: unknown, org: unknown, override?: { provider?: string }) => {
      if (override?.provider === "openai") {
        throw new Error("Nenhuma credencial padrão encontrada para a organização");
      }
      return configResolved();
    },
  );


function answerTemplate(text: string) {
  return {
    text,
    usage: {
      inputTokens: 300,
      outputTokens: 12,
      inputTokenDetails: { noCacheTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
  };
}

describe("trancricao_de_audio — who listens to the audio (#2171)", () => {
  beforeEach(() => {
    downloadMock.mockReset().mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null });
    updateEqMock.mockReset();
    inboxInsertMock.mockReset();
    generateTextMock.mockReset().mockResolvedValue(answerTemplate("Quiero una cotización de 20 unidades"));
    extractPdfMock.mockReset().mockResolvedValue("NF: 120 Contrato: 9912492178");
    fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ text: "transcrito pelo whisper" }) });
    vi.stubGlobal("fetch", fetchMock);
    messageRow.type = "audio";
    messageRow.media_mime = "audio/ogg";
    messageRow.media_storage_path = "org1/conv1/msg1.ogg";
    messageRow.media_derived_status = null;
    messageRow.metadata = {};
    bindingOfView = null;
    withoutKeyOpenAi();
  });

  it("org conversation model that declares audio transcribes, without any OpenAI key", async () => {

    const r = await deriveMessageMedia(eventRow());

    expect(r.status, `detail=${r.detail}`).toBe("ok");



    expect(generateTextMock, "não transcreveu pelo modelo da organização").toHaveBeenCalledTimes(1);
    const call = generateTextMock.mock.calls[0]![0] as {
      model: { modelId?: string };
      messages: { content: Array<Record<string, unknown>> }[];
      maxOutputTokens?: number;
    };
    const content = call.messages[0]!.content;
    expect(content).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "file", mediaType: "audio/ogg" })]),
    );
    expect(String(call.model?.modelId ?? "")).toContain("gemini");
    expect(TETO_DE_SAIDA_DA_TRANSCRICAO).toBe(8192);
    expect(call.maxOutputTokens).toBe(TETO_DE_SAIDA_DA_TRANSCRICAO);

    expect(fetchMock).not.toHaveBeenCalled();

    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({
        media_derived_status: "ready",
        media_derived_text: "Quiero una cotización de 20 unidades",
      }),
    );
  });

  it("without ANYONE transcribing, records failed WITH reason — never null nor ready with empty text", async () => {
    resolveMock.mockImplementation(async (pLocal, c, _o, override) => {
      if (override?.provider === "openai") throw new Error("sem credencial openai nesta organização");
      return configResolved({ provider: "anthropic", defaultModel: "claude-sonnet-5" });
    });

    const r = await deriveMessageMedia(eventRow());

    expect(r.status, `detail=${r.detail}`).toBe("ok");
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({
        media_derived_status: "failed",
        media_derived_text: expect.stringContaining("media"),
      }),
    );
    const recorded = updateEqMock.mock.calls.at(-1)![0] as {
      metadata?: Record<string, unknown>;
    };
    expect(String(recorded.metadata?.media_derived_motivo ?? ""), "faltou o motivo do failed").toMatch(/\S/);
    expect(generateTextMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("transcription that comes back EMPTY becomes failed with reason (never `ready` without text)", async () => {
    generateTextMock.mockResolvedValue(answerTemplate("   "));

    const r = await deriveMessageMedia(eventRow());

    expect(r.status, `detail=${r.detail}`).toBe("ok");
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ media_derived_status: "failed" }),
    );
    const recorded = updateEqMock.mock.calls.at(-1)![0] as { metadata?: Record<string, unknown> };
    expect(String(recorded.metadata?.media_derived_motivo ?? "")).toMatch(/\S/);
  });

  describe("controls — nothing changes for those who already work", () => {
    it("organization WITHOUT audio capability remains in OpenAI-compatible standard", async () => {
      resolveMock.mockImplementation(
        async (pool: unknown, cfg: unknown, org: unknown, override?: { provider?: string }) =>
          override?.provider === "openai"
            ? configResolved({ provider: "openai", apiKey: KEY_OPENAI, defaultModel: "whisper-1" })
            : configResolved({ provider: "anthropic", apiKey: KEY_ANTHROPIC, defaultModel: "claude-sonnet-5" }),
      );

      const r = await deriveMessageMedia(eventRow());

      expect(r.status, `detail=${r.detail}`).toBe("ok");

      expect(generateTextMock).not.toHaveBeenCalled();


      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]! as [
        string,
        { method: string; headers: Record<string, string>; body: unknown },
      ];
      expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
      expect(init.method).toBe("POST");
      expect(init.body).toBeInstanceOf(FormData);
      expect(String(init.headers.Authorization)).toBe(`Bearer ${KEY_OPENAI}`);
      expect(updateEqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          media_derived_status: "ready",
          media_derived_text: "transcrito pelo whisper",
        }),
      );
    });

    it("org with Gemini which ALSO has an OpenAI key is still on whisper-1 — no one changes suppliers in an update", async () => {
      resolveMock.mockImplementation(
        async (pool: unknown, cfg: unknown, org: unknown, override?: { provider?: string }) =>
          override?.provider === "openai"
            ? configResolved({ provider: "openai", apiKey: KEY_OPENAI, defaultModel: "gpt-5" })
            : configResolved(),
      );

      const r = await deriveMessageMedia(eventRow());

      expect(r.status, `detail=${r.detail}`).toBe("ok");
      expect(generateTextMock, "o áudio foi para o Gemini, trocando o fornecedor").not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]! as [string, { headers: Record<string, string> }];
      expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
      expect(String(init.headers.Authorization)).toBe(`Bearer ${KEY_OPENAI}`);
      expect(updateEqMock).toHaveBeenCalledWith(
        expect.objectContaining({ media_derived_status: "ready", media_derived_text: "transcrito pelo whisper" }),
      );
    });

    it("the document/PDF path remains intact", async () => {
      messageRow.type = "document";
      messageRow.media_mime = "application/pdf";

      const r = await deriveMessageMedia(eventRow());

      expect(r.status, `detail=${r.detail}`).toBe("ok");
      expect(extractPdfMock).toHaveBeenCalledTimes(1);
      expect(generateTextMock).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(updateEqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          media_derived_status: "ready",
          media_derived_text: "NF: 120 Contrato: 9912492178",
        }),
      );
    });
  });
});
