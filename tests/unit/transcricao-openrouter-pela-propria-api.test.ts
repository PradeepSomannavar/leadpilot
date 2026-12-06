import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as ModuloDeEnv from "@/lib/env";

const generateTextMock = vi.hoisted(() =>
  vi.fn(async () => ({
    text: "transcrito pelo modelo",
    usage: {
      inputTokens: 10,
      outputTokens: 5,
      inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
  })),
);
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  generateText: generateTextMock,
}));



const transcriptionDoEnv = vi.hoisted(() => ({ apiKey: "", baseUrl: "", model: "", languages: "" }));
vi.mock("@/lib/env", async (importOriginal) => {
  const real = await importOriginal<typeof ModuloDeEnv>();
  return {
    env: {
      ...real.env,
      get TRANSCRIPTION_API_KEY() {
        return transcriptionDoEnv.apiKey;
      },
      get TRANSCRIPTION_BASE_URL() {
        return transcriptionDoEnv.baseUrl;
      },
      get TRANSCRIPTION_MODEL() {
        return transcriptionDoEnv.model;
      },
      get TRANSCRIPTION_LANGUAGES() {
        return transcriptionDoEnv.languages;
      },
    },
  };
});


interface Call {
  url: string;
  init: RequestInit;
}
let calls: Call[] = [];

function lastCall(): Call {
  const c = calls.at(-1);
  if (!c) throw new Error("nenhuma chamada de transcrição saiu");
  return c;
}

