

import type { Grade, Oklch, Ramp } from "./rampa";
import {
  compose,
  deltaEOklab,
  isValidHex,
  GRADES,
  hexToLinear,
  hexToOklch,
  hexToRgb,
  linearToHex,
  normalizeHex,
  oklchToHex,
  seedRamp,
  stop,
} from "./rampa";




export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToLinear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const there = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(there, lb) + 0.05) / (Math.min(there, lb) + 0.05);
}


export const FLOORS = { texto: 4.5, componente: 3.0 } as const;
export type RoleType = keyof typeof FLOORS;


export function chooseForeground(background: string): string {
  return contrastRatio("#ffffff", background) >= contrastRatio("#000000", background)
    ? "#ffffff"
    : "#000000";
}


export function bestForegroundOver(background: string): string {
  return chooseForeground(background);
}




const MACHADO = {
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
} as const;

export type Dichromacy = keyof typeof MACHADO;
export const DICHROMACIES = Object.keys(MACHADO) as readonly Dichromacy[];

export function simulateDichromacy(hex: string, type: Dichromacy): string {
  const lin = hexToLinear(hex);
  const m = MACHADO[type];
  const row = (i: 0 | 1 | 2): number => {
    const l = m[i];
    return Math.max(0, Math.min(1, l[0] * lin[0] + l[1] * lin[1] + l[2] * lin[2]));
  };
  return linearToHex([row(0), row(1), row(2)]);
}


export function simulatedDeltaE(a: string, b: string): number {
  return Math.min(
    ...DICHROMACIES.map((d) => deltaEOklab(simulateDichromacy(a, d), simulateDichromacy(b, d))),
  );
}


export const MIN_SIMULATED_SEPARATION = 0.05;


export const MIN_CHROMA = 0.04;
export const MIN_NEUTRAL_SEPARATION = 0.05;


export const ACHROMATIC_THRESHOLD = 0.01;


export const MAX_ROTATION = 60;
const STEP_OF_ROTATION = 5;



export type Theme = "claro" | "escuro";


export type Source =
  | { readonly tipo: "grau"; readonly indice: number; readonly alfa: number }
  | { readonly tipo: "literal"; readonly hex: string; readonly alfa: number }
  | { readonly tipo: "frenteCalculada"; readonly sobre: Source };

export type Role = {
  readonly token: string;
  readonly tipo: RoleType;
  readonly fonte: Source;

  readonly contra: readonly Source[] | null;
};

export type ScaleTheme = {
  readonly nome: Theme;

  readonly base: readonly { readonly chave: string; readonly hex: string }[];

  readonly tingidas: readonly { readonly chave: string; readonly fonte: Source }[];
  readonly papeis: readonly Role[];
  readonly semanticas: readonly { readonly nome: string; readonly hex: string }[];
  readonly neutros: Ramp;
  readonly indices: {
    readonly accent: number;
    readonly hover: number;
    readonly soft: number | null;
  };
  readonly alfaDoSoft: number;
};

export type Scale = {
  readonly rampaDoProduto: Ramp;
  readonly claro: ScaleTheme;
  readonly escuro: ScaleTheme;
};

type Declaration = { readonly prop: string; readonly valor: string };
type CssRule = { readonly seletor: string; readonly decls: readonly Declaration[] };

function scanRules(css: string): CssRule[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const output: CssRule[] = [];
  const visit = (text: string) => {
    let i = 0;
    let startOfSelector = 0;
    while (i < text.length) {
      const opens = text.indexOf("{", i);
      if (opens === -1) return;
      let depth = 1;
      let j = opens + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === "{") depth += 1;
        else if (text[j] === "}") depth -= 1;
        j += 1;
      }


      const raw = text.slice(startOfSelector, opens);
      const selector = raw.slice(raw.lastIndexOf(";") + 1).trim();
      const body = text.slice(opens + 1, j - 1);


      if (body.includes("{")) visit(body);
      else output.push({ seletor: selector, decls: readDeclarations(body) });
      i = j;
      startOfSelector = j;
    }
  };
  visit(clean);
  return output;
}

function readDeclarations(body: string): Declaration[] {
  return body
    .split(";")
    .map((row) => {
      const cutoff = row.indexOf(":");
      if (cutoff === -1) return null;
      return {
        prop: row.slice(0, cutoff).trim(),
        valor: row.slice(cutoff + 1).trim(),
      };
    })
    .filter((d): d is Declaration => d !== null && d.prop.length > 0);
}

const REF_ACCENT = /var\(\s*--color-accent-(\d{2,3})\s*\)/;
const RGBA = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/;

