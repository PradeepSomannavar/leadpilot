import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { EXTENSION_PERMISSIONS } from "@/lib/extensions/capabilities";
import { portName } from "@/lib/extensions/entry-points-readable";

const ROOT = join(__dirname, "..", "..");

const FILES = [
  "components/extensions/ExtensionCatalog.tsx",
  "components/extensions/ExtensionGuide.tsx",
  "components/extensions/InstalledExtensionCard.tsx",
  "components/extensions/ExtensionsManager.tsx",
  "components/shell/NavHub.tsx",
];

const NAMES = EXTENSION_PERMISSIONS.map(portName);


function textsLiterals(path: string): string[] {
  const origin = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const achados: string[] = [];
  const visitar = (inValue: ts.Node) => {
    if (ts.isStringLiteral(inValue) || ts.isNoSubstitutionTemplateLiteral(inValue)) achados.push(inValue.text);
    else if (ts.isTemplateExpression(inValue)) {
      achados.push(inValue.head.text, ...inValue.templateSpans.map((s) => s.literal.text));
    } else if (ts.isJsxText(inValue)) achados.push(inValue.text);
    ts.forEachChild(inValue, visitar);
  };
  ts.forEachChild(origin, visitar);
  return achados;
}

function statesPort(text: string): boolean {
  return NAMES.some((name) => text.includes(`Abre ${name}`));
}

describe("the screen does not state fixed port", () => {
  it.each(FILES)("%s does not name a port in literal text", (relativo) => {
    const suspeitos = textsLiterals(join(ROOT, relativo)).filter(statesPort);
    expect(
      suspeitos,
      "a frase da porta sai de portasLegiveis(), nunca de literal na tela",
    ).toEqual([]);
  });

  it("positive control: the probe SEES the sentence when it is a literal", () => {

    const path = join(ROOT, "tests", "unit", "__sonda-porta-fixa.tsx");
    writeFileSync(path, `export const x = t("Abre ${NAMES[0]}; não lê seus dados.");\n`);
    try {
      expect(textsLiterals(path).filter(statesPort).length).toBeGreaterThan(0);
    } finally {
      rmSync(path, { force: true });
    }
  });

  it("negative control: comment that mentions the phrase NOT accused", () => {
    const path = join(ROOT, "tests", "unit", "__sonda-comentario.tsx");
    writeFileSync(path, `// antes dizia "Abre ${NAMES[0]}" e virou portasLegiveis()\nexport const y = 1;\n`);
    try {
      expect(textsLiterals(path).filter(statesPort)).toEqual([]);
    } finally {
      rmSync(path, { force: true });
    }
  });
});
