import { describe, expect, it } from "vitest";
import { descreverErroDeValidacao } from "./erro-de-validacao";

describe("descreverErroDeValidacao", () => {
  it("401/403 means a rejected key and points to obtaining another", () => {
    const r = descreverErroDeValidacao("auth_failed_401");
    expect(r.chaveErrada).toBe(true);
    expect(r.frase).toBe("The provider rejected the key. Check that you copied it in full or generate a new one.");
  });

  it("429 means a provider limit", () => {
    expect(descreverErroDeValidacao("provider_status_429").frase).toBe(
      "The provider rate-limited this key. Try again in a few minutes.",
    );
  });

  it("another 4xx (402, 404…) is a refusal with a phrase, not raw code", () => {
    const r = descreverErroDeValidacao("provider_status_402");
    expect(r.generico).toBe(false);
    expect(r.chaveErrada).toBe(true);
    expect(r.frase).toBe(
      "The provider rejected the key. Check that it's complete and that the account with the provider has credit.",
    );

    expect(descreverErroDeValidacao("provider_status_429").frase).toMatch(/The provider rate-limited this key\./);
  });

  it("5xx means provider downtime", () => {
    expect(descreverErroDeValidacao("provider_status_503").frase).toBe(
      "The provider is down. The key might be fine; revalidate later.",
    );
  });

  it("timeout and network use the same phrase", () => {
    const expected = "Couldn't reach the provider from this server. Revalidate later.";
    expect(descreverErroDeValidacao("AbortError").frase).toBe(expected);
    expect(descreverErroDeValidacao("TimeoutError").frase).toBe(expected);
    expect(descreverErroDeValidacao("network_error").frase).toBe(expected);
    expect(descreverErroDeValidacao("TypeError").frase).toBe(expected);
  });

  it("an unknown code does not disappear: generic phrase WITH the code", () => {
    const r = descreverErroDeValidacao("unknown_provider:foo");
    expect(r.chaveErrada).toBe(false);
    expect(r.frase).toBe("Validation failed (unknown_provider:foo).");
  });

  it("a Jev key identifies WHO refused; other providers retain the common phrase", () => {
    expect(descreverErroDeValidacao("auth_failed_401", "typesafe")).toEqual({
      frase: "TypeSafe rejected the key. Check that you copied it in full or generate a new one.",
      chaveErrada: true,
      generico: false,
    });
    expect(descreverErroDeValidacao("provider_status_402", "typesafe").frase).toBe(
      "TypeSafe rejected the key. Check that it's complete and that your TypeSafe account has credit.",
    );
    expect(descreverErroDeValidacao("auth_failed_401", "anthropic").frase).toMatch(/^The provider rejected the key\./);

    expect(descreverErroDeValidacao("provider_status_503", "typesafe").frase).toMatch(/^The provider is down\./);
  });

  it("null is an empty string", () => {
    expect(descreverErroDeValidacao(null).frase).toBe("");
  });
});