function degreeToIndex(label: string): number | null {
  const i = (GRADES as readonly number[]).indexOf(Number(label));
  return i === -1 ? null : i;
}


function readSource(value: string): Source | null {
  const ref = REF_ACCENT.exec(value);
  if (ref?.[1]) {
    const index = degreeToIndex(ref[1]);
    if (index !== null) return { tipo: "grau", indice: index, alfa: 1 };
  }
  const rgba = RGBA.exec(value);
  if (rgba?.[1] && rgba[2] && rgba[3]) {
    return {
      tipo: "literal",
      hex: normalizeHex(
        `#${[rgba[1], rgba[2], rgba[3]]
          .map((c) => Number(c).toString(16).padStart(2, "0"))
          .join("")}`,
      ),
      alfa: rgba[4] === undefined ? 1 : Number(rgba[4]),
    };
  }
  const hex = /#[0-9a-f]{3,8}\b/i.exec(value);
  if (hex?.[0] && isValidHex(hex[0].slice(0, 7))) {
    return { tipo: "literal", hex: normalizeHex(hex[0].slice(0, 7)), alfa: 1 };
  }
  return null;
}

const KEYS_OF_BASE = ["--color-bg", "--color-surface", "--color-surface-elevated"] as const;
const SEMANTICS = ["success", "warning", "error", "info"] as const;


export function extractScale(css: string): Scale {
  const rules = scanRules(css);
  const root = rules.find((r) => r.seletor === ":root");
  const dark = rules.find(
    (r) => r.seletor.includes('[data-theme="dark"]') && r.decls.some((d) => d.prop === "--color-bg"),
  );
  if (!root || !dark) {
    throw new Error("scale: couldn't find the :root and [data-theme=\"dark\"] blocks in the CSS");
  }

  const productRamp = readRamp(root.decls);

  return {
    rampaDoProduto: productRamp,
    claro: buildTheme("claro", root.decls, rules, false),
    escuro: buildTheme("escuro", dark.decls, rules, true),
  };
}

function readRamp(decls: readonly Declaration[]): Ramp {
  const stops = GRADES.map((g) => {
    const d = decls.find((x) => x.prop === `--color-accent-${g}`);
    const f = d ? readSource(d.valor) : null;
    if (!f || f.tipo !== "literal") throw new Error(`scale: --color-accent-${g} missing`);
    return f.hex;
  });
  return stops as unknown as Ramp;
}

function readNeutral(decls: readonly Declaration[]): Ramp {
  const stops = GRADES.map((g) => {
    const d = decls.find((x) => x.prop === `--color-neutral-${g}`);
    const f = d ? readSource(d.valor) : null;
    if (!f || f.tipo !== "literal") throw new Error(`scale: --color-neutral-${g} missing`);
    return f.hex;
  });
  return stops as unknown as Ramp;
}

