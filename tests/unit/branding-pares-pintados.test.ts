import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { FLOORS, extractScale, bestForegroundOver, contrastRatio } from "@/lib/branding/contraste";
import type { Source, ScaleTheme } from "@/lib/branding/contraste";
import { brandingCss } from "@/lib/branding/css";
import { GRADES, compose, normalizeHex, rgbToHex } from "@/lib/branding/rampa";
import { PRODUCT_SCALE } from "@/lib/branding/regua-do-produto";
import { environmentLayer, resolveLayeredBranding, type ResolvedColor } from "@/lib/branding/resolve";

const ROOT = process.cwd();
const CSS = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");
const RULE = extractScale(CSS);


const SEMENTES = [
  "#0f172a", "#f5c518", "#ffffff", "#000000", "#808080", "#dc2626", "#22c55e",
  "#f59e0b", "#2563eb", "#14b8a6", "#4b0082", "#e11d48", "#7c3aed", "#1a1f36",
  "#fafafa", "#506d48",
] as const;


const PAIRS_OF_TODAY = { claro: 18, escuro: 26 } as const;

const TOPICS = [
  { nome: "claro" as const, seletor: ":root:root" },
  { nome: "escuro" as const, seletor: ':root:root[data-theme="dark"]' },
];

const colorOf = (hex: string): ResolvedColor => {
  const color = resolveLayeredBranding([environmentLayer({ APP_ACCENT_HEX: hex })], PRODUCT_SCALE).cor;
  if (!color) throw new Error(`fixture ${hex} não resolveu — o teste mediria nada`);
  return color;
};



type Block = Readonly<Record<string, string>>;
type Color = { readonly hex: string; readonly alfa: number };


function readBlocks(css: string): Record<string, Block> {
  const output: Record<string, Block> = {};
  for (const bruto of css.split("}")) {
    const opens = bruto.indexOf("{");
    if (opens === -1) continue;
    const decls: Record<string, string> = {};
    for (const row of bruto.slice(opens + 1).split(";")) {
      const cut = row.indexOf(":");
      if (cut === -1) continue;
      decls[row.slice(0, cut).trim()] = row.slice(cut + 1).trim();
    }
    output[bruto.slice(0, opens).trim()] = decls;
  }
  return output;
}

const RGBA = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/;


function readColor(value: string): Color {
  const m = RGBA.exec(value);
  if (m?.[1] && m[2] && m[3]) {
    return {
      hex: rgbToHex({ r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) }),
      alfa: m[4] === undefined ? 1 : Number(m[4]),
    };
  }


  return { hex: normalizeHex(value), alfa: 1 };
}


function rampIssued(block: Block): Map<number, string> {
  const map = new Map<number, string>();
  for (const [i, degree] of GRADES.entries()) {
    const value = block[`--color-accent-${degree}`];
    if (value !== undefined) map.set(i, readColor(value).hex);
  }
  return map;
}

function ofRamp(source: Source, ramp: ReadonlyMap<number, string>): Color {
  if (source.tipo === "grau") {
    const hex = ramp.get(source.indice);

    if (hex === undefined) {
      throw new Error(`o bloco emitido não declara --color-accent-${GRADES[source.indice]}`);
    }
    return { hex, alfa: source.alfa };
  }
  if (source.tipo === "literal") return { hex: source.hex, alfa: source.alfa };
  return { hex: bestForegroundOver(ofRamp(source.sobre, ramp).hex), alfa: 1 };
}

function pintado(
  token: string | null,
  source: Source,
  block: Block,
  ramp: ReadonlyMap<number, string>,
): Color {
  const emitted = token === null ? undefined : block[token];
  return emitted === undefined ? ofRamp(source, ramp) : readColor(emitted);
}

function surfacesPintadas(
  theme: ScaleTheme,
  block: Block,
  ramp: ReadonlyMap<number, string>,
): { chave: string; hex: string }[] {


  const output = theme.base.map((b) => ({ chave: b.chave, hex: b.hex }));
  for (const t of theme.tingidas) {
    const color = pintado(t.chave, t.fonte, block, ramp);
    if (color.alfa >= 1) {
      output.push({ chave: t.chave, hex: color.hex });
      continue;
    }


    for (const b of theme.base) {
      output.push({ chave: `${t.chave}@${b.chave}`, hex: compose(color.hex, color.alfa, b.hex) });
    }
  }
  return output;
}

