// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");

const AREAS = ["app", "lib", "workers", "components", "hooks"];

const CALLERS_ALLOWED = [
  "app/api/v1/webhooks/nuvemshop/customer-data-request/route.ts",
  "app/api/v1/webhooks/nuvemshop/customer-redact/route.ts",
  "app/api/v1/webhooks/nuvemshop/store-redact/route.ts",
];

const NOTICE =
  "caminho novo de pedido de titular: antes, o PDF de acesso precisa cumprir o art. 15.º, n.º 1 " +
  "(alíneas a) a h)) e a cópia completa do n.º 3 do RGPD — ver o doc 88. A trava vale para TODOS os " +
  "países, o Brasil inclusive (decisão do doc 88): um fluxo só de LGPD também espera o PDF; abrir " +
  "exceção para ele é decisão do dono do produto, não deste teste";

function files(dir: string, acc: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, acc);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) acc.push(p);
  }
  return acc;
}

const sources = AREAS.flatMap((area) => files(join(ROOT, area))).map((path) => ({
  rel: relative(ROOT, path).split(sep).join("/"),
  texto: readFileSync(path, "utf8"),
}));

function callersOf(name: string, filesRead: typeof sources): string[] {
  const achados = new Set<string>();
  for (const { rel, texto: text } of filesRead) {
    if (!text.includes(name)) continue;
    const source = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true);
    const visitar = (inValue: ts.Node): void => {
      if (ts.isImportSpecifier(inValue) && inValue.propertyName?.text === name) achados.add(rel);
      if (ts.isCallExpression(inValue)) {
        const target = inValue.expression;
        const called = ts.isPropertyAccessExpression(target) ? target.name.text : target.getText(source);
        if (called === name) achados.add(rel);
      }
      ts.forEachChild(inValue, visitar);
    };
    visitar(source);
  }
  return [...achados].sort();
}

describe("who creates holder request (doc 88)", () => {
  it("createLgpdRequest is called exactly by the 3 Nuvemshop webhooks", () => {
    expect(callersOf("createLgpdRequest", sources), NOTICE).toEqual(CALLERS_ALLOWED);
  });

  it("the only file that writes to lgpd_requests is the repository", () => {

    const escritores = sources
      .filter(({ texto: text }) =>
        /from\(\s*["'`]lgpd_requests["'`]\s*\)\s*\.\s*(insert|upsert)\s*\(/.test(text),
      )
      .map(({ rel }) => rel);
    expect(escritores, NOTICE).toEqual(["lib/lgpd/repository.ts"]);
  });

  it("the probe sees a new caller (positive control)", () => {
    const falseValue = {
      rel: "app/api/v1/lgpd/requests/novo/route.ts",
      texto: 'import { createLgpdRequest } from "@/lib/lgpd/repository";\nawait createLgpdRequest({});',
    };
    expect(callersOf("createLgpdRequest", [...sources, falseValue])).toContain(falseValue.rel);
  });

  it("the probe sees the caller it cares about under another name (positive control)", () => {
    const falseValue = {
      rel: "lib/lgpd/outro-caminho.ts",
      texto: 'import { createLgpdRequest as criarPedido } from "@/lib/lgpd/repository";\nawait criarPedido({});',
    };
    expect(callersOf("createLgpdRequest", [...sources, falseValue])).toContain(falseValue.rel);
  });
});