function buildTheme(
  name: Theme,
  decls: readonly Declaration[],
  rules: readonly CssRule[],
  isDark: boolean,
): ScaleTheme {
  const base = KEYS_OF_BASE.map((key) => {
    const f = readSource(decls.find((d) => d.prop === key)?.valor ?? "");
    if (!f || f.tipo !== "literal") throw new Error(`scale: ${key} missing in ${name}`);
    return { chave: key, hex: f.hex };
  });

  const tinted: { chave: string; fonte: Source }[] = [];
  const roles: Role[] = [];

  for (const d of decls) {
    if (!d.prop.startsWith("--")) continue;
    if (/^--color-(accent|neutral)-\d/.test(d.prop)) continue;
    const source = readSource(d.valor);
    if (!source) continue;

    if (d.prop.endsWith("-soft")) {
      tinted.push({ chave: d.prop, fonte: source });
      continue;
    }
    if (d.prop.endsWith("-fg")) {
      const baseToken = d.prop.slice(0, -"-fg".length);
      const target = readSource(decls.find((x) => x.prop === baseToken)?.valor ?? "");


      if (target?.tipo === "grau") {
        roles.push({
          token: d.prop,
          tipo: "texto",
          fonte: { tipo: "frenteCalculada", sobre: target },
          contra: [target],
        });
      }
      continue;
    }
    if (source.tipo === "grau") {
      roles.push({ token: d.prop, tipo: "componente", fonte: source, contra: null });
    }
  }

  for (const rule of rules) {
    const ofDark = rule.seletor.includes('[data-theme="dark"]');
    if (ofDark !== isDark) continue;
    if (rule.seletor === ":root" || rule.decls.some((d) => d.prop === "--color-bg")) continue;

    const background = rule.decls.find((d) => /^background(-color)?$/.test(d.prop));
    const front = rule.decls.find((d) => d.prop === "color");
    if (background && front) {
      const fBackground = readSource(background.valor);
      const fFront = readSource(front.valor);
      if (fBackground && fFront && (fBackground.tipo === "grau" || fFront.tipo === "grau")) {
        roles.push({
          token: `${rule.seletor}/color`,
          tipo: "texto",
          fonte: fFront,
          contra: [fBackground],
        });
      }
      continue;
    }
    for (const d of rule.decls) {
      if (!REF_ACCENT.test(d.valor)) continue;
      const source = readSource(d.valor);
      if (source?.tipo !== "grau") continue;
      roles.push({
        token: `${rule.seletor}/${d.prop}`,
        tipo: "componente",
        fonte: source,
        contra: null,
      });
    }
  }

  const accent = readSource(decls.find((d) => d.prop === "--color-accent")?.valor ?? "");
  const hover = readSource(decls.find((d) => d.prop === "--color-accent-hover")?.valor ?? "");
  const soft = tinted.find((t) => t.chave === "--color-accent-soft")?.fonte;
  if (accent?.tipo !== "grau" || hover?.tipo !== "grau" || !soft) {
    throw new Error(`scale: accent role tokens missing in ${name}`);
  }

  return {
    nome: name,
    base,
    tingidas: tinted,
    papeis: roles,
    semanticas: SEMANTICS.map((s) => {
      const f = readSource(decls.find((d) => d.prop === `--color-${s}`)?.valor ?? "");
      if (!f || f.tipo !== "literal") throw new Error(`scale: --color-${s} missing in ${name}`);
      return { nome: s, hex: f.hex };
    }),
    neutros: readNeutral(decls),
    indices: {
      accent: accent.indice,
      hover: hover.indice,


      soft: soft.tipo === "grau" ? soft.indice : null,
    },


    alfaDoSoft: soft.tipo === "frenteCalculada" ? 1 : soft.alfa,
  };
}



function resolveSource(source: Source, ramp: Ramp, offset: number): { hex: string; alfa: number } {
  if (source.tipo === "grau") {
    return { hex: stop(ramp, source.indice + offset), alfa: source.alfa };
  }
  if (source.tipo === "literal") return { hex: source.hex, alfa: source.alfa };
  const about = resolveSource(source.sobre, ramp, offset);
  return { hex: bestForegroundOver(about.hex), alfa: 1 };
}


export function themeSurfaces(
  theme: ScaleTheme,
  ramp: Ramp,
  offset: number,
): { chave: string; hex: string }[] {
  const output = theme.base.map((b) => ({ ...b }));
  for (const t of theme.tingidas) {
    const { hex, alfa: alpha } = resolveSource(t.fonte, ramp, offset);


    const ink =
      t.fonte.tipo === "grau" ? hex : stop(ramp, theme.indices.accent + offset);
    if (alpha >= 1) output.push({ chave: t.chave, hex: ink });
    else for (const b of theme.base) output.push({ chave: `${t.chave}@${b.chave}`, hex: compose(ink, alpha, b.hex) });
  }
  return output;
}

export type MeasuredPair = {
  readonly papel: string;
  readonly superficie: string;
  readonly tipo: RoleType;
  readonly razao: number;
  readonly piso: number;
  readonly passa: boolean;
};


export function measurePairs(
  theme: ScaleTheme,
  ramp: Ramp,
  offset: number,
): MeasuredPair[] {
  const surfaces = themeSurfaces(theme, ramp, offset);
  const pairs: MeasuredPair[] = [];
  for (const role of theme.papeis) {
    const front = resolveSource(role.fonte, ramp, offset);
    const targets =
      role.contra === null
        ? surfaces
        : role.contra.map((f) => {
            const r = resolveSource(f, ramp, offset);
            return { chave: role.token, hex: r.hex };
          });
    for (const target of targets) {
      const color = front.alfa >= 1 ? front.hex : compose(front.hex, front.alfa, target.hex);
      const minimum = FLOORS[role.tipo];
      const reason = contrastRatio(color, target.hex);
      pairs.push({
        papel: role.token,
        superficie: target.chave,
        tipo: role.tipo,
        razao: reason,
        piso: minimum,
        passa: reason >= minimum,
      });
    }
  }
  return pairs;
}



export type AccentChoice = {

  readonly deslocamento: number;
  readonly grauDoAccent: Grade;
  readonly pares: readonly MeasuredPair[];
  readonly reprovas: readonly MeasuredPair[];

  readonly motivo: "sem_deslocamento_que_satisfaz" | null;
};


