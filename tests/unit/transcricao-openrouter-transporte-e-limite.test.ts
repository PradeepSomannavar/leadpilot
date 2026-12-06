import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as ModuloDeEnv from "@/lib/env";

vi.mock("@/lib/env", async (importOriginal) => {
  const real = await importOriginal<typeof ModuloDeEnv>();
  return {
    env: {
      ...real.env,
      TRANSCRIPTION_API_KEY: "",
      TRANSCRIPTION_BASE_URL: "",
      TRANSCRIPTION_MODEL: "",
      TRANSCRIPTION_LANGUAGES: "",
    },
  };
});

import { EgressBlockedError } from "@/lib/agent-engine/edge/egress";
import { decideTranscription } from "@/lib/messaging/media/escada-de-transcricao";
import { MAX_MEDIA_BYTES } from "@/lib/messaging/media/types";

const LIMIT_DOCUMENTED_BYTES = 25_000_000;
const AUDIO_LARGE = Buffer.alloc(LIMIT_DOCUMENTED_BYTES + 1);
const CONVERSATION = {
  provider: "openrouter",
  modelId: "mistralai/modelo-de-controle",
  apiKey: "chave-sintetica-de-controle",
  baseUrl: "https://stt.exemplo.invalid/api/v1",
};

const fetchMock = vi.fn<typeof fetch>();

async function choose(keyOpenai: string | null = null) {
  return decideTranscription({
    conversa: CONVERSATION,
    idiomas: ["pt"],
    chaveOpenai: async () => keyOpenai,
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({ text: "frase sintética" }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OpenRouter preserves chat transport contention", () => {
  it("use the chosen endpoint and manual redirect before sending the multipart", async () => {
    const decision = await choose();
    expect(await decision.transcriber!.transcribe(Buffer.from("controle"), "audio/ogg")).toBe("frase sintética");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://stt.exemplo.invalid/api/v1/audio/transcriptions");
    expect(init?.redirect).toBe("manual");
    expect((init?.body as FormData).get("model")).toBe("openai/whisper-large-v3");
    expect((init?.body as FormData).get("language")).toBe("pt");
  });

  it("refuses to redirect away from the endpoint and does not proceed to another host", async () => {
    fetchMock.mockResolvedValue(new Response(null, {
      status: 307,
      headers: { location: "https://outro.exemplo.invalid/arquivo" },
    }));
    const decision = await choose();
    await expect(decision.transcriber!.transcribe(Buffer.from("controle"), "audio/ogg"))
      .rejects.toBeInstanceOf(EgressBlockedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("the multipart limit belongs to the OpenRouter rung", () => {
  it("refuses more than 25 MB before calling transport", async () => {
    const decision = await choose();
    await expect(decision.transcriber!.transcribe(AUDIO_LARGE, "audio/ogg"))
      .rejects.toThrow("transcription_audio_too_large");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts the exact limit, preserving the global 50 MiB cap", async () => {
    const decision = await choose();
    await expect(decision.transcriber!.transcribe(AUDIO_LARGE.subarray(0, LIMIT_DOCUMENTED_BYTES), "audio/ogg"))
      .resolves.toBe("frase sintética");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(MAX_MEDIA_BYTES).toBe(50 * 1024 * 1024);
  });

  it("OpenAI priority remains previous and does not receive the restriction of this step", async () => {
    const decision = await choose("outra-chave-de-controle");
    expect(decision.origem).toBe("padrao_openai_compativel");
    await expect(decision.transcriber!.transcribe(AUDIO_LARGE, "audio/ogg"))
      .resolves.toBe("frase sintética");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("usage.cost is measurement in USD, no price estimate", () => {
  it.each([
    { cost: 0.000508, cents: 0.0508 },
    { cost: 1, cents: 100 },
    { cost: 0, cents: 0 },
    { cost: undefined, cents: null },
    { cost: null, cents: null },
    { cost: -1, cents: null },
    { cost: "0.5", cents: null },
  ])("converts $cost USD to $cents cents, without turning absence into zero", async ({ cost, cents }) => {
    fetchMock.mockImplementation(async () => Response.json({ text: "frase sintética", usage: { cost } }));
    const decision = await choose();
    const measure = decision.transcriber!.transcribeMedindo;
    expect(measure).toBeTypeOf("function");
    const result = await measure!(Buffer.from("controle"), "audio/ogg");
    expect(result).toMatchObject({ texto: "frase sintética", uso: null, custoCents: cents });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
