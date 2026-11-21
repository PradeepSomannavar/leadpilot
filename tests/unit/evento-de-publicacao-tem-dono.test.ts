import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

/** Arquivos versionados que fazem `.from("event_log").insert(` à mão. */
function arquivosComInsertDireto(): string[] {
  const todos = execFileSync("git", ["ls-files", "app", "lib", "workers", "hooks", "components"], {
    cwd: RAIZ,
    encoding: "utf8",
  })
    .split("\n")
    .filter((f) => /\.tsx?$/.test(f));

  return todos.filter((f) => {
    const fonte = readFileSync(join(RAIZ, f), "utf8");
    return /\.from\(\s*["'`]event_log["'`]\s*\)[\s\S]{0,200}?\.insert\(/.test(fonte);
  });
}

describe("evento gravado à mão declara o próprio dono", () => {
  it("existe pelo menos um insert direto em event_log — senão esta cerca não mede nada", () => {
    // Controle de vacuidade: sem ele, um regex quebrado devolve lista vazia e o
    // teste abaixo passa afirmando que está tudo certo.
    expect(arquivosComInsertDireto().length).toBeGreaterThan(0);
  });

  it("todo insert direto em event_log informa entity_kind", () => {
    const faltando: string[] = [];

    for (const arquivo of arquivosComInsertDireto()) {
      const fonte = readFileSync(join(RAIZ, arquivo), "utf8");
      const inserts = fonte.matchAll(
        /\.from\(\s*["'`]event_log["'`]\s*\)[\s\S]{0,200}?\.insert\(\s*(\{[\s\S]*?\n\s*\})\s*\)/g,
      );
      for (const achado of inserts) {
        const corpo = achado[1]!;
        if (!/\bentity_kind\s*:/.test(corpo)) {
          const linha = fonte.slice(0, achado.index).split("\n").length;
          faltando.push(`${arquivo}:${linha}`);
        }
      }
    }

    expect(
      faltando,
      "`event_log.entity_kind` é NOT NULL sem default: o insert viola a constraint e o evento " +
        "nunca é gravado. Como o insert costuma ser `void` + `.then()`, o erro morre num " +
        "console.error e o sistema parece estar registrando.",
    ).toEqual([]);
  });
});
