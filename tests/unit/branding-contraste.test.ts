import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  DICHROMACIES,
  ACHROMATIC_THRESHOLD,
  FLOORS,
  MIN_CHROMA,
  MIN_NEUTRAL_SEPARATION,
  MIN_SIMULATED_SEPARATION,
  MAX_ROTATION,
  simulatedDeltaE,
  deriveBranding,
  chooseAccent,
  extractScale,
  measurePairs,
  bestForegroundOver,
  contrastRatio,
  reconcileSemanticColors,
  neutralSeparation,
  simulateDichromacy,
  themeSurfaces,
} from "@/lib/branding/contraste";
import type { Scale, ScaleTheme } from "@/lib/branding/contraste";
import { deltaEOklab, hexToOklch, seedRamp } from "@/lib/branding/rampa";
import type { Ramp } from "@/lib/branding/rampa";

const ROOT = process.cwd();
const CSS = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");
const RULE: Scale = extractScale(CSS);

const rampFlat = (hex: string): Ramp =>
  Array.from({ length: 11 }, () => hex) as unknown as Ramp;

const FIXTURE = [
  "#0f172a", "#f5c518", "#ffffff", "#000000", "#808080", "#dc2626", "#22c55e", "#f59e0b",
  "#2563eb", "#14b8a6", "#4b0082", "#e11d48", "#7c3aed", "#1a1f36", "#fafafa", "#506d48",
] as const;

describe("extractRuler — pairs come out of globals.css, never from list by hand", () => {
  it("find both themes, the product ramp and the neutrals", () => {
    expect(RULE.rampaDoProduto).toHaveLength(11);
    expect(RULE.rampaDoProduto[6]).toBe("#506d48");
    expect(RULE.claro.neutros).toHaveLength(11);
    expect(RULE.escuro.neutros[9]).toBe("#161510");
    expect(RULE.claro.base.map((b) => b.chave)).toEqual([
      "--color-bg",
      "--color-surface",
      "--color-surface-elevated",
    ]);
  });

  it("reaches the focus ring, which lives in @layer base and a handy list would miss", () => {
    const focus = RULE.claro.papeis.find((p) => p.token.includes(":focus-visible"));
    expect(focus, "o anel de foco sumiu da régua").toBeDefined();
    expect(focus?.tipo).toBe("componente");
    expect(focus?.fonte).toMatchObject({ tipo: "grau", indice: 5 });

    const focusDark = RULE.escuro.papeis.find((p) => p.token.includes(":focus-visible"));
    expect(focusDark?.fonte).toMatchObject({ tipo: "grau", indice: 4 });
  });

  it("classifies -fg as text and -soft as surface", () => {
    const fg = RULE.claro.papeis.find((p) => p.token === "--color-accent-fg");
    expect(fg?.tipo).toBe("texto");
    expect(RULE.claro.tingidas.map((t) => t.chave)).toEqual(["--color-accent-soft"]);


    expect(RULE.escuro.indices.soft).toBeNull();
    expect(RULE.escuro.alfaDoSoft).toBeCloseTo(0.16, 6);
  });

  it("enumerates the expected set of roles and peers (void guard)", () => {
    expect(RULE.claro.papeis.map((p) => p.token).sort()).toEqual([
      "--color-accent",
      "--color-accent-fg",
      "--color-accent-hover",
      "--ring",
      "::selection/color",
      ":focus-visible/outline",
    ]);
    expect(RULE.escuro.papeis).toHaveLength(6);

    expect(themeSurfaces(RULE.claro, RULE.rampaDoProduto, 0)).toHaveLength(4);


    expect(themeSurfaces(RULE.escuro, RULE.rampaDoProduto, 0)).toHaveLength(6);

    expect(measurePairs(RULE.claro, RULE.rampaDoProduto, 0)).toHaveLength(18);
    expect(measurePairs(RULE.escuro, RULE.rampaDoProduto, 0)).toHaveLength(26);
  });

  it("reproduces hand-measured ratios in the design system", () => {
    const pairs = measurePairs(RULE.claro, RULE.rampaDoProduto, 0);
    const reason = (role: string, superficie: string) =>
      pairs.find((p) => p.papel === role && p.superficie === superficie)?.razao ?? 0;

    expect(reason("--color-accent", "--color-bg")).toBeCloseTo(5.51, 2);
    expect(reason(":focus-visible/outline", "--color-bg")).toBeCloseTo(3.79, 2);
    expect(reason(":focus-visible/outline", "--color-surface-elevated")).toBeCloseTo(3.6, 2);
  });

  it("the entire Sage, as it is in CSS, fits on the floors", () => {
    for (const theme of [RULE.claro, RULE.escuro]) {
      const reprovas = measurePairs(theme, RULE.rampaDoProduto, 0).filter((p) => !p.passa);
      expect(reprovas, `${theme.nome}: ${JSON.stringify(reprovas)}`).toEqual([]);
    }
  });
});

