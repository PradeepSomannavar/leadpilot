import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import ts from "typescript";

const INBOUND = join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts");
const CLASSIFICADORES = ["classifyStage", "classifyJailbreak", "perguntarManipulacaoAoJev"] as const;

function paralelismoOfClassificadores(text: string) {
  const ast = ts.createSourceFile("inbound.ts", text, ts.ScriptTarget.Latest, true);
  const achados: Array<{ nome: string; promiseAll: ts.CallExpression | null }> = [];

  const andPromiseAll = (n: ts.Node): n is ts.CallExpression =>
    ts.isCallExpression(n) &&
    ts.isPropertyAccessExpression(n.expression) &&
    ts.isIdentifier(n.expression.expression) &&
    n.expression.expression.text === "Promise" &&
    n.expression.name.text === "all";

  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      (CLASSIFICADORES as readonly string[]).includes(node.expression.text)
    ) {
      let current: ts.Node = node;
      while (
        current.parent &&
        (ts.isParenthesizedExpression(current.parent) || ts.isConditionalExpression(current.parent))
      ) {
        current = current.parent;
      }
      const array = current.parent;
      const call = array && ts.isArrayLiteralExpression(array) ? array.parent : undefined;
      const savedIn =
        ts.isVariableDeclaration(current.parent) &&
        ts.isIdentifier(current.parent.name) &&
        ts.isVariableDeclarationList(current.parent.parent) &&
        (current.parent.parent.flags & ts.NodeFlags.Const) !== 0
          ? current.parent
          : null;
      achados.push({
        nome: node.expression.text,
        promiseAll:
          call && andPromiseAll(call)
            ? call
            : savedIn
              ? promiseAllOfConst((savedIn.name as ts.Identifier).text, savedIn.end)
              : null,
      });
    }
    ts.forEachChild(node, visit);
  };

  function promiseAllOfConst(name: string, since: number): ts.CallExpression | null {
    let find: ts.CallExpression | null = null;
    let expectedBefore = false;
    const search = (n: ts.Node) => {
      if (ts.isIdentifier(n) && n.text === name && n.pos >= since) {
        const pai = n.parent;
        if (ts.isArrayLiteralExpression(pai) && andPromiseAll(pai.parent)) find ??= pai.parent;

        else if (ts.isAwaitExpression(pai) && find === null) expectedBefore = true;
      }
      ts.forEachChild(n, search);
    };
    search(ast);
    return expectedBefore ? null : find;
  }

  visit(ast);
  return achados;
}

describe("auxiliary shift classifiers — in parallel, never in series", () => {
  const source = readFileSync(INBOUND, "utf8");

  it("each classifier is called exactly once in the round", () => {
    const achados = paralelismoOfClassificadores(source);
    expect(achados.map((a) => a.nome).sort()).toEqual([...CLASSIFICADORES].sort());
  });

  it("they are all elements of the SAME Promise.all", () => {
    const achados = paralelismoOfClassificadores(source);
    expect(achados.every((a) => a.promiseAll !== null)).toBe(true);
    expect(new Set(achados.map((a) => a.promiseAll)).size).toBe(1);
  });

  it("negative control: waiting for one of them alone is accused", () => {


    const sabotado = `${source}\nasync function emSerie() { await classifyJailbreak(a, b, c, d, e); }`;
    const achados = paralelismoOfClassificadores(sabotado);
    expect(achados.filter((a) => a.promiseAll === null).map((a) => a.nome)).toEqual([
      "classifyJailbreak",
    ]);
  });

  it("negative control: the promise stored in a const and expected BEFORE Promise.all is accused", () => {
    const ancora = "    const [stageResultado, jailbreakVerdict, manipulacaoDoJev] = await Promise.all([";
    const sabotado = source.replace(ancora, `    await perguntaAoJev;\n${ancora}`);
    expect(sabotado).not.toBe(source);
    const achados = paralelismoOfClassificadores(sabotado);
    expect(achados.filter((a) => a.promiseAll === null).map((a) => a.nome)).toEqual([
      "perguntarManipulacaoAoJev",
    ]);
  });

  it("negative control: two separate Promise.all (one per classifier) are charged", () => {
    const sabotado = source.replace(
      "const [stageResultado, jailbreakVerdict, manipulacaoDoJev] = await Promise.all([",
      "const [stageResultado] = await Promise.all([",
    );
    expect(sabotado).not.toBe(source);
    const separate = `${sabotado}\nasync function outro() { await Promise.all([classifyStage(a, b, c, d, e)]); }`;
    const achados = paralelismoOfClassificadores(separate);
    expect(new Set(achados.map((a) => a.promiseAll)).size).toBeGreaterThan(1);
  });
});