export function chooseAccent(
  ramp: Ramp,
  theme: ScaleTheme,
  scope = 10,
): AccentChoice {
  const directionUseful = theme.nome === "claro" ? 1 : -1;
  const candidates: number[] = [0];
  for (let d = 1; d <= scope; d += 1) candidates.push(d * directionUseful, -d * directionUseful);

  let best: { d: number; pares: MeasuredPair[]; reprovas: MeasuredPair[]; folga: number } | null = null;
  for (const d of candidates) {
    const pairs = measurePairs(theme, ramp, d);
    const failures = pairs.filter((p) => !p.passa);
    if (failures.length === 0) {
      return {
        deslocamento: d,
        grauDoAccent: degreeAt(theme.indices.accent + d),
        pares: pairs,
        reprovas: [],
        motivo: null,
      };
    }


    const slack = Math.min(...pairs.map((p) => p.razao / p.piso));
    if (
      best === null ||
      failures.length < best.reprovas.length ||
      (failures.length === best.reprovas.length && slack > best.folga)
    ) {
      best = { d, pares: pairs, reprovas: failures, folga: slack };
    }
  }

  const chosen = best ?? { d: 0, pares: [], reprovas: [] };
  return {
    deslocamento: chosen.d,
    grauDoAccent: degreeAt(theme.indices.accent + chosen.d),
    pares: chosen.pares,
    reprovas: chosen.reprovas,
    motivo: "sem_deslocamento_que_satisfaz",
  };
}

function degreeAt(index: number): Grade {
  return GRADES[Math.max(0, Math.min(10, index))] ?? GRADES[6];
}



export type SemanticAdjustment = {
  readonly nome: string;
  readonly de: string;
  readonly para: string;
  readonly rotacao: number;
  readonly separacaoAntes: number;
  readonly separacaoDepois: number;
};

export type Reconciliation = {
  readonly cores: Readonly<Record<string, string>>;
  readonly movimentos: readonly SemanticAdjustment[];

  readonly semSaida: readonly { readonly nome: string; readonly separacao: number }[];
};

function rotate(hex: string, degrees: number): string {
  const o: Oklch = hexToOklch(hex);
  return oklchToHex({ L: o.L, C: o.C, h: (o.h + degrees + 360) % 360 });
}


export function reconcileSemanticColors(
  accent: string,
  semantics: readonly { readonly nome: string; readonly hex: string }[],
): Reconciliation {
  const current = new Map(semantics.map((s) => [s.nome, s.hex]));
  const original = new Map(semantics.map((s) => [s.nome, s.hex]));
  const moves: SemanticAdjustment[] = [];
  const withoutOutput: { nome: string; separacao: number }[] = [];

  for (const { nome: name, hex } of semantics) {
    const before = simulatedDeltaE(hex, accent);
    if (before >= MIN_SIMULATED_SEPARATION) continue;

    const sisters = semantics.filter((s) => s.nome !== name);
    const notWorsens = (candidate: string): boolean =>
      sisters.every((sister) => {
        const colorOfSister = current.get(sister.nome) ?? sister.hex;
        const base = Math.min(
          MIN_SIMULATED_SEPARATION,
          simulatedDeltaE(original.get(name) ?? hex, colorOfSister),
        );
        return simulatedDeltaE(candidate, colorOfSister) >= base;
      });

    let found: { cor: string; rotacao: number; separacao: number } | null = null;
    for (let step = STEP_OF_ROTATION; step <= MAX_ROTATION && !found; step += STEP_OF_ROTATION) {
      for (const signal of [1, -1] as const) {
        const candidate = rotate(hex, signal * step);
        const separation = simulatedDeltaE(candidate, accent);
        if (separation >= MIN_SIMULATED_SEPARATION && notWorsens(candidate)) {
          found = { cor: candidate, rotacao: signal * step, separacao: separation };
          break;
        }
      }
    }

    if (!found) {
      withoutOutput.push({ nome: name, separacao: before });
      continue;
    }
    current.set(name, found.cor);
    moves.push({
      nome: name,
      de: hex,
      para: found.cor,
      rotacao: found.rotacao,
      separacaoAntes: before,
      separacaoDepois: found.separacao,
    });
  }

  return { cores: Object.fromEntries(current), movimentos: moves, semSaida: withoutOutput };
}



export type ReasonCode =
  | "marca_acromatica"
  | "accent_deslocado"
  | "accent_sem_contraste_possivel"
  | "semantica_deslocada"
  | "redundancia_nao_cromatica_necessaria";


export type Reason = {
  readonly codigo: ReasonCode;
  readonly tema: Theme | null;
  readonly alvo: string | null;
  readonly detalhe: string;
};