describe("dichromacy — the angle ruler orders REVERSED", () => {
  it("reproduces the pair that knocks down the angle ruler", () => {
    const angleBetween = (a: string, b: string) => {
      const d = Math.abs(hexToOklch(a).h - hexToOklch(b).h);
      return d > 180 ? 360 - d : d;
    };
    const warning = "#b07a2b";
    const success = "#5a8a5f";


    expect(angleBetween("#7f8c3a", warning)).toBeCloseTo(44.7, 1);
    expect(simulatedDeltaE("#7f8c3a", warning)).toBeCloseTo(0.0231, 4);


    expect(angleBetween("#1abc9c", success)).toBeCloseTo(27.2, 1);
    expect(simulatedDeltaE("#1abc9c", success)).toBeCloseTo(0.1262, 4);


    expect(angleBetween("#7f8c3a", warning)).toBeGreaterThan(angleBetween("#1abc9c", success));
    expect(simulatedDeltaE("#7f8c3a", warning)).toBeLessThan(simulatedDeltaE("#1abc9c", success));
  });

  it("the simulation actually collapses the red-green axis", () => {
    const red = "#bd615b";
    const green = "#4d9351";
    const raw = deltaEOklab(red, green);
    expect(raw).toBeGreaterThan(0.2);
    for (const type of DICHROMACIES) {
      const simulated = deltaEOklab(simulateDichromacy(red, type), simulateDichromacy(green, type));
      expect(simulated, type).toBeLessThan(raw * 0.5);
    }


    expect(
      deltaEOklab(simulateDichromacy(red, "deuteranopia"), simulateDichromacy(green, "deuteranopia")),
    ).toBeLessThan(raw * 0.1);


    expect(simulatedDeltaE("#2563eb", "#f5c518")).toBeGreaterThan(deltaEOklab("#2563eb", "#f5c518") * 0.85);
  });

  it("uses the WORST case among the dichromacies, not the average", () => {


    const target = simulatedDeltaE("#a94a3c", "#506d48");
    const byType = DICHROMACIES.map((t) =>
      deltaEOklab(simulateDichromacy("#a94a3c", t), simulateDichromacy("#506d48", t)),
    );
    expect(target).toBeCloseTo(Math.min(...byType), 10);
    expect(Math.max(...byType)).toBeGreaterThan(target);
  });
});

