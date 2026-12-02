import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  CURVA_C,
  ESCADA_L,
  GRAUS,
  K,
  deltaEOklab,
  ehHexValido,
  hexParaOklab,
  hexParaOklch,
  hexParaRgb,
  linearParaHex,
  normalizarHex,
  oklabParaLinear,
  oklchParaHex,
  rampaDeSemente,
  rgbParaHex,
} from "@/lib/branding/rampa";

const ROOT = process.cwd();
const CSS = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");

function blockRoot(css: string): string {
  const i = css.search(/^:root\s*\{/m);
  if (i < 0) throw new Error("não achei o bloco `:root` em globals.css");
  const end = css.indexOf("\n}", i);
  if (end < 0) throw new Error("bloco `:root` sem fechamento em globals.css");
  return css.slice(i, end);
}

function stopsSageOfCss(): string[] {
  const root = blockRoot(CSS);
  return GRAUS.map((g) => {
    const m = new RegExp(`--color-accent-${g}:\\s*(#[0-9a-f]{6})`, "i").exec(root);
    if (!m?.[1]) throw new Error(`não achei --color-accent-${g} no :root do globals.css`);
    return m[1].toLowerCase();
  });
}

const distanciaByChannel = (a: string, b: string): number => {
  const x = hexParaRgb(a);
  const y = hexParaRgb(b);
  return Math.max(Math.abs(x.r - y.r), Math.abs(x.g - y.g), Math.abs(x.b - y.b));
};

describe("color conversions", () => {
  it("round trip hex → OKLab → hex without losing more than 1/255", () => {
    for (const hex of ["#506d48", "#f5c518", "#0f172a", "#ffffff", "#000000", "#7c3aed"]) {
      const returns = linearParaHex(oklabParaLinear(hexParaOklab(hex)));
      expect(distanciaByChannel(hex, returns), `${hex} → ${returns}`).toBeLessThanOrEqual(1);
    }
  });

  it("accepts the four hex shapes and rejects the rest", () => {
    expect(normalizarHex("#ABC")).toBe("#aabbcc");
    expect(normalizarHex("506d48")).toBe("#506d48");
    expect(ehHexValido("#12345")).toBe(false);


    expect(() => hexParaRgb("azul")).toThrow(TypeError);
  });

  it("clamps to sRGB reducing chroma, not clipping channel", () => {


    const order = { L: 0.55, C: 0.42, h: 300 };
    const byChroma = oklchParaHex(order);
    const byClipe = linearParaHex(
      oklabParaLinear({
        L: order.L,
        a: order.C * Math.cos((order.h * Math.PI) / 180),
        b: order.C * Math.sin((order.h * Math.PI) / 180),
      }),
    );

    const desvio = (hex: string) => Math.abs(hexParaOklch(hex).h - order.h);
    expect(desvio(byChroma)).toBeLessThan(1);


    expect(desvio(byClipe)).toBeGreaterThan(5);
    expect(desvio(byChroma)).toBeLessThan(desvio(byClipe));
  });
});

describe("rampDeSemente — calibration ratchet against design system", () => {
  const expected = stopsSageOfCss();

  it("reads 11 different stops from globals.css (vacuity guard)", () => {


    expect(expected).toHaveLength(11);
    expect(new Set(expected).size).toBe(11);
    expect(expected[K]).toBe("#506d48");
  });

  it("reproduces the 11 Sage stops from #506d48 with Δ ≤ 2/255 per channel", () => {
    const derivada = rampaDeSemente("#506d48");
    const distancias = expected.map((expectedLocal, i) => distanciaByChannel(expectedLocal, derivada[i]!));
    expect(
      Math.max(...distancias),
      `derivada: ${derivada.join(" ")}\nesperada: ${expected.join(" ")}\nΔ: ${distancias.join(",")}`,
    ).toBeLessThanOrEqual(2);
  });

  it("returns the LITERAL hex at the seed stop", () => {


    for (const semente of ["#506d48", "#f5c518", "#0f172a", "#e11d48"]) {
      expect(rampaDeSemente(semente)[K]).toBe(semente);
    }
  });
});

describe("anchoring by PAPER, not by lightness", () => {
  it("keeps navy #0f172a at stop 600, where lightness would throw it at 950", () => {
    const semente = "#0f172a";
    const { L } = hexParaOklch(semente);


    const byLightness = ESCADA_L.reduce(
      (melhor, l, i) => (Math.abs(l - L) < Math.abs(ESCADA_L[melhor]! - L) ? i : melhor),
      0,
    );
    expect(byLightness, "a semente precisa estar longe de K para o teste valer").not.toBe(K);
    expect(byLightness).toBe(10);


    const ramp = rampaDeSemente(semente);
    expect(ramp[K]).toBe(semente);
    expect(hexParaOklch(ramp[K]!).L).toBeCloseTo(L, 6);

    const accentIfAncorasseInLightness = oklchParaHex({
      L: ESCADA_L[K]!,
      C: (hexParaOklch(semente).C / CURVA_C[byLightness]!) * CURVA_C[K]!,
      h: hexParaOklch(semente).h,
    });
    expect(deltaEOklab(accentIfAncorasseInLightness, semente)).toBeGreaterThan(0.25);
  });

  it("traverses seed lightness at index K for any seed", () => {
    for (const semente of ["#f5c518", "#0f172a", "#2563eb", "#22c55e", "#4b0082"]) {
      const { L } = hexParaOklch(semente);
      expect(hexParaOklch(rampaDeSemente(semente)[K]!).L).toBeCloseTo(L, 6);
    }
  });

  it("preserves the brand's hue in all stops that fit in sRGB", () => {

    for (const semente of ["#2563eb", "#e11d48", "#14b8a6"]) {
      const h = hexParaOklch(semente).h;
      const ramp = rampaDeSemente(semente);


      for (let i = 2; i <= 8; i += 1) {
        const desvio = Math.abs(((hexParaOklch(ramp[i]!).h - h + 540) % 360) - 180);
        expect(desvio, `${semente} stop ${GRAUS[i]}`).toBeLessThan(2);
      }
    }
  });
});

describe("stair shape", () => {
  it("maintains the constants in the form that the derivation takes", () => {


    expect(ESCADA_L).toHaveLength(11);
    expect(CURVA_C).toHaveLength(11);
    expect(CURVA_C[K]).toBe(1);
    expect(K).toBe(6);
    expect(GRAUS[K]).toBe(600);


    for (let i = 1; i < ESCADA_L.length; i += 1) {
      expect(ESCADA_L[i]!, `stop ${GRAUS[i]}`).toBeLessThan(ESCADA_L[i - 1]!);
    }
  });

  it("outputs normalized hex at all stops", () => {
    for (const stop of rampaDeSemente("#7c3aed")) {
      expect(stop).toMatch(/^#[0-9a-f]{6}$/);
      expect(rgbParaHex(hexParaRgb(stop))).toBe(stop);
    }
  });
});
