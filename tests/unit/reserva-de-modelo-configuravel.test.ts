import { describe, expect, it } from "vitest";

import {
  PROVEDOR_POR_ASSINATURA,
  classificarFalhaDaReservaDoModelo,
  decidirQuedaDoModeloDeReserva,
  decidirQuedaDoProvedor,
  estourouOTempo,
  provedorDeReserva,
  type MotivoDaQuedaDoModelo,
} from "@/lib/ai/pontos/reserva-da-assinatura";
import { overrideLlmDoAgente, type PublishedAgentConfig } from "@/lib/agent-engine/agent/agent-config";
import { reservaDeModeloDaVersao } from "@/lib/agent-engine/agent/reserva-do-modelo-da-versao";


const RESERVE = { provider: "deepseek", model: "deepseek-chat" };

describe("classifyFalhaDaReservaDoModelo — the three allowed reasons", () => {
  const allowed: [string, number | null, string | null, MotivoDaQuedaDoModelo][] = [
    ["cota estourada devolve 429", 429, null, "cota"],
    ["cota estourada com detalhe", 429, "rate limit exceeded", "cota"],
    ["500 do provedor", 500, null, "falha_do_provedor"],
    ["502 do gateway", 502, null, "falha_do_provedor"],
    ["503 do provedor", 503, null, "falha_do_provedor"],
    ["tempo esgotado sem status", null, "timeout", "tempo_esgotado"],
    ["tempo esgotado (timed out)", null, "Request timed out.", "tempo_esgotado"],
    ["tempo esgotado (ETIMEDOUT)", null, "connect ETIMEDOUT", "tempo_esgotado"],
  ];

  it.each(allowed)("%s", (name, status, detail, expected) => {
    expect(classificarFalhaDaReservaDoModelo({ status, detalhe: detail })).toBe(expected);
  });
});

describe("classifyFalhaDaReservaDoModelo — what DOESN’T fall", () => {


  it("400 payload does not drop", () => {
    expect(classificarFalhaDaReservaDoModelo({ status: 400, detalhe: "invalid tool schema" })).toBeNull();
  });

  it("422 parameter does not fall", () => {
    expect(classificarFalhaDaReservaDoModelo({ status: 422, detalhe: "unprocessable" })).toBeNull();
  });

  it.each<[string, number]>([
    ["401 de credencial", 401],
    ["403 de acesso", 403],
    ["404 de rota/modelo", 404],
    ["402 de crédito (não está na régua desta reserva)", 402],
  ])("%s also doesn't fall", (name, status) => {
    expect(classificarFalhaDaReservaDoModelo({ status })).toBeNull();
  });

  it("no response and NO timeout signal does not drop (network is not unavailability of the other provider)", () => {
    expect(classificarFalhaDaReservaDoModelo({ status: null, detalhe: "fetch failed" })).toBeNull();
    expect(classificarFalhaDaReservaDoModelo({ status: null })).toBeNull();
  });

  it("2xx is not a failure", () => {
    expect(classificarFalhaDaReservaDoModelo({ status: 200 })).toBeNull();
  });
});

describe("time has run out — the sign of time running out", () => {
  it.each<string>(["timeout", "Timed out", "time out", "ETIMEDOUT", "Deadline Exceeded", "aborted due to timeout"])(
    "%s is timed out",
    (text) => {
      expect(estourouOTempo(text)).toBe(true);
    },
  );

  it.each<string>(["fetch failed", "ECONNREFUSED", "socket hang up", ""])("%s is not", (text) => {
    expect(estourouOTempo(text)).toBe(false);
  });
});

describe("decideQuedaDoModeloDeReserva — off by default", () => {


  it.each<[string, { provider: string; model: string } | null | undefined]>([
    ["reserva ausente", undefined],
    ["reserva nula", null],
  ])("%s ⇒ null (nothing falls)", (name, reservation) => {
    expect(
      decidirQuedaDoModeloDeReserva({ reserva: reservation, status: 429, jaCaiuParaAReserva: false }),
    ).toBeNull();
  });

  it("half pair (provider without model) does not become a step", () => {
    expect(
      decidirQuedaDoModeloDeReserva({
        reserva: { provider: "deepseek", model: "   " },
        status: 429,
        jaCaiuParaAReserva: false,
      }),
    ).toBeNull();
    expect(
      decidirQuedaDoModeloDeReserva({
        reserva: { provider: "", model: "deepseek-chat" },
        status: 500,
        jaCaiuParaAReserva: false,
      }),
    ).toBeNull();
  });
});

