import { describe, expect, it } from "vitest";
import { descreverErroDeValidacao } from "./erro-de-validacao";

describe("descreverErroDeValidacao", () => {
  it("401/403 é chave recusada, e aponta para onde pegar outra", () => {
    const r = descreverErroDeValidacao("auth_failed_401");
    expect(r.chaveErrada).toBe(true);
    expect(r.frase).toBe("The provider rejected the key. Check that you copied it in full or generate a new one.");
  });

  it("429 é limite do provedor", () => {
    expect(descreverErroDeValidacao("provider_status_429").frase).toBe(
      "The provider rate-limited this key. Try again in a few minutes.",
    );
  });

  it("outro 4xx (402, 404…) é recusa com frase, não código cru", () => {
    const r = descreverErroDeValidacao("provider_status_402");
    expect(r.generico).toBe(false);
    expect(r.chaveErrada).toBe(true);
    expect(r.frase).toBe(
      "The provider rejected the key. Check that it's complete and that the account with the provider has credit.",
    );
    // O 429 continua com a frase própria.
    expect(descreverErroDeValidacao("provider_status_429").frase).toMatch(/The provider rate-limited this key\./);
  });

  it("5xx é provedor fora", () => {
    expect(descreverErroDeValidacao("provider_status_503").frase).toBe(
      "The provider is down. The key might be fine; revalidate later.",
    );
  });

  it("timeout e rede são a mesma frase", () => {
    const esperado = "Couldn't reach the provider from this server. Revalidate later.";
    expect(descreverErroDeValidacao("AbortError").frase).toBe(esperado);
    expect(descreverErroDeValidacao("TimeoutError").frase).toBe(esperado);
    expect(descreverErroDeValidacao("network_error").frase).toBe(esperado);
    // `fetch` do Node lança TypeError p/ falha de rede/DNS (undici não nomeia
    // isso `network_error`). Achado rodando a spec de e2e contra o provedor
    // real: sem este caso, o card mostrava "Falha na validação (TypeError)."
    expect(descreverErroDeValidacao("TypeError").frase).toBe(esperado);
  });

  it("código desconhecido não some: vira frase genérica COM o código", () => {
    const r = descreverErroDeValidacao("unknown_provider:foo");
    expect(r.chaveErrada).toBe(false);
    expect(r.frase).toBe("Validation failed (unknown_provider:foo).");
  });

  it("chave do Jev: diz QUEM recusou, e os outros provedores seguem com a frase comum", () => {
    expect(descreverErroDeValidacao("auth_failed_401", "typesafe")).toEqual({
      frase: "TypeSafe rejected the key. Check that you copied it in full or generate a new one.",
      chaveErrada: true,
      generico: false,
    });
    expect(descreverErroDeValidacao("provider_status_402", "typesafe").frase).toBe(
      "TypeSafe rejected the key. Check that it's complete and that your TypeSafe account has credit.",
    );
    expect(descreverErroDeValidacao("auth_failed_401", "anthropic").frase).toMatch(/^The provider rejected the key\./);
    // Fora do ar não é recusa: a frase comum serve.
    expect(descreverErroDeValidacao("provider_status_503", "typesafe").frase).toMatch(/^The provider is down\./);
  });

  it("null é string vazia", () => {
    expect(descreverErroDeValidacao(null).frase).toBe("");
  });
});
