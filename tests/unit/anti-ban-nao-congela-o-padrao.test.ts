import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { valorDeOverride } from "@/lib/ai/pacing-knobs";

describe("Anti-ban: um Switch que sabe dizer 'não mexi'", () => {
  it("valor igual ao default vira null — salvar a ficha não cria override", () => {
    // É este caso que produziu o defeito: o operador abriu a ficha para mexer no
    // aquecimento, o Switch mostrava o default do dia, e o save o congelou.
    expect(valorDeOverride(false, false)).toBeNull();
    expect(valorDeOverride(true, true)).toBeNull();
  });

  it("valor diferente do default é escolha e vira override", () => {
    expect(valorDeOverride(false, true)).toBe(false);
    expect(valorDeOverride(true, false)).toBe(true);
  });

  it("a escolha sobrevive à mudança do default do produto", () => {
    const escolheuDesligar = valorDeOverride(false, true);
    expect(escolheuDesligar).toBe(false);
  });

  it("A TELA usa a regra — a função certa e não chamada deixa o defeito de pé", () => {
    const sheet = readFileSync(
      join(process.cwd(), "components/connections/AntiBanSheet.tsx"),
      "utf8",
    );
    expect(
      /allow_sunday:\s*valorDeOverride\(/.test(sheet),
      "AntiBanSheet não usa valorDeOverride no save — o Switch voltou a gravar o default como override",
    ).toBe(true);
    expect(
      /allow_sunday:\s*form\.allow_sunday\s*,/.test(sheet),
      "AntiBanSheet ainda envia o booleano cru em algum ponto do save",
    ).toBe(false);
  });

  it("herdar é o estado que acompanha o produto quando ele muda de ideia", () => {
    // Em 2026-08-06 o default era false; em 2026-08-20 virou true. Quem salvou a
    // ficha no primeiro dia sem tocar no Switch deveria ter acompanhado a virada.
    const noDiaDoSave = valorDeOverride(false, false); // default de então: false
    expect(noDiaDoSave).toBeNull();
    // Com null gravado, o knob lê o default VIGENTE — hoje, true.
    expect(noDiaDoSave ?? true).toBe(true);
  });
});
