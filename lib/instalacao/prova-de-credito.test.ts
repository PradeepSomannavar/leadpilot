import { describe, expect, it, vi } from "vitest";

import { EXPLICACAO_POR_BALDE, explicacaoParaQuemInstala } from "@/lib/instalacao/explicacao-da-falha";
import {
  classificarResposta,
  LIMITE_DE_SAIDA_ATINGIDO,
  montarRequisicaoDeProva,
  provarSaldo,
} from "@/lib/instalacao/prova-de-credito";
import { IDS_DE_PROVEDOR, PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";

describe("montarRequisicaoDeProva", () => {
  it("can bill ALL providers offered by the list", () => {
    const withoutProof = IDS_DE_PROVEDOR.filter(
      (id) =>
        id !== PROVEDOR_POR_ASSINATURA &&
        montarRequisicaoDeProva(
          id,
          "k",
          "m",
          id === "custom" ? "https://gw.exemplo/v1" : undefined,
        ) === null,
    );
    expect(withoutProof).toEqual([]);
  });

  it("requests GENERATION, not listing: the operation providers charge for", () => {

    for (const id of IDS_DE_PROVEDOR) {


      if (id === PROVEDOR_POR_ASSINATURA) continue;
      const req = montarRequisicaoDeProva(
        id,
        "k",
        "modelo-x",
        id === "custom" ? "https://gw.exemplo/v1" : undefined,
      );
      expect(req, id).not.toBeNull();
      expect(req!.url, `${id} está batendo num endpoint de catálogo`).not.toMatch(/\/models$/);
    }
  });

  it("requests the minimum: crosses billing, not text generation", () => {
    const anthropic = montarRequisicaoDeProva("anthropic", "k", "m");
    expect(anthropic!.body).toMatchObject({ max_tokens: 1 });
  });

  it("OpenAI uses max_completion_tokens: reasoning models (o1/o3/gpt-5) reject max_tokens", () => {
    const openai = montarRequisicaoDeProva("openai", "k", "gpt-5.6-terra");
    expect(openai!.body).toMatchObject({ max_completion_tokens: 1 });
    expect(openai!.body).not.toHaveProperty("max_tokens");
  });

  it("unknown provider does not receive 'ok' by omission", () => {
    expect(montarRequisicaoDeProva("inventado", "k", "m")).toBeNull();
  });
});

describe("classificarResposta", () => {
  it("200 is the only passing response", () => {
    expect(classificarResposta(200, "{}")).toEqual({ ok: true });
  });

  it("balance/limit has its own bucket: the case hidden by the 'Validada' badge", () => {
    const r = classificarResposta(429, '{"error":{"message":"insufficient_quota"}}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("limite_ou_saldo");
  });

  it("rejected key is distinct from insufficient balance", () => {


    const r = classificarResposta(401, "invalid api key");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("credencial_recusada");
  });

  it("offline provider is not blamed on the key", () => {
    const r = classificarResposta(503, "service unavailable");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("provedor_indisponivel");
  });

  it("nonexistent model has its own diagnosis", () => {
    const r = classificarResposta(404, "model not found");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("modelo_inexistente");
  });

  it("output-cap 400 PASSES: key accepted and model generated", () => {
    const limit = JSON.stringify({ error: { message: `Could not finish the message because ${LIMITE_DE_SAIDA_ATINGIDO}. Please try again with higher max_tokens.`, type: "invalid_request_error", param: null, code: null } });
    expect(classificarResposta(400, limit)).toEqual({ ok: true });
  });

  it("ONLY that 400 passes: others remain failures in the right bucket", () => {
    for (const [name, status, body, expected] of [
      ["400 outro motivo", 400, '{"error":{"message":"Unsupported parameter: \'temperature\' is not supported with this model."}}', "erro_desconhecido"],
      ["400 quase a frase", 400, '{"error":{"message":"Unsupported parameter: max_tokens is not supported with this model."}}', "erro_desconhecido"],
      ["401 chave inválida", 401, '{"error":{"message":"Incorrect API key provided"}}', "credencial_recusada"],
      ["429 sem saldo", 429, '{"error":{"message":"insufficient_quota"}}', "limite_ou_saldo"],
    ] as const) {
      const r = classificarResposta(status, body);
      expect(r.ok, name).toBe(false);
      if (!r.ok) expect(r.codigo, name).toBe(expected);
    }
  });
});

describe("explicacaoParaQuemInstala", () => {
  it("uses English messages without jargon or provider body", () => {
    const phrases = [...Object.values(EXPLICACAO_POR_BALDE), explicacaoParaQuemInstala("balde_novo")];
    expect(phrases).toHaveLength(5);
    expect(phrases.every((phrase) => /AI provider/i.test(phrase))).toBe(true);
    expect(phrases.filter((phrase) => /[{}\[\]"]|max_tokens|invalid_request_error/.test(phrase))).toEqual([]);
    expect(phrases.filter((phrase) =>
      /\b(400|401|402|403|429|5\d\d|HTTP|status|timeout|token|prompt|API|JSON)\b/i.test(phrase),
    )).toEqual([]);
    expect(explicacaoParaQuemInstala("limite_ou_saldo")).not.toBe(explicacaoParaQuemInstala("credencial_recusada"));
  });
});

describe("provarSaldo", () => {
  it("makes ONE call and returns ok when provider accepts", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const r = await provarSaldo("anthropic", "sk-x", "claude-sonnet-5", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r).toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("network error is not a bad key", async () => {


    const fetchImpl = vi.fn(async () => {
      throw new Error("fetch failed");
    });
    const r = await provarSaldo("openai", "sk-x", "gpt-x", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("provedor_indisponivel");
  });

  it("does not swallow error body: cause reaches whoever will fix it", async () => {
    const fetchImpl = vi.fn(
      async () => new Response('{"error":{"message":"insufficient_quota"}}', { status: 402 }),
    );
    const r = await provarSaldo("openrouter", "sk-or", "z-ai/glm-4.7", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.codigo).toBe("limite_ou_saldo");
      expect(r.httpStatus).toBe(402);
    }
  });
});
