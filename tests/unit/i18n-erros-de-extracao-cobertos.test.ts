import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";


const ROOT = process.cwd();
const DOCUMENT = join(ROOT, "lib/ai/rag/ingest/documento.ts");
const WORKER_INDEXADOR = join(ROOT, "workers/rag-indexer.ts");
const ROUTE_UPLOAD = join(ROOT, "app/api/v1/ai/knowledge/sources/upload/route.ts");

type KeyFound = { chave: string; local: string };

function textEstatico(expr: ts.Expression): string | null {
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return expr.text;
  if (ts.isParenthesizedExpression(expr)) return textEstatico(expr.expression);
  if (
    ts.isBinaryExpression(expr) &&
    expr.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = textEstatico(expr.left);
    const right = textEstatico(expr.right);
    return left !== null && right !== null ? left + right : null;
  }
  return null;
}

function messagesErrorExtraction(file: string): {
  chaves: KeyFound[];
  dinamicas: string[];
} {
  const src = readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const rel = relative(ROOT, file).split(sep).join("/");
  const keys: KeyFound[] = [];
  const dynamic: string[] = [];

  const visit = (inValue: ts.Node): void => {
    if (
      ts.isNewExpression(inValue) &&
      ts.isIdentifier(inValue.expression) &&
      inValue.expression.text === "ExtractionError"
    ) {
      const first = inValue.arguments?.[0];
      const row = source.getLineAndCharacterOfPosition(inValue.getStart()).line + 1;
      const local = `${rel}:${row}`;
      const key = first ? textEstatico(first) : null;
      if (key === null) dynamic.push(local);
      else keys.push({ chave: key, local });
    }
    ts.forEachChild(inValue, visit);
  };

  visit(source);
  return { chaves: keys, dinamicas: dynamic };
}

describe("extraction errors arriving on the screen", () => {
  it("every ErroDeExtracao message is a stable key, never runtime text", () => {
    const dynamic = [DOCUMENT, WORKER_INDEXADOR].flatMap(
      (file) => messagesErrorExtraction(file).dinamicas,
    );
    expect(
      dynamic,
      "ErroDeExtracao chega à rota de upload e vira texto visível; mensagem dinâmica não pode ser chave de tradução",
    ).toEqual([]);
  });


  it("the upload route translates the ExtractionError message before responding", () => {
    const route = readFileSync(ROUTE_UPLOAD, "utf8");
    expect(route).toMatch(
      /err instanceof ExtractionError[\s\S]{0,800}t\(err\.message\)/,
    );
  });
});
