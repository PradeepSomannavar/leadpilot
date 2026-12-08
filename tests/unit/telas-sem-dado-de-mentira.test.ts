import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { relativeWithForwardSlashes } from "./helpers/caminho";

const ROOT = process.cwd();
const AREA_DO_TENANT = path.join(ROOT, "app/app");

const PROIBIDOS = /(dados-de-mentira|fixtures?|mock|stub|dados-falsos|seed-de-tela)/i;

const ALLOWED: Record<string, string> = {};

function filesOfScreen(dir: string): string[] {
  const achados: string[] = [];
  for (const entry of readdirSync(dir)) {
    const complete = path.join(dir, entry);
    if (statSync(complete).isDirectory()) {
      achados.push(...filesOfScreen(complete));
    } else if (/\.tsx?$/.test(entry)) {
      achados.push(complete);
    }
  }
  return achados;
}


function importesOf(source: string): string[] {
  const alvos: string[] = [];
  const re =
    /(?:import[^"']*from\s*|export[^"']*from\s*|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) alvos.push(m[1]!);
  return alvos;
}


function resolveLocal(especificador: string, ofWhereCame: string): string | null {
  let base: string;
  if (especificador.startsWith("@/")) base = path.join(ROOT, especificador.slice(2));
  else if (especificador.startsWith(".")) base = path.resolve(path.dirname(ofWhereCame), especificador);
  else return null;

  for (const attempt of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ]) {
    try {
      if (statSync(attempt).isFile()) return attempt;
    } catch {

    }
  }
  return null;
}

const EDGES = new Map<string, { proibidos: string[]; locais: string[] }>();

function edgesOf(file: string): { proibidos: string[]; locais: string[] } {
  const stored = EDGES.get(file);
  if (stored) return stored;
  const edges = { proibidos: [] as string[], locais: [] as string[] };
  let source: string | null = null;
  try {
    source = readFileSync(file, "utf8");
  } catch {

  }
  if (source !== null) {
    for (const especificador of importesOf(source)) {
      if (PROIBIDOS.test(especificador)) {
        edges.proibidos.push(`${relativeWithForwardSlashes(ROOT, file)} → ${especificador}`);
        continue;
      }
      const local = resolveLocal(especificador, file);
      if (local) edges.locais.push(local);
    }
  }
  EDGES.set(file, edges);
  return edges;
}

function chainOfImports(file: string, seen = new Set<string>()): string[] {
  if (seen.has(file)) return [];
  seen.add(file);
  const { proibidos, locais } = edgesOf(file);
  const achados = [...proibidos];
  for (const local of locais) achados.push(...chainOfImports(local, seen));
  return achados;
}

describe("reachable screen does not eat fake data", () => {
  const files = filesOfScreen(AREA_DO_TENANT);

  it("the scan sees the tenant's area (otherwise the green is worthless)", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("no tenant screen REACHES a fixture, not even through an indirect path", () => {
    const infratores: string[] = [];
    for (const file of files) {
      const rel = relativeWithForwardSlashes(ROOT, file);
      if (ALLOWED[rel]) continue;


      const proibidos = chainOfImports(file);
      if (proibidos.length > 0) infratores.push(`${rel}: ${[...new Set(proibidos)].join(" | ")}`);
    }
    expect(
      infratores,
      "Tela do tenant alimentada por dado de mentira. Num produto multi-tenant, " +
        "dado falso PLAUSÍVEL é indistinguível de vazamento — o relato que chega é " +
        '"estou vendo paciente de outra clínica na minha agenda". Caia no estado ' +
        "vazio até a API existir, ou tire a porta do registry com justificativa.",
    ).toEqual([]);
  });

  it("every exception explains why", () => {
    for (const [route, reason] of Object.entries(ALLOWED)) {
      expect(reason.length, `${route} está na allowlist sem motivo escrito`).toBeGreaterThan(30);
    }
  });
});
