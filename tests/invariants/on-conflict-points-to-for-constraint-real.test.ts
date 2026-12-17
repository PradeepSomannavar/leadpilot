import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ROOT = process.cwd();


interface Use {
  arquivo: string;
  tabela: string;
  colunas: string[];
}

function filesOfRepo(): string[] {
  return execFileSync("git", ["ls-files", "lib", "app", "workers", "scripts"], {
    encoding: "utf8",
    cwd: ROOT,
  })
    .split("\n")
    .filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f));
}

function usosOf(file: string): { usos: Use[]; naoResolvidos: string[] } {
  const text = readFileSync(join(ROOT, file), "utf8");
  const usos: Use[] = [];
  const notResolved: string[] = [];

  const re = /onConflict:\s*"([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const before = text.slice(0, m.index);
    const from = [...before.matchAll(/\.from\(\s*"([a-z0-9_]+)"(?:\s+as\s+\w+)?\s*\)/g)].pop();
    const columns = (m[1] ?? "")
      .split(",")
      .map((c) => c.trim())
      .filter((c) => c.length > 0);
    if (!from) {
      notResolved.push(`${file}: onConflict "${m[1]}" sem .from() antes`);
      continue;
    }
    usos.push({ arquivo: file, tabela: from[1] as string, colunas: columns });
  }
  return { usos, naoResolvidos: notResolved };
}


function setsUnique(table: string): string[][] {
  const out = sql(`
    select string_agg(a.attname, ',' order by a.attname)
      from pg_class t
      join pg_index i on i.indrelid = t.oid
      join pg_attribute a on a.attrelid = t.oid and a.attnum = any(i.indkey)
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public'
       and t.relname = '${table}'
       and i.indisunique
     group by i.indexrelid;
  `);
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((l) => l.split(",").map((c) => c.trim()).sort());
}

describe("onConflict × constraints reais", () => {
  const files = filesOfRepo();
  const all = files.map(usosOf);
  const usos = all.flatMap((t) => t.usos);
  const notResolved = all.flatMap((t) => t.naoResolvidos);

  it("SEES scan uses — positive control", () => {
    expect(usos.length, "a varredura não achou nenhum onConflict — instrumento quebrado").toBeGreaterThan(10);
  });

  it("every onConflict resolves its table", () => {
    expect(notResolved, "usos que a varredura não soube atribuir a uma tabela").toEqual([]);
  });

  it("every onConflict matches a unique constraint that exists in the database", () => {
    const quebrados: string[] = [];

    for (const use of usos) {
      const sets = setsUnique(use.tabela);
      if (sets.length === 0) {
        quebrados.push(`${use.arquivo}: tabela "${use.tabela}" não tem NENHUM índice único`);
        continue;
      }
      const target = [...use.colunas].sort();
      const matches = sets.some(
        (c) => c.length === target.length && c.every((col, i) => col === target[i]),
      );
      if (!matches) {
        quebrados.push(
          `${use.arquivo}: ON CONFLICT (${use.colunas.join(", ")}) em "${use.tabela}" — ` +
            `únicos disponíveis: ${sets.map((c) => `(${c.join(", ")})`).join(" | ")}`,
        );
      }
    }

    expect(
      quebrados,
      "\nUm ON CONFLICT sem constraint correspondente NÃO é erro de compilação:\n" +
        "o Postgres recusa a instrução e o upsert falha no primeiro conflito real,\n" +
        "que costuma acontecer em produção. Foi assim que a ingestão de conversas\n" +
        "gravou ZERO trechos por meses.\n" +
        `${quebrados.join("\n")}\n`,
    ).toEqual([]);
  });

  it("CONTROL: an invented target is failed by the same instrument", () => {


    const sets = setsUnique("ai_chunks");
    const invented = ["organization_id", "kb_version_id", "content_hash"].sort();
    const matches = sets.some(
      (c) => c.length === invented.length && c.every((col, i) => col === invented[i]),
    );
    expect(matches, "o alvo que a ingestão de conversas usava passou como válido").toBe(false);
  });
});