type PairPintado = {
  readonly papel: string;
  readonly superficie: string;
  readonly razao: number;
  readonly piso: number;
  readonly passa: boolean;
};


function pairsPintados(theme: ScaleTheme, block: Block): PairPintado[] {
  const ramp = rampIssued(block);
  const surfaces = surfacesPintadas(theme, block, ramp);
  const pairs: PairPintado[] = [];
  for (const role of theme.papeis) {
    const front = pintado(role.token, role.fonte, block, ramp);
    const tokenOfTarget = role.token.endsWith("-fg")
      ? role.token.slice(0, -"-fg".length)
      : null;
    const alvos =
      role.contra === null
        ? surfaces
        : role.contra.map((f) => ({
            chave: tokenOfTarget ?? role.token,
            hex: pintado(tokenOfTarget, f, block, ramp).hex,
          }));
    for (const target of alvos) {
      const color = front.alfa >= 1 ? front.hex : compose(front.hex, front.alfa, target.hex);
      const floor = FLOORS[role.tipo];
      const reason = contrastRatio(color, target.hex);
      pairs.push({ papel: role.token, superficie: target.chave, razao: reason, piso: floor, passa: reason >= floor });
    }
  }
  return pairs;
}


function pintadosOfSemente(hex: string): Record<"claro" | "escuro", PairPintado[]> {
  const { css } = brandingCss(colorOf(hex));
  if (css === null) throw new Error(`${hex}: o emissor recusou — não há tela para medir`);
  const blocks = readBlocks(css);
  const output = {} as Record<"claro" | "escuro", PairPintado[]>;
  for (const { nome: name, seletor: selector } of TOPICS) {
    const block = blocks[selector];
    if (!block) throw new Error(`${hex}: o CSS emitido não tem o bloco ${selector}`);
    output[name] = pairsPintados(RULE[name], block);
  }
  return output;
}

const focus = (pairs: readonly PairPintado[], superficie: string): number =>
  pairs.find((p) => p.papel.includes(":focus-visible") && p.superficie === superficie)?.razao ?? 0;



describe("what the product paints — every pair, every seed", () => {
  it.each(SEMENTES)(
    "%s: no paper below the floor, in both themes, in the emitted pixel",
    (hex) => {
      const pintados = pintadosOfSemente(hex);
      for (const { nome: name } of TOPICS) {
        const pairs = pintados[name];


        expect(pairs.length, `${hex}/${name}: nenhum par medido`).toBeGreaterThanOrEqual(
          PAIRS_OF_TODAY[name],
        );
        const reprovas = pairs.filter((p) => !p.passa);
        expect(
          reprovas,
          `${hex}/${name}: ` +
            reprovas
              .map((r) => `${r.papel}×${r.superficie}=${r.razao.toFixed(2)}<${r.piso}`)
              .join(" | "),
        ).toEqual([]);
      }
    },
  );

  it("the instrumentation sees the fragile roles — including the fixed stop per theme", () => {
    const pintados = pintadosOfSemente("#506d48");
    for (const { nome: name } of TOPICS) {
      const roles = new Set(pintados[name].map((p) => p.papel));
      expect([...roles].some((p) => p.includes(":focus-visible")), name).toBe(true);
      expect([...roles], name).toContain("--ring");
      expect(roles.size, name).toBe(RULE[name].papeis.length);
    }
    expect(pintados.claro).toHaveLength(PAIRS_OF_TODAY.claro);
    expect(pintados.escuro).toHaveLength(PAIRS_OF_TODAY.escuro);
  });

  it("the waterfall is the waterfall: the issuer does not paint the surface or invent tokens", () => {
    const { css } = brandingCss(colorOf("#2563eb"));
    const blocks = readBlocks(css ?? "");
    for (const { seletor: selector } of TOPICS) {
      const block = blocks[selector] ?? {};
      for (const key of ["--color-bg", "--color-surface", "--color-surface-elevated"]) {
        expect(block[key], `${selector} declarou ${key}`).toBeUndefined();
      }

      expect(rampIssued(block).size, selector).toBe(11);
    }
  });
});

