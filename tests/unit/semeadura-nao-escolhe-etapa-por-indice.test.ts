import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();


const DIRETORIOS = ["tests/e2e", "scripts"];


const SPEC = "tests/e2e/inbox-quem-manda.spec.ts";
const MODULE_OF_RULE = "lib/leads/nascimento-do-lead";

function filesTypeScript(relativo: string): string[] {
  const absoluto = path.join(ROOT, relativo);
  const achados: string[] = [];
  for (const entry of readdirSync(absoluto, { withFileTypes: true })) {
    const rel = path.join(relativo, entry.name);
    if (entry.isDirectory()) {
      achados.push(...filesTypeScript(rel));
      continue;
    }
    if (/\.tsx?$/.test(entry.name)) achados.push(rel);
  }
  return achados;
}

function rowsThatIndexamCrmStages(source: string, name: string): number[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  const rows: number[] = [];

  const visitar = (inValue: ts.Node): void => {
    if (ts.isElementAccessExpression(inValue)) {


      const target = inValue.expression.getText(file);
      const index = inValue.argumentExpression;
      if (/crm_stages$/.test(target) && index && ts.isNumericLiteral(index)) {
        rows.push(file.getLineAndCharacterOfPosition(inValue.getStart(file)).line + 1);
      }
    }
    ts.forEachChild(inValue, visitar);
  };

  visitar(file);
  return rows;
}

describe("business seeding in e2e", () => {
  it("no tests/e2e nor script files take the step by index of the embed", () => {
    const ofensores = DIRETORIOS.flatMap((dir) => filesTypeScript(dir))
      .map((rel) => ({ rel, linhas: rowsThatIndexamCrmStages(readFileSync(path.join(ROOT, rel), "utf8"), rel) }))
      .filter(({ linhas: rows }) => rows.length > 0)
      .map(({ rel, linhas: rows }) => `${rel}:${rows.join(",")}`);

    expect(ofensores).toEqual([]);
  });

  it("the inbox spec sows the business according to the product's rules, not through its own consultation", () => {
    const source = readFileSync(path.join(ROOT, SPEC), "utf8");


    expect(source).toContain(`import { funilDeEntrada } from "../../${MODULE_OF_RULE}";`);
    expect(source).toContain("await funilDeEntrada(admin, creds.org_id)");


    expect(source).not.toMatch(/\.from\("crm_stages"\)/);
  });
});
