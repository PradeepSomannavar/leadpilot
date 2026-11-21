import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const RAIZ = process.cwd();

/** `.upsert(<algo>, { onConflict: "a,b" })` — a tabela vem do `.from("x")` acima. */
interface Uso {
  arquivo: string;
  tabela: string;
  colunas: string[];
}

function arquivosDoRepo(): string[] {
  return execFileSync("git", ["ls-files", "lib", "app", "workers", "scripts"], {
    encoding: "utf8",
    cwd: RAIZ,
  })
    .split("\n")
    .filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f));
}

function usosDe(arquivo: string): { usos: Uso[]; naoResolvidos: string[] } {
  const texto = readFileSync(join(RAIZ, arquivo), "utf8");
  const usos: Uso[] = [];
  const naoResolvidos: string[] = [];

  const re = /onConflict:\s*"([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto)) !== null) {
    const antes = texto.slice(0, m.index);
    const from = [...antes.matchAll(/\.from\(\s*"([a-z0-9_]+)"(?:\s+as\s+\w+)?\s*\)/g)].pop();
    const colunas = (m[1] ?? "")
      .split(",")
      .map((c) => c.trim())
      .filter((c) => c.length > 0);
    if (!from) {
      naoResolvidos.push(`${arquivo}: onConflict "${m[1]}" sem .from() antes`);
      continue;
    }
    usos.push({ arquivo, tabela: from[1] as string, colunas });
  }
  return { usos, naoResolvidos };
}

/** Conjuntos de colunas que o Postgres aceita em `ON CONFLICT` para a tabela. */
function conjuntosUnicos(tabela: string): string[][] {
  const out = sql(`
    select string_agg(a.attname, ',' order by a.attname)
      from pg_class t
      join pg_index i on i.indrelid = t.oid
      join pg_attribute a on a.attrelid = t.oid and a.attnum = any(i.indkey)
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public'
       and t.relname = '${tabela}'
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
  const arquivos = arquivosDoRepo();
  const todos = arquivos.map(usosDe);
  const usos = todos.flatMap((t) => t.usos);
  const naoResolvidos = todos.flatMap((t) => t.naoResolvidos);

  it("a varredura ENXERGA usos — controle positivo", () => {
    expect(usos.length, "a varredura não achou nenhum onConflict — instrumento quebrado").toBeGreaterThan(10);
  });

  it("todo onConflict resolve a tabela dele", () => {
    expect(naoResolvidos, "usos que a varredura não soube atribuir a uma tabela").toEqual([]);
  });

  it("todo onConflict casa com uma constraint única que existe no banco", () => {
    const quebrados: string[] = [];

    for (const uso of usos) {
      const conjuntos = conjuntosUnicos(uso.tabela);
      if (conjuntos.length === 0) {
        quebrados.push(`${uso.arquivo}: tabela "${uso.tabela}" não tem NENHUM índice único`);
        continue;
      }
      const alvo = [...uso.colunas].sort();
      const casa = conjuntos.some(
        (c) => c.length === alvo.length && c.every((col, i) => col === alvo[i]),
      );
      if (!casa) {
        quebrados.push(
          `${uso.arquivo}: ON CONFLICT (${uso.colunas.join(", ")}) em "${uso.tabela}" — ` +
            `únicos disponíveis: ${conjuntos.map((c) => `(${c.join(", ")})`).join(" | ")}`,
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

  it("CONTROLE: um alvo inventado é reprovado pelo mesmo instrumento", () => {
    // Sem esta metade, "nenhum quebrado" passaria com `conjuntosUnicos`
    // devolvendo lixo, ou com a comparação sempre verdadeira.
    const conjuntos = conjuntosUnicos("ai_chunks");
    const inventado = ["organization_id", "kb_version_id", "content_hash"].sort();
    const casa = conjuntos.some(
      (c) => c.length === inventado.length && c.every((col, i) => col === inventado[i]),
    );
    expect(casa, "o alvo que a ingestão de conversas usava passou como válido").toBe(false);
  });
});
