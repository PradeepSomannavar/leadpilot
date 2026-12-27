import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const AREAS = ["lib", "app", "workers", "supabase/migrations", "scripts"];
const IGNORED = new Set(["node_modules", ".next", "dist"]);


function rel(abs: string): string {
  return relative(ROOT, abs).split(sep).join("/");
}

function files(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (IGNORED.has(name)) continue;
    const p = join(dir, name);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) files(p, out);
    else if (/\.(ts|tsx|sql)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const SOURCES = AREAS.flatMap((a) => files(join(ROOT, a)));

function columnsThatAcceptInfinite(): Set<string> {
  const achadas = new Set<string>();
  const rx = /([a-z_][a-z0-9_]{2,})\s*=\s*'infinity'/gi;
  for (const file of SOURCES) {
    const src = readFileSync(file, "utf8");
    let m: RegExpExecArray | null;
    while ((m = rx.exec(src)) !== null) achadas.add(m[1]!.toLowerCase());
  }
  return achadas;
}

function subtracoesDe(column: string): RegExp {
  return new RegExp(
    String.raw`(?:\b${column}\b[\s)]*-\s*now\s*\(\s*\)` +
      String.raw`|now\s*\(\s*\)\s*-[\s(]*\b${column}\b` +
      String.raw`|\bage\s*\(\s*[^)]*\b${column}\b)`,
    "i",
  );
}

function hasClampOfTimestamp(excerpt: string, column: string): boolean {
  const rx = new RegExp(
    String.raw`least\s*\(\s*(?:min\s*\(\s*)?\b${column}\b`,
    "i",
  );
  return rx.test(excerpt);
}

describe("timestamp arithmetic on column that accepts 'infinity'", () => {
  const columns = columnsThatAcceptInfinite();

  it("the scan FINDS the columns that accept infinity — otherwise the gate is vacuum", () => {
    expect(
      columns.size,
      "nenhuma coluna com 'infinity' encontrada — a varredura ficou cega",
    ).toBeGreaterThan(0);
    expect(columns).toContain("run_after");
  });

  it("scan a number of files compatible with the repo", () => {
    expect(SOURCES.length, "a caminhada de arquivos não achou fontes").toBeGreaterThan(300);
  });

  it("no raw subtraction — the clamp comes BEFORE, in the timestamp", () => {
    const infratores: string[] = [];

    for (const file of SOURCES) {
      const src = readFileSync(file, "utf8");
      const rows = src.split("\n");

      for (const column of columns) {
        if (!src.includes(column)) continue;
        const rx = subtracoesDe(column);

        rows.forEach((row, i) => {
          const withoutComment = row.replace(/--.*$/, "").replace(/^\s*\*.*$/, "");
          if (!rx.test(withoutComment)) return;



          const vizinhanca = rows.slice(Math.max(0, i - 3), i + 2).join(" ");
          if (hasClampOfTimestamp(vizinhanca, column)) return;

          infratores.push(`${rel(file)}:${i + 1} → ${column} (${withoutComment.trim().slice(0, 70)})`);
        });
      }
    }

    expect(
      infratores,
      "Conta de tempo sobre coluna que aceita 'infinity'.\n" +
        "Em Postgres 15 e 16 isso é ERRO DO SERVIDOR — `cannot subtract infinite\n" +
        "timestamps` — e derruba o caminho inteiro, não devolve um valor estranho.\n" +
        "Clampe o TIMESTAMP antes de subtrair:\n" +
        "  least(<coluna>, now() + interval '1 day') - now()\n" +
        "Clampar o RESULTADO (`least(extract(...), teto)`) NÃO serve: a subtração\n" +
        "estoura antes de o clamp rodar. Ver lib/agent-engine/queue/queue.ts.",
    ).toEqual([]);
  });
});
