import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

describe("installation behavior form — optional defaults survive local renames", () => {
  it("keeps the null subscription default when the local binding is aliased", () => {
    const file = "app/admin/(protected)/sistema/_form.tsx";
    const source = ts.createSourceFile(
      file,
      readFileSync(join(process.cwd(), file), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const form = source.statements.find(
      (node): node is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(node) && node.name?.text === "FormularioDeComportamento",
    );
    const binding = form?.parameters[0]?.name;
    expect(binding && ts.isObjectBindingPattern(binding)).toBe(true);
    if (!binding || !ts.isObjectBindingPattern(binding)) return;

    const subscription = binding.elements.find((element) => {
      const key = element.propertyName ?? element.name;
      return ts.isIdentifier(key) && key.text === "assinatura";
    });
    expect(subscription, "the public subscription prop must remain available").toBeDefined();
    expect(
      subscription?.initializer?.kind,
      "renaming a destructured local must not remove its default value",
    ).toBe(ts.SyntaxKind.NullKeyword);
  });
});