beforeEach(() => {
  calls = [];
  vi.clearAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify({ text: "bom dia" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

import { decideTranscription } from "@/lib/messaging/media/escada-de-transcricao";


const KEY_ORG = "chave-openrouter-de-controle";
const BEARER = "Bea" + "rer";


const CONVERSATION_OPENROUTER = {
  provider: "openrouter",
  apiKey: KEY_ORG,


  modelId: "google/gemini-2.5-flash",
} as const;

describe("#3382 — the audio/ogg audio with OpenRouter conversation goes to /audio/transcriptions from OpenRouter itself", () => {
  it("and NEVER by the conversation model: without the repair, the wrong step is this", async () => {
    transcriptionDoEnv.apiKey = ""; transcriptionDoEnv.baseUrl = "";
    transcriptionDoEnv.model = "";
    transcriptionDoEnv.languages = "pt";

    const decision = await decideTranscription({
      conversa: CONVERSATION_OPENROUTER,
      chaveOpenai: async () => null,
    });

    expect(
      decision.origem,
      "o áudio foi parar no degrau do modelo de conversa, que a OpenRouter recusa",
    ).toBe("padrao_openrouter");
    expect(decision.motivo).toMatch(/OpenRouter/);



    expect(decision.anuncio).toEqual({
      provider: "openrouter",
      modelId: "openai/whisper-large-v3",
    });

    const text = await decision.transcriber!.transcribe(Buffer.from("ogg"), "audio/ogg");
    expect(text).toBe("bom dia");
    expect(
      generateTextMock,
      "o áudio chegou ao modelo de conversa — o caminho que recusa audio/ogg",
    ).not.toHaveBeenCalled();

    expect(calls, "a transcrição não saiu para a OpenRouter").toHaveLength(1);
    const { url, init } = lastCall();
    expect(new URL(url).pathname).toBe("/api/v1/audio/transcriptions");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe(BEARER + " " + KEY_ORG);
    const form = init.body as FormData;
    expect(form.get("model")).toBe("openai/whisper-large-v3");

    expect(form.get("language")).toBe("pt");
    expect((form.get("file") as File).name).toBe("audio.ogg");
  });
});

describe("controls — the steps from before have not moved", () => {
  beforeEach(() => {
    transcriptionDoEnv.apiKey = ""; transcriptionDoEnv.baseUrl = "";
    transcriptionDoEnv.model = "";
    transcriptionDoEnv.languages = "";
  });

  it("OpenRouter organization WITH OpenAI key remains in OpenAI whisper-1 — no one changes supplier in an update", async () => {
    const decision = await decideTranscription({
      conversa: CONVERSATION_OPENROUTER,
      chaveOpenai: async () => "chave-openai-de-controle",
    });
    expect(decision.origem).toBe("padrao_openai_compativel");
    expect(decision.anuncio.modelId).toBe("whisper-1");
  });

  it("installation transcription service continues BEFORE everything else (#2171)", async () => {
    transcriptionDoEnv.apiKey = "chave-do-servico-da-instalacao";
    transcriptionDoEnv.model = "whisper-large-v3";
    const decision = await decideTranscription({
      conversa: CONVERSATION_OPENROUTER,
      chaveOpenai: async () => null,
    });
    expect(decision.origem).toBe("servico_da_instalacao");

    await decision.transcriber!.transcribe(Buffer.from("ogg"), "audio/ogg");
    expect(lastCall().url).toContain("api.openai.com");
  });

  it("the Google conversation with `audio` continues to be transcribed by the model itself (#2171)", async () => {
    const decision = await decideTranscription({
      conversa: { provider: "google", apiKey: "chave-google-de-controle", modelId: "gemini-3.5-flash" },
      chaveOpenai: async () => null,
    });
    expect(decision.origem).toBe("modelo_da_organizacao");
    await decision.transcriber!.transcribe(Buffer.from("ogg"), "audio/ogg");
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(calls, "o degrau do modelo não fala com /audio/transcriptions").toHaveLength(0);
  });

  it("OpenRouter conversation WITHOUT audio model also transcribes — previously it was `nada` with failure note", async () => {
    const decision = await decideTranscription({
      conversa: { ...CONVERSATION_OPENROUTER, modelId: "mistralai/mistral-7b" },
      chaveOpenai: async () => null,
    });
    expect(decision.origem).toBe("padrao_openrouter");
    expect(await decision.transcriber!.transcribe(Buffer.from("ogg"), "audio/ogg")).toBe("bom dia");
  });
});

describe("installation changes the destination and attribution, as with the rest of the product", () => {
  it("OPENROUTER_BASE_URL points the transcript to the variable gateway", async () => {
    vi.stubEnv("OPENROUTER_BASE_URL", "https://meu-gateway.example.com/v1");
    vi.resetModules();
    const { decideTranscription: decideOfNew } = await import(
      "@/lib/messaging/media/escada-de-transcricao"
    );

    const decision = await decideOfNew({
      conversa: CONVERSATION_OPENROUTER,
      chaveOpenai: async () => null,
    });
    await decision.transcriber!.transcribe(Buffer.from("ogg"), "audio/ogg");

    expect(new URL(lastCall().url).host).toBe("meu-gateway.example.com");
  });

  it("OpenRouter assignment headers come out of INSTALLATION, never literals", async () => {


    const decision = await decideTranscription({
      conversa: CONVERSATION_OPENROUTER,
      chaveOpenai: async () => null,
    });
    await decision.transcriber!.transcribe(Buffer.from("ogg"), "audio/ogg");
    expect(lastCall().init.headers).not.toHaveProperty("HTTP-Referer");
    expect(lastCall().init.headers).not.toHaveProperty("X-Title");

    vi.stubEnv("OPENROUTER_APP_URL", "https://crm.exemplo.com.br");
    vi.stubEnv("OPENROUTER_APP_TITLE", "CRM da Exemplo");
    vi.resetModules();
    const { decideTranscription: decideOfNew } = await import(
      "@/lib/messaging/media/escada-de-transcricao"
    );
    const ofNew = await decideOfNew({
      conversa: CONVERSATION_OPENROUTER,
      chaveOpenai: async () => null,
    });
    await ofNew.transcriber!.transcribe(Buffer.from("ogg"), "audio/ogg");
    expect(lastCall().init.headers).toMatchObject({
      "HTTP-Referer": "https://crm.exemplo.com.br",
      "X-Title": "CRM da Exemplo",
    });
  });
});
