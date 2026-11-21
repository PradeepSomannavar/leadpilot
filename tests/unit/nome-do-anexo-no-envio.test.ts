// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const CAMINHO = "app/api/v1/messages/_handler.ts";
const fonte = ts.createSourceFile(
  CAMINHO,
  readFileSync(join(process.cwd(), CAMINHO), "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);

function chamadas(nome: string): ts.CallExpression[] {
  const achadas: ts.CallExpression[] = [];
  const visita = (no: ts.Node): void => {
    if (ts.isCallExpression(no) && no.expression.getText(fonte) === nome) achadas.push(no);
    ts.forEachChild(no, visita);
  };
  visita(fonte);
  return achadas;
}

describe("o nome original do anexo chega ao envio (#4457)", () => {
  it("o handler tira o nome do ENVIO passando o nome original e o storage_path", () => {
    const comOsDoisArgumentos = chamadas("nomeDoAnexoParaEnviar").map((no) =>
      no.arguments.map((a) => a.getText(fonte)).join(", "),
    );

    expect(comOsDoisArgumentos).toContain("input.media_filename, input.media_storage_path");
  });

  it("o basename aleatório do bucket não volta a ser o nome do documento", () => {
    const doBasename = chamadas("input.media_storage_path.split").map((no) => no.getText(fonte));

    expect(doBasename).toEqual([]);
  });
});
