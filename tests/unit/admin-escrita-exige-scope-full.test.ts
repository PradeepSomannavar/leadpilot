import { readFileSync } from "node:fs";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const METODOS_OF_WRITE = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const SHORTCUTS_WITH_SCOPE = new Set(["escreveComoPlatformAdmin", "podeAdministrarEmpresa"]);


const EXCEPTIONS: Record<string, string> = {
  "app/api/v1/admin/tenants/[id]/impersonate/route.ts#A:POST":
    "abrir acompanhamento é o trabalho do support_readonly: fn_support_context rebaixa scope diferente de full a support_readonly, e a rota já confere isMfaOutstanding",
  "app/actions/auth/politicaDeMfa.ts#B:flag":
    "lê is_platform_admin só para saber se a política de MFA da PLATAFORMA vale para a própria conta; não é atalho de papel nem escrita em nome de outro",
};

export interface Violacao {
  chave: string;
  linha: number;
}

type Function = ts.Node;

function functionsOfTop(sf: ts.SourceFile): Map<string, { no: Function; exportada: boolean }> {
  const map = new Map<string, { no: Function; exportada: boolean }>();
  for (const st of sf.statements) {
    const exportada = !!(ts.canHaveModifiers(st) ? ts.getModifiers(st) : undefined)?.some(
      (m) => m.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (ts.isFunctionDeclaration(st) && st.name) map.set(st.name.text, { no: st, exportada });
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer) map.set(d.name.text, { no: d.initializer, exportada });
      }
    }
  }


  for (const st of sf.statements) {
    if (!ts.isExportDeclaration(st) || st.moduleSpecifier || !st.exportClause || !ts.isNamedExports(st.exportClause)) continue;
    for (const e of st.exportClause.elements) {
      const local = e.propertyName ?? e.name;
      if (!ts.isIdentifier(local)) continue;
      const target = map.get(local.text);
      if (local === e.name) {
        if (target) target.exportada = true;
      } else {
        map.set(e.name.text, { no: local, exportada: true });
      }
    }
  }
  return map;
}

function thatReaches(inValue: ts.Node, functions: ReturnType<typeof functionsOfTop>, visitadas: Set<string>) {
  const r = { chamaLeitura: false, leFlag: false, chamaEscrita: false, chamaAtalhoComScope: false };
  const follow = (name: string): void => {
    const local = functions.get(name);
    if (!local || visitadas.has(name)) return;
    visitadas.add(name);
    const sub = thatReaches(local.no, functions, visitadas);
    r.chamaLeitura ||= sub.chamaLeitura;
    r.leFlag ||= sub.leFlag;
    r.chamaEscrita ||= sub.chamaEscrita;
    r.chamaAtalhoComScope ||= sub.chamaAtalhoComScope;
  };
  const visitar = (n: ts.Node): void => {

    if (ts.isIdentifier(n) && n === inValue) follow(n.text);
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const name = n.expression.text;
      if (name === "requirePlatformAdmin") r.chamaLeitura = true;
      if (name === "requirePlatformAdminEscrita" || name === "escritaDeAdminOuRecusa") r.chamaEscrita = true;
      if (SHORTCUTS_WITH_SCOPE.has(name)) r.chamaAtalhoComScope = true;
      follow(name);
    }

    if (ts.isCallExpression(n)) for (const a of n.arguments) if (ts.isIdentifier(a)) follow(a.text);
    if (ts.isPropertyAccessExpression(n) && n.name.text === "is_platform_admin") r.leFlag = true;
    ts.forEachChild(n, visitar);
  };
  visitar(inValue);
  return r;
}

export function violacoesDeEscrita(source: string, file: string): Violacao[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const functions = functionsOfTop(sf);
  const row = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const output: Violacao[] = [];

  for (const [name, { no: inValue, exportada }] of functions) {
    if (!exportada || !METODOS_OF_WRITE.has(name)) continue;
    const r = thatReaches(inValue, functions, new Set([name]));
    if ((r.chamaLeitura || r.leFlag) && !r.chamaEscrita) output.push({ chave: `${file}#A:${name}`, linha: row(inValue) });
  }

  const first = sf.statements[0];
  const usesServer = !!first && ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) && first.expression.text === "use server";
  if (usesServer) {
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) ||
          st.moduleSpecifier.text !== "@/lib/auth/requirePlatformAdmin") continue;
      const names = st.importClause?.namedBindings;
      if (names && ts.isNamedImports(names) &&
          names.elements.some((e) => (e.propertyName ?? e.name).text === "requirePlatformAdmin")) {
        output.push({ chave: `${file}#B:use-server`, linha: row(st) });
      }
    }


    const ofFile = thatReaches(sf, functions, new Set());
    if (ofFile.leFlag && !ofFile.chamaEscrita && !ofFile.chamaAtalhoComScope) {
      output.push({ chave: `${file}#B:flag`, linha: 1 });
    }
    const visitarD = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "requirePlatformAdminEscrita") {
        output.push({ chave: `${file}#D:throw`, linha: row(n) });
      }
      ts.forEachChild(n, visitarD);
    };
    visitarD(sf);
  }

  const visitar = (n: ts.Node): void => {
    if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === "allowPlatformAdmin" &&
        ts.isStringLiteral(n.initializer) && n.initializer.text === "leitura") {
      const owner = [...functions].find(([, f]) => f.no.pos <= n.pos && n.end <= f.no.end);
      if (!owner || owner[0] !== "GET" || !owner[1].exportada) output.push({ chave: `${file}#C:leitura`, linha: row(n) });
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return output;
}

