import { describe, expect, it } from "vitest";

import { DEFAULT_TIME_ZONE, isUsableTimeZone, validTimeZone } from "./time-zones";

describe("Usable timezone", () => {
  it("PERSON preference overrides organization preference", () => {
    expect(isUsableTimeZone("America/Manaus", "America/Sao_Paulo")).toBe("America/Manaus");
  });

  it("Without person preference, uses organization rather than default", () => {
    expect(isUsableTimeZone(null, "America/Manaus")).toBe("America/Manaus");
    expect(isUsableTimeZone(undefined, "Europe/Lisbon")).toBe("Europe/Lisbon");
  });

  it("Skips Intl-rejected timezones without throwing because input is unvalidated", () => {
    expect(validTimeZone("São Paulo")).toBe(false);
    expect(isUsableTimeZone("São Paulo", "America/Manaus")).toBe("America/Manaus");
  });

  it("Empty and whitespace-only values are not selections", () => {
    expect(isUsableTimeZone("", "   ", "America/Manaus")).toBe("America/Manaus");
  });

  it("Without usable candidates, falls back to product default, never UTC", () => {
    expect(isUsableTimeZone(null, "São Paulo", "")).toBe(DEFAULT_TIME_ZONE);
    expect(isUsableTimeZone()).toBe(DEFAULT_TIME_ZONE);
  });
});
