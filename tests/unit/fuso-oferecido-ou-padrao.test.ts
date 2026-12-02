import { describe, expect, it } from "vitest";

import { FUSO_PADRAO, FUSOS_OFERECIDOS, fusoOferecidoOuPadrao } from "@/lib/tempo/fusos";

describe("fusoOferecidoOuPadrao", () => {
  it("uses the organization's time zone when it is among those offered", () => {
    expect(FUSOS_OFERECIDOS.map((f) => f.codigo)).toContain("America/Mexico_City");
    expect(fusoOferecidoOuPadrao("America/Mexico_City")).toBe("America/Mexico_City");
    expect(fusoOferecidoOuPadrao("  Europe/Lisbon ")).toBe("Europe/Lisbon");
  });

  it("a valid zone that is not in the list falls into the default, so <select> does not show another", () => {
    expect(fusoOferecidoOuPadrao("America/Chihuahua")).toBe(FUSO_PADRAO);
  });

  it("without a zone, or with text that is not a zone, falls into the standard", () => {
    for (const bad of [undefined, null, "", "   ", "America/Asunción", "Marte/Olympus"]) {
      expect(fusoOferecidoOuPadrao(bad)).toBe(FUSO_PADRAO);
    }
  });
});