const SOURCES = arquivosDeCodigo(["app"]).map((abs) => ({ arquivo: caminhoRelativo(abs), fonte: readFileSync(abs, "utf8") }));
const VIOLATIONS = SOURCES.flatMap(({ arquivo: file, fonte: source }) => violacoesDeEscrita(source, file));

describe("platform admin writing requires scope full (the CLASS)", () => {
  it("the instrument sees the terrain (positive control)", () => {
    expect(SOURCES.length).toBeGreaterThan(100);
    expect(SOURCES.some(({ fonte: source }) => source.includes('allowPlatformAdmin: "leitura"'))).toBe(true);
    expect(SOURCES.some(({ fonte: source }) => source.includes("requirePlatformAdmin("))).toBe(true);
  });

  it("no violations outside the allowlist", () => {
    const out = VIOLATIONS.filter((v) => !(v.chave in EXCEPTIONS)).map((v) => `${v.chave} (linha ${v.linha})`);
    expect(out, "support_readonly não escreve: rota usa requirePlatformAdminEscrita; server action (D), escritaDeAdminOuRecusa").toEqual([]);
  });

  it("the imported shortcut is writtenComoPlatformAdmin (otherwise the name would be saved-conduct)", () => {
    const file = "lib/auth/pode-administrar-empresa.ts";
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const shortcut = functionsOfTop(sf).get("podeAdministrarEmpresa");
    expect(shortcut, `${file} não exporta mais podeAdministrarEmpresa`).toBeDefined();
    const r = thatReaches(shortcut!.no, functionsOfTop(sf), new Set(["podeAdministrarEmpresa"]));
    expect(r.chamaAtalhoComScope && !r.leFlag, "podeAdministrarEmpresa tem de decidir por escreveComoPlatformAdmin, nunca pela flag crua").toBe(true);
  });

  it("the allowlist only shrinks: every exception still violates and there's a reason", () => {
    const keys = new Set(VIOLATIONS.map((v) => v.chave));
    for (const [key, why] of Object.entries(EXCEPTIONS)) {
      expect(keys.has(key), `${key} não viola mais — tire da allowlist`).toBe(true);
      expect(why.length, key).toBeGreaterThanOrEqual(20);
    }
  });
});

