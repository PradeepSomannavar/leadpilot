import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as ModuloDeTranscricao from "@/lib/messaging/media/transcription";

const downloadMock = vi.fn();
const llmCallsInsertMock = vi.fn();
const factoryMock = vi.fn(() => "modelo-de-mentira");
const transcribeDoSvcMock = vi.fn(async () => "transcrição de mentira");
const transcribeMedindoDoSvcMock = vi.fn(async () => ({
  texto: "transcrição de mentira", uso: null, custoCents: 0.0508,
}));
const updatesOfMessage = vi.fn();

const dns = vi.hoisted(() => ({ resposta: [] as Array<{ address: string; family: number }> }));
vi.mock("node:dns/promises", () => {
  const lookup = vi.fn(async () => dns.resposta);
  return { lookup, default: { lookup } };
});

const BINDING = {
  provider: "anthropic",
  model_id: "claude-haiku-4-5",
  credential_id: "cred-1",
  base_url: null as string | null,
};
let bindingOfTime: typeof BINDING | null = BINDING;

let rowOfMessage = {
  id: "msg1",
  organization_id: "org1",
  type: "image" as string,
  media_mime: "image/jpeg",
  media_storage_path: "org1/conv1/msg1.jpg",
  media_derived_status: null as string | null,
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const rowLocal =
        table === "ai_purpose_bindings" ? bindingOfTime : table === "agent_inbox_items" ? null : rowOfMessage;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const terminais: any = {
        maybeSingle: async () => ({ data: rowLocal, error: null }),
        insert: async (row: Record<string, unknown>) => {
          if (table === "llm_calls") llmCallsInsertMock(row);
          return { error: null };
        },
        update: (patch: Record<string, unknown>) => {
          if (table === "messages") updatesOfMessage(patch);
          return credential.limiteConhecido
            ? { eq: () => ({ eq: () => ({ filter: async () => {
                if (credential.rejeitaUpdate) throw new Error("rejeição sintética de UPDATE");
                return { error: credential.falhaUpdate ? { message: "falha sintética de UPDATE" } : null };
              } }) }) }
            : { eq: () => ({ eq: async () => ({ error: null }) }) };
        },
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = new Proxy(terminais, {
        get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => chain),
      });
      return chain;
    },
    storage: { from: () => ({ download: downloadMock }) },
  }),
}));

vi.mock("@/lib/messaging/media/derive", () => ({
  deriveMediaText: vi.fn(async () => "derivado de mentira"),
}));

const credential = vi.hoisted(() => ({
  origemDaChave: "credencial_da_organizacao" as "credencial_da_organizacao" | "chave_da_instalacao",
  conversaGoogle: null as string | null,
  conversaOpenRouter: false,

  medirNoDegrau2: false,
  limiteConhecido: false,
  falhaUpdate: false,
  rejeitaUpdate: false,
  params: {} as Record<string, unknown>,
}));
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: vi.fn(async (db: unknown, cfg: unknown, org: string, override?: { provider?: string }) => {
    if ((credential.conversaGoogle || credential.conversaOpenRouter) && override?.provider === "openai") throw new Error("sem credencial openai");
    return {
      provider: credential.conversaOpenRouter ? "openrouter" : credential.conversaGoogle ? "google" : "anthropic",
      apiKey: "chave-do-binding",
      origemDaChave: credential.origemDaChave,
      defaultModel: credential.conversaOpenRouter ? "mistralai/modelo-controle" : credential.conversaGoogle ?? "claude-haiku-4-5",
      params: credential.params,
      enabledModels: [],
      orcamento: { modo: "off", tetoCents: 0, efetivoEm: null, limiarPct: 80 },
      orcamentoIndisponivelPorque: null,
    };
  }),
}));

vi.mock("@/lib/agent-engine/edge/llm/providers", () => ({
  createDefaultRegistry: () => ({
    anthropic: factoryMock,
    openai: factoryMock,
    openrouter: factoryMock,
    google: factoryMock,
  }),


  OPENROUTER_ENDPOINT: "https://openrouter.ai/api/v1",
  cabecalhosDeAtribuicaoOpenRouter: () => undefined,
  fetchDoProvedor: () => globalThis.fetch,
}));



const catalog = vi.hoisted(() => ({
  custo: vi.fn(async (): Promise<number | null> => null),
}));
vi.mock("@/lib/agent-engine/edge/llm/pricing-do-catalogo", () => ({
  custoDoModeloForaDoMotor: catalog.custo,
}));

