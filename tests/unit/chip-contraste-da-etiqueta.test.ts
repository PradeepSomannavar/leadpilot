import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  PISO_DE_SEPARACAO_SIMULADA,
  PISOS,
  deltaESimulado,
  melhorFrenteSobre,
  razaoDeContraste,
} from "@/lib/branding/contraste";
import { deltaEOklab } from "@/lib/branding/rampa";
import { NOME_DO_TOM, PALETA_DE_ETIQUETAS, estiloDoChip } from "@/lib/tags/cor-da-etiqueta";

const root = process.cwd();

const NAKED_EYE_FLOOR = 0.1;

const COLORS_OF_CAPTURE_OF_ISSUE = ["#4b60d8", "#6f6f6f", "#1aa494", "#fcb540", "#e35537"];


function namesOfTones(): Record<string, string> {
  return NOME_DO_TOM;
}

function filesOf(folder: string, extension: string): string[] {
  const output: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) output.push(...filesOf(path, extension));
    else if (entry.name.endsWith(extension)) output.push(path);
  }
  return output;
}


function filesOfUi(): string[] {
  return [...filesOf(join(root, "app"), ".tsx"), ...filesOf(join(root, "components"), ".tsx")].map(
    (c) => c.slice(root.length + 1),
  );
}


function scanOfSrgb(): string[] {
  const steps = [0, 32, 64, 96, 128, 160, 192, 224, 255];
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  const output: string[] = [];
  for (const r of steps) for (const g of steps) for (const b of steps) output.push(`#${hex(r)}${hex(g)}${hex(b)}`);
  return output;
}


function tonesReproduction(names: Record<string, string>): string[] {
  return PALETA_DE_ETIQUETAS.filter(
    (tone) => /^verde/i.test(names[tone] ?? "") || /^vermelh/i.test(names[tone] ?? ""),
  );
}

