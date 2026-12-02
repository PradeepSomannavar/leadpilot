import { describe, expect, it } from "vitest";

import { PURPOSE_DA_VOZ, linhaDaLigacao, somarUsoDaResposta, usoVazio } from "./uso-da-sessao";

/** `response.done.response.usage` format from OpenAI Realtime. */
const USE_OF_ONE_ANSWER = {
  total_tokens: 330,
  input_tokens: 250,
  output_tokens: 80,
  input_token_details: { text_tokens: 50, audio_tokens: 200, cached_tokens: 40 },
  output_token_details: { text_tokens: 20, audio_tokens: 60 },
};

describe("voice session usage", () => {
  it("sums the usage of each response.done", () => {
    const use = somarUsoDaResposta(somarUsoDaResposta(usoVazio(), USE_OF_ONE_ANSWER), USE_OF_ONE_ANSWER);
    expect(use).toEqual({
      respostas: 2,
      entrada: 500,
      saida: 160,
      entradaAudio: 400,
      entradaTexto: 100,
      entradaCache: 80,
      saidaAudio: 120,
      saidaTexto: 40,
    });
  });

  it("response.done without usage (canceled response) does not count", () => {
    expect(somarUsoDaResposta(usoVazio(), undefined)).toEqual(usoVazio());
    expect(somarUsoDaResposta(usoVazio(), null)).toEqual(usoVazio());
  });

  it("field out of format becomes 0, never NaN", () => {
    const use = somarUsoDaResposta(usoVazio(), { input_tokens: "muitos", output_tokens: -3 });
    expect(use.entrada).toBe(0);
    expect(use.saida).toBe(0);
    expect(use.respostas).toBe(1);
  });

  it("the link line takes measured tokens, duration and NULL cost (unknown price, not zero)", () => {
    const use = somarUsoDaResposta(usoVazio(), USE_OF_ONE_ANSWER);
    expect(
      linhaDaLigacao({
        organizationId: "org1",
        agentId: "ag1",
        contactId: null,
        modelo: "gpt-realtime",
        uso: use,
        duracaoMs: 42_000,
        erro: null,
      }),
    ).toEqual({
      organization_id: "org1",
      agent_id: "ag1",
      contact_id: null,
      purpose: PURPOSE_DA_VOZ,
      provider: "openai",
      model: "gpt-realtime",
      input_tokens: 250,
      output_tokens: 80,
      cost_cents: null,
      latency_ms: 42_000,
      erro: null,
    });
  });

  it("handshake refused becomes error line", () => {
    const row = linhaDaLigacao({
      organizationId: "org1",
      agentId: "ag1",
      contactId: "c1",
      modelo: "gpt-realtime",
      uso: usoVazio(),
      duracaoMs: 300,
      erro: { message: "handshake rejeitado: invalid_api_key", status: 401 },
    });
    expect(row.erro).toEqual({ message: "handshake rejeitado: invalid_api_key", status: 401 });
    expect(row.input_tokens).toBe(0);
  });
});