vi.mock("@/lib/logger", async (importOriginal) => {
  const real = await importOriginal<{ logger: Record<string, unknown> }>();
  return { ...real, logger: { ...real.logger, warn: vi.fn(), info: vi.fn(), error: vi.fn() } };
});

vi.mock("@/lib/ai/pontos/capacidade-em-vigor", () => ({
  visaoEmVigor: vi.fn(async () => ({ enxerga: true, sabemos: true })),
}));

vi.mock("ai", () => ({
  generateText: vi.fn(async () => ({
    text: "descrição de mentira",
    usage: {
      inputTokens: 1200,
      outputTokens: 40,
      inputTokenDetails: { noCacheTokens: 1200, cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
  })),
}));

vi.mock("@/lib/messaging/media/transcription", async (importOriginal) => ({
  ...(await importOriginal<typeof ModuloDeTranscricao>()),
  apiTranscriptionProvider: () => ({
    transcribe: transcribeDoSvcMock,
    ...(credential.conversaOpenRouter ? { transcribeMedindo: transcribeMedindoDoSvcMock } : {}),
    ...(credential.medirNoDegrau2
      ? { transcribeMedindo: async () => ({ texto: "transcrição de mentira", uso: null, custoCents: 0.3 }) }
      : {}),
  }),
}));

const transcriptionDoEnv = vi.hoisted(() => ({ apiKey: "", baseUrl: "" }));
vi.mock("@/lib/env", async (importOriginal) => {
  const real = await importOriginal<{ env: Env }>();
  return {
    env: {
      ...real.env,
      get TRANSCRIPTION_API_KEY() {
        return transcriptionDoEnv.apiKey;
      },
      get TRANSCRIPTION_BASE_URL() {
        return transcriptionDoEnv.baseUrl;
      },
      TRANSCRIPTION_MODEL: "",
      TRANSCRIPTION_LANGUAGES: "",
      IA_DESTINOS_INTERNOS_PERMITIDOS: "",
    },
  };
});

import { deriveMessageMedia } from "@/workers/media-derive-worker";
import { forgetInternalDestinations } from "@/lib/automation/destinos-internos-autorizados";
import { PONTO_TRANSCRICAO_DE_AUDIO, PONTO_VISAO_DE_IMAGEM } from "@/lib/ai/pontos/registro";
import { deriveMediaText, type DeriveDeps } from "@/lib/messaging/media/derive";
import type { Env } from "@/lib/env";
import { TranscriptionTooLargeError } from "@/lib/messaging/media/transcription";
import { logger } from "@/lib/logger";
import { TETO_DE_SAIDA_PADRAO } from "@/lib/agent-engine/edge/llm/run-model-call";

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

function depsOfCall(): DeriveDeps {
  const deps = vi.mocked(deriveMediaText).mock.calls[0]?.[3];
  if (!deps) throw new Error("deriveMediaText não recebeu deps: a derivação parou antes");
  return deps;
}

function withAudio(): void {
  rowOfMessage = { ...rowOfMessage, type: "audio", media_mime: "audio/ogg", media_storage_path: "org1/conv1/msg1.ogg" };
}

beforeEach(() => {
  vi.clearAllMocks();
  forgetInternalDestinations();
  dns.resposta = [{ address: "93.184.216.34", family: 4 }];
  credential.origemDaChave = "credencial_da_organizacao";
  credential.conversaGoogle = null;
  credential.conversaOpenRouter = false;
  credential.medirNoDegrau2 = false;
  credential.limiteConhecido = false;
  credential.falhaUpdate = false;
  credential.rejeitaUpdate = false;
  credential.params = {};
  bindingOfTime = BINDING;
  transcriptionDoEnv.apiKey = "";
  transcriptionDoEnv.baseUrl = "";
  rowOfMessage = {
    id: "msg1",
    organization_id: "org1",
    type: "image",
    media_mime: "image/jpeg",
    media_storage_path: "org1/conv1/msg1.jpg",
    media_derived_status: null,
  };
  downloadMock.mockResolvedValue({ data: { arrayBuffer: async () => new ArrayBuffer(8) }, error: null });
  catalog.custo.mockImplementation(async () => null);
});

describe("media worker: paid call writes to llm_calls", () => {
  it("view that left writes a line at the point of view, with tokens and price table cost", async () => {
    await deriveMessageMedia(eventRow());
    await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    expect(factoryMock).toHaveBeenCalled();
    expect(llmCallsInsertMock).toHaveBeenCalledTimes(1);
    const rowLocal = llmCallsInsertMock.mock.calls[0]![0] as Record<string, unknown>;
    expect(rowLocal).toMatchObject({
      organization_id: "org1",
      purpose: PONTO_VISAO_DE_IMAGEM,
      provider: "anthropic",
      model: "claude-haiku-4-5",
      input_tokens: 1200,
      output_tokens: 40,
      status: "ok",
    });

    expect(rowLocal.cost_cents).toBeCloseTo(((1200 * 1 + 40 * 5) / 1_000_000) * 100, 10);
    expect(typeof rowLocal.latency_ms).toBe("number");
  });

  it("vision comes with an output ceiling: without it, OpenRouter reserves the maximum of the model against the balance", async () => {
    const { generateText } = await import("ai");
    await deriveMessageMedia(eventRow());
    await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");
    const order = vi.mocked(generateText).mock.calls[0]?.[0] as { maxOutputTokens?: number } | undefined;
    expect(order?.maxOutputTokens).toBe(TETO_DE_SAIDA_PADRAO);
  });

  it("vision respects the ceiling that the organization has raised (reasoning model), as the agent's responses", async () => {
    const { generateText } = await import("ai");
    credential.params = { maxOutputTokens: 32000 };
    await deriveMessageMedia(eventRow());
    await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");
    const order = vi.mocked(generateText).mock.calls[0]?.[0] as { maxOutputTokens?: number } | undefined;
    expect(order?.maxOutputTokens).toBe(32000);
  });

  it("Wrongly shaped organization ceiling counts as absent: the vision comes out with the standard", async () => {
    const { generateText } = await import("ai");
    credential.params = { maxOutputTokens: "muito" };
    await deriveMessageMedia(eventRow());
    await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");
    const order = vi.mocked(generateText).mock.calls[0]?.[0] as { maxOutputTokens?: number } | undefined;
    expect(order?.maxOutputTokens).toBe(TETO_DE_SAIDA_PADRAO);
  });

  it("vision refused by internal destination does not write line", async () => {
    bindingOfTime = { ...BINDING, base_url: "http://169.254.169.254/v1" };

    await deriveMessageMedia(eventRow());
    await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    expect(factoryMock).not.toHaveBeenCalled();
    expect(llmCallsInsertMock).not.toHaveBeenCalled();
  });

  it("vision refused by company address with installation key does not record line", async () => {
    credential.origemDaChave = "chave_da_instalacao";
    bindingOfTime = { ...BINDING, base_url: "https://gateway.publico.exemplo/v1" };

    await deriveMessageMedia(eventRow());
    await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    expect(factoryMock).not.toHaveBeenCalled();
    expect(llmCallsInsertMock).not.toHaveBeenCalled();
  });

  it("transcription that came out records a line at the audio point, with unknown cost (null, never 0)", async () => {
    withAudio();

    await deriveMessageMedia(eventRow());
    await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

    expect(transcribeDoSvcMock).toHaveBeenCalled();
    expect(llmCallsInsertMock).toHaveBeenCalledTimes(1);
    expect(llmCallsInsertMock.mock.calls[0]![0]).toMatchObject({
      organization_id: "org1",
      purpose: PONTO_TRANSCRICAO_DE_AUDIO,
      provider: "openai",
      model: "whisper-1",
      input_tokens: 0,
      output_tokens: 0,
      cost_cents: null,
      status: "ok",
    });
  });

  it("wiring: the cost that the service measures (duration charged by OpenAI) reaches the step 2 line", async () => {
    withAudio();
    credential.medirNoDegrau2 = true;

    await deriveMessageMedia(eventRow());
    await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

    expect(llmCallsInsertMock).toHaveBeenCalledTimes(1);
    expect(llmCallsInsertMock.mock.calls[0]![0]).toMatchObject({
      origem_da_escolha: "padrao_openai_compativel",
      model: "whisper-1",
      cost_cents: 0.3,
    });
  });

  it("transcription by the service records the step of the ladder, which is what separates it from the measuring hole", async () => {
    withAudio();

    await deriveMessageMedia(eventRow());
    await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

    expect(llmCallsInsertMock.mock.calls[0]![0]).toMatchObject({ origem_da_escolha: "padrao_openai_compativel" });
  });

  it("the cost measured by the OpenRouter service persists without estimating price per tokens", async () => {
    withAudio();
    credential.conversaOpenRouter = true;
    bindingOfTime = null;

    await deriveMessageMedia(eventRow());
    await depsOfCall().transcriber.transcribe(Buffer.from("controle"), "audio/ogg");

    expect(transcribeMedindoDoSvcMock).toHaveBeenCalledTimes(1);
    expect(llmCallsInsertMock).toHaveBeenCalledTimes(1);
    expect(llmCallsInsertMock.mock.calls[0]![0]).toMatchObject({
      organization_id: "org1",
      provider: "openrouter",
      origem_da_escolha: "padrao_openrouter",
      input_tokens: 0,
      output_tokens: 0,
      cost_cents: 0.0508,
    });
  });

  it("the known limit ends in failure on the first attempt, with no cost call", async () => {
    withAudio();
    credential.conversaOpenRouter = true;
    credential.limiteConhecido = true;
    bindingOfTime = null;


    transcribeMedindoDoSvcMock.mockRejectedValueOnce(new TranscriptionTooLargeError(25_000_000));
    vi.mocked(deriveMediaText).mockImplementationOnce(async (type, audio, mime, deps) =>
      deps.transcriber.transcribe(audio, mime));

    const result = await deriveMessageMedia(eventRow());

    expect(result).toMatchObject({ status: "skipped", detail: "transcription_audio_too_large" });
    expect(updatesOfMessage).toHaveBeenCalledWith(expect.objectContaining({
      media_derived_status: "failed",
      metadata: expect.objectContaining({ media_derived_motivo: expect.stringContaining("25 MB") }),
    }));
    expect(llmCallsInsertMock).not.toHaveBeenCalled();
  });

  it.each(["erro", "rejeicao"])("does not declare limit finished when failed UPDATE returns %s", async (modo) => {
    withAudio();
    credential.conversaOpenRouter = true;
    credential.limiteConhecido = true;
    credential.falhaUpdate = true;
    credential.rejeitaUpdate = modo === "rejeicao";
    bindingOfTime = null;
    transcribeMedindoDoSvcMock.mockRejectedValueOnce(new TranscriptionTooLargeError(25_000_000));
    vi.mocked(deriveMediaText).mockImplementationOnce(async (type, audio, mime, deps) =>
      deps.transcriber.transcribe(audio, mime));

    const result = await deriveMessageMedia(eventRow());

    expect(result.status).toBe("error");
    expect(llmCallsInsertMock).not.toHaveBeenCalled();
  });

  it("transcription by organization template (step 4) records tokens and price table cost", async () => {
    withAudio();
    credential.conversaGoogle = "gemini-2.5-flash";
    bindingOfTime = null;

    await deriveMessageMedia(eventRow());
    const text = await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");


    expect(transcribeDoSvcMock).not.toHaveBeenCalled();
    expect(text).toBe("descrição de mentira");
    expect(llmCallsInsertMock).toHaveBeenCalledTimes(1);
    const rowLocal = llmCallsInsertMock.mock.calls[0]![0] as Record<string, unknown>;
    expect(rowLocal).toMatchObject({
      organization_id: "org1",
      purpose: PONTO_TRANSCRICAO_DE_AUDIO,
      provider: "google",
      model: "gemini-2.5-flash",
      origem_da_escolha: "modelo_da_organizacao",
      input_tokens: 1200,
      output_tokens: 40,
      status: "ok",
    });

    expect(rowLocal.cost_cents).toBeCloseTo(((1200 * 0.3 + 40 * 2.5) / 1_000_000) * 100, 10);
  });

  it("step 4 with model outside the price table records the tokens and null cost — never 0", async () => {
    withAudio();
    credential.conversaGoogle = "gemini-modelo-que-ninguem-precificou";
    bindingOfTime = null;

    await deriveMessageMedia(eventRow());
    await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");


    await vi.waitFor(() => expect(llmCallsInsertMock).toHaveBeenCalledTimes(1));
    expect(llmCallsInsertMock.mock.calls[0]![0]).toMatchObject({
      origem_da_escolha: "modelo_da_organizacao",
      input_tokens: 1200,
      cost_cents: null,
    });
  });

  it("step 4 with model not in the table, but in the installation catalogue, records the catalog cost", async () => {
    withAudio();
    credential.conversaGoogle = "gemini-modelo-que-ninguem-precificou";
    bindingOfTime = null;
    catalog.custo.mockImplementation(async () => 2.5);

    await deriveMessageMedia(eventRow());
    await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

    await vi.waitFor(() => expect(llmCallsInsertMock).toHaveBeenCalledTimes(1));
    expect(llmCallsInsertMock.mock.calls[0]![0]).toMatchObject({
      origem_da_escolha: "modelo_da_organizacao",
      model: "gemini-modelo-que-ninguem-precificou",
      cost_cents: 2.5,
    });
    expect(catalog.custo).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      model: "gemini-modelo-que-ninguem-precificou",
      provider: "google",
    }));
  });

  it("view with model outside the table queries the catalog, like seam", async () => {
    credential.conversaGoogle = "gemini-modelo-que-ninguem-precificou";
    bindingOfTime = null;
    catalog.custo.mockImplementation(async () => 1.23);

    await deriveMessageMedia(eventRow());
    await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    await vi.waitFor(() => expect(llmCallsInsertMock).toHaveBeenCalledTimes(1));
    expect(llmCallsInsertMock.mock.calls[0]![0]).toMatchObject({
      purpose: PONTO_VISAO_DE_IMAGEM,
      model: "gemini-modelo-que-ninguem-precificou",
      cost_cents: 1.23,
    });
  });

  it("guard: catalog that never responds does not hold the text of the vision or that of step 4", async () => {
    credential.conversaGoogle = "gemini-modelo-que-ninguem-precificou";
    bindingOfTime = null;
    catalog.custo.mockImplementation(() => new Promise<number | null>(() => {}));

    await deriveMessageMedia(eventRow());
    await expect(depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg")).resolves.toBe("descrição de mentira");

    vi.mocked(deriveMediaText).mockClear();
    withAudio();
    await deriveMessageMedia(eventRow());
    await expect(depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg")).resolves.toBe(
      "descrição de mentira",
    );
    expect(llmCallsInsertMock).not.toHaveBeenCalled();
  });

  it("catalog that rejects: the text returns and the assembly notice comes out, without a line", async () => {
    credential.conversaGoogle = "gemini-modelo-que-ninguem-precificou";
    bindingOfTime = null;
    catalog.custo.mockImplementation(async () => {
      throw new Error("catálogo fora do ar");
    });

    await deriveMessageMedia(eventRow());
    await expect(depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg")).resolves.toBe("descrição de mentira");

    await vi.waitFor(() =>
      expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(
        "[media-derive] não consegui montar a linha de custo",
        expect.objectContaining({ organization_id: "org1", error: "catálogo fora do ar" }),
      ),
    );
    expect(llmCallsInsertMock).not.toHaveBeenCalled();
  });

  it("transcript rejected by internal destination does not record line", async () => {
    withAudio();
    transcriptionDoEnv.apiKey = "chave-do-servico";
    transcriptionDoEnv.baseUrl = "http://169.254.169.254/v1";

    await deriveMessageMedia(eventRow());
    await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

    expect(transcribeDoSvcMock).not.toHaveBeenCalled();
    expect(llmCallsInsertMock).not.toHaveBeenCalled();
  });

  it("transcription that fails at the provider writes the error line and the error keeps rising", async () => {
    withAudio();
    transcribeDoSvcMock.mockRejectedValueOnce(new Error("transcription_401"));

    await deriveMessageMedia(eventRow());
    await expect(depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg")).rejects.toThrow(
      "transcription_401",
    );

    expect(llmCallsInsertMock).toHaveBeenCalledTimes(1);
    const rowLocal = llmCallsInsertMock.mock.calls[0]![0] as Record<string, unknown>;
    expect(rowLocal).toMatchObject({
      organization_id: "org1",
      purpose: PONTO_TRANSCRICAO_DE_AUDIO,
      status: "erro",
      cost_cents: null,
      input_tokens: 0,
    });
    expect(String(rowLocal.error_message)).toContain("transcription_401");
    expect(typeof rowLocal.error_code).toBe("string");
  });

  it("view that fails in the provider writes the error line and the error continues to rise", async () => {
    const { generateText } = await import("ai");
    vi.mocked(generateText).mockRejectedValueOnce(Object.assign(new Error("invalid x-api-key"), { statusCode: 401 }));

    await deriveMessageMedia(eventRow());
    await expect(depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg")).rejects.toThrow("invalid x-api-key");

    expect(llmCallsInsertMock).toHaveBeenCalledTimes(1);
    expect(llmCallsInsertMock.mock.calls[0]![0]).toMatchObject({
      organization_id: "org1",
      purpose: PONTO_VISAO_DE_IMAGEM,
      status: "erro",
      cost_cents: null,
      http_status: 401,
    });
  });
});

describe("the purpose constants of the media match the recording of points", () => {
  it("each is the id of an entry — otherwise the line in llm_calls is left unlabeled in Executions", async () => {
    const { PONTO_POR_ID: POINT_BY_ID } = await import("@/lib/ai/pontos/registro");
    expect(POINT_BY_ID.get(PONTO_TRANSCRICAO_DE_AUDIO)?.registraEm).toBe("llm_calls");
    expect(POINT_BY_ID.get(PONTO_VISAO_DE_IMAGEM)).toBeDefined();
  });
});
