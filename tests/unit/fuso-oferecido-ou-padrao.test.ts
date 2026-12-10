import { describe, expect, it } from "vitest";

import { DEFAULT_TIME_ZONE, OFFERED_TIME_ZONES, offeredTimeZoneOrDefault } from "@/lib/time/time-zones";

describe("fusoOferecidoOuPadrao", () => {
  it("uses the organization's time zone when it is among those offered", () => {
    expect(OFFERED_TIME_ZONES.map((f) => f.codigo)).toContain("America/Mexico_City");
    expect(offeredTimeZoneOrDefault("America/Mexico_City")).toBe("America/Mexico_City");
    expect(offeredTimeZoneOrDefault("  Europe/Lisbon ")).toBe("Europe/Lisbon");
  });

  it("a valid zone that is not in the list falls into the default, so <select> does not show another", () => {
    expect(offeredTimeZoneOrDefault("America/Chihuahua")).toBe(DEFAULT_TIME_ZONE);
  });

  it("without a zone, or with text that is not a zone, falls into the standard", () => {
    for (const bad of [undefined, null, "", "   ", "America/Asunción", "Marte/Olympus"]) {
      expect(offeredTimeZoneOrDefault(bad)).toBe(DEFAULT_TIME_ZONE);
    }
  });
});