describe("the front of the chip text (issue #2373)", () => {
  it("⭐ WATER GREEN AND RED ARE WHITE TEXT — the defect of #2373", () => {
    const names = namesOfTones();
    const alvos = tonesReproduction(names);
    expect(
      alvos.length,
      "paleta sem tom verde/vermelho — a reprodução da issue não existe mais",
    ).toBeGreaterThanOrEqual(2);

    const out: string[] = [];
    for (const tone of alvos) {
      const name = names[tone] ?? tone;
      const front = estiloDoChip(tone)?.color;
      const reason = razaoDeContraste(front ?? "#000000", tone);
      if (front !== "#ffffff") {
        out.push(`${name} (${tone}): chip saiu com frente ${front ?? "ausente"}, esperado #ffffff`);
      }
      if (reason < PISOS.texto) {
        out.push(`${name} (${tone}): frente ${front ?? "ausente"} dá contraste ${reason.toFixed(3)}, abaixo do piso ${PISOS.texto}`);
      }
    }
    expect(out, `${out.length} reproduções do defeito: ${out.join(" | ")}`).toEqual([]);
  });

  it("⭐ each tone has a NAME, and the front of the chip comes out of the ruler with contrast >= 4.5", () => {
    const names = namesOfTones();

    expect(Object.keys(names).sort(), "NOME_DO_TOM saiu da paleta").toEqual([...PALETA_DE_ETIQUETAS].sort());



    const forasDoFloor: string[] = [];
    for (const tone of PALETA_DE_ETIQUETAS) {
      const name = names[tone] ?? tone;
      const style = estiloDoChip(tone);
      const front = style?.color;
      if (front !== melhorFrenteSobre(tone)) {
        forasDoFloor.push(`${name} (${tone}): frente ${front ?? "ausente"} não é a da régua (${melhorFrenteSobre(tone)})`);
        continue;
      }
      const reason = razaoDeContraste(front, tone);
      if (reason < PISOS.texto) {
        forasDoFloor.push(`${name} (${tone}): frente ${front} dá contraste ${reason.toFixed(3)}, abaixo do piso ${PISOS.texto}`);
      }
    }
    expect(forasDoFloor, `tons fora do piso (${forasDoFloor.length}): ${forasDoFloor.join(" | ")}`).toEqual([]);
  });

  it("⭐ green and red must pass through — both reproduction tones", () => {
    const names = namesOfTones();
    const reproduction = tonesReproduction(names);
    expect(reproduction.length, "paleta sem tom verde/vermelho — a reprodução da issue não existe mais").toBeGreaterThanOrEqual(2);

    const out: string[] = [];
    for (const tone of reproduction) {
      const name = names[tone]!;
      const front = estiloDoChip(tone)!.color!;
      const reason = razaoDeContraste(front, tone);
      if (reason < PISOS.texto) {
        out.push(`${name} (${tone}): frente ${front} dá contraste ${reason.toFixed(3)}, abaixo do piso ${PISOS.texto}`);
      }
    }
    expect(out, `verde/vermelha fora do piso (${out.length}): ${out.join(" | ")}`).toEqual([]);
  });

  it("⭐ label engraved with the OLD tone (#12a594/#e54d2e) also comes out with the front #ffffff", () => {
    const out: string[] = [];
    for (const [old, newValue] of [["#12a594", "#00655a"], ["#E54D2E", "#cf3716"]] as const) {
      const style = estiloDoChip(old);
      if (style?.backgroundColor !== newValue || style.color !== "#ffffff") {
        out.push(`${old}: fundo ${String(style?.backgroundColor)}, frente ${String(style?.color)} (esperado ${newValue} + #ffffff)`);
      }
    }
    expect(out, `etiquetas antigas sem o tom novo (${out.length}): ${out.join(" | ")}`).toEqual([]);
  });

  it("⭐ ANY engraved color also passes — the floor is not a privilege of the palette", () => {
    const amostras = [...COLORS_OF_CAPTURE_OF_ISSUE, ...scanOfSrgb()];
    const out: string[] = [];
    let worse = Infinity;
    let worseColor = "";
    for (const color of amostras) {
      const front = estiloDoChip(color)?.color;
      if (!front) {
        out.push(`${color}: o chip não pintou frente`);
        continue;
      }
      const reason = razaoDeContraste(front, color);
      if (reason < worse) {
        worse = reason;
        worseColor = color;
      }
      if (reason < PISOS.texto) out.push(`${color}: frente ${front} dá contraste ${reason.toFixed(3)}`);
    }
    expect(
      out,
      `${out.length} de ${amostras.length} cores gravadas fora do piso (pior: ${worseColor} a ${worse.toFixed(3)}): ${out.slice(0, 8).join(" | ")}`,
    ).toEqual([]);

    expect(worse, "o piso caiu abaixo do mínimo teórico — a régua deixou de escolher o melhor par").toBeGreaterThanOrEqual(4.58);
  });

  it("⭐ the worst pair in the palette remains separable — recalculated, by eye AND under dichromacy", () => {
    let worseNormal = Infinity;
    let worseDichromacy = Infinity;
    let pairNormal: [string, string] = ["", ""];
    let pairDichromacy: [string, string] = ["", ""];
    for (let i = 0; i < PALETA_DE_ETIQUETAS.length; i++) {
      for (let j = i + 1; j < PALETA_DE_ETIQUETAS.length; j++) {
        const a = PALETA_DE_ETIQUETAS[i]!;
        const b = PALETA_DE_ETIQUETAS[j]!;
        const normal = deltaEOklab(a, b);
        const dichromacy = deltaESimulado(a, b);
        if (normal < worseNormal) {
          worseNormal = normal;
          pairNormal = [a, b];
        }
        if (dichromacy < worseDichromacy) {
          worseDichromacy = dichromacy;
          pairDichromacy = [a, b];
        }
      }
    }
    expect(
      worseNormal,
      `pior par a olho nu: ${pairNormal[0]} × ${pairNormal[1]} = ${worseNormal.toFixed(4)} (< ${NAKED_EYE_FLOOR})`,
    ).toBeGreaterThanOrEqual(NAKED_EYE_FLOOR);
    expect(
      worseDichromacy,
      `pior par sob dicromacia: ${pairDichromacy[0]} × ${pairDichromacy[1]} = ${worseDichromacy.toFixed(4)} (< ${PISO_DE_SEPARACAO_SIMULADA})`,
    ).toBeGreaterThanOrEqual(PISO_DE_SEPARACAO_SIMULADA);
  });
});

describe("the chip's unique rendering path", () => {
  it("no use of the chip passes `style=` or color class — the front comes from the ruler", () => {
    let usos = 0;
    for (const file of filesOfUi()) {
      const text = readFileSync(join(root, file), "utf8");
      if (!text.includes("<ChipDeEtiqueta")) continue;


      for (const use of text.match(/<ChipDeEtiqueta[^>]*>/g) ?? []) {
        usos += 1;
        expect(use, `${file} passou estilo ao chip: a frente vem da régua, não de quem o usa`).not.toContain(
          "style=",
        );
        expect(use, `${file} apagou a frente com uma classe de cor`).not.toMatch(
          /\btext-(black|white|foreground|muted)/,
        );
      }
    }

    expect(usos, "nenhum uso de <ChipDeEtiqueta> encontrado — a varredura parou de funcionar").toBeGreaterThan(0);
  });

  it("`estiloDoChip` is imported only by the chip — no one paints the label color anymore", () => {
    const importadores: string[] = [];
    for (const file of filesOfUi()) {
      const text = readFileSync(join(root, file), "utf8");
      if (text.includes("estiloDoChip")) importadores.push(file);
    }
    expect(importadores.sort()).toEqual(["components/tags/ChipDeEtiqueta.tsx"]);
  });
});
