import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const DIRETORIOS = ["app", "lib", "components", "hooks", "workers"];

function filesTs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === "node_modules" || e.name.startsWith(".")) return [];
    const path = join(dir, e.name);
    if (e.isDirectory()) return filesTs(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

function hasDiretivaUseServer(file: ts.SourceFile): boolean {
  for (const st of file.statements) {
    if (!ts.isExpressionStatement(st) || !ts.isStringLiteral(st.expression)) return false;
    if (st.expression.text === "use server") return true;
  }
  return false;
}

const isAsync = (inValue: ts.Node): boolean =>
  ts.canHaveModifiers(inValue) &&
  (ts.getModifiers(inValue) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);

const exported = (inValue: ts.Node): boolean =>
  ts.canHaveModifiers(inValue) &&
  (ts.getModifiers(inValue) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

const functionAsync = (expr: ts.Expression | undefined): boolean =>
  !!expr && (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) && isAsync(expr);


export function exportacoesProibidas(source: string, name: string): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  if (!hasDiretivaUseServer(file)) return [];

  const locaisAsync = new Set<string>();
  for (const st of file.statements) {
    if (ts.isFunctionDeclaration(st) && st.name && isAsync(st)) locaisAsync.add(st.name.text);
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && functionAsync(d.initializer)) locaisAsync.add(d.name.text);
      }
    }
  }

  const proibidas: string[] = [];
  for (const st of file.statements) {
    if (ts.isTypeAliasDeclaration(st) || ts.isInterfaceDeclaration(st)) continue;
    if (ts.isFunctionDeclaration(st) && exported(st)) {
      if (!isAsync(st)) proibidas.push(st.name?.text ?? "default");
    } else if (ts.isVariableStatement(st) && exported(st)) {
      for (const d of st.declarationList.declarations) {
        if (!functionAsync(d.initializer)) proibidas.push(d.name.getText(file));
      }
    } else if (ts.isExportDeclaration(st)) {
      if (st.isTypeOnly) continue;
      const elements = st.exportClause && ts.isNamedExports(st.exportClause) ? st.exportClause.elements : null;


      if (!elements || st.moduleSpecifier) {
        proibidas.push(st.getText(file));
        continue;
      }
      for (const el of elements) {
        if (el.isTypeOnly) continue;
        if (!locaisAsync.has((el.propertyName ?? el.name).text)) proibidas.push(el.name.text);
      }
    } else if (ts.isExportAssignment(st)) {
      if (!functionAsync(st.expression) && !(ts.isIdentifier(st.expression) && locaisAsync.has(st.expression.text))) {
        proibidas.push("default");
      }
    } else if (exported(st)) {
      proibidas.push(ts.SyntaxKind[st.kind]); // class, enum, namespace
    }
  }
  return proibidas;
}

describe('"use server" file only exports async function', () => {
  it("the detector detects the defect format of #2809 and accepts the correct format", () => {
    const defect = `"use server";
import { z } from "zod";
export const schema = z.object({});
export async function gravar() {}`;
    expect(exportacoesProibidas(defect, "a.ts")).toEqual(["schema"]);

    const right = `"use server";
export type Resposta = { ok: boolean };
export interface Erro { codigo: string }
export async function gravar() {}
export const carregar = async () => 1;
const interna = async () => 2;
export { interna };`;
    expect(exportacoesProibidas(right, "b.ts")).toEqual([]);

    expect(exportacoesProibidas(`"use server";\nexport function sincrona() {}`, "c.ts")).toEqual(["sincrona"]);

    expect(exportacoesProibidas(`export const x = 1;`, "d.ts")).toEqual([]);
  });

  it("no repository files with the directive export anything else", () => {
    const withDiretiva: string[] = [];
    const violations: string[] = [];
    for (const dir of DIRETORIOS) {
      for (const path of filesTs(join(ROOT, dir))) {
        const source = readFileSync(path, "utf8");
        if (!source.includes("use server")) continue;
        const rel = relative(ROOT, path);
        const file = ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true);
        if (!hasDiretivaUseServer(file)) continue;
        withDiretiva.push(rel);
        for (const name of exportacoesProibidas(source, rel)) violations.push(`${rel}: ${name}`);
      }
    }

    expect(withDiretiva.length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });
});
