import { describe, expect, it } from "vitest";

import { PROVIDER_IDS } from "@/lib/ai/points/provedores";
import {
  SUBSCRIPTION_FALLBACK_PROVIDER,
  SUBSCRIPTION_PROVIDER,
  classifySubscriptionFailure,
  decideSubscriptionFailover,
  decideProviderFailover,
  fallbackProvider,
  type FailoverDecision,
  type FailureReason,
} from "@/lib/ai/points/reserva-da-assinatura";

describe("classifySubscriptionFailed — what happened", () => {
  const cases: [string, number | null, string | null, FailureReason | null][] = [
    ["janela de uso estourada", 429, null, "limite_de_uso"],
    ["crédito esgotado devolve 402", 402, null, "limite_de_uso"],
    [
      "400 do ChatGPT dizendo Subscription Sharing usage limit (#3371)",
      400,
      "The ChatGPT user has reached their Subscription Sharing usage limit",
      "limite_de_uso",
    ],
    ["400 de limite de uso sem o nome do produto", 400, "You exceeded your current usage limit", "limite_de_uso"],
    ["422 que na verdade é cota estourada, com usage_limit colado", 422, "usage_limit reached", "limite_de_uso"],
    ["400 de payload: a chamada é que está errada", 400, "invalid tool schema", "erro_de_pedido"],
    ["404 de rota desconhecida", 404, "not found", "erro_de_pedido"],
    ["422 de parâmetro", 422, "unprocessable", "erro_de_pedido"],
    ["401 sem sinal de expiração: assinatura recusada", 401, "invalid api key", "sem_autorizacao"],
    ["403 idem", 403, "forbidden", "sem_autorizacao"],
    ["401 dizendo que venceu", 401, "token expired", "token_expirado"],
    ["401 dizendo que expirou, em português", 401, "login expirado", "token_expirado"],
    ["401 de refresh recusado", 401, "invalid_grant", "token_expirado"],
    ["500 do provedor", 500, null, "falha_do_provedor"],
    ["503 do provedor", 503, null, "falha_do_provedor"],
    ["sem resposta: rede", null, null, "rede"],
    ["sem resposta com detalhe de rede", null, "fetch failed", "rede"],
  ];

  it.each(cases)("%s", (name, status, detail, expected) => {
    expect(classifySubscriptionFailure(status, detail)).toBe(expected);
  });

  it("200 and 201 are not falling", () => {
    expect(classifySubscriptionFailure(200)).toBeNull();
    expect(classifySubscriptionFailure(201, "created")).toBeNull();
  });
});

describe("decideQuedaDaSubscription — where is it going", () => {
  it("with reservation, falls to the organization's API key", () => {
    const decision = decideSubscriptionFailover({ motivo: "limite_de_uso", temChaveDeReserva: true });
    expect(decision).toEqual({
      acao: "tentar_reserva",
      provedorDeReserva: SUBSCRIPTION_FALLBACK_PROVIDER,
      motivo: "limite_de_uso",
    });
  });

  it("Long live the 429: the fall applies to the five reasons", () => {
    const reasons: FailureReason[] = [
      "limite_de_uso",
      "token_expirado",
      "sem_autorizacao",
      "falha_do_provedor",
      "rede",
    ];
    for (const reason of reasons) {
      const decision = decideSubscriptionFailover({ motivo: reason, temChaveDeReserva: true });
      expect(decision?.acao, `${reason} deveria cair para a reserva`).toBe("tentar_reserva");
    }
  });

  it("without a spare key, the conversation goes to a human — never silent", () => {
    const decision = decideSubscriptionFailover({ motivo: "token_expirado", temChaveDeReserva: false });
    expect(decision).toEqual({ acao: "passar_para_humano", motivo: "token_expirado" });

    expect(decision && "motivo" in decision ? decision.motivo : null).toBe("token_expirado");
  });

  it("without reservation, the order error ALSO passes to a human — failure does not become silence (#3371)", () => {


    const decision = decideSubscriptionFailover({ motivo: "erro_de_pedido", temChaveDeReserva: false });
    expect(decision).toEqual({ acao: "passar_para_humano", motivo: "erro_de_pedido" });
  });

  it("with reservation, the order error DOES NOT fall: the same body would be refused again", () => {
    expect(decideSubscriptionFailover({ motivo: "erro_de_pedido", temChaveDeReserva: true })).toBeNull();
  });

  it("without failure there is no decision", () => {
    expect(decideSubscriptionFailover({ motivo: null, temChaveDeReserva: true })).toBeNull();
    expect(decideSubscriptionFailover({ motivo: null, temChaveDeReserva: false })).toBeNull();
  });
});

