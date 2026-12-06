import { describe, expect, it } from "vitest";

import { resultSizeBytes } from "./resultado-bytes";

describe("tamanhoDoResultado", () => {
  it("conta os bytes do JSON que volta ao modelo", () => {
    expect(resultSizeBytes({ a: 1 })).toBe(Buffer.byteLength('{"a":1}', "utf8"));
    expect(resultSizeBytes([])).toBe(2);
  });

  it("conta bytes, não caracteres: acento e emoji pesam mais de 1", () => {
    const text = { n: "João 😀" };
    expect(resultSizeBytes(text)).toBe(Buffer.byteLength(JSON.stringify(text), "utf8"));
    expect(resultSizeBytes(text)!).toBeGreaterThan(JSON.stringify(text).length);
  });

  it("resultado que não dá para medir devolve undefined, nunca lança", () => {
    const circular: Record<string, unknown> = {};
    circular.eu = circular;
    expect(resultSizeBytes(circular)).toBeUndefined();
    expect(resultSizeBytes({ n: 10n })).toBeUndefined();
    expect(resultSizeBytes(undefined)).toBeUndefined();
  });
});
