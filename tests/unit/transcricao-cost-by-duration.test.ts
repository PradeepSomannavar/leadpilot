import { describe, expect, it, vi } from "vitest";

import { apiTranscriptionProvider } from "@/lib/messaging/media/transcription";

function fetchThatResponde(body: unknown) {
  return vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  })) as unknown as typeof fetch;
}

async function measure(
  creds: Parameters<typeof apiTranscriptionProvider>[0],
  body: unknown,
): Promise<{ texto: string; custoCents?: number | null }> {
  const p = apiTranscriptionProvider(creds, fetchThatResponde(body));
  expect(p.transcribeMedindo, "sem transcribeMedindo o worker nunca vê o custo").toBeTypeOf("function");
  return p.transcribeMedindo!(Buffer.from([1, 2, 3]), "audio/ogg");
}

const WHISPER = { apiKey: "sk-teste", model: "whisper-1" } as const;

describe("whisper-1 on OpenAI: cost per duration charged", () => {
  it("30 seconds costs 0.3 cents ($0.006/min), and the text returns", async () => {
    const r = await measure(WHISPER, { text: "olá", usage: { type: "duration", seconds: 30 } });
    expect(r.texto).toBe("olá");
    expect(r.custoCents).toBeCloseTo(0.3, 10);
  });

  it("the OpenAI address written with /v1 is the same as OpenAI", async () => {
    const r = await measure(
      { ...WHISPER, baseUrl: "https://api.openai.com/v1" },
      { text: "olá", usage: { type: "duration", seconds: 60 } },
    );
    expect(r.custoCents).toBeCloseTo(0.6, 10);
  });

  it("without `usage` the cost remains null — never 0", async () => {
    const r = await measure(WHISPER, { text: "olá" });
    expect(r.custoCents).toBeNull();
  });

  it("another server that accepts the name whisper-1 does not carry the price of OpenAI", async () => {
    const r = await measure(
      { ...WHISPER, baseUrl: "https://api.groq.com/openai/v1" },
      { text: "olá", usage: { type: "duration", seconds: 30 } },
    );
    expect(r.custoCents).toBeNull();
  });

  it.each([
    ["texto", '{"text":"olá","usage":{"type":"duration","seconds":"30"}}'],
    ["negativo", '{"text":"olá","usage":{"type":"duration","seconds":-1}}'],
    ["infinito", '{"text":"olá","usage":{"type":"duration","seconds":1e400}}'],
  ])("`seconds` outside the format (%s) gives null, with the text returned and without exception", async (caseValue, body) => {
    const r = await measure(WHISPER, body);
    expect(r.texto).toBe("olá");
    expect(r.custoCents).toBeNull();
  });

  it("token-charged model (gpt-4o-transcribe) does not earn price per minute", async () => {
    const r = await measure(
      { apiKey: "sk-teste", model: "gpt-4o-transcribe" },
      { text: "olá", usage: { type: "tokens", input_tokens: 10, output_tokens: 2, total_tokens: 12 } },
    );
    expect(r.custoCents).toBeNull();
  });

  it("the cost stated in USD (OpenRouter contract) expires the duration", async () => {
    const r = await measure(
      { ...WHISPER, medirCustoEmUsd: true },
      { text: "olá", usage: { cost: 0.000508, seconds: 30 } },
    );
    expect(r.custoCents).toBeCloseTo(0.0508, 10);
  });

  it("`usage.cost` without the contract stating it in USD is not read", async () => {
    const r = await measure(
      { ...WHISPER, baseUrl: "https://transcricao.exemplo.com/v1" },
      { text: "olá", usage: { cost: 5 } },
    );
    expect(r.custoCents).toBeNull();
  });

  it("transcribe() continues to return only the text", async () => {
    const p = apiTranscriptionProvider(WHISPER, fetchThatResponde({ text: "olá", usage: { type: "duration", seconds: 30 } }));
    await expect(p.transcribe(Buffer.from([1]), "audio/ogg")).resolves.toBe("olá");
  });
});
