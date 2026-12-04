import { describe, expect, it, vi } from "vitest";

import {
  apiTranscriptionProvider,
  idiomasDaTranscricao,
  modeloDeTranscricaoEmVigor,
} from "@/lib/messaging/media/transcription";

function answerOk() {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ text: "ok" }), { status: 200, headers: { "content-type": "application/json" } }),
  );
}

async function bodySent(creds: Parameters<typeof apiTranscriptionProvider>[0]): Promise<FormData> {
  const fetchMock = answerOk();
  await apiTranscriptionProvider(creds, fetchMock).transcribe(Buffer.from([1]), "audio/ogg");
  return fetchMock.mock.calls[0]![1].body as FormData;
}

describe("apiTranscriptionProvider", () => {
  it("POST multipart to the transcription endpoint and returns the text", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ text: "olá, quero comprar" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const provider = apiTranscriptionProvider({ apiKey: "sk-test" }, fetchMock);
    const text = await provider.transcribe(Buffer.from([1, 2, 3]), "audio/ogg; codecs=opus");
    expect(text).toBe("olá, quero comprar");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("/v1/audio/transcriptions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
    expect(init.body).toBeInstanceOf(FormData);
  });

  it("propagates HTTP error from provider", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 401 }));
    const provider = apiTranscriptionProvider({ apiKey: "bad" }, fetchMock);
    await expect(provider.transcribe(Buffer.from([1]), "audio/ogg")).rejects.toThrow(/transcription_401/);
  });

  it("normalizes baseUrl in all formats without duplicating /v1 or maintaining trailing slash", async () => {
    const scenarios = [
      { input: undefined, esperado: "https://api.openai.com/v1/audio/transcriptions" },
      { input: "https://api.openai.com", esperado: "https://api.openai.com/v1/audio/transcriptions" },
      { input: "https://api.openai.com/", esperado: "https://api.openai.com/v1/audio/transcriptions" },
      { input: "https://api.groq.com/openai/v1", esperado: "https://api.groq.com/openai/v1/audio/transcriptions" },
      { input: "https://api.groq.com/openai/v1/", esperado: "https://api.groq.com/openai/v1/audio/transcriptions" },
      { input: "http://10.0.0.1:8000/v1", esperado: "http://10.0.0.1:8000/v1/audio/transcriptions" },
      { input: "http://10.0.0.1:8000", esperado: "http://10.0.0.1:8000/v1/audio/transcriptions" },
    ];

    for (const c of scenarios) {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ text: "ok" }), { status: 200, headers: { "content-type": "application/json" } }),
      );
      const provider = apiTranscriptionProvider({ apiKey: "sk-test", baseUrl: c.input }, fetchMock);
      await provider.transcribe(Buffer.from([1]), "audio/ogg");
      expect(String(fetchMock.mock.calls[0]![0])).toBe(c.esperado);
    }
  });
});

describe("transcription language", () => {
  it("With no language configured, the body does not take the language field (usual behavior)", async () => {
    const body = await bodySent({ apiKey: "sk-test" });
    expect(body.get("model")).toBe("whisper-1");
    expect(body.has("language")).toBe(false);
    expect(body.has("languages[]")).toBe(false);
  });

  it("whisper-1 and earlier models receive ONE `language`", async () => {
    for (const model of ["whisper-1", "gpt-4o-transcribe", "whisper-large-v3"]) {
      const body = await bodySent({ apiKey: "sk-test", model, languages: ["es", "gn"] });
      expect(body.getAll("language")).toEqual(["es"]);
      expect(body.has("languages[]")).toBe(false);
    }
  });

  it("gpt-transcribe and gpt-live-transcribe receive LIST `languages[]`, never both fields", async () => {
    for (const model of ["gpt-transcribe", "gpt-live-transcribe"]) {
      const body = await bodySent({ apiKey: "sk-test", model, languages: ["es", "gn"] });
      expect(body.get("model")).toBe(model);
      expect(body.getAll("languages[]")).toEqual(["es", "gn"]);
      expect(body.has("language")).toBe(false);
    }
  });

  it("TRANSCRIPTION_LANGUAGES is read with tolerance: wrong spelling is left out without destroying anything", () => {
    expect(idiomasDaTranscricao(" ES, pt ,x1,, gn")).toEqual(["es", "pt", "gn"]);
    expect(idiomasDaTranscricao("")).toEqual([]);
    expect(idiomasDaTranscricao(undefined)).toEqual([]);
  });

  it("the model in effect is that of the environment when defined, otherwise whisper-1 — the same for worker and screen", () => {
    const withoutService = { apiKey: undefined, baseUrl: undefined };
    expect(modeloDeTranscricaoEmVigor({ ...withoutService, model: undefined })).toBe("whisper-1");
    expect(modeloDeTranscricaoEmVigor({ ...withoutService, model: "  " })).toBe("whisper-1");
    expect(modeloDeTranscricaoEmVigor({ ...withoutService, model: "gpt-transcribe" })).toBe("gpt-transcribe");
  });

  it("model written for another service (BASE_URL without API_KEY) does not go to OpenAI: worth whisper-1", () => {
    const groq = "https://api.groq.com/openai/v1";
    expect(modeloDeTranscricaoEmVigor({ model: "whisper-large-v3", apiKey: "", baseUrl: groq })).toBe("whisper-1");

    expect(modeloDeTranscricaoEmVigor({ model: "whisper-large-v3", apiKey: "k", baseUrl: groq })).toBe(
      "whisper-large-v3",
    );
  });
});
