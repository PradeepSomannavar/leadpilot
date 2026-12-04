import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR_AND_2_AND = "tests/e2e";
const DIR_APP = "app";

const WILDCARD = "*";

const ABSENCE_DELIBERADA = new Map<string, string>([
  ["/404", "error-pages.spec.ts: prova a página de não-encontrado do produto."],
  [
    "/legal/qualquer-outra",
    "error-pages.spec.ts: prova que o vizinho de /legal continua exigindo login — o caminho não pode existir.",
  ],
]);

function routesServidas(): string[][] {
  const achadas: string[][] = [];
  const walk = (dir: string, segments: string[]): void => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {

        const invisible =
          (entry.startsWith("(") && entry.endsWith(")")) || entry.startsWith("@");
        walk(path, invisible ? segments : [...segments, entry]);
      } else if (/^(page|route)\.tsx?$/.test(entry)) {
        achadas.push(segments);
      }
    }
  };
  walk(DIR_APP, []);
  return achadas;
}


function pathDoGoto(literal: string): string | null {
  const withWildcard = literal.replace(/\$\{[^}]*\}/g, WILDCARD);

  const withoutBase = withWildcard.startsWith(WILDCARD) ? withWildcard.slice(WILDCARD.length) : withWildcard;
  if (!withoutBase.startsWith("/")) return null;
  return withoutBase.split("?")[0]!.split("#")[0]!;
}

function homeSegment(target: string, ofRoute: string): boolean {
  if (ofRoute.startsWith("[")) return true;
  if (target.includes(WILDCARD)) return false;
  return target === ofRoute;
}

function hasOwner(path: string, routes: string[][]): boolean {
  const target = path.split("/").filter(Boolean);
  return routes.some((route) => {
    const last = route[route.length - 1] ?? "";
    if (last.startsWith("[...") || last.startsWith("[[...")) {
      const fixed = route.slice(0, -1);
      return target.length >= fixed.length && fixed.every((segment, i) => homeSegment(target[i]!, segment));
    }
    if (route.length !== target.length) return false;
    return route.every((segment, i) => homeSegment(target[i]!, segment));
  });
}

interface Navigation {
  arquivo: string;
  linha: number;
  caminho: string;
}

function navigationsSpecs(): Navigation[] {
  const achadas: Navigation[] = [];
  const specs = readdirSync(DIR_AND_2_AND)
    .filter((f) => f.endsWith(".spec.ts"))
    .sort();
  for (const file of specs) {
    const source = readFileSync(join(DIR_AND_2_AND, file), "utf8");
    for (const m of source.matchAll(/\.goto\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g)) {
      const path = pathDoGoto(m[2]!);
      if (path === null) continue;
      achadas.push({ arquivo: file, linha: source.slice(0, m.index).split("\n").length, caminho: path });
    }
  }
  return achadas;
}

describe("all e2e spec navigation points to a route that exists", () => {
  const routes = routesServidas();
  const navigations = navigationsSpecs();

  it("finds routes and navigations — empty probe would measure nothing", () => {
    expect(routes.length).toBeGreaterThan(50);
    expect(navigations.length).toBeGreaterThan(50);
  });

  it("no spec navigates to a path that the App Router does not serve", () => {
    const orfas = navigations
      .filter((n) => !ABSENCE_DELIBERADA.has(n.caminho))
      .filter((n) => !hasOwner(n.caminho, routes))
      .map((n) => `${DIR_AND_2_AND}/${n.arquivo}:${n.linha} → ${n.caminho}`);
    expect(orfas).toEqual([]);
  });

  it("the list of deliberate absences does not contain the path that came into existence", () => {
    const alreadyExist = [...ABSENCE_DELIBERADA.keys()].filter((c) => hasOwner(c, routes));
    expect(alreadyExist).toEqual([]);
  });
});
