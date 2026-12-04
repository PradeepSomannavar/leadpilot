import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  DICROMACIAS,
  PISO_DE_SEPARACAO_SIMULADA,
  deltaESimulado,
  melhorFrenteSobre,
  razaoDeContraste,
} from "@/lib/branding/contraste";
import { deltaEOklab } from "@/lib/branding/rampa";
import {
  PALETA_DE_ETIQUETAS,
  chaveDaEtiqueta,
  corDeEtiquetaValida,
  coresDoVocabulario,
  estiloDoChip,
  etiquetasComCor,
  normalizarCorDeEtiqueta,
} from "@/lib/tags/cor-da-etiqueta";

const root = process.cwd();

const NAKED_EYE_FLOOR = 0.1;

describe("the label palette", () => {
  it("has eight tones, all in the form that the bank accepts and without repetition", () => {
    expect(PALETA_DE_ETIQUETAS).toHaveLength(8);
    expect(new Set(PALETA_DE_ETIQUETAS).size).toBe(8);
    for (const tone of PALETA_DE_ETIQUETAS) {


      expect(tone, tone).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("⭐ the worst pair remains separable — to the naked eye AND under dichromacy", () => {
    let worseDichromacy = Infinity;
    let worseNormal = Infinity;
    for (let i = 0; i < PALETA_DE_ETIQUETAS.length; i++) {
      for (let j = i + 1; j < PALETA_DE_ETIQUETAS.length; j++) {
        const a = PALETA_DE_ETIQUETAS[i]!;
        const b = PALETA_DE_ETIQUETAS[j]!;
        worseNormal = Math.min(worseNormal, deltaEOklab(a, b));
        worseDichromacy = Math.min(
          worseDichromacy,
          ...DICROMACIAS.map((d) => deltaESimulado(a, b)),
        );
      }
    }
    expect(worseNormal).toBeGreaterThanOrEqual(NAKED_EYE_FLOOR);
    expect(worseDichromacy).toBeGreaterThanOrEqual(PISO_DE_SEPARACAO_SIMULADA);
  });

  it("every tone accepts the text that `melhorFrenteSobre` chooses (WCAG AA)", () => {
    for (const tone of PALETA_DE_ETIQUETAS) {
      expect(razaoDeContraste(melhorFrenteSobre(tone), tone), tone).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("⭐ the screen cannot gain an unnamed tone (nor lose one)", () => {


    const lib = readFileSync(join(root, "lib/tags/cor-da-etiqueta.ts"), "utf8");
    const block = lib.slice(lib.indexOf("export const NOME_DO_TOM"));
    const map = block.slice(0, block.indexOf("};"));
    const tonesInMap = [...map.matchAll(/"?(#[0-9a-f]{6})"?:/g)].map((m) => m[1]!);
    expect(tonesInMap.sort()).toEqual([...PALETA_DE_ETIQUETAS].sort());
  });

  it("the screen row uses the lib palette, not its own copy", () => {
    const panel = readFileSync(join(root, "app/app/settings/tags/_painel.tsx"), "utf8");
    expect(panel).toContain("PALETA_DE_ETIQUETAS.map");
    expect(panel).toContain('from "@/lib/tags/cor-da-etiqueta"');
  });
});

describe("normalizarCorDeEtiqueta / corDeEtiquetaValida", () => {
  it("normalizes to lowercase `#rrggbb` and accepts the short form", () => {
    expect(normalizarCorDeEtiqueta("#AABBCC")).toBe("#aabbcc");
    expect(normalizarCorDeEtiqueta("aabbcc")).toBe("#aabbcc");
    expect(normalizarCorDeEtiqueta(" #f0a ")).toBe("#ff00aa");
  });

  it("returns null — never throws — for what is not color", () => {
    for (const bad of ["", "   ", "verde", "#12345", "#zzzzzz", "rgb(0,0,0)", null, 42, {}, []]) {
      expect(normalizarCorDeEtiqueta(bad), JSON.stringify(bad)).toBeNull();
      expect(corDeEtiquetaValida(bad)).toBe(false);
    }
  });
});

describe("etiquetasComCor / coresDoVocabulario", () => {
  const SETTINGS = {
    tags: [
      "semente-antiga",
      { tag: "vip", cor: "#0091ff" },
      { tag: "  Obra  ", cor: "#E35537" },
      { tag: "sem-cor" },
      { tag: "cor-torta", cor: "verde" },
      { cor: "#12a594" },
      null,
      42,
    ],
  };

  it("returns only what HAS a valid color, with the name trimmed and the color normalized", () => {
    expect(etiquetasComCor(SETTINGS)).toEqual([
      { tag: "vip", cor: "#0091ff" },
      { tag: "Obra", cor: "#e35537" },
    ]);
  });

  it("the map uses the SAME canonical key as the filter (lower case, no space)", () => {


    expect(coresDoVocabulario(SETTINGS)).toEqual({ vip: "#0091ff", obra: "#e35537" });
    expect(chaveDaEtiqueta("  VIP  ")).toBe("vip");
  });

  it("missing, crooked or missing settings list does not bring down the screen", () => {
    for (const entry of [null, undefined, {}, { tags: "vip" }, { tags: {} }, 42]) {
      expect(etiquetasComCor(entry)).toEqual([]);
      expect(coresDoVocabulario(entry)).toEqual({});
    }
  });
});

describe("estiloDoChip", () => {
  it("paint the background and border in color, and the text in contrast", () => {
    expect(estiloDoChip("#ffe629")).toEqual({
      backgroundColor: "#ffe629",
      borderColor: "#ffe629",
      color: melhorFrenteSobre("#ffe629"),
    });


    expect(estiloDoChip("#ffb224")?.color).toBe("#000000");
    expect(estiloDoChip("#3e63dd")?.color).toBe("#ffffff");
  });

  it("without color (or crooked color) doesn't paint anything — the chip comes out as it always was", () => {
    for (const nothing of [null, undefined, "", "verde"]) {
      expect(estiloDoChip(nothing)).toBeUndefined();
    }
  });
});