describe("derivarMarca — as 16 sementes adversariais", () => {
  const results = FIXTURE.map((s) => ({ semente: s, marca: deriveBranding(s, RULE) }));

  it("the fixture has the size and positive control that declares", () => {
    expect(FIXTURE).toHaveLength(16);
    expect(new Set(FIXTURE).size).toBe(16);
    expect(FIXTURE).toContain("#506d48");
  });

  it("no paper falls below the floor, in either theme", () => {
    for (const { semente, marca: brand } of results) {
      for (const theme of [brand.claro, brand.escuro] as const) {


        expect(theme.pares.length, `${semente}: nenhum par medido`).toBeGreaterThanOrEqual(18);
        const reprovas = theme.pares.filter((p) => !p.passa);
        expect(
          reprovas,
          `${semente} · grau ${theme.grauDoAccent}: ` +
            reprovas.map((r) => `${r.papel}×${r.superficie}=${r.razao.toFixed(2)}<${r.piso}`).join(", "),
        ).toEqual([]);
      }
    }
  });

  it("the journey of contrast actually WALKS — and in the predicted seeds", () => {


    const deslocados = results.flatMap(({ semente, marca: brand }) =>
      [brand.claro, brand.escuro]
        .filter((t) => t.deslocamento !== 0)
        .map((t) => `${semente}/${t.deslocamento}`),
    );
    expect(deslocados.length).toBeGreaterThan(0);
    expect(deslocados).toHaveLength(13);



    const yellow = results.find((r) => r.semente === "#f5c518")!.marca;
    expect(yellow.claro.deslocamento).toBeGreaterThan(0);
    expect(yellow.claro.grauDoAccent).toBe(900);

    expect(yellow.escuro.accent).toBe("#f5c518");
  });

  it("never twist the accent: it is always a stop on the brand's ramp", () => {


    for (const { semente, marca: brand } of results) {
      if (brand.origemDaRampa !== "semente") continue;
      const ramp = seedRamp(semente);
      expect(ramp, `${semente}`).toContain(brand.claro.accent);
      expect(ramp, `${semente}`).toContain(brand.escuro.accent);
      expect(brand.marca).toBe(semente);
    }
  });

  it("emits a motif whenever you touch something, and never leaks the brand hex", () => {
    for (const { semente, marca: brand } of results) {
      const codes = brand.motivos.map((m) => m.codigo);
      const movedLocal =
        brand.claro.deslocamento !== 0 ||
        brand.escuro.deslocamento !== 0 ||
        brand.origemDaRampa === "produto";
      if (movedLocal) expect(codes.length, semente).toBeGreaterThan(0);


      for (const m of brand.motivos) {
        expect(m.detalhe.toLowerCase(), `${semente} · ${m.codigo}`).not.toContain(
          semente.replace("#", ""),
        );
      }
    }
  });

  it("--color-accent-fg is calculated, and changes sides depending on the accent", () => {
    expect(bestForegroundOver("#f5c518")).toBe("#000000");
    expect(bestForegroundOver("#0f172a")).toBe("#ffffff");
    expect(bestForegroundOver("#506d48")).toBe("#ffffff");
    expect(bestForegroundOver("#67885d")).toBe("#000000");

    for (const { semente, marca: brand } of results) {
      for (const theme of [brand.claro, brand.escuro] as const) {
        expect(contrastRatio(theme.accentFg, theme.accent), semente).toBeGreaterThanOrEqual(
          FLOORS.texto,
        );
        expect(theme.accentFg).toBe(bestForegroundOver(theme.accent));
      }
    }
  });

  it("--color-accent-soft from the dark theme is derived, not the raw Sage green", () => {


    const blue = deriveBranding("#2563eb", RULE);
    expect(blue.escuro.accentSoft).toMatch(/^rgba\(\d+, \d+, \d+, 0\.16\)$/);
    expect(blue.escuro.accentSoft).not.toContain("130, 160, 119");

    expect(blue.claro.accentSoft).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("reconciliation — OUR semantics are what moves", () => {
  it("pure Sage is born conflicted and triggers reconciliation (positive control)", () => {
    expect(RULE.escuro.semanticas.find((s) => s.nome === "success")?.hex).toBe(
      RULE.rampaDoProduto[4],
    );

    const sage = deriveBranding("#506d48", RULE);
    const movidas = sage.motivos.filter((m) => m.codigo === "semantica_deslocada");
    expect(movidas.length).toBeGreaterThan(0);
    expect(movidas).toHaveLength(3);
    expect(movidas.map((m) => `${m.tema}/${m.alvo}`)).toEqual([
      "claro/error",
      "escuro/warning",
      "escuro/error",
    ]);
  });

  it("returns signal — and not distortion — when there is no rotation to resolve", () => {
    const sage = deriveBranding("#506d48", RULE);
    const signals = sage.motivos.filter(
      (m) => m.codigo === "redundancia_nao_cromatica_necessaria",
    );
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ tema: "escuro", alvo: "success" });
    expect(signals[0]!.detalhe).toMatch(/no rotation up to 60° that separates from the accent \(ΔE 0\.0013 < 0\.05\); turn on icon\/label in this role/);
  });

  it("does not invent impossible rotation in a semantics without chroma", () => {


    const r = reconcileSemanticColors("#808080", [
      { nome: "success", hex: "#7f7f7f" },
      { nome: "warning", hex: "#b07a2b" },
    ]);
    expect(r.semSaida.map((s) => s.nome)).toEqual(["success"]);
    expect(r.movimentos).toEqual([]);
    expect(r.cores.success).toBe("#7f7f7f");
  });

  it("all semantics moved slack from the accent and remain within the rotation budget", () => {
    let movementsInRun = 0;
    for (const semente of FIXTURE) {
      const brand = deriveBranding(semente, RULE);
      for (const [theme, rule] of [
        [brand.claro, RULE.claro],
        [brand.escuro, RULE.escuro],
      ] as const) {
        const r = reconcileSemanticColors(theme.accent, rule.semanticas);
        movementsInRun += r.movimentos.length;
        for (const m of r.movimentos) {
          expect(Math.abs(m.rotacao), `${semente} ${m.nome}`).toBeLessThanOrEqual(MAX_ROTATION);
          expect(m.separacaoDepois).toBeGreaterThanOrEqual(MIN_SIMULATED_SEPARATION);
          expect(m.separacaoDepois).toBeGreaterThan(m.separacaoAntes);
          expect(m.para).not.toBe(m.de);
        }

        for (const s of rule.semanticas) {
          const moved = r.movimentos.some((m) => m.nome === s.nome);
          const withoutOutput = r.semSaida.some((x) => x.nome === s.nome);
          if (!moved && !withoutOutput) {
            expect(simulatedDeltaE(s.hex, theme.accent), `${semente} ${s.nome}`).toBeGreaterThanOrEqual(
              MIN_SIMULATED_SEPARATION,
            );
          }
        }
      }
    }

    expect(movementsInRun).toBe(23);
  });
});

describe("achromatic brand — the product accent remains", () => {
  const CINZAS = ["#808080", "#000000", "#ffffff", "#fafafa"] as const;

  it("grey, black and white do not become an accent", () => {
    for (const gray of CINZAS) {
      const brand = deriveBranding(gray, RULE);
      expect(hexToOklch(gray).C, gray).toBeLessThan(ACHROMATIC_THRESHOLD);
      expect(brand.origemDaRampa, gray).toBe("produto");
      expect(brand.rampa).toEqual(RULE.rampaDoProduto);

      expect(brand.marca).toBe(gray);
      const reasonLocal = brand.motivos.find((m) => m.codigo === "marca_acromatica");
      expect(reasonLocal?.alvo, gray).toBe("--color-brand");
    }
  });

  it("the accent that remains is chromatic and separable from the neutral of the same degree", () => {
    const brand = deriveBranding("#808080", RULE);
    for (const [theme, rule] of [
      [brand.claro, RULE.claro],
      [brand.escuro, RULE.escuro],
    ] as const) {
      expect(hexToOklch(theme.accent).C).toBeGreaterThanOrEqual(MIN_CHROMA);
      expect(
        neutralSeparation(rule, theme.grauDoAccent, theme.accent),
      ).toBeGreaterThanOrEqual(MIN_NEUTRAL_SEPARATION);
    }
    expect(neutralSeparation(RULE.claro, brand.claro.grauDoAccent, brand.claro.accent)).toBeCloseTo(0.0681, 4);
    expect(neutralSeparation(RULE.escuro, brand.escuro.grauDoAccent, brand.escuro.accent)).toBeCloseTo(0.1994, 4);
    expect(neutralSeparation(RULE.claro, brand.claro.grauDoAccent, brand.claro.accent)).toBeLessThan(0.08);



    expect(hexToOklch("#5d594f").C).toBeLessThan(MIN_CHROMA);
    expect(deltaEOklab("#5d594f", "#5d594f")).toBe(0);
  });

  it("navy is NOT achromatic — the trigger does not decide on the fourth decimal", () => {
    expect(hexToOklch("#0f172a").C).toBeLessThan(MIN_CHROMA);
    expect(hexToOklch("#1a1f36").C).toBeGreaterThan(MIN_CHROMA);
    expect(Math.abs(hexToOklch("#0f172a").C - hexToOklch("#1a1f36").C)).toBeLessThan(0.005);

    for (const navy of ["#0f172a", "#1a1f36"] as const) {
      const brand = deriveBranding(navy, RULE);
      expect(hexToOklch(navy).C, navy).toBeGreaterThan(ACHROMATIC_THRESHOLD);
      expect(brand.origemDaRampa, navy).toBe("semente");
      expect(brand.claro.accent, navy).toBe(navy);
    }
  });
});

describe("degraded branch — ramps that have no solution", () => {
  const SINTETICAS: readonly (readonly [string, Ramp])[] = [


    ["L uniforme", rampFlat("#7f7f7f")],
    ["toda clara", rampFlat("#f2f2f2")],
    ["toda escura", rampFlat("#101010")],
  ];

  it("reaches the fallback path in both themes, for the three ramps", () => {
    const alcancados: string[] = [];
    for (const [name, ramp] of SINTETICAS) {
      for (const theme of [RULE.claro, RULE.escuro]) {
        const choice = chooseAccent(ramp, theme);
        expect(choice.motivo, `${name}/${theme.nome}`).toBe("sem_deslocamento_que_satisfaz");
        expect(choice.reprovas.length).toBeGreaterThan(0);
        expect(choice.pares.length).toBeGreaterThan(0);


        expect(() => chooseAccent(ramp, theme)).not.toThrow();
        alcancados.push(`${name}/${theme.nome}`);
      }
    }
    expect(alcancados).toHaveLength(6);
  });

  it("a flat ramp has no internal contrast or displacement", () => {
    const choice = chooseAccent(rampFlat("#7f7f7f"), RULE.claro);
    const selection = choice.pares.find((p) => p.papel.includes("::selection"));
    expect(selection?.razao).toBeCloseTo(1, 6);
    expect(selection?.passa).toBe(false);
  });

  it("a good ramp DOES NOT fall into the degraded branch", () => {


    for (const theme of [RULE.claro, RULE.escuro] as ScaleTheme[]) {
      expect(chooseAccent(RULE.rampaDoProduto, theme).motivo).toBeNull();
    }
  });
});
