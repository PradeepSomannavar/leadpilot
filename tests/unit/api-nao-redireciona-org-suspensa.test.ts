import { readFileSync } from "node:fs";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const WITHOUT_PORTAO_ALLOWED = new Map<string, string>([
  [
    "app/api/v1/admin/tenants/[id]/impersonate/route.ts",
    "só GUARDA para qual org voltar ao fim do acompanhamento; a do admin pode estar suspensa",
  ],
]);


export function usosDoIdentificador(source: string, file: string, name: string): number[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const rows: number[] = [];
  const visitar = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && n.text === name) {
      rows.push(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return rows;
}

const API = arquivosDeCodigo(["app/api"]).map((abs) => ({
  arquivo: caminhoRelativo(abs),
  fonte: readFileSync(abs, "utf8"),
}));

const flag = (name: string, skip: (file: string) => boolean = () => false) =>
  API.filter((f) => !skip(f.arquivo))
    .flatMap((f) => usosDoIdentificador(f.fonte, f.arquivo, name).map((l) => `${f.arquivo}:${l}`));

describe("API route does not redirect suspended org (the CLASS)", () => {
  it("the instrument sees the terrain (positive control)", () => {
    expect(API.length).toBeGreaterThan(100);
    expect(API.filter((f) => usosDoIdentificador(f.fonte, f.arquivo, "orgAtivaDaApi").length > 0).length)
      .toBeGreaterThan(0);
  });

  it("no app/api route uses resolveActiveOrg (redirect becomes 307 HTML on fetch)", () => {
    expect(flag("resolveActiveOrg"), "use orgAtivaDaApi: 403 org_suspended em JSON").toEqual([]);
  });

  it("orgAtivaSemPortao only where seeing the org at a standstill is the objective", () => {
    expect(flag("orgAtivaSemPortao", (a) => WITHOUT_PORTAO_ALLOWED.has(a)),
      "a variante sem portão abre a rota para a empresa suspensa").toEqual([]);
  });

  it("the allowlist does not save files that no longer need it (it just shrinks)", () => {
    const mortas = [...WITHOUT_PORTAO_ALLOWED.keys()].filter((a) => {
      const f = API.find((x) => x.arquivo === a);
      return !f || usosDoIdentificador(f.fonte, a, "orgAtivaSemPortao").length === 0;
    });
    expect(mortas).toEqual([]);
  });
});

describe("controles do instrumento", () => {
  it("accuses import and call", () => {
    const source = `import { resolveActiveOrg } from "@/lib/auth/server";\nconst o = await resolveActiveOrg(u);`;
    expect(usosDoIdentificador(source, "x.ts", "resolveActiveOrg")).toEqual([1, 2]);
  });
  it("do not confuse comments or strings with code", () => {
    const source = `// resolveActiveOrg(user)\n/** \`resolveActiveOrg\` redireciona */\nconst s = "resolveActiveOrg";`;
    expect(usosDoIdentificador(source, "x.ts", "resolveActiveOrg")).toEqual([]);
  });
});
