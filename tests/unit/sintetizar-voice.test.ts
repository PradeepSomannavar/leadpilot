import { describe, expect, it, vi } from "vitest";

import { synthesizeVoice } from "@/lib/ai/voice/sintetizar";

function answerOfAudio(bytes: number[], contentType = "audio/mpeg") {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { "content-type": contentType },
  });
}

describe("sintetizarVoz", () => {
  it("POST JSON to /v1/text-to-speech/{voiceId} with xi-api-key and return the audio", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answerOfAudio([1, 2, 3, 4]));
    const r = await synthesizeVoice(
      { apiKey: "sk_test", voiceId: "abc123", texto: "olá, boa tarde" },
      fetchMock,
    );
    expect(r.audio).toBeInstanceOf(Buffer);
    expect(r.audio.length).toBe(4);
    expect(r.mimeType).toBe("audio/mpeg");
    expect(r.caracteres).toBe("olá, boa tarde".length);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("/v1/text-to-speech/abc123");
    const headers = init.headers as Record<string, string>;
    expect(headers["xi-api-key"]).toBe("sk_test");
    expect(headers.Authorization).toBeUndefined();
    const body = JSON.parse(init.body as string);
    expect(body.text).toBe("olá, boa tarde");
    expect(body.model_id).toBe("eleven_multilingual_v2");
    expect(body.voice_settings).toEqual({ stability: 0.5, similarity_boost: 0.75 });
  });

  it("accepts custom model_id and voice_settings", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answerOfAudio([1]));
    await synthesizeVoice(
      {
        apiKey: "sk_test",
        voiceId: "voice-x",
        texto: "x",
        modelId: "eleven_turbo_v2",
        stability: 0.2,
        similarityBoost: 0.9,
      },
      fetchMock,
    );
    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(init.body as string);
    expect(body.model_id).toBe("eleven_turbo_v2");
    expect(body.voice_settings).toEqual({ stability: 0.2, similarity_boost: 0.9 });
  });

  it("encodes the voice_id in the URL (defense against id with special character)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answerOfAudio([1]));
    await synthesizeVoice({ apiKey: "sk", voiceId: "a/b c", texto: "x" }, fetchMock);
    const [url] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain(encodeURIComponent("a/b c"));
  });

  it("propagates HTTP error from provider", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 401 }));
    await expect(
      synthesizeVoice({ apiKey: "bad", voiceId: "x", texto: "y" }, fetchMock),
    ).rejects.toThrow(/synthesis_401/);
  });
});

describe("synthesizeVoice in ogg/opus — the official channel's voice note", () => {

  const OGG = [..."OggS"].map((c) => c.charCodeAt(0)).concat([0, 2, 0, 0]);

  it("asks for `output_format=opus_48000_32`, and tags the audio as audio/ogg;codecs=opus (not the audio/opus of the response)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answerOfAudio(OGG, "audio/opus"));
    const r = await synthesizeVoice({ apiKey: "sk", voiceId: "v1", texto: "hola", formato: "ogg_opus" }, fetchMock);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/v1\/text-to-speech\/v1\?output_format=opus_48000_32$/);
    expect((init.headers as Record<string, string>).accept).toBe("*/*");


    expect(r.mimeType).toBe("audio/ogg;codecs=opus");
    expect(r.caracteres).toBe(4);
  });

  it("audio that is NOT OGG launches — the sending drops to text, instead of sending an attachment or failing on the channel", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answerOfAudio([0xff, 0xfb, 0x90, 0x00], "audio/mpeg"));
    await expect(
      synthesizeVoice({ apiKey: "sk", voiceId: "v1", texto: "hola", formato: "ogg_opus" }, fetchMock),
    ).rejects.toThrow("synthesis_formato_inesperado");
  });

  it("no format, just the usual mp3 — no query in the URL", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answerOfAudio([1, 2, 3, 4]));
    await synthesizeVoice({ apiKey: "sk", voiceId: "v1", texto: "hola" }, fetchMock);
    expect(String(fetchMock.mock.calls[0]![0])).not.toContain("output_format");
  });
});

