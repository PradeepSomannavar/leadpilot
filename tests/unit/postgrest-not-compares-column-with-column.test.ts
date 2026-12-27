import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();


function columnsByTable(): Map<string, Set<string>> {
  const sql = fs.readFileSync(path.join(ROOT, "supabase/baseline.sql"), "utf8");
  const map = new Map<string, Set<string>>();


  const creation = /create table\s+(?:if not exists\s+)?(?:"?public"?\.)?"?([a-z_]+)"?\s*\(([\s\S]*?)\n\);/gi;
  for (const m of sql.matchAll(creation)) {
    const table = m[1] as string;
    const body = m[2] ?? "";
    const cols = map.get(table) ?? new Set<string>();
    for (const row of body.split("\n")) {
      const c = /^\s*"?([a-z][a-z0-9_]*)"?\s+/.exec(row);

      if (c && !/^(constraint|check|unique|primary|foreign|exclude|like)$/.test(c[1] as string)) {
        cols.add(c[1] as string);
      }
    }
    map.set(table, cols);
  }

  const addition =
    /alter table\s+(?:if exists\s+)?(?:"?public"?\.)?"?([a-z_]+)"?\s+add column if not exists\s+"?([a-z][a-z0-9_]*)"?/gi;
  for (const m of sql.matchAll(addition)) {
    const cols = map.get(m[1] as string) ?? new Set<string>();
    cols.add(m[2] as string);
    map.set(m[1] as string, cols);
  }
  return map;
}

const COLUMNS = columnsByTable();

const OPERATORS = "eq|neq|gt|gte|lt|lte|like|ilike";

function filesTs(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : filesTs(p);
    return e.isFile() && (p.endsWith(".ts") || p.endsWith(".tsx")) ? [p] : [];
  });
}

function withoutComments(source: string): string {
  return source
    .split("\n")
    .map((row) => (/^\s*(\/\/|\/\*|\*)/.test(row) ? "" : row))
    .join("\n");
}

interface Find {
  onde: string;
  tabela: string;
  filtro: string;
}

function achados(): Find[] {
  const out: Find[] = [];
  const separate = new RegExp(`\\.(?:${OPERATORS})\\(\\s*"([a-z_]+)"\\s*,\\s*"([a-z_]+)"\\s*\\)`, "g");
  const composto = new RegExp(`([a-z_]+)\\.(?:${OPERATORS})\\.([a-z_]+)`, "g");

  for (const dir of ["app", "lib", "workers", "scripts"]) {
    for (const file of filesTs(path.join(ROOT, dir))) {
      const source = withoutComments(fs.readFileSync(file, "utf8"));
      const rel = path.relative(ROOT, file);
      for (const m of source.matchAll(/\.from\("([a-z_]+)"\)/g)) {
        const table = m[1] as string;
        const cols = COLUMNS.get(table);
        if (!cols) continue;
        const start = m.index ?? 0;

        const next = source.indexOf('.from("', start + 1);
        const point = source.indexOf(";", start);
        const purposes = [next, point].filter((n) => n !== -1);
        const chain = source.slice(start, purposes.length > 0 ? Math.min(...purposes) : source.length);
        const row = source.slice(0, start).split("\n").length;

        for (const f of chain.matchAll(separate)) {
          if (cols.has(f[1] as string) && cols.has(f[2] as string)) {
            out.push({ onde: `${rel}:${row}`, tabela: table, filtro: f[0] as string });
          }
        }
        for (const f of chain.matchAll(composto)) {
          if (cols.has(f[1] as string) && cols.has(f[2] as string)) {
            out.push({ onde: `${rel}:${row}`, tabela: table, filtro: f[0] as string });
          }
        }
      }
    }
  }
  return out;
}

describe("PostgREST: the right side of a filter is value, never column", () => {
  it("the scan read the schema (otherwise it measures empty)", () => {


    expect(COLUMNS.size).toBeGreaterThanOrEqual(100);
    expect(COLUMNS.get("calendar_appointments")?.has("google_synced_at")).toBe(true);
    expect(COLUMNS.get("calendar_appointments")?.has("updated_at")).toBe(true);
    expect(COLUMNS.get("calendar_appointments")?.has("needs_google_push")).toBe(true);
  });

  it("the probe recognizes the exact defect of v1.7.0", () => {
    const cols = COLUMNS.get("calendar_appointments") as Set<string>;
    const composto = new RegExp(`([a-z_]+)\\.(?:${OPERATORS})\\.([a-z_]+)`);
    const m = composto.exec("google_synced_at.is.null,updated_at.gt.google_synced_at");
    expect(m, "a expressão não casou a forma composta do filtro").not.toBeNull();
    expect(cols.has((m as RegExpExecArray)[1] as string)).toBe(true);
    expect(cols.has((m as RegExpExecArray)[2] as string)).toBe(true);
  });

  it("no repo query compares column to column", () => {
    const list = achados().map((a) => `${a.onde} → ${a.tabela}: ${a.filtro}`);
    expect(
      list,
      "O lado DIREITO de um filtro do PostgREST é VALOR LITERAL. Ele tenta " +
        "converter o nome da coluna para o tipo da coluna comparada e recusa a " +
        "consulta INTEIRA — nenhuma linha volta, e o erro só aparece em runtime, " +
        "num log. Foi assim que a ida ao Google nunca aconteceu na v1.7.0. " +
        "Para comparar duas colunas, use coluna GERADA (como " +
        "`calendar_appointments.needs_google_push`, migration 0200) ou uma RPC.",
    ).toEqual([]);
  });
});
