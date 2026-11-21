import { describe, expect, it } from "vitest";

import { FUSO_PADRAO, FUSOS_OFERECIDOS, fusoOferecidoOuPadrao } from "@/lib/tempo/fusos";

describe("fusoOferecidoOuPadrao", () => {
  it("usa o fuso da organização quando ele está entre os oferecidos", () => {
    expect(FUSOS_OFERECIDOS.map((f) => f.codigo)).toContain("America/Mexico_City");
    expect(fusoOferecidoOuPadrao("America/Mexico_City")).toBe("America/Mexico_City");
    expect(fusoOferecidoOuPadrao("  Europe/Lisbon ")).toBe("Europe/Lisbon");
  });

  it("um fuso válido que não está na lista cai no padrão, para o <select> não mostrar outro", () => {
    expect(fusoOferecidoOuPadrao("America/Chihuahua")).toBe(FUSO_PADRAO);
  });

  it("sem fuso, ou com texto que não é fuso, cai no padrão", () => {
    for (const ruim of [undefined, null, "", "   ", "America/Asunción", "Marte/Olympus"]) {
      expect(fusoOferecidoOuPadrao(ruim)).toBe(FUSO_PADRAO);
    }
  });
});