describe("decideQuedaDoModeloDeReserva — each allowed reason falls to the reserve", () => {
  it.each<[string, number | null, string | null, MotivoDaQuedaDoModelo]>([
    ["cota", 429, null, "cota"],
    ["servidor", 503, null, "falha_do_provedor"],
    ["tempo esgotado", null, "timeout", "tempo_esgotado"],
  ])("%s ⇒ one attempt at reservation, with provider, model and reason", (name, status, detail, reason) => {
    expect(
      decidirQuedaDoModeloDeReserva({ reserva: RESERVE, status, detalhe: detail, jaCaiuParaAReserva: false }),
    ).toEqual({
      acao: "tentar_reserva_do_modelo",
      provedorDeReserva: "deepseek",
      modeloDeReserva: "deepseek-chat",
      motivo: reason,
    });
  });
});

describe("decideQuedaDoModeloDeReserva — the forbidden ones don't fall", () => {
  it.each<[string, number]>([
    ["400 de pedido", 400],
    ["422 de parâmetro", 422],
  ])("%s does not repeat the call on request error", (name, status) => {
    expect(
      decidirQuedaDoModeloDeReserva({ reserva: RESERVE, status, jaCaiuParaAReserva: false }),
    ).toBeNull();
  });
});

describe("decideQuedaDoModeloDeReserva — ONE try, no loop", () => {
  it("after falling once, the second question returns null even with an allowed reason", () => {
    const first = decidirQuedaDoModeloDeReserva({
      reserva: RESERVE,
      status: 429,
      jaCaiuParaAReserva: false,
    });
    expect(first).not.toBeNull();

    expect(
      decidirQuedaDoModeloDeReserva({ reserva: RESERVE, status: 429, jaCaiuParaAReserva: true }),
    ).toBeNull();
    expect(
      decidirQuedaDoModeloDeReserva({ reserva: RESERVE, status: 503, jaCaiuParaAReserva: true }),
    ).toBeNull();
  });
});

describe("decideQuedaDoModeloDeReserva — any registered provider is a reserve", () => {
  it.each<[string, string]>([
    ["openrouter", "anthropic/claude-haiku-4.5"],
    ["deepseek", "deepseek-chat"],
    ["personalizado", "llama-3.3-70b"],
    ["google", "gemini-2.5-flash"],
  ])("the main in %s doesn't decide anything: the reservation comes from the configuration", (providerOfReserve, template) => {
    expect(
      decidirQuedaDoModeloDeReserva({
        reserva: { provider: providerOfReserve, model: template },
        status: 429,
        jaCaiuParaAReserva: false,
      }),
    ).toMatchObject({ provedorDeReserva: providerOfReserve, modeloDeReserva: template });
  });
});

describe("the SUBSCRIPTION policy does not change", () => {
  it("Reservationprovider remains only for the subscription provider", () => {
    expect(provedorDeReserva(PROVEDOR_POR_ASSINATURA)).toBe("openai");
    for (const other of ["openai", "anthropic", "google", "openrouter", "deepseek", "personalizado"]) {
      expect(provedorDeReserva(other)).toBeNull();
    }
  });

  it("a native provider 429 without subscription reservation continues without drop", () => {
    expect(
      decidirQuedaDoProvedor({
        provider: "openrouter",
        status: 429,
        detalhe: null,
        temChaveDeReserva: true,
      }),
    ).toBeNull();
  });
});

describe("the reservation arrives at the sea (or does not arrive)", () => {
  const base = {
    provider: "openrouter",
    model: "anthropic/claude-sonnet-5",
    credentialId: "cred-1",
  } as unknown as PublishedAgentConfig;

  it("without configured reservation, the override is today's (without the key)", () => {
    const override = overrideLlmDoAgente(base, reservaDeModeloDaVersao(base));
    expect(override).toEqual({ provider: "openrouter", credentialId: "cred-1" });
    expect("reservaDeModelo" in override).toBe(false);
  });

  it("with provider and model, the reservation enters", () => {
    const config = { ...base, reserveProvider: "deepseek", reserveModel: "deepseek-chat" };
    expect(overrideLlmDoAgente(config, reservaDeModeloDaVersao(config))).toEqual({
      provider: "openrouter",
      credentialId: "cred-1",
      reservaDeModelo: { provider: "deepseek", model: "deepseek-chat" },
    });
  });

  it("half par is an invalid configuration: it doesn't go in (and the bank also refuses)", () => {
    const withoutTemplate = { ...base, reserveProvider: "deepseek", reserveModel: null };
    expect(reservaDeModeloDaVersao(withoutTemplate)).toBeUndefined();
    expect(
      overrideLlmDoAgente(withoutTemplate, reservaDeModeloDaVersao(withoutTemplate)),
    ).toEqual({ provider: "openrouter", credentialId: "cred-1" });

    const withoutProvider = { ...base, reserveProvider: "  ", reserveModel: "deepseek-chat" };
    expect(reservaDeModeloDaVersao(withoutProvider)).toBeUndefined();
  });

  it("space around does not invalidate: the pair is trimmed", () => {
    const config = { ...base, reserveProvider: " deepseek ", reserveModel: " deepseek-chat " };
    expect(reservaDeModeloDaVersao(config)).toEqual({ provider: "deepseek", model: "deepseek-chat" });
  });
});
