import { readFileSync } from "node:fs";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { sourceFiles, relativePath } from "./helpers/varrer-codigo";

const MCP_ROUTE = "app/api/mcp/route.ts";
const MCP_PRIVACY = "lib/mcp/tools/privacidade.ts";
const PREFIXOS_ALLOWED = ["app/api/v1/lgpd/", "app/api/v1/cobranca/", MCP_ROUTE, MCP_PRIVACY] as const;
const DEFINITION = "lib/auth/require-role.ts";

function tree(source: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}


const andKey = (name: ts.PropertyName): boolean =>
  (ts.isIdentifier(name) || ts.isStringLiteral(name)) && name.text === "permiteOrgSuspensa";


export function permissionUses(source: string, file: string): number[] {
  const sf = tree(source, file);
  const rows: number[] = [];
  const visitar = (n: ts.Node): void => {
    if ((ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) && andKey(n.name)) {
      rows.push(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return rows;
}


export function requireRoleWithoutPermission(source: string, file: string): number[] {
  const sf = tree(source, file);
  const rows: number[] = [];
  const visitar = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "requireRole") {
      const opts = n.arguments[1];
      const releases = !!opts && ts.isObjectLiteralExpression(opts) && opts.properties.some((p) =>
        ts.isPropertyAssignment(p) && andKey(p.name) &&
        p.initializer.kind === ts.SyntaxKind.TrueKeyword);
      if (!releases) rows.push(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return rows;
}

const SOURCES = sourceFiles(["app", "lib", "workers", "components", "hooks"]).map((abs) => ({
  arquivo: relativePath(abs),
  fonte: readFileSync(abs, "utf8"),
}));
const allowed = (file: string) => PREFIXOS_ALLOWED.some((p) => file.startsWith(p));
const LGPD = SOURCES.filter((f) => f.arquivo.startsWith("app/api/v1/lgpd/"));

describe("org suspended only on permitted routes (the CLASS)", () => {
  it("the instrument sees the terrain (positive control)", () => {
    expect(SOURCES.length).toBeGreaterThan(100);
    expect(LGPD.some((f) => f.fonte.includes("requireRole("))).toBe(true);
  });

  it("permitOrgSuspensa does not appear outside of LGPD and billing", () => {
    const out = SOURCES.filter((f) => f.arquivo !== DEFINITION && !allowed(f.arquivo))
      .flatMap((f) => permissionUses(f.fonte, f.arquivo).map((l) => `${f.arquivo}:${l}`));
    expect(out, "org parada passaria por uma rota que custa ou sai para fora").toEqual([]);
  });

  it("/api/mcp opens the door, and the privacy tool crosses it (owner's decision, 09/30)", () => {
    for (const file of [MCP_ROUTE, MCP_PRIVACY]) {
      const f = SOURCES.find((x) => x.arquivo === file);
      expect(f, `não achei ${file}`).toBeDefined();
      expect(permissionUses(f!.fonte, file), `${file} não passa permiteOrgSuspensa`).toHaveLength(1);
    }
  });

  it("every requireRole of app/api/v1/lgpd/** releases the suspended org", () => {
    const presas = LGPD.flatMap((f) => requireRoleWithoutPermission(f.fonte, f.arquivo).map((l) => `${f.arquivo}:${l}`));
    expect(presas, "LGPD nunca é bloqueada (spec §1.3)").toEqual([]);
  });
});

describe("controles do instrumento", () => {
  it("accuses the key out of place and the LGPD requireRole without it", () => {
    expect(permissionUses(`requireRole("admin", { permiteOrgSuspensa: true });`, "x.ts")).toEqual([1]);
    expect(requireRoleWithoutPermission(`requireRole("admin", { requestId });`, "x.ts")).toEqual([1]);
    expect(requireRoleWithoutPermission(`requireRole("admin", { permiteOrgSuspensa: false });`, "x.ts")).toEqual([1]);
  });
  it("the key in quotes is the same key, in both directions", () => {
    expect(permissionUses(`requireRole("admin", { "permiteOrgSuspensa": true });`, "x.ts")).toEqual([1]);
    expect(requireRoleWithoutPermission(`requireRole("admin", { 'permiteOrgSuspensa': true });`, "x.ts")).toEqual([]);
  });
  it("Don't confuse comments with code", () => {
    expect(permissionUses(`// requireRole(x, { permiteOrgSuspensa: true })\nexport const a = 1;`, "x.ts")).toEqual([]);
    expect(requireRoleWithoutPermission(`requireRole("admin", { permiteOrgSuspensa: true });`, "x.ts")).toEqual([]);
  });
});
