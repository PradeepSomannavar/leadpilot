import { describe, expect, it } from "vitest";

import { DEFAULT_OUTPUT_CAP, outputCap } from "./run-model-call";

describe("tetoDeSaida", () => {
  it("sem teto da organização nem da chamada, usa o padrão em vez de pedir o máximo do modelo", () => {
    expect(outputCap(undefined, undefined)).toBe(DEFAULT_OUTPUT_CAP);
  });

  it("o teto da organização vence o padrão, para mais ou para menos", () => {
    expect(outputCap(16000, undefined)).toBe(16000);
    expect(outputCap(1000, undefined)).toBe(1000);
  });

  it("a chamada só aperta, nunca alarga", () => {
    expect(outputCap(undefined, 256)).toBe(256);
    expect(outputCap(undefined, 9000)).toBe(DEFAULT_OUTPUT_CAP);
    expect(outputCap(16000, 9000)).toBe(9000);
  });
});
