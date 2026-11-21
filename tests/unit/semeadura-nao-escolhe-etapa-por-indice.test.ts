import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

/** Onde mora quem semeia dado de e2e. */
const DIRETORIOS = ["tests/e2e", "scripts"];

/** A spec que reprovou o `e2e-parte (3)` e o módulo que ela passou a usar. */
const SPEC = "tests/e2e/inbox-quem-manda.spec.ts";
const MODULO_DA_REGRA = "lib/leads/nascimento-do-lead";

function arquivosTypeScript(relativo: string): string[] {
  const absoluto = path.join(RAIZ, relativo);
  const achados: string[] = [];
  for (const entrada of readdirSync(absoluto, { withFileTypes: true })) {
    const rel = path.join(relativo, entrada.name);
    if (entrada.isDirectory()) {
      achados.push(...arquivosTypeScript(rel));
      continue;
    }
    if (/\.tsx?$/.test(entrada.name)) achados.push(rel);
  }
  return achados;
}

function linhasQueIndexamCrmStages(fonte: string, nome: string): number[] {
  const arquivo = ts.createSourceFile(nome, fonte, ts.ScriptTarget.Latest, true);
  const linhas: number[] = [];

  const visitar = (no: ts.Node): void => {
    if (ts.isElementAccessExpression(no)) {
      // `crm_stages[0]`, `funil.crm_stages?.[0]`, `(x as T)?.crm_stages[0]`:
      // o que importa é o NOME do alvo terminar em `crm_stages`.
      const alvo = no.expression.getText(arquivo);
      const indice = no.argumentExpression;
      if (/crm_stages$/.test(alvo) && indice && ts.isNumericLiteral(indice)) {
        linhas.push(arquivo.getLineAndCharacterOfPosition(no.getStart(arquivo)).line + 1);
      }
    }
    ts.forEachChild(no, visitar);
  };

  visitar(arquivo);
  return linhas;
}

describe("semeadura de negócio no e2e", () => {
  it("nenhum arquivo de tests/e2e nem de scripts pega a etapa por índice do embed", () => {
    const ofensores = DIRETORIOS.flatMap((dir) => arquivosTypeScript(dir))
      .map((rel) => ({ rel, linhas: linhasQueIndexamCrmStages(readFileSync(path.join(RAIZ, rel), "utf8"), rel) }))
      .filter(({ linhas }) => linhas.length > 0)
      .map(({ rel, linhas }) => `${rel}:${linhas.join(",")}`);

    expect(ofensores).toEqual([]);
  });

  it("a spec do inbox semeia o negócio pela regra do produto, não por consulta própria", () => {
    const fonte = readFileSync(path.join(RAIZ, SPEC), "utf8");

    // Importar sem chamar não conta: a semeadura tem de passar pela função.
    expect(fonte).toContain(`import { funilDeEntrada } from "../../${MODULO_DA_REGRA}";`);
    expect(fonte).toContain("await funilDeEntrada(admin, creds.org_id)");

    // E não pode reimplementar a escolha: consulta própria a `crm_stages` here.
    expect(fonte).not.toMatch(/\.from\("crm_stages"\)/);
  });
});
