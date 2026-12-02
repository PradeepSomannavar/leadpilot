import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const BASELINE = readFileSync(join(ROOT, "supabase/baseline.sql"), "utf8");

const DIRETORIOS = ["tests", "scripts"];
const EXTENSIONS = [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs", ".sh", ".py"];
const PRAGMA = "sonda-do-baseline: primeira-de-proposito";


export type Ancoragem = {
  linha: number;
  metodo: string;
  literal: string;

  repeticoes: number;

  declarada: boolean;
  razao: string;
};

function filesOf(dir: string): string[] {
  const achados: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git" || name === ".next") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) achados.push(...filesOf(path));
    else if (EXTENSIONS.some((e) => name.endsWith(e))) achados.push(path);
  }
  return achados;
}

export function identificadoresLigados(source: string): Set<string> {
  const ids = new Set<string>();
  const re = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]*)?=\s*/g;
  for (const m of source.matchAll(re)) {
    const end = m.index! + m[0]!.length;
    if (source.slice(end, end + 300).includes("baseline.sql")) ids.add(m[1]!);
  }
  return ids;
}


function endDoLiteral(source: string, opens: number): { fim: number; ehRegex: boolean } {
  const q = source[opens]!;
  if (q !== "/") return { fim: source.indexOf(q, opens + 1), ehRegex: false };
  let i = opens + 1;
  let insideOfClass = false;
  while (i < source.length) {
    const c = source[i]!;
    if (c === "\\") i += 2;
    else if (c === "[") {
      insideOfClass = true;
      i += 1;
    } else if (c === "]") {
      insideOfClass = false;
      i += 1;
    } else if (c === "/" && !insideOfClass) break;
    else i += 1;
  }
  return { fim: i, ehRegex: true };
}


export function repeticoesDe(literal: string, isRegex: boolean, flags: string): number {
  if (!isRegex) return BASELINE.split(literal).length - 1;
  const global = flags.includes("m") ? "gm" : "g";
  try {
    return BASELINE.match(new RegExp(literal, global))?.length ?? 0;
  } catch {
    return 0;
  }
}


export function varrer(source: string): Ancoragem[] {
  const ids = identificadoresLigados(source);
  if (ids.size === 0) return [];
  const rows = source.split("\n");
  const defeitos: Ancoragem[] = [];
  const re =
    /([A-Za-z_$][\w$]*)\s*\.\s*(indexOf|lastIndexOf|search|match|matchAll)\s*\(\s*([/'`"])/g;

  for (const m of source.matchAll(re)) {
    const [receptor, metodo] = [m[1]!, m[2]!];
    if (!ids.has(receptor)) continue;
    const opens = m.index! + m[0]!.length - 1;
    const { fim: end, ehRegex: isRegex } = endDoLiteral(source, opens);
    if (end <= opens) continue;
    const literal = source.slice(opens + 1, end);
    const rest = source.slice(end + 1);
    const flags = isRegex ? (/^[gimsuy]*/.exec(rest)?.[0] ?? "") : "";
    const closes = rest.indexOf(")");



    const withOffset = (metodo === "indexOf") && closes > 0 && rest.slice(0, closes).includes(",");
    if (metodo === "lastIndexOf" || metodo === "matchAll" || withOffset) continue;
    if (metodo === "match" && flags.includes("g")) continue;

    const row = source.slice(0, m.index).split("\n").length;
    const textOfRow = rows[row - 1] ?? "";
    const previous = rows[row - 2] ?? "";
    const declaration = textOfRow.includes(PRAGMA) ? textOfRow : previous.includes(PRAGMA) ? previous : "";
    const reason = declaration.slice(declaration.indexOf(PRAGMA) + PRAGMA.length).replace(/^\s*—?\s*/, "").trim();
    const repetitions = repeticoesDe(literal, isRegex, flags);


    if (repetitions <= 1) continue;
    defeitos.push({ linha: row, metodo, literal, repeticoes: repetitions, declarada: declaration !== "", razao: reason });
  }
  return defeitos;
}

describe("baseline probe anchors to the LAST definition (CLAUDE.md, item 10)", () => {
  it("the instrument is alive: find a reader, find an anchor and count repetition", () => {


    const source = [
      'const baseline = ler("supabase/baseline.sql");',
      'const morta = baseline.indexOf("create or replace function public.fn_meet_action");',
      'const viva = baseline.lastIndexOf("create or replace function public.fn_meet_action");',
      'const todas = [...baseline.matchAll(/create or replace function public\\.fn_meet_action/g)];',
      'const recortado = morta > 0 ? baseline.slice(morta) : "";',
      'const dentroDaFatia = recortado.indexOf("create or replace function public.fn_meet_action");',
      'const comDeslocamento = baseline.indexOf("create or replace function public.fn_meet_action", viva);',
    ].join("\n");

    const achadas = varrer(source);
    expect(achadas, "a varredura devia achar a âncora de PRIMEIRA do instrumento").toHaveLength(1);
    expect(achadas[0]!.linha).toBe(2);
    expect(achadas[0]!.literal).toContain("fn_meet_action");


    expect(achadas[0]!.repeticoes).toBeGreaterThan(1);
    expect(
      (BASELINE.match(/create or replace function public\.fn_meet_action\(/g) ?? []).length,
      "fn_meet_action deixou de ter várias definições: o controle perdeu o objeto",
    ).toBeGreaterThan(1);

    expect(identificadoresLigados(source).size).toBe(1);
  });

  it("the repository is clean: no probe anchors on the first repeated occurrence", () => {
    const defeitos: { onde: string; detalhe: Ancoragem }[] = [];
    const orfas: string[] = [];
    let read = 0;
    let ancorados = 0;

    for (const path of DIRETORIOS.flatMap((d) => filesOf(join(ROOT, d)))) {
      const source = readFileSync(path, "utf8");
      if (!source.includes("baseline.sql")) continue;
      read += 1;
      const where = relative(ROOT, path);


      if (where === relative(ROOT, __filename)) continue;
      const achadas = varrer(source);
      if (identificadoresLigados(source).size > 0) ancorados += 1;
      for (const a of achadas) {
        if (a.declarada && a.razao.length >= 10) continue;
        defeitos.push({ onde: where, detalhe: a });
      }


      if (source.includes(PRAGMA) && achadas.length === 0) orfas.push(where);
    }


    expect(read, "nenhum arquivo lido — o caminhador quebrou").toBeGreaterThan(100);
    expect(ancorados, "nenhum arquivo ancora no conteúdo do baseline").toBeGreaterThan(30);

    expect(
      defeitos.map(
        (d) =>
          `${d.onde}:${d.detalhe.linha} ${d.detalhe.metodo}(${d.detalhe.literal.slice(0, 50)}) ` +
          `casa ${d.detalhe.repeticoes}x — ancore na ÚLTIMA (CLAUDE.md, item 10) ` +
          `ou declare \`${PRAGMA} — <por quê>\``,
      ),
      "sonda ancorada na PRIMEIRA definição mede a definição morta",
    ).toEqual([]);

    expect(orfas, `declaração \`${PRAGMA}\` sem âncora que a justifique`).toEqual([]);
  });
});
