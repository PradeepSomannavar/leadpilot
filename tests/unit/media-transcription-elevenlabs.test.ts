import { describe, expect, it, vi } from "vitest";

import { elevenLabsTranscriptionProvider } from "@/lib/messaging/media/transcription-elevenlabs";

describe("elevenLabsTranscriptionProvider", () => {
  it("POST multipart pro /v1/speech-to-text with xi-api-key and returns the text", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ text: "olá, quero comprar" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const provider = elevenLabsTranscriptionProvider({ apiKey: "sk_test" }, fetchMock);
    const text = await provider.transcribe(Buffer.from([1, 2, 3]), "audio/ogg; codecs=opus");
    expect(text).toBe("olá, quero comprar");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("/v1/speech-to-text");


    expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("sk_test");
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(init.body).toBeInstanceOf(FormData);
  });

  it("send model_id (not `model`) with default scribe_v1", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ text: "x" }), { status: 200 }),
    );
    const provider = elevenLabsTranscriptionProvider({ apiKey: "sk_test" }, fetchMock);
    await provider.transcribe(Buffer.from([1]), "audio/ogg");
    const [, init] = fetchMock.mock.calls[0]!;
    const body = init.body as FormData;
    expect(body.get("model_id")).toBe("scribe_v1");
    expect(body.get("model")).toBeNull();
  });

  it("propagates HTTP error from provider", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 401 }));
    const provider = elevenLabsTranscriptionProvider({ apiKey: "bad" }, fetchMock);
    await expect(provider.transcribe(Buffer.from([1]), "audio/ogg")).rejects.toThrow(/transcription_401/);
  });
});
