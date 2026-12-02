import { readFileSync } from "node:fs";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { PONTOS_DE_IA } from "@/lib/ai/pontos/registro";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const CALL = /ponto:\s*["']([a-z_]+)["']/g;


function callers(): Map<string, { arquivo: string; fonte: string }[]> {
  const map = new Map<string, { arquivo: string; fonte: string }[]>();
  for (const abs of arquivosDeCodigo(["lib/ai/decisao"])) {
    const source = readFileSync(abs, "utf8");
    for (const m of source.matchAll(CALL)) {
      const list = map.get(m[1]!) ?? [];
      list.push({ arquivo: caminhoRelativo(abs), fonte: source });
      map.set(m[1]!, list);
    }
  }
  return map;
}

function pointsOfCalls(source: string): Array<string | null> {
  const tree = ts.createSourceFile("x.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const achadas: Array<string | null> = [];
  const visitar = (inValue: ts.Node): void => {
    const name = ts.isCallExpression(inValue)
      ? ts.isIdentifier(inValue.expression)
        ? inValue.expression.text
        : ts.isPropertyAccessExpression(inValue.expression)
          ? inValue.expression.name.text
          : null
      : null;
    if (ts.isCallExpression(inValue) && name === "decidirNoPonto") {
      const entry = inValue.arguments[0];
      if (entry === undefined || !ts.isObjectLiteralExpression(entry)) {
        achadas.push("?");
      } else {
        const point = entry.properties.find(
          (p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText(tree) === "ponto",
        );
        const spreads = entry.properties.some((p) => ts.isSpreadAssignment(p));
        if (point === undefined) achadas.push(spreads ? "?" : null);
        else achadas.push(ts.isPropertyAssignment(point) && ts.isStringLiteralLike(point.initializer) ? point.initializer.text : "?");
      }
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(tree);
  return achadas;
}

const tagged = PONTOS_DE_IA.filter((p) => p.decisaoRapida !== undefined);
const byPoint = callers();

describe("quick decision: registration × Jev's caller", () => {
  it("there is a point marked and there is a caller (positive control)", () => {
    expect(tagged.map((p) => p.id)).toContain("sentiment_classify");
    expect(byPoint.has("sentiment_classify")).toBe(true);
  });

  it("every marked point has a caller, who asks the declared primitive", () => {
    const withoutCaller = tagged
      .filter((p) => {
        const who = byPoint.get(p.id) ?? [];
        const type = new RegExp(`tipo:\\s*["']${p.decisaoRapida!.primitiva}["']`);
        return !who.some((c) => type.test(c.fonte));
      })
      .map((p) => `${p.id} (${p.decisaoRapida!.primitiva})`);
    expect(withoutCaller, "ponto que a tela vai oferecer ao Jev sem ninguém chamá-lo").toEqual([]);
  });

  it("every Jev caller is at a marked point", () => {
    const idsTagged = new Set(tagged.map((p) => p.id));
    const orfaos = [...byPoint.entries()]
      .filter(([id]) => !idsTagged.has(id))
      .map(([id, who]) => `${id} (em ${who.map((c) => c.arquivo).join(", ")})`);
    expect(orfaos, "o Jev decide num ponto que a tela não mostra").toEqual([]);
  });

  it("each caller's module has people using it outside of lib/ai/decision", () => {
    const out = arquivosDeCodigo(["app", "lib", "workers", "components", "hooks"])
      .map(caminhoRelativo)
      .filter((c) => !c.startsWith("lib/ai/decisao/"))
      .map((c) => readFileSync(c, "utf8"));
    const withoutConsumer = tagged.flatMap((p) =>
      (byPoint.get(p.id) ?? [])
        .map((c) => c.arquivo.replace(/\.tsx?$/, ""))

        .filter((module) => !out.some((source) => source.includes(`"@/${module}"`) || source.includes(`'@/${module}'`)))
        .map((module) => `${p.id} (${module})`),
    );
    expect(withoutConsumer, "o Jev é chamado num módulo que nenhum worker ou rota importa").toEqual([]);
  });

  it("the fence reads the point of each call on the tree (synthetic sabotage)", () => {
    expect(pointsOfCalls(`decidirNoPonto({ ponto: "sentiment_classify", perguntas })`)).toEqual(["sentiment_classify"]);
    expect(pointsOfCalls(`decidirNoPonto({ organizationId, perguntas }, deps)`)).toEqual([null]);
    expect(pointsOfCalls(`decidirNoPonto({ ponto: qual, perguntas })`)).toEqual(["?"]);
    expect(pointsOfCalls(`decidirNoPonto(entrada)`)).toEqual(["?"]);
    expect(pointsOfCalls(`seam.decidirNoPonto({ ponto: "intent_router" })`)).toEqual(["intent_router"]);
    expect(pointsOfCalls(`decidirNoPonto({ ...base, perguntas })`)).toEqual(["?"]);

    expect(pointsOfCalls(`// decidirNoPonto({ ponto: "x" })\nconst y = 1;`)).toEqual([]);
  });

  const raizes = arquivosDeCodigo(["app", "lib", "workers", "components", "hooks"])
    .map(caminhoRelativo)
    .filter((c) => c !== "lib/ai/decisao/ponto.ts")
    .map((c) => ({ arquivo: c, chamadas: pointsOfCalls(readFileSync(c, "utf8")) }))
    .filter((c) => c.chamadas.length > 0);

  it("decideOnPoint called from any root falls on a marked point — or, without a point, in the tasks", () => {
    const idsTagged = new Set(tagged.map((p) => p.id));
    const soltos = raizes
      .filter((r) => r.chamadas.some((point) => point !== null && !idsTagged.has(point)))
      .map((r) => r.arquivo);
    expect(raizes.length, "a varredura não enxergou chamada nenhuma").toBeGreaterThan(2);
    expect(soltos, "chamada ao Jev sem ponto marcado (ou com o ponto numa variável)").toEqual([]);
  });

  it("the module that calls without a period has people using it outside of lib/ai/decisao", () => {
    const withoutPoint = raizes.filter((r) => r.chamadas.includes(null)).map((r) => r.arquivo);
    expect(withoutPoint, "a chamada sem ponto dos pedidos do cliente (controle positivo)").toContain("lib/ai/decisao/pedidos.ts");
    const out = arquivosDeCodigo(["app", "lib", "workers", "components", "hooks"])
      .map(caminhoRelativo)
      .filter((c) => !c.startsWith("lib/ai/decisao/"))
      .map((c) => readFileSync(c, "utf8"));
    const withoutConsumer = withoutPoint
      .map((c) => c.replace(/\.tsx?$/, ""))
      .filter((module) => !out.some((source) => source.includes(`"@/${module}"`) || source.includes(`'@/${module}'`)));
    expect(withoutConsumer, "o Jev é chamado num módulo que nenhum worker ou rota importa").toEqual([]);
  });

  it("what the screen says about Jev is written for non-engineers", () => {
    const jargao = /\b(401|403|429|HTTP|timeout|token|prompt|API|score|provider)\b/i;
    const technical = tagged
      .filter((p) => jargao.test(p.decisaoRapida!.oQueOJevFaz))
      .map((p) => p.id);
    expect(technical).toEqual([]);
  });
});