describe("decideQuedaDoProvedor — who has the right to fall", () => {
  it("the failed subscription drops to the organization key", () => {
    const decision = decideProviderFailover({
      provider: SUBSCRIPTION_PROVIDER,
      status: 429,
      temChaveDeReserva: true,
    });
    expect(decision?.acao).toBe("tentar_reserva");
  });

  it("the 400 DOES NOT drop, even with a registered reservation", () => {


    const decision: FailoverDecision | null = decideProviderFailover({
      provider: SUBSCRIPTION_PROVIDER,
      status: 400,
      detalhe: "invalid request",
      temChaveDeReserva: true,
    });
    expect(decision).toBeNull();
  });

  it("the 400 that SAYS to be a usage limit is a usage limit — and falls to the reserve (#3371)", () => {
    const decision = decideProviderFailover({
      provider: SUBSCRIPTION_PROVIDER,
      status: 400,
      detalhe: "The ChatGPT user has reached their Subscription Sharing usage limit",
      temChaveDeReserva: true,
    });
    expect(decision).toEqual({
      acao: "tentar_reserva",
      provedorDeReserva: SUBSCRIPTION_FALLBACK_PROVIDER,
      motivo: "limite_de_uso",
    });
  });

  it("the 400 that is ours, without reserve, passes to a human — never silence (#3371)", () => {
    const decision = decideProviderFailover({
      provider: SUBSCRIPTION_PROVIDER,
      status: 400,
      detalhe: "invalid tool schema",
      temChaveDeReserva: false,
    });
    expect(decision).toEqual({ acao: "passar_para_humano", motivo: "erro_de_pedido" });
  });

  it("native provider that fails continues with the usual outcome — it does not fall to someone else’s key", () => {
    for (const id of PROVIDER_IDS.filter((x) => x !== SUBSCRIPTION_PROVIDER)) {
      expect(
        decideProviderFailover({ provider: id, status: 401, temChaveDeReserva: true }),
        `${id} não é proveniente do caminho por assinatura e não pode cair para outra credencial`,
      ).toBeNull();
    }
  });

  it("the unknown provider doesn't crash either", () => {
    expect(
      decideProviderFailover({ provider: "openai-assinatura-antiga", status: 429, temChaveDeReserva: true }),
    ).toBeNull();
  });
});

describe("the reserve is a declared pair, and the drop is asymmetric", () => {
  it("the signature is reserved, and is the OpenAI API key", () => {
    expect(fallbackProvider(SUBSCRIPTION_PROVIDER)).toBe("openai");
    expect(SUBSCRIPTION_FALLBACK_PROVIDER).toBe("openai");
  });

  it("subscription id is NEW — not disguised as `openai`", () => {


    expect(SUBSCRIPTION_PROVIDER).not.toBe(SUBSCRIPTION_FALLBACK_PROVIDER);
  });

  it("`openai` has no reserve: the fall is never the key to the signature", () => {
    expect(fallbackProvider("openai")).toBeNull();
    expect(fallbackProvider("anthropic")).toBeNull();
    expect(fallbackProvider("custom")).toBeNull();
  });
});
