import { describe, expect, it } from "vitest";

import { FUSO_PADRAO, fusoUtilizavel, fusoValido } from "./fusos";

describe("Usable timezone", () => {
  it("PERSON preference overrides organization preference", () => {
    expect(fusoUtilizavel("America/Manaus", "America/Sao_Paulo")).toBe("America/Manaus");
  });

  it("Without person preference, uses organization rather than default", () => {
    expect(fusoUtilizavel(null, "America/Manaus")).toBe("America/Manaus");
    expect(fusoUtilizavel(undefined, "Europe/Lisbon")).toBe("Europe/Lisbon");
  });

  it("Skips Intl-rejected timezones without throwing because input is unvalidated", () => {
    expect(fusoValido("São Paulo")).toBe(false);
    expect(fusoUtilizavel("São Paulo", "America/Manaus")).toBe("America/Manaus");
  });

  it("Empty and whitespace-only values are not selections", () => {
    expect(fusoUtilizavel("", "   ", "America/Manaus")).toBe("America/Manaus");
  });

  it("Without usable candidates, falls back to product default, never UTC", () => {
    expect(fusoUtilizavel(null, "São Paulo", "")).toBe(FUSO_PADRAO);
    expect(fusoUtilizavel()).toBe(FUSO_PADRAO);
  });
});