describe("the emitted block cannot contradict globals.css", () => {
  it("`--color-accent` IS `var(--color-accent-NNN)`, as the sheet states", () => {
    for (const hex of SEMENTES) {
      const { css } = brandingCss(colorOf(hex));
      const blocks = readBlocks(css ?? "");
      for (const { nome: name, seletor: selector } of TOPICS) {
        const block = blocks[selector] ?? {};
        const { indices: indexes } = RULE[name];
        const label = `${hex}/${name}`;
        expect(block["--color-accent"], `${label}: --color-accent`).toBe(
          block[`--color-accent-${GRADES[indexes.accent]}`],
        );
        expect(block["--color-accent-hover"], `${label}: --color-accent-hover`).toBe(
          block[`--color-accent-${GRADES[indexes.hover]}`],
        );
        const tinta = readColor(block["--color-accent-soft"] ?? "#000000").hex;
        const ancora = GRADES[indexes.soft ?? indexes.accent];
        expect(tinta, `${label}: --color-accent-soft`).toBe(
          readColor(block[`--color-accent-${ancora}`] ?? "#000000").hex,
        );
      }
    }
  });

  it("the walk actually WALKS — and the broadcast goes along with it", () => {
    let andaram = 0;
    for (const hex of SEMENTES) {
      const color = colorOf(hex);
      const { css } = brandingCss(color);
      const blocks = readBlocks(css ?? "");
      for (const { nome: name, seletor: selector } of TOPICS) {
        const d = color.derivada?.[name].deslocamento ?? 0;
        if (d === 0) continue;
        andaram += 1;
        const ramp = rampIssued(blocks[selector] ?? {});
        const crua = color.derivada?.rampa ?? [];


        expect(ramp.get(RULE[name].indices.accent), `${hex}/${name}`).not.toBe(
          crua[RULE[name].indices.accent],
        );
      }
    }
    expect(andaram).toBe(13);
  });
});

describe("positive control — the unbranded product cannot move", () => {
  it("Sage reproduces, painted, the design system numbers", () => {
    const color = colorOf("#506d48");
    expect(color.derivada?.claro.deslocamento).toBe(0);
    expect(color.derivada?.escuro.deslocamento).toBe(0);

    const p = pintadosOfSemente("#506d48");

    expect(focus(p.claro, "--color-bg")).toBeCloseTo(3.79, 2);
    expect(focus(p.claro, "--color-surface-elevated")).toBeCloseTo(3.6, 2);
    expect(focus(p.escuro, "--color-bg")).toBeCloseTo(6.3, 2);
    expect(focus(p.escuro, "--color-surface-elevated")).toBeCloseTo(5.22, 2);
    expect(focus(p.escuro, "--color-accent-soft@--color-surface")).toBeCloseTo(4.58, 2);
    expect(focus(p.escuro, "--color-accent-soft@--color-surface-elevated")).toBeCloseTo(4.03, 2);
  });

  it("Without a brand configured, nothing is injected, and the screen remains as it is", () => {


    expect(brandingCss(null)).toEqual({ css: null, motivos: [] });
  });
});

describe("the navy #0f172a — the defect that the test on screen found", () => {
  it("the four numbers on the focus ring, now above the floor", () => {
    const p = pintadosOfSemente("#0f172a");
    expect(focus(p.claro, "--color-bg")).toBeCloseTo(10.77, 2);
    expect(focus(p.claro, "--color-surface-elevated")).toBeCloseTo(10.22, 2);
    expect(focus(p.escuro, "--color-bg")).toBeCloseTo(5.28, 2);
    expect(focus(p.escuro, "--color-surface-elevated")).toBeCloseTo(4.39, 2);
    for (const superficie of ["--color-bg", "--color-surface-elevated"] as const) {
      expect(focus(p.escuro, superficie), superficie).toBeGreaterThanOrEqual(FLOORS.componente);
    }
  });
});
