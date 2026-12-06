// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const PATH = "app/api/v1/messages/_handler.ts";
const source = ts.createSourceFile(
  PATH,
  readFileSync(join(process.cwd(), PATH), "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);

function calls(name: string): ts.CallExpression[] {
  const achadas: ts.CallExpression[] = [];
  const visit = (inValue: ts.Node): void => {
    if (ts.isCallExpression(inValue) && inValue.expression.getText(source) === name) achadas.push(inValue);
    ts.forEachChild(inValue, visit);
  };
  visit(source);
  return achadas;
}

describe("original attachment name arrives on submission (#4457)", () => {
  it("the handler takes the SEND name passing the original name and the storage_path", () => {
    const withTwoArguments = calls("outboundAttachmentName").map((inValue) =>
      inValue.arguments.map((a) => a.getText(source)).join(", "),
    );

    expect(withTwoArguments).toContain("input.media_filename, input.media_storage_path");
  });

  it("the random bucket basename does not become the document name again", () => {
    const doBasename = calls("input.media_storage_path.split").map((inValue) => inValue.getText(source));

    expect(doBasename).toEqual([]);
  });
});
