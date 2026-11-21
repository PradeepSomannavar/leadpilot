import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const AREAS = ["lib", "app", "workers", "supabase/migrations", "scripts"];
const IGNORADAS = new Set(["node_modules", ".next", "dist"]);

/** Caminho relativo sempre em barra normal — as mensagens deste gate são lidas. */
function rel(abs: string): string {
  return relative(RAIZ, abs).split(sep).join("/");
}

function arquivos(dir: string, out: string[] = []): string[] {
  let entradas: string[];
  try {
    entradas = readdirSync(dir);
  } catch {
    return out;
  }
  for (const nome of entradas) {
    if (IGNORADAS.has(nome)) continue;
    const p = join(dir, nome);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) arquivos(p, out);
    else if (/\.(ts|tsx|sql)$/.test(nome) && !/\.test\.tsx?$/.test(nome)) out.push(p);
  }
  return out;
}

const FONTES = AREAS.flatMap((a) => arquivos(join(RAIZ, a)));

function colunasQueAceitamInfinito(): Set<string> {
  const achadas = new Set<string>();
  const rx = /([a-z_][a-z0-9_]{2,})\s*=\s*'infinity'/gi;
  for (const arquivo of FONTES) {
    const src = readFileSync(arquivo, "utf8");
    let m: RegExpExecArray | null;
    while ((m = rx.exec(src)) !== null) achadas.add(m[1]!.toLowerCase());
  }
  return achadas;
}

function subtracoesDe(coluna: string): RegExp {
  return new RegExp(
    String.raw`(?:\b${coluna}\b[\s)]*-\s*now\s*\(\s*\)` +
      String.raw`|now\s*\(\s*\)\s*-[\s(]*\b${coluna}\b` +
      String.raw`|\bage\s*\(\s*[^)]*\b${coluna}\b)`,
    "i",
  );
}

function temClampDoTimestamp(trecho: string, coluna: string): boolean {
  const rx = new RegExp(
    String.raw`least\s*\(\s*(?:min\s*\(\s*)?\b${coluna}\b`,
    "i",
  );
  return rx.test(trecho);
}

describe("aritmética de timestamp sobre coluna que aceita 'infinity'", () => {
  const colunas = colunasQueAceitamInfinito();

  it("a varredura ACHA as colunas que aceitam infinito — senão o gate é vácuo", () => {
    expect(
      colunas.size,
      "nenhuma coluna com 'infinity' encontrada — a varredura ficou cega",
    ).toBeGreaterThan(0);
    expect(colunas).toContain("run_after");
  });

  it("varre um número de arquivos compatível com o repo", () => {
    expect(FONTES.length, "a caminhada de arquivos não achou fontes").toBeGreaterThan(300);
  });

  it("nenhuma subtração crua — o clamp vem ANTES, no timestamp", () => {
    const infratores: string[] = [];

    for (const arquivo of FONTES) {
      const src = readFileSync(arquivo, "utf8");
      const linhas = src.split("\n");

      for (const coluna of colunas) {
        if (!src.includes(coluna)) continue;
        const rx = subtracoesDe(coluna);

        linhas.forEach((linha, i) => {
          const semComentario = linha.replace(/--.*$/, "").replace(/^\s*\*.*$/, "");
          if (!rx.test(semComentario)) return;

          // A subtração pode estar quebrada em várias linhas (é SQL formatado).
          // Olho a vizinhança para achar o clamp.
          const vizinhanca = linhas.slice(Math.max(0, i - 3), i + 2).join(" ");
          if (temClampDoTimestamp(vizinhanca, coluna)) return;

          infratores.push(`${rel(arquivo)}:${i + 1} → ${coluna} (${semComentario.trim().slice(0, 70)})`);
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