export type ThemeTokens = {
  readonly grauDoAccent: Grade;
  readonly deslocamento: number;
  /** `--color-accent` */
  readonly accent: string;

  readonly accentFg: string;

  readonly accentHover: string;

  readonly accentSoft: string;
  readonly semanticas: Readonly<Record<string, string>>;
  readonly pares: readonly MeasuredPair[];
};

export type DerivedBranding = {

  readonly marca: string;
  readonly rampa: Ramp;
  readonly origemDaRampa: "semente" | "produto";
  readonly claro: ThemeTokens;
  readonly escuro: ThemeTokens;
  readonly motivos: readonly Reason[];
};


function cssOfSoft(theme: ScaleTheme, ramp: Ramp, offset: number): string {
  const ink = stop(ramp, (theme.indices.soft ?? theme.indices.accent) + offset);
  if (theme.alfaDoSoft >= 1) return ink;
  const { r, g, b } = hexToRgb(ink);
  return `rgba(${r}, ${g}, ${b}, ${theme.alfaDoSoft})`;
}

function deriveTheme(theme: ScaleTheme, ramp: Ramp): { tokens: ThemeTokens; motivos: Reason[] } {
  const choice = chooseAccent(ramp, theme);
  const d = choice.deslocamento;
  const accent = stop(ramp, theme.indices.accent + d);
  const reconciliation = reconcileSemanticColors(accent, theme.semanticas);
  const reasons: Reason[] = [];



  if (d !== 0) {
    reasons.push({
      codigo: "accent_deslocado",
      tema: theme.nome,
      alvo: "--color-accent",
      detalhe: `ramp shifted ${d > 0 ? "+" : ""}${d} degree(s) to ${choice.grauDoAccent} so every role fits the floor`,
    });
  }

  if (choice.motivo !== null) {
    reasons.push({
      codigo: "accent_sem_contraste_possivel",
      tema: theme.nome,
      alvo: null,
      detalhe:
        `no ramp shift satisfies the ${choice.pares.length} pairs; ${choice.reprovas.length} stay below the floor in the best case (d=${d})`,
    });
  }
  for (const m of reconciliation.movimentos) {
    reasons.push({
      codigo: "semantica_deslocada",
      tema: theme.nome,
      alvo: m.nome,
      detalhe:
        `rotated ${m.rotacao}° to clear the accent under dichromacy (ΔE ${m.separacaoAntes.toFixed(4)} → ${m.separacaoDepois.toFixed(4)})`,
    });
  }
  for (const s of reconciliation.semSaida) {
    reasons.push({
      codigo: "redundancia_nao_cromatica_necessaria",
      tema: theme.nome,
      alvo: s.nome,
      detalhe:
        `no rotation up to ${MAX_ROTATION}° that separates from the accent (ΔE ${s.separacao.toFixed(4)} < ${MIN_SIMULATED_SEPARATION}); turn on icon/label in this role`,
    });
  }

  return {
    tokens: {
      grauDoAccent: choice.grauDoAccent,
      deslocamento: d,
      accent,
      accentFg: bestForegroundOver(accent),
      accentHover: stop(ramp, theme.indices.hover + d),
      accentSoft: cssOfSoft(theme, ramp, d),
      semanticas: reconciliation.cores,
      pares: choice.pares,
    },
    motivos: reasons,
  };
}


export function deriveBranding(seed: string, ruleLocal: Scale): DerivedBranding {
  const brand = normalizeHex(seed);
  const { C } = hexToOklch(brand);
  const achromatic = C < ACHROMATIC_THRESHOLD;
  const ramp = achromatic ? ruleLocal.rampaDoProduto : seedRamp(brand);

  const light = deriveTheme(ruleLocal.claro, ramp);
  const dark = deriveTheme(ruleLocal.escuro, ramp);
  const reasons: Reason[] = [...light.motivos, ...dark.motivos];

  if (achromatic) {
    reasons.unshift({
      codigo: "marca_acromatica",
      tema: null,
      alvo: "--color-brand",
      detalhe:
        `chroma ${C.toFixed(4)} below the threshold ${ACHROMATIC_THRESHOLD}: the product ramp stays as the accent and the brand color stays only in --color-brand`,
    });
  }

  return {
    marca: brand,
    rampa: ramp,
    origemDaRampa: achromatic ? "produto" : "semente",
    claro: light.tokens,
    escuro: dark.tokens,
    motivos: reasons,
  };
}


export function neutralSeparation(theme: ScaleTheme, accentDegree: Grade, accent: string): number {
  return deltaEOklab(accent, stop(theme.neutros, GRADES.indexOf(accentDegree)));
}
