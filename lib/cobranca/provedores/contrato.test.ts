import { describe, expect, it } from "vitest";

import { BILLING_PROVIDERS as DO_VOCABULARIO } from "@/lib/cobranca/vocabulario";

import { ProviderError, toReadError, BILLING_PROVIDERS } from "./contrato";

describe("Billing provider contract", () => {
  it("Provider list comes from vocabulary through reexport, not redeclaration", () => {
    expect(BILLING_PROVIDERS).toBe(DO_VOCABULARIO);
  });

  it("⭐ Error messages contain only status and code, never URL, headers or body", () => {
    const e = new ProviderError(402, "card_declined", false);
    expect(e.message).toBe("provedor 402 card_declined");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("ErroDoProvedor");
    expect(new ProviderError(null, "sem_resposta", true).message).toBe("provedor sem_resposta sem_resposta");
  });

  it.each([
    ["chave que não serve mais", new ProviderError(401, "api_key_expired", false, true), "credencial_invalida"],
    ["provedor fora do ar", new ProviderError(503, "api_error", true), "provedor_fora"],
    ["without a reply", new ProviderError(null, "sem_resposta", true), "provedor_fora"],
    ["resposta fora do formato", new ProviderError(200, "resposta_invalida", false), "leitura_invalida"],
    ["⭐ cliente que não existe nesta conta (chave de outra conta)", new ProviderError(404, "resource_missing", false), "leitura_invalida"],
    ["erro que não veio do adaptador (defeito nosso)", new Error("x"), "leitura_invalida"],
  ] as const)("%s → %s", (_, error, expected) => {
    expect(toReadError(error)).toBe(expected);
  });
});