describe("controles do instrumento", () => {
  const imp = `import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";`;
  it("A: POST that calls requirePlatformAdmin without writing is accused; GET no", () => {
    expect(violacoesDeEscrita(`${imp}\nexport async function POST() { await requirePlatformAdmin(); }`, "r.ts")).toHaveLength(1);
    expect(violacoesDeEscrita(`${imp}\nexport async function GET() { await requirePlatformAdmin(); }`, "r.ts")).toEqual([]);
  });
  it("A: reads .is_platform_admin by helper from the same file, and export const is also seen", () => {
    const source = `async function gate(u: { is_platform_admin: boolean }) { return u.is_platform_admin; }
      export const PATCH = async () => gate({ is_platform_admin: true });`;
    expect(violacoesDeEscrita(source, "r.ts").map((v) => v.chave)).toEqual(["r.ts#A:PATCH"]);
  });
  it("A: POST that calls requirePlatformAdminWrite passes", () => {
    expect(violacoesDeEscrita(`export async function POST() { await requirePlatformAdminEscrita(); }`, "r.ts")).toEqual([]);
  });
  it("A: alias `export const POST = handle` and call `= comAlgo(async () => …)` are seen", () => {
    const alias = (f: string) => `async function handle() { await ${f}(); }\nexport const POST = handle;`;
    const call = (f: string) => `export const POST = comAlgo(async () => { await ${f}(); });`;
    expect(violacoesDeEscrita(alias("requirePlatformAdmin"), "r.ts").map((v) => v.chave)).toEqual(["r.ts#A:POST"]);
    expect(violacoesDeEscrita(call("requirePlatformAdmin"), "r.ts").map((v) => v.chave)).toEqual(["r.ts#A:POST"]);
    expect(violacoesDeEscrita(alias("requirePlatformAdminEscrita"), "r.ts")).toEqual([]);
    expect(violacoesDeEscrita(call("requirePlatformAdminEscrita"), "r.ts")).toEqual([]);
  });
  it("A: `= comX(handle)` follows the handle passed as an argument", () => {
    const embrulho = (f: string) => `async function handle() { await ${f}(); }\nexport const POST = comX(handle);`;
    expect(violacoesDeEscrita(embrulho("requirePlatformAdmin"), "r.ts").map((v) => v.chave)).toEqual(["r.ts#A:POST"]);
    expect(violacoesDeEscrita(embrulho("requirePlatformAdminEscrita"), "r.ts")).toEqual([]);
  });
  it("A: `export { h as POST }` and `export { DELETE }` are exported handlers", () => {
    const renamed = (f: string) => `export { h as POST };\nasync function h() { await ${f}(); }`;
    expect(violacoesDeEscrita(renamed("requirePlatformAdmin"), "r.ts").map((v) => v.chave)).toEqual(["r.ts#A:POST"]);
    expect(violacoesDeEscrita(renamed("requirePlatformAdminEscrita"), "r.ts")).toEqual([]);
    const tardio = `async function DELETE() { await requirePlatformAdmin(); }\nexport { DELETE };`;
    expect(violacoesDeEscrita(tardio, "r.ts").map((v) => v.chave)).toEqual(["r.ts#A:DELETE"]);
  });
  it("B: 'use server' which matters requirePlatformAdmin is accused; the writing pass", () => {
    expect(violacoesDeEscrita(`"use server";\n${imp}`, "a.ts")).toHaveLength(1);
    expect(violacoesDeEscrita(`"use server";\nimport { requirePlatformAdminEscrita } from "@/lib/auth/requirePlatformAdmin";`, "a.ts")).toEqual([]);
  });
  it("B: 'use server' which skips the role by .is_platform_admin is accused; with writesComoPlatformAdmin passes", () => {
    const shortcut = `"use server";\nexport async function salvar(u: { is_platform_admin: boolean }, papel: number) { if (!u.is_platform_admin && papel < 4) return; }`;
    expect(violacoesDeEscrita(shortcut, "a.ts").map((v) => v.chave)).toEqual(["a.ts#B:flag"]);
    const withScope = `"use server";\nexport async function salvar(u: { is_platform_admin: boolean }, papel: number) { if (!escreveComoPlatformAdmin(u) && papel < 4) return; void u.is_platform_admin; }`;
    expect(violacoesDeEscrita(withScope, "a.ts")).toEqual([]);
    const withShortcutUnique = `"use server";\nexport async function salvar(u: { is_platform_admin: boolean }, o: unknown) { if (!podeAdministrarEmpresa(u, o)) return; void u.is_platform_admin; }`;
    expect(violacoesDeEscrita(withShortcutUnique, "a.ts")).toEqual([]);

    expect(violacoesDeEscrita(shortcut.replace('"use server";\n', ""), "a.ts")).toEqual([]);
  });
  it("D: 'use server' that calls requirePlatformAdminDirect Writing is accused; through the wrapper passes", () => {
    const direct = `"use server";\nexport async function salvar() { const { user } = await requirePlatformAdminEscrita(); return user; }`;
    expect(violacoesDeEscrita(direct, "a.ts").map((v) => v.chave)).toEqual(["a.ts#D:throw"]);
    const byRefusal = `"use server";\nexport async function salvar() { const g = await escritaDeAdminOuRecusa(); if (!g.ok) return g; }`;
    expect(violacoesDeEscrita(byRefusal, "a.ts")).toEqual([]);

    expect(violacoesDeEscrita(direct.replace('"use server";\n', ""), "a.ts")).toEqual([]);
  });
  it("B: The wrapper counts as writing to the .is_platform_admin shortcut", () => {
    const source = `"use server";\nexport async function salvar(u: { is_platform_admin: boolean }) { await escritaDeAdminOuRecusa(); return u.is_platform_admin; }`;
    expect(violacoesDeEscrita(source, "a.ts")).toEqual([]);
  });
  it("C: 'reading' in POST or in helper is accused; in GET passes", () => {
    expect(violacoesDeEscrita(`export async function POST() { requireRole("admin", { allowPlatformAdmin: "leitura" }); }`, "r.ts")).toHaveLength(1);
    expect(violacoesDeEscrita(`async function h() { requireRole("admin", { allowPlatformAdmin: "leitura" }); }\nexport async function GET() { return h(); }`, "r.ts")).toHaveLength(1);
    expect(violacoesDeEscrita(`export async function GET() { requireRole("admin", { allowPlatformAdmin: "leitura" }); }`, "r.ts")).toEqual([]);
  });
  it("comment does not count (control control)", () => {
    expect(violacoesDeEscrita(`// export async function POST() { await requirePlatformAdmin(); }\nexport const x = 1;`, "r.ts")).toEqual([]);
  });
});
